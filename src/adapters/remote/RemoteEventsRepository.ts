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

const MEMORY_CACHE_TTL_MS = 5 * 60_000;

export interface KeyValueStorage {
  getItem(key: string): Promise<string | null>;
  setItem(key: string, value: string): Promise<void>;
}

export type RemoteFeedOrigin = 'remote' | 'offline_cache' | 'emergency_mock';

export interface RemoteEventsRepositoryOptions {
  feedUrl?: string;
  storage?: KeyValueStorage;
  fallbackRepository?: EventsRepository;
  timeoutMs?: number;
  memoryCacheTtlMs?: number;
  fetcher?: (
    url: string,
    options?: { timeoutMs?: number; headers?: Record<string, string> }
  ) => Promise<Response>;
}

interface PersistedRemoteFeedEnvelope {
  fetchedAt: number;
  etag?: string;
  lastModified?: string;
  payload: EventsFeedPayload;
}

interface MemoryFeedSnapshot {
  payload: EventsFeedPayload;
  origin: RemoteFeedOrigin;
  loadedAt: number;
  etag?: string;
  lastModified?: string;
}

function isValidFeedPayload(raw: unknown): raw is EventsFeedPayload {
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

/**
 * Production remote `events.json` repository for the mobile app:
 * 1. Fetches the pre-generated daily feed (`schemaVersion: 1`) from GitHub Pages (100% real data).
 * 2. Persists the last valid payload in AsyncStorage for offline usage.
 * 3. If the network request fails, serves the offline AsyncStorage cache.
 * 4. Only falls back to `MockEventsRepository` as an emergency last resort when BOTH
 *    network and offline cache are unavailable (e.g., cold install in airplane mode).
 */
export class RemoteEventsRepository implements EventsRepository {
  readonly sourceId = 'remote-events-feed-v1';
  private readonly feedUrl: string;
  private readonly storage?: KeyValueStorage;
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
    this.storage = options?.storage;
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

    const parsed: unknown = await response.json();
    if (!isValidFeedPayload(parsed)) {
      throw new Error('Remote feed payload failed schema validation');
    }

    return {
      payload: parsed,
      etag: response.headers?.get('etag') ?? undefined,
      lastModified: response.headers?.get('last-modified') ?? undefined,
      notModified: false,
    };
  }

  private async readOfflineCacheEnvelope(): Promise<PersistedRemoteFeedEnvelope | null> {
    if (!this.storage) return null;
    try {
      const raw = await this.storage.getItem(REMOTE_FEED_CACHE_STORAGE_KEY);
      if (!raw) return null;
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

  private async writeOfflineCache(
    payload: EventsFeedPayload,
    meta?: { etag?: string; lastModified?: string }
  ): Promise<void> {
    if (!this.storage) return;
    try {
      const envelope: PersistedRemoteFeedEnvelope = {
        fetchedAt: Date.now(),
        ...(meta?.etag ? { etag: meta.etag } : {}),
        ...(meta?.lastModified ? { lastModified: meta.lastModified } : {}),
        payload,
      };
      await this.storage.setItem(
        REMOTE_FEED_CACHE_STORAGE_KEY,
        JSON.stringify(envelope)
      );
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
      // Network failed: serve last known real feed from AsyncStorage offline cache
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
