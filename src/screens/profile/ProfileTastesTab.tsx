import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  TUNER_MODE_OPTIONS,
  type TunerRecommendation,
} from '../../components/tuner/tunerShared';
import type { LearnedTagItem, LearnedTagsProfile } from '../../state/selectors';
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { TagPreferenceOverride } from '../../types';
import type { RadarLevelInfo } from '../../utils/radarLevel';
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
  isGeminiProvider: boolean;
  onboardingCompleted: boolean;
  recommendation: TunerRecommendation;
  learnedTags: LearnedTagsProfile;
  bottomPadding: number;
  onOpenPortraitModal: () => void;
  onOpenTuner: () => void;
  onSetTagOverride: (tag: string, override: TagPreferenceOverride | null) => void;
}

type SelectedTagBucket = 'positive' | 'muted' | 'ignored';

export const ProfileTastesTab: React.FC<ProfileTastesTabProps> = ({
  radarLevel,
  stats,
  isGeminiProvider,
  onboardingCompleted,
  recommendation,
  learnedTags,
  bottomPadding,
  onOpenPortraitModal,
  onOpenTuner,
  onSetTagOverride,
}) => {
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

  const recommendedMeta =
    TUNER_MODE_OPTIONS.find((opt) => opt.id === recommendation.mode) ??
    TUNER_MODE_OPTIONS[0];

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: bottomPadding },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* 1. Calibrador del Radar (1 único botón -> selector inteligente dentro) */}
      <View style={styles.tunerCard}>
        <View style={styles.tunerTop}>
          <View style={styles.providerPill}>
            <Ionicons name="sparkles" size={11} color="#D8CEFF" />
            <Text style={styles.providerPillText}>
              {isGeminiProvider ? 'Afinador + Grafo' : 'Afinador Local'}
            </Text>
          </View>
          <View
            style={[
              styles.recMiniPill,
              { backgroundColor: recommendedMeta.softBg },
            ]}
          >
            <Ionicons
              name={recommendedMeta.icon}
              size={11}
              color={recommendedMeta.color}
            />
            <Text
              style={[styles.recMiniPillText, { color: recommendedMeta.color }]}
              numberOfLines={1}
            >
              Sugerido: {recommendation.shortLabel}
            </Text>
          </View>
        </View>

        <Text style={styles.tunerTitle}>Calibra tu radar musical</Text>
        <Text style={styles.tunerDesc}>
          {onboardingCompleted
            ? recommendation.reason
            : 'Empieza el recorrido guiado para darle base a tu Radar con tus festivales y artistas.'}
        </Text>

        <Pressable
          onPress={onOpenTuner}
          style={({ pressed }) => [
            styles.tunerPrimaryBtn,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="button"
        >
          <Ionicons name="options" size={16} color="#FFFFFF" />
          <Text style={styles.tunerPrimaryText}>
            {onboardingCompleted ? 'Calibrar mi Radar' : 'Empezar calibración'}
          </Text>
          <Ionicons name="arrow-forward" size={15} color="#FFFFFF" />
        </Pressable>
      </View>

      {/* 2. Tu Retrato Musical (unificado con nivel, progreso y resumen de votos) */}
      <View style={styles.portraitCard}>
        <View style={styles.portraitHeader}>
          <View style={profileSharedStyles.radarLevelPill}>
            <Ionicons name="radio" size={11} color="#D8CEFF" />
            <Text style={profileSharedStyles.radarLevelPillText}>
              Nv. {radarLevel.level}/{radarLevel.maxLevel}
            </Text>
          </View>
          <Text style={styles.portraitIdentityTitle} numberOfLines={1}>
            {radarLevel.title}
          </Text>
        </View>

        <View style={styles.portraitProgressTrack}>
          <View
            style={[
              styles.portraitProgressFill,
              { width: `${Math.round(radarLevel.progress * 100)}%` },
            ]}
          />
        </View>

        <View style={styles.statsRow}>
          {stats.idol > 0 && (
            <View
              style={[styles.statPill, { backgroundColor: COLORS.idolSoft }]}
            >
              <Text style={[styles.statText, { color: COLORS.idol }]}>
                ⭐ {stats.idol}
              </Text>
            </View>
          )}
          <View style={[styles.statPill, { backgroundColor: COLORS.loveSoft }]}>
            <Text style={[styles.statText, { color: COLORS.love }]}>
              ❤️ {stats.love}
            </Text>
          </View>
          <View style={[styles.statPill, { backgroundColor: COLORS.likeSoft }]}>
            <Text style={[styles.statText, { color: COLORS.like }]}>
              👍 {stats.like}
            </Text>
          </View>
          <View style={[styles.statPill, { backgroundColor: COLORS.mutedSoft }]}>
            <Text style={[styles.statText, { color: COLORS.muted }]}>
              👎 {stats.muted}
            </Text>
          </View>
          <View style={[styles.statPill, { backgroundColor: COLORS.goingSoft }]}>
            <Text style={[styles.statText, { color: COLORS.going }]}>
              {stats.interested} {stats.interested === 1 ? 'plan' : 'planes'}
            </Text>
          </View>
          {stats.attended > 0 && (
            <View
              style={[styles.statPill, { backgroundColor: COLORS.wouldGoSoft }]}
            >
              <Text style={[styles.statText, { color: COLORS.wouldGo }]}>
                {stats.attended} fui
              </Text>
            </View>
          )}
        </View>

        <Text style={styles.portraitPreviewText} numberOfLines={3}>
          {radarLevel.fullDescription}
        </Text>

        {radarLevel.nextTraitTitle && radarLevel.nextUnlockHint && (
          <View style={styles.nextTraitBox}>
            <Ionicons
              name="lock-open-outline"
              size={13}
              color="#D8CEFF"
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

      {/* 3. Tags aprendidos (tocables para ignorar, penalizar o restaurar sin alterar tus votos) */}
      <View style={profileSharedStyles.section}>
        <View style={profileSharedStyles.sectionHeader}>
          <View style={profileSharedStyles.sectionTitleRow}>
            <Ionicons name="pricetags" size={15} color={COLORS.accent} />
            <Text style={profileSharedStyles.sectionTitle}>Tags aprendidos</Text>
          </View>
          {(learnedTags.positive.length > 0 ||
            learnedTags.muted.length > 0 ||
            learnedTags.ignored.length > 0) && (
            <Text style={styles.tagsEditHint}>Toca un tag para ajustar</Text>
          )}
        </View>

        <View style={styles.tagsCard}>
          {learnedTags.positive.length === 0 &&
          learnedTags.muted.length === 0 &&
          learnedTags.ignored.length === 0 ? (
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
                          <View style={styles.tagWeightBadge}>
                            <Text style={styles.tagWeightText}>
                              {tag.weight}
                            </Text>
                          </View>
                        </Pressable>
                      );
                    })}
                  </View>
                </View>
              )}

              {learnedTags.muted.length > 0 && (
                <View style={styles.tagGroup}>
                  <Text style={styles.tagGroupLabel}>
                    Estilos penalizados ({learnedTags.muted.length})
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
                          <Ionicons name="ban" size={11} color={COLORS.muted} />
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
                    Ignorados manualmente ({learnedTags.ignored.length})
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
                            color={COLORS.textSubtle}
                          />
                          <Text style={styles.ignoredTagText}>#{tag.label}</Text>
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
                          ? 'Penaliza artistas neutrales con este estilo (tus ❤️/👍 siguen protegidos)'
                          : 'Ignorado: no suma ni resta puntos en tu Radar'}
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setSelectedTag(null)}
                      hitSlop={8}
                      accessibilityLabel="Cerrar editor de tag"
                    >
                      <Ionicons
                        name="close"
                        size={16}
                        color={COLORS.textSubtle}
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
                          <Ionicons
                            name="eye-off-outline"
                            size={13}
                            color={COLORS.text}
                          />
                          <Text style={styles.tagEditorBtnText}>
                            No potenciar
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
                          <Ionicons
                            name="ban-outline"
                            size={13}
                            color={COLORS.muted}
                          />
                          <Text style={styles.tagEditorBtnDangerText}>
                            Penalizar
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
                          <Ionicons
                            name="refresh-outline"
                            size={13}
                            color={COLORS.text}
                          />
                          <Text style={styles.tagEditorBtnText}>
                            {selectedTag.item.overridden
                              ? 'Restaurar'
                              : 'Dejar de penalizar'}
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
                            <Ionicons
                              name="eye-off-outline"
                              size={13}
                              color={COLORS.textMuted}
                            />
                            <Text style={styles.tagEditorBtnText}>Ignorar</Text>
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
                          <Ionicons
                            name="refresh-outline"
                            size={13}
                            color="#E6DFFF"
                          />
                          <Text style={styles.tagEditorBtnPrimaryText}>
                            Restaurar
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
                          <Ionicons
                            name="ban-outline"
                            size={13}
                            color={COLORS.muted}
                          />
                          <Text style={styles.tagEditorBtnDangerText}>
                            Penalizar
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
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    gap: SPACING.md,
  },
  tunerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.35)',
    padding: SPACING.md,
    gap: 10,
  },
  tunerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    flexWrap: 'wrap',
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
    fontSize: 10.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  recMiniPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    maxWidth: '62%',
  },
  recMiniPillText: {
    fontSize: 10.5,
    fontWeight: '700',
    flexShrink: 1,
  },
  tunerTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  tunerDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18.5,
  },
  tunerPrimaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    backgroundColor: COLORS.accent,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    marginTop: 2,
  },
  tunerPrimaryText: {
    fontSize: 14,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  portraitCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: 10,
  },
  portraitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  portraitIdentityTitle: {
    flex: 1,
    fontSize: 15.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  portraitProgressTrack: {
    height: 4.5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  portraitProgressFill: {
    height: '100%',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  statPill: {
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
  },
  statText: {
    fontSize: 11,
    fontWeight: '700',
  },
  portraitPreviewText: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 19,
  },
  nextTraitBox: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
    backgroundColor: COLORS.surfaceElevated,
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
    color: COLORS.textSubtle,
    lineHeight: 16,
  },
  nextTraitName: {
    color: '#D8CEFF',
    fontWeight: '700',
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
    borderColor: 'rgba(139, 108, 255, 0.4)',
  },
  portraitOpenBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#E7E0FF',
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
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.35,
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
    borderWidth: 1,
    borderColor: 'transparent',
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
    borderWidth: 1,
    borderColor: 'transparent',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  mutedTagText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.muted,
  },
  tagsEditHint: {
    fontSize: 11,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  tagChipSelected: {
    borderWidth: 1,
    borderColor: '#FFFFFF',
  },
  tagChipSelectedMuted: {
    borderWidth: 1,
    borderColor: COLORS.muted,
  },
  ignoredTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  ignoredTagText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
    textDecorationLine: 'line-through',
  },
  tagEditorBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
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
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.text,
  },
  tagEditorMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
    lineHeight: 16,
  },
  tagEditorActions: {
    flexDirection: 'row',
    gap: 8,
  },
  tagEditorBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  tagEditorBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  tagEditorBtnPrimary: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  tagEditorBtnPrimaryText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E6DFFF',
  },
  tagEditorBtnDanger: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: 'rgba(224, 108, 117, 0.5)',
  },
  tagEditorBtnDangerText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.muted,
  },
});
