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
  payload: EventsFeedPayload;
}

interface MemoryFeedSnapshot {
  payload: EventsFeedPayload;
  origin: RemoteFeedOrigin;
  loadedAt: number;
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

  private async fetchRemotePayload(): Promise<EventsFeedPayload> {
    const response = await this.fetcher(this.feedUrl, {
      timeoutMs: this.timeoutMs,
      headers: {
        Accept: 'application/json',
        'Cache-Control': 'no-cache',
      },
    });

    if (!response.ok) {
      throw new Error(`Remote feed HTTP ${response.status}`);
    }

    const parsed: unknown = await response.json();
    if (!isValidFeedPayload(parsed)) {
      throw new Error('Remote feed payload failed schema validation');
    }

    return parsed;
  }

  private async readOfflineCache(): Promise<EventsFeedPayload | null> {
    if (!this.storage) return null;
    try {
      const raw = await this.storage.getItem(REMOTE_FEED_CACHE_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<PersistedRemoteFeedEnvelope>;
      if (parsed && isValidFeedPayload(parsed.payload)) {
        return parsed.payload;
      }
      return null;
    } catch {
      return null;
    }
  }

  private async writeOfflineCache(payload: EventsFeedPayload): Promise<void> {
    if (!this.storage) return;
    try {
      const envelope: PersistedRemoteFeedEnvelope = {
        fetchedAt: Date.now(),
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

  private async resolveSnapshot(): Promise<MemoryFeedSnapshot> {
    try {
      const remotePayload = await this.fetchRemotePayload();
      void this.writeOfflineCache(remotePayload);
      const snapshot: MemoryFeedSnapshot = {
        payload: remotePayload,
        origin: 'remote',
        loadedAt: Date.now(),
      };
      this.memoryCache = snapshot;
      return snapshot;
    } catch {
      // Network failed: serve last known real feed from AsyncStorage offline cache
      const cachedPayload = await this.readOfflineCache();
      if (cachedPayload) {
        const snapshot: MemoryFeedSnapshot = {
          payload: cachedPayload,
          origin: 'offline_cache',
          loadedAt: Date.now(),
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
    const venuesById = new Map(snapshot.payload.venues.map((v) => [v.id, v]));
    let events = filterEventsByQuery(snapshot.payload.events, venuesById, query);

    if (
      query &&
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
      venues: snapshot.payload.venues.map((v) => ({ ...v })),
      artists: snapshot.payload.artists.map((a) => ({
        ...a,
        tags: [...a.tags],
        externalIds: a.externalIds ? { ...a.externalIds } : undefined,
      })),
      events: events.map((e) => ({
        ...e,
        lineup: e.lineup.map((entry) => ({ ...entry })),
      })),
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
