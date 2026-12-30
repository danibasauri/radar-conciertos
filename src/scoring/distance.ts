import type {
  Event,
  ScoringWeights,
  TravelEffortTier,
  UserLocation,
  Venue,
} from '../types';
import { DEFAULT_SCORING_WEIGHTS, type ScoringContext } from './types';

const EARTH_RADIUS_KM = 6371;
const MAX_MULTI_DAY_SPAN = 14;
const SUNDAY_WORKDAY_START_HOUR = 17;
const LATE_NIGHT_CLUB_HOUR = 23;

interface EuropeanTravelHub {
  code: string;
  countryGroup: 'iberia' | 'france' | 'uk' | 'ie' | 'benelux' | 'central' | 'italy';
  lat: number;
  lng: number;
  /** Mega-hubs have direct flights across almost all major Western European hubs */
  megaHub?: boolean;
  /** Major hubs reachable via frequent direct flights / easy rail transfer from this origin */
  directTo?: readonly string[];
}

const EUROPEAN_TRAVEL_HUBS: readonly EuropeanTravelHub[] = [
  // Iberia
  {
    code: 'BIO',
    countryGroup: 'iberia',
    lat: 43.3011,
    lng: -2.9106,
    directTo: [
      'MAD', 'BCN', 'VLC', 'SVQ', 'AGP', 'SCQ', 'OVD',
      'LIS', 'OPO',
      'PAR', 'LYS', 'BOD',
      'LON', 'MAN', 'BRS', 'EDI', 'DUB',
      'AMS', 'BRU', 'EIN',
      'BER', 'MUC', 'FRA', 'DUS', 'ZRH', 'GVA', 'VIE', 'PRG',
      'MIL', 'TRN', 'ROM', 'BLQ',
    ],
  },
  { code: 'MAD', countryGroup: 'iberia', lat: 40.4168, lng: -3.7038, megaHub: true },
  { code: 'BCN', countryGroup: 'iberia', lat: 41.3874, lng: 2.1686, megaHub: true },
  { code: 'VLC', countryGroup: 'iberia', lat: 39.4699, lng: -0.3763, directTo: ['MAD', 'BCN', 'BIO', 'SVQ', 'AGP', 'LIS', 'OPO', 'PAR', 'LON', 'MAN', 'AMS', 'BRU', 'EIN', 'BER', 'MUC', 'FRA', 'DUS', 'ZRH', 'GVA', 'MIL', 'TRN', 'ROM', 'BLQ'] },
  { code: 'SVQ', countryGroup: 'iberia', lat: 37.3891, lng: -5.9845, directTo: ['MAD', 'BCN', 'BIO', 'VLC', 'LIS', 'OPO', 'PAR', 'LON', 'MAN', 'AMS', 'BRU', 'EIN', 'BER', 'MUC', 'FRA', 'MIL', 'ROM', 'BLQ'] },
  { code: 'AGP', countryGroup: 'iberia', lat: 36.7213, lng: -4.4214, megaHub: true },
  { code: 'SCQ', countryGroup: 'iberia', lat: 42.8805, lng: -8.5457, directTo: ['MAD', 'BCN', 'BIO', 'SVQ', 'AGP', 'LIS', 'PAR', 'LON', 'AMS', 'BRU', 'GVA', 'ZRH', 'MIL'] },
  { code: 'OVD', countryGroup: 'iberia', lat: 43.5453, lng: -5.6619, directTo: ['MAD', 'BCN', 'SVQ', 'AGP', 'LIS', 'PAR', 'LON', 'AMS', 'BRU', 'MIL', 'ROM'] },
  { code: 'LIS', countryGroup: 'iberia', lat: 38.7223, lng: -9.1393, megaHub: true },
  { code: 'OPO', countryGroup: 'iberia', lat: 41.1579, lng: -8.6291, megaHub: true },
  // France
  { code: 'PAR', countryGroup: 'france', lat: 48.8566, lng: 2.3522, megaHub: true },
  { code: 'LYS', countryGroup: 'france', lat: 45.764, lng: 4.8357, directTo: ['BIO', 'MAD', 'BCN', 'LIS', 'OPO', 'PAR', 'LON', 'MAN', 'AMS', 'BRU', 'BER', 'MUC', 'FRA', 'MIL', 'TRN', 'ROM'] },
  { code: 'BOD', countryGroup: 'france', lat: 44.8378, lng: -0.5792, directTo: ['BIO', 'MAD', 'BCN', 'LIS', 'OPO', 'PAR', 'LON', 'MAN', 'BRS', 'AMS', 'BRU', 'MIL', 'ROM'] },
  // UK & Ireland (separate island groups so IE <-> UK is recognized as a sea crossing)
  { code: 'LON', countryGroup: 'uk', lat: 51.5074, lng: -0.1278, megaHub: true },
  { code: 'MAN', countryGroup: 'uk', lat: 53.4808, lng: -2.2426, megaHub: true },
  { code: 'BRS', countryGroup: 'uk', lat: 51.4545, lng: -2.5879, directTo: ['BIO', 'MAD', 'BCN', 'AGP', 'LIS', 'OPO', 'PAR', 'AMS', 'BER', 'MIL', 'ROM', 'DUB'] },
  { code: 'EDI', countryGroup: 'uk', lat: 55.9533, lng: -3.1883, directTo: ['BIO', 'MAD', 'BCN', 'AGP', 'LIS', 'PAR', 'LON', 'AMS', 'BRU', 'BER', 'MUC', 'FRA', 'MIL', 'ROM', 'DUB'] },
  { code: 'DUB', countryGroup: 'ie', lat: 53.3498, lng: -6.2603, megaHub: true },
  // Benelux
  { code: 'AMS', countryGroup: 'benelux', lat: 52.3676, lng: 4.9041, megaHub: true },
  { code: 'BRU', countryGroup: 'benelux', lat: 50.8503, lng: 4.3517, megaHub: true },
  { code: 'EIN', countryGroup: 'benelux', lat: 51.4416, lng: 5.4697, directTo: ['BIO', 'MAD', 'BCN', 'VLC', 'SVQ', 'AGP', 'LIS', 'OPO', 'LON', 'MAN', 'DUB', 'MIL', 'ROM', 'BLQ'] },
  // Central Europe
  { code: 'BER', countryGroup: 'central', lat: 52.52, lng: 13.405, megaHub: true },
  { code: 'MUC', countryGroup: 'central', lat: 48.1351, lng: 11.582, megaHub: true },
  { code: 'FRA', countryGroup: 'central', lat: 50.1109, lng: 8.6821, megaHub: true },
  { code: 'DUS', countryGroup: 'central', lat: 51.2277, lng: 6.7735, megaHub: true },
  { code: 'ZRH', countryGroup: 'central', lat: 47.3769, lng: 8.5417, megaHub: true },
  { code: 'GVA', countryGroup: 'central', lat: 46.2044, lng: 6.1432, megaHub: true },
  { code: 'VIE', countryGroup: 'central', lat: 48.2082, lng: 16.3738, megaHub: true },
  { code: 'PRG', countryGroup: 'central', lat: 50.0755, lng: 14.4378, megaHub: true },
  // Italy
  { code: 'MIL', countryGroup: 'italy', lat: 45.4642, lng: 9.19, megaHub: true },
  { code: 'TRN', countryGroup: 'italy', lat: 45.0703, lng: 7.6869, directTo: ['BIO', 'MAD', 'BCN', 'VLC', 'PAR', 'LON', 'MAN', 'AMS', 'BRU', 'BER', 'MUC', 'FRA'] },
  { code: 'ROM', countryGroup: 'italy', lat: 41.9028, lng: 12.4964, megaHub: true },
  { code: 'BLQ', countryGroup: 'italy', lat: 44.4949, lng: 11.3426, directTo: ['BIO', 'MAD', 'BCN', 'VLC', 'SVQ', 'LIS', 'PAR', 'LON', 'MAN', 'AMS', 'BRU', 'EIN', 'BER', 'MUC', 'FRA'] },
];

const HOME_HUB_MAX_KM = 120;
const DEST_HUB_MAX_KM = 85;
const DIRECT_EUROPE_MAX_KM = 1800;

export const TRAVEL_EFFORT_LABELS: Record<TravelEffortTier, string> = {
  0: 'Local / transporte público',
  1: 'Escapada cercana',
  2: 'Finde fuera',
  3: 'Europa (vuelo fácil)',
  4: 'Viaje complejo / escala',
};

export interface TravelEffortAssessment {
  tier: TravelEffortTier;
  label: string;
  basePenaltyPoints: number;
  weekdayPenaltyPoints: number;
}

export type HomeHubMatch = { hub: EuropeanTravelHub; distKm: number } | null;

function findNearestHub(
  point: { lat: number; lng: number },
  maxKm: number
): HomeHubMatch {
  let best: HomeHubMatch = null;
  for (const hub of EUROPEAN_TRAVEL_HUBS) {
    const d = haversineDistanceKm(point, hub);
    if (d <= maxKm && (!best || d < best.distKm)) {
      best = { hub, distKm: d };
    }
  }
  return best;
}

/**
 * Resolves the nearest European travel hub to `homeLocation` once per scoring pass
 * so `classifyTravelEffortTier` avoids repeating 33 Haversine calls per event.
 */
export function resolveHomeHubMatch(homeLocation: UserLocation): HomeHubMatch {
  return findNearestHub(homeLocation, HOME_HUB_MAX_KM);
}

function areHubsDirectlyConnected(
  origin: EuropeanTravelHub,
  dest: EuropeanTravelHub
): boolean {
  if (origin.code === dest.code) return true;
  if (origin.megaHub && dest.megaHub) return true;
  if (origin.directTo?.includes(dest.code)) return true;
  if (dest.directTo?.includes(origin.code)) return true;
  // Symmetric: mega-hubs connect directly to virtually every Western European regional hub
  if (origin.megaHub || dest.megaHub) return true;
  return false;
}

function isBalearicIsland(point: { lat: number; lng: number }): boolean {
  return (
    point.lat >= 38.6 &&
    point.lat <= 40.2 &&
    point.lng >= 1.1 &&
    point.lng <= 4.4
  );
}

/**
 * Classifies a venue into one of 5 dynamic travel effort tiers (`0..4`) from any `homeLocation`:
 * - 0: Local / public transit (<= 28 km, e.g. Basauri, Bilbao, Durango)
 * - 1: Regional car/bus trip (28..140 km, e.g. Vitoria, Donostia, Iruña, Biarritz)
 * - 2: Domestic / overland weekend trip (140..650 km on same mainland, e.g. Gijón, Madrid, Barcelona)
 * - 3: Accessible direct European flight hub (e.g. London, Manchester, Amsterdam, Turin, Berlin)
 * - 4: Complex / stopover / remote venue (> 1800 km or > 85 km from any directly connected hub)
 */
export function classifyTravelEffortTier(
  distanceKm: number,
  homeLocation: UserLocation,
  venue: Pick<Venue, 'lat' | 'lng' | 'country'>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  precomputedHomeHub?: HomeHubMatch
): TravelEffortTier {
  const tier0Max = weights.effortTier0MaxKm ?? 28;
  const tier1Max = weights.effortTier1MaxKm ?? 140;
  const tier2Max = weights.effortTier2MaxKm ?? 650;

  if (distanceKm <= tier0Max) return 0;
  if (distanceKm <= tier1Max) return 1;

  const homeHubMatch =
    precomputedHomeHub !== undefined
      ? precomputedHomeHub
      : findNearestHub(homeLocation, HOME_HUB_MAX_KM);
  const destHubMatch = findNearestHub(venue, DEST_HUB_MAX_KM);

  const islandGroup = (
    hubMatch: { hub: EuropeanTravelHub } | null,
    point: { lat: number; lng: number }
  ): 'uk' | 'ie' | 'balearic' | 'mainland' => {
    if (hubMatch?.hub.countryGroup === 'uk') return 'uk';
    if (hubMatch?.hub.countryGroup === 'ie') return 'ie';
    if (isBalearicIsland(point)) return 'balearic';
    return 'mainland';
  };
  const isSeaCrossing =
    islandGroup(homeHubMatch, homeLocation) !== islandGroup(destHubMatch, venue);

  if (distanceKm <= tier2Max && !isSeaCrossing) {
    return 2;
  }

  if (distanceKm <= DIRECT_EUROPE_MAX_KM && destHubMatch) {
    if (!homeHubMatch) {
      // Generic fallback for users outside Europe: major hub within 1500 km = Tier 3
      return distanceKm <= 1500 ? 3 : 4;
    }
    if (areHubsDirectlyConnected(homeHubMatch.hub, destHubMatch.hub)) {
      return 3;
    }
  }

  return 4;
}

/**
 * Computes full effort-based travel penalty (base + weekday surcharge + late-night regional bump).
 */
export function evaluateTravelEffort(
  distanceKm: number,
  homeLocation: UserLocation,
  venue: Pick<Venue, 'lat' | 'lng' | 'country'>,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  precomputedTier?: TravelEffortTier
): TravelEffortAssessment {
  const tier =
    precomputedTier !== undefined
      ? precomputedTier
      : classifyTravelEffortTier(distanceKm, homeLocation, venue, weights);
  const label = TRAVEL_EFFORT_LABELS[tier];
  const tier0Max = weights.effortTier0MaxKm ?? 28;
  const tier1Max = weights.effortTier1MaxKm ?? 140;
  const tier2Max = weights.effortTier2MaxKm ?? 650;
  const workday = isWorkdayEvent(dateKey, event);

  let basePenalty = 0;
  let weekdayPenalty = 0;

  if (tier === 0) {
    basePenalty = 0;
    // Slight workday inertia only beyond immediate metro core (> 12 km, e.g. Durango on a Tuesday)
    if (workday && distanceKm > 12) {
      const ratio = Math.min(1, (distanceKm - 12) / Math.max(1, tier0Max - 12));
      const maxTier0Weekday = weights.effortTier0WeekdayPenalty ?? 8;
      weekdayPenalty = Math.round(ratio * maxTier0Weekday);
    }
  } else if (tier === 1) {
    const ratio = Math.min(
      1,
      Math.max(0, (distanceKm - tier0Max) / Math.max(1, tier1Max - tier0Max))
    );
    const minP = weights.effortTier1BasePenalty ?? 18;
    const maxP = weights.effortTier1MaxPenalty ?? 45;
    basePenalty = minP + ratio * (maxP - minP);

    // Late-night club / >= 23:00 regional trip usually implies sleeping over or driving home at dawn
    const startHour = extractLocalStartHour(event.startsAt);
    const isLateNight =
      event.kind === 'club' ||
      (startHour !== null && startHour >= LATE_NIGHT_CLUB_HOUR);
    if (isLateNight) {
      basePenalty += weights.effortTier1LateNightExtraPenalty ?? 8;
    }

    if (workday) {
      weekdayPenalty = weights.weekdayExtraDistancePenalty;
    }
  } else if (tier === 2) {
    const ratio = Math.min(
      1,
      Math.max(0, (distanceKm - tier1Max) / Math.max(1, tier2Max - tier1Max))
    );
    const center = weights.effortTier2Penalty ?? 90;
    // Gentle spread around center (e.g. -85 Gijón -> -90 Madrid -> -93 Barcelona)
    basePenalty = center - 5 + ratio * 10;
    if (workday) {
      weekdayPenalty = weights.weekdayExtraDistancePenalty;
    }
  } else if (tier === 3) {
    basePenalty = weights.effortTier3Penalty ?? 130;
    if (workday) {
      weekdayPenalty = Math.round(weights.weekdayExtraDistancePenalty * 0.9);
    }
  } else {
    basePenalty = weights.effortTier4Penalty ?? 165;
    if (workday) {
      weekdayPenalty = Math.round(weights.weekdayExtraDistancePenalty * 0.9);
    }
  }

  const roundedBase = Math.round(basePenalty);
  const roundedWeekday = Math.round(weekdayPenalty);

  return {
    tier,
    label,
    basePenaltyPoints: roundedBase === 0 ? 0 : -roundedBase,
    weekdayPenaltyPoints: roundedWeekday === 0 ? 0 : -roundedWeekday,
  };
}

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two coordinates in kilometers (1 decimal precision).
 */
export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);

  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const km = 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 10) / 10;
}

export function getCachedVenueDistance(
  venue: Venue,
  context: ScoringContext,
  venueDistanceById: Map<string, number>
): number {
  const cached = venueDistanceById.get(venue.id);
  if (cached !== undefined) return cached;
  const km = haversineDistanceKm(context.homeLocation, venue);
  venueDistanceById.set(venue.id, km);
  return km;
}

function parseDateKeyToUtcDate(dateKey: string): Date | null {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  const d = Number.parseInt(match[3], 10);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function formatUtcDateKey(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Expands an event's start..end range into calendar `YYYY-MM-DD` keys.
 * Single-day events return `[startsAt.slice(0, 10)]`; multi-day festivals return
 * every date covered (capped to 14 days as a safety guard).
 */
export function getEventDateKeys(event: Event): string[] {
  const startKey = event.startsAt.slice(0, 10);
  const startDate = parseDateKeyToUtcDate(startKey);
  if (!startDate) return [];

  const endKey = event.endsAt ? event.endsAt.slice(0, 10) : startKey;
  const endDate = parseDateKeyToUtcDate(endKey);
  if (!endDate || endDate.getTime() <= startDate.getTime()) {
    return [formatUtcDateKey(startDate)];
  }

  const keys: string[] = [];
  const cursor = new Date(startDate.getTime());
  while (cursor.getTime() <= endDate.getTime() && keys.length < MAX_MULTI_DAY_SPAN) {
    keys.push(formatUtcDateKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

/**
 * Continuous distance penalty curve (no hard cutoff):
 * - 0..15 km (Bilbao / Gran Bilbao metro): 0
 * - 15..120 km (Euskadi / day drive, concave ramp): 0 -> -45
 *   (e.g. Aretxabaleta 38 km ≈ -16, Vitoria ~47-50 km ≈ -20, Donostia ~74-78 km ≈ -31/-32)
 * - 120..400 km (weekend trip): -45 -> -60
 * - 400..1500+ km (European flight): -60 -> -80 (absolute cap -85)
 */
export function computeDistancePenalty(
  distanceKm: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (distanceKm <= weights.distanceFreeRadiusKm) {
    return 0;
  }

  let penalty = 0;

  if (distanceKm <= weights.distanceNearRadiusKm) {
    const ratio =
      (distanceKm - weights.distanceFreeRadiusKm) /
      Math.max(1, weights.distanceNearRadiusKm - weights.distanceFreeRadiusKm);
    penalty = Math.pow(ratio, 0.7) * weights.distanceNearMaxPenalty;
  } else if (distanceKm <= weights.distanceMidRadiusKm) {
    const ratio =
      (distanceKm - weights.distanceNearRadiusKm) /
      Math.max(1, weights.distanceMidRadiusKm - weights.distanceNearRadiusKm);
    penalty =
      weights.distanceNearMaxPenalty +
      ratio * (weights.distanceMidMaxPenalty - weights.distanceNearMaxPenalty);
  } else if (distanceKm <= weights.distanceFarRadiusKm) {
    const ratio =
      (distanceKm - weights.distanceMidRadiusKm) /
      Math.max(1, weights.distanceFarRadiusKm - weights.distanceMidRadiusKm);
    penalty =
      weights.distanceMidMaxPenalty +
      ratio * (weights.distanceFarMaxPenalty - weights.distanceMidMaxPenalty);
  } else {
    const extraKm = distanceKm - weights.distanceFarRadiusKm;
    penalty = Math.min(
      weights.distanceAbsoluteMaxPenalty,
      weights.distanceFarMaxPenalty + extraKm * 0.005
    );
  }

  const rounded = Math.round(penalty);
  return rounded === 0 ? 0 : -rounded;
}

function extractLocalStartHour(iso?: string): number | null {
  if (!iso) return null;
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const hour = Number.parseInt(match[1], 10);
  return Number.isNaN(hour) ? null : hour;
}

/**
 * Returns true if a `YYYY-MM-DD` date falls on a strict workday (Monday..Wednesday).
 * Thursday is intentionally excluded (user is willing to sacrifice sleep on Thursdays).
 */
export function isWeekdayDateKey(dateKey: string): boolean {
  const dt = parseDateKeyToUtcDate(dateKey);
  if (!dt) return false;
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  return dow >= 1 && dow <= 3;
}

/**
 * Returns true if an event on `dateKey` falls in the workday-eve window:
 * Sunday afternoon/evening (>= 17:00) through Wednesday evening.
 *
 * Exempt:
 * - Thursday, Friday, Saturday (all day)
 * - Sunday early morning (00:00..05:59 = Saturday night clubbing) and Sunday matinee/vermouth (< 17:00)
 * - Multi-day festivals covering at least one Thu/Fri/Sat day
 */
export function isWorkdayEvent(
  dateKey: string,
  event?: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>
): boolean {
  const dt = parseDateKeyToUtcDate(dateKey);
  if (!dt) return false;
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat

  // Thu, Fri, Sat are never workday-penalized
  if (dow === 4 || dow === 5 || dow === 6) {
    return false;
  }

  // Exempt multi-day festivals that cover at least one Thu/Fri/Sat day
  if (event && event.kind === 'festival' && event.endsAt) {
    const keys = getEventDateKeys(event as Event);
    if (
      keys.length > 1 &&
      keys.some((k) => {
        const d = parseDateKeyToUtcDate(k)?.getUTCDay();
        return d === 4 || d === 5 || d === 6;
      })
    ) {
      return false;
    }
  }

  // Monday..Wednesday are workdays all day
  if (dow >= 1 && dow <= 3) {
    return true;
  }

  // Sunday (dow === 0): workday only from 17:00 onward (Sunday afternoon/evening)
  if (!event) {
    return false;
  }
  const startDateKey = event.startsAt.slice(0, 10);
  if (startDateKey === dateKey) {
    const hour = extractLocalStartHour(event.startsAt);
    if (hour !== null) {
      return hour >= SUNDAY_WORKDAY_START_HOUR;
    }
    return event.kind !== 'festival';
  }

  // Multi-day non-festival event spilling into Sunday without a Sunday start time:
  // treat as weekend if it also covers Fri or Sat.
  if (event.endsAt) {
    const keys = getEventDateKeys(event as Event);
    if (
      keys.some((k) => {
        const d = parseDateKeyToUtcDate(k)?.getUTCDay();
        return d === 5 || d === 6;
      })
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Extra distance surcharge on workday nights (Sun >= 17:00 through Wed) for concerts/club nights
 * outside the user's immediate local metro area (> 15 km, ramping smoothly to -22 pts at 35 km+).
 * Thursday..Saturday, Sunday morning/vermouth (< 17:00), and weekend-spanning festivals are exempt.
 */
export function computeWeekdayDistancePenalty(
  distanceKm: number,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (distanceKm <= weights.distanceFreeRadiusKm) {
    return 0;
  }
  if (!isWorkdayEvent(dateKey, event)) {
    return 0;
  }

  const rampSpan = Math.max(
    1,
    weights.weekdayPenaltyRampEndKm - weights.distanceFreeRadiusKm
  );
  const ratio = Math.min(
    1,
    Math.max(0, (distanceKm - weights.distanceFreeRadiusKm) / rampSpan)
  );
  const rounded = Math.round(ratio * weights.weekdayExtraDistancePenalty);
  return rounded === 0 ? 0 : -rounded;
}

/**
 * Retention factor [0..1] for passive ambient affinity (genre tags, co-billing,
 * and local scene intent) as distance grows from the user's immediate metro area.
 */
export function computeAmbientDistanceFactor(
  distanceKm: number,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (distanceKm <= weights.distanceFreeRadiusKm) {
    return 1;
  }

  const treatAsWorkday = isWorkdayEvent(dateKey, event);

  const cutoffKm = treatAsWorkday
    ? weights.ambientWeekdayCutoffKm
    : weights.ambientWeekendCutoffKm;

  if (distanceKm >= cutoffKm) {
    return 0;
  }

  const span = Math.max(1, cutoffKm - weights.distanceFreeRadiusKm);
  const remaining = (cutoffKm - distanceKm) / span;
  return Math.max(0, Math.min(1, remaining));
}

/**
 * Distance retention factor for 1st-degree similarity graph matches:
 * Holds stronger than generic tags on weekend regional trips (up to ~120 km),
 * while decaying to 0 for distant European acts without explicit artist rating.
 */
export function computeSimilarDirectDistanceFactor(
  distanceKm: number,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>
): number {
  const isWorkday = isWorkdayEvent(dateKey, event);
  if (isWorkday) {
    if (distanceKm <= 18) return 1;
    if (distanceKm >= 45) return 0;
    return 1 - (distanceKm - 18) / (45 - 18);
  }
  if (distanceKm <= 25) return 1;
  if (distanceKm <= 115) {
    return 1 - ((distanceKm - 25) / (115 - 25)) * 0.55;
  }
  if (distanceKm >= 160) return 0;
  return 0.45 * (1 - (distanceKm - 115) / (160 - 115));
}
