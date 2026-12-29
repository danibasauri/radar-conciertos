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
import { normalizeTag } from '../../scoring';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type {
  Artist,
  ArtistStatus,
  Event,
  TunerBatch,
  TunerLaunchMode,
  Venue,
} from '../../types';
import type {
  FestivalArtistCandidate,
  OnboardingFestivalSummary,
  UpcomingEventsByArtistKey,
} from '../../utils/festivalOnboarding';
import {
  ArtistPreviewButton,
  ArtistPreviewInlineBar,
} from '../ArtistPreviewControls';
import type { ToggleableArtistStatus } from '../ArtistQuickActions';
import { ArtistStatusBar } from '../ArtistStatusBar';
import { FestivalArtistList, FestivalGrid } from './FestivalArtistList';
import {
  resolveLiveArtist,
  TUNER_MODE_OPTIONS,
  tunerSharedStyles,
} from './tunerShared';

export interface TunerRoundsViewProps {
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  mode: TunerLaunchMode;
  onSelectMode: (mode: TunerLaunchMode) => void;
  isGeminiProvider: boolean;
  isUnlimited: boolean;
  isLastMockRound: boolean;
  tunerRoundIndex: number;
  totalRounds: number | null;
  loadingBatch: boolean;
  errorMessage: string | null;
  batch: TunerBatch | null;
  normalizedToastCount: number;
  explicitDislikedTagSet: Set<string>;
  // Festival mode state
  festivalQuery: string;
  onChangeFestivalQuery: (q: string) => void;
  filteredFestivals: OnboardingFestivalSummary[];
  exploredLikedFestivalIds: string[];
  activeFestival: OnboardingFestivalSummary | null;
  activeFestivalCandidates: FestivalArtistCandidate[];
  hideRatedInFestivalMode: boolean;
  onToggleHideRatedInFestivalMode: () => void;
  onOpenFestivalLineup: (festivalId: string, hideRated: boolean) => void;
  onClearActiveFestival: () => void;
  onLoadMoreFestivalArtists: () => void;
  // Catalog & actions
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  eventsById: Record<string, Event>;
  venuesById: Record<string, Venue>;
  todayKey: string;
  upcomingEventsIndex: UpcomingEventsByArtistKey;
  expandedEventsArtistId: string | null;
  onToggleExpandEvents: (artistId: string | null) => void;
  onToggleQuickArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  onRateArtist: (artist: Artist, status: ArtistStatus) => void;
  onToggleDislikedStyleTag: (tag: string) => void;
  onRetryBatch: () => void;
  onAnotherRound: () => void;
  onFinish: () => void;
}

export const TunerRoundsView: React.FC<TunerRoundsViewProps> = ({
  scrollRef,
  mode,
  onSelectMode,
  isGeminiProvider,
  isUnlimited,
  isLastMockRound,
  tunerRoundIndex,
  totalRounds,
  loadingBatch,
  errorMessage,
  batch,
  normalizedToastCount,
  explicitDislikedTagSet,
  festivalQuery,
  onChangeFestivalQuery,
  filteredFestivals,
  exploredLikedFestivalIds,
  activeFestival,
  activeFestivalCandidates,
  hideRatedInFestivalMode,
  onToggleHideRatedInFestivalMode,
  onOpenFestivalLineup,
  onClearActiveFestival,
  onLoadMoreFestivalArtists,
  artistsById,
  artistIdByNormName,
  eventsById,
  venuesById,
  todayKey,
  upcomingEventsIndex,
  expandedEventsArtistId,
  onToggleExpandEvents,
  onToggleQuickArtist,
  onRateArtist,
  onToggleDislikedStyleTag,
  onRetryBatch,
  onAnotherRound,
  onFinish,
}) => {
  return (
    <>
      {/* Selector de los 4 modos de calibración post-onboarding */}
      <View style={styles.modeBar}>
        {TUNER_MODE_OPTIONS.map((opt) => {
          const active = mode === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onSelectMode(opt.id)}
              style={({ pressed }) => [
                styles.modeBtn,
                active && {
                  backgroundColor: opt.softBg,
                  borderColor: opt.color,
                },
                pressed && tunerSharedStyles.pressed,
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
        contentContainerStyle={tunerSharedStyles.scrollContent}
        keyboardShouldPersistTaps="handled"
      >
        {mode === 'festivals' ? (
          activeFestival ? (
            <FestivalArtistList
              festival={activeFestival}
              candidates={activeFestivalCandidates}
              variant="rounds"
              artistsById={artistsById}
              artistIdByNormName={artistIdByNormName}
              eventsById={eventsById}
              venuesById={venuesById}
              todayKey={todayKey}
              upcomingEventsIndex={upcomingEventsIndex}
              expandedEventsArtistId={expandedEventsArtistId}
              onToggleExpandEvents={onToggleExpandEvents}
              onToggleArtist={onToggleQuickArtist}
              onLoadMore={onLoadMoreFestivalArtists}
              hideRated={hideRatedInFestivalMode}
              onToggleHideRated={onToggleHideRatedInFestivalMode}
              onChangeFestival={onClearActiveFestival}
            />
          ) : (
            <>
              <Text style={tunerSharedStyles.sectionHeading}>
                Calibrar por festival
              </Text>
              <Text style={tunerSharedStyles.sectionDesc}>
                Elige cualquier festival del archivo para valorar rápidamente
                sus artistas más relevantes (tanto afines como descartes).
              </Text>

              <View style={tunerSharedStyles.searchBar}>
                <Ionicons name="search" size={16} color={COLORS.textSubtle} />
                <TextInput
                  value={festivalQuery}
                  onChangeText={onChangeFestivalQuery}
                  placeholder="Buscar festival, ciudad o escena..."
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
                onSelectFestival={(id) =>
                  onOpenFestivalLineup(id, hideRatedInFestivalMode)
                }
                tone="positive"
              />
            </>
          )
        ) : loadingBatch ? (
          <View style={tunerSharedStyles.loadingBox}>
            <ActivityIndicator color={COLORS.accent} size="large" />
            <Text style={tunerSharedStyles.loadingText}>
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
            <Text style={styles.errorTitle}>No se pudo cargar esta tanda</Text>
            <Text style={styles.errorText}>{errorMessage}</Text>
            <Pressable onPress={onRetryBatch} style={styles.retryBtn}>
              <Ionicons name="refresh" size={15} color="#FFFFFF" />
              <Text style={styles.retryBtnText}>Reintentar</Text>
            </Pressable>
          </View>
        ) : !batch || batch.suggestions.length === 0 ? (
          <View style={tunerSharedStyles.loadingBox}>
            <Ionicons
              name="checkmark-done-circle-outline"
              size={34}
              color={COLORS.like}
            />
            <Text style={tunerSharedStyles.loadingText}>
              No quedan más candidatos nuevos en este modo por ahora.
            </Text>
            <Text style={tunerSharedStyles.loadingSubtext}>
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
                  Guardados {normalizedToastCount} artistas de tus semillas como
                  LOVE.
                </Text>
              </View>
            )}

            <Text style={tunerSharedStyles.sectionHeading}>{batch.title}</Text>
            <Text style={tunerSharedStyles.sectionDesc}>{batch.subtitle}</Text>

            {batch.suggestions.map((item) => {
              const liveArtist = resolveLiveArtist(
                artistsById,
                artistIdByNormName,
                item.artist
              );
              const currentStatus: ArtistStatus = liveArtist.status;
              const blockTagKey = item.suggestedBlockTag
                ? normalizeTag(item.suggestedBlockTag)
                : '';
              const isTagBlocked =
                Boolean(blockTagKey) && explicitDislikedTagSet.has(blockTagKey);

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
                      <Text style={styles.suggestionName} numberOfLines={1}>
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
                              mode === 'mixed' ? COLORS.wouldGo : COLORS.muted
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
                    <Text style={styles.suggestionReason}>{item.reason}</Text>
                  )}

                  {item.suggestedBlockTag &&
                    (mode === 'noise' || mode === 'mixed') && (
                      <Pressable
                        onPress={() =>
                          onToggleDislikedStyleTag(item.suggestedBlockTag!)
                        }
                        style={({ pressed }) => [
                          styles.blockTagChip,
                          isTagBlocked && styles.blockTagChipActive,
                          pressed && tunerSharedStyles.pressed,
                        ]}
                        accessibilityRole="button"
                        accessibilityState={{ selected: isTagBlocked }}
                      >
                        <Ionicons
                          name={
                            isTagBlocked ? 'checkmark-circle' : 'ban-outline'
                          }
                          size={13}
                          color={isTagBlocked ? COLORS.muted : COLORS.textMuted}
                        />
                        <Text
                          style={[
                            styles.blockTagChipText,
                            isTagBlocked && styles.blockTagChipTextActive,
                          ]}
                        >
                          {isTagBlocked
                            ? `#${blockTagKey} bloqueado en tu radar`
                            : `Bloquear subgénero #${blockTagKey}`}
                        </Text>
                      </Pressable>
                    )}

                  <ArtistPreviewInlineBar artistNames={item.artist.name} />

                  <ArtistStatusBar
                    compact
                    status={currentStatus}
                    onChange={(nextStatus) =>
                      onRateArtist(item.artist, nextStatus)
                    }
                  />
                </View>
              );
            })}
          </>
        )}
      </ScrollView>

      <View style={tunerSharedStyles.footer}>
        <Pressable onPress={onFinish} style={tunerSharedStyles.secondaryBtn}>
          <Text style={tunerSharedStyles.secondaryBtnText}>Terminar</Text>
        </Pressable>
        {mode === 'festivals' ? (
          <Pressable
            onPress={() => {
              if (activeFestival) {
                onClearActiveFestival();
              } else {
                onSelectMode('affinity');
              }
            }}
            style={tunerSharedStyles.primaryBtn}
          >
            <Text style={tunerSharedStyles.primaryBtnText}>
              {activeFestival ? 'Elegir otro festival' : 'Ir a Afinidad'}
            </Text>
          </Pressable>
        ) : (
          <Pressable
            onPress={onAnotherRound}
            disabled={loadingBatch}
            style={[
              tunerSharedStyles.primaryBtn,
              loadingBatch && tunerSharedStyles.primaryBtnDisabled,
            ]}
          >
            <Text style={tunerSharedStyles.primaryBtnText}>
              {isLastMockRound
                ? 'Finalizar y ver radar'
                : mode === 'mixed'
                ? 'Más dudas (+6)'
                : mode === 'noise'
                ? 'Limpiar más (+6)'
                : isUnlimited
                ? 'Otra tanda (+6)'
                : `Siguiente (${tunerRoundIndex + 2}/${totalRounds})`}
            </Text>
          </Pressable>
        )}
      </View>
    </>
  );
};

const styles = StyleSheet.create({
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
});
