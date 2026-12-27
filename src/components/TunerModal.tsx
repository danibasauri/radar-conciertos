import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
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
import { haversineDistanceKm } from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  ArtistStatus,
  OnboardingProfile,
  TunerBatch,
  TunerLiveIntentSignal,
  TunerRoundSummary,
} from '../types';
import {
  getLocalArtistSuggestions,
  getLocalDislikedSuggestions,
  getLocalFestivalSuggestions,
  mergeSuggestions,
  searchRemoteArtists,
} from '../utils/autocomplete';
import { confirmAction } from '../utils/confirm';
import { ArtistStatusBar } from './ArtistStatusBar';

type TunerPhase = 'seeds' | 'rounds';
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
  fallback: Artist
): Artist {
  if (artistsById[fallback.id]) {
    return artistsById[fallback.id];
  }
  const target = normalizeName(fallback.name);
  const byName = Object.values(artistsById).find(
    (a) => normalizeName(a.name) === target
  );
  return byName ?? fallback;
}

function hasPositiveSeedInput(profile: OnboardingProfile): boolean {
  return Boolean(
    profile.favoriteArtists.trim() ||
      profile.favoriteFestivals.trim() ||
      profile.dreamConcert.trim() ||
      profile.selectedVibes.length > 0
  );
}

export const TunerModal: React.FC = () => {
  const {
    state,
    adapters,
    rateTunerArtist,
    saveNormalizedSeedArtists,
    setOnboardingProfile,
    setTunerRoundIndex,
    closeTuner,
    completeOnboarding,
    resetUserOverrides,
  } = useAppState();

  const [phase, setPhase] = useState<TunerPhase>('seeds');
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

  const sessionSuggestedNamesRef = useRef<Set<string>>(new Set());
  const lastRoundSummaryRef = useRef<TunerRoundSummary | undefined>(undefined);
  const scrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(null);
  const inputRefs = useRef<Array<React.ComponentRef<typeof TextInput> | null>>([]);

  const totalRounds = adapters.tunerProvider.getTotalRounds();
  const isUnlimited = totalRounds === null;
  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';
  const currentStep = SEED_STEPS[stepIndex];
  const currentSlots =
    currentStep.kind === 'inputs' ? slotsByField[currentStep.field] : [];

  const catalogArtistNames = useMemo(
    () => Object.values(state.artistsById).map((a) => a.name),
    [state.artistsById]
  );

  const profileCounts = useMemo(() => {
    let love = 0;
    let like = 0;
    let muted = 0;
    for (const artist of Object.values(state.artistsById)) {
      if (artist.status === 'love') love += 1;
      else if (artist.status === 'like') like += 1;
      else if (artist.status === 'muted') muted += 1;
    }
    return { love, like, muted };
  }, [state.artistsById]);

  // Reset modal transient state when opened
  useEffect(() => {
    if (state.tunerModalVisible) {
      setPhase(state.onboardingCompleted ? 'rounds' : 'seeds');
      setStepIndex(0);
      setSlotsByField(profileToSlots(state.onboardingProfile));
      setFocusedSlotIndex(null);
      setAutocompleteItems([]);
      setErrorMessage(null);
      setNormalizedToastCount(0);
      sessionSuggestedNamesRef.current.clear();
      lastRoundSummaryRef.current = undefined;
    }
  }, [state.tunerModalVisible, state.onboardingCompleted]);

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

  // Load current round batch from TunerProvider
  useEffect(() => {
    if (!state.tunerModalVisible || phase !== 'rounds') return;
    let active = true;
    setLoadingBatch(true);
    setErrorMessage(null);
    setNormalizedToastCount(0);

    const allArtists = Object.values(state.artistsById);
    const ratedArtists = allArtists
      .filter((a) => a.status !== 'neutral')
      .map((a) => ({
        artistId: a.id,
        name: a.name,
        status: a.status,
        tags: a.tags,
      }));

    const liveIntentSignals: TunerLiveIntentSignal[] = [];
    for (const event of Object.values(state.eventsById)) {
      if (event.intent !== 'interested') continue;
      const venue = state.venuesById[event.venueId];
      const distanceKm = venue
        ? haversineDistanceKm(state.homeLocation, venue)
        : undefined;
      for (const entry of event.lineup.slice(0, 3)) {
        const artist = state.artistsById[entry.artistId];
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
        ...sessionSuggestedNamesRef.current,
      ])
    );

    adapters.tunerProvider
      .getBatch({
        roundIndex: state.tunerRoundIndex,
        selectedSeeds: state.selectedSeeds,
        onboardingProfile: state.onboardingProfile,
        ratedArtists,
        excludedArtistIds: [],
        liveIntentSignals,
        knownArtistNames,
        recentRoundSummary: lastRoundSummaryRef.current,
      })
      .then((result) => {
        if (!active) return;
        for (const suggestion of result.suggestions) {
          sessionSuggestedNamesRef.current.add(suggestion.artist.name);
        }
        if (result.normalizedSeedArtists && result.normalizedSeedArtists.length > 0) {
          saveNormalizedSeedArtists(result.normalizedSeedArtists);
          setNormalizedToastCount(result.normalizedSeedArtists.length);
        }
        setBatch(result);
        setLoadingBatch(false);
        scrollRef.current?.scrollTo({ y: 0, animated: false });
      })
      .catch((error: unknown) => {
        if (!active) return;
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
    state.tunerRoundIndex,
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
    setOnboardingProfile({
      ...state.onboardingProfile,
      [field]: slotsToString(nextSlots),
    });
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
    const current = state.onboardingProfile.selectedVibes;
    const exists = current.includes(label);
    const nextVibes = exists
      ? current.filter((item) => item !== label)
      : [...current, label];
    setOnboardingProfile({
      ...state.onboardingProfile,
      selectedVibes: nextVibes,
    });
  };

  const handleStartRounds = () => {
    lastRoundSummaryRef.current = undefined;
    setFocusedSlotIndex(null);
    setAutocompleteItems([]);
    if (state.tunerRoundIndex !== 0 && !state.onboardingCompleted) {
      setTunerRoundIndex(0);
    }
    setPhase('rounds');
  };

  const handleNextSeedStep = () => {
    setFocusedSlotIndex(null);
    setAutocompleteItems([]);
    if (stepIndex + 1 < SEED_STEPS.length) {
      setStepIndex((idx) => idx + 1);
      return;
    }
    handleStartRounds();
  };

  const handlePrevSeedStep = () => {
    setFocusedSlotIndex(null);
    setAutocompleteItems([]);
    if (stepIndex > 0) {
      setStepIndex((idx) => idx - 1);
    } else {
      handleFinish();
    }
  };

  const handleAnotherRound = () => {
    if (batch) {
      const summary: TunerRoundSummary = {
        loveNames: [],
        likeNames: [],
        mutedNames: [],
        neutralNames: [],
      };
      for (const suggestion of batch.suggestions) {
        const live = resolveLiveArtist(state.artistsById, suggestion.artist);
        if (live.status === 'love') summary.loveNames.push(live.name);
        else if (live.status === 'like') summary.likeNames.push(live.name);
        else if (live.status === 'muted') summary.mutedNames.push(live.name);
        else summary.neutralNames.push(live.name);
      }
      lastRoundSummaryRef.current = summary;
    }

    if (totalRounds !== null && state.tunerRoundIndex + 1 >= totalRounds) {
      setTunerRoundIndex(0);
      completeOnboarding();
      return;
    }

    setTunerRoundIndex(state.tunerRoundIndex + 1);
  };

  const handleFinish = () => {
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
        sessionSuggestedNamesRef.current.clear();
        lastRoundSummaryRef.current = undefined;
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

  const canStartRounds = hasPositiveSeedInput(state.onboardingProfile);
  const currentFilledCount =
    currentStep.kind === 'inputs'
      ? currentSlots.filter((v) => v.trim()).length
      : state.onboardingProfile.selectedVibes.length;
  const isLastSeedStep = stepIndex === SEED_STEPS.length - 1;
  const isLastMockRound =
    totalRounds !== null && state.tunerRoundIndex + 1 >= totalRounds;
  const activeRowIndex =
    focusedSlotIndex !== null ? Math.floor(focusedSlotIndex / 2) : -1;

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
                if (
                  canStartRounds ||
                  profileCounts.love + profileCounts.like > 0
                ) {
                  handleStartRounds();
                }
              }}
              style={[
                styles.stepPill,
                phase === 'rounds' && styles.stepPillActive,
                !canStartRounds &&
                  profileCounts.love + profileCounts.like === 0 &&
                  styles.stepPillMuted,
              ]}
            >
              <Text
                style={[
                  styles.stepPillText,
                  phase === 'rounds' && styles.stepPillTextActive,
                ]}
              >
                {isUnlimited
                  ? `2. Ronda ${state.tunerRoundIndex + 1}`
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
                        ? state.tunerRoundIndex === 0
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
                ) : !batch ? (
                  <View style={styles.loadingBox}>
                    <Text style={styles.loadingText}>
                      Sin datos en esta tanda.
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
                        item.artist
                      );
                      const currentStatus: ArtistStatus = liveArtist.status;

                      return (
                        <View key={item.artist.id} style={styles.suggestionCard}>
                          <View style={styles.suggestionTop}>
                            <Text style={styles.suggestionName}>
                              {item.artist.name}
                            </Text>
                            <Text style={styles.suggestionTags}>
                              {item.artist.tags.slice(0, 4).join(' · ')}
                            </Text>
                          </View>
                          <Text style={styles.suggestionReason}>
                            {item.reason}
                          </Text>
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
  suggestionTop: {
    gap: 2,
  },
  suggestionName: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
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
