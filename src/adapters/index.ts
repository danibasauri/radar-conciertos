import type { AppAdapters } from './contracts';
import { MockArtistSeedProvider } from './mock/MockArtistSeedProvider';
import { MockEventsRepository } from './mock/MockEventsRepository';
import { MockTunerProvider } from './mock/MockTunerProvider';

export type {
  AppAdapters,
  ArtistSeedProvider,
  EventsQuery,
  EventsRepository,
  TunerProvider,
} from './contracts';

/**
 * Central adapter registry.
 * Iteration 1 injects Mock adapters; future iterations can swap in
 * TicketmasterEventsRepository, StaticVenuesJsonRepository,
 * SpotifyArtistSeedProvider, and GeminiTunerProvider here.
 */
export function createDefaultAdapters(): AppAdapters {
  return {
    eventsRepository: new MockEventsRepository(),
    artistSeedProvider: new MockArtistSeedProvider(),
    tunerProvider: new MockTunerProvider(),
  };
}
