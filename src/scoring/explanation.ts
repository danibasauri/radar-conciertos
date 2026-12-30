import type { Artist, Event, ScoringWeights } from '../types';
import {
  computeArtistIntentCalibration,
  withPreparedContext,
} from './prepare';
import {
  computeArtistCoBillingAffinity,
  computeArtistSimilarAffinity,
} from './similarity';
import {
  BROAD_UMBRELLA_TAGS,
  computeArtistTagAffinity,
  MIN_SUBGENRE_MUTE_CONSENSUS,
  normalizeTag,
} from './tags';
import {
  DEFAULT_SCORING_WEIGHTS,
  type ArtistScoreExplanation,
  type ArtistTagScoreDetail,
  type FastNeutralArtistEvaluation,
  type PreparedScoringData,
  type ScoringContext,
} from './types';

const EMPTY_EVENT_FOR_FAST_TAGS: Pick<Event, 'lineup' | 'inferredTags'> = {
  lineup: [],
  inferredTags: undefined,
};

/**
 * O(1) standalone affinity evaluation for a neutral artist against `prepared` indices
 * (no `allEvents` scan). Ideal for fast batch mining in onboarding & local affinity rounds.
 */
export function evaluateNeutralArtistFast(
  artist: Artist,
  prepared: PreparedScoringData,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): FastNeutralArtistEvaluation {
  const similar = computeArtistSimilarAffinity(artist, prepared, weights);
  const tagRes = computeArtistTagAffinity(
    artist,
    EMPTY_EVENT_FOR_FAST_TAGS as Event,
    prepared.tagProfile,
    weights
  );
  const coBilling = computeArtistCoBillingAffinity(
    artist,
    '__fast_eval__',
    prepared,
    weights
  );

  return {
    similarPoints: similar.similarPoints,
    similarNegativePoints: similar.similarNegativePoints,
    similarMatchedArtists: similar.matchedArtists,
    similarDegree: similar.degree,
    similarMutedArtists: similar.mutedArtists,
    coBillingPoints: coBilling.coBillingPoints,
    coBillingRelatedArtists: coBilling.relatedArtists,
    positiveTagPoints: tagRes.positiveTagPoints,
    negativeTagPoints: tagRes.negativeTagPoints,
    matchedTags: tagRes.matchedTags,
    penalizedTags: tagRes.penalizedTags,
  };
}

/**
 * Produces a transparent, human-inspectable breakdown of how the scoring engine
 * evaluates a single artist (explicit rating, IDF-weighted tags, negative tags,
 * co-billing graph, ambient cap, and local/travel intent history).
 */
export function explainArtistScore(
  artistId: string,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ArtistScoreExplanation | null {
  const artist = context.artistsById[artistId];
  if (!artist) return null;

  const effectiveContext = withPreparedContext(context);
  const prepared = effectiveContext.prepared!;
  const tagProfile = prepared.tagProfile;

  let explicitPoints = 0;
  let explicitReason = 'Neutral (sin valoración explícita)';
  if (artist.status === 'idol') {
    explicitPoints = weights.artistIdol;
    explicitReason = 'Ídolo (viajaría por verle)';
  } else if (artist.status === 'love') {
    explicitPoints = weights.artistLove;
    explicitReason = 'Imprescindible (Love)';
  } else if (artist.status === 'like') {
    explicitPoints = weights.artistLike;
    explicitReason = 'Me gusta (Like)';
  } else if (artist.status === 'muted') {
    explicitPoints = 0;
    explicitReason = 'Silenciado (excluido del Radar)';
  } else if (artist.source === 'suggested') {
    explicitPoints = weights.artistSuggested;
    explicitReason = 'Sugerido por tu perfil / IA';
  }

  // Collect any inferredTags from solo/duo events for this artist (mirrors scoreEvent)
  const ownKeys = new Set(artist.tags.map(normalizeTag).filter(Boolean));
  const inheritedEventTags: string[] = [];
  const seenInherited = new Set<string>();
  for (const ev of effectiveContext.allEvents) {
    if (ev.hidden || ev.lineup.length > 2 || !ev.inferredTags?.length) continue;
    if (!ev.lineup.some((e) => e.artistId === artist.id)) continue;
    for (const rawTag of ev.inferredTags) {
      const key = normalizeTag(rawTag);
      if (!key || ownKeys.has(key) || seenInherited.has(key)) continue;
      seenInherited.add(key);
      inheritedEventTags.push(rawTag.trim());
    }
  }

  const targetTags = new Map<string, string>();
  for (const rawTag of [...artist.tags, ...inheritedEventTags]) {
    const key = normalizeTag(rawTag);
    if (key && !targetTags.has(key)) {
      targetTags.set(key, rawTag.trim());
    }
  }

  const isExplicitlyRated =
    artist.status === 'idol' ||
    artist.status === 'love' ||
    artist.status === 'like';

  const tagDetails: ArtistTagScoreDetail[] = [];
  let negativeUncapped = 0;
  let positiveTagUncappedFloat = 0;

  for (const [key, displayLabel] of targetTags.entries()) {
    const mutedCount = tagProfile.mutedCounts.get(key) ?? 0;
    const positiveStrength = tagProfile.positiveWeights.get(key) ?? 0;
    const specificity = tagProfile.tagSpecificity.get(key) ?? 1;
    const isExplicitDisliked = tagProfile.explicitDislikedTags.has(key);

    let penalized = false;
    let penaltyReason: ArtistTagScoreDetail['penaltyReason'];
    let rawPenaltyPoints = 0;

    if (!isExplicitlyRated && artist.status !== 'muted') {
      if (isExplicitDisliked && positiveStrength === 0) {
        penalized = true;
        penaltyReason = 'explicit_disliked';
        rawPenaltyPoints = weights.mutedGenrePenalty * 2;
        negativeUncapped += rawPenaltyPoints;
      } else if (
        !BROAD_UMBRELLA_TAGS.has(key) &&
        mutedCount >= MIN_SUBGENRE_MUTE_CONSENSUS &&
        positiveStrength === 0
      ) {
        penalized = true;
        penaltyReason = 'muted_consensus';
        const excess = mutedCount - MIN_SUBGENRE_MUTE_CONSENSUS + 1;
        rawPenaltyPoints = Math.min(2, excess) * weights.mutedGenrePenalty;
        negativeUncapped += rawPenaltyPoints;
      }
    }

    const rawPositiveFloat =
      !isExplicitlyRated && artist.status !== 'muted' && positiveStrength > 0
        ? Math.min(18, 8 + positiveStrength * 4) * specificity
        : 0;
    positiveTagUncappedFloat += rawPositiveFloat;
    const rawPositivePoints = Math.round(rawPositiveFloat * 10) / 10;

    tagDetails.push({
      tag: displayLabel,
      normalizedKey: key,
      positiveStrength,
      specificity: Math.round(specificity * 100) / 100,
      rawPositivePoints,
      mutedArtistCount: mutedCount,
      isExplicitDisliked,
      penalized,
      penaltyReason,
      rawPenaltyPoints,
    });
  }

  const positiveTagUncapped = Math.round(positiveTagUncappedFloat);
  const positiveTagPoints =
    positiveTagUncappedFloat > 0
      ? Math.min(
          weights.maxPositiveTagAffinity,
          Math.round(positiveTagUncappedFloat)
        )
      : 0;
  const negativeTagUncapped = negativeUncapped > 0 ? -Math.round(negativeUncapped) : 0;
  const negativeTagPoints =
    negativeUncapped > 0
      ? -Math.min(weights.maxNegativeTagPenalty, Math.round(negativeUncapped))
      : 0;

  const similar = computeArtistSimilarAffinity(artist, prepared, weights);

  // Co-billing links across all focused bills (synthetic exclude id so all real shared bills are visible)
  const coBillingRelatedArtists: Array<{ name: string; weight: number }> = [];
  let coBillingUncapped = 0;
  let coBillingPoints = 0;

  if (!isExplicitlyRated && artist.status !== 'muted') {
    const links = prepared.coBillingLinksByArtist.get(artist.id) ?? [];
    const weightBySeed = new Map<string, { name: string; weight: number }>();
    const seenSeedEvent = new Set<string>();
    let totalWeight = 0;

    for (const link of links) {
      const dedupKey = `${link.seedArtistId}::${link.eventId}`;
      if (seenSeedEvent.has(dedupKey)) continue;
      seenSeedEvent.add(dedupKey);
      totalWeight += link.weight;
      const prev = weightBySeed.get(link.seedArtistId);
      if (prev) prev.weight += link.weight;
      else {
        weightBySeed.set(link.seedArtistId, {
          name: link.seedArtistName,
          weight: link.weight,
        });
      }
    }

    if (totalWeight > 0) {
      coBillingUncapped = Math.round(totalWeight * 42);
      coBillingPoints = Math.min(weights.maxCoBillingAffinity, coBillingUncapped);
      for (const entry of Array.from(weightBySeed.values())
        .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
        .slice(0, 5)) {
        coBillingRelatedArtists.push({
          name: entry.name,
          weight: Math.round(entry.weight * 100) / 100,
        });
      }
    }
  }

  let effectivePositiveTagPoints = positiveTagPoints;
  let effectiveCoBillingPoints = coBillingPoints;
  let effectiveSimilarPoints = similar.similarPoints;
  let ambientCombinedCapped = false;
  if (positiveTagPoints + coBillingPoints > weights.maxCombinedAmbientAffinity) {
    ambientCombinedCapped = true;
    effectivePositiveTagPoints = Math.max(
      0,
      weights.maxCombinedAmbientAffinity - coBillingPoints
    );
  }

  // Keep total inferred discovery signals for a neutral artist strictly below explicit `artistLike`
  // so rating an artist 👍 Me gusta always increases their score (never neutral > like).
  const maxNeutralDiscovery = Math.max(0, weights.artistLike - 5);
  let neutralCapApplied = false;
  if (artist.status === 'neutral') {
    const budgetAfterSuggested = Math.max(0, maxNeutralDiscovery - explicitPoints);
    if (effectiveSimilarPoints > budgetAfterSuggested) {
      effectiveSimilarPoints = budgetAfterSuggested;
      neutralCapApplied = true;
    }
    const remAfterSimilar = Math.max(0, budgetAfterSuggested - effectiveSimilarPoints);
    if (effectiveCoBillingPoints > remAfterSimilar) {
      effectiveCoBillingPoints = remAfterSimilar;
      neutralCapApplied = true;
    }
    const remAfterCoBilling = Math.max(0, remAfterSimilar - effectiveCoBillingPoints);
    if (effectivePositiveTagPoints > remAfterCoBilling) {
      effectivePositiveTagPoints = remAfterCoBilling;
      neutralCapApplied = true;
    }
  }

  // Local (0 km) and travel (probed past any European travel pass distance) intent calibration signals
  const localIntent =
    artist.status === 'muted'
      ? {
          intentPoints: 0,
          artistIntentPoints: 0,
          sceneIntentPoints: 0,
          travelPassPenaltyPoints: 0,
        }
      : computeArtistIntentCalibration(artist, 0, effectiveContext, weights);

  let maxPassedSignalKm = 500;
  for (const sig of prepared.passedSignals) {
    if (sig.artistIds.has(artist.id) && sig.distanceKm > maxPassedSignalKm) {
      maxPassedSignalKm = sig.distanceKm;
    }
  }
  const travelIntent =
    artist.status === 'muted'
      ? {
          intentPoints: 0,
          artistIntentPoints: 0,
          sceneIntentPoints: 0,
          travelPassPenaltyPoints: 0,
        }
      : computeArtistIntentCalibration(
          artist,
          Math.max(weights.travelSignalMinDistanceKm + 100, maxPassedSignalKm),
          effectiveContext,
          weights
        );

  const localBaseScore =
    artist.status === 'muted'
      ? 0
      : explicitPoints +
        effectiveSimilarPoints +
        similar.similarNegativePoints +
        effectivePositiveTagPoints +
        effectiveCoBillingPoints +
        negativeTagPoints +
        localIntent.intentPoints;

  tagDetails.sort((a, b) => {
    if (a.penalized !== b.penalized) return a.penalized ? -1 : 1;
    if (b.rawPositivePoints !== a.rawPositivePoints) {
      return b.rawPositivePoints - a.rawPositivePoints;
    }
    return a.tag.localeCompare(b.tag);
  });

  return {
    artist,
    explicitPoints,
    explicitReason,
    positiveTagPoints,
    positiveTagUncapped,
    negativeTagPoints,
    negativeTagUncapped,
    tagDetails,
    similarPoints: effectiveSimilarPoints,
    similarNegativePoints: similar.similarNegativePoints,
    similarMatchedArtists: similar.matchedArtists,
    similarDegree: similar.degree,
    similarMutedArtists: similar.mutedArtists,
    coBillingPoints: effectiveCoBillingPoints,
    coBillingUncapped,
    coBillingRelatedArtists,
    ambientCombinedCapped,
    neutralCapApplied,
    effectivePositiveTagPoints,
    localIntentPoints: localIntent.intentPoints,
    localArtistIntentPoints: localIntent.artistIntentPoints,
    localSceneIntentPoints: localIntent.sceneIntentPoints,
    travelIntentPoints: travelIntent.intentPoints,
    travelArtistIntentPoints: travelIntent.artistIntentPoints,
    travelSceneIntentPoints: travelIntent.sceneIntentPoints,
    travelPassPenaltyPoints: travelIntent.travelPassPenaltyPoints,
    localBaseScore,
    inheritedEventTags,
    caps: {
      maxPositiveTagAffinity: weights.maxPositiveTagAffinity,
      maxCoBillingAffinity: weights.maxCoBillingAffinity,
      maxCombinedAmbientAffinity: weights.maxCombinedAmbientAffinity,
      maxNegativeTagPenalty: weights.maxNegativeTagPenalty,
    },
  };
}
