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
import { COLORS, RADIUS, SPACING } from '../../theme';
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
              <Ionicons name="sparkles" size={11} color="#D8CEFF" />
              <Text style={profileSharedStyles.radarLevelPillText}>
                Nv. {radarLevel.level}/{radarLevel.maxLevel}
              </Text>
            </View>
            <Text style={styles.portraitModalTitle}>Tu Retrato Musical</Text>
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
            <Text style={styles.fullDescLabel}>Tu descripción completa</Text>
            <Text style={styles.fullDescText}>
              {radarLevel.fullDescription}
            </Text>
          </View>

          <Text style={styles.traitsHeading}>
            Rasgos ({radarLevel.unlockedCount}/{radarLevel.maxLevel}{' '}
            desbloqueados)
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
                  size={16}
                  color={trait.unlocked ? '#D8CEFF' : COLORS.textSubtle}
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
                    Nv. {trait.level} · {trait.title}
                  </Text>
                  {trait.unlocked && (
                    <Ionicons
                      name="checkmark-circle"
                      size={15}
                      color={COLORS.going}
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
    backgroundColor: COLORS.bg,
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
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
  },
  portraitModalScroll: {
    padding: SPACING.lg,
    gap: 10,
  },
  fullDescCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.45)',
    padding: SPACING.md,
    gap: 6,
    marginBottom: 4,
  },
  fullDescLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D8CEFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  fullDescText: {
    fontSize: 14,
    color: COLORS.text,
    lineHeight: 21,
  },
  traitsHeading: {
    fontSize: 12.5,
    fontWeight: '800',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 4,
  },
  traitRowCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.3)',
    padding: 12,
  },
  traitRowCardLocked: {
    borderColor: COLORS.border,
    opacity: 0.72,
  },
  traitIconBox: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  traitIconBoxUnlocked: {
    backgroundColor: COLORS.accentSoft,
  },
  traitIconBoxLocked: {
    backgroundColor: COLORS.surfaceElevated,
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
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.text,
    flex: 1,
  },
  traitTitleLocked: {
    color: COLORS.textMuted,
  },
  traitSummary: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18.5,
  },
  traitLockedHint: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  traitMiniTrack: {
    height: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
    marginTop: 2,
  },
  traitMiniFill: {
    height: '100%',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
});
