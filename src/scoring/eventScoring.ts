import type {
  Artist,
  ArtistScoreContribution,
  Event,
  EventLineupEntry,
  ScoreBreakdown,
  ScoredEvent,
  ScoringWeights,
} from '../types';
import {
  classifyTravelEffortTier,
  computeAmbientDistanceFactor,
  computeSimilarDirectDistanceFactor,
  evaluateTravelEffort,
  getCachedVenueDistance,
} from './distance';
import {
  computeArtistIntentCalibration,
  withPreparedContext,
} from './prepare';
import {
  computeArtistCoBillingAffinity,
  computeArtistSimilarAffinity,
  resolveFestivalSeriesId,
} from './similarity';
import { computeArtistTagAffinity } from './tags';
import {
  DEFAULT_SCORING_WEIGHTS,
  type ScoreEventOptions,
  type ScoringContext,
} from './types';
import {
  getUnannouncedEventTags,
  isUnannouncedLineupEvent,
} from './unannounced';

const MAX_LINEUP_TAIL_STEPS = 6;
const LINEUP_TAIL_DECAY = 0.55;
const DEFAULT_LIKE_LINEUP_WEIGHTS = [1.0, 0.7, 0.5, 0.38, 0.3];
const DEFAULT_LIKE_LINEUP_FLOOR = 0.25;
const MAX_LIKE_LINEUP_ARTISTS = 20;

function getLineupWeight(rankIndex: number, weights: ScoringWeights): number {
  if (rankIndex < weights.lineupWeights.length) {
    return weights.lineupWeights[rankIndex];
  }
  const tailStep = rankIndex - weights.lineupWeights.length;
  if (tailStep >= MAX_LINEUP_TAIL_STEPS) {
    return 0;
  }
  return weights.lineupTailWeight * Math.pow(LINEUP_TAIL_DECAY, tailStep);
}

function getLikeLineupWeight(likeRankIndex: number, weights: ScoringWeights): number {
  if (likeRankIndex >= MAX_LIKE_LINEUP_ARTISTS) {
    return 0;
  }
  const curve = weights.likeLineupWeights ?? DEFAULT_LIKE_LINEUP_WEIGHTS;
  if (likeRankIndex < curve.length) {
    return curve[likeRankIndex];
  }
  return weights.likeLineupFloor ?? DEFAULT_LIKE_LINEUP_FLOOR;
}

function resolveLineupEntriesForDay(
  event: Event,
  forDay?: string
): EventLineupEntry[] {
  if (!forDay) return event.lineup;
  const daySpecific = event.lineup.filter((entry) => entry.day === forDay);
  return daySpecific.length > 0 ? daySpecific : event.lineup;
}

export function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function computeVenueAffinity(
  event: Event,
  venueId: string,
  distanceKm: number,
  negativeTagPoints: number,
  prepared: NonNullable<ScoringContext['prepared']>,
  weights: ScoringWeights
): {
  points: number;
  source?: 'favorite' | 'history';
  count?: number;
} {
  // Never let venue loyalty override an explicit/learned style rejection
  if (negativeTagPoints < 0) {
    return { points: 0 };
  }

  const isFavorite = prepared.favoriteVenueIdSet.has(venueId);
  const favoritePts = isFavorite ? (weights.favoriteVenueBonus ?? 32) : 0;

  let historyPts = 0;
  let historyCount = 0;
  const maxHistoryDistanceKm = weights.effortTier1MaxKm ?? 140;
  if (event.kind !== 'festival' && distanceKm <= maxHistoryDistanceKm) {
    const venueHistory = prepared.venuePositiveEventIdsByVenue.get(venueId);
    if (venueHistory && venueHistory.size > 0) {
      historyCount = venueHistory.has(event.id)
        ? venueHistory.size - 1
        : venueHistory.size;
      if (historyCount > 0) {
        const steps = weights.venueHistoryBonusSteps ?? [12, 20, 28];
        historyPts = steps[Math.min(historyCount, steps.length) - 1];
      }
    }
  }

  if (favoritePts >= historyPts && favoritePts > 0) {
    return { points: favoritePts, source: 'favorite' };
  }
  if (historyPts > 0) {
    return { points: historyPts, source: 'history', count: historyCount };
  }
  return { points: 0 };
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

  const effectiveContext = withPreparedContext(context);
  const prepared = effectiveContext.prepared!;

  const distanceKm = getCachedVenueDistance(
    venue,
    effectiveContext,
    prepared.venueDistanceById
  );
  const tagProfile = prepared.tagProfile;
  const targetDateKey = options?.forDay ?? event.startsAt.slice(0, 10);

  // Unannounced lineup (e.g. future festival with empty or self-titled placeholder lineup):
  // keep the event alive using its scene tags, recurring-festival history, and travel effort.
  if (isUnannouncedLineupEvent(event, context.artistsById)) {
    const sceneTags = getUnannouncedEventTags(event, context.artistsById);
    const syntheticArtist: Artist = {
      id: `__unannounced__:${event.id}`,
      name: event.title,
      status: 'neutral',
      source: 'manual',
      tags: sceneTags,
    };
    const ambientFactor = computeAmbientDistanceFactor(
      distanceKm,
      targetDateKey,
      event,
      weights
    );
    const tagAffinity = computeArtistTagAffinity(
      syntheticArtist,
      event,
      tagProfile,
      weights
    );
    const positiveTagPoints = Math.round(
      tagAffinity.positiveTagPoints * ambientFactor
    );
    const negativeTagPoints = tagAffinity.negativeTagPoints;
    const musicScore = positiveTagPoints + negativeTagPoints;

    let attendedFestivalPoints = 0;
    let attendedFestivalYears: number[] | undefined;
    if (event.kind === 'festival') {
      const seriesId = resolveFestivalSeriesId(event);
      const attendedEntries = seriesId
        ? prepared.attendedFestivalEntriesBySeries.get(seriesId)
        : undefined;
      if (attendedEntries && attendedEntries.length > 0) {
        const otherYears = Array.from(
          new Set(
            attendedEntries
              .filter((entry) => entry.eventId !== event.id)
              .map((entry) => entry.year)
          )
        ).sort((a, b) => b - a);
        if (otherYears.length > 0) {
          const baseBonus = weights.attendedRecurringFestivalBonus ?? 26;
          const capBonus = weights.attendedRecurringFestivalCap ?? 40;
          attendedFestivalPoints = Math.min(
            capBonus,
            baseBonus + (otherYears.length - 1) * 10
          );
          attendedFestivalYears = otherYears;
        }
      }
    }

    const effortTierCacheKey = `${weights.effortTier0MaxKm ?? 28}:${weights.effortTier1MaxKm ?? 140}:${weights.effortTier2MaxKm ?? 650}`;
    if (
      !prepared.venueEffortTierById ||
      prepared.venueEffortTierCacheKey !== effortTierCacheKey
    ) {
      prepared.venueEffortTierById = new Map();
      prepared.venueEffortTierCacheKey = effortTierCacheKey;
    }
    let cachedEffortTier = prepared.venueEffortTierById.get(venue.id);
    if (cachedEffortTier === undefined) {
      cachedEffortTier = classifyTravelEffortTier(
        distanceKm,
        effectiveContext.homeLocation,
        venue,
        weights,
        prepared.homeHubMatch
      );
      prepared.venueEffortTierById.set(venue.id, cachedEffortTier);
    }
    const effort = evaluateTravelEffort(
      distanceKm,
      effectiveContext.homeLocation,
      venue,
      targetDateKey,
      event,
      weights,
      cachedEffortTier
    );
    const distancePenaltyPoints = effort.basePenaltyPoints;
    const weekdayDistancePenaltyPoints = effort.weekdayPenaltyPoints;
    const formatDelta =
      event.kind === 'club' && weights.clubScoreDelta ? weights.clubScoreDelta : 0;
    const venueAffinity = computeVenueAffinity(
      event,
      venue.id,
      distanceKm,
      negativeTagPoints,
      prepared,
      weights
    );

    const total =
      musicScore +
      attendedFestivalPoints +
      venueAffinity.points +
      distancePenaltyPoints +
      weekdayDistancePenaltyPoints +
      formatDelta;

    if (
      !options?.includeDistantNoise &&
      event.intent !== 'interested' &&
      event.intent !== 'attended' &&
      distanceKm >= weights.distantNoiseMinDistanceKm &&
      total < weights.distantNoiseMinScore
    ) {
      return null;
    }

    const breakdown: ScoreBreakdown = {
      musicScore,
      explicitArtistPoints: 0,
      positiveTagPoints,
      negativeTagPoints,
      intentBonusPoints: 0,
      travelPassPenaltyPoints: 0,
      attendedFestivalPoints:
        attendedFestivalPoints > 0 ? attendedFestivalPoints : undefined,
      attendedFestivalYears,
      venueAffinityPoints:
        venueAffinity.points > 0 ? venueAffinity.points : undefined,
      venueAffinitySource: venueAffinity.source,
      venueAffinityCount: venueAffinity.count,
      distancePenaltyPoints,
      weekdayDistancePenaltyPoints,
      formatDelta: formatDelta !== 0 ? formatDelta : undefined,
      travelEffortTier: effort.tier,
      travelEffortLabel: effort.label,
      ambientDistanceFactor:
        ambientFactor < 1 ? Math.round(ambientFactor * 100) / 100 : undefined,
      distanceKm,
      matchedTags:
        tagAffinity.matchedTags.length > 0 ? tagAffinity.matchedTags : undefined,
      penalizedTags:
        tagAffinity.penalizedTags.length > 0
          ? tagAffinity.penalizedTags
          : undefined,
      artistContributions: [],
      total,
    };

    return {
      event,
      venue,
      primaryArtist: syntheticArtist,
      lineupArtists: [],
      lineupUnannounced: true,
      idolArtists: undefined,
      loveArtists: [],
      likeArtists: [],
      suggestedArtists: [],
      otherArtists: [],
      score: total,
      distanceKm,
      travelEffortTier: effort.tier,
      breakdown,
    };
  }

  const activeEntries = resolveLineupEntriesForDay(event, options?.forDay);

  const uniqueArtists: Artist[] = [];
  const mutedArtists: Artist[] = [];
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
      mutedArtists.push(artist);
      continue;
    }
    uniqueArtists.push(artist);
  }

  // If every artist in the bill is muted (or none resolved), exclude by default;
  // when `includeMuted` is enabled (Radar daily view), retain with negative score (-100)
  // so it never vanishes mid-session and can be revealed under "Fuera de radar".
  if (totalResolvedArtists === 0) {
    return null;
  }
  if (uniqueArtists.length === 0 || mutedArtistCount === totalResolvedArtists) {
    if (!options?.includeMuted || mutedArtists.length === 0) {
      return null;
    }
    const effortTierCacheKey = `${weights.effortTier0MaxKm ?? 28}:${weights.effortTier1MaxKm ?? 140}:${weights.effortTier2MaxKm ?? 650}`;
    if (
      !prepared.venueEffortTierById ||
      prepared.venueEffortTierCacheKey !== effortTierCacheKey
    ) {
      prepared.venueEffortTierById = new Map();
      prepared.venueEffortTierCacheKey = effortTierCacheKey;
    }
    let cachedEffortTier = prepared.venueEffortTierById.get(venue.id);
    if (cachedEffortTier === undefined) {
      cachedEffortTier = classifyTravelEffortTier(
        distanceKm,
        effectiveContext.homeLocation,
        venue,
        weights,
        prepared.homeHubMatch
      );
      prepared.venueEffortTierById.set(venue.id, cachedEffortTier);
    }
    const effort = evaluateTravelEffort(
      distanceKm,
      effectiveContext.homeLocation,
      venue,
      targetDateKey,
      event,
      weights,
      cachedEffortTier
    );
    const total = -100 + effort.basePenaltyPoints + effort.weekdayPenaltyPoints;
    const breakdown: ScoreBreakdown = {
      musicScore: -100,
      explicitArtistPoints: -100,
      positiveTagPoints: 0,
      negativeTagPoints: 0,
      intentBonusPoints: 0,
      travelPassPenaltyPoints: 0,
      distancePenaltyPoints: effort.basePenaltyPoints,
      weekdayDistancePenaltyPoints: effort.weekdayPenaltyPoints,
      travelEffortTier: effort.tier,
      travelEffortLabel: effort.label,
      distanceKm,
      artistContributions: [],
      total,
    };
    return {
      event,
      venue,
      primaryArtist: mutedArtists[0],
      lineupArtists: mutedArtists,
      idolArtists: undefined,
      loveArtists: [],
      likeArtists: [],
      suggestedArtists: [],
      otherArtists: mutedArtists,
      score: total,
      distanceKm,
      travelEffortTier: effort.tier,
      breakdown,
    };
  }

  // Score each individual artist
  const rawContributions: Array<
    ArtistScoreContribution & {
      _artistIntentPoints: number;
      _sceneIntentPoints: number;
      _similarDirectPoints: number;
      _similarSecondDegreePoints: number;
    }
  > = uniqueArtists.map((artist) => {
    let explicitPoints = 0;
    if (artist.status === 'idol') {
      explicitPoints = weights.artistIdol;
    } else if (artist.status === 'love') {
      explicitPoints = weights.artistLove;
    } else if (artist.status === 'like') {
      explicitPoints = weights.artistLike;
    } else if (artist.source === 'suggested') {
      explicitPoints = weights.artistSuggested;
    }

    const tagAffinity = computeArtistTagAffinity(artist, event, tagProfile, weights);
    const similar = computeArtistSimilarAffinity(artist, prepared, weights);
    const coBilling = computeArtistCoBillingAffinity(
      artist,
      event.id,
      prepared,
      weights
    );
    const intentCal = computeArtistIntentCalibration(
      artist,
      distanceKm,
      effectiveContext,
      weights,
      { excludeEventId: event.id }
    );

    // Keep any single neutral artist's combined inferred discovery signals strictly below `artistLike`
    // so rating an artist 👍 Me gusta always lifts their score (never neutral > like).
    let effSimDirect = similar.directPoints;
    let effSim2nd = similar.secondDegreePoints;
    let effCoBilling = coBilling.coBillingPoints;
    let effPosTags = tagAffinity.positiveTagPoints;
    if (artist.status === 'neutral') {
      const maxNeutralDiscovery = Math.max(0, weights.artistLike - 5);
      const budgetAfterSuggested = Math.max(0, maxNeutralDiscovery - explicitPoints);
      if (effSimDirect > budgetAfterSuggested) {
        effSimDirect = budgetAfterSuggested;
      }
      const remAfterDirect = Math.max(0, budgetAfterSuggested - effSimDirect);
      if (effSim2nd > remAfterDirect) {
        effSim2nd = remAfterDirect;
      }
      const remAfterSim = Math.max(0, remAfterDirect - effSim2nd);
      if (effCoBilling > remAfterSim) {
        effCoBilling = remAfterSim;
      }
      const remAfterCoBilling = Math.max(0, remAfterSim - effCoBilling);
      if (effPosTags > remAfterCoBilling) {
        effPosTags = remAfterCoBilling;
      }
    }
    const effSimTotal = effSimDirect + effSim2nd;

    const rawScore =
      explicitPoints +
      effSimTotal +
      similar.similarNegativePoints +
      effPosTags +
      tagAffinity.negativeTagPoints +
      effCoBilling +
      intentCal.intentPoints +
      intentCal.travelPassPenaltyPoints;

    return {
      artist,
      explicitPoints,
      positiveTagPoints: effPosTags,
      negativeTagPoints: tagAffinity.negativeTagPoints,
      similarPoints: effSimTotal > 0 ? effSimTotal : undefined,
      similarNegativePoints:
        similar.similarNegativePoints < 0
          ? similar.similarNegativePoints
          : undefined,
      similarMatchedArtists:
        similar.matchedArtists.length > 0 ? similar.matchedArtists : undefined,
      similarDegree: similar.degree,
      similarMutedArtists:
        similar.mutedArtists.length > 0 ? similar.mutedArtists : undefined,
      coBillingPoints: effCoBilling,
      coBillingRelatedArtists:
        coBilling.relatedArtists.length > 0
          ? coBilling.relatedArtists
          : undefined,
      intentPoints: intentCal.intentPoints,
      travelPassPenaltyPoints: intentCal.travelPassPenaltyPoints,
      matchedTags: tagAffinity.matchedTags,
      penalizedTags: tagAffinity.penalizedTags,
      rawScore,
      weightedContribution: 0,
      _artistIntentPoints: intentCal.artistIntentPoints,
      _sceneIntentPoints: intentCal.sceneIntentPoints,
      _similarDirectPoints: effSimDirect,
      _similarSecondDegreePoints: effSim2nd,
    };
  });

  const ambientFactor = computeAmbientDistanceFactor(
    distanceKm,
    targetDateKey,
    event,
    weights
  );
  const similarDirectDistanceFactor = computeSimilarDirectDistanceFactor(
    distanceKm,
    targetDateKey,
    event
  );
  const isTargetTravel = distanceKm >= weights.travelSignalMinDistanceKm;

  const withEffective = rawContributions.map((contrib) => {
    const effSceneIntent = isTargetTravel
      ? contrib._sceneIntentPoints
      : contrib._sceneIntentPoints * ambientFactor;
    const effectiveScore =
      contrib.explicitPoints +
      contrib._similarDirectPoints * similarDirectDistanceFactor +
      contrib._similarSecondDegreePoints * ambientFactor +
      (contrib.similarNegativePoints ?? 0) +
      contrib.positiveTagPoints * ambientFactor +
      (contrib.coBillingPoints ?? 0) * ambientFactor +
      contrib.negativeTagPoints +
      contrib._artistIntentPoints +
      effSceneIntent +
      contrib.travelPassPenaltyPoints;
    return { ...contrib, _effectiveScore: effectiveScore };
  });

  // Sort by effective post-attenuation affinity descending so the strongest real acts lead the diminishing curve
  withEffective.sort((a, b) => {
    if (b._effectiveScore !== a._effectiveScore) {
      return b._effectiveScore - a._effectiveScore;
    }
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    if (b.explicitPoints !== a.explicitPoints) {
      return b.explicitPoints - a.explicitPoints;
    }
    return a.artist.name.localeCompare(b.artist.name);
  });

  // Combine with diminishing returns, capping event-level ambient signals (tags, co-billing & scene intent)
  // and keeping artist similarity graph as the primary discovery driver for neutral artists.
  let musicScoreFloat = 0;
  let explicitSum = 0;
  let positiveTagSum = 0;
  let negativeTagSum = 0;
  let similarDirectSum = 0;
  let similarSecondDegreeSum = 0;
  let similarNegativeSum = 0;
  let coBillingSum = 0;
  let intentSum = 0;
  let artistIntentSum = 0;
  let sceneIntentSum = 0;
  let travelPassSum = 0;

  const allNegative = withEffective[0]._effectiveScore < 0;

  if (allNegative) {
    const primary = withEffective[0];
    const adjPosTags = primary.positiveTagPoints * ambientFactor;
    const adjCoBilling = (primary.coBillingPoints ?? 0) * ambientFactor;
    const adjSimDirect =
      primary._similarDirectPoints * similarDirectDistanceFactor;
    const adjSim2nd = primary._similarSecondDegreePoints * ambientFactor;
    const adjSimNeg = primary.similarNegativePoints ?? 0;
    const adjSceneIntent = isTargetTravel
      ? primary._sceneIntentPoints
      : primary._sceneIntentPoints * ambientFactor;
    const adjIntent = primary._artistIntentPoints + adjSceneIntent;
    const adjRaw =
      primary.explicitPoints +
      adjSimDirect +
      adjSim2nd +
      adjSimNeg +
      adjPosTags +
      adjCoBilling +
      primary.negativeTagPoints +
      adjIntent +
      primary.travelPassPenaltyPoints;

    primary.weightedContribution = Math.round(adjRaw * 10) / 10;
    musicScoreFloat = adjRaw;
    explicitSum = primary.explicitPoints;
    positiveTagSum = adjPosTags;
    negativeTagSum = primary.negativeTagPoints;
    similarDirectSum = adjSimDirect;
    similarSecondDegreeSum = adjSim2nd;
    similarNegativeSum = adjSimNeg;
    coBillingSum = adjCoBilling;
    intentSum = adjIntent;
    travelPassSum = primary.travelPassPenaltyPoints;
  } else {
    let positiveRank = 0;
    let loveCount = 0;
    let likeRank = 0;
    let hasExplicitRatedArtist = false;
    for (const contrib of withEffective) {
      if (contrib._effectiveScore < 0) {
        contrib.weightedContribution = 0;
        continue;
      }

      let factor: number;
      if (contrib.artist.status === 'idol' || contrib.artist.status === 'love') {
        // Explicit `idol` & `love` artists stack linearly (1.0 each) so dream festival lineups
        // reflect their full pull instead of hitting a ~2x ceiling.
        factor = 1.0;
        loveCount += 1;
        hasExplicitRatedArtist = true;
      } else if (contrib.artist.status === 'like') {
        // Explicit `like` artists use a gentler curve with a floor: full 1.0 when anchoring
        // an event with no `love` acts, or tapering smoothly from 0.70 when supporting a `love`.
        const effectiveLikeRank = loveCount > 0 ? likeRank + 1 : likeRank;
        factor = getLikeLineupWeight(effectiveLikeRank, weights);
        likeRank += 1;
        hasExplicitRatedArtist = true;
      } else {
        // Neutral / discovery acts keep the steep diminishing curve so big lineups
        // cannot inflate via dozens of unrated artists.
        factor = getLineupWeight(positiveRank, weights);
      }
      positiveRank += 1;

      if (factor <= 0) {
        contrib.weightedContribution = 0;
        continue;
      }
      contrib.weightedContribution =
        Math.round(contrib._effectiveScore * factor * 10) / 10;
      explicitSum += contrib.explicitPoints * factor;
      positiveTagSum += contrib.positiveTagPoints * factor;
      negativeTagSum += contrib.negativeTagPoints * factor;
      similarDirectSum += contrib._similarDirectPoints * factor;
      similarSecondDegreeSum += contrib._similarSecondDegreePoints * factor;
      similarNegativeSum += (contrib.similarNegativePoints ?? 0) * factor;
      coBillingSum += (contrib.coBillingPoints ?? 0) * factor;
      artistIntentSum += contrib._artistIntentPoints * factor;
      sceneIntentSum += contrib._sceneIntentPoints * factor;
      travelPassSum += contrib.travelPassPenaltyPoints * factor;
    }

    const maxEventArtistIntent = isTargetTravel
      ? weights.travelInterestedArtistCap
      : weights.localInterestedArtistCap + weights.travelInterestedArtistCap * 0.5;
    const maxEventSceneIntent = isTargetTravel
      ? weights.travelInterestedSceneCap
      : weights.localInterestedSceneCap;

    positiveTagSum = Math.min(weights.maxPositiveTagAffinity, positiveTagSum);
    coBillingSum = Math.min(weights.maxCoBillingAffinity, coBillingSum);
    if (positiveTagSum + coBillingSum > weights.maxCombinedAmbientAffinity) {
      positiveTagSum = Math.max(
        0,
        weights.maxCombinedAmbientAffinity - coBillingSum
      );
    }

    similarDirectSum = Math.min(weights.maxSimilarDirectAffinity, similarDirectSum);
    similarSecondDegreeSum = Math.min(
      weights.maxSimilarSecondDegreeAffinity,
      similarSecondDegreeSum
    );
    if (
      similarDirectSum + similarSecondDegreeSum >
      weights.maxSimilarCombinedAffinity
    ) {
      similarSecondDegreeSum = Math.max(
        0,
        weights.maxSimilarCombinedAffinity - similarDirectSum
      );
    }

    // Cap event-level combined passive discovery below explicit `artistLike` when no rated artists are on the bill
    const maxEventPassiveDiscovery = Math.max(0, weights.artistLike - 5);
    const totalPassivePool =
      similarDirectSum + similarSecondDegreeSum + coBillingSum + positiveTagSum;
    if (!hasExplicitRatedArtist && totalPassivePool > maxEventPassiveDiscovery) {
      const passiveBudget = Math.max(0, maxEventPassiveDiscovery - explicitSum);
      similarDirectSum = Math.min(similarDirectSum, passiveBudget);
      const rem1 = Math.max(0, passiveBudget - similarDirectSum);
      similarSecondDegreeSum = Math.min(similarSecondDegreeSum, rem1);
      const rem2 = Math.max(0, rem1 - similarSecondDegreeSum);
      coBillingSum = Math.min(coBillingSum, rem2);
      const rem3 = Math.max(0, rem2 - coBillingSum);
      positiveTagSum = Math.min(positiveTagSum, rem3);
    }

    // Attenuate passive ambient signals by distance & weekday.
    // 1st-degree similarity graph holds stronger on regional weekend trips than generic tags.
    positiveTagSum *= ambientFactor;
    coBillingSum *= ambientFactor;
    similarDirectSum *= similarDirectDistanceFactor;
    similarSecondDegreeSum *= ambientFactor;

    artistIntentSum = Math.min(maxEventArtistIntent, artistIntentSum);
    sceneIntentSum = Math.min(maxEventSceneIntent, sceneIntentSum);
    if (!isTargetTravel) {
      sceneIntentSum *= ambientFactor;
    }
    intentSum = artistIntentSum + sceneIntentSum;

    musicScoreFloat =
      explicitSum +
      similarDirectSum +
      similarSecondDegreeSum +
      similarNegativeSum +
      positiveTagSum +
      coBillingSum +
      negativeTagSum +
      intentSum +
      travelPassSum;
  }

  const musicScore = Math.round(musicScoreFloat);

  let attendedFestivalPoints = 0;
  let attendedFestivalYears: number[] | undefined;
  if (event.kind === 'festival') {
    const seriesId = resolveFestivalSeriesId(event);
    const attendedEntries = seriesId
      ? prepared.attendedFestivalEntriesBySeries.get(seriesId)
      : undefined;
    if (attendedEntries && attendedEntries.length > 0) {
      const otherYears = Array.from(
        new Set(
          attendedEntries
            .filter((entry) => entry.eventId !== event.id)
            .map((entry) => entry.year)
        )
      ).sort((a, b) => b - a);
      if (otherYears.length > 0) {
        const baseBonus = weights.attendedRecurringFestivalBonus ?? 26;
        const capBonus = weights.attendedRecurringFestivalCap ?? 40;
        attendedFestivalPoints = Math.min(
          capBonus,
          baseBonus + (otherYears.length - 1) * 10
        );
        attendedFestivalYears = otherYears;
      }
    }
  }

  const effortTierCacheKey = `${weights.effortTier0MaxKm ?? 28}:${weights.effortTier1MaxKm ?? 140}:${weights.effortTier2MaxKm ?? 650}`;
  if (
    !prepared.venueEffortTierById ||
    prepared.venueEffortTierCacheKey !== effortTierCacheKey
  ) {
    prepared.venueEffortTierById = new Map();
    prepared.venueEffortTierCacheKey = effortTierCacheKey;
  }
  let cachedEffortTier = prepared.venueEffortTierById.get(venue.id);
  if (cachedEffortTier === undefined) {
    cachedEffortTier = classifyTravelEffortTier(
      distanceKm,
      effectiveContext.homeLocation,
      venue,
      weights,
      prepared.homeHubMatch
    );
    prepared.venueEffortTierById.set(venue.id, cachedEffortTier);
  }

  const effort = evaluateTravelEffort(
    distanceKm,
    effectiveContext.homeLocation,
    venue,
    targetDateKey,
    event,
    weights,
    cachedEffortTier
  );
  const distancePenaltyPoints = effort.basePenaltyPoints;
  const weekdayDistancePenaltyPoints = effort.weekdayPenaltyPoints;

  const formatDelta =
    event.kind === 'club' && weights.clubScoreDelta ? weights.clubScoreDelta : 0;
  const venueAffinity = computeVenueAffinity(
    event,
    venue.id,
    distanceKm,
    Math.round(negativeTagSum),
    prepared,
    weights
  );

  const total =
    musicScore +
    attendedFestivalPoints +
    venueAffinity.points +
    distancePenaltyPoints +
    weekdayDistancePenaltyPoints +
    formatDelta;

  const hasIdolOnBill = withEffective.some((c) => c.artist.status === 'idol');

  // Distant noise cutoff: keep the agenda clean of irrelevant far-away events
  // unless the user already marked the event as `interested`/`attended` or an `idol` is playing.
  if (
    !options?.includeDistantNoise &&
    !hasIdolOnBill &&
    event.intent !== 'interested' &&
    event.intent !== 'attended' &&
    distanceKm >= weights.distantNoiseMinDistanceKm &&
    total < weights.distantNoiseMinScore
  ) {
    return null;
  }

  const matchedTagsSet = new Set<string>();
  const penalizedTagsSet = new Set<string>();
  const coBillingRelatedSet = new Set<string>();
  const similarMatchedSet = new Set<string>();
  const similarMutedSet = new Set<string>();
  let eventSimilarDegree: 1 | 2 | undefined;
  for (const c of withEffective) {
    for (const tag of c.matchedTags) matchedTagsSet.add(tag);
    for (const tag of c.penalizedTags) penalizedTagsSet.add(tag);
    if (c.coBillingRelatedArtists) {
      for (const name of c.coBillingRelatedArtists) {
        coBillingRelatedSet.add(name);
      }
    }
    if (c.similarMatchedArtists) {
      for (const name of c.similarMatchedArtists) {
        similarMatchedSet.add(name);
      }
    }
    if (c.similarMutedArtists) {
      for (const name of c.similarMutedArtists) {
        similarMutedSet.add(name);
      }
    }
    if (c.similarDegree === 1) {
      eventSimilarDegree = 1;
    } else if (c.similarDegree === 2 && !eventSimilarDegree) {
      eventSimilarDegree = 2;
    }
  }

  const idolArtists: Artist[] = [];
  const loveArtists: Artist[] = [];
  const likeArtists: Artist[] = [];
  const suggestedArtists: Artist[] = [];
  const otherArtists: Artist[] = [];

  for (const c of withEffective) {
    if (c.artist.status === 'idol') idolArtists.push(c.artist);
    else if (c.artist.status === 'love') loveArtists.push(c.artist);
    else if (c.artist.status === 'like') likeArtists.push(c.artist);
    else if (c.artist.source === 'suggested') suggestedArtists.push(c.artist);
    else otherArtists.push(c.artist);
  }

  const roundedCoBilling = Math.round(coBillingSum);
  const roundedSimilarPos = Math.round(similarDirectSum + similarSecondDegreeSum);
  const roundedSimilarNeg = Math.round(similarNegativeSum);
  const breakdown: ScoreBreakdown = {
    musicScore,
    explicitArtistPoints: Math.round(explicitSum),
    positiveTagPoints: Math.round(positiveTagSum),
    negativeTagPoints: Math.round(negativeTagSum),
    similarPoints: roundedSimilarPos > 0 ? roundedSimilarPos : undefined,
    similarNegativePoints: roundedSimilarNeg < 0 ? roundedSimilarNeg : undefined,
    similarMatchedArtists:
      roundedSimilarPos > 0 && similarMatchedSet.size > 0
        ? Array.from(similarMatchedSet).slice(0, 3)
        : undefined,
    similarDegree: roundedSimilarPos > 0 ? eventSimilarDegree : undefined,
    similarMutedArtists:
      similarMutedSet.size > 0
        ? Array.from(similarMutedSet).slice(0, 3)
        : undefined,
    coBillingPoints: roundedCoBilling > 0 ? roundedCoBilling : undefined,
    coBillingRelatedArtists:
      roundedCoBilling > 0 && coBillingRelatedSet.size > 0
        ? Array.from(coBillingRelatedSet).slice(0, 3)
        : undefined,
    intentBonusPoints: Math.round(intentSum),
    travelPassPenaltyPoints: Math.round(travelPassSum),
    attendedFestivalPoints:
      attendedFestivalPoints > 0 ? attendedFestivalPoints : undefined,
    attendedFestivalYears,
    venueAffinityPoints:
      venueAffinity.points > 0 ? venueAffinity.points : undefined,
    venueAffinitySource: venueAffinity.source,
    venueAffinityCount: venueAffinity.count,
    distancePenaltyPoints,
    weekdayDistancePenaltyPoints,
    formatDelta: formatDelta !== 0 ? formatDelta : undefined,
    travelEffortTier: effort.tier,
    travelEffortLabel: effort.label,
    ambientDistanceFactor:
      ambientFactor < 1 ? Math.round(ambientFactor * 100) / 100 : undefined,
    distanceKm,
    matchedTags: matchedTagsSet.size > 0 ? Array.from(matchedTagsSet) : undefined,
    penalizedTags: penalizedTagsSet.size > 0 ? Array.from(penalizedTagsSet) : undefined,
    artistContributions: withEffective.map(
      ({
        _artistIntentPoints: _,
        _sceneIntentPoints: __,
        _similarDirectPoints: ___,
        _similarSecondDegreePoints: ____,
        _effectiveScore: _____,
        ...publicContrib
      }) => publicContrib
    ),
    total,
  };

  return {
    event,
    venue,
    primaryArtist: withEffective[0].artist,
    lineupArtists: withEffective.map((c) => c.artist),
    idolArtists,
    loveArtists,
    likeArtists,
    suggestedArtists,
    otherArtists,
    score: total,
    distanceKm,
    travelEffortTier: effort.tier,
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
  const effectiveContext = withPreparedContext(context);
  const scored: ScoredEvent[] = [];
  for (const event of events) {
    const item = scoreEvent(event, effectiveContext, weights, options);
    if (item) scored.push(item);
  }

  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareIso(a.event.startsAt, b.event.startsAt);
  });
}
