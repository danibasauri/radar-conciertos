import type {
  Event,
  MonthHeatmapData,
  MonthHeatmapDay,
  RadarDayEventItem,
  RadarDaySection,
  ScoredEvent,
  ScoringWeights,
} from '../types';
import { getEventDateKeys, isWorkdayEvent } from './distance';
import { compareIso, scoreEvent } from './eventScoring';
import { withPreparedContext } from './prepare';
import {
  DEFAULT_SCORING_WEIGHTS,
  type GroupByDayOptions,
  type ScoringContext,
} from './types';

/**
 * Minimum normalized heat intensity (`[0, 1]`) for the top tier ("Evento del año" 🔥).
 * With default bounds (`15..260`), `0.90` corresponds to `>= 220 pts`.
 */
export const HEAT_FLAME_MIN_INTENSITY = 0.9;

export function isFlameHeatIntensity(intensity: number): boolean {
  return intensity >= HEAT_FLAME_MIN_INTENSITY;
}

// Piecewise anchor points mapping linear score ratio `u` in [0, 1] (for default 15..260)
// to perceptual heat intensity in the "Brasa Calibrada" thermal scale:
// neutral slate (#64748b) -> warm amber (#eab308) -> hot orange (#f95a14) -> peak crimson (#ff244c).
const HEAT_INTENSITY_KNOTS: ReadonlyArray<{ u: number; intensity: number }> = [
  { u: 0.0, intensity: 0.0 },        // 15 pts  -> neutral slate (#64748b)
  { u: 40 / 245, intensity: 0.25 },  // 55 pts  -> warm amber (#eab308, 1 local Like)
  { u: 90 / 245, intensity: 0.55 },  // 105 pts -> hot orange (#f95a14, 1 local Love)
  { u: 165 / 245, intensity: 0.8 },  // 180 pts -> deep ember (#fc3f30, 2 Loves / EYOE)
  { u: 1.0, intensity: 1.0 },        // 260+ pts -> peak crimson (#ff244c, Imperdible)
];

/**
 * Normalizes an event or day's heat score to `[0, 1]` using the 5-tier "Brasa Calibrada"
 * piecewise ramp (neutral slate -> warm amber -> hot orange -> deep ember -> peak crimson).
 */
export function normalizeHeatIntensity(
  heatScore: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (heatScore <= weights.heatmapMinScore) return 0;
  const span = Math.max(1, weights.heatmapMaxScore - weights.heatmapMinScore);
  const u = Math.min(1, Math.max(0, (heatScore - weights.heatmapMinScore) / span));
  if (u >= 1) return 1;

  for (let i = 0; i < HEAT_INTENSITY_KNOTS.length - 1; i += 1) {
    const left = HEAT_INTENSITY_KNOTS[i];
    const right = HEAT_INTENSITY_KNOTS[i + 1];
    if (u >= left.u && u <= right.u) {
      const localT = (u - left.u) / Math.max(0.0001, right.u - left.u);
      return left.intensity + (right.intensity - left.intensity) * localT;
    }
  }
  return 1;
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Smooth 5-tier "Brasa Calibrada" dark-UI perceptual color ramp:
 * neutral slate (0.0) -> warm amber (0.25) -> hot orange (0.55) -> deep ember (0.80) -> peak crimson (1.0).
 */
export function heatIntensityToColor(intensity: number, hasEvents = true): string {
  if (!hasEvents) {
    return '#0f0f13';
  }
  const t = Math.min(1, Math.max(0, intensity));

  const stops: Array<{ pos: number; rgb: [number, number, number] }> = [
    { pos: 0.0, rgb: [100, 116, 139] },  // #64748b neutral slate
    { pos: 0.25, rgb: [234, 179, 8] },   // #eab308 warm amber (+1)
    { pos: 0.55, rgb: [249, 90, 20] },   // #f95a14 hot orange (+2)
    { pos: 0.8, rgb: [252, 63, 48] },    // #fc3f30 deep ember
    { pos: 1.0, rgb: [255, 36, 76] },    // #ff244c peak crimson (+3)
  ];

  for (let i = 0; i < stops.length - 1; i += 1) {
    const left = stops[i];
    const right = stops[i + 1];
    if (t >= left.pos && t <= right.pos) {
      const localT = (t - left.pos) / Math.max(0.0001, right.pos - left.pos);
      return rgbToHex(
        lerpChannel(left.rgb[0], right.rgb[0], localT),
        lerpChannel(left.rgb[1], right.rgb[1], localT),
        lerpChannel(left.rgb[2], right.rgb[2], localT)
      );
    }
  }

  return '#ff244c';
}

function buildRadarDaySection(
  dateKey: string,
  dayEvents: RadarDayEventItem[],
  weights: ScoringWeights
): RadarDaySection {
  const maxScore = dayEvents[0]?.score ?? 0;
  // Slight synergy boost (+4 per extra strong event >= 40 pts, up to +8)
  let extraGoodEvents = 0;
  for (let i = 1; i < dayEvents.length; i += 1) {
    if (dayEvents[i].score >= 40) {
      extraGoodEvents += 1;
      if (extraGoodEvents >= 2) break;
    }
  }
  const heatScore = maxScore + Math.min(8, extraGoodEvents * 4);
  const heatIntensity = normalizeHeatIntensity(heatScore, weights);
  const heatColor = heatIntensityToColor(heatIntensity, dayEvents.length > 0);
  const hasIdolArtist = dayEvents.some(
    (item) => (item.idolArtists?.length ?? 0) > 0
  );

  return {
    dateKey,
    events: dayEvents,
    maxScore,
    heatScore,
    heatIntensity,
    heatColor,
    hasIdolArtist,
  };
}

/**
 * Filters already-scored daily sections by maximum travel effort tier (`0..4`)
 * without re-running the scoring engine. Preserves exact event ordering and recomputes day heat.
 */
export function filterDaySectionsByEffort(
  sections: RadarDaySection[],
  maxEffortTier: number | null,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): RadarDaySection[] {
  if (maxEffortTier === null) return sections;

  const filtered: RadarDaySection[] = [];
  for (const section of sections) {
    const matching = section.events.filter(
      (item) => (item.travelEffortTier ?? 4) <= maxEffortTier
    );
    if (matching.length === 0) continue;
    if (matching.length === section.events.length) {
      filtered.push(section);
    } else {
      filtered.push(buildRadarDaySection(section.dateKey, matching, weights));
    }
  }
  return filtered;
}

/**
 * Filters already-scored daily sections by maximum distance without re-running
 * the scoring engine. Preserves exact event ordering and recomputes day heat.
 */
export function filterDaySectionsByDistance(
  sections: RadarDaySection[],
  maxDistanceKm: number | null,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): RadarDaySection[] {
  if (maxDistanceKm === null) return sections;

  const filtered: RadarDaySection[] = [];
  for (const section of sections) {
    const matching = section.events.filter(
      (item) => item.distanceKm <= maxDistanceKm
    );
    if (matching.length === 0) continue;
    if (matching.length === section.events.length) {
      filtered.push(section);
    } else {
      filtered.push(buildRadarDaySection(section.dateKey, matching, weights));
    }
  }
  return filtered;
}

/**
 * Groups events by calendar day (`YYYY-MM-DD`), expanding multi-day festivals across
 * each of their days, sorting events within every day by descending affinity score,
 * and computing each day's heatmap temperature & color.
 */
export function groupEventsByDay(
  events: Event[],
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: GroupByDayOptions
): RadarDaySection[] {
  const effectiveContext = withPreparedContext(context);
  const byDate = new Map<string, RadarDayEventItem[]>();

  for (const event of events) {
    if (event.hidden) continue;
    if (!options?.includePassed && event.intent === 'passed') continue;

    // Fast string pre-check skips past archive festivals before expanding date arrays
    if (options?.fromDateKey) {
      const endKey = (event.endsAt ?? event.startsAt).slice(0, 10);
      if (endKey && endKey < options.fromDateKey) continue;
    }

    const dateKeys = getEventDateKeys(event);
    const totalDays = dateKeys.length;
    if (totalDays === 0) continue;

    // For multi-day events whose lineup isn't split by day, score once and reuse across days.
    let daysWithSpecificLineup: Set<string> | null = null;
    if (totalDays > 1) {
      for (const entry of event.lineup) {
        if (entry.day) {
          if (!daysWithSpecificLineup) daysWithSpecificLineup = new Set<string>();
          daysWithSpecificLineup.add(entry.day);
        }
      }
    }

    // For multi-day events whose lineup isn't split by day, cache by weekday flag
    // so Thursday vs Friday correctly reflect weekday distance penalties.
    let cachedWeekdayScored: ScoredEvent | null | undefined;
    let cachedWeekendScored: ScoredEvent | null | undefined;

    for (let idx = 0; idx < totalDays; idx += 1) {
      const dateKey = dateKeys[idx];
      if (options?.fromDateKey && dateKey < options.fromDateKey) {
        continue;
      }

      const useDaySpecific =
        totalDays > 1 && Boolean(daysWithSpecificLineup?.has(dateKey));

      let scored: ScoredEvent | null;
      if (useDaySpecific) {
        scored = scoreEvent(event, effectiveContext, weights, {
          ...options,
          forDay: dateKey,
        });
      } else if (isWorkdayEvent(dateKey, event)) {
        if (cachedWeekdayScored === undefined) {
          cachedWeekdayScored = scoreEvent(event, effectiveContext, weights, {
            ...options,
            forDay: dateKey,
          });
        }
        scored = cachedWeekdayScored;
      } else {
        if (cachedWeekendScored === undefined) {
          cachedWeekendScored = scoreEvent(event, effectiveContext, weights, {
            ...options,
            forDay: dateKey,
          });
        }
        scored = cachedWeekendScored;
      }

      if (!scored) continue;

      const dayItem: RadarDayEventItem = {
        ...scored,
        dateKey,
        dayIndex: idx + 1,
        totalDays,
      };

      if (options?.filterItem && !options.filterItem(dayItem)) {
        continue;
      }

      const list = byDate.get(dateKey);
      if (list) list.push(dayItem);
      else byDate.set(dateKey, [dayItem]);
    }
  }

  const sections: RadarDaySection[] = [];
  const sortedDates = Array.from(byDate.keys()).sort(compareIso);

  for (const dateKey of sortedDates) {
    const dayEvents = byDate.get(dateKey)!;
    dayEvents.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return compareIso(a.event.startsAt, b.event.startsAt);
    });

    sections.push(buildRadarDaySection(dateKey, dayEvents, weights));
  }

  return sections;
}

/**
 * Builds a complete Monday-first calendar month grid with blue -> red heatmap
 * colors derived from the grouped daily sections.
 */
export function buildMonthlyHeatmap(
  daySections: RadarDaySection[],
  year: number,
  month1To12: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  prebuiltSectionByDate?: Map<string, RadarDaySection>
): MonthHeatmapData {
  const sectionByDate =
    prebuiltSectionByDate ?? new Map(daySections.map((s) => [s.dateKey, s]));
  const firstDayUtc = new Date(Date.UTC(year, month1To12 - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();

  // Convert JS getUTCDay() (0=Sun..6=Sat) to Monday-first (0=Mon..6=Sun)
  const leadingEmptyCells = (firstDayUtc.getUTCDay() + 6) % 7;

  const days: MonthHeatmapDay[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${String(year).padStart(4, '0')}-${String(month1To12).padStart(
      2,
      '0'
    )}-${String(day).padStart(2, '0')}`;
    const section = sectionByDate.get(dateKey);

    if (section && section.events.length > 0) {
      days.push({
        dateKey,
        dayOfMonth: day,
        eventCount: section.events.length,
        maxScore: section.maxScore,
        heatScore: section.heatScore,
        heatIntensity: section.heatIntensity,
        heatColor: section.heatColor,
        topEventTitle: section.events[0]?.event.title,
        hasIdolArtist: section.hasIdolArtist,
      });
    } else {
      const heatIntensity = normalizeHeatIntensity(0, weights);
      days.push({
        dateKey,
        dayOfMonth: day,
        eventCount: 0,
        maxScore: 0,
        heatScore: 0,
        heatIntensity,
        heatColor: heatIntensityToColor(heatIntensity, false),
      });
    }
  }

  return {
    year,
    month: month1To12,
    leadingEmptyCells,
    days,
  };
}
