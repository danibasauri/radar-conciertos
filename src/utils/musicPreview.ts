import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { areArtistLabelsEquivalent } from '../adapters/shared/artistEquivalence';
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

export type PreviewFetchErrorCode =
  | 'rate_limited'
  | 'timeout'
  | 'network'
  | 'http_error';

export interface ArtistPreviewResult {
  artistKey: string;
  artistName: string;
  tracks: PreviewTrack[];
  fetchedAt: number;
  errorCode?: PreviewFetchErrorCode;
  errorMessage?: string;
}

const DEEZER_CACHE_TTL_MS = 12 * 60 * 1000; // Deezer preview URLs carry signed expiry tokens
const ITUNES_CACHE_TTL_MS = 24 * 60 * 60 * 1000; // iTunes preview URLs are stable across sessions
const EMPTY_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DEEZER_ARTIST_ID_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const FETCH_TIMEOUT_MS = 7_500;
const MAX_TRACKS = 5;
const MAX_MEMORY_CACHE_ENTRIES = 200;
const MAX_PERSISTED_CACHE_ENTRIES = 200;
// v2 avoids inheriting previously poisoned emptyUntil entries caused by network/rate-limit errors
const PERSISTED_CACHE_KEY = 'radar-conciertos:preview-meta-cache:v2';
const LEGACY_PERSISTED_CACHE_KEY_V1 = 'radar-conciertos:preview-meta-cache:v1';
const PERSIST_DEBOUNCE_MS = 1_500;

interface PersistedPreviewMetaEntry {
  updatedAt: number;
  deezerArtistId?: string;
  deezerArtistName?: string;
  deezerArtistSavedAt?: number;
  artistImageUrl?: string;
  itunesTracks?: PreviewTrack[];
  itunesSavedAt?: number;
  emptyUntil?: number;
}

interface InFlightPreviewEntry {
  promise: Promise<ArtistPreviewResult>;
  controller: AbortController;
  refCount: number;
}

type FetchJsonOutcome<T> =
  | { ok: true; data: T }
  | { ok: false; aborted: true }
  | {
      ok: false;
      aborted: false;
      errorCode: PreviewFetchErrorCode;
      status?: number;
    };

const previewCache = new Map<string, ArtistPreviewResult>();
const artistImageMemoryCache = new Map<string, string | null>();
const catalogDeezerIdsByKey = new Map<string, string>();
const inFlightRequests = new Map<string, InFlightPreviewEntry>();

/**
 * Registers known `deezerId` values from the pre-enriched `events.json` catalog
 * so audio previews and artist portraits jump straight to `/artist/{id}/top` or
 * `/artist/{id}` without an extra `/search/artist` lookup.
 */
export function registerKnownDeezerArtistIds(
  artists: Iterable<{ name: string; externalIds?: { deezerId?: string } }>
): void {
  for (const artist of artists) {
    const id = artist.externalIds?.deezerId?.trim();
    if (!id) continue;
    const key = normalizeArtistPreviewKey(artist.name);
    if (key) {
      catalogDeezerIdsByKey.set(key, id);
    }
  }
}

let persistedMetaMap: Map<string, PersistedPreviewMetaEntry> | null = null;
let persistedMetaLoadPromise: Promise<Map<string, PersistedPreviewMetaEntry>> | null =
  null;
let persistWriteTimer: ReturnType<typeof setTimeout> | null = null;

export function getPreviewErrorMessage(code: PreviewFetchErrorCode): string {
  switch (code) {
    case 'rate_limited':
      return 'Límite temporal de previews. Espera unos segundos y reintenta.';
    case 'timeout':
      return 'Tiempo agotado al cargar el preview. Pulsa para reintentar.';
    case 'network':
      return 'Sin conexión para cargar el preview.';
    case 'http_error':
      return 'Servicio de previews no disponible ahora.';
  }
}

export async function clearArtistPreviewCache(): Promise<void> {
  previewCache.clear();
  artistImageMemoryCache.clear();
  persistedMetaMap = new Map();
  if (persistWriteTimer !== null) {
    clearTimeout(persistWriteTimer);
    persistWriteTimer = null;
  }
  await Promise.all([
    AsyncStorage.removeItem(PERSISTED_CACHE_KEY).catch(() => {}),
    AsyncStorage.removeItem(LEGACY_PERSISTED_CACHE_KEY_V1).catch(() => {}),
  ]);
}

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
                ...(typeof entry.artistImageUrl === 'string' &&
                /^https?:\/\//i.test(entry.artistImageUrl)
                  ? { artistImageUrl: entry.artistImageUrl }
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
): Promise<FetchJsonOutcome<T>> {
  if (externalSignal?.aborted) {
    return { ok: false, aborted: true };
  }

  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener('abort', onExternalAbort, { once: true });
  const timeoutId = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, FETCH_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      // Apple iTunes returns 403 or 429 when rate-limited
      const errorCode: PreviewFetchErrorCode =
        res.status === 429 || res.status === 403 ? 'rate_limited' : 'http_error';
      return { ok: false, aborted: false, errorCode, status: res.status };
    }
    const data = (await res.json()) as T;
    return { ok: true, data };
  } catch {
    if (externalSignal?.aborted) {
      return { ok: false, aborted: true };
    }
    return {
      ok: false,
      aborted: false,
      errorCode: timedOut ? 'timeout' : 'network',
    };
  } finally {
    clearTimeout(timeoutId);
    externalSignal?.removeEventListener('abort', onExternalAbort);
  }
}

interface RawDeezerError {
  type?: string;
  message?: string;
  code?: number;
}

interface RawDeezerArtistSearch {
  error?: RawDeezerError;
  data?: Array<{
    id?: number | string;
    name?: string;
    nb_fan?: number;
    picture_big?: string;
    picture_medium?: string;
  }>;
}

interface RawDeezerArtistDetail {
  error?: RawDeezerError;
  id?: number | string;
  name?: string;
  picture_big?: string;
  picture_medium?: string;
}

interface RawDeezerTopTracks {
  error?: RawDeezerError;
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

function classifyDeezerPayloadError(
  error?: RawDeezerError
): PreviewFetchErrorCode | undefined {
  if (!error) return undefined;
  if (error.code === 4 || /quota|limit/i.test(error.message ?? '')) {
    return 'rate_limited';
  }
  return 'http_error';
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
  resolvedArtist?: { id: string; name: string; imageUrl?: string };
  errorCode?: PreviewFetchErrorCode;
}> {
  if (signal?.aborted) return { tracks: [] };

  let lastError: PreviewFetchErrorCode | undefined;

  // Fast path: skip `/search/artist` when we already know the Deezer artist ID (cuts 2 requests -> 1)
  if (cachedArtist?.id) {
    const topUrl = `https://api.deezer.com/artist/${encodeURIComponent(
      cachedArtist.id
    )}/top?limit=${Math.max(limit * 2, 8)}`;
    const topRes = await fetchJsonWithTimeout<RawDeezerTopTracks>(
      topUrl,
      signal
    );
    if (!topRes.ok) {
      if (topRes.aborted) return { tracks: [] };
      lastError = topRes.errorCode;
      if (lastError === 'rate_limited' || lastError === 'network') {
        return { tracks: [], errorCode: lastError };
      }
    } else {
      const payloadErr = classifyDeezerPayloadError(topRes.data?.error);
      if (payloadErr) {
        return { tracks: [], errorCode: payloadErr };
      }
      const cachedTracks = extractDeezerPreviewTracks(
        cachedArtist.name || queryName,
        topRes.data,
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
  }

  const searchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(
    queryName
  )}&limit=6`;
  const searchRes = await fetchJsonWithTimeout<RawDeezerArtistSearch>(
    searchUrl,
    signal
  );
  if (!searchRes.ok) {
    if (searchRes.aborted) return { tracks: [] };
    return { tracks: [], errorCode: searchRes.errorCode };
  }
  const searchPayloadErr = classifyDeezerPayloadError(searchRes.data?.error);
  if (searchPayloadErr) {
    return { tracks: [], errorCode: searchPayloadErr };
  }

  const candidates = Array.isArray(searchRes.data?.data)
    ? searchRes.data.data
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
  if (!bestArtist?.id) return { tracks: [], errorCode: lastError };

  const bestId = String(bestArtist.id);
  const bestName = bestArtist.name || queryName;
  const bestImageUrl =
    bestArtist.picture_big || bestArtist.picture_medium || undefined;
  const topUrl = `https://api.deezer.com/artist/${encodeURIComponent(
    bestId
  )}/top?limit=${Math.max(limit * 2, 8)}`;
  const topRes = await fetchJsonWithTimeout<RawDeezerTopTracks>(topUrl, signal);
  if (!topRes.ok) {
    if (topRes.aborted) return { tracks: [] };
    return {
      tracks: [],
      resolvedArtist: { id: bestId, name: bestName, imageUrl: bestImageUrl },
      errorCode: topRes.errorCode,
    };
  }
  const topPayloadErr = classifyDeezerPayloadError(topRes.data?.error);
  if (topPayloadErr) {
    return {
      tracks: [],
      resolvedArtist: { id: bestId, name: bestName, imageUrl: bestImageUrl },
      errorCode: topPayloadErr,
    };
  }

  return {
    tracks: extractDeezerPreviewTracks(bestName, topRes.data, limit),
    resolvedArtist: { id: bestId, name: bestName, imageUrl: bestImageUrl },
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
): Promise<{
  tracks: PreviewTrack[];
  errorCode?: PreviewFetchErrorCode;
}> {
  if (signal?.aborted) return { tracks: [] };

  const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
    queryName
  )}&entity=song&attribute=artistTerm&limit=18&country=ES`;
  const res = await fetchJsonWithTimeout<RawItunesSongSearch>(url, signal);
  if (!res.ok) {
    if (res.aborted) return { tracks: [] };
    return { tracks: [], errorCode: res.errorCode };
  }

  const directMatches = extractItunesPreviewTracks(queryName, res.data, limit);
  if (directMatches.length > 0) {
    return { tracks: directMatches };
  }

  // Broaden query without attribute=artistTerm for artists indexed under slightly different metadata
  const fallbackUrl = `https://itunes.apple.com/search?term=${encodeURIComponent(
    queryName
  )}&entity=song&limit=15&country=ES`;
  const fallbackRes = await fetchJsonWithTimeout<RawItunesSongSearch>(
    fallbackUrl,
    signal
  );
  if (!fallbackRes.ok) {
    if (fallbackRes.aborted) return { tracks: [] };
    return { tracks: [], errorCode: fallbackRes.errorCode };
  }

  return {
    tracks: extractItunesPreviewTracks(queryName, fallbackRes.data, limit),
  };
}

function isCacheEntryValid(entry: ArtistPreviewResult): boolean {
  if (entry.errorCode) return false;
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

function pickPrimaryError(
  errors: PreviewFetchErrorCode[]
): PreviewFetchErrorCode | undefined {
  if (errors.length === 0) return undefined;
  if (errors.includes('rate_limited')) return 'rate_limited';
  if (errors.includes('network')) return 'network';
  if (errors.includes('timeout')) return 'timeout';
  return errors[0];
}

/**
 * Fetches 30-second audio preview tracks for an artist (0 €, no API keys).
 * - Native iOS/Android: Deezer top tracks first (popularity-ranked), iTunes fallback.
 * - Web: iTunes Search API directly (CORS-safe).
 * - Distinguishes genuine empty catalog responses from transient network/rate-limit errors
 *   and NEVER caches failed requests as empty.
 */
export async function fetchArtistPreviews(
  artistName: string,
  options?: {
    forceRefresh?: boolean;
    limit?: number;
    signal?: AbortSignal;
    deezerId?: string;
  }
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
    const providerErrors: PreviewFetchErrorCode[] = [];

    if (Platform.OS !== 'web') {
      const explicitOrCatalogDeezerId =
        options?.deezerId?.trim() || catalogDeezerIdsByKey.get(artistKey);
      const cachedDeezerArtist =
        !options?.forceRefresh &&
        meta?.deezerArtistId &&
        typeof meta.deezerArtistSavedAt === 'number' &&
        now - meta.deezerArtistSavedAt < DEEZER_ARTIST_ID_TTL_MS
          ? { id: meta.deezerArtistId, name: meta.deezerArtistName }
          : explicitOrCatalogDeezerId
          ? { id: explicitOrCatalogDeezerId, name: cleanedName }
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
      if (deezerRes.errorCode) {
        providerErrors.push(deezerRes.errorCode);
      }
      if (deezerRes.resolvedArtist) {
        if (deezerRes.resolvedArtist.imageUrl) {
          artistImageMemoryCache.set(
            artistKey,
            deezerRes.resolvedArtist.imageUrl
          );
        }
        upsertPersistedMeta(artistKey, {
          deezerArtistId: deezerRes.resolvedArtist.id,
          deezerArtistName: deezerRes.resolvedArtist.name,
          deezerArtistSavedAt: Date.now(),
          ...(deezerRes.resolvedArtist.imageUrl
            ? { artistImageUrl: deezerRes.resolvedArtist.imageUrl }
            : {}),
          emptyUntil: undefined,
        });
      }

      if (tracks.length === 0) {
        const itunesRes = await fetchItunesPreviews(
          cleanedName,
          limit,
          internalSignal
        );
        tracks = itunesRes.tracks;
        if (itunesRes.errorCode) {
          providerErrors.push(itunesRes.errorCode);
        }
      }
    } else {
      const itunesRes = await fetchItunesPreviews(
        cleanedName,
        limit,
        internalSignal
      );
      tracks = itunesRes.tracks;
      if (itunesRes.errorCode) {
        providerErrors.push(itunesRes.errorCode);
      }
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
    if (tracks.length > 0) {
      if (tracks[0].source === 'itunes') {
        upsertPersistedMeta(artistKey, {
          itunesTracks: tracks,
          itunesSavedAt: fetchedAt,
          emptyUntil: undefined,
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
    }

    const primaryError = pickPrimaryError(providerErrors);
    if (primaryError) {
      // Transient/rate-limit failure: surface clear feedback and NEVER poison the empty cache
      return {
        artistKey,
        artistName: artistName.trim(),
        tracks: [],
        fetchedAt,
        errorCode: primaryError,
        errorMessage: getPreviewErrorMessage(primaryError),
      };
    }

    // Genuine catalog miss (providers responded cleanly with 0 matching previews)
    upsertPersistedMeta(artistKey, {
      emptyUntil: fetchedAt + EMPTY_CACHE_TTL_MS,
    });
    const result: ArtistPreviewResult = {
      artistKey,
      artistName: artistName.trim(),
      tracks: [],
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

/**
 * Synchronous check for an already-cached artist photo (Deezer portrait or preview artwork).
 */
export function getCachedArtistImageUrl(artistName: string): string | null {
  const artistKey = normalizeArtistPreviewKey(artistName);
  if (!artistKey) return null;
  const mem = artistImageMemoryCache.get(artistKey);
  if (mem) return mem;
  const persisted = persistedMetaMap?.get(artistKey)?.artistImageUrl;
  if (persisted) {
    artistImageMemoryCache.set(artistKey, persisted);
    return persisted;
  }
  const previewArt = previewCache.get(artistKey)?.tracks[0]?.artworkUrl;
  if (previewArt) return previewArt;
  return null;
}

/**
 * Fetches an official square artist portrait from Deezer (0 €, no API key) and caches it
 * alongside the Deezer artist ID so subsequent audio previews also hit the fast path.
 */
export async function fetchArtistImageUrl(
  artistName: string,
  signal?: AbortSignal,
  options?: { deezerId?: string }
): Promise<string | null> {
  const cleanedName = cleanArtistSearchQuery(artistName);
  const artistKey = normalizeText(cleanedName);
  if (!artistKey) return null;

  if (artistImageMemoryCache.has(artistKey)) {
    return artistImageMemoryCache.get(artistKey) ?? null;
  }

  const metaMap = await loadPersistedMeta();
  if (signal?.aborted) return null;

  const meta = metaMap.get(artistKey);
  if (meta?.artistImageUrl) {
    artistImageMemoryCache.set(artistKey, meta.artistImageUrl);
    return meta.artistImageUrl;
  }

  // Deezer blocks browser CORS; on web fall back to cached iTunes track artwork if present
  if (Platform.OS === 'web') {
    const itunesArt = meta?.itunesTracks?.[0]?.artworkUrl ?? null;
    if (itunesArt) artistImageMemoryCache.set(artistKey, itunesArt);
    return itunesArt;
  }

  const knownDeezerId =
    options?.deezerId?.trim() ||
    meta?.deezerArtistId ||
    catalogDeezerIdsByKey.get(artistKey);

  if (knownDeezerId) {
    const detailUrl = `https://api.deezer.com/artist/${encodeURIComponent(
      knownDeezerId
    )}`;
    const detailRes = await fetchJsonWithTimeout<RawDeezerArtistDetail>(
      detailUrl,
      signal
    );
    if (signal?.aborted) return null;
    if (
      detailRes.ok &&
      !classifyDeezerPayloadError(detailRes.data?.error) &&
      detailRes.data?.id != null
    ) {
      const directImageUrl =
        detailRes.data.picture_big || detailRes.data.picture_medium || null;
      upsertPersistedMeta(artistKey, {
        deezerArtistId: String(detailRes.data.id),
        deezerArtistName: detailRes.data.name || cleanedName,
        deezerArtistSavedAt: Date.now(),
        ...(directImageUrl ? { artistImageUrl: directImageUrl } : {}),
      });
      artistImageMemoryCache.set(artistKey, directImageUrl);
      return directImageUrl;
    }
  }

  const searchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(
    cleanedName
  )}&limit=5`;
  const res = await fetchJsonWithTimeout<RawDeezerArtistSearch>(
    searchUrl,
    signal
  );
  if (!res.ok || signal?.aborted) {
    return null;
  }
  if (classifyDeezerPayloadError(res.data?.error)) {
    return null;
  }

  const candidates = Array.isArray(res.data?.data) ? res.data.data : [];
  const exactMatches = candidates
    .filter(
      (item) =>
        item.id != null &&
        typeof item.name === 'string' &&
        scoreArtistNameMatch(item.name, cleanedName) === 2
    )
    .sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));

  const best = exactMatches[0];
  const imageUrl = best?.picture_big || best?.picture_medium || null;

  if (best?.id) {
    upsertPersistedMeta(artistKey, {
      deezerArtistId: String(best.id),
      deezerArtistName: best.name || cleanedName,
      deezerArtistSavedAt: Date.now(),
      ...(imageUrl ? { artistImageUrl: imageUrl } : {}),
    });
  }

  artistImageMemoryCache.set(artistKey, imageUrl);
  return imageUrl;
}
