import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { ArtistStatus } from '../types';

export type ToggleableArtistStatus = Exclude<ArtistStatus, 'neutral'>;

interface ActionDef {
  value: ToggleableArtistStatus;
  icon: keyof typeof Ionicons.glyphMap;
  label: string;
  accessibilityLabel: string;
  color: string;
  softBg: string;
}

const ACTIONS: ActionDef[] = [
  {
    value: 'love',
    icon: 'heart',
    label: 'Love',
    accessibilityLabel: 'Imprescindible (love)',
    color: COLORS.love,
    softBg: COLORS.loveSoft,
  },
  {
    value: 'like',
    icon: 'thumbs-up',
    label: 'Like',
    accessibilityLabel: 'Me gusta (like)',
    color: COLORS.like,
    softBg: COLORS.likeSoft,
  },
  {
    value: 'muted',
    icon: 'ban',
    label: 'No',
    accessibilityLabel: 'Silenciar artista',
    color: COLORS.muted,
    softBg: COLORS.mutedSoft,
  },
];

interface ArtistQuickActionsProps {
  status: ArtistStatus;
  onToggle: (targetStatus: ToggleableArtistStatus) => void;
  /** Icon-only compact pills for inline multi-artist rows; labeled pills for single-artist bars */
  variant?: 'icons' | 'labeled';
}

/**
 * Compact 3-button toggle (❤️ 👍 🚫). Pressing the active status resets it to `neutral`.
 */
export const ArtistQuickActions: React.FC<ArtistQuickActionsProps> = ({
  status,
  onToggle,
  variant = 'icons',
}) => {
  const isLabeled = variant === 'labeled';

  return (
    <View style={[styles.row, isLabeled && styles.rowLabeled]}>
      {ACTIONS.map((action) => {
        const active = status === action.value;
        return (
          <Pressable
            key={action.value}
            onPress={(e) => {
              e.stopPropagation();
              onToggle(action.value);
            }}
            hitSlop={4}
            style={({ pressed }) => [
              isLabeled ? styles.labeledBtn : styles.iconBtn,
              active && {
                backgroundColor: action.softBg,
                borderColor: action.color,
              },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: active }}
            accessibilityLabel={
              active
                ? `Quitar ${action.accessibilityLabel}`
                : action.accessibilityLabel
            }
          >
            <Ionicons
              name={action.icon}
              size={isLabeled ? 14 : 13}
              color={active ? action.color : COLORS.textMuted}
            />
            {isLabeled && (
              <Text
                style={[
                  styles.label,
                  active && { color: action.color, fontWeight: '700' },
                ]}
              >
                {action.label}
              </Text>
            )}
          </Pressable>
        );
      })}
    </View>
  );
};

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  rowLabeled: {
    flex: 1,
    gap: SPACING.xs,
  },
  iconBtn: {
    width: 30,
    height: 28,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  labeledBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 7,
    paddingHorizontal: 6,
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
