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
  /** Ordered list of similar artist names (closest first) */
  similarArtists?: string[];
  similarSource?: 'deezer' | 'gemini' | 'none';
  similarCheckedAt?: string;
  /** Timestamp when Deezer `/related` specifically checked this artist (distinct from Gemini-only fills) */
  deezerSimilarCheckedAt?: string;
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
  skipSimilar?: boolean;
  /** Max artists to query against Deezer + iTunes per run (default 100). */
  maxDeezerItunesLookups?: number;
  /** Max artists to query against Deezer `/related` per run (default 250; use Infinity for full backfill). */
  maxSimilarLookups?: number;
  /** Max Gemini batches (each up to 28 artists) per run (default 15). */
  maxGeminiBatches?: number;
  geminiBatchSize?: number;
  delayBetweenLookupsMs?: number;
  similarDelayMs?: number;
  /** Polite pause between sequential Gemini batches (default 3500ms to respect free-tier RPM). */
  geminiDelayMs?: number;
  onProgress?: (msg: string) => void;
  now?: Date;
}

export interface ArtistEnrichmentStats {
  totalArtists: number;
  cacheHits: number;
  skiddleHarvested: number;
  deezerMatches: number;
  itunesMatches: number;
  geminiEnriched: number;
  similarDeezerEnriched: number;
  similarGeminiEnriched: number;
  artistsWithTagsBefore: number;
  artistsWithTagsAfter: number;
  artistsWithSimilarAfter: number;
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
  /(?:symphonic\s+experience|concierto\s+de\s+navidad|conciertos?\s+corales?|jam\s+session|homenaje\s+a|tributo\s+a|antolog[ií]a\s+de|banda\s+municipal|orquesta\s+sinf[oó]nica|festival\s+de\s+|ciclo\s+|^(?:fever|nochevieja|carnaval|halloween|perreo(?:\s+intenso)?|tardeo|petardeo)$)/i;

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
  error?: {
    type?: string;
    message?: string;
    code?: number;
  };
}

export interface RawDeezerAlbumsResponse {
  data?: Array<{
    id?: number | string;
    genre_id?: number;
  }>;
  error?: {
    type?: string;
    message?: string;
    code?: number;
  };
}

export interface RawDeezerRelatedResponse {
  data?: Array<{
    id?: number | string;
    name?: string;
    nb_fan?: number;
  }>;
  error?: {
    type?: string;
    message?: string;
    code?: number;
  };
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
 * Pure parser for Deezer artist search response.
 * Picks the exact/canonical match with the highest fan count to avoid homonym noise.
 */
export function extractDeezerArtistMatch(
  artistName: string,
  searchPayload: RawDeezerArtistSearchResponse
): { deezerId: string } | null {
  const items = Array.isArray(searchPayload?.data) ? searchPayload.data : [];
  const normTarget = normalizeText(artistName);
  const canonTarget = canonicalArtistKey(artistName);
  const targetIsTribute = /\b(?:tribute|tributo|karaoke|covers?)\b/i.test(artistName);

  const exactMatches = items.filter(
    (item) =>
      item.id != null &&
      item.name &&
      (normalizeText(item.name) === normTarget ||
        (canonTarget && canonicalArtistKey(item.name) === canonTarget))
  );
  if (exactMatches.length > 0) {
    exactMatches.sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));
    return { deezerId: String(exactMatches[0].id) };
  }

  const looseMatches = items.filter((item) => {
    if (item.id == null || !item.name) return false;
    if (
      !targetIsTribute &&
      /\b(?:tribute|tributo|karaoke|covers?)\b/i.test(item.name)
    ) {
      return false;
    }
    return areArtistLabelsEquivalent(item.name, artistName);
  });
  if (looseMatches.length === 0) return null;

  looseMatches.sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));
  return { deezerId: String(looseMatches[0].id) };
}

/**
 * Pure parser for Deezer `/artist/{id}/related` response.
 * Preserves Deezer's relevance ordering while deduplicating and stripping self-references.
 */
export function extractDeezerRelatedArtists(
  artistName: string,
  relatedPayload: RawDeezerRelatedResponse,
  maxCount = 15
): string[] {
  const items = Array.isArray(relatedPayload?.data) ? relatedPayload.data : [];
  const selfCanon = canonicalArtistKey(artistName);
  const selfNorm = normalizeText(artistName);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const item of items) {
    const clean = typeof item?.name === 'string' ? item.name.trim() : '';
    if (!clean || clean.length < 2 || clean.length > 60) continue;
    const norm = normalizeText(clean);
    const canon = canonicalArtistKey(clean) || norm;
    if (!canon || canon === selfCanon || norm === selfNorm || seen.has(canon)) {
      continue;
    }
    seen.add(canon);
    out.push(clean);
    if (out.length >= maxCount) break;
  }

  return out;
}

function cleanSimilarNames(
  artistName: string,
  rawNames?: string[],
  maxCount = 15
): string[] {
  if (!Array.isArray(rawNames) || rawNames.length === 0) return [];
  const selfCanon = canonicalArtistKey(artistName);
  const selfNorm = normalizeText(artistName);
  const seen = new Set<string>();
  const out: string[] = [];

  for (const raw of rawNames) {
    if (typeof raw !== 'string') continue;
    const clean = raw.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 2 || clean.length > 60) continue;
    const norm = normalizeText(clean);
    const canon = canonicalArtistKey(clean) || norm;
    if (!canon || canon === selfCanon || norm === selfNorm || seen.has(canon)) {
      continue;
    }
    seen.add(canon);
    out.push(clean);
    if (out.length >= maxCount) break;
  }
  return out;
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
    const searchResult =
      await fetchDeezerJsonWithQuotaGuard<RawDeezerArtistSearchResponse>(searchUrl);
    if (!searchResult.data) return { tags: [] };
    const match = extractDeezerArtistMatch(artistName, searchResult.data);
    if (!match) return { tags: [] };

    const albumsUrl = `https://api.deezer.com/artist/${encodeURIComponent(match.deezerId)}/albums?limit=3`;
    const albumsResult =
      await fetchDeezerJsonWithQuotaGuard<RawDeezerAlbumsResponse>(albumsUrl);
    if (!albumsResult.data) return { tags: [], deezerId: match.deezerId };
    return {
      tags: extractDeezerTagsFromAlbums(albumsResult.data),
      deezerId: match.deezerId,
    };
  } catch {
    return { tags: [] };
  }
}

async function fetchDeezerJsonWithQuotaGuard<
  T extends { error?: { code?: number; message?: string } }
>(url: string): Promise<{ data: T | null; quotaLimited: boolean }> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const res = await fetchWithRetry(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        userAgent: RADAR_BOT_USER_AGENT,
        timeoutMs: 6_000,
        maxRetries: 1,
        baseBackoffMs: 700,
      });
      if (!res.ok) return { data: null, quotaLimited: res.status === 429 };
      const json = (await res.json()) as T;
      if (json?.error?.code === 4) {
        // Deezer returns HTTP 200 with error code 4 on quota throttling
        if (attempt === 0) {
          await new Promise((resolve) => setTimeout(resolve, 3_200));
          continue;
        }
        return { data: null, quotaLimited: true };
      }
      return { data: json, quotaLimited: false };
    } catch {
      return { data: null, quotaLimited: false };
    }
  }
  return { data: null, quotaLimited: true };
}

export async function lookupDeezerSimilar(
  artistName: string,
  existingDeezerId?: string
): Promise<{
  deezerId?: string;
  similarArtists: string[];
  quotaLimited: boolean;
}> {
  let deezerId = existingDeezerId;

  if (!deezerId) {
    const searchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(artistName)}&limit=5`;
    const search = await fetchDeezerJsonWithQuotaGuard<RawDeezerArtistSearchResponse>(
      searchUrl
    );
    if (search.quotaLimited) {
      return { deezerId: undefined, similarArtists: [], quotaLimited: true };
    }
    if (!search.data) {
      return { deezerId: undefined, similarArtists: [], quotaLimited: false };
    }
    const match = extractDeezerArtistMatch(artistName, search.data);
    if (!match) {
      return { deezerId: undefined, similarArtists: [], quotaLimited: false };
    }
    deezerId = match.deezerId;
  }

  const relatedUrl = `https://api.deezer.com/artist/${encodeURIComponent(deezerId)}/related?limit=18`;
  const related = await fetchDeezerJsonWithQuotaGuard<RawDeezerRelatedResponse>(
    relatedUrl
  );
  if (related.quotaLimited) {
    return { deezerId, similarArtists: [], quotaLimited: true };
  }
  const similarArtists = related.data
    ? extractDeezerRelatedArtists(artistName, related.data, 15)
    : [];
  return { deezerId, similarArtists, quotaLimited: false };
}

interface GeminiBatchTagResponse {
  artists?: Array<{
    name?: string;
    tags?: string[];
    similar?: string[];
  }>;
}

async function enrichBatchWithGemini(
  batch: Array<{ name: string; cityHint?: string; existingTags: string[] }>
): Promise<Map<string, { tags: string[]; similar: string[] }>> {
  const result = new Map<string, { tags: string[]; similar: string[] }>();
  const lines = batch
    .map(
      (item, idx) =>
        `${idx + 1}. "${item.name}"${item.cityHint ? ` (ciudad bolo: ${item.cityHint})` : ''}${item.existingTags.length > 0 ? ` [tags actuales: ${item.existingTags.join(', ')}]` : ''}`
    )
    .join('\n');

  const prompt = `Eres un experto en música independiente, electrónica, rock, escena vasca (Euskadi/Navarra) y española.
Para cada artista/proyecto de la lista devuelve:
1) "tags": de 2 a 4 tags concisos en minúsculas.
2) "similar": de 4 a 6 artistas reales con sonido y escena muy afines (nombres exactos, priorizando referentes conocidos de su misma escena).

Vocabulario preferente para "tags" (puedes añadir micro-géneros limpios en minúsculas con guiones como "shoegaze", "dream-pop", "psychedelic", "uk-garage", "breakbeat", "synthpop", "americana", "garage-rock", "math-rock", "krautrock", "dub", "ska"):
- Escena/categoría fuerte (MUY IMPORTANTE si aplica): "tributo", "coral", "clásica", "gospel", "infantil", "musical", "verbena", "euskal-scene", "spanish-indie"
- Géneros: "electronic", "techno", "house", "club", "ambient", "experimental", "indie", "indie-rock", "indie-pop", "post-punk", "punk", "rock", "metal", "jazz", "blues", "soul", "funk", "folk", "rap", "flamenco", "cantautor", "reggae", "pop"

Reglas:
- Si NO es un artista o grupo musical (monologuista, cómico/stand-up, humorista, mago, podcaster o compañía de teatro — ej. David Guapo, Galder Varas, Luis Piedrahita), devuelve SIEMPRE "tags": ["comedia"] (o ["teatro"] / ["podcast"]) y "similar": []. NO inventes géneros musicales como "pop" o "rock".
- Si es una banda tributo/covers (ej. tributo a ABBA, Queen, Fito, etc.), incluye SIEMPRE "tributo".
- Si es coro/orquesta/banda sinfónica/música de cine, incluye "clásica" o "coral".
- Si es una banda o artista de Euskadi/Navarra, añade "euskal-scene" junto a su género real.
- Si realmente no reconoces el nombre en absoluto, devuelve "tags": [] y "similar": [] (no inventes datos al azar).

Artistas:
${lines}

Devuelve ÚNICAMENTE JSON válido con este formato exacto:
{
  "artists": [
    { "name": "Nombre exacto", "tags": ["tag1", "tag2"], "similar": ["Artista Similar 1", "Artista Similar 2"] }
  ]
}`;

  const response = await generateJsonWithGemini<GeminiBatchTagResponse>(prompt, {
    timeoutMs: 45_000,
    temperature: 0.1,
  });

  for (const item of response?.artists ?? []) {
    if (!item?.name) continue;
    const normTags = Array.isArray(item.tags)
      ? normalizeGenreTags(item.tags, { maxTags: 5 })
      : [];
    const similar = cleanSimilarNames(item.name, item.similar, 8);
    result.set(normalizeText(item.name), { tags: normTags, similar });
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
  const maxDeezerItunesLookups = options?.maxDeezerItunesLookups ?? 250;
  const maxSimilarLookups = options?.skipSimilar
    ? 0
    : options?.maxSimilarLookups ?? 250;
  const maxGeminiBatches = options?.maxGeminiBatches ?? 15;
  const geminiBatchSize = options?.geminiBatchSize ?? 28;
  const delayBetweenLookupsMs = options?.delayBetweenLookupsMs ?? 120;
  const similarDelayMs = options?.similarDelayMs ?? 220;
  const geminiDelayMs = options?.geminiDelayMs ?? 3_500;

  const cache = readArtistsCache(cachePath);
  const artistsWithTagsBefore = payload.artists.filter((a) => a.tags.length > 0).length;

  // Map artistId -> first event city hint, earliest event date, and Skiddle eligibility.
  // Only harvest Skiddle tags from focused small-lineup (<= 2) non-festival shows
  // so broad festival genres (e.g. "house, rock, pop, rap") never pollute individual artists.
  const artistCityHint = new Map<string, string>();
  const artistEarliestDate = new Map<string, string>();
  const artistEventCount = new Map<string, number>();
  const skiddleFocusedTagArtistIds = new Set<string>();
  const skiddleAnyArtistIds = new Set<string>();
  for (const event of payload.events) {
    const isFocusedSkiddleShow =
      event.source === 'skiddle' &&
      event.kind !== 'festival' &&
      event.lineup.length <= 2;
    const dateKey = event.startsAt.slice(0, 10);
    for (const entry of event.lineup) {
      if (!artistCityHint.has(entry.artistId) && event.municipality) {
        artistCityHint.set(entry.artistId, event.municipality);
      }
      const prevEarliest = artistEarliestDate.get(entry.artistId);
      if (!prevEarliest || (dateKey && dateKey < prevEarliest)) {
        artistEarliestDate.set(entry.artistId, dateKey);
      }
      artistEventCount.set(
        entry.artistId,
        (artistEventCount.get(entry.artistId) ?? 0) + 1
      );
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
  let similarDeezerEnriched = 0;
  let similarGeminiEnriched = 0;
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
    let deezerId = artist.externalIds?.deezerId;
    let cachedSimilar = artist.similarArtists;

    if (cached) {
      cacheHits += 1;
      mergedTags = mergeUniqueTags(mergedTags, cached.tags);
      spotifyId = spotifyId ?? cached.spotifyId;
      deezerId = deezerId ?? cached.deezerId;
      if (cached.similarArtists && cached.similarArtists.length > 0) {
        cachedSimilar = cached.similarArtists.slice(0, 12);
      }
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
          similarArtists: cached?.similarArtists,
          similarSource: cached?.similarSource,
          similarCheckedAt: cached?.similarCheckedAt,
          deezerSimilarCheckedAt: cached?.deezerSimilarCheckedAt,
          updatedAt: nowIso,
        };
        if (harvestableTags.length > 0) {
          skiddleHarvested += 1;
        }
        cacheDirty = true;
      }
    }

    const nextExternalIds =
      spotifyId || deezerId
        ? {
            ...(artist.externalIds ?? {}),
            ...(spotifyId ? { spotifyId } : {}),
            ...(deezerId ? { deezerId } : {}),
          }
        : artist.externalIds;

    const updatedArtist: Artist = {
      ...artist,
      tags: mergedTags,
      ...(cachedSimilar && cachedSimilar.length > 0
        ? { similarArtists: cachedSimilar }
        : {}),
      ...(nextExternalIds ? { externalIds: nextExternalIds } : {}),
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
  const stage1AttemptedIds = new Set<string>();

  await runSequentially(
    deezerItunesCandidates,
    delayBetweenLookupsMs,
    async (artist) => {
      stage1AttemptedIds.add(artist.id);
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
          similarArtists: existing?.similarArtists,
          similarSource: existing?.similarSource,
          similarCheckedAt: existing?.similarCheckedAt,
          deezerSimilarCheckedAt: existing?.deezerSimilarCheckedAt,
          updatedAt: nowIso,
        };
        cacheDirty = true;
        const current = enrichedById.get(artist.id) ?? artist;
        enrichedById.set(artist.id, {
          ...current,
          tags,
          ...(deezerId
            ? {
                externalIds: {
                  ...(current.externalIds ?? {}),
                  deezerId,
                },
              }
            : {}),
        });
      }
    }
  );

  // Stage 1.5: Deezer `/artist/{id}/related` similarity graph (0 €, no API key).
  // Runs incrementally in CI (default cap 250/day, prioritizing soonest events) or in full
  // when `maxSimilarLookups: Infinity`, checkpointing to disk every 40 artists.
  // Priority 1: artists never checked for similarity.
  // Priority 2 (only if budget remains): legacy `similarSource === 'gemini'` entries without
  // a `deezerId` or prior Deezer check — upgraded losslessly when Deezer has data (and
  // preserving Gemini neighbors intact when Deezer returns 0).
  if (!options?.skipExternal && maxSimilarLookups > 0) {
    const seenSimilarKeys = new Set<string>();
    const similarPrimaryQueue: Artist[] = [];
    const similarUpgradeQueue: Artist[] = [];

    for (const rawArtist of payload.artists) {
      const artist = enrichedById.get(rawArtist.id) ?? rawArtist;
      if (!isLookupEligibleArtist(artist.name)) continue;
      const { key, entry } = resolveCacheLookup(artist.name);
      if (!key || seenSimilarKeys.has(key)) continue;
      seenSimilarKeys.add(key);

      const alreadyChecked = Boolean(
        entry?.similarCheckedAt ||
          (entry?.similarArtists && entry.similarArtists.length > 0)
      );
      if (!alreadyChecked) {
        similarPrimaryQueue.push(artist);
      } else if (
        entry?.similarSource === 'gemini' &&
        !entry.deezerId &&
        !entry.deezerSimilarCheckedAt
      ) {
        similarUpgradeQueue.push(artist);
      }
    }

    const sortByUrgency = (a: Artist, b: Artist) => {
      const dateA = artistEarliestDate.get(a.id) ?? '9999-99-99';
      const dateB = artistEarliestDate.get(b.id) ?? '9999-99-99';
      if (dateA !== dateB) return dateA.localeCompare(dateB);
      const cntDiff =
        (artistEventCount.get(b.id) ?? 0) - (artistEventCount.get(a.id) ?? 0);
      if (cntDiff !== 0) return cntDiff;
      return a.name.localeCompare(b.name);
    };

    similarPrimaryQueue.sort(sortByUrgency);
    similarUpgradeQueue.sort(sortByUrgency);
    const similarQueue = [...similarPrimaryQueue, ...similarUpgradeQueue];

    const cappedSimilar = Number.isFinite(maxSimilarLookups)
      ? similarQueue.slice(0, maxSimilarLookups)
      : similarQueue;

    if (cappedSimilar.length > 0) {
      options?.onProgress?.(
        `[similar] Fetching Deezer /related for ${cappedSimilar.length}/${similarQueue.length} artists (new=${similarPrimaryQueue.length}, upgrade=${similarUpgradeQueue.length}, delay ${similarDelayMs}ms)...`
      );
    }

    let consecutiveQuotaErrors = 0;
    let processedSimilar = 0;

    for (let idx = 0; idx < cappedSimilar.length; idx += 1) {
      const artist = cappedSimilar[idx];
      const { key, entry: existing } = resolveCacheLookup(artist.name);
      if (!key) continue;

      const res = await lookupDeezerSimilar(artist.name, existing?.deezerId);
      if (res.quotaLimited) {
        consecutiveQuotaErrors += 1;
        options?.onProgress?.(
          `[similar] Deezer quota limit hit at ${idx + 1}/${cappedSimilar.length} (consecutive=${consecutiveQuotaErrors})`
        );
        if (consecutiveQuotaErrors >= 4) {
          options?.onProgress?.(
            `[similar] Stopping Deezer /related pass early to respect quota (progress saved).`
          );
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 4_000));
        continue;
      }

      consecutiveQuotaErrors = 0;
      processedSimilar += 1;

      const hasSimilar = res.similarArtists.length > 0;
      const resolvedDeezerId = res.deezerId ?? existing?.deezerId;
      const mergedSources = mergeSources(
        existing?.sources ?? [],
        hasSimilar ? ['deezer'] : []
      );
      cache.artists[key] = {
        name: existing?.name ?? artist.name,
        tags: existing?.tags ?? artist.tags,
        sources: mergedSources.length > 0 ? mergedSources : ['catalog'],
        deezerId: resolvedDeezerId,
        spotifyId: artist.externalIds?.spotifyId ?? existing?.spotifyId,
        similarArtists: hasSimilar
          ? res.similarArtists
          : existing?.similarArtists,
        similarSource: hasSimilar
          ? 'deezer'
          : existing?.similarSource ?? 'none',
        similarCheckedAt: nowIso,
        deezerSimilarCheckedAt: nowIso,
        updatedAt: nowIso,
      };
      cacheDirty = true;

      if (hasSimilar || resolvedDeezerId) {
        if (hasSimilar) {
          similarDeezerEnriched += 1;
        }
        const current = enrichedById.get(artist.id) ?? artist;
        enrichedById.set(artist.id, {
          ...current,
          ...(hasSimilar
            ? { similarArtists: res.similarArtists.slice(0, 12) }
            : {}),
          ...(resolvedDeezerId
            ? {
                externalIds: {
                  ...(current.externalIds ?? {}),
                  deezerId: resolvedDeezerId,
                },
              }
            : {}),
        });
      }

      if (processedSimilar % 40 === 0 && cacheDirty) {
        cache.updatedAt = nowIso;
        writeArtistsCache(cachePath, cache);
        cacheDirty = false;
      }

      if (processedSimilar % 250 === 0 && processedSimilar < cappedSimilar.length) {
        options?.onProgress?.(
          `[similar] progress ${idx + 1}/${cappedSimilar.length} (deezerHits=${similarDeezerEnriched})`
        );
      }

      if (idx + 1 < cappedSimilar.length && similarDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, similarDelayMs));
      }
    }

    if (processedSimilar > 0) {
      options?.onProgress?.(
        `[similar] Finished Deezer /related pass: checked=${processedSimilar}/${cappedSimilar.length}, deezerHits=${similarDeezerEnriched}`
      );
    }
  }

  // Stage 2: Gemini batched fallback (`gemini-3.5-flash-lite`) strictly AFTER free providers:
  // (a) untagged / broad-only artists that Stage 1 (iTunes + Deezer) already attempted and couldn't resolve
  // (b) artists where Stage 1.5 (Deezer `/related`) returned 0 neighbors (`similarSource === 'none'`)
  if (!options?.skipExternal && !options?.skipGemini && getGeminiApiKey()) {
    const geminiCandidateMap = new Map<string, Artist>();

    for (const a of lookupQueue) {
      if (!stage1AttemptedIds.has(a.id)) continue;
      const current = enrichedById.get(a.id) ?? a;
      if (needsDeepTagging(current.tags)) {
        geminiCandidateMap.set(current.id, current);
      }
    }

    if (!options?.skipSimilar) {
      for (const rawArtist of payload.artists) {
        if (geminiCandidateMap.has(rawArtist.id)) continue;
        const current = enrichedById.get(rawArtist.id) ?? rawArtist;
        if (!isLookupEligibleArtist(current.name)) continue;
        const { entry } = resolveCacheLookup(current.name);
        const missingSimilarAfterDeezer =
          entry?.similarSource === 'none' &&
          (!entry.similarArtists || entry.similarArtists.length === 0) &&
          !entry.sources.includes('gemini');
        if (missingSimilarAfterDeezer) {
          geminiCandidateMap.set(current.id, current);
        }
      }
    }

    const geminiCandidates = Array.from(geminiCandidateMap.values()).slice(
      0,
      maxGeminiBatches * geminiBatchSize
    );

    const batches: Artist[][] = [];
    for (let i = 0; i < geminiCandidates.length; i += geminiBatchSize) {
      batches.push(geminiCandidates.slice(i, i + geminiBatchSize));
    }

    if (batches.length > 0) {
      options?.onProgress?.(
        `[gemini-enrich] Enriching ${geminiCandidates.length}/${geminiCandidateMap.size} artists in ${batches.length} batch(es) (delay ${geminiDelayMs}ms)...`
      );
    }

    let consecutiveGeminiErrors = 0;
    let consecutiveGeminiRateLimits = 0;
    let completedGeminiBatches = 0;

    for (let batchIdx = 0; batchIdx < batches.length; batchIdx += 1) {
      const batch = batches[batchIdx];
      try {
        const batchInput = batch.map((a) => ({
          name: a.name,
          cityHint: artistCityHint.get(a.id),
          existingTags: a.tags,
        }));
        const geminiMap = await enrichBatchWithGemini(batchInput);

        consecutiveGeminiErrors = 0;
        consecutiveGeminiRateLimits = 0;
        completedGeminiBatches += 1;

        for (const artist of batch) {
          const { key, entry: existing } = resolveCacheLookup(artist.name);
          if (!key) continue;
          const geminiData = geminiMap.get(normalizeText(artist.name));
          const geminiTags = geminiData?.tags ?? [];
          const geminiSimilar = geminiData?.similar ?? [];

          const mergedTags = mergeUniqueTags(
            existing?.tags ?? artist.tags,
            geminiTags
          );
          const hasExistingSimilar = Boolean(
            existing?.similarArtists && existing.similarArtists.length > 0
          );
          const nextSimilar = hasExistingSimilar
            ? existing!.similarArtists!
            : geminiSimilar.length > 0
            ? geminiSimilar
            : existing?.similarArtists;
          const nextSimilarSource = hasExistingSimilar
            ? existing!.similarSource
            : geminiSimilar.length > 0
            ? 'gemini'
            : existing?.similarSource ?? 'none';

          cache.artists[key] = {
            name: artist.name,
            tags: mergedTags,
            sources: mergeSources(existing?.sources ?? [], ['gemini']),
            deezerId: existing?.deezerId,
            spotifyId: artist.externalIds?.spotifyId ?? existing?.spotifyId,
            similarArtists: nextSimilar,
            similarSource: nextSimilarSource,
            similarCheckedAt: existing?.similarCheckedAt ?? nowIso,
            deezerSimilarCheckedAt: existing?.deezerSimilarCheckedAt,
            updatedAt: nowIso,
          };
          cacheDirty = true;

          if (geminiTags.length > 0) {
            geminiEnriched += 1;
          }
          if (!hasExistingSimilar && geminiSimilar.length > 0) {
            similarGeminiEnriched += 1;
          }
          const current = enrichedById.get(artist.id) ?? artist;
          enrichedById.set(artist.id, {
            ...current,
            tags: mergedTags,
            ...(nextSimilar && nextSimilar.length > 0
              ? { similarArtists: nextSimilar.slice(0, 12) }
              : {}),
          });
        }

        if (completedGeminiBatches % 4 === 0 && cacheDirty) {
          cache.updatedAt = nowIso;
          writeArtistsCache(cachePath, cache);
          cacheDirty = false;
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        consecutiveGeminiErrors += 1;
        options?.onProgress?.(
          `[gemini-enrich] Batch ${batchIdx + 1}/${batches.length} failed: ${msg}`
        );

        if (msg.includes('HTTP 401') || msg.includes('HTTP 403')) {
          options?.onProgress?.(
            `[gemini-enrich] Stopping Gemini enrichment early (auth/permission error).`
          );
          break;
        }

        const isRateLimited =
          msg.includes('HTTP 429') ||
          /quota|rate\s*limit|resource_exhausted/i.test(msg);
        if (isRateLimited) {
          consecutiveGeminiRateLimits += 1;
          if (consecutiveGeminiRateLimits >= 2) {
            options?.onProgress?.(
              `[gemini-enrich] Stopping Gemini enrichment early to respect rate limit (progress saved).`
            );
            break;
          }
          if (batchIdx + 1 < batches.length) {
            await new Promise((resolve) => setTimeout(resolve, 10_000));
          }
          continue;
        }

        if (consecutiveGeminiErrors >= 3) {
          options?.onProgress?.(
            `[gemini-enrich] Stopping Gemini enrichment early after ${consecutiveGeminiErrors} consecutive failures (progress saved).`
          );
          break;
        }
      }

      if (batchIdx + 1 < batches.length && geminiDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, geminiDelayMs));
      }
    }

    if (batches.length > 0) {
      options?.onProgress?.(
        `[gemini-enrich] Finished Gemini pass: completed=${completedGeminiBatches}/${batches.length} batch(es), tags=${geminiEnriched}, similar=${similarGeminiEnriched}`
      );
    }
  }

  if (cacheDirty) {
    cache.updatedAt = nowIso;
    writeArtistsCache(cachePath, cache);
  }

  // Stage 3: Propagate enriched artist tags + similarArtists + deezerId back onto payload.artists
  const finalArtists = payload.artists.map((a) => {
    const enriched = enrichedById.get(a.id) ?? a;
    const { entry } = resolveCacheLookup(enriched.name);
    const hasSimilar = Boolean(
      enriched.similarArtists && enriched.similarArtists.length > 0
    );
    const nextSimilar =
      !hasSimilar && entry?.similarArtists && entry.similarArtists.length > 0
        ? entry.similarArtists.slice(0, 12)
        : undefined;
    const nextDeezerId =
      !enriched.externalIds?.deezerId && entry?.deezerId
        ? entry.deezerId
        : undefined;
    if (!nextSimilar && !nextDeezerId) {
      return enriched;
    }
    return {
      ...enriched,
      ...(nextSimilar ? { similarArtists: nextSimilar } : {}),
      ...(nextDeezerId
        ? {
            externalIds: {
              ...(enriched.externalIds ?? {}),
              deezerId: nextDeezerId,
            },
          }
        : {}),
    };
  });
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
  const artistsWithSimilarAfter = finalArtists.filter(
    (a) => Boolean(a.similarArtists && a.similarArtists.length > 0)
  ).length;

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
      similarDeezerEnriched,
      similarGeminiEnriched,
      artistsWithTagsBefore,
      artistsWithTagsAfter,
      artistsWithSimilarAfter,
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
  /** Max Deezer `/related` lookups to run for priority names missing `similarArtists` (default 0) */
  maxSimilarLookups?: number;
  /** Delay between Deezer `/related` lookups in ms (default 220) */
  similarDelayMs?: number;
  /** Progress logger */
  onProgress?: (msg: string) => void;
}

/**
 * Enriches an arbitrary list of artist names (e.g. historical festival lineups)
 * reusing the shared persistent `data/artists-cache.json` and the exact same Gemini
 * genre vocabulary + Deezer `/related` graph as `enrichFeedArtists`.
 */
export async function enrichArtistNamesIntoCache(
  artistNames: string[],
  options?: EnrichArtistNamesOptions
): Promise<{
  artistTags: Record<string, string[]>;
  artistSimilar: Record<string, string[]>;
  totalUnique: number;
  taggedCount: number;
  similarCount: number;
  cacheHits: number;
  geminiEnriched: number;
  similarDeezerEnriched: number;
}> {
  const cachePath = options?.cachePath ?? DEFAULT_ARTISTS_CACHE_PATH;
  const maxGeminiBatches = options?.maxGeminiBatches ?? 40;
  const geminiBatchSize = options?.geminiBatchSize ?? 30;
  const delayMs = options?.delayBetweenBatchesMs ?? 4_200;
  const maxSimilarLookups = options?.maxSimilarLookups ?? 0;
  const similarDelayMs = options?.similarDelayMs ?? 220;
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
  let similarDeezerEnriched = 0;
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
        similarArtists: cached?.similarArtists,
        similarSource: cached?.similarSource,
        similarCheckedAt: cached?.similarCheckedAt,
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
          const geminiMap = await enrichBatchWithGemini(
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
            const geminiData = geminiMap.get(item.key);
            const geminiTags = geminiData?.tags ?? [];
            const geminiSimilar = geminiData?.similar ?? [];
            const mergedTags = mergeUniqueTags(
              existing?.tags ?? item.existingTags,
              geminiTags,
              5
            );
            const hasExistingSimilar = Boolean(
              existing?.similarArtists && existing.similarArtists.length > 0
            );
            cache.artists[item.key] = {
              name: existing?.name ?? item.name,
              tags: mergedTags,
              sources: mergeSources(existing?.sources ?? [], ['gemini']),
              deezerId: existing?.deezerId,
              spotifyId: existing?.spotifyId,
              similarArtists: hasExistingSimilar
                ? existing!.similarArtists
                : geminiSimilar.length > 0
                ? geminiSimilar
                : existing?.similarArtists,
              similarSource: hasExistingSimilar
                ? existing!.similarSource
                : geminiSimilar.length > 0
                ? 'gemini'
                : existing?.similarSource,
              similarCheckedAt: existing?.similarCheckedAt,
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
      cacheDirty = false;
    }
  }

  // Optional Deezer `/related` pass for priority archive artists missing `similarArtists`
  if (maxSimilarLookups > 0) {
    const similarQueue: Array<{ key: string; name: string }> = [];
    for (const [key, name] of uniqueByNorm.entries()) {
      if (!isLookupEligibleArtist(name)) continue;
      const entry = cache.artists[key];
      const alreadyChecked = Boolean(
        entry?.similarCheckedAt ||
          (entry?.similarArtists && entry.similarArtists.length > 0)
      );
      if (!alreadyChecked) {
        similarQueue.push({ key, name });
      }
    }

    const cappedSimilar = Number.isFinite(maxSimilarLookups)
      ? similarQueue.slice(0, maxSimilarLookups)
      : similarQueue;

    if (cappedSimilar.length > 0) {
      options?.onProgress?.(
        `[similar] Fetching Deezer /related for ${cappedSimilar.length}/${similarQueue.length} priority archive artists...`
      );
    }

    let consecutiveQuotaErrors = 0;
    let processedSimilar = 0;

    for (let idx = 0; idx < cappedSimilar.length; idx += 1) {
      const item = cappedSimilar[idx];
      const existing = cache.artists[item.key];
      const res = await lookupDeezerSimilar(item.name, existing?.deezerId);

      if (res.quotaLimited) {
        consecutiveQuotaErrors += 1;
        options?.onProgress?.(
          `[similar] Deezer quota limit at ${idx + 1}/${cappedSimilar.length} (consecutive=${consecutiveQuotaErrors})`
        );
        if (consecutiveQuotaErrors >= 4) {
          options?.onProgress?.(
            `[similar] Stopping Deezer /related pass early to respect quota (progress saved).`
          );
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, 4_000));
        continue;
      }

      consecutiveQuotaErrors = 0;
      processedSimilar += 1;

      const hasSimilar = res.similarArtists.length > 0;
      const mergedSources = mergeSources(
        existing?.sources ?? [],
        hasSimilar ? ['deezer'] : []
      );
      cache.artists[item.key] = {
        name: existing?.name ?? item.name,
        tags: existing?.tags ?? [],
        sources: mergedSources.length > 0 ? mergedSources : ['catalog'],
        deezerId: res.deezerId ?? existing?.deezerId,
        spotifyId: existing?.spotifyId,
        similarArtists: hasSimilar
          ? res.similarArtists
          : existing?.similarArtists,
        similarSource: hasSimilar
          ? 'deezer'
          : existing?.similarSource ?? 'none',
        similarCheckedAt: nowIso,
        updatedAt: nowIso,
      };
      cacheDirty = true;

      if (hasSimilar) {
        similarDeezerEnriched += 1;
      }

      if (processedSimilar % 40 === 0 && cacheDirty) {
        cache.updatedAt = nowIso;
        writeArtistsCache(cachePath, cache);
        cacheDirty = false;
        options?.onProgress?.(
          `[similar] checkpoint ${idx + 1}/${cappedSimilar.length} (deezerHits=${similarDeezerEnriched})`
        );
      }

      if (idx + 1 < cappedSimilar.length && similarDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, similarDelayMs));
      }
    }

    if (cacheDirty) {
      cache.updatedAt = nowIso;
      writeArtistsCache(cachePath, cache);
      cacheDirty = false;
    }
  }

  const artistTags: Record<string, string[]> = {};
  const artistSimilar: Record<string, string[]> = {};
  const sortedKeys = Array.from(uniqueByNorm.keys()).sort((a, b) =>
    a.localeCompare(b)
  );
  for (const key of sortedKeys) {
    const entry = cache.artists[key];
    if (entry?.tags && entry.tags.length > 0) {
      artistTags[key] = entry.tags.slice(0, 4);
    }
    if (entry?.similarArtists && entry.similarArtists.length > 0) {
      artistSimilar[key] = entry.similarArtists.slice(0, 8);
    }
  }

  return {
    artistTags,
    artistSimilar,
    totalUnique: uniqueByNorm.size,
    taggedCount: Object.keys(artistTags).length,
    similarCount: Object.keys(artistSimilar).length,
    cacheHits,
    geminiEnriched,
    similarDeezerEnriched,
  };
}
