import type { TextStyle } from 'react-native';
import {
  AFFINITY_PALETTES,
  getEventAffinityMetaForTiers,
  type EventAffinityLabel,
  type EventAffinityMeta,
  type ThermalLevel,
  type ThermalTierSpec,
} from './themePalettes';

export {
  AFFINITY_PALETTES,
  AFFINITY_PALETTE_LIST,
  DEFAULT_AFFINITY_PALETTE_ID,
  getEventAffinityMetaForTiers,
  parseAffinityPaletteId,
  type AffinityPaletteDefinition,
  type AffinityPaletteId,
  type EventAffinityLabel,
  type EventAffinityMeta,
  type ThermalLevel,
  type ThermalTierSpec,
} from './themePalettes';

/**
 * Industrial Monochrome + "Brasa Calibrada" Thermal Scale Design Tokens.
 * See `DESIGN_SYSTEM.md` in project root for full usage rules.
 */

export const FONT_FAMILIES = {
  displayMedium: 'BarlowCondensed_500Medium',
  displaySemiBold: 'BarlowCondensed_600SemiBold',
  displayBold: 'BarlowCondensed_700Bold',
  displayExtraBold: 'BarlowCondensed_800ExtraBold',
} as const;

/** Tabular numerals for aligned hours, prices, distances, scores and calendar days. */
export const TABULAR_NUMS: Pick<TextStyle, 'fontVariant'> = {
  fontVariant: ['tabular-nums'],
};

/**
 * Note on Android font rendering: never mix numeric `fontWeight` with explicit
 * `BarlowCondensed_*` static font families, or Android may fall back to Roboto.
 */
export const TYPOGRAPHY = {
  heroTitle: {
    fontFamily: FONT_FAMILIES.displayExtraBold,
    fontSize: 33,
    lineHeight: 36,
    letterSpacing: 0.4,
  } satisfies TextStyle,
  screenTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 27,
    lineHeight: 31,
    letterSpacing: 0.5,
  } satisfies TextStyle,
  sectionTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 24,
    letterSpacing: 0.6,
  } satisfies TextStyle,
  cardTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 23,
    lineHeight: 26,
    letterSpacing: 0.25,
  } satisfies TextStyle,
  tabLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: 0.9,
  } satisfies TextStyle,
  ctaLabel: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17,
    lineHeight: 20,
    letterSpacing: 1.0,
  } satisfies TextStyle,
  badgeLabel: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    lineHeight: 16,
    letterSpacing: 0.8,
  } satisfies TextStyle,
  metricValue: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 31,
    lineHeight: 33,
    fontVariant: ['tabular-nums'],
  } satisfies TextStyle,
  body: {
    fontSize: 15,
    lineHeight: 21,
  } satisfies TextStyle,
  meta: {
    fontSize: 13.5,
    lineHeight: 18,
  } satisfies TextStyle,
  metaTabular: {
    fontSize: 13.5,
    lineHeight: 18,
    fontVariant: ['tabular-nums'],
  } satisfies TextStyle,
  micro: {
    fontSize: 12,
    lineHeight: 16,
  } satisfies TextStyle,
} as const;

/**
 * Escala térmica oficial («Cobre»).
 */
export const THERMAL: Record<ThermalLevel, ThermalTierSpec> =
  AFFINITY_PALETTES.cobre.thermal;

export const AFFINITY_TIERS: Record<ThermalLevel, EventAffinityMeta> =
  AFFINITY_PALETTES.cobre.affinityTiers;

/**
 * Maps an event affinity score to its default calibrated Brasa Calibrada label & colors.
 * Thresholds:
 *  < 15  -> SIN SEÑAL
 *  15-54 -> EN RADAR
 *  55-104 -> PINTA BIEN
 *  105-219 -> PLANAZO
 *  >= 220 -> IMPERDIBLE
 */
export function getEventAffinityMeta(score: number): EventAffinityMeta {
  return getEventAffinityMetaForTiers(score, AFFINITY_TIERS);
}

/**
 * Maps normalized heat intensity `[0, 1]` (used by calendar cells & scope deltas)
 * to its calibrated thermal tier spec.
 */
export function getThermalTierFromIntensity(
  intensity: number,
  hasEvents = true
): ThermalTierSpec {
  if (!hasEvents) return THERMAL.discard;
  if (intensity >= 0.9) return THERMAL.peak;
  if (intensity >= 0.55) return THERMAL.hot;
  if (intensity >= 0.25) return THERMAL.warm;
  if (intensity > 0) return THERMAL.neutral;
  return THERMAL.discard;
}

export const COLORS = {
  // Canonical industrial monochrome surfaces (calibrated contrast over deep #060608 canvas)
  background: '#060608',
  surface: '#14141A',
  surfaceElevated: '#1D1D26',
  border: '#282833',
  borderStrong: '#3C3C4A',

  // Canonical typography hierarchy
  textPrimary: '#F4F4F6',
  textSecondary: '#9CA3AF',
  textMuted: '#6B7280',

  // Unique structural accent (Stark White)
  accent: '#FFFFFF',
  onAccent: '#060608',
  accentSoft: 'rgba(255, 255, 255, 0.10)',

  // Brasa Calibrada thermal palette
  thermalDiscard: THERMAL.discard.solid,
  thermalNeutral: THERMAL.neutral.solid,
  thermalWarm: THERMAL.warm.solid,
  thermalHot: THERMAL.hot.solid,
  thermalPeak: THERMAL.peak.solid,
  /** Cold steel-slate for OFF (-1) & negative signal — unmistakably distinct from warm Obsesión (+3). */
  discardFeedback: '#7B92B2',
  discardFeedbackSoft: 'rgba(123, 146, 178, 0.16)',
  /** Dedicated destructive/error red reserved strictly for reset/crash states. */
  danger: '#DC3545',
  dangerSoft: 'rgba(220, 53, 69, 0.15)',

  // Artist rating semantics (aligned 1:1 with Brasa Calibrada)
  like: THERMAL.warm.solid,
  likeSoft: THERMAL.warm.soft,
  love: THERMAL.hot.solid,
  loveSoft: THERMAL.hot.soft,
  idol: THERMAL.peak.solid,
  idolSoft: THERMAL.peak.soft,
  muted: '#7B92B2',
  mutedSoft: 'rgba(123, 146, 178, 0.16)',

  // Event intent semantics (discrete monochrome, never shouting)
  going: '#FFFFFF',
  goingSoft: 'rgba(255, 255, 255, 0.10)',
  wouldGo: '#F4F4F6',
  wouldGoSoft: 'rgba(244, 244, 246, 0.10)',
  passed: '#64748B',
  passedSoft: 'rgba(100, 116, 139, 0.16)',

  // Legacy aliases kept temporarily during phased migration (Turnos 2-6)
  bg: '#060608',
  surfaceFloating: '#1D1D26',
  surfaceFloatingPlayer: '#1D1D26',
  borderFloating: '#3C3C4A',
  text: '#F4F4F6',
  textSubtle: '#6B7280',
  spotify: '#F4F4F6',
  youtube: '#F4F4F6',
} as const;

export const SPACING = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 20,
  xxl: 24,
} as const;

export const RADIUS = {
  none: 0,
  xs: 2,
  sm: 3,
  md: 4,
  lg: 4,
  /** Reserved strictly for tiny 4-6px status dots, never buttons or cards. */
  dot: 999,
  /** Legacy alias kept during phased migration; new components must use sm (3) or md (4). */
  pill: 999,
} as const;

export const LAYOUT = {
  heroHeight: 252,
  thermalBarWidth: 4,
  tabBarHeight: 62,
  miniPlayerHeight: 68,
} as const;

/** Extra bottom clearance for scrollable lists while the audio mini-player is active. */
export const FLOATING_AUDIO_PLAYER_CLEARANCE = 86;
