import { Ionicons } from '@expo/vector-icons';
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
import { navigateToRadar } from '../navigation/AppNavigator';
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
  useTunerModalVisible,
} from '../state/AppStateContext';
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
  getAvailableOnboardingFestivals,
  pickRelevantArtistsForFestival,
  suggestOppositeFestivals,
  type FestivalArtistCandidate,
  type FinalVerificationRoundResult,
  type OnboardingFestivalSummary,
} from '../utils/festivalOnboarding';
import { getTodayDateKey } from '../utils/format';
import type { ToggleableArtistStatus } from './ArtistQuickActions';
import { MilestoneToast } from './MilestoneToast';
import { FestivalOnboardingFlow } from './tuner/FestivalOnboardingFlow';
import { TunerRoundsView } from './tuner/TunerRoundsView';
import {
  FESTIVAL_INITIAL_ARTISTS,
  FESTIVAL_MORE_STEP,
  MIN_INSTANT_CATALOG_BATCH,
  normalizeName,
  resolveLiveArtist,
  TARGET_BATCH_SIZE,
  type OnboardingStage,
  type TunerPhase,
} from './tuner/tunerShared';

/**
 * Lightweight visibility gate that keeps `<Modal>` mounted during its native
 * slide-down dismissal so closing the tutorial glides smoothly instead of snapping out.
 */
export const TunerModal: React.FC = () => {
  const tunerModalVisible = useTunerModalVisible();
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

  if (!tunerModalVisible && !contentMounted) return null;

  return (
    <Modal
      visible={tunerModalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onDismiss={() => setContentMounted(false)}
      onRequestClose={() => {
        requestCloseRef.current?.();
      }}
    >
      {contentMounted && (
        <TunerModalContent requestCloseRef={requestCloseRef} />
      )}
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
    resetUserOverrides,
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
    () => ui.tunerInitialMode ?? 'affinity'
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

  const totalRounds = adapters.tunerProvider.getTotalRounds();
  const isUnlimited = totalRounds === null;
  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';
  const activeRoundIndex =
    mode === 'affinity'
      ? user.tunerRoundIndex
      : mode === 'mixed' || mode === 'noise'
      ? modeRoundIndex[mode]
      : 0;

  const explicitDislikedTagSet = useMemo(
    () => parseExplicitDislikedTags(user.onboardingProfile.dislikedStyles),
    [user.onboardingProfile.dislikedStyles]
  );

  const todayKey = useMemo(() => getTodayDateKey(), []);

  // O(1) derived indices from store (never scans ~8,800 catalog artists per render/tap)
  const artistIdByNormName = catalog.indices.artistIdByNormName;
  const profileCounts = catalog.indices.ratedCounts;
  const catalogVersion = catalog.indices.catalogVersion;

  const allFestivals = useMemo(
    () => getAvailableOnboardingFestivals(store.getCatalogSnapshot().eventsById),
    [store, catalogVersion]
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
      allFestivals,
      limit: 4,
    });
  }, [phase, onboardingStage, exploredLikedFestivalIds, allFestivals, store]);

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
      const snap = store.getCatalogSnapshot();
      const live = resolveLiveArtist(
        snap.artistsById,
        snap.indices.artistIdByNormName,
        fallbackArtist
      );
      const nextStatus: ArtistStatus =
        live.status === target ? 'neutral' : target;
      rateTunerArtist(live, nextStatus);
    },
    [store, rateTunerArtist]
  );

  const openFestivalLineup = useCallback(
    (
      festivalId: string,
      targetStage?: 'rate_liked' | 'rate_opposite',
      hideRated = false
    ) => {
      stopAudioPreview();
      const snapshot = store.getCatalogSnapshot();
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
    [stopAudioPreview, store]
  );

  const handleLoadMoreFestivalArtists = useCallback(() => {
    if (!activeFestivalId) return;
    const snapshot = store.getCatalogSnapshot();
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
    store,
  ]);

  const computeAndOpenFinalCheck = useCallback(() => {
    stopAudioPreview();
    setExpandedEventsArtistId(null);
    setOnboardingStage('final_check');
    setComputingFinalCheck(true);
    scrollRef.current?.scrollTo({ y: 0, animated: false });

    // Yield one frame so the loading state renders immediately before running the graph calculation
    setTimeout(() => {
      const scoringInput = store.getScoringInputSnapshot();
      const scoringCtx = buildScoringContext(scoringInput);
      const result = buildFinalVerificationRound(scoringCtx, {
        fromDateKey: getTodayDateKey(),
        oppositeFestivalIds: exploredOppositeFestivalIds,
        affinityLimit: 6,
        antiAffinityLimit: 5,
        weights: scoringInput.scoringWeights,
      });
      setFinalCheckData(result);
      setComputingFinalCheck(false);
      scrollRef.current?.scrollTo({ y: 0, animated: false });
    }, 30);
  }, [exploredOppositeFestivalIds, stopAudioPreview, store]);

  // Load current round batch (local similarArtists graph FIRST for `affinity`, real catalog first for `mixed`/`noise`)
  useEffect(() => {
    if (!ui.tunerModalVisible || phase !== 'rounds' || mode === 'festivals') {
      return;
    }
    let active = true;
    const catalogSnap = store.getCatalogSnapshot();
    const userSnap = store.getUserSnapshot();
    const scoringInput = store.getScoringInputSnapshot();
    const activeTunerMode: TunerMode = mode;
    const seenInMode = sessionSuggestedNamesByModeRef.current[activeTunerMode];

    setErrorMessage(null);
    setNormalizedToastCount(0);

    const excludedNames = new Set<string>();
    for (const name of seenInMode) {
      excludedNames.add(normalizeName(name));
    }

    const scoringCtx = buildScoringContext(scoringInput);

    // 1. Mine instant on-device catalog candidates first for ALL 3 calibration modes
    let catalogCandidates: TunerSuggestion[] = [];
    if (activeTunerMode === 'affinity') {
      catalogCandidates = findLocalAffinityCandidates(scoringCtx, {
        fromDateKey: getTodayDateKey(),
        excludedNames,
        limit: TARGET_BATCH_SIZE,
        weights: scoringInput.scoringWeights,
      });
    } else {
      catalogCandidates = findCalibrationCandidates(scoringCtx, {
        mode: activeTunerMode,
        fromDateKey: getTodayDateKey(),
        excludedNames,
        limit: TARGET_BATCH_SIZE,
        weights: scoringInput.scoringWeights,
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

    // O(R) scan over ratedArtistIds instead of scanning ~8,800 catalog artists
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

    // O(I) scan over interestedEventIds instead of scanning all events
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
        roundIndex: activeRoundIndex,
        mode: activeTunerMode,
        selectedSeeds: userSnap.selectedSeeds,
        onboardingProfile: userSnap.onboardingProfile,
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
    ui.tunerModalVisible,
    phase,
    mode,
    activeRoundIndex,
    adapters.tunerProvider,
    retryNonce,
    saveNormalizedSeedArtists,
    store,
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
        catalog.artistsById,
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
      if (totalRounds !== null && user.tunerRoundIndex + 1 >= totalRounds) {
        setTunerRoundIndex(0);
        completeOnboarding();
        return;
      }
      setTunerRoundIndex(user.tunerRoundIndex + 1);
      return;
    }

    setModeRoundIndex((prev) => ({
      ...prev,
      [mode]: prev[mode] + 1,
    }));
  };

  const finishPendingRef = useRef(false);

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
      // If triggered from another screen (e.g. Profile sandbox switch), switch back to Radar
      // behind the still-opaque modal and let the stack settle before gliding the sheet down.
      const switchedRoute = navigateToRadar();
      if (switchedRoute) {
        setTimeout(() => {
          completeOnboarding();
        }, 160);
      } else {
        completeOnboarding();
      }
    } else {
      closeTuner();
    }
  };

  requestCloseRef.current = handleFinish;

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
      : onboardingStage === 'pick_opposite' ||
        onboardingStage === 'rate_opposite'
      ? 3
      : 4;

  const isLastMockRound =
    mode === 'affinity' &&
    totalRounds !== null &&
    user.tunerRoundIndex + 1 >= totalRounds;

  return (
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
              {user.onboardingCompleted && phase === 'rounds' && (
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
            <FestivalOnboardingFlow
              scrollRef={scrollRef}
              onboardingStage={onboardingStage}
              onboardingProgressStep={onboardingProgressStep}
              festivalQuery={festivalQuery}
              onChangeFestivalQuery={setFestivalQuery}
              allFestivals={allFestivals}
              filteredFestivals={filteredFestivals}
              exploredLikedFestivalIds={exploredLikedFestivalIds}
              exploredOppositeFestivalIds={exploredOppositeFestivalIds}
              oppositeSuggestions={oppositeSuggestions}
              activeFestival={activeFestival}
              activeFestivalCandidates={activeFestivalCandidates}
              computingFinalCheck={computingFinalCheck}
              finalCheckData={finalCheckData}
              totalRated={totalRated}
              artistsById={catalog.artistsById}
              artistIdByNormName={artistIdByNormName}
              eventsById={catalog.eventsById}
              venuesById={catalog.venuesById}
              todayKey={todayKey}
              upcomingEventsIndex={upcomingEventsIndex}
              expandedEventsArtistId={expandedEventsArtistId}
              onToggleExpandEvents={setExpandedEventsArtistId}
              onToggleArtist={handleToggleQuickArtist}
              onOpenFestivalLineup={(id, stage) =>
                openFestivalLineup(id, stage)
              }
              onLoadMoreFestivalArtists={handleLoadMoreFestivalArtists}
              onSetStage={setOnboardingStage}
              onComputeFinalCheck={computeAndOpenFinalCheck}
              onFinish={handleFinish}
              onStopAudio={stopAudioPreview}
            />
          ) : (
            <TunerRoundsView
              scrollRef={scrollRef}
              mode={mode}
              onSelectMode={handleSelectMode}
              isGeminiProvider={isGeminiProvider}
              isUnlimited={isUnlimited}
              isLastMockRound={isLastMockRound}
              tunerRoundIndex={user.tunerRoundIndex}
              totalRounds={totalRounds}
              loadingBatch={loadingBatch}
              errorMessage={errorMessage}
              batch={batch}
              normalizedToastCount={normalizedToastCount}
              explicitDislikedTagSet={explicitDislikedTagSet}
              festivalQuery={festivalQuery}
              onChangeFestivalQuery={setFestivalQuery}
              filteredFestivals={filteredFestivals}
              exploredLikedFestivalIds={exploredLikedFestivalIds}
              activeFestival={activeFestival}
              activeFestivalCandidates={activeFestivalCandidates}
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
              }}
              onLoadMoreFestivalArtists={handleLoadMoreFestivalArtists}
              artistsById={catalog.artistsById}
              artistIdByNormName={artistIdByNormName}
              eventsById={catalog.eventsById}
              venuesById={catalog.venuesById}
              todayKey={todayKey}
              upcomingEventsIndex={upcomingEventsIndex}
              expandedEventsArtistId={expandedEventsArtistId}
              onToggleExpandEvents={setExpandedEventsArtistId}
              onToggleQuickArtist={handleToggleQuickArtist}
              onRateArtist={rateTunerArtist}
              onToggleDislikedStyleTag={toggleDislikedStyleTag}
              onRetryBatch={() => setRetryNonce((n) => n + 1)}
              onAnotherRound={handleAnotherRound}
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
});
