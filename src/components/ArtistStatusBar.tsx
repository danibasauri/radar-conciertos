import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';
import { MicroSparkBurst, PopScale } from './GamificationEffects';

type ActiveArtistStatus = Exclude<ArtistStatus, 'neutral'>;

interface StatusOption {
  value: ActiveArtistStatus;
  label: string;
  shortLabel: string;
  icon: keyof typeof Ionicons.glyphMap;
  color: string;
  softBg: string;
}

const OPTIONS: StatusOption[] = [
  {
    value: 'love',
    label: 'Imprescindible',
    shortLabel: 'Love',
    icon: 'heart',
    color: COLORS.love,
    softBg: COLORS.loveSoft,
  },
  {
    value: 'like',
    label: 'Me gusta',
    shortLabel: 'Like',
    icon: 'thumbs-up',
    color: COLORS.like,
    softBg: COLORS.likeSoft,
  },
  {
    value: 'muted',
    label: 'Alehese',
    shortLabel: 'Alehese',
    icon: 'ban',
    color: COLORS.muted,
    softBg: COLORS.mutedSoft,
  },
];

interface ArtistStatusBarProps {
  status: ArtistStatus;
  onChange: (nextStatus: ArtistStatus) => void;
  compact?: boolean;
}

/**
 * 3-button toggle bar (Love / Like / Silenciar).
 * Tapping the currently active status clears it back to `neutral`.
 */
export const ArtistStatusBar: React.FC<ArtistStatusBarProps> = ({
  status,
  onChange,
  compact = false,
}) => {
  const [loveBurstKey, setLoveBurstKey] = useState(0);
  const prevStatusRef = useRef<ArtistStatus>(status);

  useEffect(() => {
    if (status === 'love' && prevStatusRef.current !== 'love') {
      setLoveBurstKey((k) => k + 1);
    }
    prevStatusRef.current = status;
  }, [status]);

  return (
    <View style={styles.row}>
      {OPTIONS.map((opt) => {
        const active = status === opt.value;
        const shouldPop = active && opt.value !== 'muted';
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(active ? 'neutral' : opt.value)}
            style={({ pressed }) => [
              styles.button,
              compact && styles.buttonCompact,
              active && {
                backgroundColor: opt.softBg,
                borderColor: opt.color,
              },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={
              active ? `Quitar ${opt.label}` : opt.label
            }
          >
            <PopScale active={shouldPop}>
              <Ionicons
                name={opt.icon}
                size={compact ? 14 : 16}
                color={active ? opt.color : COLORS.textMuted}
              />
            </PopScale>
            {opt.value === 'love' && (
              <MicroSparkBurst burstKey={loveBurstKey} color={COLORS.love} />
            )}
            <Text
              style={[
                styles.label,
                compact && styles.labelCompact,
                active && { color: opt.color, fontWeight: '700' },
              ]}
              numberOfLines={1}
            >
              {compact ? opt.shortLabel : opt.label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  button: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  buttonCompact: {
    paddingVertical: 7,
    paddingHorizontal: 6,
    gap: 4,
  },
  label: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  labelCompact: {
    fontSize: 11,
  },
  pressed: {
    opacity: 0.75,
  },
});
