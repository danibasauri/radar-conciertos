import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist, Event, Venue } from '../../types';
import type {
  FestivalArtistCandidate,
  FinalVerificationRoundResult,
  OnboardingFestivalSummary,
  OppositeFestivalSuggestion,
  UpcomingEventsByArtistKey,
} from '../../utils/festivalOnboarding';
import type { ToggleableArtistStatus } from '../ArtistQuickActions';
import {
  CompactArtistRow,
  FestivalArtistList,
  FestivalGrid,
} from './FestivalArtistList';
import { type OnboardingStage, tunerSharedStyles } from './tunerShared';

export interface FestivalOnboardingFlowProps {
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  onboardingStage: OnboardingStage;
  onboardingProgressStep: number;
  festivalQuery: string;
  onChangeFestivalQuery: (q: string) => void;
  allFestivals: OnboardingFestivalSummary[];
  filteredFestivals: OnboardingFestivalSummary[];
  exploredLikedFestivalIds: string[];
  exploredOppositeFestivalIds: string[];
  oppositeSuggestions: OppositeFestivalSuggestion[];
  activeFestival: OnboardingFestivalSummary | null;
  activeFestivalCandidates: FestivalArtistCandidate[];
  computingFinalCheck: boolean;
  finalCheckData: FinalVerificationRoundResult | null;
  totalRated: number;
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  eventsById: Record<string, Event>;
  venuesById: Record<string, Venue>;
  todayKey: string;
  upcomingEventsIndex: UpcomingEventsByArtistKey;
  expandedEventsArtistId: string | null;
  onToggleExpandEvents: (artistId: string | null) => void;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  onOpenFestivalLineup: (
    festivalId: string,
    targetStage?: 'rate_liked' | 'rate_opposite'
  ) => void;
  onLoadMoreFestivalArtists: () => void;
  onSetStage: (stage: OnboardingStage) => void;
  onComputeFinalCheck: () => void;
  onFinish: () => void;
  onStopAudio: () => void;
}

export const FestivalOnboardingFlow: React.FC<FestivalOnboardingFlowProps> = ({
  scrollRef,
  onboardingStage,
  onboardingProgressStep,
  festivalQuery,
  onChangeFestivalQuery,
  allFestivals,
  filteredFestivals,
  exploredLikedFestivalIds,
  exploredOppositeFestivalIds,
  oppositeSuggestions,
  activeFestival,
  activeFestivalCandidates,
  computingFinalCheck,
  finalCheckData,
  totalRated,
  artistsById,
  artistIdByNormName,
  eventsById,
  venuesById,
  todayKey,
  upcomingEventsIndex,
  expandedEventsArtistId,
  onToggleExpandEvents,
  onToggleArtist,
  onOpenFestivalLineup,
  onLoadMoreFestivalArtists,
  onSetStage,
  onComputeFinalCheck,
  onFinish,
  onStopAudio,
}) => {
  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  return (
    <>
      {/* Barra de progreso de 4 fases */}
      <View style={styles.progressRow}>
        {[1, 2, 3, 4].map((stepNum) => (
          <View
            key={stepNum}
            style={[
              styles.progressSegment,
              stepNum <= onboardingProgressStep && styles.progressSegmentActive,
            ]}
          />
        ))}
      </View>

      <ScrollView
        ref={scrollRef}
        contentContainerStyle={tunerSharedStyles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {onboardingStage === 'pick_liked' && (
          <>
            <Text style={tunerSharedStyles.questionTitle}>
              ¿A qué festivales has ido o te encajan sus carteles?
            </Text>
            <Text style={tunerSharedStyles.sectionDesc}>
              Elige uno para ver sus artistas clave y marcar rápido con 👍/❤️ (o
              👎 si alguno no te va). Luego puedes repetir con 2 o 3 festivales.
            </Text>

            <View style={tunerSharedStyles.searchBar}>
              <Ionicons name="search" size={16} color={COLORS.textSubtle} />
              <TextInput
                value={festivalQuery}
                onChangeText={onChangeFestivalQuery}
                placeholder="Buscar festival, ciudad o estilo..."
                placeholderTextColor={COLORS.textSubtle}
                style={tunerSharedStyles.searchInput}
                autoCorrect={false}
              />
              {festivalQuery.length > 0 && (
                <Pressable
                  onPress={() => onChangeFestivalQuery('')}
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

            <FestivalGrid
              festivals={filteredFestivals}
              exploredIds={exploredLikedFestivalIds}
              onSelectFestival={(id) => onOpenFestivalLineup(id, 'rate_liked')}
              tone="positive"
            />
          </>
        )}

        {(onboardingStage === 'rate_liked' ||
          onboardingStage === 'rate_opposite') &&
          activeFestival && (
            <FestivalArtistList
              festival={activeFestival}
              candidates={activeFestivalCandidates}
              variant={
                onboardingStage === 'rate_opposite'
                  ? 'onboarding_opposite'
                  : 'onboarding_liked'
              }
              artistsById={artistsById}
              artistIdByNormName={artistIdByNormName}
              eventsById={eventsById}
              venuesById={venuesById}
              todayKey={todayKey}
              upcomingEventsIndex={upcomingEventsIndex}
              expandedEventsArtistId={expandedEventsArtistId}
              onToggleExpandEvents={onToggleExpandEvents}
              onToggleArtist={onToggleArtist}
              onLoadMore={onLoadMoreFestivalArtists}
            />
          )}

        {onboardingStage === 'pick_opposite' && (
          <>
            <Text style={tunerSharedStyles.questionTitle}>
              Ahora lo contrario: ¿qué festivales NO son para ti?
            </Text>
            <Text style={tunerSharedStyles.sectionDesc}>
              Elige alguno que choque con tu rollo para marcar rápido lo que
              quieres fuera del Radar (y rescatar con 👍 si alguno se salva).
            </Text>

            {oppositeSuggestions.length > 0 && (
              <View style={styles.oppositeSection}>
                <Text style={tunerSharedStyles.subSectionLabel}>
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
                        onOpenFestivalLineup(item.festival.id, 'rate_opposite')
                      }
                      style={({ pressed }) => [
                        styles.oppositeCard,
                        explored && styles.oppositeCardExplored,
                        pressed && tunerSharedStyles.pressed,
                      ]}
                    >
                      <View style={styles.oppositeCardInfo}>
                        <View style={styles.oppositeCardHeader}>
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

            <Text style={tunerSharedStyles.subSectionLabel}>
              O elige cualquier otro festival
            </Text>
            <FestivalGrid
              festivals={allFestivals.filter(
                (f) => !exploredLikedFestivalIds.includes(f.id)
              )}
              exploredIds={exploredOppositeFestivalIds}
              onSelectFestival={(id) =>
                onOpenFestivalLineup(id, 'rate_opposite')
              }
              tone="opposite"
            />
          </>
        )}

        {onboardingStage === 'final_check' && computingFinalCheck && (
          <View style={tunerSharedStyles.loadingBox}>
            <ActivityIndicator color={COLORS.accent} size="large" />
            <Text style={tunerSharedStyles.loadingText}>
              Analizando tu grafo y preparando tu prueba de Radar...
            </Text>
            <Text style={tunerSharedStyles.loadingSubtext}>
              Cruzando artistas similares, carteles y tu agenda local
            </Text>
          </View>
        )}

        {onboardingStage === 'final_check' &&
          !computingFinalCheck &&
          finalCheckData && (
            <>
              <Text style={tunerSharedStyles.questionTitle}>
                Tu primera prueba de Radar
              </Text>
              <Text style={tunerSharedStyles.sectionDesc}>
                Con lo que acabas de marcar ya hemos conectado tu grafo.
                Confirma o corrige estos últimos casos y cerramos el
                entrenamiento.
              </Text>

              <View style={styles.finalBlock}>
                <View style={styles.finalBlockHeader}>
                  <Ionicons name="sparkles" size={15} color={COLORS.going} />
                  <Text style={styles.finalBlockTitlePositive}>
                    Creemos que te encajarán
                  </Text>
                </View>
                {finalCheckData.affinities.length === 0 ? (
                  <Text style={styles.emptySmallText}>
                    Marca algún 👍 o ❤️ más para sacar afines claros del grafo.
                  </Text>
                ) : (
                  <View style={tunerSharedStyles.compactList}>
                    {finalCheckData.affinities.map((item) => (
                      <CompactArtistRow
                        key={item.artist.id}
                        artist={item.artist}
                        metaLine={item.reason}
                        badgeText={item.contextBadge}
                        badgeTone="positive"
                        artistsById={artistsById}
                        artistIdByNormName={artistIdByNormName}
                        eventsById={eventsById}
                        venuesById={venuesById}
                        todayKey={todayKey}
                        upcomingEventsIndex={upcomingEventsIndex}
                        expandedEventsArtistId={expandedEventsArtistId}
                        onToggleExpandEvents={onToggleExpandEvents}
                        onToggleArtist={onToggleArtist}
                      />
                    ))}
                  </View>
                )}
              </View>

              <View style={styles.finalBlock}>
                <View style={styles.finalBlockHeader}>
                  <Ionicons name="ban-outline" size={15} color={COLORS.muted} />
                  <Text style={styles.finalBlockTitleNegative}>
                    Creemos que esto te sobra
                  </Text>
                </View>
                {finalCheckData.antiAffinities.length === 0 ? (
                  <Text style={styles.emptySmallText}>
                    Aún no hemos detectado ruido claro en tu agenda local.
                  </Text>
                ) : (
                  <View style={tunerSharedStyles.compactList}>
                    {finalCheckData.antiAffinities.map((item) => (
                      <CompactArtistRow
                        key={item.artist.id}
                        artist={item.artist}
                        metaLine={item.negativeSignal ?? item.reason}
                        badgeText={item.contextBadge}
                        badgeTone="negative"
                        artistsById={artistsById}
                        artistIdByNormName={artistIdByNormName}
                        eventsById={eventsById}
                        venuesById={venuesById}
                        todayKey={todayKey}
                        upcomingEventsIndex={upcomingEventsIndex}
                        expandedEventsArtistId={expandedEventsArtistId}
                        onToggleExpandEvents={onToggleExpandEvents}
                        onToggleArtist={onToggleArtist}
                      />
                    ))}
                  </View>
                )}
              </View>

              <Pressable
                onPress={onComputeFinalCheck}
                style={({ pressed }) => [
                  tunerSharedStyles.loadMoreBtn,
                  pressed && tunerSharedStyles.pressed,
                ]}
              >
                <Ionicons name="refresh-outline" size={15} color="#D8CEFF" />
                <Text style={tunerSharedStyles.loadMoreBtnText}>
                  Recalcular prueba con mis nuevos votos
                </Text>
              </Pressable>
            </>
          )}
      </ScrollView>

      {/* Footer contextual del onboarding */}
      <View style={tunerSharedStyles.footer}>
        {onboardingStage === 'pick_liked' && (
          <>
            <Pressable
              onPress={onFinish}
              style={tunerSharedStyles.secondaryBtn}
            >
              <Text style={tunerSharedStyles.secondaryBtnText}>Saltar</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                onChangeFestivalQuery('');
                onSetStage('pick_opposite');
                scrollToTop();
              }}
              disabled={
                exploredLikedFestivalIds.length === 0 && totalRated === 0
              }
              style={[
                tunerSharedStyles.primaryBtn,
                exploredLikedFestivalIds.length === 0 &&
                  totalRated === 0 &&
                  tunerSharedStyles.primaryBtnDisabled,
              ]}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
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
                onStopAudio();
                onChangeFestivalQuery('');
                onSetStage('pick_liked');
                scrollToTop();
              }}
              style={tunerSharedStyles.secondaryBtn}
            >
              <Text style={tunerSharedStyles.secondaryBtnText}>
                + Otro festival
              </Text>
            </Pressable>
            <Pressable
              onPress={() => {
                onStopAudio();
                onChangeFestivalQuery('');
                onSetStage('pick_opposite');
                scrollToTop();
              }}
              style={tunerSharedStyles.primaryBtn}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                Siguiente: anti-ruido →
              </Text>
            </Pressable>
          </>
        )}

        {onboardingStage === 'pick_opposite' && (
          <>
            <Pressable
              onPress={() => {
                onSetStage('pick_liked');
                scrollToTop();
              }}
              style={tunerSharedStyles.secondaryBtn}
            >
              <Text style={tunerSharedStyles.secondaryBtnText}>Atrás</Text>
            </Pressable>
            <Pressable
              onPress={onComputeFinalCheck}
              style={tunerSharedStyles.primaryBtn}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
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
                onStopAudio();
                onSetStage('pick_opposite');
                scrollToTop();
              }}
              style={tunerSharedStyles.secondaryBtn}
            >
              <Text style={tunerSharedStyles.secondaryBtnText}>
                + Otro opuesto
              </Text>
            </Pressable>
            <Pressable
              onPress={onComputeFinalCheck}
              style={tunerSharedStyles.primaryBtn}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                Ronda final →
              </Text>
            </Pressable>
          </>
        )}

        {onboardingStage === 'final_check' && (
          <>
            <Pressable
              onPress={() => {
                onStopAudio();
                onSetStage('pick_liked');
                scrollToTop();
              }}
              style={tunerSharedStyles.secondaryBtn}
            >
              <Text style={tunerSharedStyles.secondaryBtnText}>
                + Festivales
              </Text>
            </Pressable>
            <Pressable
              onPress={onFinish}
              style={tunerSharedStyles.primaryBtn}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                ¡Listo! Abrir mi Radar
              </Text>
            </Pressable>
          </>
        )}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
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
  oppositeCardHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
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
});
