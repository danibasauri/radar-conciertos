import fs from 'node:fs';
import path from 'node:path';
import { canonicalArtistKey } from '../../../src/adapters/shared/artistCanonicalization';
import { areArtistLabelsEquivalent } from '../../../src/adapters/shared/deduplication';
import { normalizeText } from '../../../src/adapters/shared/normalization';
import type { Artist, Event, EventsFeedPayload } from '../../../src/types';
import { generateJsonWithGemini, getGeminiApiKey } from '../geminiGrounding';
import { fetchWithRetry, RADAR_BOT_USER_AGENT, runSequentially } from '../http';
import { normalizeGenreTags } from '../sources/shared';

export const DEFAULT_ARTISTS_CACHE_PATH = path.resolve(
  process.cwd(),
  'data/artists-cache.json'
);

export type ArtistEnrichmentSource =
  | 'skiddle'
  | 'deezer'
  | 'itunes'
  | 'gemini'
  | 'catalog';

export interface CachedArtistEntry {
  name: string;
  tags: string[];
  sources: ArtistEnrichmentSource[];
  deezerId?: string;
  spotifyId?: string;
  updatedAt: string;
}

export interface ArtistsCacheFile {
  schemaVersion: 1;
  updatedAt: string;
  artists: Record<string, CachedArtistEntry>;
}

export interface EnrichArtistsOptions {
  cachePath?: string;
  skipExternal?: boolean;
  skipGemini?: boolean;
  /** Max artists to query against Deezer + iTunes per run (default 100). */
  maxDeezerItunesLookups?: number;
  /** Max Gemini batches (each up to 28 artists) per run (default 15). */
  maxGeminiBatches?: number;
  geminiBatchSize?: number;
  delayBetweenLookupsMs?: number;
  now?: Date;
}

export interface ArtistEnrichmentStats {
  totalArtists: number;
  cacheHits: number;
  skiddleHarvested: number;
  deezerMatches: number;
  itunesMatches: number;
  geminiEnriched: number;
  artistsWithTagsBefore: number;
  artistsWithTagsAfter: number;
  cacheTotalEntries: number;
  durationMs: number;
}

/** Official Deezer top-level music genre IDs mapped to our canonical tag vocabulary. */
const DEEZER_GENRE_ID_MAP: Record<number, string[]> = {
  132: ['pop'],
  116: ['rap'],
  152: ['rock'],
  106: ['electronic'],
  85: ['indie'],
  113: ['electronic', 'club'],
  129: ['jazz'],
  165: ['soul'],
  144: ['reggae'],
  464: ['metal'],
  98: ['clásica'],
  466: ['folk'],
  153: ['blues'],
  197: ['latin'],
  169: ['soul', 'funk'],
  173: ['clásica'],
  95: ['infantil'],
  2: ['world'],
  12: ['world'],
  16: ['world'],
  75: ['world'],
  81: ['world'],
  52: ['cantautor'],
};

const BROAD_ONLY_TAGS = new Set([
  'music',
  'musica',
  'pop',
  'rock',
  'alternative',
  'indie',
  'electronic',
  'world',
  'latin',
]);

const SKIP_LOOKUP_PATTERN =
  /(?:symphonic\s+experience|concierto\s+de\s+navidad|conciertos?\s+corales?|jam\s+session|homenaje\s+a|tributo\s+a|antolog[ií]a\s+de|banda\s+municipal|orquesta\s+sinf[oó]nica|festival\s+de\s+|ciclo\s+)/i;

function mergeUniqueTags(existing: string[], incoming: string[], maxTags = 8): string[] {
  const merged: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...existing, ...incoming]) {
    const cleaned = tag.trim();
    const key = normalizeText(cleaned);
    if (!key || key === 'music' || key === 'musica' || seen.has(key)) continue;
    seen.add(key);
    merged.push(cleaned);
    if (merged.length >= maxTags) break;
  }
  return merged;
}

function mergeSources(
  existing: ArtistEnrichmentSource[],
  incoming: ArtistEnrichmentSource[]
): ArtistEnrichmentSource[] {
  return Array.from(new Set([...existing, ...incoming]));
}

export function readArtistsCache(cachePath: string): ArtistsCacheFile {
  try {
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as ArtistsCacheFile;
      if (parsed && parsed.artists && typeof parsed.artists === 'object') {
        return parsed;
      }
    }
  } catch {
    // Fallback to empty cache
  }
  return {
    schemaVersion: 1,
    updatedAt: new Date().toISOString(),
    artists: {},
  };
}

export function writeArtistsCache(cachePath: string, cache: ArtistsCacheFile): void {
  const sortedArtists: Record<string, CachedArtistEntry> = {};
  for (const key of Object.keys(cache.artists).sort((a, b) => a.localeCompare(b))) {
    sortedArtists[key] = cache.artists[key];
  }
  const output: ArtistsCacheFile = {
    schemaVersion: 1,
    updatedAt: cache.updatedAt,
    artists: sortedArtists,
  };
  fs.mkdirSync(path.dirname(cachePath), { recursive: true });
  fs.writeFileSync(cachePath, `${JSON.stringify(output, null, 2)}\n`, 'utf8');
}

export interface RawDeezerArtistSearchResponse {
  data?: Array<{
    id?: number | string;
    name?: string;
    nb_fan?: number;
  }>;
}

export interface RawDeezerAlbumsResponse {
  data?: Array<{
    id?: number | string;
    genre_id?: number;
  }>;
}

export interface RawItunesArtistSearchResponse {
  results?: Array<{
    artistId?: number;
    artistName?: string;
    primaryGenreName?: string;
  }>;
}

/**
 * Pure parser for iTunes Search API (`entity=musicArtist`) response.
 */
export function extractItunesTagsForArtist(
  artistName: string,
  payload: RawItunesArtistSearchResponse
): string[] {
  const results = Array.isArray(payload?.results) ? payload.results : [];
  const exact = results.find(
    (r) =>
      r.artistName &&
      (normalizeText(r.artistName) === normalizeText(artistName) ||
        areArtistLabelsEquivalent(r.artistName, artistName))
  );
  if (!exact?.primaryGenreName) return [];
  const rawGenre = exact.primaryGenreName.trim();
  if (/^(?:music|m[uú]sica)$/i.test(rawGenre)) return [];

  // Split composite iTunes genre strings like "Hip-Hop/Rap" or "R&B/Soul" or "Singer/Songwriter"
  if (/singer\/songwriter/i.test(rawGenre)) {
    return ['cantautor', 'folk'];
  }
  const parts = rawGenre.split(/\s*\/\s*/).filter(Boolean);
  return normalizeGenreTags(parts, { maxTags: 3 });
}

/**
 * Pure parser for Deezer artist search + albums `genre_id` responses.
 */
export function extractDeezerArtistMatch(
  artistName: string,
  searchPayload: RawDeezerArtistSearchResponse
): { deezerId: string } | null {
  const items = Array.isArray(searchPayload?.data) ? searchPayload.data : [];
  const matched = items.find(
    (item) =>
      item.id != null &&
      item.name &&
      (normalizeText(item.name) === normalizeText(artistName) ||
        areArtistLabelsEquivalent(item.name, artistName))
  );
  return matched ? { deezerId: String(matched.id) } : null;
}

export function extractDeezerTagsFromAlbums(
  albumsPayload: RawDeezerAlbumsResponse
): string[] {
  const albums = Array.isArray(albumsPayload?.data) ? albumsPayload.data : [];
  const found: string[] = [];
  for (const album of albums) {
    if (typeof album?.genre_id === 'number' && DEEZER_GENRE_ID_MAP[album.genre_id]) {
      found.push(...DEEZER_GENRE_ID_MAP[album.genre_id]);
    }
  }
  return mergeUniqueTags([], found, 3);
}

async function lookupItunesTags(artistName: string): Promise<string[]> {
  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(artistName)}&entity=musicArtist&limit=5`;
    const res = await fetchWithRetry(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      userAgent: RADAR_BOT_USER_AGENT,
      timeoutMs: 5_000,
      maxRetries: 1,
      baseBackoffMs: 500,
    });
    if (!res.ok) return [];
    const payload = (await res.json()) as RawItunesArtistSearchResponse;
    return extractItunesTagsForArtist(artistName, payload);
  } catch {
    return [];
  }
}

async function lookupDeezerTags(
  artistName: string
): Promise<{ tags: string[]; deezerId?: string }> {
  try {
    const searchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=3`;
    const searchRes = await fetchWithRetry(searchUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      userAgent: RADAR_BOT_USER_AGENT,
      timeoutMs: 5_000,
      maxRetries: 1,
      baseBackoffMs: 500,
    });
    if (!searchRes.ok) return { tags: [] };
    const searchJson = (await searchRes.json()) as RawDeezerArtistSearchResponse;
    const match = extractDeezerArtistMatch(artistName, searchJson);
    if (!match) return { tags: [] };

    const albumsUrl = `https://api.deezer.com/artist/${encodeURIComponent(match.deezerId)}/albums?limit=3`;
    const albumsRes = await fetchWithRetry(albumsUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      userAgent: RADAR_BOT_USER_AGENT,
      timeoutMs: 5_000,
      maxRetries: 1,
      baseBackoffMs: 500,
    });
    if (!albumsRes.ok) return { tags: [], deezerId: match.deezerId };
    const albumsJson = (await albumsRes.json()) as RawDeezerAlbumsResponse;
    return {
      tags: extractDeezerTagsFromAlbums(albumsJson),
      deezerId: match.deezerId,
    };
  } catch {
    return { tags: [] };
  }
}

interface GeminiBatchTagResponse {
  artists?: Array<{
    name?: string;
    tags?: string[];
  }>;
}

async function enrichBatchWithGemini(
  batch: Array<{ name: string; cityHint?: string; existingTags: string[] }>
): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>();
  const lines = batch
    .map(
      (item, idx) =>
        `${idx + 1}. "${item.name}"${item.cityHint ? ` (ciudad bolo: ${item.cityHint})` : ''}${item.existingTags.length > 0 ? ` [tags actuales: ${item.existingTags.join(', ')}]` : ''}`
    )
    .join('\n');

  const prompt = `Eres un experto en música independiente, electrónica, rock, escena vasca (Euskadi/Navarra) y española.
Clasifica cada artista/proyecto de la lista con 2 a 4 tags concisos en minúsculas.

Vocabulario preferente (puedes añadir micro-géneros limpios en minúsculas con guiones como "shoegaze", "dream-pop", "psychedelic", "uk-garage", "breakbeat", "synthpop", "americana", "garage-rock", "math-rock", "krautrock", "dub", "ska"):
- Escena/categoría fuerte (MUY IMPORTANTE si aplica): "tributo", "coral", "clásica", "gospel", "infantil", "musical", "verbena", "euskal-scene", "spanish-indie"
- Géneros: "electronic", "techno", "house", "club", "ambient", "experimental", "indie", "indie-rock", "indie-pop", "post-punk", "punk", "rock", "metal", "jazz", "blues", "soul", "funk", "folk", "rap", "flamenco", "cantautor", "reggae", "pop"

Reglas:
- Si es una banda tributo/covers (ej. tributo a ABBA, Queen, Fito, etc.), incluye SIEMPRE "tributo".
- Si es coro/orquesta/banda sinfónica/música de cine, incluye "clásica" o "coral".
- Si es una banda o artista de Euskadi/Navarra, añade "euskal-scene" junto a su género real.
- Si realmente no reconoces el nombre en absoluto, devuelve "tags": [] (no inventes géneros al azar).

Artistas:
${lines}

Devuelve ÚNICAMENTE JSON válido con este formato exacto:
{
  "artists": [
    { "name": "Nombre exacto", "tags": ["tag1", "tag2"] }
  ]
}`;

  const response = await generateJsonWithGemini<GeminiBatchTagResponse>(prompt, {
    timeoutMs: 40_000,
    temperature: 0.1,
  });

  for (const item of response?.artists ?? []) {
    if (!item?.name || !Array.isArray(item.tags)) continue;
    const normTags = normalizeGenreTags(item.tags, { maxTags: 5 });
    result.set(normalizeText(item.name), normTags);
  }
  return result;
}

function isLookupEligibleArtist(name: string): boolean {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 52) return false;
  if (SKIP_LOOKUP_PATTERN.test(trimmed)) return false;
  if (/^["«“].*["»”]$/.test(trimmed)) return false;
  return true;
}

function needsDeepTagging(tags: string[]): boolean {
  if (tags.length === 0) return true;
  if (tags.length === 1 && BROAD_ONLY_TAGS.has(normalizeText(tags[0]))) {
    return true;
  }
  return false;
}

/**
 * Enriches `payload.artists` (and solo/duo `event.inferredTags`) using a persistent
 * cache (`data/artists-cache.json`) combining:
 * 1. Skiddle & provider genres already harvested (0 HTTP calls)
 * 2. iTunes Search API + Deezer Search API (0 €, no API key)
 * 3. Gemini (`gemini-3.5-flash-lite`) batched fallback for micro-genres & Basque/local bands
 */
export async function enrichFeedArtists(
  payload: EventsFeedPayload,
  options?: EnrichArtistsOptions
): Promise<{
  payload: EventsFeedPayload;
  stats: ArtistEnrichmentStats;
}> {
  const startedAt = Date.now();
  const now = options?.now ?? new Date();
  const nowIso = now.toISOString();
  const cachePath = options?.cachePath ?? DEFAULT_ARTISTS_CACHE_PATH;
  const maxDeezerItunesLookups = options?.maxDeezerItunesLookups ?? 100;
  const maxGeminiBatches = options?.maxGeminiBatches ?? 15;
  const geminiBatchSize = options?.geminiBatchSize ?? 28;
  const delayBetweenLookupsMs = options?.delayBetweenLookupsMs ?? 120;

  const cache = readArtistsCache(cachePath);
  const artistsWithTagsBefore = payload.artists.filter((a) => a.tags.length > 0).length;

  // Map artistId -> first event city hint + Skiddle eligibility.
  // Only harvest Skiddle tags from focused small-lineup (<= 2) non-festival shows
  // so broad festival genres (e.g. "house, rock, pop, rap") never pollute individual artists.
  const artistCityHint = new Map<string, string>();
  const skiddleFocusedTagArtistIds = new Set<string>();
  const skiddleAnyArtistIds = new Set<string>();
  for (const event of payload.events) {
    const isFocusedSkiddleShow =
      event.source === 'skiddle' &&
      event.kind !== 'festival' &&
      event.lineup.length <= 2;
    for (const entry of event.lineup) {
      if (!artistCityHint.has(entry.artistId) && event.municipality) {
        artistCityHint.set(entry.artistId, event.municipality);
      }
      if (event.source === 'skiddle') {
        skiddleAnyArtistIds.add(entry.artistId);
        if (isFocusedSkiddleShow) {
          skiddleFocusedTagArtistIds.add(entry.artistId);
        }
      }
    }
  }

  let cacheHits = 0;
  let skiddleHarvested = 0;
  let deezerMatches = 0;
  let itunesMatches = 0;
  let geminiEnriched = 0;
  let cacheDirty = false;

  // Helper to resolve an existing cache entry by exact normalized name OR canonical artist key
  // (so variants like "Peiremans +" and "Peiremans+" share the same cached tags).
  const cacheKeyByCanonKey = new Map<string, string>();
  for (const existingKey of Object.keys(cache.artists)) {
    const cKey = canonicalArtistKey(existingKey);
    if (cKey && !cacheKeyByCanonKey.has(cKey)) {
      cacheKeyByCanonKey.set(cKey, existingKey);
    }
  }
  const resolveCacheLookup = (
    name: string
  ): { key: string; entry?: CachedArtistEntry } => {
    const normKey = normalizeText(name);
    if (!normKey) return { key: '' };
    if (cache.artists[normKey]) {
      return { key: normKey, entry: cache.artists[normKey] };
    }
    const canonKey = canonicalArtistKey(name);
    const aliasKey = canonKey ? cacheKeyByCanonKey.get(canonKey) : undefined;
    if (aliasKey && cache.artists[aliasKey]) {
      return { key: aliasKey, entry: cache.artists[aliasKey] };
    }
    return { key: normKey, entry: undefined };
  };

  // Stage 0: Apply existing cache & harvest Skiddle/curated tags into cache
  const enrichedById = new Map<string, Artist>();
  const lookupQueue: Artist[] = [];

  for (const artist of payload.artists) {
    const { key, entry: cached } = resolveCacheLookup(artist.name);
    if (!key) {
      enrichedById.set(artist.id, artist);
      continue;
    }

    let mergedTags = [...artist.tags];
    let spotifyId = artist.externalIds?.spotifyId;

    if (cached) {
      cacheHits += 1;
      mergedTags = mergeUniqueTags(mergedTags, cached.tags);
      spotifyId = spotifyId ?? cached.spotifyId;
    }

    // Harvest focused Skiddle tags + Spotify IDs into cache for future reuse across providers
    const harvestableTags = skiddleFocusedTagArtistIds.has(artist.id)
      ? artist.tags
      : [];
    if (
      skiddleAnyArtistIds.has(artist.id) &&
      (harvestableTags.length > 0 || spotifyId)
    ) {
      const nextTags = mergeUniqueTags(cached?.tags ?? [], harvestableTags);
      const nextSources = mergeSources(
        cached?.sources ?? [],
        harvestableTags.length > 0 ? ['skiddle'] : []
      );
      if (
        !cached ||
        nextTags.length > cached.tags.length ||
        (spotifyId && !cached.spotifyId)
      ) {
        cache.artists[key] = {
          name: artist.name,
          tags: nextTags,
          sources: nextSources,
          deezerId: cached?.deezerId,
          spotifyId: spotifyId ?? cached?.spotifyId,
          updatedAt: nowIso,
        };
        if (harvestableTags.length > 0) {
          skiddleHarvested += 1;
        }
        cacheDirty = true;
      }
    }

    const updatedArtist: Artist = {
      ...artist,
      tags: mergedTags,
      externalIds: spotifyId
        ? { ...(artist.externalIds ?? {}), spotifyId }
        : artist.externalIds,
    };
    enrichedById.set(artist.id, updatedArtist);

    // Queue artists not yet externally looked up that still have 0 tags (or only 1 broad tag)
    const alreadyLookedUpExternally = Boolean(
      cached &&
        cached.sources.some(
          (s) => s === 'deezer' || s === 'itunes' || s === 'gemini'
        )
    );
    if (
      !options?.skipExternal &&
      !alreadyLookedUpExternally &&
      needsDeepTagging(mergedTags) &&
      isLookupEligibleArtist(artist.name)
    ) {
      lookupQueue.push(updatedArtist);
    }
  }

  // Prioritize 0-tag artists ahead of 1-broad-tag artists
  lookupQueue.sort((a, b) => a.tags.length - b.tags.length || a.name.localeCompare(b.name));

  // Stage 1: iTunes + Deezer lookups (0 €, no API key) for 0-tag AND single-broad-tag artists
  // (`lookupQueue` is already sorted with 0-tag artists ahead of 1-broad-tag artists).
  const deezerItunesCandidates = lookupQueue
    .filter((a) => needsDeepTagging(a.tags))
    .slice(0, maxDeezerItunesLookups);

  await runSequentially(
    deezerItunesCandidates,
    delayBetweenLookupsMs,
    async (artist) => {
      const { key, entry: existing } = resolveCacheLookup(artist.name);
      if (!key) return;
      let tags = [...(existing?.tags ?? artist.tags)];
      const sources: ArtistEnrichmentSource[] = [...(existing?.sources ?? [])];
      let deezerId = existing?.deezerId;

      const itunesTags = await lookupItunesTags(artist.name);
      if (itunesTags.length > 0) {
        tags = mergeUniqueTags(tags, itunesTags);
        sources.push('itunes');
        itunesMatches += 1;
      }

      if (tags.length === 0 || (tags.length === 1 && BROAD_ONLY_TAGS.has(tags[0]))) {
        const deezer = await lookupDeezerTags(artist.name);
        if (deezer.deezerId) deezerId = deezer.deezerId;
        if (deezer.tags.length > 0) {
          tags = mergeUniqueTags(tags, deezer.tags);
          sources.push('deezer');
          deezerMatches += 1;
        }
      }

      if (tags.length > 0 || deezerId) {
        cache.artists[key] = {
          name: artist.name,
          tags,
          sources: mergeSources(sources, tags.length > 0 ? [] : ['catalog']),
          deezerId,
          spotifyId: artist.externalIds?.spotifyId ?? existing?.spotifyId,
          updatedAt: nowIso,
        };
        cacheDirty = true;
        enrichedById.set(artist.id, { ...artist, tags });
      }
    }
  );

  // Stage 2: Gemini batched fallback (`gemini-3.5-flash-lite`) for remaining untagged or broad-only local/micro-genre artists
  if (!options?.skipExternal && !options?.skipGemini && getGeminiApiKey()) {
    const geminiCandidates = lookupQueue
      .map((a) => enrichedById.get(a.id) ?? a)
      .filter((a) => needsDeepTagging(a.tags))
      .slice(0, maxGeminiBatches * geminiBatchSize);

    const batches: Artist[][] = [];
    for (let i = 0; i < geminiCandidates.length; i += geminiBatchSize) {
      batches.push(geminiCandidates.slice(i, i + geminiBatchSize));
    }

    await runSequentially(batches, 650, async (batch) => {
      try {
        const batchInput = batch.map((a) => ({
          name: a.name,
          cityHint: artistCityHint.get(a.id),
          existingTags: a.tags,
        }));
        const tagMap = await enrichBatchWithGemini(batchInput);

        for (const artist of batch) {
          const { key, entry: existing } = resolveCacheLookup(artist.name);
          if (!key) continue;
          const geminiTags = tagMap.get(normalizeText(artist.name)) ?? [];
          const mergedTags = mergeUniqueTags(
            existing?.tags ?? artist.tags,
            geminiTags
          );

          cache.artists[key] = {
            name: artist.name,
            tags: mergedTags,
            sources: mergeSources(existing?.sources ?? [], ['gemini']),
            deezerId: existing?.deezerId,
            spotifyId: artist.externalIds?.spotifyId ?? existing?.spotifyId,
            updatedAt: nowIso,
          };
          cacheDirty = true;

          if (geminiTags.length > 0) {
            geminiEnriched += 1;
          }
          enrichedById.set(artist.id, { ...artist, tags: mergedTags });
        }
      } catch {
        // Non-fatal: retain Deezer/iTunes/existing tags and retry uncached artists on next run
      }
    });
  }

  if (cacheDirty) {
    cache.updatedAt = nowIso;
    writeArtistsCache(cachePath, cache);
  }

  // Stage 3: Propagate enriched artist tags back onto payload.artists and untagged/broad-only solo/duo events
  const finalArtists = payload.artists.map((a) => enrichedById.get(a.id) ?? a);
  const finalEvents: Event[] = payload.events.map((event) => {
    const existingInferred = event.inferredTags ?? [];
    if (
      event.lineup.length > 2 ||
      (existingInferred.length > 0 && !needsDeepTagging(existingInferred))
    ) {
      return event;
    }
    const derived: string[] = [...existingInferred];
    for (const entry of event.lineup) {
      const artist = enrichedById.get(entry.artistId);
      if (artist && artist.tags.length > 0) {
        derived.push(...artist.tags);
      }
    }
    const cleanDerived = mergeUniqueTags([], derived, 5);
    if (cleanDerived.length <= existingInferred.length) return event;
    return {
      ...event,
      inferredTags: cleanDerived,
    };
  });

  const artistsWithTagsAfter = finalArtists.filter((a) => a.tags.length > 0).length;

  return {
    payload: {
      ...payload,
      artists: finalArtists,
      events: finalEvents,
    },
    stats: {
      totalArtists: finalArtists.length,
      cacheHits,
      skiddleHarvested,
      deezerMatches,
      itunesMatches,
      geminiEnriched,
      artistsWithTagsBefore,
      artistsWithTagsAfter,
      cacheTotalEntries: Object.keys(cache.artists).length,
      durationMs: Date.now() - startedAt,
    },
  };
}

export interface EnrichArtistNamesOptions {
  cachePath?: string;
  /** Optional extra seed tags map (e.g. harvested from public/events.json) */
  seedTagsByNormName?: Record<string, string[]>;
  /** Max Gemini batches per run (default 150) */
  maxGeminiBatches?: number;
  /** Artists per Gemini batch (default 45) */
  geminiBatchSize?: number;
  /** Skip network Gemini lookups and only apply cache + seedTagsByNormName */
  skipGemini?: boolean;
  /** Delay between Gemini batches in ms (default 350) */
  delayBetweenBatchesMs?: number;
  /** Progress logger */
  onProgress?: (msg: string) => void;
}

/**
 * Enriches an arbitrary list of artist names (e.g. historical festival lineups)
 * reusing the shared persistent `data/artists-cache.json` and the exact same Gemini
 * genre vocabulary as `enrichFeedArtists`. Returns a compact `normName -> tags[]` map.
 */
export async function enrichArtistNamesIntoCache(
  artistNames: string[],
  options?: EnrichArtistNamesOptions
): Promise<{
  artistTags: Record<string, string[]>;
  totalUnique: number;
  taggedCount: number;
  cacheHits: number;
  geminiEnriched: number;
}> {
  const cachePath = options?.cachePath ?? DEFAULT_ARTISTS_CACHE_PATH;
  const maxGeminiBatches = options?.maxGeminiBatches ?? 40;
  const geminiBatchSize = options?.geminiBatchSize ?? 30;
  const delayMs = options?.delayBetweenBatchesMs ?? 4_200;
  const nowIso = new Date().toISOString();

  const cache = readArtistsCache(cachePath);
  const uniqueByNorm = new Map<string, string>();
  for (const raw of artistNames) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    const key = normalizeText(clean);
    if (!key || uniqueByNorm.has(key)) continue;
    uniqueByNorm.set(key, clean);
  }

  let cacheHits = 0;
  let geminiEnriched = 0;
  let cacheDirty = false;
  const seedMap = options?.seedTagsByNormName ?? {};

  const toQuery: Array<{ key: string; name: string; existingTags: string[] }> = [];

  for (const [key, name] of uniqueByNorm.entries()) {
    const cached = cache.artists[key];
    const seedTags = seedMap[key] ?? [];
    let merged = mergeUniqueTags(cached?.tags ?? [], seedTags, 5);

    if (cached && cached.tags.length > 0) {
      cacheHits += 1;
    }

    if (seedTags.length > 0 && (!cached || merged.length > cached.tags.length)) {
      cache.artists[key] = {
        name: cached?.name ?? name,
        tags: merged,
        sources: mergeSources(cached?.sources ?? [], ['catalog']),
        deezerId: cached?.deezerId,
        spotifyId: cached?.spotifyId,
        updatedAt: nowIso,
      };
      cacheDirty = true;
    }

    const alreadyQueriedGemini = Boolean(cached?.sources.includes('gemini'));
    if (
      !options?.skipGemini &&
      !alreadyQueriedGemini &&
      needsDeepTagging(merged) &&
      isLookupEligibleArtist(name)
    ) {
      toQuery.push({ key, name, existingTags: merged });
    }
  }

  if (cacheDirty) {
    cache.updatedAt = nowIso;
    writeArtistsCache(cachePath, cache);
    cacheDirty = false;
  }

  if (!options?.skipGemini && getGeminiApiKey() && toQuery.length > 0) {
    const capped = toQuery.slice(0, maxGeminiBatches * geminiBatchSize);
    const batches: Array<typeof capped> = [];
    for (let i = 0; i < capped.length; i += geminiBatchSize) {
      batches.push(capped.slice(i, i + geminiBatchSize));
    }

    options?.onProgress?.(
      `Enriching ${capped.length}/${toQuery.length} untagged historical artists in ${batches.length} Gemini batches...`
    );

    let consecutiveRateLimits = 0;

    for (let bIdx = 0; bIdx < batches.length; bIdx += 1) {
      const batch = batches[bIdx];
      let attempt = 0;
      let succeeded = false;

      while (attempt < 2 && !succeeded) {
        attempt += 1;
        try {
          const tagMap = await enrichBatchWithGemini(
            batch.map((item) => ({
              name: item.name,
              existingTags: item.existingTags,
            }))
          );

          consecutiveRateLimits = 0;
          succeeded = true;

          let batchHits = 0;
          for (const item of batch) {
            const existing = cache.artists[item.key];
            const geminiTags = tagMap.get(item.key) ?? [];
            const mergedTags = mergeUniqueTags(
              existing?.tags ?? item.existingTags,
              geminiTags,
              5
            );
            cache.artists[item.key] = {
              name: existing?.name ?? item.name,
              tags: mergedTags,
              sources: mergeSources(existing?.sources ?? [], ['gemini']),
              deezerId: existing?.deezerId,
              spotifyId: existing?.spotifyId,
              updatedAt: nowIso,
            };
            cacheDirty = true;
            if (geminiTags.length > 0) {
              geminiEnriched += 1;
              batchHits += 1;
            }
          }

          if (cacheDirty && ((bIdx + 1) % 5 === 0 || bIdx + 1 === batches.length)) {
            cache.updatedAt = nowIso;
            writeArtistsCache(cachePath, cache);
            cacheDirty = false;
          }

          if (bIdx === 0 || (bIdx + 1) % 5 === 0 || bIdx + 1 === batches.length) {
            options?.onProgress?.(
              `  completed ${bIdx + 1}/${batches.length} batches (+${batchHits} in batch, total gemini=${geminiEnriched})`
            );
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isRateLimit = msg.includes('HTTP 429');
          if (isRateLimit && attempt === 1) {
            options?.onProgress?.(
              `  [rate-limit] batch ${bIdx + 1}/${batches.length} hit 429; waiting 15s before retry...`
            );
            await new Promise((resolve) => setTimeout(resolve, 15_000));
            continue;
          }
          options?.onProgress?.(
            `  [warn] batch ${bIdx + 1}/${batches.length} failed: ${msg.slice(0, 140)}`
          );
          if (isRateLimit) {
            consecutiveRateLimits += 1;
          }
          break;
        }
      }

      if (consecutiveRateLimits >= 3) {
        options?.onProgress?.(
          `  [stop] Stopping early after ${consecutiveRateLimits} consecutive HTTP 429 responses (progress saved).`
        );
        break;
      }

      if (bIdx + 1 < batches.length && delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
    }

    if (cacheDirty) {
      cache.updatedAt = nowIso;
      writeArtistsCache(cachePath, cache);
    }
  }

  const artistTags: Record<string, string[]> = {};
  const sortedKeys = Array.from(uniqueByNorm.keys()).sort((a, b) =>
    a.localeCompare(b)
  );
  for (const key of sortedKeys) {
    const tags = cache.artists[key]?.tags;
    if (tags && tags.length > 0) {
      artistTags[key] = tags.slice(0, 4);
    }
  }

  return {
    artistTags,
    totalUnique: uniqueByNorm.size,
    taggedCount: Object.keys(artistTags).length,
    cacheHits,
    geminiEnriched,
  };
}
