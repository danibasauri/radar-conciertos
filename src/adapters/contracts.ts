import type {
  Artist,
  Event,
  EventSource,
  Festival,
  TunerBatch,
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
}

/**
 * Data source abstraction for concerts, venues, and festivals.
 * Iteration 1 uses MockEventsRepository; future iterations can compose:
 * - TicketmasterEventsRepository (Ticketmaster Discovery API)
 * - StaticVenuesJsonRepository (curated JSON of local Bilbao venues)
 */
export interface EventsRepository {
  readonly sourceId: string;
  getEvents(query?: EventsQuery): Promise<Event[]>;
  getVenues(): Promise<Venue[]>;
  getFestivals(): Promise<Festival[]>;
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
 * Iteration 1 uses MockTunerProvider (3 fixed batches); future iterations can
 * plug in GeminiTunerProvider using Gemini API Structured Outputs.
 */
export interface TunerProvider {
  readonly providerId: 'mock' | 'gemini';
  getTotalRounds(): number;
  getBatch(request: TunerRequest): Promise<TunerBatch>;
}

export interface AppAdapters {
  eventsRepository: EventsRepository;
  artistSeedProvider: ArtistSeedProvider;
  tunerProvider: TunerProvider;
}
