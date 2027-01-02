import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import {
  useSignalFaderSettings,
  type SignalIconStyle,
} from '../state/faderSettings';
import { useAffinityPalette } from '../state/paletteState';
import { COLORS, FONT_FAMILIES, RADIUS } from '../theme';
import type { ArtistStatus } from '../types';

export interface SignalBarsIconProps {
  status: ArtistStatus;
  /** Compact size for inline fader stops vs default trigger size vs large HUD active stop. */
  size?: 'sm' | 'md' | 'lg';
  /** When rendered inside an inactive stop row in the fader overlay, renders dimmed monochrome bars. */
  dimmed?: boolean;
  /** Optional explicit style override (defaults to user's persisted Settings choice). */
  iconStyle?: SignalIconStyle;
}

/** Carbon-black unlit LED appearance for neutral (0) and unlit upper segments. */
const CARBON_LED_BG = '#0A0A0E';
const CARBON_LED_BORDER = '#363646';
const DIMMED_LED_BG = '#0D0D12';
const DIMMED_LED_BORDER = '#252532';

/**
 * Pure vertical 3-LED Signal meter + hardware `OFF` switch badge:
 * - `muted` (-1): crisp dry-crimson `OFF` badge
 * - `neutral` (0): 3 carbon-black filled LED segments (unlit / standby, zero wireframe outline)
 * - `like` (+1) / `love` (+2) / `idol` (+3): lights 1 / 2 / 3 segments from bottom to top
 *   in the active thermal palette (`vu-uniform`, `vu-pyramid`, or `column-meter`).
 */
export const SignalBarsIcon: React.FC<SignalBarsIconProps> = React.memo(
  ({ status, size = 'md', dimmed = false, iconStyle }) => {
    const { thermal } = useAffinityPalette();
    const { iconStyle: configuredStyle } = useSignalFaderSettings();
    const resolvedStyle = iconStyle ?? configuredStyle;
    const isSm = size === 'sm';
    const isLg = size === 'lg';

    if (status === 'muted') {
      return (
        <View
          style={[
            styles.offBadge,
            isSm && styles.offBadgeSm,
            isLg && styles.offBadgeLg,
            dimmed && styles.offBadgeDimmed,
          ]}
        >
          <Text
            style={[
              styles.offText,
              isSm && styles.offTextSm,
              isLg && styles.offTextLg,
              dimmed && styles.offTextDimmed,
            ]}
          >
            OFF
          </Text>
        </View>
      );
    }

    const level =
      status === 'idol'
        ? 3
        : status === 'love'
        ? 2
        : status === 'like'
        ? 1
        : 0;

    const activeColor = dimmed
      ? COLORS.textMuted
      : level === 3
      ? thermal.peak.solid
      : level === 2
      ? thermal.hot.solid
      : level === 1
      ? thermal.warm.solid
      : CARBON_LED_BG;

    // Top-to-bottom segment definitions (slot 3 = top, slot 2 = mid, slot 1 = bottom)
    const segments: ReadonlyArray<{ slot: 3 | 2 | 1; width: number; height: number }> =
      resolvedStyle === 'vu-pyramid'
        ? isSm
          ? [
              { slot: 3, width: 14, height: 3.4 },
              { slot: 2, width: 10.5, height: 3.4 },
              { slot: 1, width: 7, height: 3.4 },
            ]
          : isLg
          ? [
              { slot: 3, width: 22, height: 5 },
              { slot: 2, width: 16.5, height: 5 },
              { slot: 1, width: 11, height: 5 },
            ]
          : [
              { slot: 3, width: 17, height: 4 },
              { slot: 2, width: 13, height: 4 },
              { slot: 1, width: 9, height: 4 },
            ]
        : resolvedStyle === 'column-meter'
        ? isSm
          ? [
              { slot: 3, width: 6.5, height: 4 },
              { slot: 2, width: 6.5, height: 4 },
              { slot: 1, width: 6.5, height: 4 },
            ]
          : isLg
          ? [
              { slot: 3, width: 10, height: 6 },
              { slot: 2, width: 10, height: 6 },
              { slot: 1, width: 10, height: 6 },
            ]
          : [
              { slot: 3, width: 8, height: 4.8 },
              { slot: 2, width: 8, height: 4.8 },
              { slot: 1, width: 8, height: 4.8 },
            ]
        : // 'vu-uniform' (V-A: 3 stacked horizontal LED bars)
        isSm
        ? [
            { slot: 3, width: 13, height: 3.4 },
            { slot: 2, width: 13, height: 3.4 },
            { slot: 1, width: 13, height: 3.4 },
          ]
        : isLg
        ? [
            { slot: 3, width: 20, height: 5 },
            { slot: 2, width: 20, height: 5 },
            { slot: 1, width: 20, height: 5 },
          ]
        : [
            { slot: 3, width: 15.5, height: 4 },
            { slot: 2, width: 15.5, height: 4 },
            { slot: 1, width: 15.5, height: 4 },
          ];

    const gap = isSm ? 2 : isLg ? 3 : 2.5;

    return (
      <View style={[styles.stackCol, { gap }]}>
        {segments.map((seg) => {
          const lit = level >= seg.slot;
          return (
            <View
              key={seg.slot}
              style={[
                styles.segment,
                {
                  width: seg.width,
                  height: seg.height,
                  backgroundColor: lit
                    ? activeColor
                    : dimmed
                    ? DIMMED_LED_BG
                    : CARBON_LED_BG,
                  borderColor: lit
                    ? activeColor
                    : dimmed
                    ? DIMMED_LED_BORDER
                    : CARBON_LED_BORDER,
                },
              ]}
            />
          );
        })}
      </View>
    );
  }
);

const styles = StyleSheet.create({
  stackCol: {
    flexDirection: 'column',
    alignItems: 'center',
    justifyContent: 'center',
  },
  segment: {
    borderWidth: 1,
    borderRadius: 1,
  },
  offBadge: {
    paddingHorizontal: 5,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    borderWidth: 1,
    borderColor: 'rgba(184, 74, 84, 0.55)',
    backgroundColor: 'rgba(184, 74, 84, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  offBadgeSm: {
    paddingHorizontal: 4,
    paddingVertical: 1,
  },
  offBadgeLg: {
    paddingHorizontal: 7,
    paddingVertical: 3,
  },
  offBadgeDimmed: {
    borderColor: COLORS.border,
    backgroundColor: 'transparent',
  },
  offText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    lineHeight: 14,
    letterSpacing: 0.7,
    color: COLORS.discardFeedback,
  },
  offTextSm: {
    fontSize: 11,
    lineHeight: 13,
  },
  offTextLg: {
    fontSize: 14,
    lineHeight: 16,
    letterSpacing: 0.85,
  },
  offTextDimmed: {
    color: COLORS.textMuted,
  },
});
