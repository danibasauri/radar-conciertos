import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';
import { MicroSparkBurst, PopScale } from './GamificationEffects';

interface ArtistStatusBarProps {
  status: ArtistStatus;
  onChange: (nextStatus: ArtistStatus) => void;
  compact?: boolean;
}

/**
 * Consistent 2-button artist rating bar matching the card actions:
 * - Left:  👎 No me gusta (toggles muted <-> neutral)
 * - Right: 👍 Me gusta (●○) -> ❤️ Me flipa (●●) -> neutral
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
  const positiveLabel = isLove
    ? compact
      ? 'Me flipa'
      : 'Me flipa'
    : 'Me gusta';

  const handlePositivePress = () => {
    if (isLike) {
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

      <Pressable
        onPress={handlePositivePress}
        style={({ pressed }) => [
          styles.button,
          compact && styles.buttonCompact,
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
            isPositive && { color: positiveColor, fontWeight: '700' },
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
      </Pressable>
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
  levelDotNextHint: {
    backgroundColor: 'transparent',
    borderWidth: 1.2,
    borderColor: 'rgba(255, 77, 121, 0.72)',
  },
  pressed: {
    opacity: 0.75,
  },
});
