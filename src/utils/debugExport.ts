import { Platform, Share } from 'react-native';
import {
  DEFAULT_SCORING_WEIGHTS,
  isWeekdayDateKey,
  isWorkdayEvent,
} from '../scoring';
import {
  selectLearnedTagsProfile,
  selectRadarByDay,
  type SelectorInput,
} from '../state/selectors';
import type { EventIntent, EventKind, ScoringWeights, UserLocation } from '../types';

const WEEKDAY_NAMES_ES = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb'];

function getWeekdayLabelEs(dateKey: string): string {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return '';
  const dt = new Date(
    Date.UTC(
      Number.parseInt(match[1], 10),
      Number.parseInt(match[2], 10) - 1,
      Number.parseInt(match[3], 10)
    )
  );
  return WEEKDAY_NAMES_ES[dt.getUTCDay()] ?? '';
}

function percentile(sortedAsc: number[], p: number): number | null {
  if (sortedAsc.length === 0) return null;
  const idx = Math.min(
    sortedAsc.length - 1,
    Math.max(0, Math.floor((sortedAsc.length - 1) * p))
  );
  return sortedAsc[idx];
}

export interface DebugExportOptions {
  todayKey: string;
  feedGeneratedAt: string | null;
  locationSource: 'gps' | 'fallback';
  /** Maximum number of active upcoming days to include (default 45 to keep mobile share payload fast & safe) */
  maxDays?: number;
  /** Maximum events per day in the export (default 30) */
  maxEventsPerDay?: number;
}

export interface ScoringDebugExportPayload {
  schemaVersion: 1;
  exportedAt: string;
  todayKey: string;
  feedGeneratedAt: string | null;
  homeLocation: UserLocation;
  locationSource: 'gps' | 'fallback';
  scoringWeights: ScoringWeights;
  profileSummary: {
    counts: {
      idol: number;
      love: number;
      like: number;
      muted: number;
      totalArtists: number;
      interestedUpcoming: number;
      attended: number;
      passed: number;
    };
    dislikedStyles: string;
    idolArtists: Array<{ name: string; tags: string[] }>;
    loveArtists: Array<{ name: string; tags: string[] }>;
    likeArtists: Array<{ name: string; tags: string[] }>;
    mutedArtists: Array<{ name: string; tags: string[] }>;
    topPositiveTags: Array<{ key: string; label: string; weight: number; artistCount: number }>;
    penalizedTags: Array<{ key: string; label: string; weight: number; artistCount: number }>;
  };
  stats: {
    totalActiveUpcomingDays: number;
    exportedDays: number;
    exportedEventEntries: number;
    scoreDistribution: {
      min: number | null;
      p25: number | null;
      median: number | null;
      p75: number | null;
      p90: number | null;
      max: number | null;
      positiveCount: number;
      zeroCount: number;
      negativeCount: number;
    };
    byDistanceBand: {
      local0To20Km: { count: number; avgScore: number | null };
      regional20To120KmWeekday: { count: number; avgScore: number | null };
      regional20To120KmWeekend: { count: number; avgScore: number | null };
      travelOver120Km: { count: number; avgScore: number | null };
    };
  };
  days: Array<{
    dateKey: string;
    weekday: string;
    isWeekday: boolean;
    eventCount: number;
    maxScore: number;
    heatScore: number;
    heatIntensity: number;
    events: Array<{
      id: string;
      title: string;
      kind: EventKind;
      source: string;
      venue: string;
      city: string;
      country: string;
      distanceKm: number;
      startsAt: string;
      endsAt?: string;
      intent?: EventIntent;
      dayIndex: number;
      totalDays: number;
      score: number;
      breakdown: {
        musicScore: number;
        explicitArtistPoints: number;
        positiveTagPoints: number;
        negativeTagPoints: number;
        similarPoints?: number;
        similarNegativePoints?: number;
        similarMatchedArtists?: string[];
        coBillingPoints?: number;
        coBillingRelatedArtists?: string[];
        intentBonusPoints: number;
        travelPassPenaltyPoints: number;
        attendedFestivalPoints?: number;
        distancePenaltyPoints: number;
        weekdayDistancePenaltyPoints: number;
        ambientDistanceFactor?: number;
        matchedTags?: string[];
        penalizedTags?: string[];
        total: number;
        topArtists: Array<{
          name: string;
          status: string;
          tags: string[];
          rawScore: number;
          weightedContribution: number;
          explicitPoints: number;
          positiveTagPoints: number;
          negativeTagPoints: number;
          coBillingPoints?: number;
          intentPoints: number;
        }>;
      };
    }>;
  }>;
}

function computeAvg(values: number[]): number | null {
  if (values.length === 0) return null;
  const sum = values.reduce((acc, v) => acc + v, 0);
  return Math.round((sum / values.length) * 10) / 10;
}

export function buildScoringDebugExport(
  input: SelectorInput,
  options: DebugExportOptions
): ScoringDebugExportPayload {
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  const maxDays = options.maxDays ?? 45;
  const maxEventsPerDay = options.maxEventsPerDay ?? 30;

  const daySections = selectRadarByDay(input, {
    filter: 'all',
    maxDistanceKm: null,
    fromDateKey: options.todayKey,
    includeDistantNoise: true,
  });

  const learnedTags = selectLearnedTagsProfile(input);
  const allArtists = Object.values(input.artistsById);
  const idolArtists = allArtists
    .filter((a) => a.status === 'idol')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ name: a.name, tags: a.tags }));
  const loveArtists = allArtists
    .filter((a) => a.status === 'love')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ name: a.name, tags: a.tags }));
  const likeArtists = allArtists
    .filter((a) => a.status === 'like')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ name: a.name, tags: a.tags }));
  const mutedArtists = allArtists
    .filter((a) => a.status === 'muted')
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((a) => ({ name: a.name, tags: a.tags }));

  let interestedUpcoming = 0;
  let attended = 0;
  let passed = 0;
  for (const ev of Object.values(input.eventsById)) {
    if (ev.hidden) continue;
    if (ev.intent === 'attended') attended += 1;
    else if (ev.intent === 'passed') passed += 1;
    else if (ev.intent === 'interested') {
      const endKey = (ev.endsAt ?? ev.startsAt).slice(0, 10);
      if (endKey >= options.todayKey) interestedUpcoming += 1;
    }
  }

  const exportedSections = daySections.slice(0, maxDays);
  const allScores: number[] = [];
  const localScores: number[] = [];
  const regionalWeekdayScores: number[] = [];
  const regionalWeekendScores: number[] = [];
  const travelScores: number[] = [];

  const days = exportedSections.map((section) => {
    const isWeekday = isWeekdayDateKey(section.dateKey);
    const weekday = getWeekdayLabelEs(section.dateKey);

    const events = section.events.slice(0, maxEventsPerDay).map((item) => {
      allScores.push(item.score);
      if (item.distanceKm <= weights.distanceFreeRadiusKm) {
        localScores.push(item.score);
      } else if (item.distanceKm <= weights.distanceNearRadiusKm) {
        if (isWorkdayEvent(section.dateKey, item.event)) {
          regionalWeekdayScores.push(item.score);
        } else {
          regionalWeekendScores.push(item.score);
        }
      } else {
        travelScores.push(item.score);
      }

      const b = item.breakdown;
      return {
        id: item.event.id,
        title: item.event.title,
        kind: item.event.kind,
        source: item.event.source,
        venue: item.venue.name,
        city: item.venue.city,
        country: item.venue.country,
        distanceKm: item.distanceKm,
        startsAt: item.event.startsAt,
        ...(item.event.endsAt ? { endsAt: item.event.endsAt } : {}),
        ...(item.event.intent ? { intent: item.event.intent } : {}),
        dayIndex: item.dayIndex,
        totalDays: item.totalDays,
        score: item.score,
        breakdown: {
          musicScore: b.musicScore,
          explicitArtistPoints: b.explicitArtistPoints,
          positiveTagPoints: b.positiveTagPoints,
          negativeTagPoints: b.negativeTagPoints,
          ...(b.similarPoints ? { similarPoints: b.similarPoints } : {}),
          ...(b.similarNegativePoints
            ? { similarNegativePoints: b.similarNegativePoints }
            : {}),
          ...(b.similarMatchedArtists?.length
            ? { similarMatchedArtists: b.similarMatchedArtists }
            : {}),
          ...(b.coBillingPoints ? { coBillingPoints: b.coBillingPoints } : {}),
          ...(b.coBillingRelatedArtists
            ? { coBillingRelatedArtists: b.coBillingRelatedArtists }
            : {}),
          intentBonusPoints: b.intentBonusPoints,
          travelPassPenaltyPoints: b.travelPassPenaltyPoints,
          ...(b.attendedFestivalPoints
            ? { attendedFestivalPoints: b.attendedFestivalPoints }
            : {}),
          distancePenaltyPoints: b.distancePenaltyPoints,
          weekdayDistancePenaltyPoints: b.weekdayDistancePenaltyPoints,
          ...(typeof b.ambientDistanceFactor === 'number'
            ? { ambientDistanceFactor: b.ambientDistanceFactor }
            : {}),
          ...(b.matchedTags ? { matchedTags: b.matchedTags } : {}),
          ...(b.penalizedTags ? { penalizedTags: b.penalizedTags } : {}),
          total: b.total,
          topArtists: b.artistContributions.slice(0, 5).map((c) => ({
            name: c.artist.name,
            status: c.artist.status,
            tags: c.artist.tags,
            rawScore: c.rawScore,
            weightedContribution: c.weightedContribution,
            explicitPoints: c.explicitPoints,
            positiveTagPoints: c.positiveTagPoints,
            negativeTagPoints: c.negativeTagPoints,
            ...(c.coBillingPoints ? { coBillingPoints: c.coBillingPoints } : {}),
            intentPoints: c.intentPoints,
          })),
        },
      };
    });

    return {
      dateKey: section.dateKey,
      weekday,
      isWeekday,
      eventCount: section.events.length,
      maxScore: section.maxScore,
      heatScore: section.heatScore,
      heatIntensity: Math.round(section.heatIntensity * 1000) / 1000,
      events,
    };
  });

  const sortedScores = [...allScores].sort((a, b) => a - b);
  let positiveCount = 0;
  let zeroCount = 0;
  let negativeCount = 0;
  for (const s of sortedScores) {
    if (s > 0) positiveCount += 1;
    else if (s < 0) negativeCount += 1;
    else zeroCount += 1;
  }

  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    todayKey: options.todayKey,
    feedGeneratedAt: options.feedGeneratedAt,
    homeLocation: input.homeLocation,
    locationSource: options.locationSource,
    scoringWeights: weights,
    profileSummary: {
      counts: {
        idol: idolArtists.length,
        love: loveArtists.length,
        like: likeArtists.length,
        muted: mutedArtists.length,
        totalArtists: allArtists.length,
        interestedUpcoming,
        attended,
        passed,
      },
      dislikedStyles: input.dislikedStyles ?? '',
      idolArtists,
      loveArtists,
      likeArtists,
      mutedArtists,
      topPositiveTags: learnedTags.positive.slice(0, 25),
      penalizedTags: learnedTags.muted,
    },
    stats: {
      totalActiveUpcomingDays: daySections.length,
      exportedDays: days.length,
      exportedEventEntries: allScores.length,
      scoreDistribution: {
        min: sortedScores[0] ?? null,
        p25: percentile(sortedScores, 0.25),
        median: percentile(sortedScores, 0.5),
        p75: percentile(sortedScores, 0.75),
        p90: percentile(sortedScores, 0.9),
        max: sortedScores[sortedScores.length - 1] ?? null,
        positiveCount,
        zeroCount,
        negativeCount,
      },
      byDistanceBand: {
        local0To20Km: {
          count: localScores.length,
          avgScore: computeAvg(localScores),
        },
        regional20To120KmWeekday: {
          count: regionalWeekdayScores.length,
          avgScore: computeAvg(regionalWeekdayScores),
        },
        regional20To120KmWeekend: {
          count: regionalWeekendScores.length,
          avgScore: computeAvg(regionalWeekendScores),
        },
        travelOver120Km: {
          count: travelScores.length,
          avgScore: computeAvg(travelScores),
        },
      },
    },
    days,
  };
}

const NATIVE_SHARE_MAX_BYTES = 55_000;

function compactPayloadForNativeShare(
  initial: ScoringDebugExportPayload
): { payload: ScoringDebugExportPayload; serialized: string } {
  let payload: ScoringDebugExportPayload = initial;
  let serialized = JSON.stringify(payload);
  if (serialized.length <= NATIVE_SHARE_MAX_BYTES) {
    return { payload, serialized };
  }

  // Pass 1: Trim each event's topArtists to top 3 to save space without losing day coverage
  payload = {
    ...payload,
    days: payload.days.map((day) => ({
      ...day,
      events: day.events.map((ev) => ({
        ...ev,
        breakdown: {
          ...ev.breakdown,
          topArtists: ev.breakdown.topArtists.slice(0, 3),
        },
      })),
    })),
  };
  serialized = JSON.stringify(payload);
  if (serialized.length <= NATIVE_SHARE_MAX_BYTES) {
    return { payload, serialized };
  }

  // Pass 2: Slice days & events in-memory (no scoring recomputation) until safely below Binder cap
  let maxDays = payload.days.length;
  let maxEventsPerDay = 15;
  while (serialized.length > NATIVE_SHARE_MAX_BYTES && (maxDays > 5 || maxEventsPerDay > 6)) {
    if (maxDays > 5) {
      maxDays = Math.max(5, Math.floor(maxDays * 0.7));
    }
    if (maxEventsPerDay > 6) {
      maxEventsPerDay = Math.max(6, Math.floor(maxEventsPerDay * 0.8));
    }
    const slicedDays = payload.days.slice(0, maxDays).map((day) => ({
      ...day,
      events: day.events.slice(0, maxEventsPerDay),
    }));
    const exportedEventEntries = slicedDays.reduce(
      (sum, day) => sum + day.events.length,
      0
    );
    payload = {
      ...payload,
      stats: {
        ...payload.stats,
        exportedDays: slicedDays.length,
        exportedEventEntries,
      },
      days: slicedDays,
    };
    serialized = JSON.stringify(payload);
  }

  return { payload, serialized };
}

/**
 * Exports the daily scoring JSON via file download on web or a compact, Binder-safe
 * native Share sheet payload (< 55 KB) on iOS/Android.
 */
export async function exportScoringDebugJson(
  input: SelectorInput,
  options: DebugExportOptions
): Promise<{ ok: boolean; summary: string; json?: string }> {
  const filename = `radar-scoring-${options.todayKey}.json`;

  // Yield one tick so React renders the loading indicator before building the payload
  await new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });

  if (Platform.OS === 'web') {
    const payload = buildScoringDebugExport(input, {
      ...options,
      maxDays: options.maxDays ?? 60,
      maxEventsPerDay: options.maxEventsPerDay ?? 40,
    });
    const json = JSON.stringify(payload, null, 2);
    try {
      const g = globalThis as unknown as {
        document?: {
          createElement: (tag: string) => {
            href: string;
            download: string;
            click: () => void;
          };
          body?: {
            appendChild: (node: unknown) => void;
            removeChild: (node: unknown) => void;
          };
        };
        URL?: {
          createObjectURL: (blob: Blob) => string;
          revokeObjectURL: (url: string) => void;
        };
      };
      if (g.document && g.URL) {
        const blob = new Blob([json], { type: 'application/json' });
        const url = g.URL.createObjectURL(blob);
        const anchor = g.document.createElement('a');
        anchor.href = url;
        anchor.download = filename;
        g.document.body?.appendChild(anchor);
        anchor.click();
        g.document.body?.removeChild(anchor);
        g.URL.revokeObjectURL(url);
        return {
          ok: true,
          summary: `Descargado ${filename} (${payload.stats.exportedDays} días · ${payload.stats.exportedEventEntries} eventos)`,
          json,
        };
      }
    } catch {
      // Fall through to modal fallback
    }
    return {
      ok: false,
      summary: 'No se pudo descargar el archivo JSON en este navegador.',
      json,
    };
  }

  // Native (iOS / Android): build once and compact in memory well below Android Binder IPC cap
  const initialPayload = buildScoringDebugExport(input, {
    ...options,
    maxDays: options.maxDays ?? 14,
    maxEventsPerDay: options.maxEventsPerDay ?? 15,
  });
  const { payload, serialized } = compactPayloadForNativeShare(initialPayload);
  const sizeKb = Math.max(1, Math.round(serialized.length / 1024));

  const shareResult = await Share.share({
    title: filename,
    message: serialized,
  });

  if (shareResult.action === Share.dismissedAction) {
    return {
      ok: false,
      summary: `Compartir cancelado (${payload.stats.exportedDays} días · ${payload.stats.exportedEventEntries} eventos · ${sizeKb} KB). Puedes verlo/copiarlo abajo.`,
      json: serialized,
    };
  }

  return {
    ok: true,
    summary: `Compartido (${payload.stats.exportedDays} días · ${payload.stats.exportedEventEntries} eventos · ${sizeKb} KB)`,
    json: serialized,
  };
}
