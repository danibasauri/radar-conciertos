import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';

interface StatusOption {
  value: ArtistStatus;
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
    value: 'neutral',
    label: 'Neutral',
    shortLabel: 'Neutral',
    icon: 'remove-circle-outline',
    color: COLORS.neutral,
    softBg: COLORS.neutralSoft,
  },
  {
    value: 'muted',
    label: 'Silenciar',
    shortLabel: 'Muted',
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

export const ArtistStatusBar: React.FC<ArtistStatusBarProps> = ({
  status,
  onChange,
  compact = false,
}) => {
  return (
    <View style={styles.row}>
      {OPTIONS.map((opt) => {
        const active = status === opt.value;
        return (
          <Pressable
            key={opt.value}
            onPress={() => onChange(opt.value)}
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
            accessibilityLabel={opt.label}
          >
            <Ionicons
              name={opt.icon}
              size={compact ? 14 : 16}
              color={active ? opt.color : COLORS.textMuted}
            />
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
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  buttonCompact: {
    paddingVertical: 7,
    paddingHorizontal: 4,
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
