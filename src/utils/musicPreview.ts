import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { areArtistLabelsEquivalent } from '../adapters/shared/deduplication';
import { normalizeText } from '../adapters/shared/normalization';

export interface PreviewTrack {
  id: string;
  title: string;
  artistName: string;
  albumTitle?: string;
  artworkUrl?: string;
  previewUrl: string;
  durationSec?: number;
  source: 'deezer' | 'itunes';
}

export interface ArtistPreviewResult {
  artistKey: string;
  artistName: string;
  tracks: PreviewTrack[];
  fetchedAt: number;
}

const DEEZER_CACHE_TTL_MS = 12 * 60 * 1000; // Deezer preview URLs carry signed expiry tokens
const ITUNES_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // iTunes preview URLs are stable across sessions
const EMPTY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEEZER_ARTIST_ID_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 7_500;
const MAX_TRACKS = 5;
const MAX_MEMORY_CACHE_ENTRIES = 200;
const MAX_PERSISTED_CACHE_ENTRIES = 200;
const PERSISTED_CACHE_KEY = 'radar-conciertos:preview-meta-cache:v1';
const PERSIST_DEBOUNCE_MS = 1_500;

interface PersistedPreviewMetaEntry {
  updatedAt: number;
  deezerArtistId?: string;
  deezerArtistName?: string;
  deezerArtistSavedAt?: number;
  itunesTracks?: PreviewTrack[];
  itunesSavedAt?: number;
  emptyUntil?: number;
}

interface InFlightPreviewEntry {
  promise: Promise<ArtistPreviewResult>;
  controller: AbortController;
  refCount: number;
}

const previewCache = new Map<string, ArtistPreviewResult>();
const inFlightRequests = new Map<string, InFlightPreviewEntry>();

let persistedMetaMap: Map<string, PersistedPreviewMetaEntry> | null = null;
let persistedMetaLoadPromise: Promise<Map<string, PersistedPreviewMetaEntry>> | null =
  null;
let persistWriteTimer: ReturnType<typeof setTimeout> | null = null;

function setBoundedMemoryCache(key: string, value: ArtistPreviewResult): void {
  if (previewCache.has(key)) {
    previewCache.delete(key);
  } else if (previewCache.size >= MAX_MEMORY_CACHE_ENTRIES) {
    const oldestKey = previewCache.keys().next().value;
    if (oldestKey !== undefined) {
      previewCache.delete(oldestKey);
    }
  }
  previewCache.set(key, value);
}

async function loadPersistedMeta(): Promise<
  Map<string, PersistedPreviewMetaEntry>
> {
  if (persistedMetaMap) return persistedMetaMap;
  if (persistedMetaLoadPromise) return persistedMetaLoadPromise;

  persistedMetaLoadPromise = (async () => {
    const map = new Map<string, PersistedPreviewMetaEntry>();
    try {
      const raw = await AsyncStorage.getItem(PERSISTED_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as Record<
          string,
          PersistedPreviewMetaEntry
        >;
        if (parsed && typeof parsed === 'object') {
          const now = Date.now();
          for (const [key, entry] of Object.entries(parsed)) {
            if (!entry || typeof entry !== 'object') continue;
            const hasValidDeezerId =
              typeof entry.deezerArtistId === 'string' &&
              typeof entry.deezerArtistSavedAt === 'number' &&
              now - entry.deezerArtistSavedAt < DEEZER_ARTIST_ID_TTL_MS;
            const hasValidItunes =
              Array.isArray(entry.itunesTracks) &&
              entry.itunesTracks.length > 0 &&
              typeof entry.itunesSavedAt === 'number' &&
              now - entry.itunesSavedAt < ITUNES_CACHE_TTL_MS;
            const hasValidEmpty =
              typeof entry.emptyUntil === 'number' && entry.emptyUntil > now;

            if (hasValidDeezerId || hasValidItunes || hasValidEmpty) {
              map.set(key, {
                updatedAt:
                  typeof entry.updatedAt === 'number' ? entry.updatedAt : now,
                ...(hasValidDeezerId
                  ? {
                      deezerArtistId: entry.deezerArtistId,
                      deezerArtistName: entry.deezerArtistName,
                      deezerArtistSavedAt: entry.deezerArtistSavedAt,
                    }
                  : {}),
                ...(hasValidItunes
                  ? {
                      itunesTracks: entry.itunesTracks,
                      itunesSavedAt: entry.itunesSavedAt,
                    }
                  : {}),
                ...(hasValidEmpty ? { emptyUntil: entry.emptyUntil } : {}),
              });
            }
          }
        }
      }
    } catch {
      // Non-fatal in memory-only or restricted storage environments
    }
    persistedMetaMap = map;
    return map;
  })().finally(() => {
    persistedMetaLoadPromise = null;
  });

  return persistedMetaLoadPromise;
}

function schedulePersistedMetaWrite(): void {
  if (!persistedMetaMap) return;
  if (persistWriteTimer !== null) {
    clearTimeout(persistWriteTimer);
  }
  persistWriteTimer = setTimeout(() => {
    persistWriteTimer = null;
    if (!persistedMetaMap) return;
    try {
      const entries = Array.from(persistedMetaMap.entries());
      if (entries.length > MAX_PERSISTED_CACHE_ENTRIES) {
        entries.sort((a, b) => b[1].updatedAt - a[1].updatedAt);
        persistedMetaMap = new Map(
          entries.slice(0, MAX_PERSISTED_CACHE_ENTRIES)
        );
      }
      const payload = Object.fromEntries(persistedMetaMap.entries());
      void AsyncStorage.setItem(
        PERSISTED_CACHE_KEY,
        JSON.stringify(payload)
      ).catch(() => {});
    } catch {
      // Non-fatal
    }
  }, PERSIST_DEBOUNCE_MS);
}

function upsertPersistedMeta(
  key: string,
  patch: Partial<PersistedPreviewMetaEntry>
): void {
  if (!persistedMetaMap) return;
  const prev = persistedMetaMap.get(key);
  const next: PersistedPreviewMetaEntry = {
    ...(prev ?? { updatedAt: Date.now() }),
    ...patch,
    updatedAt: Date.now(),
  };
  persistedMetaMap.delete(key);
  persistedMetaMap.set(key, next);
  schedulePersistedMetaWrite();
}

export function normalizeArtistPreviewKey(name: string): string {
  return normalizeText(cleanArtistSearchQuery(name));
}

/**
 * Strips common live/gig suffixes (e.g. "(DJ Set)", "(Live)", "b2b ...", "feat. ...")
 * so catalog lookup finds the core recording artist.
 */
export function cleanArtistSearchQuery(rawName: string): string {
  let cleaned = rawName.trim();
  // Strip parenthetical live/format annotations
  cleaned = cleaned.replace(
    /\s*\((?:live|dj\s*set|hybrid\s*set|a\/v|av\s*show|acoustic|ac[uú]stico|unplugged|band|solo|trio|quartet|all\s*night\s*long)[^)]*\)\s*/gi,
    ' '
  );
  // Strip trailing live/format words
  cleaned = cleaned.replace(
    /\s+(?:dj\s*set|live\s*set|hybrid\s*set|all\s*night\s*long)\s*$/gi,
    ''
  );
  // For b2b billings like "Ben UFO b2b Joy Orbison", preview the lead artist
  const b2bIdx = cleaned.search(/\s+(?:b2b|back\s+to\s+back)\s+/i);
  if (b2bIdx > 1) {
    cleaned = cleaned.slice(0, b2bIdx);
  }
  // Strip feat./ft. suffix
  const featIdx = cleaned.search(/\s+(?:feat\.?|ft\.?|with)\s+/i);
  if (featIdx > 1) {
    cleaned = cleaned.slice(0, featIdx);
  }
  return cleaned.replace(/\s+/g, ' ').trim() || rawName.trim();
}

function compactAlnum(value: string): string {
  return normalizeText(value).replace(/[^a-z0-9]/g, '');
}

/**
 * Strict artist-name matcher to avoid playing homonyms or unrelated tracks.
 * Returns 2 for exact/equivalent match, 1 for lead-artist collaboration match, 0 otherwise.
 */
export function scoreArtistNameMatch(
  candidateName: string,
  targetName: string
): 0 | 1 | 2 {
  const normCandidate = normalizeText(candidateName);
  const normTarget = normalizeText(targetName);
  if (!normCandidate || !normTarget) return 0;

  if (normCandidate === normTarget) return 2;

  const compactCandidate = compactAlnum(candidateName);
  const compactTarget = compactAlnum(targetName);
  if (compactCandidate && compactCandidate === compactTarget) return 2;

  if (areArtistLabelsEquivalent(candidateName, targetName)) return 2;

  // Allow collaborations where target is explicitly listed as lead/co-artist (e.g. "Bicep & Hammer")
  const escaped = normTarget.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const collabRegex = new RegExp(
    `(?:^|[,&/]\\s*|\\s+and\\s+|\\s+y\\s+|\\s+x\\s+)${escaped}(?:$|\\s*[,&/]|\\s+(?:feat\\.?|ft\\.?|and|y|x|with)\\b)`,
    'i'
  );
  if (collabRegex.test(normCandidate)) {
    return 1;
  }

  return 0;
}

function normalizeTrackTitleKey(title: string): string {
  return normalizeText(title)
    .replace(
      /\s*\([^)]*(?:remaster|radio\s*edit|version|mix|live|mono|stereo|feat\.?|ft\.?)[^)]*\)/gi,
      ''
    )
    .replace(
      /\s*-\s*(?:remaster(?:ed)?|radio\s*edit|single\s*version|album\s*version|live).*$/i,
      ''
    )
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchJsonWithTimeout<T>(
  url: string,
  externalSignal?: AbortSignal
): Promise<T | null> {
  if (externalSignal?.aborted) return null;

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutId = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

interface RawDeezerArtistSearch {
  data?: Array<{
    id?: number | string;
    name?: string;
    nb_fan?: number;
  }>;
}

interface RawDeezerTopTracks {
  data?: Array<{
    id?: number | string;
    title?: string;
    title_short?: string;
    preview?: string;
    duration?: number;
    artist?: { name?: string };
    album?: {
      title?: string;
      cover_medium?: string;
      cover_small?: string;
    };
  }>;
}

export function extractDeezerPreviewTracks(
  targetArtistName: string,
  payload: RawDeezerTopTracks | null,
  limit = MAX_TRACKS
): PreviewTrack[] {
  const items = Array.isArray(payload?.data) ? payload.data : [];
  const tracks: PreviewTrack[] = [];
  const seenTitles = new Set<string>();

  for (const item of items) {
    const previewUrl =
      typeof item.preview === 'string' ? item.preview.trim() : '';
    const title = (item.title_short || item.title || '').trim();
    if (!previewUrl || !title) continue;

    const titleKey = normalizeTrackTitleKey(title) || normalizeText(title);
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);

    tracks.push({
      id: `deezer:${item.id ?? titleKey}`,
      title,
      artistName: item.artist?.name?.trim() || targetArtistName,
      albumTitle: item.album?.title?.trim() || undefined,
      artworkUrl:
        item.album?.cover_medium || item.album?.cover_small || undefined,
      previewUrl,
      durationSec: 30,
      source: 'deezer',
    });

    if (tracks.length >= limit) break;
  }

  return tracks;
}

async function fetchDeezerPreviews(
  queryName: string,
  limit = MAX_TRACKS,
  signal?: AbortSignal,
  cachedArtist?: { id: string; name?: string }
): Promise<{
  tracks: PreviewTrack[];
  resolvedArtist?: { id: string; name: string };
}> {
  if (signal?.aborted) return { tracks: [] };

  // Fast path: skip `/search/artist` when we already know the Deezer artist ID (cuts 2 requests -> 1)
  if (cachedArtist?.id) {
    const topUrl = `https://api.deezer.com/artist/${encodeURIComponent(
      cachedArtist.id
    )}/top?limit=${Math.max(limit * 2, 8)}`;
    const topPayload = await fetchJsonWithTimeout<RawDeezerTopTracks>(
      topUrl,
      signal
    );
    if (signal?.aborted) return { tracks: [] };
    const cachedTracks = extractDeezerPreviewTracks(
      cachedArtist.name || queryName,
      topPayload,
      limit
    );
    if (cachedTracks.length > 0) {
      return {
        tracks: cachedTracks,
        resolvedArtist: {
          id: cachedArtist.id,
          name: cachedArtist.name || queryName,
        },
      };
    }
  }

  const searchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(
    queryName
  )}&limit=6`;
  const searchPayload = await fetchJsonWithTimeout<RawDeezerArtistSearch>(
    searchUrl,
    signal
  );
  if (signal?.aborted) return { tracks: [] };

  const candidates = Array.isArray(searchPayload?.data)
    ? searchPayload.data
    : [];

  const exactMatches = candidates
    .filter(
      (item) =>
        item.id != null &&
        typeof item.name === 'string' &&
        scoreArtistNameMatch(item.name, queryName) === 2
    )
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));

  const bestArtist = exactMatches[0];
  if (!bestArtist?.id) return { tracks: [] };

  const bestId = String(bestArtist.id);
  const bestName = bestArtist.name || queryName;
  const topUrl = `https://api.deezer.com/artist/${encodeURIComponent(
    bestId
  )}/top?limit=${Math.max(limit * 2, 8)}`;
  const topPayload = await fetchJsonWithTimeout<RawDeezerTopTracks>(
    topUrl,
    signal
  );
  if (signal?.aborted) return { tracks: [] };

  return {
    tracks: extractDeezerPreviewTracks(bestName, topPayload, limit),
    resolvedArtist: { id: bestId, name: bestName },
  };
}

interface RawItunesSongSearch {
  results?: Array<{
    trackId?: number;
    trackName?: string;
    artistName?: string;
    collectionName?: string;
    artworkUrl100?: string;
    artworkUrl60?: string;
    previewUrl?: string;
    wrapperType?: string;
    kind?: string;
  }>;
}

export function extractItunesPreviewTracks(
  targetArtistName: string,
  payload: RawItunesSongSearch | null,
  limit = MAX_TRACKS
): PreviewTrack[] {
  const items = Array.isArray(payload?.results) ? payload.results : [];
  const exactTracks: PreviewTrack[] = [];
  const collabTracks: PreviewTrack[] = [];
  const seenTitles = new Set<string>();

  for (const item of items) {
    if (item.kind && item.kind !== 'song') continue;
    const previewUrl =
      typeof item.previewUrl === 'string' ? item.previewUrl.trim() : '';
    const title =
      typeof item.trackName === 'string' ? item.trackName.trim() : '';
    const artistName =
      typeof item.artistName === 'string' ? item.artistName.trim() : '';

    if (!previewUrl || !title || !artistName) continue;

    const matchScore = scoreArtistNameMatch(artistName, targetArtistName);
    if (matchScore === 0) continue;

    const titleKey = normalizeTrackTitleKey(title) || normalizeText(title);
    if (seenTitles.has(titleKey)) continue;
    seenTitles.add(titleKey);

    const track: PreviewTrack = {
      id: `itunes:${item.trackId ?? titleKey}`,
      title,
      artistName,
      albumTitle: item.collectionName?.trim() || undefined,
      artworkUrl: item.artworkUrl100 || item.artworkUrl60 || undefined,
      previewUrl,
      durationSec: 30,
      source: 'itunes',
    };

    if (matchScore === 2) {
      exactTracks.push(track);
    } else {
      collabTracks.push(track);
    }
  }

  return [...exactTracks, ...collabTracks].slice(0, limit);
}

async function fetchItunesPreviews(
  queryName: string,
  limit = MAX_TRACKS,
  signal?: AbortSignal
): Promise<PreviewTrack[]> {
  if (signal?.aborted) return [];

  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    queryName
  )}&entity=song&attribute=artistTerm&limit=18&country=ES`;
  const payload = await fetchJsonWithTimeout<RawItunesSongSearch>(url, signal);
  if (signal?.aborted) return [];

  const directMatches = extractItunesPreviewTracks(queryName, payload, limit);
  if (directMatches.length > 0) return directMatches;

  // Broaden query without attribute=artistTerm for artists indexed under slightly different metadata
  const fallbackUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
    queryName
  )}&entity=song&limit=15&country=ES`;
  const fallbackPayload = await fetchJsonWithTimeout<RawItunesSongSearch>(
    fallbackUrl,
    signal
  );
  if (signal?.aborted) return [];

  return extractItunesPreviewTracks(queryName, fallbackPayload, limit);
}

function isCacheEntryValid(entry: ArtistPreviewResult): boolean {
  const age = Date.now() - entry.fetchedAt;
  if (entry.tracks.length === 0) {
    return age < EMPTY_CACHE_TTL_MS;
  }
  const hasDeezer = entry.tracks.some((t) => t.source === 'deezer');
  return age < (hasDeezer ? DEEZER_CACHE_TTL_MS : ITUNES_CACHE_TTL_MS);
}

export function getCachedArtistPreviews(
  artistName: string
): ArtistPreviewResult | null {
  const key = normalizeArtistPreviewKey(artistName);
  if (!key) return null;
  const cached = previewCache.get(key);
  if (!cached || !isCacheEntryValid(cached)) return null;
  return cached;
}

function attachCallerAbort(
  entry: InFlightPreviewEntry,
  callerSignal?: AbortSignal
): Promise<ArtistPreviewResult> {
  entry.refCount += 1;
  let released = false;

  const releaseCaller = () => {
    if (released) return;
    released = true;
    entry.refCount -= 1;
    if (entry.refCount <= 0) {
      entry.controller.abort();
    }
  };

  if (callerSignal) {
    if (callerSignal.aborted) {
      releaseCaller();
    } else {
      callerSignal.addEventListener('abort', releaseCaller, { once: true });
    }
  }

  return entry.promise.finally(() => {
    callerSignal?.removeEventListener('abort', releaseCaller);
    if (!released) {
      released = true;
      entry.refCount = Math.max(0, entry.refCount - 1);
    }
  });
}

/**
 * Fetches 30-second audio preview tracks for an artist (0 €, no API keys).
 * - Native iOS/Android: Deezer top tracks first (popularity-ranked), iTunes fallback.
 * - Web: iTunes Search API directly (CORS-safe).
 * - Supports AbortSignal cancellation (ref-counted across deduplicated callers) and
 *   lightweight persistent caching of Deezer artist IDs, iTunes tracks, and recent empty lookups.
 */
export async function fetchArtistPreviews(
  artistName: string,
  options?: { forceRefresh?: boolean; limit?: number; signal?: AbortSignal }
): Promise<ArtistPreviewResult> {
  const cleanedName = cleanArtistSearchQuery(artistName);
  const artistKey = normalizeArtistPreviewKey(cleanedName);
  const limit = options?.limit ?? MAX_TRACKS;
  const callerSignal = options?.signal;

  if (!artistKey || callerSignal?.aborted) {
    return {
      artistKey,
      artistName: artistName.trim(),
      tracks: [],
      fetchedAt: Date.now(),
    };
  }

  if (!options?.forceRefresh) {
    const cached = getCachedArtistPreviews(cleanedName);
    if (cached) return cached;

    const inFlight = inFlightRequests.get(artistKey);
    if (inFlight && !inFlight.controller.signal.aborted) {
      return attachCallerAbort(inFlight, callerSignal);
    }
  }

  const controller = new AbortController();
  const internalSignal = controller.signal;

  const promise = (async (): Promise<ArtistPreviewResult> => {
    const metaMap = await loadPersistedMeta();
    if (internalSignal.aborted) {
      return {
        artistKey,
        artistName: artistName.trim(),
        tracks: [],
        fetchedAt: Date.now(),
      };
    }

    const now = Date.now();
    const meta = !options?.forceRefresh ? metaMap.get(artistKey) : undefined;

    // Fast disk-cache hit for stable iTunes previews or known empty artists
    if (
      meta?.itunesTracks &&
      meta.itunesTracks.length > 0 &&
      typeof meta.itunesSavedAt === 'number' &&
      now - meta.itunesSavedAt < ITUNES_CACHE_TTL_MS &&
      (Platform.OS === 'web' || !meta.deezerArtistId)
    ) {
      const result: ArtistPreviewResult = {
        artistKey,
        artistName: artistName.trim(),
        tracks: meta.itunesTracks.slice(0, limit),
        fetchedAt: meta.itunesSavedAt,
      };
      setBoundedMemoryCache(artistKey, result);
      return result;
    }

    if (typeof meta?.emptyUntil === 'number' && meta.emptyUntil > now) {
      const result: ArtistPreviewResult = {
        artistKey,
        artistName: artistName.trim(),
        tracks: [],
        fetchedAt: now,
      };
      setBoundedMemoryCache(artistKey, result);
      return result;
    }

    let tracks: PreviewTrack[] = [];

    if (Platform.OS !== 'web') {
      const cachedDeezerArtist =
        meta?.deezerArtistId &&
        typeof meta.deezerArtistSavedAt === 'number' &&
        now - meta.deezerArtistSavedAt < DEEZER_ARTIST_ID_TTL_MS
          ? { id: meta.deezerArtistId, name: meta.deezerArtistName }
          : undefined;

      const deezerRes = await fetchDeezerPreviews(
        cleanedName,
        limit,
        internalSignal,
        cachedDeezerArtist
      );
      if (internalSignal.aborted) {
        return {
          artistKey,
          artistName: artistName.trim(),
          tracks: [],
          fetchedAt: Date.now(),
        };
      }

      tracks = deezerRes.tracks;
      if (deezerRes.resolvedArtist) {
        upsertPersistedMeta(artistKey, {
          deezerArtistId: deezerRes.resolvedArtist.id,
          deezerArtistName: deezerRes.resolvedArtist.name,
          deezerArtistSavedAt: Date.now(),
          emptyUntil: undefined,
        });
      }

      if (tracks.length === 0) {
        tracks = await fetchItunesPreviews(cleanedName, limit, internalSignal);
      }
    } else {
      tracks = await fetchItunesPreviews(cleanedName, limit, internalSignal);
    }

    if (internalSignal.aborted) {
      return {
        artistKey,
        artistName: artistName.trim(),
        tracks: [],
        fetchedAt: Date.now(),
      };
    }

    const fetchedAt = Date.now();
    if (tracks.length > 0 && tracks[0].source === 'itunes') {
      upsertPersistedMeta(artistKey, {
        itunesTracks: tracks,
        itunesSavedAt: fetchedAt,
        emptyUntil: undefined,
      });
    } else if (tracks.length === 0) {
      upsertPersistedMeta(artistKey, {
        emptyUntil: fetchedAt + EMPTY_CACHE_TTL_MS,
      });
    }

    const result: ArtistPreviewResult = {
      artistKey,
      artistName: artistName.trim(),
      tracks,
      fetchedAt,
    };

    setBoundedMemoryCache(artistKey, result);
    return result;
  })().finally(() => {
    const current = inFlightRequests.get(artistKey);
    if (current?.controller === controller) {
      inFlightRequests.delete(artistKey);
    }
  });

  const entry: InFlightPreviewEntry = {
    promise,
    controller,
    refCount: 0,
  };
  inFlightRequests.set(artistKey, entry);
  return attachCallerAbort(entry, callerSignal);
}
