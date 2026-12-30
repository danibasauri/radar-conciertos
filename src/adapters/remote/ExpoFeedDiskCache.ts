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

    let writeSeq = 0;
    const writeQueues = new Map<string, Promise<void>>();

    const runSerialized = (filename: string, fn: () => Promise<void>): Promise<void> => {
      const prev = writeQueues.get(filename) ?? Promise.resolve();
      const next = prev.then(fn, fn);
      writeQueues.set(filename, next.catch(() => {}));
      return next;
    };

    return {
      async readText(filename: string): Promise<string | null> {
        const file = new File(cacheDir, filename);
        if (!file.exists) return null;
        return await file.text();
      },
      async writeTextAtomic(filename: string, contents: string): Promise<void> {
        await runSerialized(filename, async () => {
          writeSeq += 1;
          const suffix = `${Date.now()}-${writeSeq}`;
          const target = new File(cacheDir, filename);
          const tmp = new File(cacheDir, `${filename}.${suffix}.tmp`);
          const backup = new File(cacheDir, `${filename}.${suffix}.bak`);
          let movedTargetToBackup = false;

          try {
            await tmp.write(contents);
            if (target.exists) {
              await target.move(backup);
              movedTargetToBackup = true;
            }
            await tmp.move(target);
            if (movedTargetToBackup && backup.exists) {
              try {
                backup.delete();
              } catch {
                // ignore backup cleanup failure
              }
            }
          } catch {
            // Restore backup if we moved the previous valid file out of the way
            try {
              if (tmp.exists) tmp.delete();
            } catch {
              // ignore cleanup failure
            }
            if (movedTargetToBackup && !target.exists && backup.exists) {
              try {
                await backup.move(target);
              } catch {
                // ignore restore failure; direct overwrite below will recover
              }
            }
            await target.write(contents);
            try {
              if (backup.exists) backup.delete();
            } catch {
              // ignore cleanup failure
            }
          }
        });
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
