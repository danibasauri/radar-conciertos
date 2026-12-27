import {
  buildMonthlyHeatmap,
  DEFAULT_SCORING_WEIGHTS,
  groupEventsByDay,
  haversineDistanceKm,
  normalizeTag,
  rankEvents,
  scoreEvent,
  type GroupByDayOptions,
  type ScoringContext,
} from '../scoring';
import type {
  Artist,
  Event,
  MonthHeatmapData,
  RadarDaySection,
  ScoredEvent,
  ScoringWeights,
  UserLocation,
  Venue,
} from '../types';

export type RadarFilterMode = 'all' | 'nearby' | 'travel_festivals' | 'interested';

export interface SelectorInput {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  homeLocation: UserLocation;
  scoringWeights: ScoringWeights;
}

export function buildScoringContext(input: SelectorInput): ScoringContext {
  return {
    artistsById: input.artistsById,
    venuesById: input.venuesById,
    allEvents: Object.values(input.eventsById),
    homeLocation: input.homeLocation,
  };
}

/**
 * Primary selector for the unified Radar view: events grouped by calendar day,
 * ordered by descending affinity score inside each day, with daily heatmap color.
 */
export function selectRadarByDay(
  input: SelectorInput,
  options?: {
    filter?: RadarFilterMode;
    maxDistanceKm?: number | null;
    fromDateKey?: string;
    includeDistantNoise?: boolean;
  }
): RadarDaySection[] {
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  const filter = options?.filter ?? 'all';
  const maxDistanceKm = options?.maxDistanceKm ?? null;

  const groupOptions: GroupByDayOptions = {
    fromDateKey: options?.fromDateKey,
    includeDistantNoise: options?.includeDistantNoise,
    filterItem: (item) => {
      if (maxDistanceKm !== null && item.distanceKm > maxDistanceKm) {
        return false;
      }
      if (filter === 'nearby') {
        return item.distanceKm <= weights.followedVenueMaxDistanceKm;
      }
      if (filter === 'travel_festivals') {
        return (
          item.event.kind === 'festival' ||
          item.distanceKm > weights.followedVenueMaxDistanceKm
        );
      }
      if (filter === 'interested') {
        return item.event.intent === 'interested';
      }
      return true;
    },
  };

  return groupEventsByDay(ctx.allEvents, ctx, weights, groupOptions);
}

/**
 * Builds the blue -> red monthly heatmap for a given year & month (1..12).
 */
export function selectMonthlyHeatmap(
  input: SelectorInput,
  year: number,
  month1To12: number,
  options?: {
    filter?: RadarFilterMode;
    maxDistanceKm?: number | null;
    daySections?: RadarDaySection[];
  }
): MonthHeatmapData {
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  const sections =
    options?.daySections ??
    selectRadarByDay(input, {
      filter: options?.filter,
      maxDistanceKm: options?.maxDistanceKm,
    });
  return buildMonthlyHeatmap(sections, year, month1To12, weights);
}

/**
 * Flat unified ranking across all eligible events.
 */
export function selectRankedRadarEvents(input: SelectorInput): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  return rankEvents(
    ctx.allEvents,
    ctx,
    input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS
  );
}

/**
 * Scores a single event for EventDetailScreen (including distant or passed events).
 */
export function selectScoredEventById(
  input: SelectorInput,
  eventId: string,
  options?: { forDay?: string }
): ScoredEvent | null {
  const event = input.eventsById[eventId];
  if (!event) return null;
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  return scoreEvent(event, ctx, weights, {
    forDay: options?.forDay,
    includeDistantNoise: true,
    includePassed: true,
  });
}

/**
 * Events explicitly marked as `interested` ("Me encaja"), ordered chronologically.
 */
export function selectInterestedEvents(input: SelectorInput): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return ctx.allEvents
    .filter((event) => !event.hidden && event.intent === 'interested')
    .map((event) =>
      scoreEvent(event, ctx, weights, {
        includeDistantNoise: true,
        includePassed: false,
      })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt));
}

/**
 * Events explicitly marked as `passed` ("Paso"), ordered chronologically so the user
 * can review or restore them from ProfileScreen.
 */
export function selectPassedEvents(input: SelectorInput): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return ctx.allEvents
    .filter((event) => !event.hidden && event.intent === 'passed')
    .map((event) =>
      scoreEvent(event, ctx, weights, {
        includeDistantNoise: true,
        includePassed: true,
      })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt));
}

export interface LearnedTagItem {
  key: string;
  label: string;
  weight: number;
  artistCount: number;
}

export interface LearnedTagsProfile {
  positive: LearnedTagItem[];
  muted: LearnedTagItem[];
}

/**
 * Summarizes the tags automatically learned from the user's `love`, `like`, and `muted` artists
 * (mirroring the tag profile built inside `scoring.ts`).
 */
export function selectLearnedTagsProfile(
  input: SelectorInput
): LearnedTagsProfile {
  const positiveMap = new Map<
    string,
    { label: string; weight: number; artistIds: Set<string> }
  >();
  const mutedArtistTags = new Map<string, Map<string, string>>();

  for (const artist of Object.values(input.artistsById)) {
    if (artist.status === 'love' || artist.status === 'like') {
      const weight = artist.status === 'love' ? 2 : 1;
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (!key) continue;
        const entry = positiveMap.get(key) ?? {
          label: rawTag.trim(),
          weight: 0,
          artistIds: new Set<string>(),
        };
        if (!entry.artistIds.has(artist.id)) {
          entry.weight += weight;
          entry.artistIds.add(artist.id);
        }
        positiveMap.set(key, entry);
      }
    } else if (artist.status === 'muted') {
      const tagMap = new Map<string, string>();
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (key && !tagMap.has(key)) tagMap.set(key, rawTag.trim());
      }
      mutedArtistTags.set(artist.id, tagMap);
    }
  }

  for (const event of Object.values(input.eventsById)) {
    if (!event.inferredTags || event.inferredTags.length === 0) continue;
    if (event.lineup.length !== 1) continue;
    const soleId = event.lineup[0]?.artistId;
    const tagMap = soleId ? mutedArtistTags.get(soleId) : undefined;
    if (!tagMap) continue;
    for (const rawTag of event.inferredTags) {
      const key = normalizeTag(rawTag);
      if (key && !tagMap.has(key)) tagMap.set(key, rawTag.trim());
    }
  }

  const mutedMap = new Map<
    string,
    { label: string; count: number }
  >();
  for (const tagMap of mutedArtistTags.values()) {
    for (const [key, label] of tagMap.entries()) {
      const prev = mutedMap.get(key);
      if (prev) {
        prev.count += 1;
      } else {
        mutedMap.set(key, { label, count: 1 });
      }
    }
  }

  const positive: LearnedTagItem[] = Array.from(positiveMap.entries())
    .map(([key, entry]) => ({
      key,
      label: entry.label,
      weight: entry.weight,
      artistCount: entry.artistIds.size,
    }))
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      if (b.artistCount !== a.artistCount) return b.artistCount - a.artistCount;
      return a.label.localeCompare(b.label);
    });

  const muted: LearnedTagItem[] = Array.from(mutedMap.entries())
    .map(([key, entry]) => ({
      key,
      label: entry.label,
      weight: entry.count,
      artistCount: entry.count,
    }))
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      return a.label.localeCompare(b.label);
    });

  return { positive, muted };
}

export interface LocalVenueItem {
  venue: Venue;
  distanceKm: number;
  upcomingCount: number;
}

/**
 * Returns local venues (Bilbao + Euskadi), followed venues first.
 */
export function selectLocalVenues(input: SelectorInput): LocalVenueItem[] {
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  const events = Object.values(input.eventsById);
  const countByVenue: Record<string, number> = {};

  for (const event of events) {
    if (event.hidden || event.intent === 'passed') continue;
    const hasNonMutedArtist = event.lineup.some((entry) => {
      const artist = input.artistsById[entry.artistId];
      return Boolean(artist && artist.status !== 'muted');
    });
    if (!hasNonMutedArtist) continue;
    countByVenue[event.venueId] = (countByVenue[event.venueId] ?? 0) + 1;
  }

  return Object.values(input.venuesById)
    .map((venue) => ({
      venue,
      distanceKm: haversineDistanceKm(input.homeLocation, venue),
      upcomingCount: countByVenue[venue.id] ?? 0,
    }))
    .filter((item) => item.distanceKm <= weights.followedVenueMaxDistanceKm)
    .sort((a, b) => {
      if (a.venue.followed !== b.venue.followed) {
        return a.venue.followed ? -1 : 1;
      }
      if (b.upcomingCount !== a.upcomingCount) {
        return b.upcomingCount - a.upcomingCount;
      }
      return a.distanceKm - b.distanceKm;
    });
}

export function selectEventsForVenue(
  input: SelectorInput,
  venueId: string
): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return ctx.allEvents
    .filter((event) => event.venueId === venueId)
    .map((event) =>
      scoreEvent(event, ctx, weights, { includeDistantNoise: true })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt));
}

export function selectEventsForArtist(
  input: SelectorInput,
  artistId: string
): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return ctx.allEvents
    .filter((event) =>
      event.lineup.some((entry) => entry.artistId === artistId)
    )
    .map((event) =>
      scoreEvent(event, ctx, weights, { includeDistantNoise: true })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt));
}
