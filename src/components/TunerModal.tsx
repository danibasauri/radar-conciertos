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
import {
  findCalibrationCandidates,
  haversineDistanceKm,
  normalizeTag,
  parseExplicitDislikedTags,
} from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { buildScoringContext } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  ArtistStatus,
  OnboardingProfile,
  TunerBatch,
  TunerLiveIntentSignal,
  TunerMode,
  TunerRoundSummary,
  TunerSuggestion,
} from '../types';
import {
  getLocalArtistSuggestions,
  getLocalDislikedSuggestions,
  getLocalFestivalSuggestions,
  mergeSuggestions,
  searchRemoteArtists,
} from '../utils/autocomplete';
import { confirmAction } from '../utils/confirm';
import { getTodayDateKey } from '../utils/format';
import { useAudioPreviewActions } from '../state/AudioPreviewContext';
import {
  ArtistPreviewButton,
  ArtistPreviewInlineBar,
} from './ArtistPreviewControls';
import { ArtistStatusBar } from './ArtistStatusBar';

type TunerPhase = 'seeds' | 'rounds';

interface TunerModeOption {
  id: TunerMode;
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
];

const TARGET_BATCH_SIZE = 6;
const MIN_INSTANT_CATALOG_BATCH = 3;
type SeedFieldKey =
  | 'favoriteArtists'
  | 'favoriteFestivals'
  | 'dreamConcert'
  | 'dislikedStyles';

type SeedStepConfig =
  | {
      kind: 'inputs';
      field: SeedFieldKey;
      title: string;
      autocompleteKind: 'artist' | 'festival' | 'disliked';
      placeholders: [string, string, string, string, string, string];
    }
  | {
      kind: 'vibes';
      id: 'vibes';
      title: string;
    };

const SLOTS_PER_QUESTION = 6;
const SLOT_ROWS: [number, number][] = [
  [0, 1],
  [2, 3],
  [4, 5],
];

const SEED_STEPS: SeedStepConfig[] = [
  {
    kind: 'inputs',
    field: 'favoriteArtists',
    title: '¿Qué artistas no te perderías en directo?',
    autocompleteKind: 'artist',
    placeholders: [
      'Ej: Radiohead',
      'Ej: Bicep',
      'Ej: Arctic Monkeys',
      'Ej: Rosalía',
      'Ej: Fontaines D.C.',
      'Ej: Four Tet',
    ],
  },
  {
    kind: 'inputs',
    field: 'favoriteFestivals',
    title: '¿Qué festivales suelen tener carteles que te encajan?',
    autocompleteKind: 'festival',
    placeholders: [
      'Ej: Primavera Sound',
      'Ej: Bilbao BBK Live',
      'Ej: Sónar',
      'Ej: Azkena Rock',
      'Ej: Dekmantel',
      'Ej: CanelaParty',
    ],
  },
  {
    kind: 'inputs',
    field: 'dreamConcert',
    title: '¿A qué conciertos viajarías o te encantaría ir?',
    autocompleteKind: 'artist',
    placeholders: [
      'Ej: Fred again.. en Londres',
      'Ej: Tame Impala',
      'Ej: Daft Punk',
      'Ej: LCD Soundsystem',
      'Ej: Oasis en Wembley',
      'Ej: Massive Attack',
    ],
  },
  {
    kind: 'inputs',
    field: 'dislikedStyles',
    title: '¿Algo que NO quieras ver ni en pintura?',
    autocompleteKind: 'disliked',
    placeholders: [
      'Ej: Reggaeton comercial',
      'Ej: Metal extremo',
      'Ej: Tributos',
      'Ej: Pop comercial',
      'Ej: Hard techno',
      'Ej: Trap mainstream',
    ],
  },
  {
    kind: 'vibes',
    id: 'vibes',
    title: '¿Quieres marcar alguna escena rápida?',
  },
];

type SeedSlotsState = Record<SeedFieldKey, string[]>;

function stringToSlots(raw: string): string[] {
  const parts = raw
    .split(/[,;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, SLOTS_PER_QUESTION);
  while (parts.length < SLOTS_PER_QUESTION) {
    parts.push('');
  }
  return parts;
}

function slotsToString(slots: string[]): string {
  return slots
    .map((s) => s.trim())
    .filter(Boolean)
    .join(', ');
}

function profileToSlots(profile: OnboardingProfile): SeedSlotsState {
  return {
    favoriteArtists: stringToSlots(profile.favoriteArtists),
    favoriteFestivals: stringToSlots(profile.favoriteFestivals),
    dreamConcert: stringToSlots(profile.dreamConcert),
    dislikedStyles: stringToSlots(profile.dislikedStyles),
  };
}

function normalizeName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function resolveLiveArtist(
  artistsById: Record<string, Artist>,
  artistsByNormName: Map<string, Artist>,
  fallback: Artist
): Artist {
  if (artistsById[fallback.id]) {
    return artistsById[fallback.id];
  }
  const target = normalizeName(fallback.name);
  return (target ? artistsByNormName.get(target) : undefined) ?? fallback;
}

function hasPositiveSeedInput(profile: OnboardingProfile): boolean {
  return Boolean(
    profile.favoriteArtists.trim() ||
      profile.favoriteFestivals.trim() ||
      profile.dreamConcert.trim() ||
      profile.selectedVibes.length > 0
  );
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
    state.onboardingCompleted ? 'rounds' : 'seeds'
  );
  const [mode, setMode] = useState<TunerMode>(
    () => state.tunerInitialMode ?? 'affinity'
  );
  const [modeRoundIndex, setModeRoundIndex] = useState<Record<'mixed' | 'noise', number>>({
    mixed: 0,
    noise: 0,
  });
  const [stepIndex, setStepIndex] = useState(0);
  const [slotsByField, setSlotsByField] = useState<SeedSlotsState>(() =>
    profileToSlots(state.onboardingProfile)
  );
  const [focusedSlotIndex, setFocusedSlotIndex] = useState<number | null>(null);
  const [autocompleteItems, setAutocompleteItems] = useState<string[]>([]);

  const [batch, setBatch] = useState<TunerBatch | null>(null);
  const [loadingBatch, setLoadingBatch] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [retryNonce, setRetryNonce] = useState(0);
  const [normalizedToastCount, setNormalizedToastCount] = useState(0);

  const sessionSuggestedNamesByModeRef = useRef<Record<TunerMode, Set<string>>>({
    affinity: new Set(),
    mixed: new Set(),
    noise: new Set(),
  });
  const lastRoundSummaryByModeRef = useRef<
    Partial<Record<TunerMode, TunerRoundSummary>>
  >({});
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const inputRefs = useRef<Array<React.ComponentRef<typeof TextInput> | null>>([]);
  const pendingProfileRef = useRef<OnboardingProfile | null>(null);
  const profileSyncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const totalRounds = adapters.tunerProvider.getTotalRounds();
  const isUnlimited = totalRounds === null;
  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';
  const activeRoundIndex =
    mode === 'affinity' ? state.tunerRoundIndex : modeRoundIndex[mode];
  const currentStep = SEED_STEPS[stepIndex];
  const currentSlots =
    currentStep.kind === 'inputs' ? slotsByField[currentStep.field] : [];

  const explicitDislikedTagSet = useMemo(
    () => parseExplicitDislikedTags(state.onboardingProfile.dislikedStyles),
    [state.onboardingProfile.dislikedStyles]
  );

  // Keep a ref to latest catalog/state so the batch-loader effect reads fresh data
  // without re-triggering mid-round when the user taps Love/Like/Muted on a card.
  const latestStateRef = useRef(state);
  latestStateRef.current = state;

  const { artistsByNormName, catalogArtistNames, profileCounts } = useMemo(() => {
    const byNorm = new Map<string, Artist>();
    const names: string[] = [];
    let love = 0;
    let like = 0;
    let muted = 0;
    for (const artist of Object.values(state.artistsById)) {
      names.push(artist.name);
      const norm = normalizeName(artist.name);
      if (norm && !byNorm.has(norm)) {
        byNorm.set(norm, artist);
      }
      if (artist.status === 'love') love += 1;
      else if (artist.status === 'like') like += 1;
      else if (artist.status === 'muted') muted += 1;
    }
    return {
      artistsByNormName: byNorm,
      catalogArtistNames: names,
      profileCounts: { love, like, muted },
    };
  }, [state.artistsById]);

  const flushPendingProfile = useCallback(() => {
    if (profileSyncTimerRef.current !== null) {
      clearTimeout(profileSyncTimerRef.current);
      profileSyncTimerRef.current = null;
    }
    const pending = pendingProfileRef.current;
    if (!pending) return;
    pendingProfileRef.current = null;
    setOnboardingProfile(pending);
  }, [setOnboardingProfile]);

  // Stop audio preview and flush any pending text edits if modal unmounts
  useEffect(() => {
    return () => {
      flushPendingProfile();
      stopAudioPreview();
    };
  }, [flushPendingProfile, stopAudioPreview]);

  // Lightweight live autocomplete for the currently focused slot
  const activeQuery =
    phase === 'seeds' &&
    currentStep.kind === 'inputs' &&
    focusedSlotIndex !== null
      ? currentSlots[focusedSlotIndex] ?? ''
      : '';

  useEffect(() => {
    if (
      phase !== 'seeds' ||
      currentStep.kind !== 'inputs' ||
      focusedSlotIndex === null ||
      activeQuery.trim().length < 2
    ) {
      setAutocompleteItems([]);
      return;
    }

    if (currentStep.autocompleteKind === 'festival') {
      setAutocompleteItems(getLocalFestivalSuggestions(activeQuery, 6));
      return;
    }

    const localMatches =
      currentStep.autocompleteKind === 'disliked'
        ? getLocalDislikedSuggestions(activeQuery, catalogArtistNames, 6)
        : getLocalArtistSuggestions(activeQuery, catalogArtistNames, 6);
    setAutocompleteItems(localMatches);

    const controller = new AbortController();
    const timer = setTimeout(() => {
      searchRemoteArtists(activeQuery, controller.signal, 6)
        .then((remoteMatches) => {
          if (!controller.signal.aborted && remoteMatches.length > 0) {
            setAutocompleteItems(
              mergeSuggestions(localMatches, remoteMatches, 6)
            );
          }
        })
        .catch(() => {});
    }, 240);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    phase,
    currentStep,
    focusedSlotIndex,
    activeQuery,
    catalogArtistNames,
  ]);

  // Load current round batch (real catalog first for `mixed` / `noise`, then TunerProvider)
  useEffect(() => {
    if (!state.tunerModalVisible || phase !== 'rounds') return;
    let active = true;
    const snapshot = latestStateRef.current;
    const seenInMode = sessionSuggestedNamesByModeRef.current[mode];

    setErrorMessage(null);
    setNormalizedToastCount(0);

    // 1. For `mixed` and `noise`, mine real upcoming catalog candidates on-device first
    let catalogCandidates: TunerSuggestion[] = [];
    if (mode === 'mixed' || mode === 'noise') {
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

      catalogCandidates = findCalibrationCandidates(scoringCtx, {
        mode,
        fromDateKey: getTodayDateKey(),
        excludedNames,
        limit: TARGET_BATCH_SIZE,
        weights: snapshot.scoringWeights,
      });

      // If we have enough real agenda candidates, serve them instantly (0 latency, offline-safe)
      if (catalogCandidates.length >= MIN_INSTANT_CATALOG_BATCH) {
        for (const item of catalogCandidates) {
          seenInMode.add(item.artist.name);
        }
        setBatch({
          roundIndex: activeRoundIndex,
          mode,
          totalRounds: null,
          title:
            mode === 'mixed'
              ? `En duda · ${catalogCandidates.length} casos en tu agenda`
              : `Limpiar ruido · ${catalogCandidates.length} detectados en tu agenda`,
          subtitle:
            mode === 'mixed'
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
        mode,
        selectedSeeds: snapshot.selectedSeeds,
        onboardingProfile: snapshot.onboardingProfile,
        ratedArtists,
        excludedArtistIds: catalogCandidates.map((c) => c.artist.id),
        liveIntentSignals,
        knownArtistNames,
        recentRoundSummary: lastRoundSummaryByModeRef.current[mode],
      })
      .then((result) => {
        if (!active) return;

        // Prepend any 1-2 real catalog candidates ahead of AI suggestions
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
          mode === 'affinity' &&
          result.normalizedSeedArtists &&
          result.normalizedSeedArtists.length > 0
        ) {
          saveNormalizedSeedArtists(result.normalizedSeedArtists);
          setNormalizedToastCount(result.normalizedSeedArtists.length);
        }

        setBatch({
          ...result,
          mode,
          suggestions: combinedSuggestions,
        });
        setLoadingBatch(false);
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      })
      .catch((error: unknown) => {
        if (!active) return;
        // Graceful fallback: if we had 1-2 real catalog candidates, show them instead of failing
        if (catalogCandidates.length > 0) {
          for (const item of catalogCandidates) {
            seenInMode.add(item.artist.name);
          }
          setBatch({
            roundIndex: activeRoundIndex,
            mode,
            totalRounds: null,
            title:
              mode === 'mixed'
                ? `En duda · ${catalogCandidates.length} en tu agenda`
                : `Limpiar ruido · ${catalogCandidates.length} en tu agenda`,
            subtitle:
              mode === 'mixed'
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

  const updateSlotValue = (
    field: SeedFieldKey,
    index: number,
    value: string
  ) => {
    const nextSlots = [...slotsByField[field]];
    nextSlots[index] = value;
    setSlotsByField((prev) => ({ ...prev, [field]: nextSlots }));

    const baseProfile = pendingProfileRef.current ?? state.onboardingProfile;
    pendingProfileRef.current = {
      ...baseProfile,
      [field]: slotsToString(nextSlots),
    };
    if (profileSyncTimerRef.current !== null) {
      clearTimeout(profileSyncTimerRef.current);
    }
    profileSyncTimerRef.current = setTimeout(flushPendingProfile, 350);
  };

  const handleSelectAutocomplete = (suggestion: string) => {
    if (currentStep.kind !== 'inputs' || focusedSlotIndex === null) return;
    updateSlotValue(currentStep.field, focusedSlotIndex, suggestion);
    setAutocompleteItems([]);
    const nextEmptyIndex = currentSlots.findIndex(
      (val, idx) => idx > focusedSlotIndex && !val.trim()
    );
    if (nextEmptyIndex !== -1) {
      inputRefs.current[nextEmptyIndex]?.focus();
    }
  };

  const toggleVibe = (label: string) => {
    if (profileSyncTimerRef.current !== null) {
      clearTimeout(profileSyncTimerRef.current);
      profileSyncTimerRef.current = null;
    }
    const baseProfile = pendingProfileRef.current ?? state.onboardingProfile;
    pendingProfileRef.current = null;
    const current = baseProfile.selectedVibes;
    const exists = current.includes(label);
    const nextVibes = exists
      ? current.filter((item) => item !== label)
      : [...current, label];
    setOnboardingProfile({
      ...baseProfile,
      selectedVibes: nextVibes,
    });
  };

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
        artistsByNormName,
        suggestion.artist
      );
      if (live.status === 'love') summary.loveNames.push(live.name);
      else if (live.status === 'like') summary.likeNames.push(live.name);
      else if (live.status === 'muted') summary.mutedNames.push(live.name);
      else summary.neutralNames.push(live.name);
    }
    lastRoundSummaryByModeRef.current[targetMode] = summary;
  };

  const handleSelectMode = (nextMode: TunerMode) => {
    if (nextMode === mode) return;
    stopAudioPreview();
    recordBatchSummaryForMode(mode);
    setMode(nextMode);
  };

  const handleStartRounds = () => {
    flushPendingProfile();
    lastRoundSummaryByModeRef.current = {};
    setFocusedSlotIndex(null);
    setAutocompleteItems([]);
    if (state.tunerRoundIndex !== 0 && !state.onboardingCompleted) {
      setTunerRoundIndex(0);
    }
    setPhase('rounds');
  };

  const handleNextSeedStep = () => {
    flushPendingProfile();
    setFocusedSlotIndex(null);
    setAutocompleteItems([]);
    if (stepIndex + 1 < SEED_STEPS.length) {
      setStepIndex((idx) => idx + 1);
      return;
    }
    handleStartRounds();
  };

  const handlePrevSeedStep = () => {
    flushPendingProfile();
    setFocusedSlotIndex(null);
    setAutocompleteItems([]);
    if (stepIndex > 0) {
      setStepIndex((idx) => idx - 1);
    } else {
      handleFinish();
    }
  };

  const handleAnotherRound = () => {
    stopAudioPreview();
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
    flushPendingProfile();
    stopAudioPreview();
    if (!state.onboardingCompleted) {
      completeOnboarding();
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
        if (profileSyncTimerRef.current !== null) {
          clearTimeout(profileSyncTimerRef.current);
          profileSyncTimerRef.current = null;
        }
        pendingProfileRef.current = null;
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
        setStepIndex(0);
        setFocusedSlotIndex(null);
        setAutocompleteItems([]);
        setSlotsByField({
          favoriteArtists: Array<string>(SLOTS_PER_QUESTION).fill(''),
          favoriteFestivals: Array<string>(SLOTS_PER_QUESTION).fill(''),
          dreamConcert: Array<string>(SLOTS_PER_QUESTION).fill(''),
          dislikedStyles: Array<string>(SLOTS_PER_QUESTION).fill(''),
        });
        setPhase('seeds');
        void resetUserOverrides({ reopenOnboarding: true });
      }
    );
  };

  const canStartRounds =
    hasPositiveSeedInput(state.onboardingProfile) ||
    slotsByField.favoriteArtists.some((s) => s.trim()) ||
    slotsByField.favoriteFestivals.some((s) => s.trim()) ||
    slotsByField.dreamConcert.some((s) => s.trim());
  const currentFilledCount =
    currentStep.kind === 'inputs'
      ? currentSlots.filter((v) => v.trim()).length
      : state.onboardingProfile.selectedVibes.length;
  const isLastSeedStep = stepIndex === SEED_STEPS.length - 1;
  const isLastMockRound =
    mode === 'affinity' &&
    totalRounds !== null &&
    state.tunerRoundIndex + 1 >= totalRounds;
  const activeRowIndex =
    focusedSlotIndex !== null ? Math.floor(focusedSlotIndex / 2) : -1;
  const hasAnyCalibrationSeed =
    canStartRounds ||
    profileCounts.love + profileCounts.like + profileCounts.muted > 0;

  return (
    <Modal
      visible={state.tunerModalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleFinish}
    >
      <SafeAreaView style={styles.safeArea}>
        <KeyboardAvoidingView
          style={styles.flex}
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
        >
          {/* Header compacto */}
          <View style={styles.header}>
            <View style={styles.headerLeft}>
              <View style={styles.providerPill}>
                <Ionicons name="sparkles" size={11} color="#D8CEFF" />
                <Text style={styles.providerText}>
                  {isGeminiProvider ? 'Gemini AI' : 'Mock'}
                </Text>
              </View>
              <Text style={styles.headerTitle}>
                {state.onboardingCompleted ? 'Afinar perfil' : 'Calibra tu radar'}
              </Text>
            </View>

            <View style={styles.headerRight}>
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

          {/* Tabs internos: Semillas / Rondas */}
          <View style={styles.stepBar}>
            <Pressable
              onPress={() => setPhase('seeds')}
              style={[styles.stepPill, phase === 'seeds' && styles.stepPillActive]}
            >
              <Text
                style={[
                  styles.stepPillText,
                  phase === 'seeds' && styles.stepPillTextActive,
                ]}
              >
                1. Semillas ({stepIndex + 1}/{SEED_STEPS.length})
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                if (hasAnyCalibrationSeed) {
                  handleStartRounds();
                }
              }}
              style={[
                styles.stepPill,
                phase === 'rounds' && styles.stepPillActive,
                !hasAnyCalibrationSeed && styles.stepPillMuted,
              ]}
            >
              <Text
                style={[
                  styles.stepPillText,
                  phase === 'rounds' && styles.stepPillTextActive,
                ]}
              >
                {isUnlimited || mode !== 'affinity'
                  ? `2. Calibrar (R${activeRoundIndex + 1})`
                  : `2. Ronda ${state.tunerRoundIndex + 1}/${totalRounds}`}
              </Text>
            </Pressable>
          </View>

          {phase === 'seeds' ? (
            <>
              {/* Barra de progreso de los 5 pasos */}
              <View style={styles.progressRow}>
                {SEED_STEPS.map((s, idx) => (
                  <Pressable
                    key={s.kind === 'inputs' ? s.field : s.id}
                    onPress={() => {
                      setFocusedSlotIndex(null);
                      setAutocompleteItems([]);
                      setStepIndex(idx);
                    }}
                    style={[
                      styles.progressSegment,
                      idx <= stepIndex && styles.progressSegmentActive,
                    ]}
                  />
                ))}
              </View>

              <ScrollView
                contentContainerStyle={styles.seedScrollContent}
                keyboardShouldPersistTaps="always"
              >
                <Text style={styles.questionTitle}>{currentStep.title}</Text>

                {currentStep.kind === 'inputs' ? (
                  <View style={styles.rowsContainer}>
                    {SLOT_ROWS.map((rowIndices, rowIdx) => {
                      const showSuggestionsUnderRow =
                        rowIdx === activeRowIndex && autocompleteItems.length > 0;
                      return (
                        <View
                          key={`${currentStep.field}-row-${rowIdx}`}
                          style={styles.rowBlock}
                        >
                          <View style={styles.slotRow}>
                            {rowIndices.map((slotIdx) => {
                              const value = currentSlots[slotIdx] ?? '';
                              const isFocused = focusedSlotIndex === slotIdx;
                              const hasText = value.trim().length > 0;
                              return (
                                <View
                                  key={`${currentStep.field}-${slotIdx}`}
                                  style={[
                                    styles.slotWrapper,
                                    isFocused && styles.slotWrapperFocused,
                                    hasText &&
                                      !isFocused &&
                                      styles.slotWrapperFilled,
                                  ]}
                                >
                                  <TextInput
                                    ref={(node) => {
                                      inputRefs.current[slotIdx] = node;
                                    }}
                                    value={value}
                                    onChangeText={(text) =>
                                      updateSlotValue(
                                        currentStep.field,
                                        slotIdx,
                                        text
                                      )
                                    }
                                    onFocus={() => setFocusedSlotIndex(slotIdx)}
                                    placeholder={currentStep.placeholders[slotIdx]}
                                    placeholderTextColor={COLORS.textSubtle}
                                    style={styles.slotInput}
                                    returnKeyType={
                                      slotIdx < SLOTS_PER_QUESTION - 1
                                        ? 'next'
                                        : 'done'
                                    }
                                    onSubmitEditing={() => {
                                      if (slotIdx < SLOTS_PER_QUESTION - 1) {
                                        inputRefs.current[slotIdx + 1]?.focus();
                                      }
                                    }}
                                    autoCorrect={false}
                                  />
                                  {hasText && (
                                    <Pressable
                                      onPress={() =>
                                        updateSlotValue(
                                          currentStep.field,
                                          slotIdx,
                                          ''
                                        )
                                      }
                                      style={styles.clearSlotBtn}
                                      hitSlop={6}
                                    >
                                      <Ionicons
                                        name="close-circle"
                                        size={15}
                                        color={COLORS.textSubtle}
                                      />
                                    </Pressable>
                                  )}
                                </View>
                              );
                            })}
                          </View>

                          {/* Sugerencias justo debajo de la fila del input activo */}
                          {showSuggestionsUnderRow && (
                            <ScrollView
                              horizontal
                              showsHorizontalScrollIndicator={false}
                              keyboardShouldPersistTaps="always"
                              contentContainerStyle={styles.inlineAutocompleteRow}
                            >
                              {autocompleteItems.map((item) => (
                                <Pressable
                                  key={item}
                                  onPress={() => handleSelectAutocomplete(item)}
                                  style={({ pressed }) => [
                                    styles.autocompleteChip,
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  <Ionicons
                                    name="add-circle-outline"
                                    size={14}
                                    color="#D8CEFF"
                                  />
                                  <Text style={styles.autocompleteChipText}>
                                    {item}
                                  </Text>
                                </Pressable>
                              ))}
                            </ScrollView>
                          )}
                        </View>
                      );
                    })}
                  </View>
                ) : (
                  <View style={styles.vibesGrid}>
                    {state.onboardingSeedOptions.map((option) => {
                      const selected =
                        state.onboardingProfile.selectedVibes.includes(
                          option.label
                        );
                      return (
                        <Pressable
                          key={option.id}
                          onPress={() => toggleVibe(option.label)}
                          style={({ pressed }) => [
                            styles.vibeChip,
                            selected && styles.vibeChipSelected,
                            pressed && styles.pressed,
                          ]}
                        >
                          <Ionicons
                            name={
                              selected
                                ? 'checkmark-circle'
                                : 'pricetag-outline'
                            }
                            size={15}
                            color={selected ? '#FFFFFF' : COLORS.textMuted}
                          />
                          <Text
                            style={[
                              styles.vibeLabel,
                              selected && styles.vibeLabelSelected,
                            ]}
                          >
                            {option.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </ScrollView>

              <View style={styles.footer}>
                <Pressable
                  onPress={handlePrevSeedStep}
                  style={styles.secondaryBtn}
                >
                  <Text style={styles.secondaryBtnText}>
                    {stepIndex === 0 ? 'Saltar' : 'Atrás'}
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleNextSeedStep}
                  disabled={isLastSeedStep && !canStartRounds}
                  style={[
                    styles.primaryBtn,
                    isLastSeedStep &&
                      !canStartRounds &&
                      styles.primaryBtnDisabled,
                  ]}
                >
                  <Text style={styles.primaryBtnText}>
                    {isLastSeedStep
                      ? canStartRounds
                        ? 'Empezar calibración'
                        : 'Añade algún artista o escena'
                      : currentFilledCount > 0
                      ? `Siguiente (${currentFilledCount})`
                      : 'Omitir →'}
                  </Text>
                </Pressable>
              </View>
            </>
          ) : (
            <>
              {/* Selector de los 3 modos de calibración */}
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
                        size={14}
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

              {/* Resumen acumulado de votos */}
              <View style={styles.statsStrip}>
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.loveSoft }]}
                >
                  <Text style={[styles.statText, { color: COLORS.love }]}>
                    {profileCounts.love} love
                  </Text>
                </View>
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.likeSoft }]}
                >
                  <Text style={[styles.statText, { color: COLORS.like }]}>
                    {profileCounts.like} like
                  </Text>
                </View>
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.mutedSoft }]}
                >
                  <Text style={[styles.statText, { color: COLORS.muted }]}>
                    {profileCounts.muted} muted
                  </Text>
                </View>
              </View>

              <ScrollView
                ref={scrollRef}
                contentContainerStyle={styles.scrollContent}
              >
                {loadingBatch ? (
                  <View style={styles.loadingBox}>
                    <ActivityIndicator color={COLORS.accent} size="large" />
                    <Text style={styles.loadingText}>
                      {isGeminiProvider
                        ? mode === 'mixed'
                          ? 'Buscando artistas con señales mixtas y fronteras...'
                          : mode === 'noise'
                          ? 'Detectando posibles descartes para limpiar tu radar...'
                          : state.tunerRoundIndex === 0
                          ? 'Analizando tus respuestas y preparando 6 ramas...'
                          : 'Ajustando la siguiente tanda con tus votos...'
                        : 'Cargando tanda...'}
                    </Text>
                    {isGeminiProvider && (
                      <Text style={styles.loadingSubtext}>
                        Si la API está ocupada, reintentamos automáticamente.
                      </Text>
                    )}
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
                      Puedes cambiar a otro modo de calibración o pulsar Otra tanda.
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
                        artistsByNormName,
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
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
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
  stepBar: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.sm,
  },
  stepPill: {
    flex: 1,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
  },
  stepPillActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  stepPillMuted: {
    opacity: 0.45,
  },
  stepPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  stepPillTextActive: {
    color: '#E9E2FF',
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
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  modeBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  modeBtnText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  statsStrip: {
    flexDirection: 'row',
    gap: SPACING.xs,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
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
  seedScrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.xs,
    paddingBottom: 96,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xl,
  },
  questionTitle: {
    fontSize: 19,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 24,
    marginBottom: SPACING.md,
  },
  rowsContainer: {
    gap: SPACING.sm,
  },
  rowBlock: {
    gap: SPACING.xs,
  },
  slotRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  slotWrapper: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingLeft: SPACING.md,
    paddingRight: SPACING.xs,
    minHeight: 46,
  },
  slotWrapperFocused: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.surfaceElevated,
  },
  slotWrapperFilled: {
    borderColor: '#3B465E',
  },
  slotInput: {
    flex: 1,
    color: COLORS.text,
    fontSize: 14,
    paddingVertical: 10,
  },
  clearSlotBtn: {
    padding: 4,
  },
  inlineAutocompleteRow: {
    gap: SPACING.xs,
    paddingTop: 2,
    paddingBottom: 4,
  },
  autocompleteChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  autocompleteChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: '#EDE7FF',
  },
  vibesGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  vibeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  vibeChipSelected: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  vibeLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  vibeLabelSelected: {
    color: '#FFFFFF',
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
    lineHeight: 19,
    marginBottom: SPACING.lg,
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
    paddingHorizontal: 18,
    paddingVertical: 13,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    justifyContent: 'center',
  },
  secondaryBtnText: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  primaryBtn: {
    flex: 1,
    paddingVertical: 13,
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
