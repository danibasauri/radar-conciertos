import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { LearnedTagItem, LearnedTagsProfile } from '../../state/selectors';
import { useAffinityPalette } from '../../state/paletteState';
import {
  COLORS,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../../theme';
import type { TagPreferenceOverride, Venue } from '../../types';
import type { RadarLevelInfo } from '../../utils/radarLevel';
import type { ArtistTab } from './ProfileArtistsTab';
import { profileSharedStyles } from './profileSharedStyles';

export interface ProfileRadarStats {
  idol: number;
  love: number;
  like: number;
  muted: number;
  interested: number;
  attended: number;
}

export interface ProfileTastesTabProps {
  radarLevel: RadarLevelInfo;
  stats: ProfileRadarStats;
  learnedTags: LearnedTagsProfile;
  favoriteVenues?: Venue[];
  bottomPadding: number;
  onOpenPortraitModal: () => void;
  onOpenArtists: (initialTab?: ArtistTab) => void;
  onOpenVenue?: (venueId: string) => void;
  onSetTagOverride: (tag: string, override: TagPreferenceOverride | null) => void;
}

type SelectedTagBucket = 'positive' | 'muted' | 'ignored';

export const ProfileTastesTab: React.FC<ProfileTastesTabProps> = ({
  radarLevel,
  stats,
  learnedTags,
  favoriteVenues = [],
  bottomPadding,
  onOpenPortraitModal,
  onOpenArtists,
  onOpenVenue,
  onSetTagOverride,
}) => {
  const { thermal } = useAffinityPalette();
  const [selectedTag, setSelectedTag] = useState<{
    bucket: SelectedTagBucket;
    item: LearnedTagItem;
  } | null>(null);

  const handleToggleSelectTag = (
    bucket: SelectedTagBucket,
    item: LearnedTagItem
  ) => {
    setSelectedTag((prev) =>
      prev && prev.item.key === item.key && prev.bucket === bucket
        ? null
        : { bucket, item }
    );
  };

  const handleApplyTagOverride = (
    tagKey: string,
    override: TagPreferenceOverride | null
  ) => {
    onSetTagOverride(tagKey, override);
    setSelectedTag(null);
  };

  const totalRated = stats.idol + stats.love + stats.like + stats.muted;

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: bottomPadding },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* 1. Tu Retrato Musical + Distribución de señales (tocable hacia Mis Artistas) */}
      <View style={styles.card}>
        <View style={styles.portraitHeader}>
          <View style={profileSharedStyles.radarLevelPill}>
            <Text style={profileSharedStyles.radarLevelPillText}>
              NV. {radarLevel.level}/{radarLevel.maxLevel}
            </Text>
          </View>
          <Text style={styles.portraitIdentityTitle} numberOfLines={1}>
            {radarLevel.title.toUpperCase()}
          </Text>
        </View>

        <View style={styles.progressTrack}>
          <View
            style={[
              styles.progressFill,
              { width: `${Math.round(radarLevel.progress * 100)}%` },
            ]}
          />
        </View>

        {/* Métricas tocables en Barlow Condensed -> abre Mis Artistas en ese nivel */}
        <View style={styles.metricsGrid}>
          <Pressable
            onPress={() => onOpenArtists('idol')}
            style={({ pressed }) => [
              styles.metricCell,
              pressed && profileSharedStyles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Ver ${stats.idol} artistas en Obsesión`}
          >
            <Text style={[styles.metricValue, { color: thermal.peak.solid }]}>
              {stats.idol}
            </Text>
            <Text style={styles.metricLabel} numberOfLines={1}>
              OBSESIÓN
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onOpenArtists('love')}
            style={({ pressed }) => [
              styles.metricCell,
              pressed && profileSharedStyles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Ver ${stats.love} artistas en Me flipa`}
          >
            <Text style={[styles.metricValue, { color: thermal.hot.solid }]}>
              {stats.love}
            </Text>
            <Text style={styles.metricLabel} numberOfLines={1}>
              ME FLIPA
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onOpenArtists('like')}
            style={({ pressed }) => [
              styles.metricCell,
              pressed && profileSharedStyles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Ver ${stats.like} artistas en Me va`}
          >
            <Text style={[styles.metricValue, { color: thermal.warm.solid }]}>
              {stats.like}
            </Text>
            <Text style={styles.metricLabel} numberOfLines={1}>
              ME VA
            </Text>
          </Pressable>
          <Pressable
            onPress={() => onOpenArtists('muted')}
            style={({ pressed }) => [
              styles.metricCell,
              styles.metricCellLast,
              pressed && profileSharedStyles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Ver ${stats.muted} artistas en OFF`}
          >
            <Text
              style={[styles.metricValue, { color: COLORS.discardFeedback }]}
            >
              {stats.muted}
            </Text>
            <Text style={styles.metricLabel} numberOfLines={1}>
              OFF
            </Text>
          </Pressable>
        </View>
        <Text style={styles.metricsTapHint}>
          Toca cualquier nivel para explorar tus artistas ({totalRated})
        </Text>

        {totalRated > 0 && (
          <View style={styles.thermalDistTrack}>
            {stats.idol > 0 && (
              <View
                style={[
                  styles.thermalDistSeg,
                  { flex: stats.idol, backgroundColor: thermal.peak.solid },
                ]}
              />
            )}
            {stats.love > 0 && (
              <View
                style={[
                  styles.thermalDistSeg,
                  { flex: stats.love, backgroundColor: thermal.hot.solid },
                ]}
              />
            )}
            {stats.like > 0 && (
              <View
                style={[
                  styles.thermalDistSeg,
                  { flex: stats.like, backgroundColor: thermal.warm.solid },
                ]}
              />
            )}
            {stats.muted > 0 && (
              <View
                style={[
                  styles.thermalDistSeg,
                  { flex: stats.muted, backgroundColor: thermal.discard.solid },
                ]}
              />
            )}
          </View>
        )}

        {(stats.interested > 0 || stats.attended > 0) && (
          <Text style={styles.plansSummaryLine}>
            {stats.interested} {stats.interested === 1 ? 'PLAN VOY' : 'PLANES VOY'}
            {stats.attended > 0 ? ` · ${stats.attended} FUI` : ''}
          </Text>
        )}

        <Text style={styles.cardDesc} numberOfLines={3}>
          {radarLevel.fullDescription}
        </Text>

        {radarLevel.nextTraitTitle && radarLevel.nextUnlockHint && (
          <View style={styles.nextTraitBox}>
            <Ionicons
              name="lock-open-outline"
              size={13}
              color={COLORS.textSecondary}
              style={styles.nextTraitIcon}
            />
            <Text style={styles.nextTraitHint}>
              Próximo rasgo ·{' '}
              <Text style={styles.nextTraitName}>
                {radarLevel.nextTraitTitle}
              </Text>{' '}
              ({radarLevel.nextUnlockHint})
            </Text>
          </View>
        )}

        <Pressable
          onPress={onOpenPortraitModal}
          style={({ pressed }) => [
            styles.secondaryBtn,
            pressed && profileSharedStyles.pressed,
          ]}
        >
          <Text style={styles.secondaryBtnText}>
            VER RETRATO COMPLETO ({radarLevel.unlockedCount}/{radarLevel.maxLevel})
          </Text>
          <Ionicons
            name="chevron-forward"
            size={14}
            color={COLORS.textPrimary}
          />
        </Pressable>
      </View>

      {/* 3. Salas favoritas (mismo patrón minimalista #0F0F13 + borde #1F1F26) */}
      {favoriteVenues.length > 0 && onOpenVenue && (
        <View style={profileSharedStyles.section}>
          <View style={profileSharedStyles.sectionHeader}>
            <Text style={profileSharedStyles.sectionTitle}>
              SALAS FAVORITAS ({favoriteVenues.length})
            </Text>
          </View>

          <View style={styles.venuesList}>
            {favoriteVenues.map((venue) => (
              <Pressable
                key={venue.id}
                onPress={() => onOpenVenue(venue.id)}
                style={({ pressed }) => [
                  styles.venueRow,
                  pressed && profileSharedStyles.pressed,
                ]}
              >
                <View style={styles.venueInfo}>
                  <Text style={styles.venueName} numberOfLines={1}>
                    {venue.name}
                  </Text>
                  <Text style={styles.venueMeta} numberOfLines={1}>
                    {venue.neighborhood ? `${venue.neighborhood}, ` : ''}
                    {venue.city}
                  </Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={15}
                  color={COLORS.textMuted}
                />
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* 4. Géneros aprendidos (tocables para ajustar) */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <Text style={profileSharedStyles.sectionTitle}>
            GÉNEROS APRENDIDOS
          </Text>
          {(learnedTags.positive.length > 0 ||
            learnedTags.muted.length > 0 ||
            learnedTags.ignored.length > 0) && (
            <Text style={styles.tagsEditHint}>Toca para ajustar</Text>
          )}
        </View>

        <View style={styles.card}>
          {learnedTags.positive.length === 0 &&
          learnedTags.muted.length === 0 &&
          learnedTags.ignored.length === 0 ? (
            <Text style={profileSharedStyles.emptyCardText}>
              Valora artistas para que el Radar aprenda qué escenas y géneros
              potenciar o penalizar automáticamente.
            </Text>
          ) : (
            <>
              {learnedTags.positive.length > 0 && (
                <View style={styles.tagGroup}>
                  <Text style={styles.tagGroupLabel}>
                    ESCENAS POTENCIADAS ({learnedTags.positive.length})
                  </Text>
                  <View style={styles.tagWrap}>
                    {learnedTags.positive.slice(0, 14).map((tag) => {
                      const isSelected =
                        selectedTag?.bucket === 'positive' &&
                        selectedTag.item.key === tag.key;
                      return (
                        <Pressable
                          key={tag.key}
                          onPress={() => handleToggleSelectTag('positive', tag)}
                          style={({ pressed }) => [
                            styles.positiveTagChip,
                            isSelected && styles.tagChipSelected,
                            pressed && profileSharedStyles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                        >
                          <Text style={styles.positiveTagText}>
                            #{tag.label}
                          </Text>
                          <Text style={styles.tagWeightText}>{tag.weight}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {learnedTags.muted.length > 0 && (
                <View style={styles.tagGroup}>
                  <Text style={styles.tagGroupLabel}>
                    ESTILOS PENALIZADOS ({learnedTags.muted.length})
                  </Text>
                  <View style={styles.tagWrap}>
                    {learnedTags.muted.slice(0, 12).map((tag) => {
                      const isSelected =
                        selectedTag?.bucket === 'muted' &&
                        selectedTag.item.key === tag.key;
                      return (
                        <Pressable
                          key={tag.key}
                          onPress={() => handleToggleSelectTag('muted', tag)}
                          style={({ pressed }) => [
                            styles.mutedTagChip,
                            isSelected && styles.tagChipSelectedMuted,
                            pressed && profileSharedStyles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                        >
                          <Ionicons
                            name="ban"
                            size={11}
                            color={COLORS.discardFeedback}
                          />
                          <Text style={styles.mutedTagText}>#{tag.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {learnedTags.ignored.length > 0 && (
                <View style={styles.tagGroup}>
                  <Text style={styles.tagGroupLabel}>
                    IGNORADOS MANUALMENTE ({learnedTags.ignored.length})
                  </Text>
                  <View style={styles.tagWrap}>
                    {learnedTags.ignored.map((tag) => {
                      const isSelected =
                        selectedTag?.bucket === 'ignored' &&
                        selectedTag.item.key === tag.key;
                      return (
                        <Pressable
                          key={tag.key}
                          onPress={() => handleToggleSelectTag('ignored', tag)}
                          style={({ pressed }) => [
                            styles.ignoredTagChip,
                            isSelected && styles.tagChipSelected,
                            pressed && profileSharedStyles.pressed,
                          ]}
                          accessibilityRole="button"
                          accessibilityState={{ selected: isSelected }}
                        >
                          <Ionicons
                            name="eye-off-outline"
                            size={11}
                            color={COLORS.textMuted}
                          />
                          <Text style={styles.ignoredTagText}>
                            #{tag.label}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {selectedTag && (
                <View style={styles.tagEditorBox}>
                  <View style={styles.tagEditorHeader}>
                    <View style={styles.tagEditorTitleCol}>
                      <Text style={styles.tagEditorName}>
                        #{selectedTag.item.label}
                      </Text>
                      <Text style={styles.tagEditorMeta}>
                        {selectedTag.bucket === 'positive'
                          ? `Aprendido de ${selectedTag.item.artistCount} ${
                              selectedTag.item.artistCount === 1
                                ? 'artista'
                                : 'artistas'
                            } · tus votos no cambian`
                          : selectedTag.bucket === 'muted'
                          ? 'Penaliza artistas neutrales con este estilo (tus valoraciones siguen protegidas)'
                          : 'Ignorado: no suma ni resta puntos en tu Radar'}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setSelectedTag(null)}
                      hitSlop={8}
                      accessibilityLabel="Cerrar editor de género"
                    >
                      <Ionicons
                        name="close"
                        size={16}
                        color={COLORS.textMuted}
                      />
                    </Pressable>
                  </View>

                  <View style={styles.tagEditorActions}>
                    {selectedTag.bucket === 'positive' && (
                      <>
                        <Pressable
                          onPress={() =>
                            handleApplyTagOverride(
                              selectedTag.item.key,
                              'neutral'
                            )
                          }
                          style={({ pressed }) => [
                            styles.tagEditorBtn,
                            pressed && profileSharedStyles.pressed,
                          ]}
                        >
                          <Text style={styles.tagEditorBtnText}>
                            NO POTENCIAR
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            handleApplyTagOverride(
                              selectedTag.item.key,
                              'muted'
                            )
                          }
                          style={({ pressed }) => [
                            styles.tagEditorBtn,
                            styles.tagEditorBtnDanger,
                            pressed && profileSharedStyles.pressed,
                          ]}
                        >
                          <Text style={styles.tagEditorBtnDangerText}>
                            PENALIZAR
                          </Text>
                        </Pressable>
                      </>
                    )}

                    {selectedTag.bucket === 'muted' && (
                      <>
                        <Pressable
                          onPress={() =>
                            handleApplyTagOverride(
                              selectedTag.item.key,
                              selectedTag.item.overridden ? null : 'neutral'
                            )
                          }
                          style={({ pressed }) => [
                            styles.tagEditorBtn,
                            pressed && profileSharedStyles.pressed,
                          ]}
                        >
                          <Text style={styles.tagEditorBtnText}>
                            {selectedTag.item.overridden
                              ? 'RESTAURAR'
                              : 'DEJAR DE PENALIZAR'}
                          </Text>
                        </Pressable>
                        {selectedTag.item.overridden && (
                          <Pressable
                            onPress={() =>
                              handleApplyTagOverride(
                                selectedTag.item.key,
                                'neutral'
                              )
                            }
                            style={({ pressed }) => [
                              styles.tagEditorBtn,
                              pressed && profileSharedStyles.pressed,
                            ]}
                          >
                            <Text style={styles.tagEditorBtnText}>IGNORAR</Text>
                          </Pressable>
                        )}
                      </>
                    )}

                    {selectedTag.bucket === 'ignored' && (
                      <>
                        <Pressable
                          onPress={() =>
                            handleApplyTagOverride(selectedTag.item.key, null)
                          }
                          style={({ pressed }) => [
                            styles.tagEditorBtn,
                            styles.tagEditorBtnPrimary,
                            pressed && profileSharedStyles.pressed,
                          ]}
                        >
                          <Text style={styles.tagEditorBtnPrimaryText}>
                            RESTAURAR
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            handleApplyTagOverride(
                              selectedTag.item.key,
                              'muted'
                            )
                          }
                          style={({ pressed }) => [
                            styles.tagEditorBtn,
                            styles.tagEditorBtnDanger,
                            pressed && profileSharedStyles.pressed,
                          ]}
                        >
                          <Text style={styles.tagEditorBtnDangerText}>
                            PENALIZAR
                          </Text>
                        </Pressable>
                      </>
                    )}
                  </View>
                </View>
              )}
            </>
          )}
        </View>
      </View>
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    gap: SPACING.lg,
  },
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: 12,
  },
  tunerMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  metaMicroTag: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12.5,
    letterSpacing: 1.0,
    color: COLORS.textSecondary,
  },
  metaMicroTagMuted: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12.5,
    letterSpacing: 0.8,
    color: COLORS.textMuted,
    flexShrink: 1,
  },
  cardTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 23,
    lineHeight: 26,
    letterSpacing: 0.6,
    color: COLORS.textPrimary,
  },
  cardDesc: {
    fontSize: 14,
    color: COLORS.textSecondary,
    lineHeight: 20.5,
  },
  primaryBtn: {
    height: 44,
    flexDirection: 'row',
    gap: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16.5,
    letterSpacing: 1.0,
    color: COLORS.onAccent,
  },
  secondaryBtn: {
    height: 40,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  secondaryBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  portraitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  portraitIdentityTitle: {
    flex: 1,
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: 0.6,
    color: COLORS.textPrimary,
  },
  progressTrack: {
    height: 3,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
  metricsGrid: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.background,
    overflow: 'hidden',
  },
  metricCell: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 11,
    paddingHorizontal: 3,
    gap: 3,
    borderRightWidth: 1,
    borderRightColor: COLORS.border,
  },
  metricCellLast: {
    borderRightWidth: 0,
  },
  metricValue: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 27,
    lineHeight: 29,
    ...TABULAR_NUMS,
  },
  metricLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 11,
    letterSpacing: 0.7,
    color: COLORS.textMuted,
  },
  metricsTapHint: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    textAlign: 'center',
    marginTop: -4,
  },
  thermalDistTrack: {
    flexDirection: 'row',
    height: 4,
    borderRadius: RADIUS.xs,
    overflow: 'hidden',
    backgroundColor: COLORS.surfaceElevated,
    gap: 2,
  },
  thermalDistSeg: {
    height: '100%',
  },
  plansSummaryLine: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12,
    letterSpacing: 0.8,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  nextTraitBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  nextTraitIcon: {
    marginTop: 1,
  },
  nextTraitHint: {
    flex: 1,
    fontSize: 11.5,
    color: COLORS.textMuted,
    lineHeight: 16,
  },
  nextTraitName: {
    color: COLORS.textPrimary,
    fontWeight: '700',
  },
  venuesList: {
    gap: 8,
  },
  venueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  venueInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  venueName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17,
    lineHeight: 20,
    color: COLORS.textPrimary,
  },
  venueMeta: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  tagsEditHint: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  tagGroup: {
    gap: 7,
  },
  tagGroupLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 11.5,
    letterSpacing: 0.9,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  positiveTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  positiveTagText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  tagWeightText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11.5,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  mutedTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.discardFeedbackSoft,
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: RADIUS.sm,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  mutedTagText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.discardFeedback,
  },
  ignoredTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.background,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 9,
    paddingVertical: 5,
  },
  ignoredTagText: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  tagChipSelected: {
    borderColor: COLORS.accent,
  },
  tagChipSelectedMuted: {
    borderColor: COLORS.discardFeedback,
  },
  tagEditorBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: 10,
    gap: 9,
  },
  tagEditorHeader: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: 8,
  },
  tagEditorTitleCol: {
    flex: 1,
    gap: 2,
  },
  tagEditorName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15,
    color: COLORS.textPrimary,
  },
  tagEditorMeta: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    lineHeight: 16,
  },
  tagEditorActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  tagEditorBtn: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tagEditorBtnPrimary: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  tagEditorBtnDanger: {
    backgroundColor: COLORS.discardFeedbackSoft,
    borderColor: COLORS.discardFeedback,
  },
  tagEditorBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
  },
  tagEditorBtnPrimaryText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    letterSpacing: 0.8,
    color: COLORS.onAccent,
  },
  tagEditorBtnDangerText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    letterSpacing: 0.8,
    color: COLORS.discardFeedback,
  },
});
