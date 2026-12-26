import type { AppAdapters, TunerProvider } from './contracts';
import { GeminiTunerProvider } from './gemini/GeminiTunerProvider';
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

function createTunerProvider(): TunerProvider {
  const geminiApiKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim();
  if (geminiApiKey) {
    return new GeminiTunerProvider({ apiKey: geminiApiKey });
  }
  return new MockTunerProvider();
}

/**
 * Central adapter registry.
 * Uses GeminiTunerProvider when EXPO_PUBLIC_GEMINI_API_KEY is configured,
 * falling back cleanly to MockTunerProvider otherwise.
 */
export function createDefaultAdapters(): AppAdapters {
  return {
    eventsRepository: new MockEventsRepository(),
    artistSeedProvider: new MockArtistSeedProvider(),
    tunerProvider: createTunerProvider(),
  };
}
