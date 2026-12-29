import { File, Paths } from 'expo-file-system';
import { Platform } from 'react-native';
import {
  createFileBackedFeedCacheStore,
  createKeyValueFeedCacheStore,
  type DiskFileDriver,
  type FeedCacheStore,
  type KeyValueStorage,
} from './RemoteEventsRepository';

function createExpoCacheDirectoryDriver(): DiskFileDriver | null {
  if (Platform.OS === 'web') return null;

  try {
    const cacheDir = Paths.cache;
    if (!cacheDir || !cacheDir.uri) return null;

    return {
      async readText(filename: string): Promise<string | null> {
        const file = new File(cacheDir, filename);
        if (!file.exists) return null;
        return await file.text();
      },
      async writeTextAtomic(filename: string, contents: string): Promise<void> {
        const target = new File(cacheDir, filename);
        const tmp = new File(cacheDir, `${filename}.tmp`);
        try {
          if (tmp.exists) {
            tmp.delete();
          }
          await tmp.write(contents);
          if (target.exists) {
            target.delete();
          }
          await tmp.move(target);
        } catch {
          // Fallback to direct overwrite if atomic move is unsupported on device FS
          try {
            if (tmp.exists) tmp.delete();
          } catch {
            // ignore cleanup failure
          }
          await target.write(contents);
        }
      },
    };
  } catch {
    return null;
  }
}

/**
 * Production feed cache store:
 * - On iOS & Android: stores `events.json` (~2.6MB+) on disk inside `Paths.cache`
 *   using `expo-file-system`, transparently migrating & removing any legacy
 *   AsyncStorage blob on first read.
 * - On Web (or if FS is unavailable): falls back gracefully to `AsyncStorage`.
 */
export function createExpoDiskFeedCacheStore(
  legacyAsyncStorage: KeyValueStorage
): FeedCacheStore {
  const driver = createExpoCacheDirectoryDriver();
  if (!driver) {
    return createKeyValueFeedCacheStore(legacyAsyncStorage);
  }
  return createFileBackedFeedCacheStore(driver, {
    legacyStorage: legacyAsyncStorage,
  });
}
