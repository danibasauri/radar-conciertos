import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { AppState as RNAppState, Platform } from 'react-native';
import { createDefaultAdapters, type AppAdapters } from '../adapters';
import { normalizeArtistGraphKey } from '../scoring';
import type {
  Artist,
  ArtistStatus,
  Event,
  EventIntent,
  OnboardingProfile,
  PersistedUserOverrides,
  ProfileSlot,
  RadarPreferences,
  TagPreferenceOverride,
  TunerLaunchMode,
  Venue,
} from '../types';
import {
  fetchDeezerSimilarForArtist,
  loadLocalSimilarCache,
  saveLocalSimilarCache,
} from '../utils/deezerSimilar';
import { registerKnownDeezerArtistIds } from '../utils/musicPreview';
import {
  consumeFirstActionToast,
  hydrateFeedbackPreferences,
  seedFirstActionToasts,
  showMilestoneBanner,
  triggerInteractionFeedback,
  triggerLevelUpCelebration,
} from '../utils/feedback';
import {
  BASAURI_HOME_LOCATION,
  detectUserLocation,
} from '../utils/location';
import { fetchRemotePastEventsArchive } from '../utils/pastEventsArchive';
import { computeRadarLevel } from '../utils/radarLevel';
import {
  ACTIVE_PROFILE_SLOT_KEY,
  createEmptyOverrides,
  getStorageKeyForSlot,
  hydrateOverridesPayload,
  LEGACY_STORAGE_KEY_V2,
  OVERRIDES_SCHEMA_VERSION,
  SANDBOX_STORAGE_KEY,
  STORAGE_KEY,
} from './appCatalogMerge';
import { createAppStore, type DispatchableAppStore } from './appStore';
import type {
  AppActions,
  AppCatalogSnapshot,
  AppContextValue,
  AppDerivedIndices,
  AppState,
  AppStore,
  AppStoreChannel,
  AppUiSnapshot,
  AppUserSnapshot,
  FeedStatusSnapshot,
  RatedArtistCounts,
  RawSeedBundle,
} from './appStoreTypes';
import type { SelectorInput } from './selectors';

export type {
  AppActions,
  AppCatalogSnapshot,
  AppContextValue,
  AppDerivedIndices,
  AppState,
  AppStore,
  AppStoreChannel,
  AppUiSnapshot,
  AppUserSnapshot,
  FeedStatusSnapshot,
  RatedArtistCounts,
};

const AppStoreContext = createContext<AppStore | null>(null);
const AppActionsContext = createContext<AppActions | null>(null);

async function loadActiveProfileSlot(): Promise<ProfileSlot> {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_PROFILE_SLOT_KEY);
    return raw === 'sandbox' ? 'sandbox' : 'main';
  } catch {
    return 'main';
  }
}

async function loadPersistedOverrides(
  slot: ProfileSlot = 'main'
): Promise<PersistedUserOverrides> {
  try {
    const storageKey = getStorageKeyForSlot(slot);
    const rawCurrent = await AsyncStorage.getItem(storageKey);
    if (rawCurrent) {
      const parsed = JSON.parse(rawCurrent) as Partial<PersistedUserOverrides>;
      if (parsed.schemaVersion === OVERRIDES_SCHEMA_VERSION) {
        return hydrateOverridesPayload(parsed);
      }
    }

    // Seamless migration from v2 (`going` / `would_go` -> `interested`) for main slot only
    if (slot === 'main') {
      const rawV2 = await AsyncStorage.getItem(LEGACY_STORAGE_KEY_V2);
      if (rawV2) {
        const parsedV2 = JSON.parse(rawV2) as Partial<PersistedUserOverrides>;
        return hydrateOverridesPayload(parsedV2);
      }
    }

    return createEmptyOverrides();
  } catch {
    return createEmptyOverrides();
  }
}

function computeRatedMissingSimilarSignature(store: AppStore): string {
  const ui = store.getUiSnapshot();
  if (!ui.ready) return '';
  const catalog = store.getCatalogSnapshot();
  const keys: string[] = [];
  for (const artistId of catalog.indices.ratedArtistIds) {
    const artist = catalog.artistsById[artistId];
    if (!artist || (artist.similarArtists && artist.similarArtists.length > 0)) {
      continue;
    }
    const key = normalizeArtistGraphKey(artist.name);
    if (key) keys.push(key);
  }
  keys.sort();
  return keys.join('|');
}

export const AppStateProvider: React.FC<{
  children: React.ReactNode;
  adapters?: AppAdapters;
}> = ({ children, adapters: injectedAdapters }) => {
  const adapters = useMemo(
    () => injectedAdapters ?? createDefaultAdapters(),
    [injectedAdapters]
  );

  // External store lives in a ref so state transitions NEVER re-render the Provider tree
  const storeRef = useRef<DispatchableAppStore | null>(null);
  if (!storeRef.current) {
    storeRef.current = createAppStore();
  }
  const store = storeRef.current;

  const lastBundleRef = useRef<RawSeedBundle | null>(null);
  const lastFeedRefreshAtRef = useRef<number>(Date.now());
  const mergedPastArchiveRef = useRef<{ events: Event[]; venues: Venue[] } | null>(
    null
  );
  const pastArchiveMergedCatalogVersionRef = useRef<number>(-1);
  const switchingSlotRef = useRef(false);

  // Persistence refs
  const pendingOverridesRef = useRef<{
    slot: ProfileSlot;
    overrides: PersistedUserOverrides;
  } | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedOverridesRef = useRef<PersistedUserOverrides | null>(null);

  // Milestone toast level tracker
  const lastKnownRadarLevelRef = useRef<number | null>(null);
  const lastKnownCountsRef = useRef<{
    idol: number;
    love: number;
    like: number;
    muted: number;
  } | null>(null);
  const levelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Background Deezer /related enrichment refs
  const similarInFlightRef = useRef<Set<string>>(new Set());
  const similarWorkerRunningRef = useRef(false);
  const similarQueueRef = useRef<
    Array<{ key: string; name: string; deezerId?: string }>
  >([]);

  useEffect(() => {
    hydrateFeedbackPreferences();
  }, []);

  const flushPersistedOverrides = useCallback(() => {
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingOverridesRef.current;
    if (!pending) return;
    pendingOverridesRef.current = null;
    lastPersistedOverridesRef.current = pending.overrides;
    AsyncStorage.setItem(
      getStorageKeyForSlot(pending.slot),
      JSON.stringify(pending.overrides)
    ).catch(() => {
      // Non-fatal in memory-only / restricted storage environments
    });
  }, []);

  const refreshFeed = useCallback(
    async (options?: { force?: boolean }) => {
      const currentStatus = store.getUiSnapshot().feedStatus;
      store.dispatch({
        type: 'SET_FEED_STATUS',
        origin: currentStatus.origin,
        error: currentStatus.error,
        refreshing: true,
      });
      try {
        const feed =
          options?.force && adapters.eventsRepository.refresh
            ? await adapters.eventsRepository.refresh()
            : await adapters.eventsRepository.getFeed();
        lastFeedRefreshAtRef.current = Date.now();
        const origin = adapters.eventsRepository.getLastOrigin?.() ?? 'remote';
        const repoError = adapters.eventsRepository.getLastError?.() ?? null;
        store.dispatch({
          type: 'SET_FEED_STATUS',
          origin,
          error: repoError,
          refreshing: false,
        });
        if (!lastBundleRef.current) return;
        if (
          lastBundleRef.current.feed.generatedAt === feed.generatedAt &&
          lastBundleRef.current.feed.events.length === feed.events.length
        ) {
          return;
        }
        const nextBundle: RawSeedBundle = {
          ...lastBundleRef.current,
          feed,
        };
        lastBundleRef.current = nextBundle;
        store.dispatch({ type: 'REFRESH_FEED', bundle: nextBundle });
        if (mergedPastArchiveRef.current) {
          store.dispatch({
            type: 'MERGE_PAST_ARCHIVE',
            events: mergedPastArchiveRef.current.events,
            venues: mergedPastArchiveRef.current.venues,
          });
          pastArchiveMergedCatalogVersionRef.current =
            store.getCatalogSnapshot().indices.catalogVersion;
        }
      } catch (err) {
        const fallbackOrigin =
          adapters.eventsRepository.getLastOrigin?.() ?? currentStatus.origin;
        const message =
          err instanceof Error && err.message
            ? err.message
            : 'No se pudo actualizar el catálogo.';
        store.dispatch({
          type: 'SET_FEED_STATUS',
          origin: fallbackOrigin,
          error: message,
          refreshing: false,
        });
      }
    },
    [adapters.eventsRepository, store]
  );

  const refreshLocationInternal = useCallback(
    async (silent: boolean) => {
      if (!silent) {
        store.dispatch({ type: 'SET_LOCATION_LOADING', loading: true });
      }
      const userSnap = store.getUserSnapshot();
      const previousLocation =
        userSnap.locationSource === 'gps' ? userSnap.homeLocation : undefined;
      const result = await detectUserLocation(
        BASAURI_HOME_LOCATION,
        previousLocation,
        { silent }
      );
      store.dispatch({
        type: 'SET_HOME_LOCATION',
        location: result.location,
        source: result.source,
      });
    },
    [store]
  );

  const refreshLocation = useCallback(
    () => refreshLocationInternal(false),
    [refreshLocationInternal]
  );

  // Initial hydration: overlap disk feed read with AsyncStorage slot/overrides lookup,
  // and yield one frame so Radar's floating bottom dock paints before catalog merging runs.
  useEffect(() => {
    let active = true;
    const yieldForFirstPaint = () =>
      new Promise<void>((resolve) => {
        if (typeof requestAnimationFrame === 'function') {
          requestAnimationFrame(() => resolve());
        } else {
          setTimeout(resolve, 0);
        }
      });

    async function hydrate() {
      try {
        const slotAndOverridesPromise = loadActiveProfileSlot().then(
          async (slot) => ({
            slot,
            overrides: await loadPersistedOverrides(slot),
          })
        );

        const [seedArtists, seedOptions, cachedFeed, { slot: activeSlot, overrides }] =
          await Promise.all([
            adapters.artistSeedProvider.getSeedArtists(),
            adapters.artistSeedProvider.getOnboardingSeedOptions(),
            adapters.eventsRepository.getCachedFeed
              ? adapters.eventsRepository.getCachedFeed().catch(() => null)
              : Promise.resolve(null),
            slotAndOverridesPromise,
          ]);

        if (!active) return;

        // Instant startup when offline cache exists; revalidate via ETag in background
        if (cachedFeed) {
          const bundle: RawSeedBundle = {
            seedArtists,
            seedOptions,
            feed: cachedFeed,
          };
          lastBundleRef.current = bundle;
          lastPersistedOverridesRef.current = overrides;
          await yieldForFirstPaint();
          if (!active) return;
          store.dispatch({ type: 'HYDRATE', bundle, overrides, slot: activeSlot });
          store.dispatch({
            type: 'SET_FEED_STATUS',
            origin: 'offline_cache',
            error: null,
            refreshing: true,
          });
          void refreshFeed();
          return;
        }

        const feed = await adapters.eventsRepository.getFeed();
        if (!active) return;
        lastFeedRefreshAtRef.current = Date.now();
        const origin = adapters.eventsRepository.getLastOrigin?.() ?? 'remote';
        const repoError = adapters.eventsRepository.getLastError?.() ?? null;
        const bundle: RawSeedBundle = {
          seedArtists,
          seedOptions,
          feed,
        };
        lastBundleRef.current = bundle;
        lastPersistedOverridesRef.current = overrides;
        await yieldForFirstPaint();
        if (!active) return;
        store.dispatch({ type: 'HYDRATE', bundle, overrides, slot: activeSlot });
        store.dispatch({
          type: 'SET_FEED_STATUS',
          origin,
          error: repoError,
          refreshing: false,
        });
      } catch (err) {
        if (!active) return;
        const fallbackOverrides = createEmptyOverrides();
        const fallbackBundle: RawSeedBundle = {
          seedArtists: [],
          seedOptions: [],
          feed: {
            schemaVersion: 1,
            generatedAt: new Date().toISOString(),
            sources: [],
            venues: [],
            artists: [],
            events: [],
          },
        };
        lastBundleRef.current = fallbackBundle;
        lastPersistedOverridesRef.current = fallbackOverrides;
        store.dispatch({
          type: 'HYDRATE',
          bundle: fallbackBundle,
          overrides: fallbackOverrides,
          slot: 'main',
        });
        store.dispatch({
          type: 'SET_FEED_STATUS',
          origin: 'emergency_mock',
          error:
            err instanceof Error && err.message
              ? err.message
              : 'No se pudo cargar el catálogo inicial.',
          refreshing: false,
        });
      }
    }
    void hydrate();
    return () => {
      active = false;
    };
  }, [adapters, refreshFeed, store]);

  // Store-driven side effects (debounced persistence, silent GPS, level-up toast, similar graph sync)
  useEffect(() => {
    let mounted = true;
    let locationRequested = false;
    let prevStatuses: PersistedUserOverrides['artistStatuses'] | null = null;
    let prevIntents: PersistedUserOverrides['eventIntents'] | null = null;
    let prevFeedGeneratedAt: string | null = null;
    let prevSimilarSig = '';
    let localCacheAppliedForFeed: string | null = null;

    const schedulePersistenceCheck = () => {
      const ui = store.getUiSnapshot();
      if (!ui.ready) return;
      const user = store.getUserSnapshot();
      if (lastPersistedOverridesRef.current === null) {
        lastPersistedOverridesRef.current = user.overrides;
        return;
      }
      if (lastPersistedOverridesRef.current === user.overrides) {
        return;
      }
      pendingOverridesRef.current = {
        slot: user.activeProfileSlot,
        overrides: user.overrides,
      };
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
      }
      persistTimerRef.current = setTimeout(flushPersistedOverrides, 500);
    };

    const scheduleRadarLevelCheck = () => {
      const ui = store.getUiSnapshot();
      if (!ui.ready) return;
      const user = store.getUserSnapshot();
      const statusesChanged = user.overrides.artistStatuses !== prevStatuses;
      const intentsChanged = user.overrides.eventIntents !== prevIntents;
      if (!statusesChanged && !intentsChanged && lastKnownRadarLevelRef.current !== null) {
        return;
      }
      prevStatuses = user.overrides.artistStatuses;
      prevIntents = user.overrides.eventIntents;

      if (levelTimerRef.current !== null) {
        clearTimeout(levelTimerRef.current);
      }
      levelTimerRef.current = setTimeout(() => {
        levelTimerRef.current = null;
        if (!mounted) return;
        const catalog = store.getCatalogSnapshot();
        const curUser = store.getUserSnapshot();
        const info = computeRadarLevel({
          artistsById: catalog.artistsById,
          eventsById: catalog.eventsById,
          venuesById: catalog.venuesById,
          homeLocation: curUser.homeLocation,
          dislikedStyles: curUser.onboardingProfile.dislikedStyles,
          ratedArtistIds: catalog.indices.ratedArtistIds,
          interestedEventIds: catalog.indices.interestedEventIds,
          attendedEventIds: catalog.indices.attendedEventIds,
          catalogArtistCount: catalog.indices.catalogArtistCount,
        });
        if (lastKnownRadarLevelRef.current === null) {
          lastKnownRadarLevelRef.current = info.level;
          lastKnownCountsRef.current = {
            idol: info.stats.idolCount,
            love: info.stats.loveCount,
            like: info.stats.likeCount,
            muted: info.stats.mutedCount,
          };
          seedFirstActionToasts({
            like:
              info.stats.likeCount > 0 ||
              info.stats.loveCount > 0 ||
              info.stats.idolCount > 0,
            love: info.stats.loveCount > 0 || info.stats.idolCount > 0,
            idol: info.stats.idolCount > 0,
            muted: info.stats.mutedCount > 0,
            play: curUser.onboardingCompleted,
          });
          return;
        }
        const prevCounts = lastKnownCountsRef.current ?? {
          idol: info.stats.idolCount,
          love: info.stats.loveCount,
          like: info.stats.likeCount,
          muted: info.stats.mutedCount,
        };
        lastKnownCountsRef.current = {
          idol: info.stats.idolCount,
          love: info.stats.loveCount,
          like: info.stats.likeCount,
          muted: info.stats.mutedCount,
        };

        if (info.level > lastKnownRadarLevelRef.current) {
          lastKnownRadarLevelRef.current = info.level;
          triggerLevelUpCelebration(
            info.level,
            info.title,
            info.latestUnlockedTrait?.summary
          );
        } else {
          if (info.level < lastKnownRadarLevelRef.current) {
            lastKnownRadarLevelRef.current = info.level;
          }
          // Once-only educational toasts for 1st OBSESIÓN (+3), ME FLIPA (+2), ME VA (+1), and OFF (-1)
          if (
            prevCounts.idol === 0 &&
            info.stats.idolCount >= 1 &&
            consumeFirstActionToast('idol')
          ) {
            showMilestoneBanner(
              '¡Primera OBSESIÓN!',
              'Tu señal máxima (+3): resérvala para artistas por los que viajarías; destacarán incluso en conciertos lejanos por Europa',
              'idol',
              { size: 'compact', durationMs: 7_000 }
            );
          } else if (
            prevCounts.love === 0 &&
            info.stats.loveCount >= 1 &&
            consumeFirstActionToast('love')
          ) {
            showMilestoneBanner(
              '¡Primer ME FLIPA!',
              'Señal alta (+2): brillará en tu radar local y en festivales; desliza más arriba si quieres subirlo a OBSESIÓN',
              'love',
              { size: 'compact', durationMs: 6_800 }
            );
          } else if (
            prevCounts.muted === 0 &&
            info.stats.mutedCount >= 1 &&
            consumeFirstActionToast('muted')
          ) {
            showMilestoneBanner(
              '¡Primer artista en OFF!',
              'Ocultamos a este artista y aprendemos qué escenas apartar de tu agenda',
              'muted',
              { size: 'compact', durationMs: 6_500 }
            );
          } else if (
            prevCounts.like === 0 &&
            prevCounts.love === 0 &&
            prevCounts.idol === 0 &&
            info.stats.likeCount >= 1 &&
            consumeFirstActionToast('like')
          ) {
            showMilestoneBanner(
              '¡Primer ME VA!',
              'Señal positiva (+1): sus conciertos y artistas afines subirán más arriba en tu Radar',
              'like',
              { size: 'compact', durationMs: 6_500 }
            );
          }
        }
      }, 40);
    };

    const triggerSimilarSyncIfNeeded = () => {
      if (Platform.OS === 'web') return;
      const ui = store.getUiSnapshot();
      if (!ui.ready) return;
      const catalog = store.getCatalogSnapshot();
      const feedChanged = catalog.feedGeneratedAt !== prevFeedGeneratedAt;
      const sig = computeRatedMissingSimilarSignature(store);
      if (!feedChanged && sig === prevSimilarSig) return;

      if (feedChanged) {
        registerKnownDeezerArtistIds(Object.values(catalog.artistsById));
      }

      prevFeedGeneratedAt = catalog.feedGeneratedAt;
      prevSimilarSig = sig;

      void (async () => {
        const localCache = await loadLocalSimilarCache();
        if (!mounted) return;

        const curCatalog = store.getCatalogSnapshot();
        const cachedToApply: Record<string, string[]> = {};
        let applyCount = 0;

        // Apply cached similarArtists across catalog once per feed load
        const cacheKeys = Object.keys(localCache);
        if (
          cacheKeys.length > 0 &&
          localCacheAppliedForFeed !== curCatalog.feedGeneratedAt
        ) {
          localCacheAppliedForFeed = curCatalog.feedGeneratedAt;
          for (const key of cacheKeys) {
            const hit = localCache[key];
            if (hit && hit.similar.length > 0) {
              cachedToApply[key] = hit.similar;
              applyCount += 1;
            }
          }
        }

        // Check only rated artists (O(R) instead of scanning all ~8,800 catalog artists)
        const missing: Array<{ key: string; name: string; deezerId?: string }> = [];
        const seenKeys = new Set<string>();
        for (const artistId of curCatalog.indices.ratedArtistIds) {
          const artist = curCatalog.artistsById[artistId];
          if (!artist || (artist.similarArtists && artist.similarArtists.length > 0)) {
            continue;
          }
          const key = normalizeArtistGraphKey(artist.name);
          if (!key) continue;

          const hit = localCache[key];
          if (hit) {
            if (hit.similar.length > 0 && !cachedToApply[key]) {
              cachedToApply[key] = hit.similar;
              applyCount += 1;
            }
            continue;
          }

          if (!seenKeys.has(key) && !similarInFlightRef.current.has(key)) {
            seenKeys.add(key);
            missing.push({
              key,
              name: artist.name,
              deezerId: artist.externalIds?.deezerId,
            });
          }
        }

        if (applyCount > 0) {
          store.dispatch({ type: 'MERGE_SIMILAR_ARTISTS', byKey: cachedToApply });
        }

        if (missing.length === 0) return;

        for (const item of missing) {
          similarInFlightRef.current.add(item.key);
          similarQueueRef.current.push(item);
        }

        if (similarWorkerRunningRef.current) return;
        similarWorkerRunningRef.current = true;

        try {
          let pendingBatch: Record<string, string[]> = {};
          let pendingCount = 0;
          let cacheDirty = false;
          let consecutiveFailures = 0;

          while (similarQueueRef.current.length > 0 && mounted) {
            const item = similarQueueRef.current.shift()!;
            const result = await fetchDeezerSimilarForArtist(
              item.name,
              item.deezerId
            );
            if (!mounted) break;

            if (result === null) {
              similarInFlightRef.current.delete(item.key);
              consecutiveFailures += 1;
              if (consecutiveFailures >= 4) {
                for (const dropped of similarQueueRef.current) {
                  similarInFlightRef.current.delete(dropped.key);
                }
                similarQueueRef.current = [];
                break;
              }
            } else {
              consecutiveFailures = 0;
              localCache[item.key] = {
                similar: result,
                checkedAt: new Date().toISOString(),
              };
              cacheDirty = true;
              if (result.length > 0) {
                pendingBatch[item.key] = result;
                pendingCount += 1;
              }
            }

            if (pendingCount >= 4) {
              store.dispatch({
                type: 'MERGE_SIMILAR_ARTISTS',
                byKey: pendingBatch,
              });
              pendingBatch = {};
              pendingCount = 0;
            }
            if (cacheDirty && similarQueueRef.current.length % 5 === 0) {
              await saveLocalSimilarCache({ ...localCache });
              cacheDirty = false;
            }

            if (similarQueueRef.current.length > 0) {
              await new Promise((resolve) => setTimeout(resolve, 260));
            }
          }

          if (mounted && pendingCount > 0) {
            store.dispatch({
              type: 'MERGE_SIMILAR_ARTISTS',
              byKey: pendingBatch,
            });
          }
          if (cacheDirty) {
            await saveLocalSimilarCache({ ...localCache });
          }
        } finally {
          similarWorkerRunningRef.current = false;
        }
      })();
    };

    const unsubUi = store.subscribeUi(() => {
      const ui = store.getUiSnapshot();
      if (ui.ready && !locationRequested) {
        locationRequested = true;
        void refreshLocationInternal(true);
      }
      scheduleRadarLevelCheck();
      triggerSimilarSyncIfNeeded();
    });

    const unsubUser = store.subscribeUser(() => {
      schedulePersistenceCheck();
      scheduleRadarLevelCheck();
    });

    const unsubCatalog = store.subscribeCatalog(() => {
      triggerSimilarSyncIfNeeded();
    });

    const appStateSub = RNAppState.addEventListener('change', (nextAppState) => {
      if (!store.getUiSnapshot().ready) return;
      if (nextAppState !== 'active') {
        flushPersistedOverrides();
        return;
      }
      const elapsedMs = Date.now() - lastFeedRefreshAtRef.current;
      if (elapsedMs > 30 * 60_000) {
        void refreshFeed();
      }
    });

    return () => {
      mounted = false;
      unsubUi();
      unsubUser();
      unsubCatalog();
      appStateSub.remove();
      if (levelTimerRef.current !== null) {
        clearTimeout(levelTimerRef.current);
        levelTimerRef.current = null;
      }
      flushPersistedOverrides();
    };
  }, [store, flushPersistedOverrides, refreshFeed, refreshLocationInternal]);

  // Stable action callbacks (zero dependency on state)
  const setArtistStatus = useCallback(
    (artistId: string, status: ArtistStatus) => {
      const prev = store.getCatalogSnapshot().artistsById[artistId]?.status;
      if (prev !== status) {
        if (status === 'idol') {
          triggerInteractionFeedback('idol', { countTowardsStreak: true });
        } else if (status === 'love') {
          triggerInteractionFeedback('love', { countTowardsStreak: true });
        } else if (status === 'like') {
          triggerInteractionFeedback('like', { countTowardsStreak: true });
        } else if (status === 'muted') {
          triggerInteractionFeedback('dismiss', { countTowardsStreak: true });
        } else {
          triggerInteractionFeedback('untoggle');
        }
      }
      store.dispatch({ type: 'SET_ARTIST_STATUS', artistId, status });
    },
    [store]
  );

  const toggleArtistStatus = useCallback(
    (artistId: string, targetStatus: Exclude<ArtistStatus, 'neutral'>) => {
      const prev = store.getCatalogSnapshot().artistsById[artistId]?.status;
      const next: ArtistStatus =
        prev === targetStatus ? 'neutral' : targetStatus;
      if (next === 'idol') {
        triggerInteractionFeedback('idol', { countTowardsStreak: true });
      } else if (next === 'love') {
        triggerInteractionFeedback('love', { countTowardsStreak: true });
      } else if (next === 'like') {
        triggerInteractionFeedback('like', { countTowardsStreak: true });
      } else if (next === 'muted') {
        triggerInteractionFeedback('dismiss', { countTowardsStreak: true });
      } else {
        triggerInteractionFeedback('untoggle');
      }
      store.dispatch({ type: 'TOGGLE_ARTIST_STATUS', artistId, targetStatus });
    },
    [store]
  );

  const rateTunerArtist = useCallback(
    (artist: Artist, status: ArtistStatus) => {
      if (status === 'idol') {
        triggerInteractionFeedback('idol', { countTowardsStreak: true });
      } else if (status === 'love') {
        triggerInteractionFeedback('love', { countTowardsStreak: true });
      } else if (status === 'like') {
        triggerInteractionFeedback('like', { countTowardsStreak: true });
      } else if (status === 'muted') {
        triggerInteractionFeedback('dismiss', { countTowardsStreak: true });
      } else {
        triggerInteractionFeedback('untoggle');
      }
      store.dispatch({
        type: 'UPSERT_ARTIST',
        artist: { ...artist, status },
      });
    },
    [store]
  );

  const saveNormalizedSeedArtists = useCallback(
    (artists: Artist[]) => {
      store.dispatch({ type: 'UPSERT_NORMALIZED_SEEDS', artists });
    },
    [store]
  );

  const toggleEventIntent = useCallback(
    (eventId: string, intent: EventIntent) => {
      const prev = store.getCatalogSnapshot().eventsById[eventId]?.intent;
      const next = prev === intent ? undefined : intent;
      if (next === 'interested' || next === 'attended') {
        triggerInteractionFeedback('cuadra', { countTowardsStreak: true });
      } else if (next === 'passed') {
        triggerInteractionFeedback('dismiss');
      } else {
        triggerInteractionFeedback('untoggle');
      }
      store.dispatch({ type: 'TOGGLE_EVENT_INTENT', eventId, intent });
    },
    [store]
  );

  const setOnboardingProfile = useCallback(
    (profile: OnboardingProfile) => {
      store.dispatch({ type: 'SET_ONBOARDING_PROFILE', profile });
    },
    [store]
  );

  const setRadarPreferences = useCallback(
    (patch: Partial<RadarPreferences>) => {
      store.dispatch({ type: 'SET_RADAR_PREFERENCES', patch });
    },
    [store]
  );

  const switchProfileSlot = useCallback(
    async (
      targetSlot: ProfileSlot,
      options?: { openOnboardingIfEmpty?: boolean }
    ) => {
      if (switchingSlotRef.current) return;
      const curUser = store.getUserSnapshot();
      if (targetSlot === curUser.activeProfileSlot) return;
      switchingSlotRef.current = true;
      try {
        // Cancel any pending debounced write and persist current slot exactly once
        if (persistTimerRef.current !== null) {
          clearTimeout(persistTimerRef.current);
          persistTimerRef.current = null;
        }
        pendingOverridesRef.current = null;

        const currentSlot = curUser.activeProfileSlot;
        const currentOverrides = curUser.overrides;
        await AsyncStorage.setItem(
          getStorageKeyForSlot(currentSlot),
          JSON.stringify(currentOverrides)
        ).catch(() => {});

        const targetOverrides = await loadPersistedOverrides(targetSlot);
        await AsyncStorage.setItem(ACTIVE_PROFILE_SLOT_KEY, targetSlot).catch(
          () => {}
        );

        // Reset change-tracking refs so switching profiles never fires fake toasts or writes
        lastPersistedOverridesRef.current = targetOverrides;
        lastKnownRadarLevelRef.current = null;
        lastKnownCountsRef.current = null;

        if (lastBundleRef.current) {
          store.dispatch({
            type: 'SWITCH_PROFILE_SLOT',
            bundle: lastBundleRef.current,
            overrides: targetOverrides,
            slot: targetSlot,
            openOnboardingIfEmpty: options?.openOnboardingIfEmpty ?? true,
          });
          if (mergedPastArchiveRef.current) {
            store.dispatch({
              type: 'MERGE_PAST_ARCHIVE',
              events: mergedPastArchiveRef.current.events,
              venues: mergedPastArchiveRef.current.venues,
            });
            pastArchiveMergedCatalogVersionRef.current =
              store.getCatalogSnapshot().indices.catalogVersion;
          }
        }
      } finally {
        switchingSlotRef.current = false;
      }
    },
    [store]
  );

  const toggleDislikedStyleTag = useCallback(
    (tag: string) => {
      store.dispatch({ type: 'TOGGLE_DISLIKED_STYLE_TAG', tag });
    },
    [store]
  );

  const setTagOverride = useCallback(
    (tag: string, override: TagPreferenceOverride | null) => {
      store.dispatch({ type: 'SET_TAG_OVERRIDE', tag, override });
    },
    [store]
  );

  const toggleFavoriteVenue = useCallback(
    (venueId: string) => {
      const wasFavorite = store
        .getUserSnapshot()
        .favoriteVenueIds.includes(venueId);
      triggerInteractionFeedback(wasFavorite ? 'untoggle' : 'love');
      store.dispatch({ type: 'TOGGLE_FAVORITE_VENUE', venueId });
    },
    [store]
  );

  const setTunerRoundIndex = useCallback(
    (roundIndex: number) => {
      store.dispatch({ type: 'SET_TUNER_ROUND', roundIndex });
    },
    [store]
  );

  const openTuner = useCallback(
    (mode?: TunerLaunchMode) => {
      store.dispatch({
        type: 'SET_TUNER_VISIBLE',
        visible: true,
        mode,
      });
    },
    [store]
  );

  const closeTuner = useCallback(() => {
    store.dispatch({ type: 'SET_TUNER_VISIBLE', visible: false });
  }, [store]);

  const completeOnboarding = useCallback(() => {
    store.dispatch({ type: 'COMPLETE_ONBOARDING' });
  }, [store]);

  const markRadarTourSeen = useCallback(() => {
    store.dispatch({ type: 'MARK_RADAR_TOUR_SEEN' });
  }, [store]);

  const loadPastEventsArchive = useCallback(async (): Promise<number> => {
    const currentVersion = store.getCatalogSnapshot().indices.catalogVersion;
    if (
      mergedPastArchiveRef.current &&
      pastArchiveMergedCatalogVersionRef.current === currentVersion
    ) {
      return 0;
    }
    const archive =
      mergedPastArchiveRef.current ?? (await fetchRemotePastEventsArchive());
    if (!archive || archive.events.length === 0) return 0;
    mergedPastArchiveRef.current = archive;
    const beforeCount = Object.keys(store.getCatalogSnapshot().eventsById).length;
    store.dispatch({
      type: 'MERGE_PAST_ARCHIVE',
      events: archive.events,
      venues: archive.venues,
    });
    const afterSnap = store.getCatalogSnapshot();
    pastArchiveMergedCatalogVersionRef.current = afterSnap.indices.catalogVersion;
    const afterCount = Object.keys(afterSnap.eventsById).length;
    return Math.max(0, afterCount - beforeCount);
  }, [store]);

  const importUserOverrides = useCallback(
    async (overrides: PersistedUserOverrides): Promise<void> => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingOverridesRef.current = null;
      const slot = store.getUserSnapshot().activeProfileSlot;
      lastPersistedOverridesRef.current = overrides;
      lastKnownRadarLevelRef.current = null;
      lastKnownCountsRef.current = null;

      await AsyncStorage.setItem(
        getStorageKeyForSlot(slot),
        JSON.stringify(overrides)
      ).catch(() => {
        // Non-fatal
      });

      if (lastBundleRef.current) {
        store.dispatch({
          type: 'IMPORT_OVERRIDES',
          bundle: lastBundleRef.current,
          overrides,
        });
        if (mergedPastArchiveRef.current) {
          store.dispatch({
            type: 'MERGE_PAST_ARCHIVE',
            events: mergedPastArchiveRef.current.events,
            venues: mergedPastArchiveRef.current.venues,
          });
          pastArchiveMergedCatalogVersionRef.current =
            store.getCatalogSnapshot().indices.catalogVersion;
        }
      }
    },
    [store]
  );

  const resetUserOverrides = useCallback(
    async (options?: { reopenOnboarding?: boolean }) => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingOverridesRef.current = null;
      const slot = store.getUserSnapshot().activeProfileSlot;
      if (slot === 'sandbox') {
        await AsyncStorage.removeItem(SANDBOX_STORAGE_KEY).catch(() => {});
      } else {
        await Promise.all([
          AsyncStorage.removeItem(STORAGE_KEY).catch(() => {}),
          AsyncStorage.removeItem(LEGACY_STORAGE_KEY_V2).catch(() => {}),
        ]);
      }
      lastKnownRadarLevelRef.current = 0;
      lastKnownCountsRef.current = { idol: 0, love: 0, like: 0, muted: 0 };
      seedFirstActionToasts({
        like: false,
        love: false,
        idol: false,
        muted: false,
        play: false,
      });
      if (lastBundleRef.current) {
        store.dispatch({
          type: 'RESET_OVERRIDES',
          bundle: lastBundleRef.current,
          reopenOnboarding: options?.reopenOnboarding ?? true,
        });
        // Prevent schedulePersistenceCheck from writing empty overrides back right after removal
        lastPersistedOverridesRef.current = store.getUserSnapshot().overrides;
        if (mergedPastArchiveRef.current) {
          store.dispatch({
            type: 'MERGE_PAST_ARCHIVE',
            events: mergedPastArchiveRef.current.events,
            venues: mergedPastArchiveRef.current.venues,
          });
          pastArchiveMergedCatalogVersionRef.current =
            store.getCatalogSnapshot().indices.catalogVersion;
        }
      }
    },
    [store]
  );

  const actions = useMemo<AppActions>(
    () => ({
      adapters,
      setArtistStatus,
      toggleArtistStatus,
      rateTunerArtist,
      saveNormalizedSeedArtists,
      toggleEventIntent,
      setOnboardingProfile,
      setRadarPreferences,
      switchProfileSlot,
      toggleDislikedStyleTag,
      setTagOverride,
      toggleFavoriteVenue,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      markRadarTourSeen,
      refreshLocation,
      refreshFeed,
      loadPastEventsArchive,
      importUserOverrides,
      resetUserOverrides,
    }),
    [
      adapters,
      setArtistStatus,
      toggleArtistStatus,
      rateTunerArtist,
      saveNormalizedSeedArtists,
      toggleEventIntent,
      setOnboardingProfile,
      setRadarPreferences,
      switchProfileSlot,
      toggleDislikedStyleTag,
      setTagOverride,
      toggleFavoriteVenue,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      markRadarTourSeen,
      refreshLocation,
      refreshFeed,
      loadPastEventsArchive,
      importUserOverrides,
      resetUserOverrides,
    ]
  );

  return (
    <AppStoreContext.Provider value={store}>
      <AppActionsContext.Provider value={actions}>
        {children}
      </AppActionsContext.Provider>
    </AppStoreContext.Provider>
  );
};

// ---------------------------------------------------------------------------
// Granular subscription hooks (`useSyncExternalStore`)
// ---------------------------------------------------------------------------

export function useAppStore(): AppStore {
  const store = useContext(AppStoreContext);
  if (!store) {
    throw new Error('AppState hooks must be used inside AppStateProvider');
  }
  return store;
}

/**
 * Stable action callbacks + adapters — NEVER triggers re-renders on state changes.
 */
export function useAppActions(): AppActions {
  const actions = useContext(AppActionsContext);
  if (!actions) {
    throw new Error('useAppActions must be used inside AppStateProvider');
  }
  return actions;
}

/**
 * General selector hook scoped to a domain channel (defaults to `'all'`).
 * Selector MUST return a primitive or a referentially stable object from the state.
 */
export function useAppSelector<T>(
  selector: (state: AppState) => T,
  channel: AppStoreChannel = 'all'
): T {
  const store = useAppStore();
  const subscribe = useCallback(
    (listener: () => void) => store.subscribe(channel, listener),
    [store, channel]
  );
  return useSyncExternalStore(subscribe, () => selector(store.getSnapshot()));
}

/** Ephemeral UI slice (`ready`, `tunerModalVisible`, `tunerInitialMode`, `locationLoading`). */
export function useAppUi(): AppUiSnapshot {
  const store = useAppStore();
  return useSyncExternalStore(store.subscribeUi, store.getUiSnapshot);
}

/** Primitive selector — only re-renders when hydration `ready` flips. */
export function useAppReady(): boolean {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUi,
    () => store.getUiSnapshot().ready
  );
}

/** Primitive selector — only re-renders when `tunerModalVisible` flips. */
export function useTunerModalVisible(): boolean {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUi,
    () => store.getUiSnapshot().tunerModalVisible
  );
}

/** Primitive selector — only re-renders when `locationLoading` flips. */
export function useLocationLoading(): boolean {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUi,
    () => store.getUiSnapshot().locationLoading
  );
}

/** Referentially stable feed origin/error snapshot (never triggers scoring/catalog re-renders). */
export function useFeedStatus(): FeedStatusSnapshot {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUi,
    () => store.getUiSnapshot().feedStatus
  );
}

/** Catalog slice (entities + O(1) derived indices). */
export function useAppCatalog(): AppCatalogSnapshot {
  const store = useAppStore();
  return useSyncExternalStore(store.subscribeCatalog, store.getCatalogSnapshot);
}

/** O(1) derived indices only (`ratedArtistIds`, `upcomingArtistIds`, `ratedCounts`, etc.). */
export function useAppIndices(): AppDerivedIndices {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeCatalog,
    () => store.getCatalogSnapshot().indices
  );
}

/** User profile, overrides, preferences, location, and onboarding slice. */
export function useAppUser(): AppUserSnapshot {
  const store = useAppStore();
  return useSyncExternalStore(store.subscribeUser, store.getUserSnapshot);
}

/** Primitive selector for active profile slot (`main` | `sandbox`). */
export function useActiveProfileSlot(): ProfileSlot {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUser,
    () => store.getUserSnapshot().activeProfileSlot
  );
}

export function useRadarPreferences(): RadarPreferences {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUser,
    () => store.getUserSnapshot().radarPreferences
  );
}

/** Primitive boolean selector for whether initial onboarding has been completed. */
export function useOnboardingCompleted(): boolean {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeUser,
    () => store.getUserSnapshot().onboardingCompleted
  );
}

/** Primitive boolean selector for the 3-step first-time Radar tour. */
export function useShowRadarTour(): boolean {
  const store = useAppStore();
  const subscribe = useCallback(
    (listener: () => void) => {
      const unsubUi = store.subscribeUi(listener);
      const unsubUser = store.subscribeUser(listener);
      return () => {
        unsubUi();
        unsubUser();
      };
    },
    [store]
  );
  return useSyncExternalStore(subscribe, () => {
    const ui = store.getUiSnapshot();
    const user = store.getUserSnapshot();
    return (
      ui.ready &&
      user.onboardingCompleted &&
      !ui.tunerModalVisible &&
      !user.radarTourSeen
    );
  });
}

/** Entity selector — only re-renders when THIS artist reference changes. */
export function useArtistById(artistId: string): Artist | undefined {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeCatalog,
    () => store.getCatalogSnapshot().artistsById[artistId]
  );
}

/** Entity selector — only re-renders when THIS event reference changes. */
export function useEventById(eventId: string): Event | undefined {
  const store = useAppStore();
  return useSyncExternalStore(
    store.subscribeCatalog,
    () => store.getCatalogSnapshot().eventsById[eventId]
  );
}

/** Primitive selector — only re-renders when THIS venue's favorite status flips. */
export function useIsFavoriteVenue(venueId: string): boolean {
  const store = useAppStore();
  return useSyncExternalStore(store.subscribeUser, () =>
    store.getUserSnapshot().favoriteVenueIds.includes(venueId)
  );
}

/**
 * Stable `SelectorInput` subscription for screens that run scoring selectors.
 * When `pauseWhileTunerOpen` is true, returns the last frozen snapshot while
 * `TunerModal` covers the screen so background screens incur 0 re-renders per tap.
 */
export function useScoringSelectorInput(options?: {
  pauseWhileTunerOpen?: boolean;
}): SelectorInput {
  const store = useAppStore();
  const pauseWhileTunerOpen = Boolean(options?.pauseWhileTunerOpen);
  const pausedSnapshotRef = useRef<SelectorInput | null>(null);

  const subscribe = useCallback(
    (listener: () => void) => {
      if (!pauseWhileTunerOpen) {
        return store.subscribeScoring(listener);
      }
      const unsubScoring = store.subscribeScoring(listener);
      const unsubUi = store.subscribeUi(listener);
      return () => {
        unsubScoring();
        unsubUi();
      };
    },
    [store, pauseWhileTunerOpen]
  );

  const getSnapshot = useCallback(() => {
    if (
      pauseWhileTunerOpen &&
      store.getUiSnapshot().tunerModalVisible &&
      pausedSnapshotRef.current !== null
    ) {
      return pausedSnapshotRef.current;
    }
    const next = store.getScoringInputSnapshot();
    pausedSnapshotRef.current = next;
    return next;
  }, [store, pauseWhileTunerOpen]);

  return useSyncExternalStore(subscribe, getSnapshot);
}
