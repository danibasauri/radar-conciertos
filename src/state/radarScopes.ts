export type RadarScopeIndex = 0 | 1 | 2 | 3;

export interface RadarScopeSpec {
  readonly index: RadarScopeIndex;
  readonly id: 'local' | 'near' | 'weekend' | 'europe';
  readonly label: 'LOCAL' | 'CERCA' | 'ESCAPADA' | 'EUROPA';
  readonly minEffortTier: number;
  readonly maxBandEffortTier: number;
  /** Maximum travel effort tier included cumulatively (`null` = all tiers). */
  readonly maxEffortTier: number | null;
  readonly accessibilityLabel: string;
}

/**
 * 4 cumulative travel-effort scopes shared across `RadarScreen` and `CalendarScreen`.
 * Default active scope is `0` (`LOCAL`).
 */
export const RADAR_SCOPES: readonly RadarScopeSpec[] = [
  {
    index: 0,
    id: 'local',
    label: 'LOCAL',
    minEffortTier: 0,
    maxBandEffortTier: 0,
    maxEffortTier: 0,
    accessibilityLabel: 'Alcance Local',
  },
  {
    index: 1,
    id: 'near',
    label: 'CERCA',
    minEffortTier: 1,
    maxBandEffortTier: 1,
    maxEffortTier: 1,
    accessibilityLabel: 'Hasta escapada cercana',
  },
  {
    index: 2,
    id: 'weekend',
    label: 'ESCAPADA',
    minEffortTier: 2,
    maxBandEffortTier: 2,
    maxEffortTier: 2,
    accessibilityLabel: 'Hasta escapada nacional o de fin de semana',
  },
  {
    index: 3,
    id: 'europe',
    label: 'EUROPA',
    minEffortTier: 3,
    maxBandEffortTier: 4,
    maxEffortTier: null,
    accessibilityLabel: 'Toda Europa sin límite',
  },
] as const;

/**
 * Resolves the cumulative `maxEffortTier` for a Radar scope index (`null` for `EUROPA`).
 * Must NOT coalesce `null` to `0`, otherwise `EUROPA` would collapse back to `LOCAL`.
 */
export function getMaxEffortTierForScope(
  scopeIndex: RadarScopeIndex
): number | null {
  const spec = RADAR_SCOPES[scopeIndex];
  return spec ? spec.maxEffortTier : 0;
}

export function findTightestScopeForEffort(effortTier: number): RadarScopeIndex {
  for (const spec of RADAR_SCOPES) {
    if (spec.maxEffortTier !== null && effortTier <= spec.maxEffortTier) {
      return spec.index;
    }
  }
  return 3;
}
