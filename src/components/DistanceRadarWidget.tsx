import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';

export interface DistanceRingOption {
  id: string;
  label: string;
  shortLabel: string;
  rangeLabel: string;
  minEffortTier: number;
  maxBandEffortTier: number;
  /** Maximum travel effort tier included when this filter is active (`null` = all tiers) */
  maxEffortTier: number | null;
  accessibilityLabel: string;
}

export interface DistanceRingMeta {
  hasEvents: boolean;
  count: number;
  color: string | null;
}

export const DISTANCE_RING_OPTIONS: DistanceRingOption[] = [
  {
    id: 'local',
    label: 'Loc',
    shortLabel: 'Local / metro',
    rangeLabel: 'Andando o transporte público (~≤ 28 km)',
    minEffortTier: 0,
    maxBandEffortTier: 0,
    maxEffortTier: 0,
    accessibilityLabel: 'Solo planes locales o en transporte público',
  },
  {
    id: 'near',
    label: 'Cer',
    shortLabel: 'Escapada cercana',
    rangeLabel: 'Coche o bus ida y vuelta (~≤ 140 km)',
    minEffortTier: 1,
    maxBandEffortTier: 1,
    maxEffortTier: 1,
    accessibilityLabel: 'Hasta escapada cercana en coche o bus',
  },
  {
    id: 'weekend',
    label: 'Fin',
    shortLabel: 'Finde fuera',
    rangeLabel: 'Coche largo o vuelo interno (~≤ 650 km)',
    minEffortTier: 2,
    maxBandEffortTier: 2,
    maxEffortTier: 2,
    accessibilityLabel: 'Hasta escapada de fin de semana',
  },
  {
    id: 'all',
    label: '∞',
    shortLabel: 'Todo · Europa',
    rangeLabel: 'Incluye vuelos europeos y festivales lejanos',
    minEffortTier: 3,
    maxBandEffortTier: 4,
    maxEffortTier: null,
    accessibilityLabel: 'Sin límite, incluye toda Europa',
  },
];

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return COLORS.surface;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return COLORS.surface;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/**
 * 4 concentric rings (outermost = >120km, 3rd = 60-120km, 2nd = 20-60km, center dot = <=20km).
 * Clean 3px dark gap between each ring so every thermal band reads clearly at a glance.
 */
const RING_SPECS = [
  { index: 3, size: 42, borderWidth: 2.5, isDot: false },
  { index: 2, size: 31, borderWidth: 2.5, isDot: false },
  { index: 1, size: 20, borderWidth: 2.5, isDot: false },
  { index: 0, size: 9, borderWidth: 0, isDot: true },
] as const;

interface DistanceRadarButtonProps {
  rings: DistanceRingMeta[];
  maxEffortTier: number | null;
  onPress: () => void;
}

export const DistanceRadarButton: React.FC<DistanceRadarButtonProps> = React.memo(
  ({ rings, maxEffortTier, onPress }) => {
    const activeOption =
      maxEffortTier !== null
        ? DISTANCE_RING_OPTIONS.find((o) => o.maxEffortTier === maxEffortTier)
        : undefined;
    const activeMaxIndex =
      maxEffortTier === null
        ? DISTANCE_RING_OPTIONS.length - 1
        : DISTANCE_RING_OPTIONS.findIndex((o) => o.maxEffortTier === maxEffortTier);

    const activeBadgeLabel = activeOption?.label ?? null;

    return (
      <Pressable
        onPress={onPress}
        hitSlop={6}
        style={({ pressed }) => [styles.radarBtn, pressed && styles.pressed]}
        accessibilityRole="button"
        accessibilityLabel={
          activeOption
            ? `Alcance del radar, filtro activo: ${activeOption.shortLabel}`
            : 'Alcance del radar, sin límite'
        }
      >
        <View style={styles.ringsCanvas}>
          {RING_SPECS.map((spec) => {
            const meta = rings[spec.index];
            const excluded = activeMaxIndex >= 0 && spec.index > activeMaxIndex;
            const color = meta?.hasEvents && meta.color ? meta.color : null;

            if (spec.isDot) {
              const bg = excluded
                ? 'rgba(255, 255, 255, 0.08)'
                : color ?? 'rgba(255, 255, 255, 0.18)';
              return (
                <View
                  key={spec.index}
                  style={[
                    styles.centerDot,
                    {
                      width: spec.size,
                      height: spec.size,
                      borderRadius: spec.size / 2,
                      backgroundColor: bg,
                    },
                  ]}
                />
              );
            }

            const borderColor = excluded
              ? 'rgba(255, 255, 255, 0.07)'
              : color ?? 'rgba(255, 255, 255, 0.14)';

            return (
              <View
                key={spec.index}
                style={[
                  styles.ring,
                  {
                    width: spec.size,
                    height: spec.size,
                    borderRadius: spec.size / 2,
                    borderWidth: spec.borderWidth,
                    borderColor,
                  },
                ]}
              />
            );
          })}
        </View>

        {activeBadgeLabel && (
          <View style={styles.filterBadge}>
            <Text style={styles.filterBadgeText}>{activeBadgeLabel}</Text>
          </View>
        )}
      </Pressable>
    );
  }
);

interface DistanceRadarPopoverProps {
  visible: boolean;
  bottomOffset: number;
  rings: DistanceRingMeta[];
  maxEffortTier: number | null;
  onSelectEffort: (maxTier: number | null) => void;
  onClose: () => void;
}

export const DistanceRadarPopover: React.FC<DistanceRadarPopoverProps> = ({
  visible,
  bottomOffset,
  rings,
  maxEffortTier,
  onSelectEffort,
  onClose,
}) => {
  if (!visible) return null;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View style={styles.popoverOverlay}>
        <Pressable
          style={styles.popoverBackdrop}
          onPress={onClose}
          accessibilityLabel="Cerrar alcance del radar"
        />

        <View style={[styles.popoverCard, { bottom: bottomOffset }]}>
          <View style={styles.popoverHeader}>
            <View style={styles.popoverTitleRow}>
              <Ionicons name="radio-outline" size={15} color={COLORS.accent} />
              <Text style={styles.popoverTitle}>Alcance del radar</Text>
            </View>
            {maxEffortTier !== null && (
              <Pressable
                onPress={() => {
                  onSelectEffort(null);
                  onClose();
                }}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.resetFilterBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.resetFilterText}>Ver todo</Text>
              </Pressable>
            )}
          </View>

          <View style={styles.optionsList}>
            {DISTANCE_RING_OPTIONS.map((opt, idx) => {
              const meta = rings[idx];
              const isSelected = maxEffortTier === opt.maxEffortTier;
              const pillColor = meta?.hasEvents ? meta.color : null;

              return (
                <Pressable
                  key={opt.id}
                  onPress={() => {
                    onSelectEffort(opt.maxEffortTier);
                    onClose();
                  }}
                  style={({ pressed }) => [
                    styles.optionRow,
                    isSelected && styles.optionRowSelected,
                    pillColor && isSelected
                      ? {
                          borderColor: pillColor,
                          backgroundColor: hexToRgba(pillColor, 0.16),
                        }
                      : null,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={opt.accessibilityLabel}
                >
                  {/* Visual indicator matching the ring position (center dot -> outer ring) */}
                  <View style={styles.optionRingPreview}>
                    {idx === 0 ? (
                      <View
                        style={[
                          styles.previewDot,
                          {
                            backgroundColor:
                              pillColor ?? 'rgba(255, 255, 255, 0.2)',
                          },
                        ]}
                      />
                    ) : (
                      <View
                        style={[
                          styles.previewRing,
                          {
                            width: 12 + idx * 3,
                            height: 12 + idx * 3,
                            borderRadius: (12 + idx * 3) / 2,
                            borderColor:
                              pillColor ?? 'rgba(255, 255, 255, 0.2)',
                          },
                        ]}
                      />
                    )}
                  </View>

                  <View style={styles.optionTextCol}>
                    <Text style={styles.optionTitle}>{opt.shortLabel}</Text>
                    <Text style={styles.optionSub}>{opt.rangeLabel}</Text>
                  </View>

                  <View style={styles.optionRight}>
                    <Text
                      style={[
                        styles.optionCount,
                        !meta?.hasEvents && styles.optionCountMuted,
                        pillColor ? { color: pillColor } : null,
                      ]}
                    >
                      {meta?.count
                        ? `${meta.count} ${meta.count === 1 ? 'plan' : 'planes'}`
                        : '—'}
                    </Text>
                    {isSelected && (
                      <Ionicons
                        name="checkmark-circle"
                        size={17}
                        color={pillColor ?? COLORS.accent}
                      />
                    )}
                  </View>
                </Pressable>
              );
            })}
          </View>
        </View>
      </View>
    </Modal>
  );
};

const styles = StyleSheet.create({
  radarBtn: {
    width: 46,
    height: 46,
    borderRadius: 23,
    alignItems: 'center',
    justifyContent: 'center',
    position: 'relative',
  },
  ringsCanvas: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#10141C',
    alignItems: 'center',
    justifyContent: 'center',
  },
  ring: {
    position: 'absolute',
  },
  centerDot: {
    position: 'absolute',
  },
  filterBadge: {
    position: 'absolute',
    right: -2,
    bottom: -1,
    minWidth: 20,
    height: 15,
    paddingHorizontal: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
    borderWidth: 1.5,
    borderColor: COLORS.surfaceFloating,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterBadgeText: {
    fontSize: 8.5,
    fontWeight: '800',
    color: '#FFFFFF',
    lineHeight: 10,
  },
  popoverOverlay: {
    flex: 1,
  },
  popoverBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.52)',
  },
  popoverCard: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    backgroundColor: COLORS.surfaceFloating,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.borderFloating,
    padding: SPACING.md,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.58,
    shadowRadius: 22,
    elevation: 18,
  },
  popoverHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginBottom: SPACING.sm,
  },
  popoverTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  popoverTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  resetFilterBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  resetFilterText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  optionsList: {
    gap: 6,
  },
  optionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 11,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  optionRowSelected: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  optionRingPreview: {
    width: 24,
    height: 24,
    alignItems: 'center',
    justifyContent: 'center',
  },
  previewDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
  previewRing: {
    borderWidth: 2.5,
  },
  optionTextCol: {
    flex: 1,
  },
  optionTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  optionSub: {
    fontSize: 11,
    color: COLORS.textMuted,
    marginTop: 1,
  },
  optionRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  optionCount: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  optionCountMuted: {
    color: COLORS.textSubtle,
  },
  pressed: {
    opacity: 0.72,
  },
});
