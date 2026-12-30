import AsyncStorage from '@react-native-async-storage/async-storage';
import { Platform } from 'react-native';
import { normalizeArtistGraphKey } from '../scoring';

const SIMILAR_CACHE_STORAGE_KEY = 'radar-conciertos:artist-similar-cache:v1';

export interface LocalSimilarCacheEntry {
  similar: string[];
  checkedAt: string;
}

export type LocalSimilarCache = Record<string, LocalSimilarCacheEntry>;

interface DeezerSearchResponse {
  data?: Array<{
    id?: number | string;
    name?: string;
    nb_fan?: number;
  }>;
  error?: { code?: number };
}

interface DeezerRelatedResponse {
  data?: Array<{
    id?: number | string;
    name?: string;
  }>;
  error?: { code?: number };
}

let memoryCache: LocalSimilarCache | null = null;

export async function loadLocalSimilarCache(): Promise<LocalSimilarCache> {
  if (memoryCache) return memoryCache;
  try {
    const raw = await AsyncStorage.getItem(SIMILAR_CACHE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as LocalSimilarCache;
      if (parsed && typeof parsed === 'object') {
        memoryCache = parsed;
        return memoryCache;
      }
    }
  } catch {
    // Non-fatal in restricted storage environments
  }
  memoryCache = {};
  return memoryCache;
}

export async function saveLocalSimilarCache(
  cache: LocalSimilarCache
): Promise<void> {
  memoryCache = cache;
  try {
    await AsyncStorage.setItem(
      SIMILAR_CACHE_STORAGE_KEY,
      JSON.stringify(cache)
    );
  } catch {
    // Non-fatal
  }
}

async function fetchJsonWithTimeout<T>(
  url: string,
  timeoutMs = 5_000
): Promise<T | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
    clearTimeout(timer);
  }
}

/**
 * Queries Deezer's free, keyless `/search/artist` + `/artist/{id}/related` APIs
 * for a single user-rated artist.
 * Returns:
 * - `string[]` (possibly empty) when Deezer responded cleanly (safe to cache)
 * - `null` on network/CORS/quota error (do NOT cache; retry next session)
 */
export async function fetchDeezerSimilarForArtist(
  artistName: string,
  existingDeezerId?: string
): Promise<string[] | null> {
  // Browsers block direct CORS calls to api.deezer.com; mobile native apps allow them directly.
  if (Platform.OS === 'web') return null;

  const targetKey = normalizeArtistGraphKey(artistName);
  if (!targetKey) return [];

  let deezerId = existingDeezerId?.trim() || undefined;
  if (!deezerId) {
    const searchUrl = `https://api.deezer.com/search/artist?q=${encodeURIComponent(
      artistName.trim()
    )}&limit=5`;
    const searchJson = await fetchJsonWithTimeout<DeezerSearchResponse>(searchUrl);
    if (!searchJson || searchJson.error?.code === 4) {
      return null;
    }

    const candidates = (searchJson.data ?? []).filter((item) => {
      if (item.id == null || !item.name) return false;
      return normalizeArtistGraphKey(item.name) === targetKey;
    });
    if (candidates.length === 0) {
      return [];
    }

    candidates.sort((a, b) => (b.nb_fan ?? 0) - (a.nb_fan ?? 0));
    deezerId = String(candidates[0].id);
  }

  const relatedUrl = `https://api.deezer.com/artist/${encodeURIComponent(
    deezerId
  )}/related?limit=15`;
  const relatedJson =
    await fetchJsonWithTimeout<DeezerRelatedResponse>(relatedUrl);
  if (!relatedJson || relatedJson.error?.code === 4) {
    return null;
  }

  const seen = new Set<string>([targetKey]);
  const out: string[] = [];
  for (const item of relatedJson.data ?? []) {
    const clean = typeof item?.name === 'string' ? item.name.trim() : '';
    const k = normalizeArtistGraphKey(clean);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    out.push(clean);
    if (out.length >= 12) break;
  }

  return out;
}
