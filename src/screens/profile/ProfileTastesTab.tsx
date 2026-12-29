import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from '../../components/ArtistQuickActions';
import type { LearnedTagsProfile } from '../../state/selectors';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist, TunerLaunchMode } from '../../types';
import type { RadarLevelInfo } from '../../utils/radarLevel';
import { profileSharedStyles } from './profileSharedStyles';

type ArtistTab = 'love' | 'like' | 'muted';

export interface ProfileTastesTabProps {
  radarLevel: RadarLevelInfo;
  isGeminiProvider: boolean;
  onboardingCompleted: boolean;
  calibrationCounts: { mixed: number; noise: number };
  learnedTags: LearnedTagsProfile;
  artistBuckets: { love: Artist[]; like: Artist[]; muted: Artist[] };
  onOpenPortraitModal: () => void;
  onOpenTuner: (mode?: TunerLaunchMode) => void;
  onOpenArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    target: ToggleableArtistStatus
  ) => void;
}

export const ProfileTastesTab: React.FC<ProfileTastesTabProps> = ({
  radarLevel,
  isGeminiProvider,
  onboardingCompleted,
  calibrationCounts,
  learnedTags,
  artistBuckets,
  onOpenPortraitModal,
  onOpenTuner,
  onOpenArtist,
  onToggleArtistStatus,
}) => {
  const [artistTab, setArtistTab] = useState<ArtistTab>('love');
  const visibleArtists = artistBuckets[artistTab];

  return (
    <>
      {/* 1. Tu Retrato Musical (Niveles por rasgos) */}
      <View style={styles.radarLevelCard}>
        <View style={styles.radarLevelTop}>
          <View style={styles.radarLevelBadgeRow}>
            <View style={profileSharedStyles.radarLevelPill}>
              <Ionicons name="radio" size={11} color="#D8CEFF" />
              <Text style={profileSharedStyles.radarLevelPillText}>
                Nv. {radarLevel.level}/{radarLevel.maxLevel}
              </Text>
            </View>
            <Text style={styles.radarLevelTitle} numberOfLines={1}>
              {radarLevel.title}
            </Text>
          </View>
          <Text style={styles.radarLevelXp}>
            {radarLevel.unlockedCount}/{radarLevel.maxLevel} rasgos
          </Text>
        </View>

        <View style={styles.radarLevelTrack}>
          <View
            style={[
              styles.radarLevelFill,
              { width: `${Math.round(radarLevel.progress * 100)}%` },
            ]}
          />
        </View>

        {radarLevel.nextTraitTitle && radarLevel.nextUnlockHint && (
          <Text style={styles.nextTraitHint}>
            Próximo rasgo ·{' '}
            <Text style={styles.nextTraitName}>
              {radarLevel.nextTraitTitle}
            </Text>{' '}
            ({radarLevel.nextUnlockHint})
          </Text>
        )}

        <Text style={styles.portraitPreviewText} numberOfLines={3}>
          {radarLevel.fullDescription}
        </Text>

        <Pressable
          onPress={onOpenPortraitModal}
          style={({ pressed }) => [
            styles.portraitOpenBtn,
            pressed && profileSharedStyles.pressed,
          ]}
        >
          <Ionicons name="document-text-outline" size={14} color="#D8CEFF" />
          <Text style={styles.portraitOpenBtnText}>
            Ver retrato completo ({radarLevel.unlockedCount}/
            {radarLevel.maxLevel} rasgos)
          </Text>
          <Ionicons name="chevron-forward" size={14} color="#D8CEFF" />
        </Pressable>
      </View>

      {/* 2. Calibrador del Radar */}
      <View style={styles.tunerCard}>
        <View style={styles.tunerTop}>
          <View style={styles.providerPill}>
            <Ionicons name="sparkles" size={12} color="#D8CEFF" />
            <Text style={styles.providerPillText}>
              {isGeminiProvider ? 'Afinador + Grafo' : 'Afinador Local'}
            </Text>
          </View>
          <Text style={styles.tunerRoundLabel}>
            {onboardingCompleted
              ? `${radarLevel.stats.ratedArtists} artistas`
              : 'Sin calibrar'}
          </Text>
        </View>

        <Text style={styles.tunerTitle}>Calibra tu radar musical</Text>
        <Text style={styles.tunerDesc}>
          Suma artistas por afinidad o desde carteles de festivales, resuelve
          dudas reales o limpia ruido de tu agenda.
        </Text>

        <View style={styles.tunerActions}>
          <Pressable
            onPress={() => onOpenTuner('affinity')}
            style={({ pressed }) => [
              styles.tunerPrimaryBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons name="sparkles" size={15} color="#FFFFFF" />
            <Text style={styles.tunerPrimaryText}>Afinidad</Text>
          </Pressable>

          <Pressable
            onPress={() => onOpenTuner('festivals')}
            style={({ pressed }) => [
              styles.tunerFestivalBtn,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons
              name="musical-notes-outline"
              size={15}
              color={COLORS.going}
            />
            <Text style={styles.tunerFestivalBtnText}>Por festival</Text>
          </Pressable>
        </View>

        <View style={styles.tunerQuickModesRow}>
          <Pressable
            onPress={() => onOpenTuner('mixed')}
            style={({ pressed }) => [
              styles.tunerModeShortcut,
              styles.tunerModeShortcutMixed,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons
              name="git-compare-outline"
              size={14}
              color={COLORS.wouldGo}
            />
            <Text style={styles.tunerModeShortcutMixedText}>
              Resolver dudas
              {calibrationCounts.mixed > 0
                ? ` (${calibrationCounts.mixed})`
                : ''}
            </Text>
          </Pressable>

          <Pressable
            onPress={() => onOpenTuner('noise')}
            style={({ pressed }) => [
              styles.tunerModeShortcut,
              styles.tunerModeShortcutNoise,
              pressed && profileSharedStyles.pressed,
            ]}
          >
            <Ionicons name="ban-outline" size={14} color={COLORS.muted} />
            <Text style={styles.tunerModeShortcutNoiseText}>
              Limpiar ruido
              {calibrationCounts.noise > 0
                ? ` (${calibrationCounts.noise})`
                : ''}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* 3. Tags aprendidos */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="pricetags" size={16} color={COLORS.accent} />
            <Text style={profileSharedStyles.sectionTitle}>Tags aprendidos</Text>
          </View>
        </View>

        <View style={styles.tagsCard}>
          {learnedTags.positive.length === 0 &&
          learnedTags.muted.length === 0 ? (
            <Text style={profileSharedStyles.emptyCardText}>
              Valora artistas con ❤️, 👍 o 👎 para que el radar aprenda qué
              escenas y géneros potenciar o penalizar automáticamente.
            </Text>
          ) : (
            <>
              {learnedTags.positive.length > 0 && (
                <View style={styles.tagGroup}>
                  <Text style={styles.tagGroupLabel}>
                    Escenas potenciadas ({learnedTags.positive.length})
                  </Text>
                  <View style={styles.tagWrap}>
                    {learnedTags.positive.slice(0, 14).map((tag) => (
                      <View key={tag.key} style={styles.positiveTagChip}>
                        <Text style={styles.positiveTagText}>#{tag.label}</Text>
                        <View style={styles.tagWeightBadge}>
                          <Text style={styles.tagWeightText}>{tag.weight}</Text>
                        </View>
                      </View>
                    ))}
                  </View>
                </View>
              )}

              {learnedTags.muted.length > 0 && (
                <View style={styles.tagGroup}>
                  <Text style={styles.tagGroupLabel}>
                    Estilos penalizados ({learnedTags.muted.length})
                  </Text>
                  <View style={styles.tagWrap}>
                    {learnedTags.muted.slice(0, 10).map((tag) => (
                      <View key={tag.key} style={styles.mutedTagChip}>
                        <Ionicons name="ban" size={11} color={COLORS.muted} />
                        <Text style={styles.mutedTagText}>#{tag.label}</Text>
                      </View>
                    ))}
                  </View>
                </View>
              )}
            </>
          )}
        </View>
      </View>

      {/* 4. Tus artistas (Love / Like / No) */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="musical-notes" size={16} color={COLORS.love} />
            <Text style={profileSharedStyles.sectionTitle}>Tus artistas</Text>
          </View>
        </View>

        <View style={styles.artistTabsRow}>
          <ArtistSegmentButton
            label={`Love (${artistBuckets.love.length})`}
            icon="heart"
            active={artistTab === 'love'}
            color={COLORS.love}
            softBg={COLORS.loveSoft}
            onPress={() => setArtistTab('love')}
          />
          <ArtistSegmentButton
            label={`Like (${artistBuckets.like.length})`}
            icon="thumbs-up"
            active={artistTab === 'like'}
            color={COLORS.like}
            softBg={COLORS.likeSoft}
            onPress={() => setArtistTab('like')}
          />
          <ArtistSegmentButton
            label={`No (${artistBuckets.muted.length})`}
            icon="thumbs-down"
            active={artistTab === 'muted'}
            color={COLORS.muted}
            softBg={COLORS.mutedSoft}
            onPress={() => setArtistTab('muted')}
          />
        </View>

        {visibleArtists.length === 0 ? (
          <View style={profileSharedStyles.emptyCard}>
            <Text style={profileSharedStyles.emptyCardText}>
              {artistTab === 'love'
                ? 'Aún no tienes artistas imprescindibles (love). Usa el afinador o toca ❤️ en cualquier evento.'
                : artistTab === 'like'
                ? 'No tienes artistas en "Me gusta". Toca 👍 en eventos o en el afinador.'
                : 'No has silenciado ningún artista todavía.'}
            </Text>
          </View>
        ) : (
          <View style={styles.artistsList}>
            {visibleArtists.map((artist) => (
              <View key={artist.id} style={styles.artistRow}>
                <Pressable
                  onPress={() => onOpenArtist(artist.id)}
                  style={({ pressed }) => [
                    styles.artistRowInfo,
                    pressed && profileSharedStyles.pressed,
                  ]}
                >
                  <Text style={styles.artistRowName} numberOfLines={1}>
                    {artist.name}
                  </Text>
                  {artist.tags.length > 0 && (
                    <Text style={styles.artistRowTags} numberOfLines={1}>
                      {artist.tags.slice(0, 3).join(' · ')}
                    </Text>
                  )}
                </Pressable>

                <ArtistQuickActions
                  status={artist.status}
                  onToggle={(target) => onToggleArtistStatus(artist.id, target)}
                  variant="icons"
                />
              </View>
            ))}
          </View>
        )}
      </View>
    </>
  );
};

interface ArtistSegmentButtonProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  active: boolean;
  color: string;
  softBg: string;
  onPress: () => void;
}

const ArtistSegmentButton: React.FC<ArtistSegmentButtonProps> = ({
  label,
  icon,
  active,
  color,
  softBg,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [
      styles.segmentBtn,
      active && { backgroundColor: softBg, borderColor: color },
      pressed && profileSharedStyles.pressed,
    ]}
    accessibilityRole="button"
    accessibilityState={{ selected: active }}
  >
    <Ionicons name={icon} size={13} color={active ? color : COLORS.textMuted} />
    <Text
      style={[styles.segmentText, active && { color, fontWeight: '700' }]}
      numberOfLines={1}
    >
      {label}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  radarLevelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.35)',
    padding: SPACING.md,
    gap: 9,
  },
  radarLevelTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  radarLevelBadgeRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  radarLevelTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  radarLevelXp: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  radarLevelTrack: {
    height: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  radarLevelFill: {
    height: '100%',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  nextTraitHint: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
    lineHeight: 16,
  },
  nextTraitName: {
    color: '#D8CEFF',
    fontWeight: '700',
  },
  portraitPreviewText: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  portraitOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.45)',
  },
  portraitOpenBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#E7E0FF',
  },
  tunerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  tunerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  providerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  providerPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  tunerRoundLabel: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  tunerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
  },
  tunerDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  tunerActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 2,
  },
  tunerPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
  },
  tunerPrimaryText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tunerFestivalBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.goingSoft,
    borderWidth: 1,
    borderColor: 'rgba(66, 211, 146, 0.45)',
    paddingVertical: 11,
    borderRadius: RADIUS.md,
  },
  tunerFestivalBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.going,
  },
  tunerQuickModesRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  tunerModeShortcut: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  tunerModeShortcutMixed: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: 'rgba(245, 185, 66, 0.4)',
  },
  tunerModeShortcutMixedText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  tunerModeShortcutNoise: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: 'rgba(224, 108, 117, 0.4)',
  },
  tunerModeShortcutNoiseText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.muted,
  },
  tagsCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  tagGroup: {
    gap: 7,
  },
  tagGroupLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  positiveTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.accentSoft,
    borderRadius: RADIUS.pill,
    paddingLeft: 10,
    paddingRight: 5,
    paddingVertical: 4,
  },
  positiveTagText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#E6DFFF',
  },
  tagWeightBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  tagWeightText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  mutedTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.mutedSoft,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  mutedTagText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.muted,
  },
  artistTabsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  artistsList: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  artistRowInfo: {
    flex: 1,
    gap: 2,
  },
  artistRowName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  artistRowTags: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
});
