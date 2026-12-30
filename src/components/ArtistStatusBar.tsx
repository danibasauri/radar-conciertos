import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';
import { MicroSparkBurst, PopScale } from './GamificationEffects';
import { useIdolChargePress } from './useIdolChargePress';

interface ArtistStatusBarProps {
  status: ArtistStatus;
  onChange: (nextStatus: ArtistStatus) => void;
  compact?: boolean;
}

/**
 * Consistent 2-button artist rating bar matching the card actions:
 * - Left:  👎 No me gusta (toggles muted <-> neutral)
 * - Right: 👍 Me gusta (●○) -> ❤️ Me flipa (●●○) -> neutral · Hold ~1s -> ⭐ Ídolo (●●●)
 */
export const ArtistStatusBar: React.FC<ArtistStatusBarProps> = ({
  status,
  onChange,
  compact = false,
}) => {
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
    chargeScale,
    chargeProgress,
    chargeRotate,
    handlePressIn,
    handlePressOut,
    consumeLongPress,
  } = useIdolChargePress(status, () => {
    onChange('idol');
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
      onChange('neutral');
    } else if (isLike) {
      onChange('love');
    } else if (isLove) {
      onChange('neutral');
    } else {
      onChange('like');
    }
  };

  return (
    <View style={styles.row}>
      <Pressable
        onPress={() => onChange(isMuted ? 'neutral' : 'muted')}
        style={({ pressed }) => [
          styles.button,
          compact && styles.buttonCompact,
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
          size={compact ? 14 : 16}
          color={isMuted ? COLORS.muted : COLORS.textMuted}
        />
        <Text
          style={[
            styles.label,
            compact && styles.labelCompact,
            isMuted && { color: COLORS.muted, fontWeight: '700' },
          ]}
          numberOfLines={1}
        >
          No me gusta
        </Text>
      </Pressable>

      <Animated.View
        style={[
          styles.positiveWrap,
          { transform: [{ scale: chargeScale }, { rotate: chargeRotate }] },
        ]}
      >
        <Pressable
          onPress={handlePositivePress}
          onPressIn={handlePressIn}
          onPressOut={handlePressOut}
          style={({ pressed }) => [
            styles.button,
            styles.buttonFull,
            compact && styles.buttonCompact,
            isPositive && {
              backgroundColor: positiveSoftBg,
              borderColor: positiveColor,
            },
            isCharging && {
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
          <PopScale active={isPositive} triggerKey={popTriggerKey}>
            <Ionicons
              name={positiveIcon}
              size={compact ? 14 : 16}
              color={positiveColor}
            />
          </PopScale>
          <MicroSparkBurst burstKey={sparkState.key} color={sparkState.color} />
          <Text
            style={[
              styles.label,
              compact && styles.labelCompact,
              (isPositive || isCharging) && {
                color: positiveColor,
                fontWeight: '700',
              },
            ]}
            numberOfLines={1}
          >
            {positiveLabel}
          </Text>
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
        </Pressable>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.md,
  },
  positiveWrap: {
    width: '45%',
  },
  button: {
    width: '45%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  buttonFull: {
    width: '100%',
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
  buttonCompact: {
    paddingVertical: 7,
    paddingHorizontal: 8,
    gap: 5,
  },
  label: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  labelCompact: {
    fontSize: 11.5,
  },
  levelDots: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    marginLeft: 2,
  },
  levelDot: {
    width: 5,
    height: 5,
    borderRadius: 2.5,
    backgroundColor: 'rgba(255, 255, 255, 0.16)',
  },
  levelDotNextLoveHint: {
    backgroundColor: 'transparent',
    borderWidth: 1.2,
    borderColor: 'rgba(255, 77, 121, 0.72)',
  },
  levelDotNextIdolHint: {
    backgroundColor: 'transparent',
    borderWidth: 1.2,
    borderColor: 'rgba(255, 184, 48, 0.85)',
  },
  pressed: {
    opacity: 0.75,
  },
});
