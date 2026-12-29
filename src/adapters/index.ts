import AsyncStorage from '@react-native-async-storage/async-storage';
import { BILBAO_HOME_LOCATION, haversineDistanceKm } from '../scoring';
import type {
  Artist,
  Event,
  EventsFeedPayload,
  EventSource,
  Venue,
} from '../types';
import type {
  AppAdapters,
  EventsProvider,
  EventsQuery,
  EventsRepository,
  TunerProvider,
} from './contracts';
import { GeminiTunerProvider } from './gemini/GeminiTunerProvider';
import { KulturklikEventsProvider } from './kulturklik/KulturklikEventsProvider';
import { MockArtistSeedProvider } from './mock/MockArtistSeedProvider';
import { MockEventsRepository } from './mock/MockEventsRepository';
import { MockTunerProvider } from './mock/MockTunerProvider';
import { createExpoDiskFeedCacheStore } from './remote/ExpoFeedDiskCache';
import {
  DEFAULT_REMOTE_FEED_URL,
  RemoteEventsRepository,
} from './remote/RemoteEventsRepository';
import {
  deduplicateEvents,
  deduplicateEventsWithStats,
  type DeduplicationResult,
  type DuplicateMergeRecord,
} from './shared/deduplication';
import { filterEventsByQuery } from './shared/normalization';
import { UltrasonicosEventsProvider } from './ultrasonicos/UltrasonicosEventsProvider';

export type {
  AppAdapters,
  ArtistSeedProvider,
  EventsProvider,
  EventsProviderResult,
  EventsQuery,
  EventsRepository,
  TunerProvider,
} from './contracts';
export type {
  DeduplicationResult,
  DuplicateMergeRecord,
};
export { deduplicateEvents, deduplicateEventsWithStats };
export { KulturklikEventsProvider } from './kulturklik/KulturklikEventsProvider';
export {
  DEFAULT_REMOTE_FEED_URL,
  RemoteEventsRepository,
} from './remote/RemoteEventsRepository';
export { UltrasonicosEventsProvider } from './ultrasonicos/UltrasonicosEventsProvider';

const CACHE_TTL_MS = 5 * 60_000;
const LOCAL_LIVE_RADIUS_KM = 150;

interface CachedFeedSnapshot {
  payload: EventsFeedPayload;
  usedMockFallback: boolean;
  fetchedAt: number;
}

export interface CompositeEventsRepositoryOptions {
  providers?: EventsProvider[];
  fallbackRepository?: EventsRepository;
  cacheTtlMs?: number;
}

/**
 * Transitional composite repository that emits the exact `EventsFeedPayload` contract:
 * - Fetches live local Euskadi providers (Kulturklik + Conciertos Ultrasónicos) via Promise.allSettled.
 * - Combines them with the mocked European tours, multi-artist showcases, and festivals
 *   (or falls back completely to mock events if live providers fail/return empty).
 * In Block 4, this can be replaced or augmented by a single remote `events.json` provider.
 */
export class CompositeEventsRepository implements EventsRepository {
  readonly sourceId = 'composite-unified-feed-v2';
  private readonly providers: EventsProvider[];
  private readonly fallbackRepository: EventsRepository;
  private readonly cacheTtlMs: number;
  private cache: CachedFeedSnapshot | null = null;
  private inflight: Promise<CachedFeedSnapshot> | null = null;

  constructor(options?: CompositeEventsRepositoryOptions) {
    this.providers = options?.providers ?? [
      new KulturklikEventsProvider(),
      new UltrasonicosEventsProvider(),
    ];
    this.fallbackRepository =
      options?.fallbackRepository ?? new MockEventsRepository();
    this.cacheTtlMs = options?.cacheTtlMs ?? CACHE_TTL_MS;
  }

  private async loadSnapshot(): Promise<CachedFeedSnapshot> {
    if (this.cache && Date.now() - this.cache.fetchedAt < this.cacheTtlMs) {
      return this.cache;
    }

    if (this.inflight) {
      return this.inflight;
    }

    this.inflight = this.fetchFreshSnapshot().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  private async fetchFreshSnapshot(): Promise<CachedFeedSnapshot> {
    const [baseFeed, settledProviders] = await Promise.all([
      this.fallbackRepository.getFeed().catch(
        (): EventsFeedPayload => ({
          schemaVersion: 1,
          generatedAt: new Date().toISOString(),
          sources: [],
          venues: [],
          artists: [],
          events: [],
        })
      ),
      Promise.allSettled(
        this.providers.map((provider) => provider.fetchUpcomingEvents())
      ),
    ]);

    const venuesById = new Map<string, Venue>();
    for (const baseVenue of baseFeed.venues) {
      venuesById.set(baseVenue.id, { ...baseVenue });
    }

    const artistsById = new Map<string, Artist>();
    for (const baseArtist of baseFeed.artists) {
      artistsById.set(baseArtist.id, { ...baseArtist, tags: [...baseArtist.tags] });
    }

    const liveEvents: Event[] = [];
    const activeSources = new Set<EventSource>();

    for (let i = 0; i < settledProviders.length; i += 1) {
      const outcome = settledProviders[i];
      if (outcome.status === 'fulfilled') {
        if (outcome.value.events.length > 0) {
          activeSources.add(this.providers[i].sourceId);
        }
        liveEvents.push(...outcome.value.events);
        for (const venue of outcome.value.venues) {
          if (!venuesById.has(venue.id)) {
            venuesById.set(venue.id, { ...venue });
          }
        }
        for (const artist of outcome.value.artists ?? []) {
          if (!artistsById.has(artist.id)) {
            artistsById.set(artist.id, { ...artist, tags: [...artist.tags] });
          }
        }
      }
    }

    const deduplicatedLive = deduplicateEvents(liveEvents);

    if (deduplicatedLive.length > 0) {
      // Keep non-local mock tours/showcases & all mock festivals so the unified radar
      // displays real Euskadi gigs alongside European tours & festivals until Block 4.
      const supplementalCatalogEvents = baseFeed.events.filter((event) => {
        if (event.kind === 'festival') return true;
        const venue = venuesById.get(event.venueId);
        if (!venue) return false;
        const distanceKm = haversineDistanceKm(BILBAO_HOME_LOCATION, venue);
        return distanceKm > LOCAL_LIVE_RADIUS_KM;
      });
      if (supplementalCatalogEvents.length > 0) {
        activeSources.add('mock');
      }

      const combinedEvents = deduplicateEvents([
        ...deduplicatedLive,
        ...supplementalCatalogEvents,
      ]);

      const payload: EventsFeedPayload = {
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        sources: Array.from(activeSources),
        venues: Array.from(venuesById.values()),
        artists: Array.from(artistsById.values()),
        events: combinedEvents,
      };
      const snapshot: CachedFeedSnapshot = {
        payload,
        usedMockFallback: false,
        fetchedAt: Date.now(),
      };
      this.cache = snapshot;
      return snapshot;
    }

    // Fallback to complete mock catalog ONLY when all live sources fail or return empty
    const fallbackPayload: EventsFeedPayload = {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      sources: ['mock'],
      venues: Array.from(venuesById.values()),
      artists: Array.from(artistsById.values()),
      events: baseFeed.events,
    };
    const fallbackSnapshot: CachedFeedSnapshot = {
      payload: fallbackPayload,
      usedMockFallback: true,
      fetchedAt: Date.now(),
    };
    this.cache = fallbackSnapshot;
    return fallbackSnapshot;
  }

  async getFeed(query?: EventsQuery): Promise<EventsFeedPayload> {
    const snapshot = await this.loadSnapshot();
    const venuesById = new Map(snapshot.payload.venues.map((v) => [v.id, v]));
    const filteredEvents = filterEventsByQuery(
      snapshot.payload.events,
      venuesById,
      query
    );

    return {
      ...snapshot.payload,
      venues: snapshot.payload.venues.map((v) => ({ ...v })),
      artists: snapshot.payload.artists.map((a) => ({ ...a, tags: [...a.tags] })),
      events: filteredEvents.map((e) => ({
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

function createTunerProvider(): TunerProvider {
  const geminiApiKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim();
  if (geminiApiKey) {
    return new GeminiTunerProvider({ apiKey: geminiApiKey });
  }
  return new MockTunerProvider();
}

/**
 * Central adapter registry.
 * Uses the pre-generated remote `events.json` feed (100% real data) backed by a
 * disk cache in `expo-file-system` `Paths.cache` (with transparent one-time migration
 * from legacy AsyncStorage), falling back to mock data only as an emergency last resort offline.
 */
export function createDefaultAdapters(): AppAdapters {
  return {
    eventsRepository: new RemoteEventsRepository({
      feedUrl:
        process.env.EXPO_PUBLIC_EVENTS_FEED_URL?.trim() ||
        DEFAULT_REMOTE_FEED_URL,
      cacheStore: createExpoDiskFeedCacheStore(AsyncStorage),
    }),
    artistSeedProvider: new MockArtistSeedProvider(),
    tunerProvider: createTunerProvider(),
  };
}
