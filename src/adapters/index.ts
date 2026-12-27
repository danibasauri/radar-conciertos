import { BILBAO_HOME_LOCATION, haversineDistanceKm } from '../scoring';
import type {
  Artist,
  Event,
  EventLineupEntry,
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
import {
  filterEventsByQuery,
  normalizeText,
} from './shared/normalization';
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
export { KulturklikEventsProvider } from './kulturklik/KulturklikEventsProvider';
export { UltrasonicosEventsProvider } from './ultrasonicos/UltrasonicosEventsProvider';

const CACHE_TTL_MS = 5 * 60_000;
const LOCAL_LIVE_RADIUS_KM = 150;

function extractTokens(value: string): string[] {
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);
}

function tokenOverlapRatio(a: string, b: string): number {
  const tokensA = extractTokens(a);
  const tokensB = extractTokens(b);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  const minSize = Math.min(setA.size, setB.size);
  return minSize > 0 ? shared / minSize : 0;
}

function bigramSimilarity(a: string, b: string): number {
  const normA = normalizeText(a).replace(/[^a-z0-9]/g, '');
  const normB = normalizeText(b).replace(/[^a-z0-9]/g, '');
  if (normA.length < 2 || normB.length < 2) {
    return normA === normB ? 1 : 0;
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < normA.length - 1; i += 1) {
    const bg = normA.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < normB.length - 1; i += 1) {
    const bg = normB.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (normA.length - 1 + (normB.length - 1));
}

function getPrimaryEventLabel(event: Event): string {
  const first = event.lineup[0];
  return first?.artistName ?? event.title ?? first?.artistId ?? '';
}

function areArtistsSimilar(a: Event, b: Event): boolean {
  const nameA = normalizeText(getPrimaryEventLabel(a));
  const nameB = normalizeText(getPrimaryEventLabel(b));
  if (!nameA || !nameB) return false;
  if (nameA === nameB) return true;

  const shorter = nameA.length <= nameB.length ? nameA : nameB;
  const longer = nameA.length <= nameB.length ? nameB : nameA;
  if (shorter.length >= 4 && longer.includes(shorter)) {
    return true;
  }

  if (tokenOverlapRatio(nameA, nameB) >= 0.7) {
    return true;
  }

  return bigramSimilarity(nameA, nameB) >= 0.72;
}

function areVenuesSimilar(a: Event, b: Event): boolean {
  if (a.venueId === b.venueId) return true;

  const venueA = normalizeText(a.venueName ?? '');
  const venueB = normalizeText(b.venueName ?? '');
  if (venueA && venueB) {
    if (venueA === venueB) return true;
    const shorter = venueA.length <= venueB.length ? venueA : venueB;
    const longer = venueA.length <= venueB.length ? venueB : venueA;
    if (shorter.length >= 4 && longer.includes(shorter)) {
      return true;
    }
    if (tokenOverlapRatio(venueA, venueB) >= 0.65) {
      return true;
    }
  }

  const cityA = normalizeText(a.municipality ?? '');
  const cityB = normalizeText(b.municipality ?? '');
  const nameA = normalizeText(getPrimaryEventLabel(a));
  const nameB = normalizeText(getPrimaryEventLabel(b));
  if (cityA && cityB && cityA === cityB && nameA && nameA === nameB) {
    return true;
  }

  return false;
}

function areObviousDuplicates(a: Event, b: Event): boolean {
  if (a.startsAt.slice(0, 10) !== b.startsAt.slice(0, 10)) {
    return false;
  }

  const sameArtist = areArtistsSimilar(a, b);
  const sameVenue = areVenuesSimilar(a, b);

  if (sameArtist && sameVenue) {
    return true;
  }

  if (
    sameVenue &&
    a.startsAt.slice(11, 16) === b.startsAt.slice(11, 16) &&
    bigramSimilarity(
      getPrimaryEventLabel(a) || a.title,
      getPrimaryEventLabel(b) || b.title
    ) >= 0.55
  ) {
    return true;
  }

  return false;
}

function richnessScore(event: Event): number {
  let score = 0;
  if (event.imageUrl) score += 3;
  if (event.url && event.source === 'kulturklik') score += 2;
  else if (event.url) score += 1;
  if (event.priceLabel) score += 1;
  if (event.lineup.length > 1) score += 2;
  if (event.endsAt) score += 1;
  if (event.source === 'kulturklik') score += 1;
  return score;
}

function mergeTagLists(a?: string[], b?: string[]): string[] | undefined {
  const combined: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...(a ?? []), ...(b ?? [])]) {
    const key = normalizeText(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    combined.push(tag);
    if (combined.length >= 6) break;
  }
  return combined.length > 0 ? combined : undefined;
}

function mergeLineups(
  primary: EventLineupEntry[],
  secondary: EventLineupEntry[]
): EventLineupEntry[] {
  const merged: EventLineupEntry[] = [];
  const seenKeys = new Set<string>();

  for (const entry of [...primary, ...secondary]) {
    const key = normalizeText(entry.artistName ?? entry.artistId);
    if (!key || seenKeys.has(key)) continue;
    seenKeys.add(key);
    merged.push({ ...entry });
  }

  return merged;
}

function mergeDuplicatePair(primary: Event, secondary: Event): Event {
  const [winner, donor] =
    richnessScore(primary) >= richnessScore(secondary)
      ? [primary, secondary]
      : [secondary, primary];

  return {
    ...winner,
    endsAt: winner.endsAt ?? donor.endsAt,
    url: winner.url ?? donor.url,
    imageUrl: winner.imageUrl ?? donor.imageUrl,
    priceLabel: winner.priceLabel ?? donor.priceLabel,
    soldOut: winner.soldOut || donor.soldOut || undefined,
    lineup: mergeLineups(winner.lineup, donor.lineup),
    title: winner.title || donor.title,
    venueName: winner.venueName ?? donor.venueName,
    municipality: winner.municipality ?? donor.municipality,
    venueLat: winner.venueLat ?? donor.venueLat,
    venueLng: winner.venueLng ?? donor.venueLng,
    inferredTags: mergeTagLists(winner.inferredTags, donor.inferredTags),
  };
}

/**
 * Deduplicates obvious duplicate events across providers (same date and similar artist/venue),
 * merging lineups and keeping the richer metadata record.
 */
export function deduplicateEvents(events: Event[]): Event[] {
  const result: Event[] = [];

  for (const candidate of events) {
    const existingIndex = result.findIndex((existing) =>
      areObviousDuplicates(existing, candidate)
    );
    if (existingIndex === -1) {
      result.push(candidate);
    } else {
      result[existingIndex] = mergeDuplicatePair(result[existingIndex], candidate);
    }
  }

  return result;
}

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
 */
export function createDefaultAdapters(): AppAdapters {
  return {
    eventsRepository: new CompositeEventsRepository(),
    artistSeedProvider: new MockArtistSeedProvider(),
    tunerProvider: createTunerProvider(),
  };
}
