import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  COLORS,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../../theme';
import type { RadarLevelInfo } from '../../utils/radarLevel';
import { profileSharedStyles } from './profileSharedStyles';

export interface MusicalPortraitModalProps {
  visible: boolean;
  radarLevel: RadarLevelInfo;
  topInset: number;
  bottomInset: number;
  onClose: () => void;
}

export const MusicalPortraitModal: React.FC<MusicalPortraitModalProps> = ({
  visible,
  radarLevel,
  topInset,
  bottomInset,
  onClose,
}) => {
  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="pageSheet"
      onRequestClose={onClose}
    >
      <View
        style={[
          styles.portraitModalRoot,
          {
            paddingTop:
              Platform.OS === 'ios' ? SPACING.md : Math.max(topInset, SPACING.md),
            paddingBottom: Math.max(bottomInset, SPACING.lg),
          },
        ]}
      >
        <View style={styles.portraitModalHeader}>
          <View style={styles.portraitModalHeaderLeft}>
            <View style={profileSharedStyles.radarLevelPill}>
              <Text style={profileSharedStyles.radarLevelPillText}>
                NV. {radarLevel.level}/{radarLevel.maxLevel}
              </Text>
            </View>
            <Text style={styles.portraitModalTitle}>TU RETRATO MUSICAL</Text>
          </View>
          <Pressable
            onPress={onClose}
            style={profileSharedStyles.iconBtn}
            accessibilityLabel="Cerrar retrato musical"
          >
            <Ionicons name="close" size={20} color={COLORS.textMuted} />
          </Pressable>
        </View>

        <ScrollView contentContainerStyle={styles.portraitModalScroll}>
          <View style={styles.fullDescCard}>
            <Text style={styles.fullDescLabel}>DESCRIPCIÓN COMPLETA</Text>
            <Text style={styles.fullDescText}>
              {radarLevel.fullDescription}
            </Text>
          </View>

          <Text style={styles.traitsHeading}>
            RASGOS ({radarLevel.unlockedCount}/{radarLevel.maxLevel}{' '}
            DESBLOQUEADOS)
          </Text>

          {radarLevel.traits.map((trait) => (
            <View
              key={trait.id}
              style={[
                styles.traitRowCard,
                !trait.unlocked && styles.traitRowCardLocked,
              ]}
            >
              <View
                style={[
                  styles.traitIconBox,
                  trait.unlocked
                    ? styles.traitIconBoxUnlocked
                    : styles.traitIconBoxLocked,
                ]}
              >
                <Ionicons
                  name={
                    (trait.unlocked
                      ? trait.icon
                      : 'lock-closed-outline') as keyof typeof Ionicons.glyphMap
                  }
                  size={15}
                  color={trait.unlocked ? COLORS.accent : COLORS.textMuted}
                />
              </View>

              <View style={styles.traitTextCol}>
                <View style={styles.traitTitleRow}>
                  <Text
                    style={[
                      styles.traitTitle,
                      !trait.unlocked && styles.traitTitleLocked,
                    ]}
                  >
                    NV. {trait.level} · {trait.title.toUpperCase()}
                  </Text>
                  {trait.unlocked && (
                    <Ionicons
                      name="checkmark"
                      size={15}
                      color={COLORS.accent}
                    />
                  )}
                </View>

                {trait.unlocked ? (
                  <Text style={styles.traitSummary}>{trait.summary}</Text>
                ) : (
                  <>
                    <Text style={styles.traitLockedHint}>
                      {trait.unlockHint}
                    </Text>
                    <View style={styles.traitMiniTrack}>
                      <View
                        style={[
                          styles.traitMiniFill,
                          { width: `${Math.round(trait.progress * 100)}%` },
                        ]}
                      />
                    </View>
                  </>
                )}
              </View>
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  portraitModalRoot: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  portraitModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  portraitModalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  portraitModalTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
  },
  portraitModalScroll: {
    padding: SPACING.lg,
    gap: 10,
  },
  fullDescCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.md,
    gap: 6,
    marginBottom: 4,
  },
  fullDescLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 11.5,
    color: COLORS.textMuted,
    letterSpacing: 1.0,
  },
  fullDescText: {
    fontSize: 13.5,
    color: COLORS.textPrimary,
    lineHeight: 20,
  },
  traitsHeading: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12.5,
    color: COLORS.textMuted,
    letterSpacing: 0.9,
    marginTop: 4,
    ...TABULAR_NUMS,
  },
  traitRowCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: 12,
  },
  traitRowCardLocked: {
    borderColor: COLORS.border,
    opacity: 0.65,
  },
  traitIconBox: {
    width: 32,
    height: 32,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    borderWidth: 1,
  },
  traitIconBoxUnlocked: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.borderStrong,
  },
  traitIconBoxLocked: {
    backgroundColor: COLORS.background,
    borderColor: COLORS.border,
  },
  traitTextCol: {
    flex: 1,
    gap: 4,
  },
  traitTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  traitTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15,
    letterSpacing: 0.5,
    color: COLORS.textPrimary,
    flex: 1,
    ...TABULAR_NUMS,
  },
  traitTitleLocked: {
    color: COLORS.textMuted,
  },
  traitSummary: {
    fontSize: 12.5,
    color: COLORS.textSecondary,
    lineHeight: 18,
  },
  traitLockedHint: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  traitMiniTrack: {
    height: 3,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
    marginTop: 2,
  },
  traitMiniFill: {
    height: '100%',
    backgroundColor: COLORS.accent,
  },
});
