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

export type AffinityPaletteId =
  | 'brasa'
  | 'pulso'
  | 'espectro'
  | 'sonar'
  | 'minimal';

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
  brasa: createPalette(
    'brasa',
    'Brasa',
    'Térmica cálida: ámbar, naranja y carmín',
    {
      discard: DISCARD_TIER,
      neutral: NEUTRAL_SLATE_TIER,
      warm: {
        level: 'warm',
        solid: '#EAB308',
        soft: 'rgba(234, 179, 8, 0.16)',
        cellBg: '#261F0B',
        cellBorder: '#6B530E',
      },
      hot: {
        level: 'hot',
        solid: '#F95A14',
        soft: 'rgba(249, 90, 20, 0.16)',
        cellBg: '#2E160B',
        cellBorder: '#8A3410',
      },
      peak: {
        level: 'peak',
        solid: '#FF244C',
        soft: 'rgba(255, 36, 76, 0.16)',
        cellBg: '#330D17',
        cellBorder: '#991834',
      },
    }
  ),
  pulso: createPalette(
    'pulso',
    'Pulso',
    'Semántica clara: esmeralda, naranja y carmín',
    {
      discard: DISCARD_TIER,
      neutral: NEUTRAL_SLATE_TIER,
      warm: {
        level: 'warm',
        solid: '#22C55E',
        soft: 'rgba(34, 197, 94, 0.16)',
        cellBg: '#0D2618',
        cellBorder: '#166534',
      },
      hot: {
        level: 'hot',
        solid: '#F97316',
        soft: 'rgba(249, 115, 22, 0.16)',
        cellBg: '#2E170B',
        cellBorder: '#9A3412',
      },
      peak: {
        level: 'peak',
        solid: '#FF2457',
        soft: 'rgba(255, 36, 87, 0.16)',
        cellBg: '#330D18',
        cellBorder: '#9F1239',
      },
    }
  ),
  espectro: createPalette(
    'espectro',
    'Espectro',
    'Nocturna club: cian, violeta y fucsia',
    {
      discard: DISCARD_TIER,
      neutral: NEUTRAL_SLATE_TIER,
      warm: {
        level: 'warm',
        solid: '#38BDF8',
        soft: 'rgba(56, 189, 248, 0.16)',
        cellBg: '#0C2130',
        cellBorder: '#0369A1',
      },
      hot: {
        level: 'hot',
        solid: '#A855F7',
        soft: 'rgba(168, 85, 247, 0.16)',
        cellBg: '#211333',
        cellBorder: '#6B21A8',
      },
      peak: {
        level: 'peak',
        solid: '#FF2E7E',
        soft: 'rgba(255, 46, 126, 0.16)',
        cellBg: '#330F21',
        cellBorder: '#9D174D',
      },
    }
  ),
  sonar: createPalette(
    'sonar',
    'Sonar',
    'Frío a caliente: azul, ámbar y carmín',
    {
      discard: DISCARD_TIER,
      neutral: NEUTRAL_SLATE_TIER,
      warm: {
        level: 'warm',
        solid: '#3B82F6',
        soft: 'rgba(59, 130, 246, 0.16)',
        cellBg: '#0E1C36',
        cellBorder: '#1D4ED8',
      },
      hot: {
        level: 'hot',
        solid: '#F59E0B',
        soft: 'rgba(245, 158, 11, 0.16)',
        cellBg: '#291E0A',
        cellBorder: '#B45309',
      },
      peak: {
        level: 'peak',
        solid: '#FF244C',
        soft: 'rgba(255, 36, 76, 0.16)',
        cellBg: '#330D17',
        cellBorder: '#991834',
      },
    }
  ),
  minimal: createPalette(
    'minimal',
    'Minimal',
    'Monocromo puro con acento carmín solo en +3',
    {
      discard: DISCARD_TIER,
      neutral: {
        level: 'neutral',
        solid: '#636675',
        soft: 'rgba(99, 102, 117, 0.18)',
        cellBg: '#121218',
        cellBorder: '#272730',
      },
      warm: {
        level: 'warm',
        solid: '#A1A1AA',
        soft: 'rgba(161, 161, 170, 0.16)',
        cellBg: '#1D1D24',
        cellBorder: '#52525B',
      },
      hot: {
        level: 'hot',
        solid: '#F4F4F6',
        soft: 'rgba(244, 244, 246, 0.15)',
        cellBg: '#292933',
        cellBorder: '#9CA3AF',
      },
      peak: {
        level: 'peak',
        solid: '#FF244C',
        soft: 'rgba(255, 36, 76, 0.18)',
        cellBg: '#330D17',
        cellBorder: '#991834',
      },
    }
  ),
};

export const AFFINITY_PALETTE_LIST: readonly AffinityPaletteDefinition[] = [
  AFFINITY_PALETTES.brasa,
  AFFINITY_PALETTES.pulso,
  AFFINITY_PALETTES.espectro,
  AFFINITY_PALETTES.sonar,
  AFFINITY_PALETTES.minimal,
];

export const DEFAULT_AFFINITY_PALETTE_ID: AffinityPaletteId = 'brasa';

export function parseAffinityPaletteId(
  raw: string | null | undefined
): AffinityPaletteId | null {
  if (
    raw === 'brasa' ||
    raw === 'pulso' ||
    raw === 'espectro' ||
    raw === 'sonar' ||
    raw === 'minimal'
  ) {
    return raw;
  }
  return null;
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
