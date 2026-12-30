import type {
  Artist,
  Event,
  EventKind,
  EventsFeedPayload,
  EventSource,
  TunerBatch,
  TunerProviderId,
  TunerRequest,
  TunerSeedOption,
  Venue,
} from '../types';

export interface EventsQuery {
  city?: string;
  lat?: number;
  lng?: number;
  radiusKm?: number;
  fromDate?: string;
  toDate?: string;
  artistIds?: string[];
  venueIds?: string[];
  sources?: EventSource[];
  kinds?: EventKind[];
}

/**
 * Normalized snapshot returned by an individual event source provider.
 * Carries events alongside any venues and artist stubs discovered while mapping.
 */
export interface EventsProviderResult {
  events: Event[];
  venues: Venue[];
  artists?: Artist[];
}

/**
 * Single event source adapter (e.g. Kulturklik Open Data Euskadi,
 * Conciertos Ultrasónicos agenda, future remote `events.json`, etc.).
 */
export interface EventsProvider {
  readonly sourceId: EventSource;
  fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult>;
}

export type FeedOrigin = 'remote' | 'offline_cache' | 'emergency_mock';

/**
 * Unified data repository for events (concerts, club nights, and festivals),
 * venues, and catalog artists.
 */
export interface EventsRepository {
  readonly sourceId: string;
  getFeed(query?: EventsQuery): Promise<EventsFeedPayload>;
  getCachedFeed?(): Promise<EventsFeedPayload | null>;
  refresh?(): Promise<EventsFeedPayload>;
  getLastOrigin?(): FeedOrigin | null;
  getLastError?(): string | null;
  getEvents(query?: EventsQuery): Promise<Event[]>;
  getVenues(): Promise<Venue[]>;
}

/**
 * Abstraction for loading initial user taste seeds and artist catalog.
 * Reserved so Spotify OAuth (top artists / followed artists) can be plugged in
 * later without touching any UI screens.
 */
export interface ArtistSeedProvider {
  readonly sourceId: string;
  getSeedArtists(): Promise<Artist[]>;
  getOnboardingSeedOptions(): Promise<TunerSeedOption[]>;
  searchArtists?(query: string): Promise<Artist[]>;
}

/**
 * Abstraction for iterative taste calibration rounds.
 * Uses GeminiTunerProvider (Gemini API Structured Outputs) when configured,
 * with MockTunerProvider (3 fixed batches) as fallback.
 */
export interface TunerProvider {
  readonly providerId: TunerProviderId;
  /** Returns null when the provider supports unlimited dynamic rounds. */
  getTotalRounds(): number | null;
  getBatch(request: TunerRequest): Promise<TunerBatch>;
}

export interface AppAdapters {
  eventsRepository: EventsRepository;
  artistSeedProvider: ArtistSeedProvider;
  tunerProvider: TunerProvider;
}
