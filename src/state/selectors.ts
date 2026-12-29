import {
  BROAD_UMBRELLA_TAGS,
  buildMonthlyHeatmap,
  DEFAULT_SCORING_WEIGHTS,
  explainArtistScore,
  filterDaySectionsByDistance,
  filterDaySectionsByEffort,
  groupEventsByDay,
  haversineDistanceKm,
  MIN_SUBGENRE_MUTE_CONSENSUS,
  normalizeTag,
  parseExplicitDislikedTags,
  prepareScoringData,
  rankEvents,
  scoreEvent,
  type ArtistScoreExplanation,
  type GroupByDayOptions,
  type PreparedScoringData,
  type ScoringContext,
} from '../scoring';

export { filterDaySectionsByDistance, filterDaySectionsByEffort };
export type { ArtistScoreExplanation };
import type {
  Artist,
  Event,
  MonthHeatmapData,
  ProfileSlot,
  RadarDaySection,
  ScoredEvent,
  ScoringWeights,
  TagPreferenceOverride,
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
  dislikedStyles?: string;
  onboardingProfile?: { dislikedStyles?: string };
  tagOverrides?: Record<string, TagPreferenceOverride>;
  activeProfileSlot?: ProfileSlot;
  ratedArtistIds?: ReadonlySet<string>;
  interestedEventIds?: ReadonlySet<string>;
  attendedEventIds?: ReadonlySet<string>;
  passedEventIds?: ReadonlySet<string>;
  catalogVersion?: number;
}

function resolveDislikedStyles(input: SelectorInput): string | undefined {
  return input.dislikedStyles ?? input.onboardingProfile?.dislikedStyles;
}

function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

interface CachedPreparedEntry {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  homeLocation: UserLocation;
  scoringWeights: ScoringWeights;
  dislikedStyles: string | undefined;
  tagOverrides: Record<string, TagPreferenceOverride> | undefined;
  activeProfileSlot: ProfileSlot | undefined;
  allEvents: Event[];
  prepared: PreparedScoringData;
}

let cachedPreparedEntry: CachedPreparedEntry | null = null;

export function resetScoringContextCache(): void {
  cachedPreparedEntry = null;
}

export function buildScoringContext(input: SelectorInput): ScoringContext {
  const dislikedStyles = resolveDislikedStyles(input);
  const scoringWeights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  const activeProfileSlot = input.activeProfileSlot;

  if (
    cachedPreparedEntry &&
    cachedPreparedEntry.artistsById === input.artistsById &&
    cachedPreparedEntry.venuesById === input.venuesById &&
    cachedPreparedEntry.eventsById === input.eventsById &&
    cachedPreparedEntry.homeLocation === input.homeLocation &&
    cachedPreparedEntry.scoringWeights === scoringWeights &&
    cachedPreparedEntry.dislikedStyles === dislikedStyles &&
    cachedPreparedEntry.tagOverrides === input.tagOverrides &&
    cachedPreparedEntry.activeProfileSlot === activeProfileSlot
  ) {
    return {
      artistsById: input.artistsById,
      venuesById: input.venuesById,
      allEvents: cachedPreparedEntry.allEvents,
      homeLocation: input.homeLocation,
      dislikedStyles,
      tagOverrides: input.tagOverrides,
      prepared: cachedPreparedEntry.prepared,
    };
  }

  const allEvents =
    cachedPreparedEntry &&
    cachedPreparedEntry.eventsById === input.eventsById &&
    cachedPreparedEntry.activeProfileSlot === activeProfileSlot
      ? cachedPreparedEntry.allEvents
      : Object.values(input.eventsById);

  const ctx: ScoringContext = {
    artistsById: input.artistsById,
    venuesById: input.venuesById,
    allEvents,
    homeLocation: input.homeLocation,
    dislikedStyles,
    tagOverrides: input.tagOverrides,
    ratedArtistIds: input.ratedArtistIds,
    interestedEventIds: input.interestedEventIds,
    attendedEventIds: input.attendedEventIds,
    passedEventIds: input.passedEventIds,
    catalogVersion: input.catalogVersion,
  };
  const prepared = prepareScoringData(ctx);
  ctx.prepared = prepared;

  cachedPreparedEntry = {
    artistsById: input.artistsById,
    venuesById: input.venuesById,
    eventsById: input.eventsById,
    homeLocation: input.homeLocation,
    scoringWeights,
    dislikedStyles,
    tagOverrides: input.tagOverrides,
    activeProfileSlot,
    allEvents,
    prepared,
  };

  return ctx;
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
        return item.distanceKm <= weights.nearbyMaxDistanceKm;
      }
      if (filter === 'travel_festivals') {
        return (
          item.event.kind === 'festival' ||
          item.distanceKm > weights.nearbyMaxDistanceKm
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
export function selectInterestedEvents(
  input: SelectorInput,
  todayKey?: string
): ScoredEvent[] {
  const matching: Event[] = [];
  if (input.interestedEventIds) {
    for (const id of input.interestedEventIds) {
      const event = input.eventsById[id];
      if (!event || event.hidden || event.intent !== 'interested') continue;
      if (todayKey) {
        const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
        if (endDateKey && endDateKey < todayKey) continue;
      }
      matching.push(event);
    }
  } else {
    for (const event of Object.values(input.eventsById)) {
      if (event.hidden || event.intent !== 'interested') continue;
      if (todayKey) {
        const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
        if (endDateKey && endDateKey < todayKey) continue;
      }
      matching.push(event);
    }
  }
  if (matching.length === 0) return [];

  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return matching
    .map((event) =>
      scoreEvent(event, ctx, weights, {
        includeDistantNoise: true,
        includePassed: false,
      })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => compareIso(a.event.startsAt, b.event.startsAt));
}

/**
 * Past events explicitly marked as `attended` ("Fui"), ordered newest-first.
 */
export function selectAttendedEvents(input: SelectorInput): ScoredEvent[] {
  const matching: Event[] = [];
  if (input.attendedEventIds) {
    for (const id of input.attendedEventIds) {
      const event = input.eventsById[id];
      if (event && !event.hidden && event.intent === 'attended') {
        matching.push(event);
      }
    }
  } else {
    for (const event of Object.values(input.eventsById)) {
      if (!event.hidden && event.intent === 'attended') {
        matching.push(event);
      }
    }
  }
  if (matching.length === 0) return [];

  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return matching
    .map((event) =>
      scoreEvent(event, ctx, weights, {
        includeDistantNoise: true,
        includePassed: true,
      })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => compareIso(b.event.startsAt, a.event.startsAt));
}

/**
 * Events explicitly marked as `passed` ("Paso"), ordered chronologically so the user
 * can review or restore them from ProfileScreen.
 */
export function selectPassedEvents(input: SelectorInput): ScoredEvent[] {
  const matching: Event[] = [];
  if (input.passedEventIds) {
    for (const id of input.passedEventIds) {
      const event = input.eventsById[id];
      if (event && !event.hidden && event.intent === 'passed') {
        matching.push(event);
      }
    }
  } else {
    for (const event of Object.values(input.eventsById)) {
      if (!event.hidden && event.intent === 'passed') {
        matching.push(event);
      }
    }
  }
  if (matching.length === 0) return [];

  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return matching
    .map((event) =>
      scoreEvent(event, ctx, weights, {
        includeDistantNoise: true,
        includePassed: true,
      })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => compareIso(a.event.startsAt, b.event.startsAt));
}

export interface LearnedTagItem {
  key: string;
  label: string;
  weight: number;
  artistCount: number;
  overridden?: boolean;
}

export interface LearnedTagsProfile {
  positive: LearnedTagItem[];
  muted: LearnedTagItem[];
  ignored: LearnedTagItem[];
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

  const artistsToScan: Iterable<Artist> = input.ratedArtistIds
    ? (function* () {
        for (const id of input.ratedArtistIds!) {
          const artist = input.artistsById[id];
          if (artist) yield artist;
        }
      })()
    : Object.values(input.artistsById);

  for (const artist of artistsToScan) {
    if (
      artist.status === 'idol' ||
      artist.status === 'love' ||
      artist.status === 'like'
    ) {
      const weight =
        artist.status === 'idol' ? 3 : artist.status === 'love' ? 2 : 1;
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

  if (mutedArtistTags.size > 0) {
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

  const explicitDisliked = parseExplicitDislikedTags(
    resolveDislikedStyles(input)
  );

  const normalizedOverrides = new Map<string, TagPreferenceOverride>();
  if (input.tagOverrides) {
    for (const [rawKey, mode] of Object.entries(input.tagOverrides)) {
      const key = normalizeTag(rawKey);
      if (key && (mode === 'neutral' || mode === 'muted')) {
        normalizedOverrides.set(key, mode);
      }
    }
  }

  const ignoredItems: LearnedTagItem[] = [];
  for (const [key, mode] of normalizedOverrides.entries()) {
    if (mode === 'neutral') {
      const posEntry = positiveMap.get(key);
      const mutedEntry = mutedMap.get(key);
      ignoredItems.push({
        key,
        label: posEntry?.label ?? mutedEntry?.label ?? key,
        weight: posEntry?.weight ?? mutedEntry?.count ?? 0,
        artistCount: posEntry?.artistIds.size ?? mutedEntry?.count ?? 0,
        overridden: true,
      });
      positiveMap.delete(key);
      mutedMap.delete(key);
      explicitDisliked.delete(key);
    } else if (mode === 'muted') {
      positiveMap.delete(key);
      explicitDisliked.add(key);
    }
  }

  // Only expose tags that are actually penalized by scoring.ts:
  // - Explicit disliked styles from onboarding / manual overrides (when no positive weight overrides them)
  // - Specific subgenres/styles (never broad umbrella genres) with >= MIN_SUBGENRE_MUTE_CONSENSUS muted & 0 positive
  const effectiveMutedMap = new Map<
    string,
    { label: string; weight: number; artistCount: number; overridden?: boolean }
  >();

  for (const [key, entry] of mutedMap.entries()) {
    const positiveWeight = positiveMap.get(key)?.weight ?? 0;
    const isExplicit = explicitDisliked.has(key);

    if (isExplicit && positiveWeight === 0) {
      effectiveMutedMap.set(key, {
        label: entry.label,
        weight: entry.count + 2,
        artistCount: entry.count,
        overridden: normalizedOverrides.get(key) === 'muted',
      });
      continue;
    }

    if (
      !BROAD_UMBRELLA_TAGS.has(key) &&
      entry.count >= MIN_SUBGENRE_MUTE_CONSENSUS &&
      positiveWeight === 0
    ) {
      effectiveMutedMap.set(key, {
        label: entry.label,
        weight: entry.count,
        artistCount: entry.count,
      });
    }
  }

  for (const key of explicitDisliked) {
    if (effectiveMutedMap.has(key)) continue;
    const positiveWeight = positiveMap.get(key)?.weight ?? 0;
    if (positiveWeight > 0) continue;
    effectiveMutedMap.set(key, {
      label: key,
      weight: 2,
      artistCount: 0,
      overridden: normalizedOverrides.get(key) === 'muted',
    });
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

  const muted: LearnedTagItem[] = Array.from(effectiveMutedMap.entries())
    .map(([key, entry]) => ({
      key,
      label: entry.label,
      weight: entry.weight,
      artistCount: entry.artistCount,
      overridden: entry.overridden,
    }))
    .sort((a, b) => {
      if (b.weight !== a.weight) return b.weight - a.weight;
      return a.label.localeCompare(b.label);
    });

  ignoredItems.sort((a, b) => a.label.localeCompare(b.label));

  return { positive, muted, ignored: ignoredItems };
}

export interface LocalVenueItem {
  venue: Venue;
  distanceKm: number;
  upcomingCount: number;
}

/**
 * Returns local venues (Bilbao + Euskadi), ordered by proximity & upcoming count.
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
    .filter((item) => item.distanceKm <= weights.nearbyMaxDistanceKm)
    .sort((a, b) => {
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
  const matching = ctx.allEvents.filter((event) => event.venueId === venueId);
  if (matching.length === 0) return [];

  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return matching
    .map((event) =>
      scoreEvent(event, ctx, weights, { includeDistantNoise: true })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => compareIso(a.event.startsAt, b.event.startsAt));
}

export function selectEventsForArtist(
  input: SelectorInput,
  artistId: string
): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  const matching = ctx.allEvents.filter((event) =>
    event.lineup.some((entry) => entry.artistId === artistId)
  );
  if (matching.length === 0) return [];

  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  return matching
    .map((event) =>
      scoreEvent(event, ctx, weights, { includeDistantNoise: true })
    )
    .filter((item): item is ScoredEvent => Boolean(item))
    .sort((a, b) => compareIso(a.event.startsAt, b.event.startsAt));
}

export function selectArtistScoreExplanation(
  input: SelectorInput,
  artistId: string
): ArtistScoreExplanation | null {
  const ctx = buildScoringContext(input);
  const weights = input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;
  return explainArtistScore(artistId, ctx, weights);
}
