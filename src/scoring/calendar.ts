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
 * Normalizes a day's heat score to `[0, 1]` for the blue -> red monthly heatmap.
 */
export function normalizeHeatIntensity(
  heatScore: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (heatScore <= weights.heatmapMinScore) return 0;
  const span = Math.max(1, weights.heatmapMaxScore - weights.heatmapMinScore);
  return Math.min(1, Math.max(0, (heatScore - weights.heatmapMinScore) / span));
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
 * Smooth dark-UI perceptual color ramp from cool blue (0) -> indigo/violet (0.35)
 * -> warm orange (0.7) -> vibrant red (1.0).
 */
export function heatIntensityToColor(intensity: number, hasEvents = true): string {
  if (!hasEvents) {
    return '#141B2D';
  }
  const t = Math.min(1, Math.max(0, intensity));

  const stops: Array<{ pos: number; rgb: [number, number, number] }> = [
    { pos: 0.0, rgb: [30, 64, 175] },   // #1e40af cool blue
    { pos: 0.35, rgb: [124, 58, 237] }, // #7c3aed violet-indigo (moves away from blue)
    { pos: 0.7, rgb: [249, 115, 22] },  // #f97316 warm orange
    { pos: 1.0, rgb: [239, 68, 68] },   // #ef4444 intense red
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

  return '#ef4444';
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

  return {
    dateKey,
    events: dayEvents,
    maxScore,
    heatScore,
    heatIntensity,
    heatColor,
  };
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
