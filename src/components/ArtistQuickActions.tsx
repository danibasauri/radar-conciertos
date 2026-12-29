import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';
import { MicroSparkBurst, PopScale } from './GamificationEffects';

export type ToggleableArtistStatus = Exclude<ArtistStatus, 'neutral'>;

interface ArtistQuickActionsProps {
  status: ArtistStatus;
  onToggle: (targetStatus: ToggleableArtistStatus) => void;
  /** Icon-only compact pills for inline rows; labeled pills when wider space is available */
  variant?: 'icons' | 'labeled';
}

/**
 * Consistent 2-button artist rating control:
 * - Left:  👎 (No me gusta <-> neutral)
 * - Right: 👍 -> ❤️ -> neutral (2-step positive cycle with level dots)
 */
export const ArtistQuickActions: React.FC<ArtistQuickActionsProps> = ({
  status,
  onToggle,
  variant = 'icons',
}) => {
  const isLabeled = variant === 'labeled';
  const [sparkState, setSparkState] = useState<{ key: number; color: string }>({
    key: 0,
    color: COLORS.love,
  });
  const [popTriggerKey, setPopTriggerKey] = useState(0);
  const prevStatusRef = useRef<ArtistStatus>(status);

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (status === 'love' && prev !== 'love') {
      setSparkState((s) => ({ key: s.key + 1, color: COLORS.love }));
      setPopTriggerKey((k) => k + 1);
    } else if (status === 'like' && prev !== 'like') {
      setSparkState((s) => ({ key: s.key + 1, color: COLORS.like }));
      setPopTriggerKey((k) => k + 1);
    }
  }, [status]);

  const isMuted = status === 'muted';
  const isLike = status === 'like';
  const isLove = status === 'love';
  const isPositive = isLike || isLove;

  const positiveColor = isLove
    ? COLORS.love
    : isLike
    ? COLORS.like
    : COLORS.textMuted;
  const positiveSoftBg = isLove
    ? COLORS.loveSoft
    : isLike
    ? COLORS.likeSoft
    : undefined;
  const positiveIcon: keyof typeof Ionicons.glyphMap = isLove
    ? 'heart'
    : isLike
    ? 'thumbs-up'
    : 'thumbs-up-outline';
  const positiveLabel = isLove ? 'Me flipa' : 'Me gusta';

  const handlePositivePress = () => {
    if (isLike) {
      onToggle('love');
    } else if (isLove) {
      onToggle('love');
    } else {
      onToggle('like');
    }
  };

  return (
    <View style={[styles.row, isLabeled && styles.rowLabeled]}>
      {/* Botón negativo directo (1 toque) */}
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          onToggle('muted');
        }}
        hitSlop={4}
        style={({ pressed }) => [
          isLabeled ? styles.labeledBtn : styles.iconBtn,
          isMuted && {
            backgroundColor: COLORS.mutedSoft,
            borderColor: COLORS.muted,
          },
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityState={{ selected: isMuted }}
        accessibilityLabel={isMuted ? 'Quitar no me gusta' : 'No me gusta'}
      >
        <Ionicons
          name={isMuted ? 'thumbs-down' : 'thumbs-down-outline'}
          size={isLabeled ? 14 : 13.5}
          color={isMuted ? COLORS.muted : COLORS.textMuted}
        />
        {isLabeled && (
          <Text
            style={[
              styles.label,
              isMuted && { color: COLORS.muted, fontWeight: '700' },
            ]}
          >
            No
          </Text>
        )}
      </Pressable>

      {/* Botón positivo de 2 niveles: neutro -> 👍 Me gusta (●○) -> ❤️ Me flipa (●●) -> neutro */}
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          handlePositivePress();
        }}
        hitSlop={4}
        style={({ pressed }) => [
          isLabeled ? styles.labeledBtn : styles.iconBtnPositive,
          isPositive && {
            backgroundColor: positiveSoftBg,
            borderColor: positiveColor,
          },
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityState={{ selected: isPositive }}
        accessibilityLabel={
          isLove
            ? 'Me flipa. Pulsa de nuevo para quitar'
            : isLike
            ? 'Me gusta. Pulsa otra vez para marcar que te flipa'
            : 'Me gusta'
        }
      >
        <View style={styles.positiveInner}>
          <PopScale active={isPositive} triggerKey={popTriggerKey}>
            <Ionicons
              name={positiveIcon}
              size={isLabeled ? 14 : 13.5}
              color={positiveColor}
            />
          </PopScale>
          <MicroSparkBurst burstKey={sparkState.key} color={sparkState.color} />
          {isLabeled && (
            <Text
              style={[
                styles.label,
                isPositive && { color: positiveColor, fontWeight: '700' },
              ]}
            >
              {positiveLabel}
            </Text>
          )}
          <View style={styles.levelDots}>
            <View
              style={[
                styles.levelDot,
                isLike && { backgroundColor: COLORS.like },
                isLove && { backgroundColor: COLORS.love },
              ]}
            />
            <View
              style={[
                styles.levelDot,
                isLike && styles.levelDotNextHint,
                isLove && { backgroundColor: COLORS.love },
              ]}
            />
          </View>
        </View>
      </Pressable>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  rowLabeled: {
    flex: 1,
    gap: SPACING.xs,
  },
  iconBtn: {
    width: 34,
    height: 30,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnPositive: {
    width: 40,
    height: 30,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  positiveInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  levelDots: {
    flexDirection: 'column',
    gap: 2.5,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  levelDotNextHint: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 121, 0.65)',
  },
  labeledBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  label: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  pressed: {
    opacity: 0.72,
  },
});
