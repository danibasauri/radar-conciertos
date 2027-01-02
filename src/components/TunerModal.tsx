import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { navigateToRadar } from '../navigation/navigationService';
import {
  findCalibrationCandidates,
  haversineDistanceKm,
  normalizeArtistGraphKey,
  parseExplicitDislikedTags,
} from '../scoring';
import {
  useAppActions,
  useAppCatalog,
  useAppStore,
  useAppUi,
  useAppUser,
  useOnboardingCompleted,
  useTunerModalVisible,
} from '../state/AppStateContext';
import { useAudioPreviewActions } from '../state/AudioPreviewContext';
import { buildScoringContext } from '../state/selectors';
import {
  COLORS,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../theme';
import type {
  Artist,
  ArtistStatus,
  TunerLaunchMode,
  TunerLiveIntentSignal,
  TunerMode,
  TunerRoundSummary,
  TunerSuggestion,
} from '../types';
import {
  buildFinalVerificationRound,
  buildUpcomingEventsByArtistKey,
  findLocalAffinityCandidates,
  getAvailableOnboardingFestivals,
  pickRelevantArtistsForFestival,
  pickRelevantArtistsForFestivals,
  suggestOppositeFestivals,
  type FestivalArtistCandidate,
  type OnboardingFestivalSummary,
} from '../utils/festivalOnboarding';
import { getTodayDateKey } from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';
import type { ToggleableArtistStatus } from './RatingControls';
import { FloatingReactionOverlay } from './FloatingReactionOverlay';
import { MilestoneToast } from './MilestoneToast';
import { SignalFaderOverlay } from './SignalFaderOverlay';
import type { ExpandedArtistContext } from './tuner/ArtistEventsContext';
import { FestivalOnboardingFlow } from './tuner/FestivalOnboardingFlow';
import { TunerRoundsView } from './tuner/TunerRoundsView';
import {
  FESTIVAL_INITIAL_ARTISTS,
  FESTIVAL_MORE_STEP,
  MIN_INSTANT_CATALOG_BATCH,
  normalizeName,
  recommendTunerMode,
  resolveLiveArtist,
  TARGET_BATCH_SIZE,
  type OnboardingStage,
  type TunerPhase,
} from './tuner/tunerShared';

interface TunerFallbackNotice {
  kind: 'mock' | 'local_after_error';
  message: string;
}

interface ModeFeedState {
  suggestions: TunerSuggestion[];
  hasMore: boolean;
  loadingInitial: boolean;
  loadingMore: boolean;
  errorMessage: string | null;
  fallbackNotice: TunerFallbackNotice | null;
  loadedOnce: boolean;
}

function createInitialModeFeed(): ModeFeedState {
  return {
    suggestions: [],
    hasMore: true,
    loadingInitial: false,
    loadingMore: false,
    errorMessage: null,
    fallbackNotice: null,
    loadedOnce: false,
  };
}

const ONBOARDING_HIDDEN_FESTIVAL_IDS = new Set([
  'fest-canelaparty',
  'fest-tomavistas',
  'fest-ehz',
  'fest-cruilla',
]);

function createInitialFeeds(): Record<TunerMode, ModeFeedState> {
  return {
    affinity: createInitialModeFeed(),
    mixed: createInitialModeFeed(),
    noise: createInitialModeFeed(),
  };
}

/**
 * Visibility gate that mounts content synchronously on frame 0 when opening
 * (no blank white flash) and keeps `<Modal>` mounted briefly while sliding down.
 */
export const TunerModal: React.FC = () => {
  const tunerModalVisible = useTunerModalVisible();
  const onboardingCompleted = useOnboardingCompleted();
  const [contentMounted, setContentMounted] = useState(tunerModalVisible);
  const requestCloseRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (tunerModalVisible) {
      setContentMounted(true);
      return;
    }
    const timer = setTimeout(() => {
      setContentMounted(false);
    }, 380);
    return () => clearTimeout(timer);
  }, [tunerModalVisible]);

  const shouldRenderContent = tunerModalVisible || contentMounted;
  if (!shouldRenderContent) return null;

  // Use fullScreen during initial onboarding so iOS pageSheet swipe-down cannot dismiss it prematurely
  const isInitialOnboarding = !onboardingCompleted;

  return (
    <Modal
      visible={tunerModalVisible}
      animationType="slide"
      presentationStyle={isInitialOnboarding ? 'fullScreen' : 'pageSheet'}
      onDismiss={() => setContentMounted(false)}
      onRequestClose={() => {
        requestCloseRef.current?.();
      }}
    >
      <TunerModalContent requestCloseRef={requestCloseRef} />
    </Modal>
  );
};

interface TunerModalContentProps {
  requestCloseRef: React.MutableRefObject<(() => void) | null>;
}

const TunerModalContent: React.FC<TunerModalContentProps> = ({
  requestCloseRef,
}) => {
  const store = useAppStore();
  const {
    adapters,
    rateTunerArtist,
    saveNormalizedSeedArtists,
    setOnboardingProfile,
    toggleDislikedStyleTag,
    setTunerRoundIndex,
    closeTuner,
    completeOnboarding,
  } = useAppActions();
  const ui = useAppUi();
  const catalog = useAppCatalog();
  const user = useAppUser();
  const { stop: stopAudioPreview } = useAudioPreviewActions();

  const [phase, setPhase] = useState<TunerPhase>(() =>
    user.onboardingCompleted ? 'rounds' : 'onboarding'
  );
  const [onboardingStage, setOnboardingStage] =
    useState<OnboardingStage>('pick_liked');

  // Shared festival explorer state (used both in onboarding & in `rounds` -> `festivals` tab)
  const [festivalQuery, setFestivalQuery] = useState('');
  const [activeFestivalId, setActiveFestivalId] = useState<string | null>(null);
  const [activeFestivalCandidates, setActiveFestivalCandidates] = useState<
    FestivalArtistCandidate[]
  >([]);
  const [hasMoreFestivalArtists, setHasMoreFestivalArtists] = useState(true);
  const [exploredLikedFestivalIds, setExploredLikedFestivalIds] = useState<
    string[]
  >([]);
  const [exploredOppositeFestivalIds, setExploredOppositeFestivalIds] =
    useState<string[]>([]);
  const [finalAffinityItems, setFinalAffinityItems] = useState<
    TunerSuggestion[]
  >([]);
  const [hasMoreFinalAffinity, setHasMoreFinalAffinity] = useState(true);
  const [computingFinalAffinity, setComputingFinalAffinity] = useState(false);
  const [finalNoiseItems, setFinalNoiseItems] = useState<TunerSuggestion[]>([]);
  const [hasMoreFinalNoise, setHasMoreFinalNoise] = useState(true);
  const [computingFinalNoise, setComputingFinalNoise] = useState(false);
  const finalAffinitySeenRef = useRef<Set<string>>(new Set());
  const finalNoiseSeenRef = useRef<Set<string>>(new Set());
  const lastFinalLoadAtRef = useRef<number>(0);
  const [expandedContext, setExpandedContext] =
    useState<ExpandedArtistContext | null>(null);
  const [hideRatedInFestivalMode, setHideRatedInFestivalMode] = useState(false);

  // Rounds calibration state (`null` = smart calibration mode chooser)
  const [mode, setMode] = useState<TunerLaunchMode | null>(
    () => ui.tunerInitialMode
  );
  const [feedsByMode, setFeedsByMode] =
    useState<Record<TunerMode, ModeFeedState>>(createInitialFeeds);
  const [normalizedToastCount, setNormalizedToastCount] = useState(0);
  const [sessionRatedIds, setSessionRatedIds] = useState<Set<string>>(
    () => new Set()
  );

  const sessionSuggestedNamesByModeRef = useRef<Record<TunerMode, Set<string>>>(
    {
      affinity: new Set(),
      mixed: new Set(),
      noise: new Set(),
    }
  );
  const lastRoundSummaryByModeRef = useRef<
    Partial<Record<TunerMode, TunerRoundSummary>>
  >({});
  const modeRoundCounterRef = useRef<Record<TunerMode, number>>({
    affinity: user.tunerRoundIndex,
    mixed: 0,
    noise: 0,
  });
  const loadingModeRef = useRef<Record<TunerMode, boolean>>({
    affinity: false,
    mixed: false,
    noise: false,
  });
  const lastLoadMoreAtRef = useRef<number>(0);
  const lastFestivalLoadMoreAtRef = useRef<number>(0);
  const mountedRef = useRef(true);
  const sessionGenerationRef = useRef(0);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (stepTimerRef.current !== null) {
        clearTimeout(stepTimerRef.current);
        stepTimerRef.current = null;
      }
      if (finishTimerRef.current !== null) {
        clearTimeout(finishTimerRef.current);
        finishTimerRef.current = null;
      }
    };
  }, []);

  const totalRounds = adapters.tunerProvider.getTotalRounds();
  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';

  const explicitDislikedTagSet = useMemo(
    () => parseExplicitDislikedTags(user.onboardingProfile.dislikedStyles),
    [user.onboardingProfile.dislikedStyles]
  );

  const todayKey = useTodayDateKey();

  // O(1) derived indices from store (never scans ~8,800 catalog artists per render/tap)
  const artistIdByNormName = catalog.indices.artistIdByNormName;
  const profileCounts = catalog.indices.ratedCounts;
  const catalogVersion = catalog.indices.catalogVersion;

  const allFestivals = useMemo(
    () => getAvailableOnboardingFestivals(store.getCatalogSnapshot().eventsById),
    [store, catalogVersion]
  );

  const onboardingFestivals = useMemo(
    () => allFestivals.filter((f) => !ONBOARDING_HIDDEN_FESTIVAL_IDS.has(f.id)),
    [allFestivals]
  );

  const upcomingEventsIndex = useMemo(() => {
    const snap = store.getCatalogSnapshot();
    return buildUpcomingEventsByArtistKey(
      snap.eventsById,
      snap.venuesById,
      todayKey
    );
  }, [store, catalogVersion, todayKey]);

  const festivalsById = useMemo(() => {
    const map = new Map<string, OnboardingFestivalSummary>();
    for (const f of allFestivals) map.set(f.id, f);
    return map;
  }, [allFestivals]);

  const activeFestival = activeFestivalId
    ? festivalsById.get(activeFestivalId) ?? null
    : null;

  const oppositeSuggestions = useMemo(() => {
    if (phase !== 'onboarding' || onboardingStage !== 'pick_opposite') {
      return [];
    }
    return suggestOppositeFestivals({
      likedFestivalIds: exploredLikedFestivalIds,
      artistsById: store.getCatalogSnapshot().artistsById,
      allFestivals: onboardingFestivals,
      limit: 8,
    });
  }, [
    phase,
    onboardingStage,
    exploredLikedFestivalIds,
    onboardingFestivals,
    store,
  ]);

  const filteredFestivals = useMemo(() => {
    const q = normalizeName(festivalQuery);
    if (!q) return allFestivals;
    return allFestivals.filter(
      (f) =>
        normalizeName(f.name).includes(q) ||
        normalizeName(f.city).includes(q) ||
        normalizeName(f.sceneLabel).includes(q)
    );
  }, [allFestivals, festivalQuery]);

  // Live agenda counts for chooser + top mode tabs (recomputed on open or tab switch, never per-tap)
  const calibrationCounts = useMemo(() => {
    if (phase !== 'rounds') {
      return { mixed: 0, noise: 0 };
    }
    const scoringInput = store.getScoringInputSnapshot();
    const ctx = buildScoringContext(scoringInput);
    const mixed = findCalibrationCandidates(ctx, {
      mode: 'mixed',
      fromDateKey: todayKey,
      limit: 12,
      weights: scoringInput.scoringWeights,
    }).length;
    const noise = findCalibrationCandidates(ctx, {
      mode: 'noise',
      fromDateKey: todayKey,
      limit: 12,
      weights: scoringInput.scoringWeights,
    }).length;
    return { mixed, noise };
  }, [phase, mode, store, todayKey]);

  const recommendation = useMemo(
    () =>
      recommendTunerMode({
        idolCount: profileCounts.idol,
        loveCount: profileCounts.love,
        likeCount: profileCounts.like,
        mutedCount: profileCounts.muted,
        mixedCount: calibrationCounts.mixed,
        noiseCount: calibrationCounts.noise,
      }),
    [
      profileCounts.idol,
      profileCounts.love,
      profileCounts.like,
      profileCounts.muted,
      calibrationCounts.mixed,
      calibrationCounts.noise,
    ]
  );

  // Stop audio preview if modal unmounts
  useEffect(() => {
    return () => {
      stopAudioPreview();
    };
  }, [stopAudioPreview]);

  const trackSessionRate = useCallback(
    (artistId: string, nextStatus: ArtistStatus) => {
      setSessionRatedIds((prev) => {
        const next = new Set(prev);
        if (nextStatus === 'neutral') {
          next.delete(artistId);
        } else {
          next.add(artistId);
        }
        return next;
      });
    },
    []
  );

  const handleRateTunerArtist = useCallback(
    (artist: Artist, status: ArtistStatus) => {
      rateTunerArtist(artist, status);
      trackSessionRate(artist.id, status);
    },
    [rateTunerArtist, trackSessionRate]
  );

  const handleToggleQuickArtist = useCallback(
    (fallbackArtist: Artist, target: ToggleableArtistStatus) => {
      const snap = store.getCatalogSnapshot();
      const live = resolveLiveArtist(
        snap.artistsById,
        snap.indices.artistIdByNormName,
        fallbackArtist
      );
      const nextStatus: ArtistStatus =
        live.status === target ? 'neutral' : target;
      rateTunerArtist(live, nextStatus);
      trackSessionRate(live.id, nextStatus);
    },
    [store, rateTunerArtist, trackSessionRate]
  );

  const handleToggleLikedFestival = useCallback((festivalId: string) => {
    setExploredLikedFestivalIds((prev) =>
      prev.includes(festivalId)
        ? prev.filter((id) => id !== festivalId)
        : [...prev, festivalId]
    );
  }, []);

  const handleToggleOppositeFestival = useCallback((festivalId: string) => {
    setExploredOppositeFestivalIds((prev) =>
      prev.includes(festivalId)
        ? prev.filter((id) => id !== festivalId)
        : [...prev, festivalId]
    );
  }, []);

  const startOnboardingFestivalMix = useCallback(
    (festivalIds: string[], targetStage: 'rate_liked' | 'rate_opposite') => {
      if (festivalIds.length === 0) return;
      const snapshot = store.getCatalogSnapshot();
      const picked = pickRelevantArtistsForFestivals(festivalIds, {
        artistsById: snapshot.artistsById,
        eventsById: snapshot.eventsById,
        hideAlreadyRated: false,
        limit: FESTIVAL_INITIAL_ARTISTS,
      });
      setActiveFestivalId(festivalIds[0] ?? null);
      setActiveFestivalCandidates(picked);
      setHasMoreFestivalArtists(picked.length >= FESTIVAL_INITIAL_ARTISTS);
      setOnboardingStage(targetStage);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [store]
  );

  const openFestivalLineup = useCallback(
    (
      festivalId: string,
      targetStage?: 'rate_liked' | 'rate_opposite',
      hideRated = false
    ) => {
      const snapshot = store.getCatalogSnapshot();
      const picked = pickRelevantArtistsForFestival(festivalId, {
        artistsById: snapshot.artistsById,
        eventsById: snapshot.eventsById,
        hideAlreadyRated: hideRated,
        limit: FESTIVAL_INITIAL_ARTISTS,
      });
      setActiveFestivalId(festivalId);
      setActiveFestivalCandidates(picked);
      setHasMoreFestivalArtists(picked.length >= FESTIVAL_INITIAL_ARTISTS);
      if (targetStage === 'rate_liked') {
        setExploredLikedFestivalIds((prev) =>
          prev.includes(festivalId) ? prev : [...prev, festivalId]
        );
        setOnboardingStage('rate_liked');
      } else if (targetStage === 'rate_opposite') {
        setExploredOppositeFestivalIds((prev) =>
          prev.includes(festivalId) ? prev : [...prev, festivalId]
        );
        setOnboardingStage('rate_opposite');
      } else {
        setExploredLikedFestivalIds((prev) =>
          prev.includes(festivalId) ? prev : [...prev, festivalId]
        );
      }
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [store]
  );

  const handleLoadMoreFestivalArtists = useCallback(() => {
    if (!hasMoreFestivalArtists) return;
    const now = Date.now();
    if (now - lastFestivalLoadMoreAtRef.current < 250) return;
    lastFestivalLoadMoreAtRef.current = now;
    const snapshot = store.getCatalogSnapshot();
    const alreadyShownKeys = new Set<string>(
      activeFestivalCandidates
        .map((c) => normalizeArtistGraphKey(c.artist.name))
        .filter(Boolean)
    );

    let more: FestivalArtistCandidate[] = [];
    if (phase === 'onboarding') {
      const mixIds =
        onboardingStage === 'rate_opposite'
          ? exploredOppositeFestivalIds
          : exploredLikedFestivalIds;
      if (mixIds.length === 0) return;
      more = pickRelevantArtistsForFestivals(mixIds, {
        artistsById: snapshot.artistsById,
        eventsById: snapshot.eventsById,
        excludeArtistKeys: alreadyShownKeys,
        hideAlreadyRated: false,
        limit: FESTIVAL_MORE_STEP,
      });
    } else {
      if (!activeFestivalId) return;
      more = pickRelevantArtistsForFestival(activeFestivalId, {
        artistsById: snapshot.artistsById,
        eventsById: snapshot.eventsById,
        excludeArtistKeys: alreadyShownKeys,
        hideAlreadyRated: hideRatedInFestivalMode,
        limit: FESTIVAL_MORE_STEP,
      });
    }

    if (more.length === 0) {
      setHasMoreFestivalArtists(false);
      return;
    }
    setActiveFestivalCandidates((prev) => [...prev, ...more]);
    if (more.length < FESTIVAL_MORE_STEP) {
      setHasMoreFestivalArtists(false);
    }
  }, [
    activeFestivalId,
    hasMoreFestivalArtists,
    activeFestivalCandidates,
    phase,
    onboardingStage,
    exploredLikedFestivalIds,
    exploredOppositeFestivalIds,
    hideRatedInFestivalMode,
    store,
  ]);

  const FINAL_STEP_PAGE_SIZE = 8;

  const openFinalAffinityStep = useCallback(() => {
    setExpandedContext(null);
    setOnboardingStage('final_affinity');
    setComputingFinalAffinity(true);
    finalAffinitySeenRef.current = new Set();
    scrollRef.current?.scrollTo({ y: 0, animated: false });

    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current);
    }
    stepTimerRef.current = setTimeout(() => {
      stepTimerRef.current = null;
      if (!mountedRef.current) return;
      const scoringInput = store.getScoringInputSnapshot();
      const scoringCtx = buildScoringContext(scoringInput);
      const batch = findLocalAffinityCandidates(scoringCtx, {
        fromDateKey: getTodayDateKey(),
        limit: FINAL_STEP_PAGE_SIZE,
        weights: scoringInput.scoringWeights,
      });
      for (const item of batch) {
        finalAffinitySeenRef.current.add(normalizeName(item.artist.name));
      }
      setFinalAffinityItems(batch);
      setHasMoreFinalAffinity(batch.length >= FINAL_STEP_PAGE_SIZE);
      setComputingFinalAffinity(false);
    }, 25);
  }, [store]);

  const handleLoadMoreFinalAffinity = useCallback(() => {
    if (!hasMoreFinalAffinity || computingFinalAffinity) return;
    const now = Date.now();
    if (now - lastFinalLoadAtRef.current < 250) return;
    lastFinalLoadAtRef.current = now;

    const scoringInput = store.getScoringInputSnapshot();
    const scoringCtx = buildScoringContext(scoringInput);
    const more = findLocalAffinityCandidates(scoringCtx, {
      fromDateKey: getTodayDateKey(),
      excludedNames: new Set(finalAffinitySeenRef.current),
      limit: FINAL_STEP_PAGE_SIZE,
      weights: scoringInput.scoringWeights,
    });
    if (more.length === 0) {
      setHasMoreFinalAffinity(false);
      return;
    }
    for (const item of more) {
      finalAffinitySeenRef.current.add(normalizeName(item.artist.name));
    }
    setFinalAffinityItems((prev) => [...prev, ...more]);
    if (more.length < FINAL_STEP_PAGE_SIZE) {
      setHasMoreFinalAffinity(false);
    }
  }, [hasMoreFinalAffinity, computingFinalAffinity, store]);

  const openFinalNoiseStep = useCallback(() => {
    setExpandedContext(null);
    setOnboardingStage('final_noise');
    setComputingFinalNoise(true);
    finalNoiseSeenRef.current = new Set(finalAffinitySeenRef.current);
    scrollRef.current?.scrollTo({ y: 0, animated: false });

    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current);
    }
    stepTimerRef.current = setTimeout(() => {
      stepTimerRef.current = null;
      if (!mountedRef.current) return;
      const scoringInput = store.getScoringInputSnapshot();
      const scoringCtx = buildScoringContext(scoringInput);
      const result = buildFinalVerificationRound(scoringCtx, {
        fromDateKey: getTodayDateKey(),
        excludedNames: new Set(finalNoiseSeenRef.current),
        oppositeFestivalIds: exploredOppositeFestivalIds,
        affinityLimit: 0,
        antiAffinityLimit: FINAL_STEP_PAGE_SIZE,
        weights: scoringInput.scoringWeights,
      });
      const batch = result.antiAffinities;
      for (const item of batch) {
        finalNoiseSeenRef.current.add(normalizeName(item.artist.name));
      }
      setFinalNoiseItems(batch);
      setHasMoreFinalNoise(batch.length >= FINAL_STEP_PAGE_SIZE);
      setComputingFinalNoise(false);
    }, 25);
  }, [exploredOppositeFestivalIds, store]);

  const handleLoadMoreFinalNoise = useCallback(() => {
    if (!hasMoreFinalNoise || computingFinalNoise) return;
    const now = Date.now();
    if (now - lastFinalLoadAtRef.current < 250) return;
    lastFinalLoadAtRef.current = now;

    const scoringInput = store.getScoringInputSnapshot();
    const scoringCtx = buildScoringContext(scoringInput);
    const result = buildFinalVerificationRound(scoringCtx, {
      fromDateKey: getTodayDateKey(),
      excludedNames: new Set(finalNoiseSeenRef.current),
      oppositeFestivalIds: exploredOppositeFestivalIds,
      affinityLimit: 0,
      antiAffinityLimit: FINAL_STEP_PAGE_SIZE,
      weights: scoringInput.scoringWeights,
    });
    const more = result.antiAffinities;
    if (more.length === 0) {
      setHasMoreFinalNoise(false);
      return;
    }
    for (const item of more) {
      finalNoiseSeenRef.current.add(normalizeName(item.artist.name));
    }
    setFinalNoiseItems((prev) => [...prev, ...more]);
    if (more.length < FINAL_STEP_PAGE_SIZE) {
      setHasMoreFinalNoise(false);
    }
  }, [
    hasMoreFinalNoise,
    computingFinalNoise,
    exploredOppositeFestivalIds,
    store,
  ]);

  const recordSummaryFromSuggestions = useCallback(
    (targetMode: TunerMode, list: TunerSuggestion[]) => {
      if (list.length === 0) return;
      const snap = store.getCatalogSnapshot();
      const recentSlice = list.slice(-TARGET_BATCH_SIZE);
      const summary: TunerRoundSummary = {
        loveNames: [],
        likeNames: [],
        mutedNames: [],
        neutralNames: [],
      };
      for (const suggestion of recentSlice) {
        const live = resolveLiveArtist(
          snap.artistsById,
          snap.indices.artistIdByNormName,
          suggestion.artist
        );
        if (live.status === 'idol' || live.status === 'love') {
          summary.loveNames.push(live.name);
        } else if (live.status === 'like') summary.likeNames.push(live.name);
        else if (live.status === 'muted') summary.mutedNames.push(live.name);
        else summary.neutralNames.push(live.name);
      }
      lastRoundSummaryByModeRef.current[targetMode] = summary;
    },
    [store]
  );

  // Append next chunk of suggestions for infinite scroll (on-device catalog first, provider fallback)
  const loadMoreForMode = useCallback(
    (targetMode: TunerMode, options?: { isInitial?: boolean }) => {
      if (loadingModeRef.current[targetMode]) return;

      const isInitial = Boolean(options?.isInitial);
      if (!isInitial) {
        const now = Date.now();
        if (now - lastLoadMoreAtRef.current < 250) return;
        lastLoadMoreAtRef.current = now;
      }
      const currentGen = sessionGenerationRef.current;
      const seenInMode = sessionSuggestedNamesByModeRef.current[targetMode];
      const roundIdx = modeRoundCounterRef.current[targetMode];

      if (!isInitial) {
        const currentList = feedsByMode[targetMode].suggestions;
        recordSummaryFromSuggestions(targetMode, currentList);
      }

      const catalogSnap = store.getCatalogSnapshot();
      const userSnap = store.getUserSnapshot();
      const scoringInput = store.getScoringInputSnapshot();
      const scoringCtx = buildScoringContext(scoringInput);

      const excludedNames = new Set<string>();
      for (const name of seenInMode) {
        excludedNames.add(normalizeName(name));
      }

      let catalogCandidates: TunerSuggestion[] = [];
      if (targetMode === 'affinity') {
        catalogCandidates = findLocalAffinityCandidates(scoringCtx, {
          fromDateKey: getTodayDateKey(),
          excludedNames,
          limit: TARGET_BATCH_SIZE,
          weights: scoringInput.scoringWeights,
        });
      } else {
        catalogCandidates = findCalibrationCandidates(scoringCtx, {
          mode: targetMode,
          fromDateKey: getTodayDateKey(),
          excludedNames,
          limit: TARGET_BATCH_SIZE,
          weights: scoringInput.scoringWeights,
        });
      }

      // Fast path: enough on-device catalog candidates to append instantaneously
      if (catalogCandidates.length >= MIN_INSTANT_CATALOG_BATCH) {
        for (const item of catalogCandidates) {
          seenInMode.add(item.artist.name);
        }
        modeRoundCounterRef.current[targetMode] = roundIdx + 1;
        if (targetMode === 'affinity') {
          setTunerRoundIndex(roundIdx + 1);
        }

        setFeedsByMode((prev) => {
          const cur = prev[targetMode];
          const existingNorms = new Set(
            cur.suggestions.map((s) => normalizeName(s.artist.name))
          );
          const fresh = catalogCandidates.filter(
            (s) => !existingNorms.has(normalizeName(s.artist.name))
          );
          return {
            ...prev,
            [targetMode]: {
              ...cur,
              suggestions: [...cur.suggestions, ...fresh],
              hasMore: true,
              loadingInitial: false,
              loadingMore: false,
              errorMessage: null,
              loadedOnce: true,
            },
          };
        });
        return;
      }

      if (
        totalRounds !== null &&
        roundIdx >= totalRounds &&
        catalogCandidates.length === 0
      ) {
        setFeedsByMode((prev) => ({
          ...prev,
          [targetMode]: {
            ...prev[targetMode],
            hasMore: false,
            loadingInitial: false,
            loadingMore: false,
            errorMessage: null,
            loadedOnce: true,
          },
        }));
        return;
      }

      // Async path: query tunerProvider (Gemini / Mock)
      loadingModeRef.current[targetMode] = true;
      setFeedsByMode((prev) => ({
        ...prev,
        [targetMode]: {
          ...prev[targetMode],
          loadingInitial: isInitial && prev[targetMode].suggestions.length === 0,
          loadingMore: !isInitial || prev[targetMode].suggestions.length > 0,
          errorMessage: null,
        },
      }));

      const ratedArtists: Array<{
        artistId: string;
        name: string;
        status: ArtistStatus;
        tags: string[];
      }> = [];
      for (const artistId of catalogSnap.indices.ratedArtistIds) {
        const a = catalogSnap.artistsById[artistId];
        if (!a || a.status === 'neutral') continue;
        ratedArtists.push({
          artistId: a.id,
          name: a.name,
          status: a.status,
          tags: a.tags,
        });
      }

      const liveIntentSignals: TunerLiveIntentSignal[] = [];
      for (const eventId of catalogSnap.indices.interestedEventIds) {
        const event = catalogSnap.eventsById[eventId];
        if (!event || event.intent !== 'interested') continue;
        const venue = catalogSnap.venuesById[event.venueId];
        const distanceKm = venue
          ? haversineDistanceKm(userSnap.homeLocation, venue)
          : undefined;
        for (const entry of event.lineup.slice(0, 3)) {
          const artist = catalogSnap.artistsById[entry.artistId];
          if (!artist || artist.status === 'muted') continue;
          liveIntentSignals.push({
            artistName: artist.name,
            intent: 'interested',
            city: venue?.city,
            venueName: venue?.name,
            distanceKm,
            tags: artist.tags,
          });
        }
      }

      const knownArtistNames = Array.from(
        new Set([
          ...ratedArtists.map((a) => a.name),
          ...seenInMode,
          ...catalogCandidates.map((c) => c.artist.name),
        ])
      );

      adapters.tunerProvider
        .getBatch({
          roundIndex: roundIdx,
          mode: targetMode,
          selectedSeeds: userSnap.selectedSeeds,
          onboardingProfile: userSnap.onboardingProfile,
          ratedArtists,
          excludedArtistIds: catalogCandidates.map((c) => c.artist.id),
          liveIntentSignals,
          knownArtistNames,
          recentRoundSummary: lastRoundSummaryByModeRef.current[targetMode],
        })
        .then((result) => {
          loadingModeRef.current[targetMode] = false;
          if (!mountedRef.current || currentGen !== sessionGenerationRef.current) {
            return;
          }

          const combined: TunerSuggestion[] = [...catalogCandidates];
          const seenMerged = new Set(
            combined.map((item) => normalizeName(item.artist.name))
          );
          for (const item of result.suggestions) {
            const norm = normalizeName(item.artist.name);
            if (!norm || seenMerged.has(norm) || excludedNames.has(norm)) {
              continue;
            }
            seenMerged.add(norm);
            combined.push(item);
            if (combined.length >= TARGET_BATCH_SIZE) break;
          }

          for (const suggestion of combined) {
            seenInMode.add(suggestion.artist.name);
          }

          if (
            targetMode === 'affinity' &&
            result.normalizedSeedArtists &&
            result.normalizedSeedArtists.length > 0
          ) {
            saveNormalizedSeedArtists(result.normalizedSeedArtists);
            setNormalizedToastCount(result.normalizedSeedArtists.length);
          }

          const nextRound = roundIdx + 1;
          modeRoundCounterRef.current[targetMode] = nextRound;
          if (targetMode === 'affinity') {
            setTunerRoundIndex(nextRound);
          }

          const hasMoreAfter =
            combined.length > 0 &&
            (totalRounds === null || nextRound < totalRounds);

          const nextFallbackNotice: TunerFallbackNotice | null =
            result.provider === 'mock'
              ? {
                  kind: 'mock',
                  message:
                    'Catálogo local agotado · mostrando sugerencias demo (sin proxy IA configurado)',
                }
              : null;

          setFeedsByMode((prev) => {
            const cur = prev[targetMode];
            const existingNorms = new Set(
              cur.suggestions.map((s) => normalizeName(s.artist.name))
            );
            const fresh = combined.filter(
              (s) => !existingNorms.has(normalizeName(s.artist.name))
            );
            return {
              ...prev,
              [targetMode]: {
                ...cur,
                suggestions: [...cur.suggestions, ...fresh],
                hasMore: fresh.length > 0 && hasMoreAfter,
                loadingInitial: false,
                loadingMore: false,
                errorMessage: null,
                fallbackNotice:
                  nextFallbackNotice ??
                  (cur.fallbackNotice?.kind === 'mock'
                    ? cur.fallbackNotice
                    : null),
                loadedOnce: true,
              },
            };
          });
        })
        .catch((error: unknown) => {
          loadingModeRef.current[targetMode] = false;
          if (!mountedRef.current || currentGen !== sessionGenerationRef.current) {
            return;
          }

          if (catalogCandidates.length > 0) {
            for (const item of catalogCandidates) {
              seenInMode.add(item.artist.name);
            }
            const errDetail =
              error instanceof Error && error.message
                ? ` (${error.message})`
                : '';
            setFeedsByMode((prev) => {
              const cur = prev[targetMode];
              const existingNorms = new Set(
                cur.suggestions.map((s) => normalizeName(s.artist.name))
              );
              const fresh = catalogCandidates.filter(
                (s) => !existingNorms.has(normalizeName(s.artist.name))
              );
              return {
                ...prev,
                [targetMode]: {
                  ...cur,
                  suggestions: [...cur.suggestions, ...fresh],
                  hasMore: false,
                  loadingInitial: false,
                  loadingMore: false,
                  errorMessage: null,
                  fallbackNotice: {
                    kind: 'local_after_error',
                    message: `Sin conexión con IA · mostrando los últimos del catálogo${errDetail}`,
                  },
                  loadedOnce: true,
                },
              };
            });
            return;
          }

          setFeedsByMode((prev) => ({
            ...prev,
            [targetMode]: {
              ...prev[targetMode],
              loadingInitial: false,
              loadingMore: false,
              errorMessage:
                error instanceof Error && error.message
                  ? error.message
                  : 'No se pudo cargar la tanda de sugerencias.',
              loadedOnce: true,
            },
          }));
        });
    },
    [
      adapters.tunerProvider,
      feedsByMode,
      recordSummaryFromSuggestions,
      saveNormalizedSeedArtists,
      setTunerRoundIndex,
      store,
      totalRounds,
    ]
  );

  // Trigger initial load ONLY once a specific mode (`affinity` | `mixed` | `noise`) is selected
  useEffect(() => {
    if (
      !ui.tunerModalVisible ||
      phase !== 'rounds' ||
      mode === null ||
      mode === 'festivals'
    ) {
      return;
    }
    const feed = feedsByMode[mode];
    if (!feed.loadedOnce && !loadingModeRef.current[mode]) {
      loadMoreForMode(mode, { isInitial: true });
    }
  }, [ui.tunerModalVisible, phase, mode, feedsByMode, loadMoreForMode]);

  const handleSelectMode = useCallback(
    (nextMode: TunerLaunchMode | null) => {
      if (nextMode === mode) return;
      setExpandedContext(null);
      if (mode && mode !== 'festivals') {
        recordSummaryFromSuggestions(mode, feedsByMode[mode].suggestions);
      }
      if (nextMode === 'festivals') {
        setActiveFestivalId(null);
        setActiveFestivalCandidates([]);
        setHasMoreFestivalArtists(true);
        setFestivalQuery('');
      }
      setMode(nextMode);
    },
    [mode, feedsByMode, recordSummaryFromSuggestions]
  );

  const handleLoadMoreActiveMode = useCallback(() => {
    if (!mode || mode === 'festivals') return;
    loadMoreForMode(mode, { isInitial: false });
  }, [mode, loadMoreForMode]);

  const handleRetryActiveMode = useCallback(() => {
    if (!mode || mode === 'festivals') return;
    loadMoreForMode(mode, {
      isInitial: feedsByMode[mode].suggestions.length === 0,
    });
  }, [mode, feedsByMode, loadMoreForMode]);

  const handleReplayTutorial = useCallback(() => {
    stopAudioPreview();
    setExpandedContext(null);
    setOnboardingStage('pick_liked');
    setPhase('onboarding');
  }, [stopAudioPreview]);

  const finishPendingRef = useRef(false);

  // Reset finish lock when reopening, and bump session generation on close to drop stale Gemini responses
  useEffect(() => {
    if (ui.tunerModalVisible) {
      finishPendingRef.current = false;
    } else {
      sessionGenerationRef.current += 1;
    }
  }, [ui.tunerModalVisible]);

  const handleFinish = () => {
    if (finishPendingRef.current) return;
    stopAudioPreview();
    if (exploredLikedFestivalIds.length > 0) {
      const names = exploredLikedFestivalIds
        .map((id) => festivalsById.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      const existing = user.onboardingProfile.favoriteFestivals
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const merged = Array.from(new Set([...existing, ...names])).join(', ');
      if (merged !== user.onboardingProfile.favoriteFestivals) {
        setOnboardingProfile({
          ...user.onboardingProfile,
          favoriteFestivals: merged,
        });
      }
    }
    if (!user.onboardingCompleted) {
      finishPendingRef.current = true;
      const switchedRoute = navigateToRadar();
      if (switchedRoute) {
        if (finishTimerRef.current !== null) {
          clearTimeout(finishTimerRef.current);
        }
        finishTimerRef.current = setTimeout(() => {
          finishTimerRef.current = null;
          finishPendingRef.current = false;
          if (!mountedRef.current) return;
          completeOnboarding();
        }, 160);
      } else {
        finishPendingRef.current = false;
        completeOnboarding();
      }
    } else {
      closeTuner();
    }
  };

  const handleModalRequestClose = () => {
    // During initial onboarding, block exiting via Back button; navigate back a step inside the tutorial instead
    if (phase === 'onboarding' && !user.onboardingCompleted) {
      if (onboardingStage === 'rate_liked') {
        setOnboardingStage('pick_liked');
      } else if (onboardingStage === 'pick_opposite') {
        setOnboardingStage('rate_liked');
      } else if (onboardingStage === 'rate_opposite') {
        setOnboardingStage('pick_opposite');
      } else if (onboardingStage === 'final_affinity') {
        setOnboardingStage('rate_opposite');
      } else if (onboardingStage === 'final_noise') {
        setOnboardingStage('final_affinity');
      }
      return;
    }
    handleFinish();
  };

  requestCloseRef.current = handleModalRequestClose;

  const positiveCount =
    profileCounts.idol + profileCounts.love + profileCounts.like;
  const onboardingProgressStep =
    onboardingStage === 'pick_liked'
      ? 1
      : onboardingStage === 'rate_liked'
      ? 2
      : onboardingStage === 'pick_opposite'
      ? 3
      : onboardingStage === 'rate_opposite'
      ? 4
      : onboardingStage === 'final_affinity'
      ? 5
      : 6;

  const activeFeed =
    mode && mode !== 'festivals' ? feedsByMode[mode] : createInitialModeFeed();

  return (
    <SafeAreaView style={styles.safeArea}>
      <MilestoneToast insideModal />
      <FloatingReactionOverlay insideModal />
      <SignalFaderOverlay insideModal />
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        {/* Cabecera industrial monocroma durante el onboarding de 6 pasos */}
        {phase === 'onboarding' && (
          <View style={styles.onboardingHeader}>
            <View style={styles.onboardingHeaderLeft}>
              <Text style={styles.stepLabel}>
                Paso {onboardingProgressStep}/6
              </Text>
              <Text style={styles.headerSep}>·</Text>
              <Text style={styles.onboardingTitle} numberOfLines={1}>
                CALIBRA TU RADAR
              </Text>
            </View>
            {user.onboardingCompleted && (
              <Pressable
                onPress={handleFinish}
                style={({ pressed }) => [
                  styles.finishHeaderBtn,
                  pressed && { opacity: 0.78 },
                ]}
                accessibilityRole="button"
                accessibilityLabel="Cerrar tutorial"
              >
                <Text style={styles.finishHeaderBtnText}>CERRAR</Text>
              </Pressable>
            )}
          </View>
        )}

        {phase === 'onboarding' ? (
          <FestivalOnboardingFlow
            scrollRef={scrollRef}
            onboardingStage={onboardingStage}
            onboardingProgressStep={onboardingProgressStep}
            festivals={onboardingFestivals}
            selectedLikedFestivalIds={exploredLikedFestivalIds}
            selectedOppositeFestivalIds={exploredOppositeFestivalIds}
            onToggleLikedFestival={handleToggleLikedFestival}
            onToggleOppositeFestival={handleToggleOppositeFestival}
            oppositeSuggestions={oppositeSuggestions}
            activeFestivalCandidates={activeFestivalCandidates}
            hasMoreFestivalArtists={hasMoreFestivalArtists}
            finalAffinityItems={finalAffinityItems}
            hasMoreFinalAffinity={hasMoreFinalAffinity}
            computingFinalAffinity={computingFinalAffinity}
            onLoadMoreFinalAffinity={handleLoadMoreFinalAffinity}
            finalNoiseItems={finalNoiseItems}
            hasMoreFinalNoise={hasMoreFinalNoise}
            computingFinalNoise={computingFinalNoise}
            onLoadMoreFinalNoise={handleLoadMoreFinalNoise}
            positiveCount={positiveCount}
            mutedCount={profileCounts.muted}
            artistsById={catalog.artistsById}
            artistIdByNormName={artistIdByNormName}
            expandedContext={expandedContext}
            onToggleExpandContext={setExpandedContext}
            onToggleArtist={handleToggleQuickArtist}
            onStartRateLikedMix={() =>
              startOnboardingFestivalMix(exploredLikedFestivalIds, 'rate_liked')
            }
            onStartRateOppositeMix={() =>
              startOnboardingFestivalMix(
                exploredOppositeFestivalIds,
                'rate_opposite'
              )
            }
            onLoadMoreFestivalArtists={handleLoadMoreFestivalArtists}
            onSetStage={setOnboardingStage}
            onOpenFinalAffinity={openFinalAffinityStep}
            onOpenFinalNoise={openFinalNoiseStep}
            onFinish={handleFinish}
          />
        ) : (
          <TunerRoundsView
            scrollRef={scrollRef}
            mode={mode}
            onSelectMode={handleSelectMode}
            recommendation={recommendation}
            sessionRatedCount={sessionRatedIds.size}
            canReplayTutorial={user.onboardingCompleted}
            onReplayTutorial={handleReplayTutorial}
            isGeminiProvider={isGeminiProvider}
            loadingInitial={activeFeed.loadingInitial}
            loadingMore={activeFeed.loadingMore}
            hasMoreSuggestions={activeFeed.hasMore}
            errorMessage={activeFeed.errorMessage}
            fallbackNotice={activeFeed.fallbackNotice}
            suggestions={activeFeed.suggestions}
            normalizedToastCount={normalizedToastCount}
            explicitDislikedTagSet={explicitDislikedTagSet}
            festivalQuery={festivalQuery}
            onChangeFestivalQuery={setFestivalQuery}
            allFestivals={allFestivals}
            filteredFestivals={filteredFestivals}
            exploredLikedFestivalIds={exploredLikedFestivalIds}
            activeFestival={activeFestival}
            activeFestivalCandidates={activeFestivalCandidates}
            hasMoreFestivalArtists={hasMoreFestivalArtists}
            hideRatedInFestivalMode={hideRatedInFestivalMode}
            onToggleHideRatedInFestivalMode={() => {
              if (!activeFestival) return;
              const nextHide = !hideRatedInFestivalMode;
              setHideRatedInFestivalMode(nextHide);
              openFestivalLineup(activeFestival.id, undefined, nextHide);
            }}
            onOpenFestivalLineup={(id, hideRated) =>
              openFestivalLineup(id, undefined, hideRated)
            }
            onClearActiveFestival={() => {
              stopAudioPreview();
              setActiveFestivalId(null);
              setActiveFestivalCandidates([]);
              setHasMoreFestivalArtists(true);
            }}
            onLoadMoreFestivalArtists={handleLoadMoreFestivalArtists}
            artistsById={catalog.artistsById}
            artistIdByNormName={artistIdByNormName}
            eventsById={catalog.eventsById}
            venuesById={catalog.venuesById}
            todayKey={todayKey}
            upcomingEventsIndex={upcomingEventsIndex}
            expandedContext={expandedContext}
            onToggleExpandContext={setExpandedContext}
            onToggleQuickArtist={handleToggleQuickArtist}
            onRateArtist={handleRateTunerArtist}
            onToggleDislikedStyleTag={toggleDislikedStyleTag}
            onRetryBatch={handleRetryActiveMode}
            onLoadMoreMode={handleLoadMoreActiveMode}
            onFinish={handleFinish}
          />
        )}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  onboardingHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
    gap: SPACING.sm,
  },
  onboardingHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minWidth: 0,
  },
  stepLabel: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    lineHeight: 16,
    letterSpacing: 0.8,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  headerSep: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    lineHeight: 16,
    color: COLORS.textMuted,
  },
  onboardingTitle: {
    fontFamily: FONT_FAMILIES.displayExtraBold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: 1.0,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  finishHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  finishHeaderBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
  },
});
