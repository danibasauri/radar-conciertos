import AsyncStorage from '@react-native-async-storage/async-storage';
import type { AppAdapters, TunerProvider } from './contracts';
import { GeminiTunerProvider } from './gemini/GeminiTunerProvider';
import { MockArtistSeedProvider } from './mock/MockArtistSeedProvider';
import { MockTunerProvider } from './mock/MockTunerProvider';
import { createExpoDiskFeedCacheStore } from './remote/ExpoFeedDiskCache';
import {
  DEFAULT_REMOTE_FEED_URL,
  RemoteEventsRepository,
} from './remote/RemoteEventsRepository';

export type { AppAdapters } from './contracts';

function createTunerProvider(): TunerProvider {
  const proxyUrl = process.env.EXPO_PUBLIC_TUNER_PROXY_URL?.trim();
  const proxyToken = process.env.EXPO_PUBLIC_TUNER_PROXY_TOKEN?.trim();
  if (proxyUrl) {
    return new GeminiTunerProvider({ proxyUrl, proxyToken });
  }
  const geminiApiKey = process.env.EXPO_PUBLIC_GEMINI_API_KEY?.trim();
  if (geminiApiKey) {
    return new GeminiTunerProvider({ apiKey: geminiApiKey });
  }
  return new MockTunerProvider();
}

/**
 * Central mobile runtime adapter registry.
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
