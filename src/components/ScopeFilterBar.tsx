import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { ActiveAffinityPalette } from '../state/paletteState';
import {
  RADAR_SCOPES,
  type RadarScopeIndex,
} from '../state/radarViewState';
import {
  COLORS,
  FONT_FAMILIES,
  getEventAffinityMeta,
  RADIUS,
  TABULAR_NUMS,
  THERMAL,
} from '../theme';
import type { RadarDayEventItem } from '../types';

/** Minimum event score to count as a hot/interesting plan (`PINTA BIEN`+). */
const HOT_PLAN_MIN_SCORE = 55;

export interface ScopeBandDelta {
  /** Number of additional warm/hot/peak plans introduced specifically by this scope band. */
  readonly count: number;
  /** Max calibrated thermal color (`warm` / `hot` / `peak`) among those plans (`null` if count === 0). */
  readonly color: string | null;
}

/**
 * Computes per-band hot-plan counts (`>= PINTA BIEN` or idol artist) and max thermal color
 * for a single day's unfiltered events, aligned 1:1 with `RADAR_SCOPES`
 * (`LOCAL`, `CERCA`, `ESCAPADA`, `EUROPA`).
 */
export function computeScopeBandDeltas(
  unfilteredDayEvents: readonly RadarDayEventItem[],
  palette?: Pick<ActiveAffinityPalette, 'thermal' | 'getEventAffinityMeta'>
): readonly ScopeBandDelta[] {
  const warmColor = palette ? palette.thermal.warm.solid : THERMAL.warm.solid;
  const peakColor = palette ? palette.thermal.peak.solid : THERMAL.peak.solid;
  const resolveAffinity = palette
    ? palette.getEventAffinityMeta
    : getEventAffinityMeta;

  return RADAR_SCOPES.map((spec) => {
    let count = 0;
    let maxScore = -Infinity;
    let hasIdol = false;

    for (const item of unfilteredDayEvents) {
      const tier = item.travelEffortTier ?? 4;
      if (tier < spec.minEffortTier || tier > spec.maxBandEffortTier) {
        continue;
      }
      const isIdolEvent = (item.idolArtists?.length ?? 0) > 0;
      if (item.score < HOT_PLAN_MIN_SCORE && !isIdolEvent) {
        continue;
      }
      count += 1;
      if (item.score > maxScore) {
        maxScore = item.score;
      }
      if (isIdolEvent) {
        hasIdol = true;
      }
    }

    if (count === 0) {
      return { count: 0, color: null };
    }

    const color =
      hasIdol && maxScore >= 105
        ? peakColor
        : maxScore >= HOT_PLAN_MIN_SCORE
        ? resolveAffinity(maxScore).textColor
        : warmColor;

    return { count, color };
  });
}

export interface ScopeFilterBarProps {
  activeScopeIndex: RadarScopeIndex;
  bandDeltas: readonly ScopeBandDelta[];
  onSelectScope: (next: RadarScopeIndex) => void;
}

const RULER_TICK_INDICES = Array.from({ length: 17 }, (_, i) => i);

/**
 * Row 1 calibrated cumulative distance range instrument shared across `RadarScreen` and `CalendarScreen`:
 * - V5 wrapping cumulative window (`0..k`) with a subtle Stark White right boundary and a
 *   graduated technical ruler along the bottom edge.
 * - Outer inactive stops (`idx > k`) show `+N` ONLY for warm/hot/peak plans (`>= PINTA BIEN`),
 *   always tinted with the active affinity palette.
 */
export const ScopeFilterBar: React.FC<ScopeFilterBarProps> = React.memo(
  ({ activeScopeIndex, bandDeltas, onSelectScope }) => {
    const activePct = `${((activeScopeIndex + 1) / RADAR_SCOPES.length) * 100}%` as const;
    const isFullScope = activeScopeIndex === RADAR_SCOPES.length - 1;
    const activeTickLimit = (activeScopeIndex + 1) * 4;

    return (
      <View style={styles.container} accessibilityRole="tablist">
        <View style={styles.frame}>
          {/* Cumulative wrapping fill covering stops 0..activeScopeIndex */}
          <View
            pointerEvents="none"
            style={[
              styles.activeWindow,
              { width: activePct },
              !isFullScope && styles.activeWindowRightEdge,
            ]}
          />

          {/* Vertically centered 4-column label strip */}
          <View style={styles.labelsRow}>
            {RADAR_SCOPES.map((spec) => {
              const isIncluded = spec.index <= activeScopeIndex;
              const isSelectedTip = spec.index === activeScopeIndex;
              const delta = bandDeltas[spec.index];
              const showDelta = !isIncluded && Boolean(delta && delta.count > 0);

              return (
                <Pressable
                  key={spec.id}
                  onPress={() => onSelectScope(spec.index)}
                  style={({ pressed }) => [
                    styles.segment,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="tab"
                  accessibilityState={{ selected: isSelectedTip }}
                  accessibilityLabel={
                    showDelta
                      ? `${spec.accessibilityLabel}, añade ${delta.count} ${
                          delta.count === 1
                            ? 'plan destacado'
                            : 'planes destacados'
                        }`
                      : spec.accessibilityLabel
                  }
                >
                  <Text
                    style={[
                      styles.label,
                      isIncluded && styles.labelIncluded,
                      isSelectedTip && styles.labelTip,
                    ]}
                    numberOfLines={1}
                  >
                    {spec.label}
                  </Text>
                  {showDelta && delta && (
                    <Text
                      style={[
                        styles.deltaText,
                        delta.color ? { color: delta.color } : null,
                      ]}
                      numberOfLines={1}
                    >
                      +{delta.count}
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </View>

          {/* Bottom graduated technical ruler (16 calibrated intervals across 4 scopes) */}
          <View pointerEvents="none" style={styles.rulerTrack}>
            <View style={[styles.rulerActiveFill, { width: activePct }]} />
            <View style={styles.rulerTicksRow}>
              {RULER_TICK_INDICES.map((tickIdx) => {
                const isEdge = tickIdx === 0 || tickIdx === 16;
                const isMajor = tickIdx % 4 === 0;
                const isActive = tickIdx <= activeTickLimit;
                return (
                  <View
                    key={tickIdx}
                    style={[
                      styles.rulerTick,
                      isMajor ? styles.rulerTickMajor : styles.rulerTickMinor,
                      isEdge
                        ? styles.rulerTickHidden
                        : isActive
                        ? styles.rulerTickActive
                        : styles.rulerTickInactive,
                    ]}
                  />
                );
              })}
            </View>
          </View>
        </View>
      </View>
    );
  }
);

const styles = StyleSheet.create({
  container: {
    backgroundColor: COLORS.background,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 7,
  },
  frame: {
    position: 'relative',
    backgroundColor: '#0C0C10',
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  activeWindow: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.09)',
  },
  activeWindowRightEdge: {
    borderRightWidth: 1.5,
    borderRightColor: COLORS.accent,
  },
  labelsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 34,
    zIndex: 2,
  },
  segment: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 2,
  },
  label: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 14,
    lineHeight: 16,
    letterSpacing: 0.75,
    color: COLORS.textMuted,
  },
  labelIncluded: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    color: '#D1D5DB',
  },
  labelTip: {
    fontFamily: FONT_FAMILIES.displayBold,
    color: COLORS.accent,
  },
  deltaText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13,
    lineHeight: 15,
    letterSpacing: 0.2,
    color: COLORS.thermalWarm,
    ...TABULAR_NUMS,
  },
  rulerTrack: {
    height: 6,
    backgroundColor: '#09090D',
    borderTopWidth: 1,
    borderTopColor: '#1E1E28',
    position: 'relative',
    justifyContent: 'flex-end',
  },
  rulerActiveFill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(255, 255, 255, 0.18)',
  },
  rulerTicksRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    justifyContent: 'space-between',
    width: '100%',
    height: '100%',
  },
  rulerTick: {
    width: 1,
  },
  rulerTickMajor: {
    height: 5,
  },
  rulerTickMinor: {
    height: 3,
  },
  rulerTickHidden: {
    backgroundColor: 'transparent',
  },
  rulerTickActive: {
    backgroundColor: 'rgba(255, 255, 255, 0.78)',
  },
  rulerTickInactive: {
    backgroundColor: '#2E2E3B',
  },
  pressed: {
    opacity: 0.72,
  },
});
