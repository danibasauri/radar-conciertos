import type {
  Artist,
  ArtistScoreContribution,
  Event,
  EventLineupEntry,
  MonthHeatmapData,
  MonthHeatmapDay,
  RadarDayEventItem,
  RadarDaySection,
  ScoreBreakdown,
  ScoredEvent,
  ScoringWeights,
  UserLocation,
  Venue,
} from './types';

export const BILBAO_HOME_LOCATION: UserLocation = {
  city: 'Bilbao',
  lat: 43.263,
  lng: -2.935,
};

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  artistLove: 100,
  artistLike: 55,
  artistSuggested: 30,

  maxPositiveTagAffinity: 35,
  mutedCategoryPenalty: 60,
  mutedGenrePenalty: 18,
  maxNegativeTagPenalty: 70,

  lineupWeights: [1.0, 0.45, 0.25, 0.15],
  lineupTailWeight: 0.08,

  followedVenueBonus: 25,
  followedVenueMaxDistanceKm: 120,

  distanceFreeRadiusKm: 15,
  distanceNearRadiusKm: 120,
  distanceNearMaxPenalty: 25,
  distanceMidRadiusKm: 400,
  distanceMidMaxPenalty: 50,
  distanceFarRadiusKm: 1500,
  distanceFarMaxPenalty: 80,
  distanceAbsoluteMaxPenalty: 85,

  localSignalMaxDistanceKm: 30,
  travelSignalMinDistanceKm: 150,
  localInterestedArtistBonus: 12,
  localInterestedArtistCap: 18,
  localInterestedSceneBonus: 6,
  localInterestedSceneCap: 12,
  travelInterestedArtistBonus: 25,
  travelInterestedArtistCap: 40,
  travelInterestedSceneBonus: 10,
  travelInterestedSceneCap: 20,
  travelPassedDistanceExtraPenalty: 30,

  distantNoiseMinDistanceKm: 150,
  distantNoiseMinScore: 20,

  heatmapMinScore: 15,
  heatmapMaxScore: 115,
};

export interface ScoringContext {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  allEvents: Event[];
  homeLocation: UserLocation;
}

const EARTH_RADIUS_KM = 6371;
const MAX_MULTI_DAY_SPAN = 14;

const STRONG_NEGATIVE_CATEGORY_TAGS = new Set([
  'tributo',
  'coral',
  'clasica',
  'gospel',
  'infantil',
  'musical',
  'verbena',
]);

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

export function normalizeTag(tag: string): string {
  return tag
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Continuous piecewise-linear distance penalty (no hard cutoff).
 * - 0..15 km (Bilbao / metro): 0
 * - 15..120 km (Euskadi / day drive): 0 -> -25
 * - 120..400 km (weekend trip): -25 -> -50
 * - 400..1500+ km (European flight): -50 -> -80 (absolute cap -85)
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
    penalty = ratio * weights.distanceNearMaxPenalty;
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

interface TagProfile {
  positiveWeights: Map<string, number>;
  mutedCounts: Map<string, number>;
}

function buildTagProfile(context: ScoringContext): TagProfile {
  const positiveWeights = new Map<string, number>();
  const mutedArtistTags = new Map<string, Set<string>>();

  for (const artist of Object.values(context.artistsById)) {
    if (artist.status === 'love' || artist.status === 'like') {
      const weight = artist.status === 'love' ? 2 : 1;
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (!key) continue;
        positiveWeights.set(key, (positiveWeights.get(key) ?? 0) + weight);
      }
    } else if (artist.status === 'muted') {
      const tagSet = new Set<string>();
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (key) tagSet.add(key);
      }
      mutedArtistTags.set(artist.id, tagSet);
    }
  }

  // Enrich muted artist tags with event-level inferredTags for solo events
  for (const ev of context.allEvents) {
    if (!ev.inferredTags || ev.inferredTags.length === 0) continue;
    if (ev.lineup.length !== 1) continue;
    const soleId = ev.lineup[0]?.artistId;
    const tagSet = soleId ? mutedArtistTags.get(soleId) : undefined;
    if (!tagSet) continue;
    for (const rawTag of ev.inferredTags) {
      const key = normalizeTag(rawTag);
      if (key) tagSet.add(key);
    }
  }

  const mutedCounts = new Map<string, number>();
  for (const tagSet of mutedArtistTags.values()) {
    for (const key of tagSet) {
      mutedCounts.set(key, (mutedCounts.get(key) ?? 0) + 1);
    }
  }

  return { positiveWeights, mutedCounts };
}

function countSharedTags(aTags: string[], bTags: string[]): number {
  if (aTags.length === 0 || bTags.length === 0) return 0;
  const setA = new Set(aTags.map(normalizeTag).filter(Boolean));
  let shared = 0;
  for (const tag of bTags) {
    if (setA.has(normalizeTag(tag))) {
      shared += 1;
    }
  }
  return shared;
}

function computeArtistTagAffinity(
  artist: Artist,
  event: Event,
  tagProfile: TagProfile,
  weights: ScoringWeights
): {
  positiveTagPoints: number;
  negativeTagPoints: number;
  matchedTags: string[];
  penalizedTags: string[];
} {
  // Explicitly loved/liked artists are never penalized by muted tags and
  // already carry their explicit taste weight.
  if (artist.status === 'love' || artist.status === 'like') {
    return {
      positiveTagPoints: 0,
      negativeTagPoints: 0,
      matchedTags: [],
      penalizedTags: [],
    };
  }

  const targetTags = new Map<string, string>();
  const sourceTags =
    event.lineup.length <= 2
      ? [...artist.tags, ...(event.inferredTags ?? [])]
      : artist.tags;

  for (const rawTag of sourceTags) {
    const key = normalizeTag(rawTag);
    if (key && !targetTags.has(key)) {
      targetTags.set(key, rawTag.trim());
    }
  }

  if (targetTags.size === 0) {
    return {
      positiveTagPoints: 0,
      negativeTagPoints: 0,
      matchedTags: [],
      penalizedTags: [],
    };
  }

  let negativeTotal = 0;
  let hasStrongMutedCategory = false;
  const penalizedTags: string[] = [];

  for (const [key, displayLabel] of targetTags.entries()) {
    const mutedCount = tagProfile.mutedCounts.get(key) ?? 0;
    if (mutedCount <= 0) continue;

    penalizedTags.push(displayLabel);
    if (STRONG_NEGATIVE_CATEGORY_TAGS.has(key)) {
      hasStrongMutedCategory = true;
      negativeTotal +=
        weights.mutedCategoryPenalty + Math.min(2, mutedCount - 1) * 10;
    } else {
      negativeTotal += Math.min(3, mutedCount) * weights.mutedGenrePenalty;
    }
  }

  const cappedNegative =
    negativeTotal > 0
      ? -Math.min(weights.maxNegativeTagPenalty, Math.round(negativeTotal))
      : 0;

  // If a strong format category is muted (e.g. tributo, coral), do not award
  // positive genre credit for overlapping broad tags like `rock`.
  if (hasStrongMutedCategory) {
    return {
      positiveTagPoints: 0,
      negativeTagPoints: cappedNegative,
      matchedTags: [],
      penalizedTags,
    };
  }

  let positiveTotal = 0;
  const matchedTags: string[] = [];

  for (const [key, displayLabel] of targetTags.entries()) {
    if (STRONG_NEGATIVE_CATEGORY_TAGS.has(key)) continue;
    const strength = tagProfile.positiveWeights.get(key) ?? 0;
    if (strength <= 0) continue;
    matchedTags.push(displayLabel);
    // 1 liked artist tag -> +12, 1 loved artist tag -> +16, strong multi-artist tag -> +18
    positiveTotal += Math.min(18, 8 + strength * 4);
  }

  const cappedPositive =
    positiveTotal > 0
      ? Math.min(weights.maxPositiveTagAffinity, Math.round(positiveTotal))
      : 0;

  return {
    positiveTagPoints: cappedPositive,
    negativeTagPoints: cappedNegative,
    matchedTags,
    penalizedTags,
  };
}

/**
 * Calibrates local vs. travel willingness from historical `interested` and `passed` events:
 * - Local `interested` (<= 30 km) reinforces local/nearby affinity up to a strict cap,
 *   and does NOT inflate an artist into a European travel recommendation.
 * - Distant `interested` (>= 150 km) boosts travel affinity for that artist and their scene.
 * - Distant `passed` (>= 150 km) never hurts local affinity, but dampens future distant
 *   events of the same artist at that distance or farther ("like locally, won't travel").
 */
export function computeArtistIntentCalibration(
  targetArtist: Artist,
  targetDistanceKm: number,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: { excludeEventId?: string }
): { intentPoints: number; travelPassPenaltyPoints: number } {
  const isTargetTravel = targetDistanceKm >= weights.travelSignalMinDistanceKm;

  let localArtistBonus = 0;
  let localSceneBonus = 0;
  let travelArtistBonus = 0;
  let travelSceneBonus = 0;
  let hasDistantPassAtOrCloser = false;

  for (const signalEvent of context.allEvents) {
    if (options?.excludeEventId && signalEvent.id === options.excludeEventId) {
      continue;
    }
    if (signalEvent.intent !== 'interested' && signalEvent.intent !== 'passed') {
      continue;
    }

    const signalVenue = context.venuesById[signalEvent.venueId];
    if (!signalVenue) continue;

    const signalDistanceKm = haversineDistanceKm(context.homeLocation, signalVenue);
    const signalArtists = signalEvent.lineup
      .map((entry) => context.artistsById[entry.artistId])
      .filter((a): a is Artist => Boolean(a && a.status !== 'muted'));

    if (signalArtists.length === 0) continue;

    const includesTargetArtist = signalArtists.some((a) => a.id === targetArtist.id);

    if (signalEvent.intent === 'passed') {
      // Only treat single-artist / small-bill distant passes as artist travel ceiling signals
      // (passing a huge festival may be due to dates/price rather than a single act).
      if (
        isTargetTravel &&
        includesTargetArtist &&
        signalEvent.lineup.length <= 2 &&
        signalDistanceKm >= weights.travelSignalMinDistanceKm &&
        signalDistanceKm <= targetDistanceKm + 50
      ) {
        hasDistantPassAtOrCloser = true;
      }
      continue;
    }

    // intent === 'interested'
    const isSignalTravel = signalDistanceKm >= weights.travelSignalMinDistanceKm;
    const isSignalLocal = signalDistanceKm <= weights.localSignalMaxDistanceKm;

    if (includesTargetArtist) {
      if (isSignalTravel) {
        travelArtistBonus += weights.travelInterestedArtistBonus;
      } else if (isSignalLocal || !isTargetTravel) {
        localArtistBonus += weights.localInterestedArtistBonus;
      }
    } else {
      // Scene similarity from other artists on interested events
      let maxSharedTags = 0;
      for (const signalArtist of signalArtists) {
        const shared = countSharedTags(targetArtist.tags, signalArtist.tags);
        if (shared > maxSharedTags) maxSharedTags = shared;
      }
      if (maxSharedTags > 0) {
        const tagFactor = Math.min(2, maxSharedTags) * 0.5 + 0.5;
        if (isSignalTravel) {
          travelSceneBonus += weights.travelInterestedSceneBonus * tagFactor;
        } else if (isSignalLocal || !isTargetTravel) {
          localSceneBonus += weights.localInterestedSceneBonus * tagFactor;
        }
      }
    }
  }

  let intentPoints = 0;
  if (isTargetTravel) {
    // Only travel-proven signals boost long-distance events
    intentPoints =
      Math.min(weights.travelInterestedArtistCap, travelArtistBonus) +
      Math.min(weights.travelInterestedSceneCap, travelSceneBonus);
  } else {
    // Local / nearby events benefit from local signals (capped) + any travel conviction
    intentPoints =
      Math.min(weights.localInterestedArtistCap, localArtistBonus) +
      Math.min(weights.localInterestedSceneCap, localSceneBonus) +
      Math.min(weights.travelInterestedArtistCap, travelArtistBonus) * 0.5;
  }

  const travelPassPenaltyPoints =
    isTargetTravel && hasDistantPassAtOrCloser
      ? -weights.travelPassedDistanceExtraPenalty
      : 0;

  return {
    intentPoints: Math.round(intentPoints),
    travelPassPenaltyPoints,
  };
}

function getLineupWeight(rankIndex: number, weights: ScoringWeights): number {
  if (rankIndex < weights.lineupWeights.length) {
    return weights.lineupWeights[rankIndex];
  }
  return weights.lineupTailWeight;
}

function resolveLineupEntriesForDay(
  event: Event,
  forDay?: string
): EventLineupEntry[] {
  if (!forDay) return event.lineup;
  const daySpecific = event.lineup.filter((entry) => entry.day === forDay);
  return daySpecific.length > 0 ? daySpecific : event.lineup;
}

export interface ScoreEventOptions {
  /** Optional YYYY-MM-DD for scoring a specific day of a multi-day festival */
  forDay?: string;
  /** Keep distant events even if below `distantNoiseMinScore` (e.g. ArtistDetail / VenueDetail) */
  includeDistantNoise?: boolean;
  /** Keep events explicitly marked `passed` */
  includePassed?: boolean;
}

/**
 * Unified scoring engine for every event type:
 * solo concerts, multi-band local nights, European showcases, and multi-day festivals.
 */
export function scoreEvent(
  event: Event,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: ScoreEventOptions
): ScoredEvent | null {
  if (event.hidden) return null;
  if (!options?.includePassed && event.intent === 'passed') return null;

  const venue = context.venuesById[event.venueId];
  if (!venue) return null;

  const distanceKm = haversineDistanceKm(context.homeLocation, venue);
  const tagProfile = buildTagProfile(context);
  const activeEntries = resolveLineupEntriesForDay(event, options?.forDay);

  const uniqueArtists: Artist[] = [];
  const seenArtistIds = new Set<string>();
  let totalResolvedArtists = 0;
  let mutedArtistCount = 0;

  for (const entry of activeEntries) {
    if (seenArtistIds.has(entry.artistId)) continue;
    seenArtistIds.add(entry.artistId);

    const artist = context.artistsById[entry.artistId];
    if (!artist) continue;
    totalResolvedArtists += 1;

    if (artist.status === 'muted') {
      mutedArtistCount += 1;
      continue;
    }
    uniqueArtists.push(artist);
  }

  // If every artist in the bill is muted (or none resolved), exclude the event
  if (totalResolvedArtists === 0 || uniqueArtists.length === 0) {
    return null;
  }
  if (mutedArtistCount === totalResolvedArtists) {
    return null;
  }

  // Score each individual artist
  const rawContributions: ArtistScoreContribution[] = uniqueArtists.map((artist) => {
    let explicitPoints = 0;
    if (artist.status === 'love') {
      explicitPoints = weights.artistLove;
    } else if (artist.status === 'like') {
      explicitPoints = weights.artistLike;
    } else if (artist.source === 'suggested') {
      explicitPoints = weights.artistSuggested;
    }

    const tagAffinity = computeArtistTagAffinity(artist, event, tagProfile, weights);
    const intentCal = computeArtistIntentCalibration(
      artist,
      distanceKm,
      context,
      weights,
      { excludeEventId: event.id }
    );

    const rawScore =
      explicitPoints +
      tagAffinity.positiveTagPoints +
      tagAffinity.negativeTagPoints +
      intentCal.intentPoints +
      intentCal.travelPassPenaltyPoints;

    return {
      artist,
      explicitPoints,
      positiveTagPoints: tagAffinity.positiveTagPoints,
      negativeTagPoints: tagAffinity.negativeTagPoints,
      intentPoints: intentCal.intentPoints,
      travelPassPenaltyPoints: intentCal.travelPassPenaltyPoints,
      matchedTags: tagAffinity.matchedTags,
      penalizedTags: tagAffinity.penalizedTags,
      rawScore,
      weightedContribution: 0,
    };
  });

  // Sort by individual affinity descending so the strongest acts lead the diminishing curve
  rawContributions.sort((a, b) => {
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    if (b.explicitPoints !== a.explicitPoints) return b.explicitPoints - a.explicitPoints;
    return a.artist.name.localeCompare(b.artist.name);
  });

  // Combine with diminishing returns
  let musicScoreFloat = 0;
  let explicitSum = 0;
  let positiveTagSum = 0;
  let negativeTagSum = 0;
  let intentSum = 0;
  let travelPassSum = 0;

  const allNegative = rawContributions[0].rawScore < 0;

  if (allNegative) {
    const primary = rawContributions[0];
    primary.weightedContribution = primary.rawScore;
    musicScoreFloat = primary.rawScore;
    explicitSum = primary.explicitPoints;
    positiveTagSum = primary.positiveTagPoints;
    negativeTagSum = primary.negativeTagPoints;
    intentSum = primary.intentPoints;
    travelPassSum = primary.travelPassPenaltyPoints;
  } else {
    let positiveRank = 0;
    for (const contrib of rawContributions) {
      if (contrib.rawScore < 0) {
        contrib.weightedContribution = 0;
        continue;
      }
      const factor = getLineupWeight(positiveRank, weights);
      positiveRank += 1;
      contrib.weightedContribution = Math.round(contrib.rawScore * factor * 10) / 10;
      musicScoreFloat += contrib.rawScore * factor;
      explicitSum += contrib.explicitPoints * factor;
      positiveTagSum += contrib.positiveTagPoints * factor;
      negativeTagSum += contrib.negativeTagPoints * factor;
      intentSum += contrib.intentPoints * factor;
      travelPassSum += contrib.travelPassPenaltyPoints * factor;
    }
  }

  const musicScore = Math.round(musicScoreFloat);
  const followedVenuePoints =
    venue.followed && distanceKm <= weights.followedVenueMaxDistanceKm
      ? weights.followedVenueBonus
      : 0;
  const distancePenaltyPoints = computeDistancePenalty(distanceKm, weights);

  const total = musicScore + followedVenuePoints + distancePenaltyPoints;

  // Distant noise cutoff: keep the agenda clean of irrelevant far-away events
  // unless the user already marked the event as `interested`.
  if (
    !options?.includeDistantNoise &&
    event.intent !== 'interested' &&
    distanceKm >= weights.distantNoiseMinDistanceKm &&
    total < weights.distantNoiseMinScore
  ) {
    return null;
  }

  const matchedTagsSet = new Set<string>();
  const penalizedTagsSet = new Set<string>();
  for (const c of rawContributions) {
    for (const tag of c.matchedTags) matchedTagsSet.add(tag);
    for (const tag of c.penalizedTags) penalizedTagsSet.add(tag);
  }

  const loveArtists: Artist[] = [];
  const likeArtists: Artist[] = [];
  const suggestedArtists: Artist[] = [];
  const otherArtists: Artist[] = [];

  for (const c of rawContributions) {
    if (c.artist.status === 'love') loveArtists.push(c.artist);
    else if (c.artist.status === 'like') likeArtists.push(c.artist);
    else if (c.artist.source === 'suggested') suggestedArtists.push(c.artist);
    else otherArtists.push(c.artist);
  }

  const breakdown: ScoreBreakdown = {
    musicScore,
    explicitArtistPoints: Math.round(explicitSum),
    positiveTagPoints: Math.round(positiveTagSum),
    negativeTagPoints: Math.round(negativeTagSum),
    intentBonusPoints: Math.round(intentSum),
    travelPassPenaltyPoints: Math.round(travelPassSum),
    followedVenuePoints,
    distancePenaltyPoints,
    distanceKm,
    matchedTags: matchedTagsSet.size > 0 ? Array.from(matchedTagsSet) : undefined,
    penalizedTags: penalizedTagsSet.size > 0 ? Array.from(penalizedTagsSet) : undefined,
    artistContributions: rawContributions,
    total,
  };

  return {
    event,
    venue,
    primaryArtist: rawContributions[0].artist,
    lineupArtists: rawContributions.map((c) => c.artist),
    loveArtists,
    likeArtists,
    suggestedArtists,
    otherArtists,
    score: total,
    distanceKm,
    breakdown,
  };
}

/**
 * Ranks all eligible events across all distances by descending unified score.
 */
export function rankEvents(
  events: Event[],
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: ScoreEventOptions
): ScoredEvent[] {
  const scored: ScoredEvent[] = [];
  for (const event of events) {
    const item = scoreEvent(event, context, weights, options);
    if (item) scored.push(item);
  }

  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.event.startsAt.localeCompare(b.event.startsAt);
  });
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

export interface GroupByDayOptions extends ScoreEventOptions {
  /** Optional minimum date key `YYYY-MM-DD` (inclusive) */
  fromDateKey?: string;
  /** Optional filter predicate on scored items (e.g. local only, travels/festivals, interested) */
  filterItem?: (item: RadarDayEventItem) => boolean;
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
  const byDate = new Map<string, RadarDayEventItem[]>();

  for (const event of events) {
    const dateKeys = getEventDateKeys(event);
    const totalDays = dateKeys.length;
    if (totalDays === 0) continue;

    for (let idx = 0; idx < totalDays; idx += 1) {
      const dateKey = dateKeys[idx];
      if (options?.fromDateKey && dateKey < options.fromDateKey) {
        continue;
      }

      const scored = scoreEvent(event, context, weights, {
        ...options,
        forDay: totalDays > 1 ? dateKey : undefined,
      });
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
  const sortedDates = Array.from(byDate.keys()).sort((a, b) => a.localeCompare(b));

  for (const dateKey of sortedDates) {
    const dayEvents = byDate.get(dateKey)!;
    dayEvents.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.event.startsAt.localeCompare(b.event.startsAt);
    });

    const maxScore = dayEvents[0]?.score ?? 0;
    // Slight synergy boost (+4 per extra strong event >= 40 pts, up to +8)
    const extraGoodEvents = dayEvents
      .slice(1)
      .filter((item) => item.score >= 40).length;
    const heatScore = maxScore + Math.min(8, extraGoodEvents * 4);
    const heatIntensity = normalizeHeatIntensity(heatScore, weights);
    const heatColor = heatIntensityToColor(heatIntensity, dayEvents.length > 0);

    sections.push({
      dateKey,
      events: dayEvents,
      maxScore,
      heatScore,
      heatIntensity,
      heatColor,
    });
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
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): MonthHeatmapData {
  const sectionByDate = new Map(daySections.map((s) => [s.dateKey, s]));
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
