import { Ionicons } from '@expo/vector-icons';
import React, { useMemo } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import {
  TUNER_MODE_OPTIONS,
  type TunerRecommendation,
} from '../../components/tuner/tunerShared';
import { COLORS, FONT_FAMILIES, RADIUS, SPACING } from '../../theme';
import type { TunerLaunchMode } from '../../types';
import { profileSharedStyles } from './profileSharedStyles';

export interface ProfileTunerTabProps {
  isGeminiProvider: boolean;
  onboardingCompleted: boolean;
  recommendation: TunerRecommendation;
  totalRatedCount: number;
  bottomPadding: number;
  onLaunchTuner: (mode?: TunerLaunchMode) => void;
}

/**
 * Dedicated `AFINADOR` tab inside Profile: surfaces the smartest next calibration
 * session for the user's current Radar plus direct 1-tap launchers for all 4 modes.
 */
export const ProfileTunerTab: React.FC<ProfileTunerTabProps> = ({
  isGeminiProvider,
  onboardingCompleted,
  recommendation,
  totalRatedCount,
  bottomPadding,
  onLaunchTuner,
}) => {
  const recommendedOption = useMemo(
    () =>
      TUNER_MODE_OPTIONS.find((opt) => opt.id === recommendation.mode) ??
      TUNER_MODE_OPTIONS[0],
    [recommendation.mode]
  );

  const otherOptions = useMemo(
    () => TUNER_MODE_OPTIONS.filter((opt) => opt.id !== recommendedOption.id),
    [recommendedOption.id]
  );

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={[
        styles.scrollContent,
        { paddingBottom: bottomPadding },
      ]}
      showsVerticalScrollIndicator={false}
    >
      {/* 1. Acción recomendada ahora */}
      <View style={styles.featuredCard}>
        <View style={styles.metaRow}>
          <Text style={styles.metaMicroTag}>
            {isGeminiProvider ? 'AFINADOR · IA' : 'AFINADOR LOCAL'}
          </Text>
          <View style={styles.recommendedPill}>
            <Ionicons name="sparkles" size={11} color={COLORS.textPrimary} />
            <Text style={styles.recommendedPillText}>SUGERIDO</Text>
          </View>
        </View>

        <Text style={styles.featuredTitle}>
          {onboardingCompleted
            ? recommendedOption.fullTitle.toUpperCase()
            : 'CALIBRA TU RADAR MUSICAL'}
        </Text>
        <Text style={styles.featuredDesc}>
          {onboardingCompleted
            ? recommendation.reason
            : 'Empieza el recorrido guiado por festivales para darle base real a tu Radar en un par de minutos.'}
        </Text>

        <Pressable
          onPress={() =>
            onLaunchTuner(onboardingCompleted ? recommendedOption.id : undefined)
          }
          style={({ pressed }) => [
            styles.primaryBtn,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="button"
        >
          <Text style={styles.primaryBtnText}>
            {onboardingCompleted ? 'EMPEZAR ESTA TANDA' : 'EMPEZAR CALIBRACIÓN'}
          </Text>
          <Ionicons name="arrow-forward" size={16} color={COLORS.onAccent} />
        </Pressable>
      </View>

      {/* 2. Acceso directo a los demás modos */}
      {onboardingCompleted && (
        <View style={profileSharedStyles.section}>
          <Text style={profileSharedStyles.sectionTitle}>
            MODOS DE CALIBRACIÓN
          </Text>
          <View style={styles.modesList}>
            {otherOptions.map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => onLaunchTuner(opt.id)}
                style={({ pressed }) => [
                  styles.modeCard,
                  pressed && profileSharedStyles.pressed,
                ]}
                accessibilityRole="button"
              >
                <View style={styles.modeIconBox}>
                  <Ionicons
                    name={opt.icon}
                    size={17}
                    color={COLORS.textPrimary}
                  />
                </View>
                <View style={styles.modeInfo}>
                  <Text style={styles.modeTitle}>
                    {opt.fullTitle.toUpperCase()}
                  </Text>
                  <Text style={styles.modeDesc}>{opt.description}</Text>
                </View>
                <Ionicons
                  name="chevron-forward"
                  size={16}
                  color={COLORS.textMuted}
                />
              </Pressable>
            ))}
          </View>
        </View>
      )}

      {/* 3. Acceso rápido al selector completo / tutorial */}
      {onboardingCompleted && (
        <Pressable
          onPress={() => onLaunchTuner(undefined)}
          style={({ pressed }) => [
            styles.secondaryRowBtn,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="button"
        >
          <Ionicons
            name="compass-outline"
            size={15}
            color={COLORS.textSecondary}
          />
          <Text style={styles.secondaryRowText}>
            {totalRatedCount > 0
              ? 'ABRIR SELECTOR Y RECORRIDO GUIADO'
              : 'ABRIR RECORRIDO GUIADO POR FESTIVALES'}
          </Text>
        </Pressable>
      )}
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
  featuredCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  metaRow: {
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
  recommendedPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  recommendedPillText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  featuredTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 24,
    lineHeight: 27,
    letterSpacing: 0.5,
    color: COLORS.textPrimary,
  },
  featuredDesc: {
    fontSize: 14,
    lineHeight: 20.5,
    color: COLORS.textSecondary,
  },
  primaryBtn: {
    height: 44,
    flexDirection: 'row',
    gap: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 4,
  },
  primaryBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16.5,
    letterSpacing: 1.0,
    color: COLORS.onAccent,
  },
  modesList: {
    gap: SPACING.sm,
  },
  modeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 13,
  },
  modeIconBox: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  modeInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  modeTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: 0.6,
    color: COLORS.textPrimary,
  },
  modeDesc: {
    fontSize: 13,
    lineHeight: 18,
    color: COLORS.textSecondary,
  },
  secondaryRowBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 42,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 14,
  },
  secondaryRowText: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 13.5,
    letterSpacing: 0.85,
    color: COLORS.textSecondary,
  },
});
