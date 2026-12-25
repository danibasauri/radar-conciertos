import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAppState } from '../state/AppStateContext';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus, TunerBatch } from '../types';
import { ArtistStatusBar } from './ArtistStatusBar';

type TunerStep = 'seeds' | 'rounds';

export const TunerModal: React.FC = () => {
  const {
    state,
    adapters,
    rateTunerArtist,
    setSelectedSeeds,
    setTunerRoundIndex,
    closeTuner,
    completeOnboarding,
  } = useAppState();

  const [step, setStep] = useState<TunerStep>('seeds');
  const [batch, setBatch] = useState<TunerBatch | null>(null);
  const [loadingBatch, setLoadingBatch] = useState(false);

  const totalRounds = adapters.tunerProvider.getTotalRounds();

  // Reset step when modal opens
  useEffect(() => {
    if (state.tunerModalVisible) {
      setStep(state.onboardingCompleted ? 'rounds' : 'seeds');
    }
  }, [state.tunerModalVisible, state.onboardingCompleted]);

  // Load current round batch from TunerProvider
  useEffect(() => {
    if (!state.tunerModalVisible || step !== 'rounds') return;
    let active = true;
    setLoadingBatch(true);

    const ratedArtists = Object.values(state.artistsById)
      .filter((a) => a.status !== 'neutral')
      .map((a) => ({
        artistId: a.id,
        name: a.name,
        status: a.status,
        tags: a.tags,
      }));

    adapters.tunerProvider
      .getBatch({
        roundIndex: state.tunerRoundIndex,
        selectedSeeds: state.selectedSeeds,
        ratedArtists,
        excludedArtistIds: [],
      })
      .then((result) => {
        if (active) {
          setBatch(result);
          setLoadingBatch(false);
        }
      })
      .catch(() => {
        if (active) {
          setLoadingBatch(false);
        }
      });

    return () => {
      active = false;
    };
  }, [
    state.tunerModalVisible,
    step,
    state.tunerRoundIndex,
    state.selectedSeeds,
    adapters.tunerProvider,
  ]);

  const toggleSeed = (label: string) => {
    const exists = state.selectedSeeds.includes(label);
    if (exists) {
      setSelectedSeeds(state.selectedSeeds.filter((s) => s !== label));
      return;
    }
    if (state.selectedSeeds.length >= 5) {
      return;
    }
    setSelectedSeeds([...state.selectedSeeds, label]);
  };

  const handleStartRounds = () => {
    // Promote any selected seed artist to `love` if currently neutral
    for (const option of state.onboardingSeedOptions) {
      if (
        option.kind === 'artist' &&
        option.artistId &&
        state.selectedSeeds.includes(option.label)
      ) {
        const artist = state.artistsById[option.artistId];
        if (artist && artist.status === 'neutral') {
          rateTunerArtist(artist, 'love');
        }
      }
    }
    setStep('rounds');
  };

  const handleNextRound = () => {
    if (state.tunerRoundIndex + 1 < totalRounds) {
      setTunerRoundIndex(state.tunerRoundIndex + 1);
    } else {
      setTunerRoundIndex(0);
      completeOnboarding();
    }
  };

  const handlePrevRound = () => {
    if (state.tunerRoundIndex > 0) {
      setTunerRoundIndex(state.tunerRoundIndex - 1);
    } else {
      setStep('seeds');
    }
  };

  const handleDismiss = () => {
    if (!state.onboardingCompleted) {
      completeOnboarding();
    } else {
      closeTuner();
    }
  };

  const canProceedSeeds = state.selectedSeeds.length >= 3;

  return (
    <Modal
      visible={state.tunerModalVisible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={handleDismiss}
    >
      <SafeAreaView style={styles.safeArea}>
        {/* Header */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <View style={styles.providerPill}>
              <Ionicons name="sparkles" size={12} color="#D8CEFF" />
              <Text style={styles.providerText}>
                {adapters.tunerProvider.providerId === 'mock'
                  ? 'Afinador Mock (3 tandas)'
                  : 'Gemini AI'}
              </Text>
            </View>
            <Text style={styles.headerTitle}>
              {state.onboardingCompleted ? 'Afinar perfil' : 'Calibra tu radar'}
            </Text>
          </View>
          <Pressable
            onPress={handleDismiss}
            style={styles.closeBtn}
            accessibilityLabel="Cerrar afinador"
          >
            <Ionicons name="close" size={22} color={COLORS.textMuted} />
          </Pressable>
        </View>

        {/* Tabs internos: Semillas / Rondas */}
        <View style={styles.stepBar}>
          <Pressable
            onPress={() => setStep('seeds')}
            style={[styles.stepPill, step === 'seeds' && styles.stepPillActive]}
          >
            <Text
              style={[
                styles.stepPillText,
                step === 'seeds' && styles.stepPillTextActive,
              ]}
            >
              1. Semillas ({state.selectedSeeds.length}/5)
            </Text>
          </Pressable>
          <Pressable
            onPress={() => setStep('rounds')}
            style={[styles.stepPill, step === 'rounds' && styles.stepPillActive]}
          >
            <Text
              style={[
                styles.stepPillText,
                step === 'rounds' && styles.stepPillTextActive,
              ]}
            >
              2. Rondas ({state.tunerRoundIndex + 1}/{totalRounds})
            </Text>
          </Pressable>
        </View>

        {step === 'seeds' ? (
          <>
            <ScrollView contentContainerStyle={styles.scrollContent}>
              <Text style={styles.sectionHeading}>
                Elige entre 3 y 5 artistas o escenas ancla
              </Text>
              <Text style={styles.sectionDesc}>
                Las usaremos para arrancar las rondas de calibración y priorizar tu
                feed local, giras europeas y festivales.
              </Text>

              <View style={styles.seedGrid}>
                {state.onboardingSeedOptions.map((option) => {
                  const selected = state.selectedSeeds.includes(option.label);
                  return (
                    <Pressable
                      key={option.id}
                      onPress={() => toggleSeed(option.label)}
                      style={[
                        styles.seedChip,
                        selected && styles.seedChipSelected,
                      ]}
                    >
                      <Ionicons
                        name={
                          option.kind === 'artist'
                            ? 'musical-notes-outline'
                            : 'pricetag-outline'
                        }
                        size={14}
                        color={selected ? '#E9E2FF' : COLORS.textMuted}
                      />
                      <Text
                        style={[
                          styles.seedLabel,
                          selected && styles.seedLabelSelected,
                        ]}
                      >
                        {option.label}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </ScrollView>

            <View style={styles.footer}>
              <Pressable onPress={handleDismiss} style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>Saltar</Text>
              </Pressable>
              <Pressable
                onPress={handleStartRounds}
                disabled={!canProceedSeeds}
                style={[
                  styles.primaryBtn,
                  !canProceedSeeds && styles.primaryBtnDisabled,
                ]}
              >
                <Text style={styles.primaryBtnText}>
                  {canProceedSeeds
                    ? 'Empezar rondas'
                    : `Elige ${3 - state.selectedSeeds.length} más`}
                </Text>
              </Pressable>
            </View>
          </>
        ) : (
          <>
            <ScrollView contentContainerStyle={styles.scrollContent}>
              {loadingBatch || !batch ? (
                <View style={styles.loadingBox}>
                  <ActivityIndicator color={COLORS.accent} />
                  <Text style={styles.loadingText}>Cargando tanda...</Text>
                </View>
              ) : (
                <>
                  <Text style={styles.sectionHeading}>{batch.title}</Text>
                  <Text style={styles.sectionDesc}>{batch.subtitle}</Text>

                  {batch.suggestions.map((item) => {
                    const liveArtist =
                      state.artistsById[item.artist.id] ?? item.artist;
                    const currentStatus: ArtistStatus = liveArtist.status;

                    return (
                      <View key={item.artist.id} style={styles.suggestionCard}>
                        <View style={styles.suggestionTop}>
                          <Text style={styles.suggestionName}>
                            {item.artist.name}
                          </Text>
                          <Text style={styles.suggestionTags}>
                            {item.artist.tags.slice(0, 3).join(' · ')}
                          </Text>
                        </View>
                        <Text style={styles.suggestionReason}>{item.reason}</Text>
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
              <Pressable onPress={handlePrevRound} style={styles.secondaryBtn}>
                <Text style={styles.secondaryBtnText}>
                  {state.tunerRoundIndex === 0 ? 'Semillas' : 'Anterior'}
                </Text>
              </Pressable>
              <Pressable onPress={handleNextRound} style={styles.primaryBtn}>
                <Text style={styles.primaryBtnText}>
                  {state.tunerRoundIndex + 1 < totalRounds
                    ? `Siguiente (${state.tunerRoundIndex + 2}/${totalRounds})`
                    : 'Finalizar y ver radar'}
                </Text>
              </Pressable>
            </View>
          </>
        )}
      </SafeAreaView>
    </Modal>
  );
};

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.lg,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  headerLeft: {
    gap: 6,
  },
  providerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    backgroundColor: COLORS.accentSoft,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 3,
  },
  providerText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  headerTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: COLORS.text,
  },
  closeBtn: {
    padding: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
  },
  stepBar: {
    flexDirection: 'row',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.lg,
    paddingVertical: SPACING.md,
  },
  stepPill: {
    flex: 1,
    paddingVertical: 8,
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
  stepPillText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  stepPillTextActive: {
    color: '#E9E2FF',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.xl,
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
  seedGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: SPACING.sm,
  },
  seedChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  seedChipSelected: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  seedLabel: {
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  seedLabelSelected: {
    color: '#FFFFFF',
  },
  loadingBox: {
    paddingVertical: 48,
    alignItems: 'center',
    gap: SPACING.sm,
  },
  loadingText: {
    color: COLORS.textMuted,
    fontSize: 13,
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
});
