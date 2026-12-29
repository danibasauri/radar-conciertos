import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { navigateToRadar } from '../navigation/AppNavigator';
import {
  findCalibrationCandidates,
  haversineDistanceKm,
  normalizeArtistGraphKey,
  normalizeTag,
  parseExplicitDislikedTags,
} from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { useAudioPreviewActions } from '../state/AudioPreviewContext';
import { buildScoringContext } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  ArtistStatus,
  TunerBatch,
  TunerLaunchMode,
  TunerLiveIntentSignal,
  TunerMode,
  TunerRoundSummary,
  TunerSuggestion,
} from '../types';
import { confirmAction } from '../utils/confirm';
import {
  buildFinalVerificationRound,
  buildUpcomingEventsByArtistKey,
  findLocalAffinityCandidates,
  getArtistEventsSummary,
  getAvailableOnboardingFestivals,
  pickRelevantArtistsForFestival,
  suggestOppositeFestivals,
  type FestivalArtistCandidate,
  type FinalVerificationRoundResult,
  type OnboardingFestivalSummary,
} from '../utils/festivalOnboarding';
import { getTodayDateKey } from '../utils/format';
import {
  ArtistPreviewButton,
  ArtistPreviewInlineBar,
} from './ArtistPreviewControls';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from './ArtistQuickActions';
import { ArtistStatusBar } from './ArtistStatusBar';
import { MilestoneToast } from './MilestoneToast';

type TunerPhase = 'onboarding' | 'rounds';
type OnboardingStage =
  | 'pick_liked'
  | 'rate_liked'
  | 'pick_opposite'
  | 'rate_opposite'
  | 'final_check';

interface TunerModeOption {
  id: TunerLaunchMode;
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  softBg: string;
}

const TUNER_MODE_OPTIONS: TunerModeOption[] = [
  {
    id: 'affinity',
    label: 'Afinidad',
    icon: 'sparkles',
    color: COLORS.accent,
    softBg: COLORS.accentSoft,
  },
  {
    id: 'mixed',
    label: 'En duda',
    icon: 'git-compare-outline',
    color: COLORS.wouldGo,
    softBg: COLORS.wouldGoSoft,
  },
  {
    id: 'noise',
    label: 'Limpiar',
    icon: 'ban-outline',
    color: COLORS.muted,
    softBg: COLORS.mutedSoft,
  },
  {
    id: 'festivals',
    label: 'Festis',
    icon: 'musical-notes-outline',
    color: COLORS.going,
    softBg: COLORS.goingSoft,
  },
];

const TARGET_BATCH_SIZE = 6;
const MIN_INSTANT_CATALOG_BATCH = 3;
const FESTIVAL_INITIAL_ARTISTS = 16;
const FESTIVAL_MORE_STEP = 12;

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function resolveLiveArtist(
  artistsById: Record<string, Artist>,
  artistIdByNormName: Map<string, string>,
  fallback: Artist
): Artist {
  if (artistsById[fallback.id]) {
    return artistsById[fallback.id];
  }
  const target = normalizeName(fallback.name);
  const mappedId = target ? artistIdByNormName.get(target) : undefined;
  return (mappedId ? artistsById[mappedId] : undefined) ?? fallback;
}

/**
 * Lightweight visibility gate so TunerModal mounts ZERO hooks, subscriptions,
 * or Modal trees while closed.
 */
export const TunerModal: React.FC = () => {
  const { state } = useAppState();
  if (!state.tunerModalVisible) return null;
  return <TunerModalContent />;
};

const TunerModalContent: React.FC = () => {
  const {
    state,
    adapters,
    rateTunerArtist,
    saveNormalizedSeedArtists,
    setOnboardingProfile,
    toggleDislikedStyleTag,
    setTunerRoundIndex,
    closeTuner,
    completeOnboarding,
    resetUserOverrides,
  } = useAppState();
  const { stop: stopAudioPreview } = useAudioPreviewActions();

  const [phase, setPhase] = useState<TunerPhase>(() =>
    state.onboardingCompleted ? 'rounds' : 'onboarding'
  );
  const [onboardingStage, setOnboardingStage] =
    useState<OnboardingStage>('pick_liked');

  // Shared festival explorer state (used both in onboarding & in `rounds` -> `festivals` tab)
  const [festivalQuery, setFestivalQuery] = useState('');
  const [activeFestivalId, setActiveFestivalId] = useState<string | null>(null);
  const [activeFestivalCandidates, setActiveFestivalCandidates] = useState<
    FestivalArtistCandidate[]
  >([]);
  const [exploredLikedFestivalIds, setExploredLikedFestivalIds] = useState<
    string[]
  >([]);
  const [exploredOppositeFestivalIds, setExploredOppositeFestivalIds] =
    useState<string[]>([]);
  const [finalCheckData, setFinalCheckData] =
    useState<FinalVerificationRoundResult | null>(null);
  const [computingFinalCheck, setComputingFinalCheck] = useState(false);
  const [expandedEventsArtistId, setExpandedEventsArtistId] = useState<
    string | null
  >(null);
  const [hideRatedInFestivalMode, setHideRatedInFestivalMode] = useState(false);

  // Rounds calibration state
  const [mode, setMode] = useState<TunerLaunchMode>(
    () => state.tunerInitialMode ?? 'affinity'
  );
  const [modeRoundIndex, setModeRoundIndex] = useState<
    Record<'mixed' | 'noise', number>
  >({
    mixed: 0,
    noise: 0,
  });
  const [batch, setBatch] = useState<TunerBatch | null>(null);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [normalizedToastCount, setNormalizedToastCount] = useState(0);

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
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const totalRounds = adapters.tunerProvider.getTotalRounds();
  const isUnlimited = totalRounds === null;
  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';
  const activeRoundIndex =
    mode === 'affinity'
      ? state.tunerRoundIndex
      : mode === 'mixed' || mode === 'noise'
      ? modeRoundIndex[mode]
      : 0;

  const explicitDislikedTagSet = useMemo(
    () => parseExplicitDislikedTags(state.onboardingProfile.dislikedStyles),
    [state.onboardingProfile.dislikedStyles]
  );

  const todayKey = useMemo(() => getTodayDateKey(), []);
  const catalogArtistCount = Object.keys(state.artistsById).length;

  // Build normalized-name -> id lookup ONLY when catalog size changes (never on every like/dislike tap)
  const artistIdByNormName = useMemo(() => {
    const byNorm = new Map<string, string>();
    for (const artist of Object.values(latestStateRef.current.artistsById)) {
      const norm = normalizeName(artist.name);
      if (norm && !byNorm.has(norm)) {
        byNorm.set(norm, artist.id);
      }
    }
    return byNorm;
  }, [catalogArtistCount, state.feedGeneratedAt]);

  // O(rated) counts from overrides instead of scanning all ~8,000 artists on every tap
  const profileCounts = useMemo(() => {
    let love = 0;
    let like = 0;
    let muted = 0;
    for (const status of Object.values(state.overrides.artistStatuses)) {
      if (status === 'love') love += 1;
      else if (status === 'like') like += 1;
      else if (status === 'muted') muted += 1;
    }
    return { love, like, muted };
  }, [state.overrides.artistStatuses]);

  const allFestivals = useMemo(
    () => getAvailableOnboardingFestivals(state.eventsById),
    [state.eventsById]
  );

  const upcomingEventsIndex = useMemo(
    () =>
      buildUpcomingEventsByArtistKey(
        state.eventsById,
        state.venuesById,
        todayKey
      ),
    [state.eventsById, state.venuesById, todayKey]
  );

  const festivalsById = useMemo(() => {
    const map = new Map<string, OnboardingFestivalSummary>();
    for (const f of allFestivals) map.set(f.id, f);
    return map;
  }, [allFestivals]);

  const activeFestival = activeFestivalId
    ? festivalsById.get(activeFestivalId) ?? null
    : null;

  // Only compute opposite festival contrasts when the opposite picker screen is actually shown
  const oppositeSuggestions = useMemo(() => {
    if (phase !== 'onboarding' || onboardingStage !== 'pick_opposite') {
      return [];
    }
    return suggestOppositeFestivals({
      likedFestivalIds: exploredLikedFestivalIds,
      artistsById: latestStateRef.current.artistsById,
      allFestivals,
      limit: 4,
    });
  }, [phase, onboardingStage, exploredLikedFestivalIds, allFestivals]);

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

  // Stop audio preview if modal unmounts
  useEffect(() => {
    return () => {
      stopAudioPreview();
    };
  }, [stopAudioPreview]);

  const handleToggleQuickArtist = useCallback(
    (fallbackArtist: Artist, target: ToggleableArtistStatus) => {
      const live = resolveLiveArtist(
        latestStateRef.current.artistsById,
        artistIdByNormName,
        fallbackArtist
      );
      const nextStatus: ArtistStatus =
        live.status === target ? 'neutral' : target;
      rateTunerArtist(live, nextStatus);
    },
    [artistIdByNormName, rateTunerArtist]
  );

  const openFestivalLineup = useCallback(
    (
      festivalId: string,
      targetStage?: 'rate_liked' | 'rate_opposite',
      hideRated = false
    ) => {
      stopAudioPreview();
      const snapshot = latestStateRef.current;
      const picked = pickRelevantArtistsForFestival(festivalId, {
        artistsById: snapshot.artistsById,
        eventsById: snapshot.eventsById,
        hideAlreadyRated: hideRated,
        limit: FESTIVAL_INITIAL_ARTISTS,
      });
      setActiveFestivalId(festivalId);
      setActiveFestivalCandidates(picked);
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
      }
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    },
    [stopAudioPreview]
  );

  const handleLoadMoreFestivalArtists = useCallback(() => {
    if (!activeFestivalId) return;
    const snapshot = latestStateRef.current;
    const alreadyShownKeys = new Set<string>(
      activeFestivalCandidates
        .map((c) => normalizeArtistGraphKey(c.artist.name))
        .filter(Boolean)
    );
    const more = pickRelevantArtistsForFestival(activeFestivalId, {
      artistsById: snapshot.artistsById,
      eventsById: snapshot.eventsById,
      excludeArtistKeys: alreadyShownKeys,
      hideAlreadyRated: phase === 'rounds' ? hideRatedInFestivalMode : false,
      limit: FESTIVAL_MORE_STEP,
    });
    if (more.length > 0) {
      setActiveFestivalCandidates((prev) => [...prev, ...more]);
    }
  }, [
    activeFestivalId,
    activeFestivalCandidates,
    phase,
    hideRatedInFestivalMode,
  ]);

  const computeAndOpenFinalCheck = useCallback(() => {
    stopAudioPreview();
    setExpandedEventsArtistId(null);
    setOnboardingStage('final_check');
    setComputingFinalCheck(true);
    scrollRef.current?.scrollTo({ y: 0, animated: false });

    // Yield one frame so the loading state renders immediately before running the graph calculation
    setTimeout(() => {
      const snapshot = latestStateRef.current;
      const scoringCtx = buildScoringContext({
        artistsById: snapshot.artistsById,
        venuesById: snapshot.venuesById,
        eventsById: snapshot.eventsById,
        homeLocation: snapshot.homeLocation,
        scoringWeights: snapshot.scoringWeights,
        dislikedStyles: snapshot.onboardingProfile.dislikedStyles,
      });
      const result = buildFinalVerificationRound(scoringCtx, {
        fromDateKey: getTodayDateKey(),
        oppositeFestivalIds: exploredOppositeFestivalIds,
        affinityLimit: 6,
        antiAffinityLimit: 5,
        weights: snapshot.scoringWeights,
      });
      setFinalCheckData(result);
      setComputingFinalCheck(false);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }, 30);
  }, [exploredOppositeFestivalIds, stopAudioPreview]);

  // Load current round batch (local similarArtists graph FIRST for `affinity`, real catalog first for `mixed`/`noise`)
  useEffect(() => {
    if (!state.tunerModalVisible || phase !== 'rounds' || mode === 'festivals') {
      return;
    }
    let active = true;
    const snapshot = latestStateRef.current;
    const activeTunerMode: TunerMode = mode;
    const seenInMode = sessionSuggestedNamesByModeRef.current[activeTunerMode];

    setErrorMessage(null);
    setNormalizedToastCount(0);

    const excludedNames = new Set<string>();
    for (const name of seenInMode) {
      excludedNames.add(normalizeName(name));
    }

    const scoringCtx = buildScoringContext({
      artistsById: snapshot.artistsById,
      venuesById: snapshot.venuesById,
      eventsById: snapshot.eventsById,
      homeLocation: snapshot.homeLocation,
      scoringWeights: snapshot.scoringWeights,
      dislikedStyles: snapshot.onboardingProfile.dislikedStyles,
    });

    // 1. Mine instant on-device catalog candidates first for ALL 3 calibration modes
    let catalogCandidates: TunerSuggestion[] = [];
    if (activeTunerMode === 'affinity') {
      catalogCandidates = findLocalAffinityCandidates(scoringCtx, {
        fromDateKey: getTodayDateKey(),
        excludedNames,
        limit: TARGET_BATCH_SIZE,
        weights: snapshot.scoringWeights,
      });
    } else {
      catalogCandidates = findCalibrationCandidates(scoringCtx, {
        mode: activeTunerMode,
        fromDateKey: getTodayDateKey(),
        excludedNames,
        limit: TARGET_BATCH_SIZE,
        weights: snapshot.scoringWeights,
      });
    }

    if (catalogCandidates.length >= MIN_INSTANT_CATALOG_BATCH) {
      for (const item of catalogCandidates) {
        seenInMode.add(item.artist.name);
      }
      setBatch({
        roundIndex: activeRoundIndex,
        mode: activeTunerMode,
        totalRounds: null,
        title:
          activeTunerMode === 'affinity'
            ? `Afinidad · ${catalogCandidates.length} cercanos a tu grafo`
            : activeTunerMode === 'mixed'
            ? `En duda · ${catalogCandidates.length} casos en tu agenda`
            : `Limpiar ruido · ${catalogCandidates.length} detectados en tu agenda`,
        subtitle:
          activeTunerMode === 'affinity'
            ? 'Artistas muy cercanos a tus favoritos por artistas similares y carteles compartidos.'
            : activeTunerMode === 'mixed'
            ? 'Artistas reales con conciertos próximos que mezclan señales a favor y en contra. Un voto aquí calibra el radar al instante.'
            : 'Artistas reales que salen cerca pero parecen ruido para tu perfil. Siléncialos o bloquea su subgénero (o rescata si alguno te encaja).',
        suggestions: catalogCandidates,
        hasMore: true,
        provider: adapters.tunerProvider.providerId,
      });
      setLoadingBatch(false);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
      return;
    }

    setLoadingBatch(true);

    const allArtists = Object.values(snapshot.artistsById);
    const ratedArtists = allArtists
      .filter((a) => a.status !== 'neutral')
      .map((a) => ({
        artistId: a.id,
        name: a.name,
        status: a.status,
        tags: a.tags,
      }));

    const liveIntentSignals: TunerLiveIntentSignal[] = [];
    for (const event of Object.values(snapshot.eventsById)) {
      if (event.intent !== 'interested') continue;
      const venue = snapshot.venuesById[event.venueId];
      const distanceKm = venue
        ? haversineDistanceKm(snapshot.homeLocation, venue)
        : undefined;
      for (const entry of event.lineup.slice(0, 3)) {
        const artist = snapshot.artistsById[entry.artistId];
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
        roundIndex: activeRoundIndex,
        mode: activeTunerMode,
        selectedSeeds: snapshot.selectedSeeds,
        onboardingProfile: snapshot.onboardingProfile,
        ratedArtists,
        excludedArtistIds: catalogCandidates.map((c) => c.artist.id),
        liveIntentSignals,
        knownArtistNames,
        recentRoundSummary: lastRoundSummaryByModeRef.current[activeTunerMode],
      })
      .then((result) => {
        if (!active) return;

        const combinedSuggestions: TunerSuggestion[] = [...catalogCandidates];
        const seenMerged = new Set(
          combinedSuggestions.map((item) => normalizeName(item.artist.name))
        );
        for (const item of result.suggestions) {
          const norm = normalizeName(item.artist.name);
          if (seenMerged.has(norm)) continue;
          seenMerged.add(norm);
          combinedSuggestions.push(item);
          if (combinedSuggestions.length >= TARGET_BATCH_SIZE) break;
        }

        for (const suggestion of combinedSuggestions) {
          seenInMode.add(suggestion.artist.name);
        }
        if (
          activeTunerMode === 'affinity' &&
          result.normalizedSeedArtists &&
          result.normalizedSeedArtists.length > 0
        ) {
          saveNormalizedSeedArtists(result.normalizedSeedArtists);
          setNormalizedToastCount(result.normalizedSeedArtists.length);
        }

        setBatch({
          ...result,
          mode: activeTunerMode,
          suggestions: combinedSuggestions,
        });
        setLoadingBatch(false);
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      })
      .catch((error: unknown) => {
        if (!active) return;
        if (catalogCandidates.length > 0) {
          for (const item of catalogCandidates) {
            seenInMode.add(item.artist.name);
          }
          setBatch({
            roundIndex: activeRoundIndex,
            mode: activeTunerMode,
            totalRounds: null,
            title:
              activeTunerMode === 'affinity'
                ? `Afinidad · ${catalogCandidates.length} en tu grafo`
                : activeTunerMode === 'mixed'
                ? `En duda · ${catalogCandidates.length} en tu agenda`
                : `Limpiar ruido · ${catalogCandidates.length} en tu agenda`,
            subtitle:
              activeTunerMode === 'affinity'
                ? 'Sugerencias directas desde tu grafo local de artistas similares.'
                : activeTunerMode === 'mixed'
                ? 'Casos con señales mixtas detectados directamente en tu catálogo local.'
                : 'Posibles descartes detectados directamente en tu catálogo local.',
            suggestions: catalogCandidates,
            hasMore: true,
            provider: adapters.tunerProvider.providerId,
          });
          setLoadingBatch(false);
          return;
        }
        setBatch(null);
        setErrorMessage(
          error instanceof Error && error.message
            ? error.message
            : 'No se pudo cargar la tanda de sugerencias.'
        );
        setLoadingBatch(false);
      });

    return () => {
      active = false;
    };
  }, [
    state.tunerModalVisible,
    phase,
    mode,
    activeRoundIndex,
    adapters.tunerProvider,
    retryNonce,
    saveNormalizedSeedArtists,
  ]);

  const recordBatchSummaryForMode = (targetMode: TunerMode) => {
    if (!batch || (batch.mode && batch.mode !== targetMode)) return;
    const summary: TunerRoundSummary = {
      loveNames: [],
      likeNames: [],
      mutedNames: [],
      neutralNames: [],
    };
    for (const suggestion of batch.suggestions) {
      const live = resolveLiveArtist(
        state.artistsById,
        artistIdByNormName,
        suggestion.artist
      );
      if (live.status === 'love') summary.loveNames.push(live.name);
      else if (live.status === 'like') summary.likeNames.push(live.name);
      else if (live.status === 'muted') summary.mutedNames.push(live.name);
      else summary.neutralNames.push(live.name);
    }
    lastRoundSummaryByModeRef.current[targetMode] = summary;
  };

  const handleSelectMode = (nextMode: TunerLaunchMode) => {
    if (nextMode === mode) return;
    stopAudioPreview();
    if (mode !== 'festivals') {
      recordBatchSummaryForMode(mode);
    }
    if (nextMode === 'festivals') {
      setActiveFestivalId(null);
      setActiveFestivalCandidates([]);
      setFestivalQuery('');
    }
    setMode(nextMode);
  };

  const handleAnotherRound = () => {
    stopAudioPreview();
    if (mode === 'festivals') return;
    recordBatchSummaryForMode(mode);

    if (mode === 'affinity') {
      if (totalRounds !== null && state.tunerRoundIndex + 1 >= totalRounds) {
        setTunerRoundIndex(0);
        completeOnboarding();
        return;
      }
      setTunerRoundIndex(state.tunerRoundIndex + 1);
      return;
    }

    setModeRoundIndex((prev) => ({
      ...prev,
      [mode]: prev[mode] + 1,
    }));
  };

  const handleFinish = () => {
    stopAudioPreview();
    if (exploredLikedFestivalIds.length > 0) {
      const names = exploredLikedFestivalIds
        .map((id) => festivalsById.get(id)?.name)
        .filter((n): n is string => Boolean(n));
      const existing = state.onboardingProfile.favoriteFestivals
        .split(/[,;\n]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const merged = Array.from(new Set([...existing, ...names])).join(', ');
      if (merged !== state.onboardingProfile.favoriteFestivals) {
        setOnboardingProfile({
          ...state.onboardingProfile,
          favoriteFestivals: merged,
        });
      }
    }
    if (!state.onboardingCompleted) {
      completeOnboarding();
      navigateToRadar();
    } else {
      closeTuner();
    }
  };

  const handleConfirmReset = () => {
    confirmAction(
      'Reiniciar perfil de gustos',
      'Se borrarán todos tus artistas guardados (love, like, muted), semillas e intenciones de conciertos para empezar desde cero.',
      'Reiniciar todo',
      () => {
        sessionSuggestedNamesByModeRef.current = {
          affinity: new Set(),
          mixed: new Set(),
          noise: new Set(),
        };
        lastRoundSummaryByModeRef.current = {};
        setMode('affinity');
        setModeRoundIndex({ mixed: 0, noise: 0 });
        setBatch(null);
        setErrorMessage(null);
        setNormalizedToastCount(0);
        setFestivalQuery('');
        setActiveFestivalId(null);
        setActiveFestivalCandidates([]);
        setExploredLikedFestivalIds([]);
        setExploredOppositeFestivalIds([]);
        setFinalCheckData(null);
        setOnboardingStage('pick_liked');
        setPhase('onboarding');
        void resetUserOverrides({ reopenOnboarding: true });
      }
    );
  };

  const totalRated =
    profileCounts.love + profileCounts.like + profileCounts.muted;
  const onboardingProgressStep =
    onboardingStage === 'pick_liked'
      ? 1
      : onboardingStage === 'rate_liked'
      ? 2
      : onboardingStage === 'pick_opposite' || onboardingStage === 'rate_opposite'
      ? 3
      : 4;

  const isLastMockRound =
    mode === 'affinity' &&
    totalRounds !== null &&
    state.tunerRoundIndex + 1 >= totalRounds;

  const renderCompactArtistRow = (
    artist: Artist,
    metaLine: string,
    opts?: { badgeText?: string; badgeTone?: 'positive' | 'negative' | 'neutral' }
  ) => {
    const live = resolveLiveArtist(
      state.artistsById,
      artistIdByNormName,
      artist
    );
    const isMuted = live.status === 'muted';
    const isLove = live.status === 'love';
    const isLike = live.status === 'like';
    const isExpanded = expandedEventsArtistId === live.id;
    const eventsSummary = getArtistEventsSummary(
      live,
      state.eventsById,
      state.venuesById,
      todayKey,
      upcomingEventsIndex
    );
    const pillText = eventsSummary.pillLabel ?? opts?.badgeText ?? null;
    const pillIsClickable =
      eventsSummary.upcoming.length > 0 ||
      eventsSummary.pastFestivals.length > 0;
    const pillPositive =
      eventsSummary.hasUpcoming || opts?.badgeTone === 'positive';
    const pillNegative =
      !eventsSummary.hasUpcoming && opts?.badgeTone === 'negative';

    return (
      <View
        key={artist.id}
        style={[
          styles.compactArtistCard,
          isLove && styles.compactArtistCardLove,
          isLike && styles.compactArtistCardLike,
          isMuted && styles.compactArtistCardMuted,
        ]}
      >
        <View style={styles.compactArtistTop}>
          <ArtistPreviewButton artistName={live.name} size="sm" />
          <View style={styles.compactArtistInfo}>
            <View style={styles.compactArtistNameRow}>
              <Text style={styles.compactArtistName} numberOfLines={1}>
                {live.name}
              </Text>
              {pillText && (
                <Pressable
                  disabled={!pillIsClickable}
                  onPress={() =>
                    setExpandedEventsArtistId(isExpanded ? null : live.id)
                  }
                  hitSlop={4}
                  style={({ pressed }) => [
                    styles.miniBadge,
                    pillPositive && styles.miniBadgePositive,
                    pillNegative && styles.miniBadgeNegative,
                    isExpanded && styles.miniBadgeExpanded,
                    pressed && pillIsClickable && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name={
                      eventsSummary.hasUpcoming
                        ? 'calendar-outline'
                        : 'albums-outline'
                    }
                    size={10}
                    color={
                      pillPositive
                        ? COLORS.going
                        : pillNegative
                        ? COLORS.muted
                        : COLORS.textMuted
                    }
                  />
                  <Text
                    style={[
                      styles.miniBadgeText,
                      pillPositive && styles.miniBadgeTextPositive,
                      pillNegative && styles.miniBadgeTextNegative,
                    ]}
                    numberOfLines={1}
                  >
                    {pillText}
                  </Text>
                </Pressable>
              )}
            </View>
            {metaLine.length > 0 && (
              <Text style={styles.compactArtistMeta} numberOfLines={1}>
                {metaLine}
              </Text>
            )}
          </View>
          <ArtistQuickActions
            status={live.status}
            onToggle={(target) => handleToggleQuickArtist(live, target)}
            variant="icons"
          />
        </View>

        {isExpanded && pillIsClickable && (
          <View style={styles.artistEventsDrawer}>
            {eventsSummary.upcoming.length > 0 && (
              <View style={styles.artistEventsGroup}>
                <Text style={styles.artistEventsGroupTitle}>
                  Próximas fechas
                </Text>
                {eventsSummary.upcoming.map((u) => (
                  <Text
                    key={u.eventId}
                    style={styles.artistEventsLine}
                    numberOfLines={1}
                  >
                    • {u.dateLabel} · {u.venueLabel || u.title}
                  </Text>
                ))}
              </View>
            )}
            {eventsSummary.pastFestivals.length > 0 && (
              <View style={styles.artistEventsGroup}>
                <Text style={styles.artistEventsGroupTitle}>
                  Festivales en archivo
                </Text>
                {eventsSummary.pastFestivals.map((pf) => (
                  <Text
                    key={pf.festivalName}
                    style={styles.artistEventsLine}
                    numberOfLines={1}
                  >
                    • {pf.festivalName} ({pf.years.slice(0, 4).join(', ')})
                  </Text>
                ))}
              </View>
            )}
          </View>
        )}

        <ArtistPreviewInlineBar artistNames={live.name} />
      </View>
    );
  };

  const renderFestivalGrid = (
    festivals: OnboardingFestivalSummary[],
    exploredIds: string[],
    onSelectFestival: (id: string) => void,
    tone: 'positive' | 'opposite'
  ) => {
    const exploredSet = new Set(exploredIds);
    return (
      <View style={styles.festivalGrid}>
        {festivals.map((fest) => {
          const explored = exploredSet.has(fest.id);
          return (
            <Pressable
              key={fest.id}
              onPress={() => onSelectFestival(fest.id)}
              style={({ pressed }) => [
                styles.festivalCard,
                explored &&
                  (tone === 'opposite'
                    ? styles.festivalCardExploredOpposite
                    : styles.festivalCardExplored),
                pressed && styles.pressed,
              ]}
            >
              <View style={styles.festivalCardHeader}>
                <Text style={styles.festivalCardName} numberOfLines={1}>
                  {fest.name}
                </Text>
                {explored && (
                  <Ionicons
                    name="checkmark-circle"
                    size={15}
                    color={tone === 'opposite' ? COLORS.muted : COLORS.going}
                  />
                )}
              </View>
              <Text style={styles.festivalCardCity} numberOfLines={1}>
                {fest.city} · {fest.editionsCount} eds
              </Text>
              <Text style={styles.festivalCardScene} numberOfLines={1}>
                {fest.sceneLabel}
              </Text>
            </Pressable>
          );
        })}
      </View>
    );
  };

  return (
    <Modal
      visible={state.tunerModalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleFinish}
    >
      <SafeAreaView style={styles.safeArea}>
        <MilestoneToast insideModal />
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          {/* Header compacto */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.providerPill}>
                <Ionicons
                  name={phase === 'onboarding' ? 'musical-notes' : 'sparkles'}
                  size={11}
                  color="#D8CEFF"
                />
                <Text style={styles.providerText}>
                  {phase === 'onboarding'
                    ? `Paso ${onboardingProgressStep}/4`
                    : isGeminiProvider
                    ? 'Afinador + Grafo'
                    : 'Afinador'}
                </Text>
              </View>
              <Text style={styles.headerTitle} numberOfLines={1}>
                {phase === 'onboarding'
                  ? 'Calibra tu Radar'
                  : 'Afinar perfil'}
              </Text>
            </View>

            <View style={styles.headerRight}>
              {state.onboardingCompleted && phase === 'rounds' && (
                <Pressable
                  onPress={() => {
                    stopAudioPreview();
                    setOnboardingStage('pick_liked');
                    setPhase('onboarding');
                  }}
                  style={styles.textHeaderBtn}
                >
                  <Text style={styles.textHeaderBtnLabel}>Tutorial</Text>
                </Pressable>
              )}
              <Pressable
                onPress={handleConfirmReset}
                style={styles.iconBtn}
                accessibilityLabel="Reiniciar perfil de gustos"
              >
                <Ionicons
                  name="refresh-outline"
                  size={18}
                  color={COLORS.textMuted}
                />
              </Pressable>
              <Pressable
                onPress={handleFinish}
                style={styles.iconBtn}
                accessibilityLabel="Cerrar afinador"
              >
                <Ionicons name="close" size={21} color={COLORS.textMuted} />
              </Pressable>
            </View>
          </View>

          {/* Barra de votos acumulados siempre visible */}
          <View style={styles.statsStrip}>
            <View
              style={[styles.statPill, { backgroundColor: COLORS.loveSoft }]}
            >
              <Text style={[styles.statText, { color: COLORS.love }]}>
                ❤️ {profileCounts.love}
              </Text>
            </View>
            <View
              style={[styles.statPill, { backgroundColor: COLORS.likeSoft }]}
            >
              <Text style={[styles.statText, { color: COLORS.like }]}>
                👍 {profileCounts.like}
              </Text>
            </View>
            <View
              style={[styles.statPill, { backgroundColor: COLORS.mutedSoft }]}
            >
              <Text style={[styles.statText, { color: COLORS.muted }]}>
                👎 {profileCounts.muted}
              </Text>
            </View>
            {phase === 'onboarding' && exploredLikedFestivalIds.length > 0 && (
              <View
                style={[styles.statPill, { backgroundColor: COLORS.goingSoft }]}
              >
                <Text style={[styles.statText, { color: COLORS.going }]}>
                  {exploredLikedFestivalIds.length}{' '}
                  {exploredLikedFestivalIds.length === 1 ? 'festi' : 'festis'}
                </Text>
              </View>
            )}
          </View>

          {phase === 'onboarding' ? (
            <>
              {/* Barra de progreso de 4 fases */}
              <View style={styles.progressRow}>
                {[1, 2, 3, 4].map((stepNum) => (
                  <View
                    key={stepNum}
                    style={[
                      styles.progressSegment,
                      stepNum <= onboardingProgressStep &&
                        styles.progressSegmentActive,
                    ]}
                  />
                ))}
              </View>

              <ScrollView
                ref={scrollRef}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
              >
                {onboardingStage === 'pick_liked' && (
                  <>
                    <Text style={styles.questionTitle}>
                      ¿A qué festivales has ido o te encajan sus carteles?
                    </Text>
                    <Text style={styles.sectionDesc}>
                      Elige uno para ver sus artistas clave y marcar rápido con
                      👍/❤️ (o 👎 si alguno no te va). Luego puedes repetir con
                      2 o 3 festivales.
                    </Text>

                    <View style={styles.searchBar}>
                      <Ionicons
                        name="search"
                        size={16}
                        color={COLORS.textSubtle}
                      />
                      <TextInput
                        value={festivalQuery}
                        onChangeText={setFestivalQuery}
                        placeholder="Buscar festival, ciudad o estilo..."
                        placeholderTextColor={COLORS.textSubtle}
                        style={styles.searchInput}
                        autoCorrect={false}
                      />
                      {festivalQuery.length > 0 && (
                        <Pressable
                          onPress={() => setFestivalQuery('')}
                          hitSlop={6}
                        >
                          <Ionicons
                            name="close-circle"
                            size={16}
                            color={COLORS.textSubtle}
                          />
                        </Pressable>
                      )}
                    </View>

                    {renderFestivalGrid(
                      filteredFestivals,
                      exploredLikedFestivalIds,
                      (id) => openFestivalLineup(id, 'rate_liked'),
                      'positive'
                    )}
                  </>
                )}

                {(onboardingStage === 'rate_liked' ||
                  onboardingStage === 'rate_opposite') &&
                  activeFestival && (
                    <>
                      <View
                        style={[
                          styles.festivalActiveBanner,
                          onboardingStage === 'rate_opposite' &&
                            styles.festivalActiveBannerOpposite,
                        ]}
                      >
                        <View style={styles.festivalActiveTop}>
                          <Text style={styles.festivalActiveTitle}>
                            {activeFestival.name}
                          </Text>
                          <Text style={styles.festivalActiveMeta}>
                            {activeFestival.city} · {activeFestival.minYear}–
                            {activeFestival.maxYear}
                          </Text>
                        </View>
                        <Text style={styles.festivalActiveHint}>
                          {onboardingStage === 'rate_opposite'
                            ? 'Marca 👎 en los que NO quieres que salgan en tu Radar (y 👍/❤️ si alguno sí te gusta).'
                            : '1 toque en 👍 = Me gusta · 2 toques = ❤️ Me flipa · 👎 si no te encaja.'}
                        </Text>
                      </View>

                      <View style={styles.compactList}>
                        {activeFestivalCandidates.map((cand) => {
                          const tagsText = cand.artist.tags
                            .slice(0, 3)
                            .join(' · ');
                          return renderCompactArtistRow(cand.artist, tagsText);
                        })}
                      </View>

                      <Pressable
                        onPress={handleLoadMoreFestivalArtists}
                        style={({ pressed }) => [
                          styles.loadMoreBtn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Ionicons
                          name="add-circle-outline"
                          size={16}
                          color="#D8CEFF"
                        />
                        <Text style={styles.loadMoreBtnText}>
                          Ver {FESTIVAL_MORE_STEP} artistas más de{' '}
                          {activeFestival.name}
                        </Text>
                      </Pressable>
                    </>
                  )}

                {onboardingStage === 'pick_opposite' && (
                  <>
                    <Text style={styles.questionTitle}>
                      Ahora lo contrario: ¿qué festivales NO son para ti?
                    </Text>
                    <Text style={styles.sectionDesc}>
                      Elige alguno que choque con tu rollo para marcar rápido lo
                      que quieres fuera del Radar (y rescatar con 👍 si alguno
                      se salva).
                    </Text>

                    {oppositeSuggestions.length > 0 && (
                      <View style={styles.oppositeSection}>
                        <Text style={styles.subSectionLabel}>
                          Sugeridos por contraste con tu perfil
                        </Text>
                        {oppositeSuggestions.map((item) => {
                          const explored = exploredOppositeFestivalIds.includes(
                            item.festival.id
                          );
                          return (
                            <Pressable
                              key={item.festival.id}
                              onPress={() =>
                                openFestivalLineup(
                                  item.festival.id,
                                  'rate_opposite'
                                )
                              }
                              style={({ pressed }) => [
                                styles.oppositeCard,
                                explored && styles.oppositeCardExplored,
                                pressed && styles.pressed,
                              ]}
                            >
                              <View style={styles.oppositeCardInfo}>
                                <View style={styles.festivalCardHeader}>
                                  <Text style={styles.oppositeCardTitle}>
                                    {item.festival.name}
                                  </Text>
                                  {explored && (
                                    <Ionicons
                                      name="checkmark-circle"
                                      size={15}
                                      color={COLORS.muted}
                                    />
                                  )}
                                </View>
                                <Text style={styles.oppositeCardReason}>
                                  {item.contrastReason}
                                </Text>
                              </View>
                              <Ionicons
                                name="chevron-forward"
                                size={18}
                                color={COLORS.textMuted}
                              />
                            </Pressable>
                          );
                        })}
                      </View>
                    )}

                    <Text style={styles.subSectionLabel}>
                      O elige cualquier otro festival
                    </Text>
                    {renderFestivalGrid(
                      allFestivals.filter(
                        (f) => !exploredLikedFestivalIds.includes(f.id)
                      ),
                      exploredOppositeFestivalIds,
                      (id) => openFestivalLineup(id, 'rate_opposite'),
                      'opposite'
                    )}
                  </>
                )}

                {onboardingStage === 'final_check' && computingFinalCheck && (
                  <View style={styles.loadingBox}>
                    <ActivityIndicator color={COLORS.accent} size="large" />
                    <Text style={styles.loadingText}>
                      Analizando tu grafo y preparando tu prueba de Radar...
                    </Text>
                    <Text style={styles.loadingSubtext}>
                      Cruzando artistas similares, carteles y tu agenda local
                    </Text>
                  </View>
                )}

                {onboardingStage === 'final_check' &&
                  !computingFinalCheck &&
                  finalCheckData && (
                  <>
                    <Text style={styles.questionTitle}>
                      Tu primera prueba de Radar
                    </Text>
                    <Text style={styles.sectionDesc}>
                      Con lo que acabas de marcar ya hemos conectado tu grafo.
                      Confirma o corrige estos últimos casos y cerramos el
                      entrenamiento.
                    </Text>

                    <View style={styles.finalBlock}>
                      <View style={styles.finalBlockHeader}>
                        <Ionicons
                          name="sparkles"
                          size={15}
                          color={COLORS.going}
                        />
                        <Text style={styles.finalBlockTitlePositive}>
                          Creemos que te encajarán
                        </Text>
                      </View>
                      {finalCheckData.affinities.length === 0 ? (
                        <Text style={styles.emptySmallText}>
                          Marca algún 👍 o ❤️ más para sacar afines claros del
                          grafo.
                        </Text>
                      ) : (
                        <View style={styles.compactList}>
                          {finalCheckData.affinities.map((item) =>
                            renderCompactArtistRow(item.artist, item.reason, {
                              badgeText: item.contextBadge,
                              badgeTone: 'positive',
                            })
                          )}
                        </View>
                      )}
                    </View>

                    <View style={styles.finalBlock}>
                      <View style={styles.finalBlockHeader}>
                        <Ionicons
                          name="ban-outline"
                          size={15}
                          color={COLORS.muted}
                        />
                        <Text style={styles.finalBlockTitleNegative}>
                          Creemos que esto te sobra
                        </Text>
                      </View>
                      {finalCheckData.antiAffinities.length === 0 ? (
                        <Text style={styles.emptySmallText}>
                          Aún no hemos detectado ruido claro en tu agenda local.
                        </Text>
                      ) : (
                        <View style={styles.compactList}>
                          {finalCheckData.antiAffinities.map((item) =>
                            renderCompactArtistRow(
                              item.artist,
                              item.negativeSignal ?? item.reason,
                              {
                                badgeText: item.contextBadge,
                                badgeTone: 'negative',
                              }
                            )
                          )}
                        </View>
                      )}
                    </View>

                    <Pressable
                      onPress={computeAndOpenFinalCheck}
                      style={({ pressed }) => [
                        styles.loadMoreBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Ionicons
                        name="refresh-outline"
                        size={15}
                        color="#D8CEFF"
                      />
                      <Text style={styles.loadMoreBtnText}>
                        Recalcular prueba con mis nuevos votos
                      </Text>
                    </Pressable>
                  </>
                )}
              </ScrollView>

              {/* Footer contextual del onboarding */}
              <View style={styles.footer}>
                {onboardingStage === 'pick_liked' && (
                  <>
                    <Pressable
                      onPress={handleFinish}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>Saltar</Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        setFestivalQuery('');
                        setOnboardingStage('pick_opposite');
                        scrollRef.current?.scrollTo({ y: 0, animated: false });
                      }}
                      disabled={
                        exploredLikedFestivalIds.length === 0 &&
                        totalRated === 0
                      }
                      style={[
                        styles.primaryBtn,
                        exploredLikedFestivalIds.length === 0 &&
                          totalRated === 0 &&
                          styles.primaryBtnDisabled,
                      ]}
                    >
                      <Text style={styles.primaryBtnText}>
                        {exploredLikedFestivalIds.length > 0 || totalRated > 0
                          ? 'Siguiente: filtrar ruido →'
                          : 'Elige un festival arriba'}
                      </Text>
                    </Pressable>
                  </>
                )}

                {onboardingStage === 'rate_liked' && (
                  <>
                    <Pressable
                      onPress={() => {
                        stopAudioPreview();
                        setFestivalQuery('');
                        setOnboardingStage('pick_liked');
                        scrollRef.current?.scrollTo({ y: 0, animated: false });
                      }}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>
                        + Otro festival
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => {
                        stopAudioPreview();
                        setFestivalQuery('');
                        setOnboardingStage('pick_opposite');
                        scrollRef.current?.scrollTo({ y: 0, animated: false });
                      }}
                      style={styles.primaryBtn}
                    >
                      <Text style={styles.primaryBtnText}>
                        Siguiente: anti-ruido →
                      </Text>
                    </Pressable>
                  </>
                )}

                {onboardingStage === 'pick_opposite' && (
                  <>
                    <Pressable
                      onPress={() => {
                        setOnboardingStage('pick_liked');
                        scrollRef.current?.scrollTo({ y: 0, animated: false });
                      }}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>Atrás</Text>
                    </Pressable>
                    <Pressable
                      onPress={computeAndOpenFinalCheck}
                      style={styles.primaryBtn}
                    >
                      <Text style={styles.primaryBtnText}>
                        {exploredOppositeFestivalIds.length > 0
                          ? 'Ronda final de prueba →'
                          : 'Saltar a ronda final →'}
                      </Text>
                    </Pressable>
                  </>
                )}

                {onboardingStage === 'rate_opposite' && (
                  <>
                    <Pressable
                      onPress={() => {
                        stopAudioPreview();
                        setOnboardingStage('pick_opposite');
                        scrollRef.current?.scrollTo({ y: 0, animated: false });
                      }}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>
                        + Otro opuesto
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={computeAndOpenFinalCheck}
                      style={styles.primaryBtn}
                    >
                      <Text style={styles.primaryBtnText}>
                        Ronda final →
                      </Text>
                    </Pressable>
                  </>
                )}

                {onboardingStage === 'final_check' && (
                  <>
                    <Pressable
                      onPress={() => {
                        stopAudioPreview();
                        setOnboardingStage('pick_liked');
                        scrollRef.current?.scrollTo({ y: 0, animated: false });
                      }}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>+ Festivales</Text>
                    </Pressable>
                    <Pressable
                      onPress={handleFinish}
                      style={styles.primaryBtn}
                    >
                      <Text style={styles.primaryBtnText}>
                        ¡Listo! Abrir mi Radar
                      </Text>
                    </Pressable>
                  </>
                )}
              </View>
            </>
          ) : (
            <>
              {/* Selector de los 4 modos de calibración post-onboarding */}
              <View style={styles.modeBar}>
                {TUNER_MODE_OPTIONS.map((opt) => {
                  const active = mode === opt.id;
                  return (
                    <Pressable
                      key={opt.id}
                      onPress={() => handleSelectMode(opt.id)}
                      style={({ pressed }) => [
                        styles.modeBtn,
                        active && {
                          backgroundColor: opt.softBg,
                          borderColor: opt.color,
                        },
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: active }}
                    >
                      <Ionicons
                        name={opt.icon}
                        size={13}
                        color={active ? opt.color : COLORS.textMuted}
                      />
                      <Text
                        style={[
                          styles.modeBtnText,
                          active && { color: opt.color, fontWeight: '700' },
                        ]}
                        numberOfLines={1}
                      >
                        {opt.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>

              <ScrollView
                ref={scrollRef}
                contentContainerStyle={styles.scrollContent}
                keyboardShouldPersistTaps="handled"
              >
                {mode === 'festivals' ? (
                  activeFestival ? (
                    <>
                      <View style={styles.festivalActiveBanner}>
                        <View style={styles.festivalActiveTop}>
                          <Text style={styles.festivalActiveTitle}>
                            {activeFestival.name}
                          </Text>
                          <Pressable
                            onPress={() => {
                              stopAudioPreview();
                              setActiveFestivalId(null);
                              setActiveFestivalCandidates([]);
                            }}
                            style={styles.changeFestBtn}
                          >
                            <Text style={styles.changeFestBtnText}>
                              Cambiar
                            </Text>
                          </Pressable>
                        </View>
                        <Text style={styles.festivalActiveHint}>
                          {activeFestival.city} · {activeFestival.sceneLabel}
                        </Text>
                        <Pressable
                          onPress={() => {
                            const nextHide = !hideRatedInFestivalMode;
                            setHideRatedInFestivalMode(nextHide);
                            openFestivalLineup(
                              activeFestival.id,
                              undefined,
                              nextHide
                            );
                          }}
                          style={styles.hideRatedToggle}
                        >
                          <Ionicons
                            name={
                              hideRatedInFestivalMode
                                ? 'checkbox'
                                : 'square-outline'
                            }
                            size={15}
                            color={COLORS.accent}
                          />
                          <Text style={styles.hideRatedText}>
                            Ocultar artistas ya valorados
                          </Text>
                        </Pressable>
                      </View>

                      <View style={styles.compactList}>
                        {activeFestivalCandidates.map((cand) => {
                          const tagsText = cand.artist.tags
                            .slice(0, 3)
                            .join(' · ');
                          return renderCompactArtistRow(cand.artist, tagsText);
                        })}
                      </View>

                      <Pressable
                        onPress={handleLoadMoreFestivalArtists}
                        style={({ pressed }) => [
                          styles.loadMoreBtn,
                          pressed && styles.pressed,
                        ]}
                      >
                        <Ionicons
                          name="add-circle-outline"
                          size={16}
                          color="#D8CEFF"
                        />
                        <Text style={styles.loadMoreBtnText}>
                          Ver {FESTIVAL_MORE_STEP} artistas más
                        </Text>
                      </Pressable>
                    </>
                  ) : (
                    <>
                      <Text style={styles.sectionHeading}>
                        Calibrar por festival
                      </Text>
                      <Text style={styles.sectionDesc}>
                        Elige cualquier festival del archivo para valorar
                        rápidamente sus artistas más relevantes (tanto afines
                        como descartes).
                      </Text>

                      <View style={styles.searchBar}>
                        <Ionicons
                          name="search"
                          size={16}
                          color={COLORS.textSubtle}
                        />
                        <TextInput
                          value={festivalQuery}
                          onChangeText={setFestivalQuery}
                          placeholder="Buscar festival, ciudad o escena..."
                          placeholderTextColor={COLORS.textSubtle}
                          style={styles.searchInput}
                          autoCorrect={false}
                        />
                        {festivalQuery.length > 0 && (
                          <Pressable
                            onPress={() => setFestivalQuery('')}
                            hitSlop={6}
                          >
                            <Ionicons
                              name="close-circle"
                              size={16}
                              color={COLORS.textSubtle}
                            />
                          </Pressable>
                        )}
                      </View>

                      {renderFestivalGrid(
                        filteredFestivals,
                        exploredLikedFestivalIds,
                        (id) =>
                          openFestivalLineup(
                            id,
                            undefined,
                            hideRatedInFestivalMode
                          ),
                        'positive'
                      )}
                    </>
                  )
                ) : loadingBatch ? (
                  <View style={styles.loadingBox}>
                    <ActivityIndicator color={COLORS.accent} size="large" />
                    <Text style={styles.loadingText}>
                      {isGeminiProvider
                        ? mode === 'mixed'
                          ? 'Buscando artistas con señales mixtas y fronteras...'
                          : mode === 'noise'
                          ? 'Detectando posibles descartes para limpiar tu radar...'
                          : 'Buscando artistas nuevos afines a tu perfil...'
                        : 'Cargando tanda...'}
                    </Text>
                  </View>
                ) : errorMessage ? (
                  <View style={styles.errorBox}>
                    <Ionicons
                      name="alert-circle-outline"
                      size={32}
                      color={COLORS.muted}
                    />
                    <Text style={styles.errorTitle}>
                      No se pudo cargar esta tanda
                    </Text>
                    <Text style={styles.errorText}>{errorMessage}</Text>
                    <Pressable
                      onPress={() => setRetryNonce((n) => n + 1)}
                      style={styles.retryBtn}
                    >
                      <Ionicons name="refresh" size={15} color="#FFFFFF" />
                      <Text style={styles.retryBtnText}>Reintentar</Text>
                    </Pressable>
                  </View>
                ) : !batch || batch.suggestions.length === 0 ? (
                  <View style={styles.loadingBox}>
                    <Ionicons
                      name="checkmark-done-circle-outline"
                      size={34}
                      color={COLORS.like}
                    />
                    <Text style={styles.loadingText}>
                      No quedan más candidatos nuevos en este modo por ahora.
                    </Text>
                    <Text style={styles.loadingSubtext}>
                      Puedes cambiar a Festis, En duda o pulsar Otra tanda.
                    </Text>
                  </View>
                ) : (
                  <>
                    {normalizedToastCount > 0 && (
                      <View style={styles.infoBanner}>
                        <Ionicons
                          name="checkmark-circle"
                          size={15}
                          color={COLORS.like}
                        />
                        <Text style={styles.infoBannerText}>
                          Guardados {normalizedToastCount} artistas de tus
                          semillas como LOVE.
                        </Text>
                      </View>
                    )}

                    <Text style={styles.sectionHeading}>{batch.title}</Text>
                    <Text style={styles.sectionDesc}>{batch.subtitle}</Text>

                    {batch.suggestions.map((item) => {
                      const liveArtist = resolveLiveArtist(
                        state.artistsById,
                        artistIdByNormName,
                        item.artist
                      );
                      const currentStatus: ArtistStatus = liveArtist.status;
                      const blockTagKey = item.suggestedBlockTag
                        ? normalizeTag(item.suggestedBlockTag)
                        : '';
                      const isTagBlocked =
                        Boolean(blockTagKey) &&
                        explicitDislikedTagSet.has(blockTagKey);

                      return (
                        <View
                          key={item.artist.id}
                          style={[
                            styles.suggestionCard,
                            mode === 'mixed' && styles.suggestionCardMixed,
                            mode === 'noise' && styles.suggestionCardNoise,
                          ]}
                        >
                          <View style={styles.suggestionTop}>
                            <View style={styles.suggestionTitleRow}>
                              <Text
                                style={styles.suggestionName}
                                numberOfLines={1}
                              >
                                {item.artist.name}
                              </Text>
                              {item.contextBadge && (
                                <View
                                  style={[
                                    styles.contextBadge,
                                    item.origin === 'catalog' &&
                                      styles.contextBadgeCatalog,
                                  ]}
                                >
                                  <Ionicons
                                    name={
                                      item.origin === 'catalog'
                                        ? 'location-outline'
                                        : 'sparkles-outline'
                                    }
                                    size={11}
                                    color={
                                      item.origin === 'catalog'
                                        ? COLORS.going
                                        : '#D8CEFF'
                                    }
                                  />
                                  <Text
                                    style={[
                                      styles.contextBadgeText,
                                      item.origin === 'catalog' &&
                                        styles.contextBadgeTextCatalog,
                                    ]}
                                    numberOfLines={1}
                                  >
                                    {item.contextBadge}
                                  </Text>
                                </View>
                              )}
                              <ArtistPreviewButton
                                artistName={item.artist.name}
                                size="sm"
                              />
                            </View>
                            {item.artist.tags.length > 0 && (
                              <Text style={styles.suggestionTags}>
                                {item.artist.tags.slice(0, 4).join(' · ')}
                              </Text>
                            )}
                          </View>

                          {item.positiveSignal || item.negativeSignal ? (
                            <View style={styles.signalsBox}>
                              {item.positiveSignal && (
                                <View style={styles.signalRow}>
                                  <Ionicons
                                    name="add-circle"
                                    size={14}
                                    color={COLORS.like}
                                  />
                                  <Text style={styles.signalPositiveText}>
                                    {item.positiveSignal}
                                  </Text>
                                </View>
                              )}
                              {item.negativeSignal && (
                                <View style={styles.signalRow}>
                                  <Ionicons
                                    name={
                                      mode === 'mixed'
                                        ? 'help-circle'
                                        : 'remove-circle'
                                    }
                                    size={14}
                                    color={
                                      mode === 'mixed'
                                        ? COLORS.wouldGo
                                        : COLORS.muted
                                    }
                                  />
                                  <Text
                                    style={
                                      mode === 'mixed'
                                        ? styles.signalDoubtText
                                        : styles.signalNegativeText
                                    }
                                  >
                                    {item.negativeSignal}
                                  </Text>
                                </View>
                              )}
                            </View>
                          ) : (
                            <Text style={styles.suggestionReason}>
                              {item.reason}
                            </Text>
                          )}

                          {item.suggestedBlockTag &&
                            (mode === 'noise' || mode === 'mixed') && (
                              <Pressable
                                onPress={() =>
                                  toggleDislikedStyleTag(
                                    item.suggestedBlockTag!
                                  )
                                }
                                style={({ pressed }) => [
                                  styles.blockTagChip,
                                  isTagBlocked && styles.blockTagChipActive,
                                  pressed && styles.pressed,
                                ]}
                                accessibilityRole="button"
                                accessibilityState={{ selected: isTagBlocked }}
                              >
                                <Ionicons
                                  name={
                                    isTagBlocked
                                      ? 'checkmark-circle'
                                      : 'ban-outline'
                                  }
                                  size={13}
                                  color={
                                    isTagBlocked
                                      ? COLORS.muted
                                      : COLORS.textMuted
                                  }
                                />
                                <Text
                                  style={[
                                    styles.blockTagChipText,
                                    isTagBlocked &&
                                      styles.blockTagChipTextActive,
                                  ]}
                                >
                                  {isTagBlocked
                                    ? `#${blockTagKey} bloqueado en tu radar`
                                    : `Bloquear subgénero #${blockTagKey}`}
                                </Text>
                              </Pressable>
                            )}

                          <ArtistPreviewInlineBar
                            artistNames={item.artist.name}
                          />

                          <ArtistStatusBar
                            compact
                            status={currentStatus}
                            onChange={(nextStatus) =>
                              rateTunerArtist(item.artist, nextStatus)
                            }
                          />
                        </View>
                      );
                    })}
                  </>
                )}
              </ScrollView>

              <View style={styles.footer}>
                <Pressable onPress={handleFinish} style={styles.secondaryBtn}>
                  <Text style={styles.secondaryBtnText}>Terminar</Text>
                </Pressable>
                {mode === 'festivals' ? (
                  <Pressable
                    onPress={() => {
                      if (activeFestival) {
                        stopAudioPreview();
                        setActiveFestivalId(null);
                        setActiveFestivalCandidates([]);
                      } else {
                        handleSelectMode('affinity');
                      }
                    }}
                    style={styles.primaryBtn}
                  >
                    <Text style={styles.primaryBtnText}>
                      {activeFestival ? 'Elegir otro festival' : 'Ir a Afinidad'}
                    </Text>
                  </Pressable>
                ) : (
                  <Pressable
                    onPress={handleAnotherRound}
                    disabled={loadingBatch}
                    style={[
                      styles.primaryBtn,
                      loadingBatch && styles.primaryBtnDisabled,
                    ]}
                  >
                    <Text style={styles.primaryBtnText}>
                      {isLastMockRound
                        ? 'Finalizar y ver radar'
                        : mode === 'mixed'
                        ? 'Más dudas (+6)'
                        : mode === 'noise'
                        ? 'Limpiar más (+6)'
                        : isUnlimited
                        ? 'Otra tanda (+6)'
                        : `Siguiente (${state.tunerRoundIndex + 2}/${totalRounds})`}
                    </Text>
                  </Pressable>
                )}
              </View>
            </>
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  headerRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
  },
  textHeaderBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  textHeaderBtnLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  providerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.accentSoft,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  providerText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  headerTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
    flexShrink: 1,
  },
  iconBtn: {
    width: 32,
    height: 32,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  statsStrip: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
  },
  statPill: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  statText: {
    fontSize: 11,
    fontWeight: '700',
  },
  progressRow: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  progressSegment: {
    flex: 1,
    height: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
  },
  progressSegmentActive: {
    backgroundColor: COLORS.accent,
  },
  modeBar: {
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  modeBtnText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: SPACING.xl,
  },
  questionTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 24,
    marginBottom: 6,
  },
  sectionHeading: {
    fontSize: 17,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: 4,
  },
  sectionDesc: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18.5,
    marginBottom: SPACING.md,
  },
  subSectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginBottom: SPACING.sm,
    marginTop: SPACING.xs,
  },
  searchBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    height: 42,
    marginBottom: SPACING.md,
  },
  searchInput: {
    flex: 1,
    color: COLORS.text,
    fontSize: 14,
  },
  festivalGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  festivalCard: {
    width: '48.2%',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 11,
    gap: 3,
  },
  festivalCardExplored: {
    borderColor: COLORS.going,
    backgroundColor: 'rgba(66, 211, 146, 0.08)',
  },
  festivalCardExploredOpposite: {
    borderColor: COLORS.muted,
    backgroundColor: 'rgba(224, 108, 117, 0.08)',
  },
  festivalCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
  },
  festivalCardName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  festivalCardCity: {
    fontSize: 11,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  festivalCardScene: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  festivalActiveBanner: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.accent,
    padding: SPACING.md,
    marginBottom: SPACING.md,
    gap: 4,
  },
  festivalActiveBannerOpposite: {
    borderColor: COLORS.muted,
    backgroundColor: 'rgba(224, 108, 117, 0.08)',
  },
  festivalActiveTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  festivalActiveTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    flex: 1,
  },
  festivalActiveMeta: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  festivalActiveHint: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 17.5,
  },
  changeFestBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  changeFestBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  hideRatedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: 6,
  },
  hideRatedText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  compactList: {
    gap: 8,
  },
  compactArtistCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 9,
    gap: 6,
  },
  compactArtistCardLove: {
    borderColor: 'rgba(255, 77, 121, 0.55)',
    backgroundColor: 'rgba(255, 77, 121, 0.07)',
  },
  compactArtistCardLike: {
    borderColor: 'rgba(94, 211, 146, 0.45)',
    backgroundColor: 'rgba(94, 211, 146, 0.06)',
  },
  compactArtistCardMuted: {
    borderColor: 'rgba(224, 108, 117, 0.4)',
    opacity: 0.78,
  },
  compactArtistTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  compactArtistInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  compactArtistNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  compactArtistName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
    flexShrink: 1,
  },
  compactArtistMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  miniBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    maxWidth: '52%',
  },
  miniBadgePositive: {
    backgroundColor: COLORS.goingSoft,
    borderColor: 'rgba(45, 212, 191, 0.35)',
  },
  miniBadgeNegative: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: 'rgba(224, 108, 117, 0.35)',
  },
  miniBadgeExpanded: {
    borderColor: COLORS.accent,
  },
  miniBadgeText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: COLORS.textMuted,
    flexShrink: 1,
  },
  miniBadgeTextPositive: {
    color: COLORS.going,
  },
  miniBadgeTextNegative: {
    color: COLORS.muted,
  },
  artistEventsDrawer: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  artistEventsGroup: {
    gap: 2,
  },
  artistEventsGroupTitle: {
    fontSize: 10.5,
    fontWeight: '800',
    color: '#D8CEFF',
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  artistEventsLine: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  loadMoreBtn: {
    marginTop: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  loadMoreBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  oppositeSection: {
    gap: 8,
    marginBottom: SPACING.lg,
  },
  oppositeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(224, 108, 117, 0.35)',
    padding: 12,
  },
  oppositeCardExplored: {
    borderColor: COLORS.muted,
    backgroundColor: 'rgba(224, 108, 117, 0.1)',
  },
  oppositeCardInfo: {
    flex: 1,
    gap: 3,
  },
  oppositeCardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  oppositeCardReason: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 16.5,
  },
  finalBlock: {
    marginBottom: SPACING.lg,
    gap: 8,
  },
  finalBlockHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  finalBlockTitlePositive: {
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.going,
  },
  finalBlockTitleNegative: {
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.muted,
  },
  emptySmallText: {
    fontSize: 12.5,
    color: COLORS.textSubtle,
    fontStyle: 'italic',
  },
  infoBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: COLORS.likeSoft,
    borderColor: COLORS.like,
    borderWidth: 1,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    marginBottom: SPACING.md,
  },
  infoBannerText: {
    flex: 1,
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.like,
  },
  loadingBox: {
    paddingVertical: 56,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  loadingText: {
    color: COLORS.text,
    fontSize: 14,
    fontWeight: '600',
    textAlign: 'center',
  },
  loadingSubtext: {
    color: COLORS.textSubtle,
    fontSize: 12,
    textAlign: 'center',
  },
  errorBox: {
    marginTop: SPACING.md,
    padding: SPACING.xl,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.muted,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  errorTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
  },
  errorText: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  retryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: SPACING.xs,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  retryBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  suggestionCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  suggestionCardMixed: {
    borderColor: 'rgba(245, 185, 66, 0.35)',
  },
  suggestionCardNoise: {
    borderColor: 'rgba(224, 108, 117, 0.35)',
  },
  suggestionTop: {
    gap: 3,
  },
  suggestionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  suggestionName: {
    flex: 1,
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
  },
  contextBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    maxWidth: '48%',
  },
  contextBadgeCatalog: {
    backgroundColor: COLORS.goingSoft,
  },
  contextBadgeText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  contextBadgeTextCatalog: {
    color: COLORS.going,
  },
  suggestionTags: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  suggestionReason: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  signalsBox: {
    gap: 5,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: SPACING.sm,
    paddingVertical: 8,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  signalPositiveText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.like,
    fontWeight: '600',
  },
  signalDoubtText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.wouldGo,
    fontWeight: '600',
  },
  signalNegativeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.muted,
    fontWeight: '600',
  },
  blockTagChip: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  blockTagChipActive: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: COLORS.muted,
  },
  blockTagChipText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  blockTagChipTextActive: {
    color: COLORS.muted,
    fontWeight: '700',
  },
  footer: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  secondaryBtn: {
    paddingHorizontal: 16,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  primaryBtn: {
    flex: 1,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primaryBtnDisabled: {
    opacity: 0.45,
  },
  primaryBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.78,
  },
});
