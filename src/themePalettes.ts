export type ThermalLevel = 'discard' | 'neutral' | 'warm' | 'hot' | 'peak';

export interface ThermalTierSpec {
  readonly level: ThermalLevel;
  readonly solid: string;
  readonly soft: string;
  /** Option A calendar surface: darkened tint guaranteeing high contrast for white day numbers. */
  readonly cellBg: string;
  /** Option A calendar 1px crisp border. */
  readonly cellBorder: string;
}

export type EventAffinityLabel =
  | 'SIN SEÑAL'
  | 'EN RADAR'
  | 'PINTA BIEN'
  | 'PLANAZO'
  | 'IMPERDIBLE';

export interface EventAffinityMeta {
  readonly level: ThermalLevel;
  readonly label: EventAffinityLabel;
  /** Text/badge color (readable on dark surfaces). */
  readonly textColor: string;
  /** 4px vertical thermal bar color. */
  readonly barColor: string;
  readonly softBg: string;
  readonly cellBg: string;
  readonly cellBorder: string;
}

export type AffinityPaletteId = 'cobre';

export interface AffinityPaletteDefinition {
  readonly id: AffinityPaletteId;
  readonly label: string;
  readonly description: string;
  readonly thermal: Record<ThermalLevel, ThermalTierSpec>;
  readonly affinityTiers: Record<ThermalLevel, EventAffinityMeta>;
}

const DISCARD_TIER: ThermalTierSpec = {
  level: 'discard',
  solid: '#2A2E38',
  soft: 'rgba(42, 46, 56, 0.24)',
  cellBg: '#111218',
  cellBorder: '#282833',
};

const NEUTRAL_SLATE_TIER: ThermalTierSpec = {
  level: 'neutral',
  solid: '#64748B',
  soft: 'rgba(100, 116, 139, 0.18)',
  cellBg: '#13161E',
  cellBorder: '#262D3B',
};

function buildAffinityTiers(
  thermal: Record<ThermalLevel, ThermalTierSpec>
): Record<ThermalLevel, EventAffinityMeta> {
  return {
    discard: {
      level: 'discard',
      label: 'SIN SEÑAL',
      textColor: '#6B7280',
      barColor: thermal.discard.solid,
      softBg: thermal.discard.soft,
      cellBg: thermal.discard.cellBg,
      cellBorder: thermal.discard.cellBorder,
    },
    neutral: {
      level: 'neutral',
      label: 'EN RADAR',
      textColor: thermal.neutral.solid,
      barColor: thermal.neutral.solid,
      softBg: thermal.neutral.soft,
      cellBg: thermal.neutral.cellBg,
      cellBorder: thermal.neutral.cellBorder,
    },
    warm: {
      level: 'warm',
      label: 'PINTA BIEN',
      textColor: thermal.warm.solid,
      barColor: thermal.warm.solid,
      softBg: thermal.warm.soft,
      cellBg: thermal.warm.cellBg,
      cellBorder: thermal.warm.cellBorder,
    },
    hot: {
      level: 'hot',
      label: 'PLANAZO',
      textColor: thermal.hot.solid,
      barColor: thermal.hot.solid,
      softBg: thermal.hot.soft,
      cellBg: thermal.hot.cellBg,
      cellBorder: thermal.hot.cellBorder,
    },
    peak: {
      level: 'peak',
      label: 'IMPERDIBLE',
      textColor: thermal.peak.solid,
      barColor: thermal.peak.solid,
      softBg: thermal.peak.soft,
      cellBg: thermal.peak.cellBg,
      cellBorder: thermal.peak.cellBorder,
    },
  };
}

function createPalette(
  id: AffinityPaletteId,
  label: string,
  description: string,
  thermal: Record<ThermalLevel, ThermalTierSpec>
): AffinityPaletteDefinition {
  return {
    id,
    label,
    description,
    thermal,
    affinityTiers: buildAffinityTiers(thermal),
  };
}

export const AFFINITY_PALETTES: Record<
  AffinityPaletteId,
  AffinityPaletteDefinition
> = {
  cobre: createPalette(
    'cobre',
    'Cobre',
    'Vúmetro analógico: lima cálida, cobre y rosa neón',
    {
      discard: DISCARD_TIER,
      neutral: NEUTRAL_SLATE_TIER,
      warm: {
        level: 'warm',
        solid: '#C8D44A',
        soft: 'rgba(200, 212, 74, 0.16)',
        cellBg: '#20230D',
        cellBorder: '#5C631E',
      },
      hot: {
        level: 'hot',
        solid: '#F57C1F',
        soft: 'rgba(245, 124, 31, 0.16)',
        cellBg: '#2E1B0C',
        cellBorder: '#8C4711',
      },
      peak: {
        level: 'peak',
        solid: '#F43F7A',
        soft: 'rgba(244, 63, 122, 0.16)',
        cellBg: '#31101C',
        cellBorder: '#941F48',
      },
    }
  ),
};

export const AFFINITY_PALETTE_LIST: readonly AffinityPaletteDefinition[] = [
  AFFINITY_PALETTES.cobre,
];

export const DEFAULT_AFFINITY_PALETTE_ID: AffinityPaletteId = 'cobre';

export function parseAffinityPaletteId(
  raw: string | null | undefined
): AffinityPaletteId | null {
  return raw === 'cobre' ? 'cobre' : null;
}

export function getEventAffinityMetaForTiers(
  score: number,
  tiers: Record<ThermalLevel, EventAffinityMeta>
): EventAffinityMeta {
  if (score >= 220) return tiers.peak;
  if (score >= 105) return tiers.hot;
  if (score >= 55) return tiers.warm;
  if (score >= 15) return tiers.neutral;
  return tiers.discard;
}
