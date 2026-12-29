import { haversineDistanceKm } from '../../scoring';
import type { Event, EventsFeedPayload, Venue } from '../../types';
import type { EventsQuery, EventsRepository } from '../contracts';
import { MockEventsRepository } from '../mock/MockEventsRepository';
import {
  DEFAULT_FETCH_TIMEOUT_MS,
  fetchWithTimeout,
  filterEventsByQuery,
} from '../shared/normalization';

export const DEFAULT_REMOTE_FEED_URL =
  'https://danibasauri.github.io/radar-conciertos/events.json';

export const REMOTE_FEED_CACHE_STORAGE_KEY =
  'radar-conciertos:remote-feed-cache:v1';

export const REMOTE_FEED_DISK_PAYLOAD_FILENAME = 'radar-events-feed-v1.json';
export const REMOTE_FEED_DISK_META_FILENAME = 'radar-events-feed-meta-v1.json';

const MEMORY_CACHE_TTL_MS = 5 * 60_000;

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
  removeItem?: (key: string) => Promise<void>;
}

export interface PersistedRemoteFeedEnvelope {
  fetchedAt: number;
  etag?: string;
  lastModified?: string;
  payload: EventsFeedPayload;
}

export interface FeedCacheWriteInput extends PersistedRemoteFeedEnvelope {
  /**
   * Optional raw JSON text of `payload` directly from the HTTP response so disk
   * caches can persist ~2.6MB+ feeds without running a redundant `JSON.stringify`.
   */
  rawPayloadJson?: string;
}

export interface FeedCacheStore {
  read(): Promise<PersistedRemoteFeedEnvelope | null>;
  write(input: FeedCacheWriteInput): Promise<void>;
}

export interface DiskFileDriver {
  readText(filename: string): Promise<string | null>;
  writeTextAtomic(filename: string, contents: string): Promise<void>;
}

interface DiskFeedMeta {
  version: 1;
  fetchedAt: number;
  etag?: string;
  lastModified?: string;
}

export type RemoteFeedOrigin = 'remote' | 'offline_cache' | 'emergency_mock';

export interface RemoteEventsRepositoryOptions {
  feedUrl?: string;
  /** Preferred pluggable cache backend (e.g. `expo-file-system` disk cache). */
  cacheStore?: FeedCacheStore;
  /** Legacy key-value storage backend (kept for web fallback & unit tests). */
  storage?: KeyValueStorage;
  fallbackRepository?: EventsRepository;
  timeoutMs?: number;
  memoryCacheTtlMs?: number;
  fetcher?: (
    url: string,
    options?: { timeoutMs?: number; headers?: Record<string, string> }
  ) => Promise<Response>;
}

interface MemoryFeedSnapshot {
  payload: EventsFeedPayload;
  origin: RemoteFeedOrigin;
  loadedAt: number;
  etag?: string;
  lastModified?: string;
}

export function isValidFeedPayload(raw: unknown): raw is EventsFeedPayload {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<EventsFeedPayload>;
  return (
    candidate.schemaVersion === 1 &&
    typeof candidate.generatedAt === 'string' &&
    Array.isArray(candidate.sources) &&
    Array.isArray(candidate.venues) &&
    Array.isArray(candidate.artists) &&
    Array.isArray(candidate.events) &&
    candidate.events.length > 0
  );
}

function parseEnvelopeJson(raw: string): PersistedRemoteFeedEnvelope | null {
  try {
    const parsed = JSON.parse(raw) as Partial<PersistedRemoteFeedEnvelope>;
    if (parsed && isValidFeedPayload(parsed.payload)) {
      return {
        fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : 0,
        etag: typeof parsed.etag === 'string' ? parsed.etag : undefined,
        lastModified:
          typeof parsed.lastModified === 'string'
            ? parsed.lastModified
            : undefined,
        payload: parsed.payload,
      };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Wraps a `KeyValueStorage` (such as AsyncStorage on Web or in-memory test storage)
 * into a `FeedCacheStore`.
 */
export function createKeyValueFeedCacheStore(
  storage: KeyValueStorage,
  key = REMOTE_FEED_CACHE_STORAGE_KEY
): FeedCacheStore {
  return {
    async read(): Promise<PersistedRemoteFeedEnvelope | null> {
      try {
        const raw = await storage.getItem(key);
        if (!raw) return null;
        return parseEnvelopeJson(raw);
      } catch {
        return null;
      }
    },
    async write(input: FeedCacheWriteInput): Promise<void> {
      try {
        const envelope: PersistedRemoteFeedEnvelope = {
          fetchedAt: input.fetchedAt,
          ...(input.etag ? { etag: input.etag } : {}),
          ...(input.lastModified ? { lastModified: input.lastModified } : {}),
          payload: input.payload,
        };
        await storage.setItem(key, JSON.stringify(envelope));
      } catch {
        // Non-fatal in storage-constrained environments
      }
    },
  };
}

/**
 * File-backed `FeedCacheStore` storing the raw `events.json` payload and tiny ETag metadata
 * as separate files on disk (`Paths.cache`), avoiding Android AsyncStorage SQLite CursorWindow
 * limits (~2 MB) and redundant `JSON.stringify` of multi-megabyte payloads.
 *
 * When `legacyStorage` is supplied, transparently migrates any pre-existing AsyncStorage cache
 * to disk on first read and deletes the legacy key to reclaim SQLite space.
 */
export function createFileBackedFeedCacheStore(
  driver: DiskFileDriver,
  options?: {
    legacyStorage?: KeyValueStorage;
    legacyKey?: string;
    payloadFilename?: string;
    metaFilename?: string;
  }
): FeedCacheStore {
  const payloadFilename =
    options?.payloadFilename ?? REMOTE_FEED_DISK_PAYLOAD_FILENAME;
  const metaFilename = options?.metaFilename ?? REMOTE_FEED_DISK_META_FILENAME;
  const legacyStorage = options?.legacyStorage;
  const legacyKey = options?.legacyKey ?? REMOTE_FEED_CACHE_STORAGE_KEY;
  let legacyCleanedUp = false;

  const cleanupLegacyKeyOnce = () => {
    if (legacyCleanedUp || !legacyStorage?.removeItem) return;
    legacyCleanedUp = true;
    void legacyStorage.removeItem(legacyKey).catch(() => {
      // Non-fatal
    });
  };

  const writeToDisk = async (input: FeedCacheWriteInput): Promise<void> => {
    const payloadText = input.rawPayloadJson ?? JSON.stringify(input.payload);
    const meta: DiskFeedMeta = {
      version: 1,
      fetchedAt: input.fetchedAt,
      ...(input.etag ? { etag: input.etag } : {}),
      ...(input.lastModified ? { lastModified: input.lastModified } : {}),
    };
    await driver.writeTextAtomic(payloadFilename, payloadText);
    await driver.writeTextAtomic(metaFilename, JSON.stringify(meta));
    cleanupLegacyKeyOnce();
  };

  return {
    async read(): Promise<PersistedRemoteFeedEnvelope | null> {
      try {
        const [rawPayload, rawMeta] = await Promise.all([
          driver.readText(payloadFilename),
          driver.readText(metaFilename),
        ]);

        if (rawPayload) {
          const parsedPayload: unknown = JSON.parse(rawPayload);
          if (isValidFeedPayload(parsedPayload)) {
            let meta: Partial<DiskFeedMeta> = {};
            if (rawMeta) {
              try {
                meta = JSON.parse(rawMeta) as Partial<DiskFeedMeta>;
              } catch {
                meta = {};
              }
            }
            cleanupLegacyKeyOnce();
            return {
              fetchedAt:
                typeof meta.fetchedAt === 'number' ? meta.fetchedAt : 0,
              etag: typeof meta.etag === 'string' ? meta.etag : undefined,
              lastModified:
                typeof meta.lastModified === 'string'
                  ? meta.lastModified
                  : undefined,
              payload: parsedPayload,
            };
          }
        }
      } catch {
        // Corrupt or unreadable disk file; try one-time legacy fallback below
      }

      if (!legacyStorage) return null;

      try {
        const legacyRaw = await legacyStorage.getItem(legacyKey);
        if (!legacyRaw) {
          legacyCleanedUp = true;
          return null;
        }
        const migrated = parseEnvelopeJson(legacyRaw);
        if (!migrated) {
          cleanupLegacyKeyOnce();
          return null;
        }
        // Migrate to disk in the background so cold boot isn't delayed, then free AsyncStorage
        void writeToDisk(migrated).catch(() => {});
        return migrated;
      } catch {
        return null;
      }
    },

    async write(input: FeedCacheWriteInput): Promise<void> {
      try {
        await writeToDisk(input);
      } catch {
        // Non-fatal in storage-constrained environments
      }
    },
  };
}

/**
 * Production remote `events.json` repository for the mobile app:
 * 1. Fetches the pre-generated daily feed (`schemaVersion: 1`) from GitHub Pages (100% real data).
 * 2. Persists the last valid payload on disk (`cacheDirectory` via `FeedCacheStore`) for offline usage.
 * 3. If the network request fails, serves the offline disk cache.
 * 4. Only falls back to `MockEventsRepository` as an emergency last resort when BOTH
 *    network and offline cache are unavailable (e.g., cold install in airplane mode).
 */
export class RemoteEventsRepository implements EventsRepository {
  readonly sourceId = 'remote-events-feed-v1';
  private readonly feedUrl: string;
  private readonly cacheStore?: FeedCacheStore;
  private readonly fallbackRepository: EventsRepository;
  private readonly timeoutMs: number;
  private readonly memoryCacheTtlMs: number;
  private readonly fetcher: (
    url: string,
    options?: { timeoutMs?: number; headers?: Record<string, string> }
  ) => Promise<Response>;
  private memoryCache: MemoryFeedSnapshot | null = null;
  private inflight: Promise<MemoryFeedSnapshot> | null = null;

  constructor(options?: RemoteEventsRepositoryOptions) {
    this.feedUrl =
      options?.feedUrl?.trim() ||
      process.env.EXPO_PUBLIC_EVENTS_FEED_URL?.trim() ||
      DEFAULT_REMOTE_FEED_URL;
    this.cacheStore =
      options?.cacheStore ??
      (options?.storage
        ? createKeyValueFeedCacheStore(options.storage)
        : undefined);
    this.fallbackRepository =
      options?.fallbackRepository ?? new MockEventsRepository();
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    this.memoryCacheTtlMs = options?.memoryCacheTtlMs ?? MEMORY_CACHE_TTL_MS;
    this.fetcher = options?.fetcher ?? fetchWithTimeout;
  }

  getLastOrigin(): RemoteFeedOrigin | null {
    return this.memoryCache?.origin ?? null;
  }

  private async fetchRemotePayload(cached?: {
    payload: EventsFeedPayload;
    etag?: string;
    lastModified?: string;
  } | null): Promise<{
    payload: EventsFeedPayload;
    rawPayloadJson?: string;
    etag?: string;
    lastModified?: string;
    notModified: boolean;
  }> {
    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (cached?.etag) {
      headers['If-None-Match'] = cached.etag;
    } else if (cached?.lastModified) {
      headers['If-Modified-Since'] = cached.lastModified;
    }

    const response = await this.fetcher(this.feedUrl, {
      timeoutMs: this.timeoutMs,
      headers,
    });

    if (response.status === 304 && cached) {
      return {
        payload: cached.payload,
        etag: response.headers?.get('etag') ?? cached.etag,
        lastModified:
          response.headers?.get('last-modified') ?? cached.lastModified,
        notModified: true,
      };
    }

    if (!response.ok) {
      throw new Error(`Remote feed HTTP ${response.status}`);
    }

    const rawText = await response.text();
    const parsed: unknown = JSON.parse(rawText);
    if (!isValidFeedPayload(parsed)) {
      throw new Error('Remote feed payload failed schema validation');
    }

    return {
      payload: parsed,
      rawPayloadJson: rawText,
      etag: response.headers?.get('etag') ?? undefined,
      lastModified: response.headers?.get('last-modified') ?? undefined,
      notModified: false,
    };
  }

  private async readOfflineCacheEnvelope(): Promise<PersistedRemoteFeedEnvelope | null> {
    if (!this.cacheStore) return null;
    try {
      return await this.cacheStore.read();
    } catch {
      return null;
    }
  }

  private async writeOfflineCache(
    payload: EventsFeedPayload,
    meta?: { etag?: string; lastModified?: string; rawPayloadJson?: string }
  ): Promise<void> {
    if (!this.cacheStore) return;
    try {
      await this.cacheStore.write({
        fetchedAt: Date.now(),
        ...(meta?.etag ? { etag: meta.etag } : {}),
        ...(meta?.lastModified ? { lastModified: meta.lastModified } : {}),
        payload,
        rawPayloadJson: meta?.rawPayloadJson,
      });
    } catch {
      // Non-fatal in storage-constrained environments
    }
  }

  /**
   * Instant local cache lookup (0 network) so the app can hydrate immediately
   * on cold start and validate freshness in the background via ETag.
   */
  async getCachedFeed(): Promise<EventsFeedPayload | null> {
    if (this.memoryCache && this.memoryCache.origin !== 'emergency_mock') {
      return this.memoryCache.payload;
    }
    const cachedEnvelope = await this.readOfflineCacheEnvelope();
    if (!cachedEnvelope) return null;

    this.memoryCache = {
      payload: cachedEnvelope.payload,
      origin: 'offline_cache',
      loadedAt: cachedEnvelope.fetchedAt,
      etag: cachedEnvelope.etag,
      lastModified: cachedEnvelope.lastModified,
    };
    return cachedEnvelope.payload;
  }

  private async resolveSnapshot(): Promise<MemoryFeedSnapshot> {
    const existingCache =
      this.memoryCache && this.memoryCache.origin !== 'emergency_mock'
        ? {
            payload: this.memoryCache.payload,
            etag: this.memoryCache.etag,
            lastModified: this.memoryCache.lastModified,
          }
        : await this.readOfflineCacheEnvelope();

    try {
      const remoteRes = await this.fetchRemotePayload(existingCache);
      const changed =
        !remoteRes.notModified &&
        (!existingCache ||
          existingCache.payload.generatedAt !== remoteRes.payload.generatedAt ||
          existingCache.etag !== remoteRes.etag);

      if (changed) {
        void this.writeOfflineCache(remoteRes.payload, {
          etag: remoteRes.etag,
          lastModified: remoteRes.lastModified,
          rawPayloadJson: remoteRes.rawPayloadJson,
        });
      }

      const snapshot: MemoryFeedSnapshot = {
        payload: remoteRes.payload,
        origin: 'remote',
        loadedAt: Date.now(),
        etag: remoteRes.etag,
        lastModified: remoteRes.lastModified,
      };
      this.memoryCache = snapshot;
      return snapshot;
    } catch {
      // Network failed: serve last known real feed from offline cache
      if (existingCache) {
        const snapshot: MemoryFeedSnapshot = {
          payload: existingCache.payload,
          origin: 'offline_cache',
          loadedAt: Date.now(),
          etag: existingCache.etag,
          lastModified: existingCache.lastModified,
        };
        this.memoryCache = snapshot;
        return snapshot;
      }

      // Emergency fallback ONLY when both network and offline cache are unavailable
      const mockPayload = await this.fallbackRepository.getFeed();
      const snapshot: MemoryFeedSnapshot = {
        payload: mockPayload,
        origin: 'emergency_mock',
        loadedAt: Date.now(),
      };
      this.memoryCache = snapshot;
      return snapshot;
    }
  }

  private async loadSnapshot(forceRefresh = false): Promise<MemoryFeedSnapshot> {
    if (
      !forceRefresh &&
      this.memoryCache &&
      Date.now() - this.memoryCache.loadedAt < this.memoryCacheTtlMs
    ) {
      return this.memoryCache;
    }

    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = this.resolveSnapshot().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  async refresh(): Promise<EventsFeedPayload> {
    const snapshot = await this.loadSnapshot(true);
    return snapshot.payload;
  }

  async getFeed(query?: EventsQuery): Promise<EventsFeedPayload> {
    const snapshot = await this.loadSnapshot(false);
    if (!query) {
      return snapshot.payload;
    }

    const venuesById = new Map(snapshot.payload.venues.map((v) => [v.id, v]));
    let events = filterEventsByQuery(snapshot.payload.events, venuesById, query);

    if (
      typeof query.lat === 'number' &&
      typeof query.lng === 'number' &&
      typeof query.radiusKm === 'number'
    ) {
      const origin = { lat: query.lat, lng: query.lng };
      const radiusKm = query.radiusKm;
      events = events.filter((event) => {
        const venue = venuesById.get(event.venueId);
        if (!venue) return false;
        return haversineDistanceKm(origin, venue) <= radiusKm;
      });
    }

    return {
      ...snapshot.payload,
      events,
    };
  }

  async getEvents(query?: EventsQuery): Promise<Event[]> {
    const feed = await this.getFeed(query);
    return feed.events;
  }

  async getVenues(): Promise<Venue[]> {
    const feed = await this.getFeed();
    return feed.venues;
  }
}
