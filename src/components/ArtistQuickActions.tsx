import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';
import { MicroSparkBurst, PopScale } from './GamificationEffects';
import { useIdolChargePress } from './useIdolChargePress';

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
 * - Right: 👍 -> ❤️ -> neutral (tap cycle) + hold ~1s to inflate into ⭐ Ídolo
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
    if (status === 'idol' && prev !== 'idol') {
      setSparkState((s) => ({ key: s.key + 1, color: COLORS.idol }));
      setPopTriggerKey((k) => k + 1);
    } else if (status === 'love' && prev !== 'love') {
      setSparkState((s) => ({ key: s.key + 1, color: COLORS.love }));
      setPopTriggerKey((k) => k + 1);
    } else if (status === 'like' && prev !== 'like') {
      setSparkState((s) => ({ key: s.key + 1, color: COLORS.like }));
      setPopTriggerKey((k) => k + 1);
    }
  }, [status]);

  const {
    isCharging,
    hasChargeHost,
    chargeScale,
    chargeProgress,
    chargeRotate,
    handlePressIn,
    handlePressOut,
    consumeLongPress,
  } = useIdolChargePress(status, () => {
    onToggle('idol');
  });

  const isMuted = status === 'muted';
  const isLike = status === 'like';
  const isLove = status === 'love';
  const isIdol = status === 'idol';
  const isPositive = isLike || isLove || isIdol;

  const positiveColor = isCharging
    ? COLORS.idol
    : isIdol
    ? COLORS.idol
    : isLove
    ? COLORS.love
    : isLike
    ? COLORS.like
    : COLORS.textMuted;
  const positiveSoftBg = isIdol
    ? COLORS.idolSoft
    : isLove
    ? COLORS.loveSoft
    : isLike
    ? COLORS.likeSoft
    : undefined;
  const positiveIcon: keyof typeof Ionicons.glyphMap =
    isIdol || isCharging
      ? 'star'
      : isLove
      ? 'heart'
      : isLike
      ? 'thumbs-up'
      : 'thumbs-up-outline';
  const positiveLabel = isCharging
    ? 'Ídolo...'
    : isIdol
    ? 'Ídolo'
    : isLove
    ? 'Me flipa'
    : 'Me gusta';

  const handlePositivePress = () => {
    if (consumeLongPress()) return;
    if (isIdol) {
      onToggle('idol');
    } else if (isLike) {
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

      {/* Botón positivo progresivo: 👍 Me gusta -> ❤️ Me flipa -> quitar · Mantener 1s -> ⭐ Ídolo */}
      <Animated.View
        style={[
          isLabeled && styles.labeledWrap,
          !hasChargeHost && {
            transform: [{ scale: chargeScale }, { rotate: chargeRotate }],
          },
        ]}
      >
        <Pressable
          onPress={(e) => {
            e.stopPropagation();
            handlePositivePress();
          }}
          onPressIn={(e) => {
            e.stopPropagation();
            handlePressIn();
          }}
          onPressOut={(e) => {
            e.stopPropagation();
            handlePressOut();
          }}
          hitSlop={6}
          style={({ pressed }) => [
            isLabeled ? styles.labeledBtn : styles.iconBtnPositive,
            isPositive && {
              backgroundColor: positiveSoftBg,
              borderColor: positiveColor,
            },
            isCharging && {
              backgroundColor: COLORS.idolSoft,
              borderColor: COLORS.idol,
            },
            pressed && !isCharging && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityState={{ selected: isPositive }}
          accessibilityLabel={
            isIdol
              ? 'Ídolo. Pulsa de nuevo para quitar'
              : isLove
              ? 'Me flipa. Mantén pulsado para subir a Ídolo o pulsa para quitar'
              : isLike
              ? 'Me gusta. Pulsa otra vez para marcar que te flipa, o mantén pulsado para Ídolo'
              : 'Me gusta. Mantén pulsado para marcar como Ídolo'
          }
        >
          {!hasChargeHost && (
            <View pointerEvents="none" style={styles.chargeFillClip}>
              <Animated.View
                style={[
                  styles.chargeFillOverlay,
                  {
                    opacity: chargeProgress.interpolate({
                      inputRange: [0, 0.05, 1],
                      outputRange: [0, 0.28, 0.52],
                    }),
                    transform: [{ scaleX: chargeProgress }],
                  },
                ]}
              />
            </View>
          )}
          <View style={styles.positiveInner}>
            <PopScale active={isPositive} triggerKey={popTriggerKey}>
              <Ionicons
                name={positiveIcon}
                size={isLabeled ? 14 : 13.5}
                color={positiveColor}
              />
            </PopScale>
            <MicroSparkBurst
              burstKey={sparkState.key}
              color={sparkState.color}
            />
            {isLabeled && (
              <Text
                style={[
                  styles.label,
                  (isPositive || isCharging) && {
                    color: positiveColor,
                    fontWeight: '700',
                  },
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
                  isIdol && { backgroundColor: COLORS.idol },
                ]}
              />
              <View
                style={[
                  styles.levelDot,
                  isLike && styles.levelDotNextLoveHint,
                  isLove && { backgroundColor: COLORS.love },
                  isIdol && { backgroundColor: COLORS.idol },
                ]}
              />
              {(isLove || isIdol || isCharging) && (
                <View
                  style={[
                    styles.levelDot,
                    isLove && !isCharging && styles.levelDotNextIdolHint,
                    (isIdol || isCharging) && { backgroundColor: COLORS.idol },
                  ]}
                />
              )}
            </View>
          </View>
        </Pressable>
      </Animated.View>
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
  labeledWrap: {
    flex: 1,
  },
  iconBtn: {
    width: 35,
    height: 32,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconBtnPositive: {
    width: 43,
    height: 32,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chargeFillClip: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  chargeFillOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: COLORS.idol,
  },
  positiveInner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
  },
  levelDots: {
    flexDirection: 'column',
    gap: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  levelDot: {
    width: 4,
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  levelDotNextLoveHint: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255, 77, 121, 0.65)',
  },
  levelDotNextIdolHint: {
    backgroundColor: 'transparent',
    borderWidth: 1,
    borderColor: 'rgba(255, 184, 48, 0.78)',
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
