import type { Event, ScoringWeights, Venue } from '../types';
import { DEFAULT_SCORING_WEIGHTS, type ScoringContext } from './types';

const EARTH_RADIUS_KM = 6371;
const MAX_MULTI_DAY_SPAN = 14;
const SUNDAY_WORKDAY_START_HOUR = 17;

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
