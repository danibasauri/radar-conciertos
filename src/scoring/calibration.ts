import type { Artist, Event, TunerSuggestion } from '../types';
import { getCachedVenueDistance } from './distance';
import { withPreparedContext } from './prepare';
import {
  computeArtistCoBillingAffinity,
  computeArtistSimilarAffinity,
} from './similarity';
import {
  BROAD_UMBRELLA_TAGS,
  computeArtistTagAffinity,
  normalizeTag,
} from './tags';
import {
  DEFAULT_SCORING_WEIGHTS,
  type CalibrationCandidatesOptions,
  type ScoringContext,
} from './types';
import { isUnannouncedLineupEvent } from './unannounced';

interface ArtistUpcomingSummary {
  artist: Artist;
  upcomingCount: number;
  nearestDistanceKm: number;
  nearestCity: string;
  nearestVenueName: string;
  sampleEvent: Event;
}

function normalizeCandidateName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Selects real catalog artists for Active Learning calibration:
 * - `mixed`: neutral artists with BOTH positive pull (matching tags, co-billing with loved/liked acts,
 *   or similar artists) AND negative/tension pull (penalized tags, soft-muted tag overlap,
 *   distant pass, or unfamiliar subgenres on a co-billed gig).
 * - `noise`: neutral artists suspected of being noise for the user (penalized or soft-muted
 *   subgenres, muted similarity consensus, or nearby local artists outside the user's positive scenes).
 */
export function findCalibrationCandidates(
  context: ScoringContext,
  options: CalibrationCandidatesOptions
): TunerSuggestion[] {
  const weights = options.weights ?? DEFAULT_SCORING_WEIGHTS;
  const limit = options.limit ?? 6;
  const effectiveContext = withPreparedContext(context);
  const prepared = effectiveContext.prepared!;
  const tagProfile = prepared.tagProfile;
  const fromDateKey = options.fromDateKey;

  const summaryByArtistId = new Map<string, ArtistUpcomingSummary>();

  for (const event of effectiveContext.allEvents) {
    if (event.hidden || event.intent === 'passed') continue;
    if (isUnannouncedLineupEvent(event, effectiveContext.artistsById)) continue;
    if (fromDateKey) {
      const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
      if (endDateKey < fromDateKey) continue;
    }

    const venue = effectiveContext.venuesById[event.venueId];
    if (!venue) continue;

    const distanceKm = getCachedVenueDistance(
      venue,
      effectiveContext,
      prepared.venueDistanceById
    );

    const seenInEvent = new Set<string>();
    for (const entry of event.lineup) {
      if (seenInEvent.has(entry.artistId)) continue;
      seenInEvent.add(entry.artistId);

      const artist = effectiveContext.artistsById[entry.artistId];
      if (!artist || artist.status !== 'neutral') continue;
      if (options.excludedArtistIds?.has(artist.id)) continue;
      if (options.excludedNames?.has(normalizeCandidateName(artist.name))) continue;

      const existing = summaryByArtistId.get(artist.id);
      if (!existing) {
        summaryByArtistId.set(artist.id, {
          artist,
          upcomingCount: 1,
          nearestDistanceKm: distanceKm,
          nearestCity: venue.city,
          nearestVenueName: venue.name,
          sampleEvent: event,
        });
      } else {
        existing.upcomingCount += 1;
        if (distanceKm < existing.nearestDistanceKm) {
          existing.nearestDistanceKm = distanceKm;
          existing.nearestCity = venue.city;
          existing.nearestVenueName = venue.name;
          existing.sampleEvent = event;
        }
      }
    }
  }

  if (summaryByArtistId.size === 0) {
    return [];
  }

  const hasPositiveProfile = tagProfile.positiveWeights.size > 0;
  const scoredCandidates: Array<{
    suggestion: TunerSuggestion;
    priority: number;
    primaryTagKey: string;
  }> = [];

  for (const summary of summaryByArtistId.values()) {
    const { artist, sampleEvent } = summary;
    const tagAffinity = computeArtistTagAffinity(
      artist,
      sampleEvent,
      tagProfile,
      weights
    );
    // Use a synthetic event id so co-billing links from the artist's actual upcoming gig are visible
    const coBilling = computeArtistCoBillingAffinity(
      artist,
      '__calibration__',
      prepared,
      weights
    );
    const similar = computeArtistSimilarAffinity(artist, prepared, weights);

    const targetTags = new Map<string, string>();
    const rawSourceTags =
      sampleEvent.lineup.length <= 2
        ? [...artist.tags, ...(sampleEvent.inferredTags ?? [])]
        : artist.tags;
    for (const rawTag of rawSourceTags) {
      const key = normalizeTag(rawTag);
      if (key && !targetTags.has(key)) {
        targetTags.set(key, rawTag.trim());
      }
    }

    const softMutedTags: Array<{ key: string; label: string; mutedCount: number }> = [];
    const explicitConflictTags: Array<{ key: string; label: string }> = [];
    const unfamiliarSpecificTags: Array<{ key: string; label: string }> = [];

    for (const [key, label] of targetTags.entries()) {
      const mutedCount = tagProfile.mutedCounts.get(key) ?? 0;
      const positiveWeight = tagProfile.positiveWeights.get(key) ?? 0;
      const isBroad = BROAD_UMBRELLA_TAGS.has(key);
      const isExplicit = tagProfile.explicitDislikedTags.has(key);

      if (isExplicit) {
        explicitConflictTags.push({ key, label });
      }
      if (!isBroad && mutedCount > 0 && positiveWeight === 0) {
        softMutedTags.push({ key, label, mutedCount });
      }
      if (!isBroad && positiveWeight === 0) {
        unfamiliarSpecificTags.push({ key, label });
      }
    }

    // Pick a safe, specific non-umbrella tag the user can block in 1 tap (never broad umbrella genres)
    let suggestedBlockTag: string | undefined;
    const blockPool = [
      ...softMutedTags.map((t) => ({ key: t.key, label: t.label })),
      ...unfamiliarSpecificTags,
    ];
    for (const item of blockPool) {
      if (BROAD_UMBRELLA_TAGS.has(item.key)) continue;
      if (tagProfile.explicitDislikedTags.has(item.key)) continue;
      const posW = tagProfile.positiveWeights.get(item.key) ?? 0;
      if (posW > 0) continue;
      suggestedBlockTag = item.key;
      break;
    }

    const proximityBonus =
      summary.nearestDistanceKm <= 30
        ? 24
        : summary.nearestDistanceKm <= 120
        ? 14
        : summary.nearestDistanceKm <= 400
        ? 4
        : 0;
    const frequencyBonus = Math.min(10, (summary.upcomingCount - 1) * 3);
    const contextBadge = `${summary.nearestCity} · ${summary.upcomingCount} ${
      summary.upcomingCount === 1 ? 'fecha' : 'fechas'
    }`;

    const effectiveArtist: Artist =
      artist.tags.length > 0
        ? artist
        : {
            ...artist,
            tags: Array.from(targetTags.values()).slice(0, 4),
          };

    if (options.mode === 'mixed') {
      const positiveParts: string[] = [];
      let positiveStrength = 0;

      if (similar.similarPoints > 0 && similar.matchedArtists.length > 0) {
        positiveParts.push(
          `Similar a ${similar.matchedArtists.slice(0, 2).join(' y ')}`
        );
        positiveStrength += Math.min(36, similar.similarPoints);
      }
      if (coBilling.coBillingPoints > 0 && coBilling.relatedArtists.length > 0) {
        positiveParts.push(
          `Comparte cartel con ${coBilling.relatedArtists.slice(0, 2).join(' y ')}`
        );
        positiveStrength += 28;
      }
      if (tagAffinity.positiveTagPoints > 0 && tagAffinity.matchedTags.length > 0) {
        positiveParts.push(
          `Afín por ${tagAffinity.matchedTags.slice(0, 2).join(', ')}`
        );
        positiveStrength += Math.min(28, tagAffinity.positiveTagPoints);
      }

      const hasSingleMutedGraphDoubt =
        similar.hasMutedConflict && similar.mutedArtists.length > 0;

      if (positiveStrength <= 0 && !hasSingleMutedGraphDoubt) continue;

      const negativeParts: string[] = [];
      let negativeStrength = 0;

      if (hasSingleMutedGraphDoubt) {
        negativeParts.push(
          `Similar a ${similar.mutedArtists.slice(0, 2).join(' y ')}`
        );
        negativeStrength += similar.similarPoints > 0 ? 38 : 30;
        if (positiveStrength <= 0) {
          positiveParts.push('Cerca en tu radar sin señal clara');
          positiveStrength = 22;
        }
      }

      if (tagAffinity.penalizedTags.length > 0) {
        negativeParts.push(
          `Choca con descartes: ${tagAffinity.penalizedTags.slice(0, 2).join(', ')}`
        );
        negativeStrength += 36;
      } else if (explicitConflictTags.length > 0) {
        negativeParts.push(
          `Mezcla con estilo evitado: ${explicitConflictTags
            .slice(0, 2)
            .map((t) => t.label)
            .join(', ')}`
        );
        negativeStrength += 34;
      }

      const uniqueSoftMuted = softMutedTags.filter(
        (t) =>
          !tagAffinity.penalizedTags.some((p) => normalizeTag(p) === t.key) &&
          !explicitConflictTags.some((e) => e.key === t.key)
      );
      if (uniqueSoftMuted.length > 0) {
        negativeParts.push(
          `Coincide con silenciados: ${uniqueSoftMuted
            .slice(0, 2)
            .map((t) => t.label)
            .join(', ')}`
        );
        negativeStrength += 28;
      }

      if (prepared.passedArtistIds.has(artist.id)) {
        negativeParts.push('Ya pasaste de una fecha suya');
        negativeStrength += 22;
      }

      if (
        negativeStrength === 0 &&
        unfamiliarSpecificTags.length > 0 &&
        (coBilling.coBillingPoints > 0 ||
          (tagAffinity.positiveTagPoints > 0 &&
            tagAffinity.positiveTagPoints <= 16 &&
            unfamiliarSpecificTags.length >= 2))
      ) {
        negativeParts.push(
          `Explora territorio nuevo: ${unfamiliarSpecificTags
            .slice(0, 2)
            .map((t) => t.label)
            .join(', ')}`
        );
        negativeStrength += coBilling.coBillingPoints > 0 ? 22 : 14;
      }

      if (negativeStrength <= 0) continue;

      const balanceScore = Math.min(positiveStrength, negativeStrength) * 2;
      const priority = balanceScore + proximityBonus + frequencyBonus;
      const positiveSignal = positiveParts.slice(0, 2).join(' · ');
      const negativeSignal = negativeParts.slice(0, 2).join(' · ');

      scoredCandidates.push({
        priority,
        primaryTagKey:
          suggestedBlockTag ??
          unfamiliarSpecificTags[0]?.key ??
          targetTags.keys().next().value ??
          artist.id,
        suggestion: {
          artist: effectiveArtist,
          reason: 'Señales mixtas en tu radar: ¿te encaja o mejor descartarlo?',
          positiveSignal,
          negativeSignal,
          contextBadge,
          suggestedBlockTag:
            tagAffinity.penalizedTags.length > 0 || uniqueSoftMuted.length > 0
              ? suggestedBlockTag
              : undefined,
          origin: 'catalog',
        },
      });
    } else {
      // mode === 'noise'
      const hasStrongPositivePull =
        similar.similarPoints >= 18 ||
        tagAffinity.positiveTagPoints >= 10 ||
        coBilling.coBillingPoints > 0;
      if (hasStrongPositivePull) continue;

      let noiseScore = 0;
      let negativeSignal = '';

      if (similar.similarNegativePoints < 0 && similar.mutedArtists.length > 0) {
        noiseScore += 92;
        negativeSignal = `Muy similar a descartados: ${similar.mutedArtists
          .slice(0, 2)
          .join(', ')}`;
      } else if (tagAffinity.negativeTagPoints < 0 && tagAffinity.penalizedTags.length > 0) {
        noiseScore += 86;
        negativeSignal = `Coincide con estilos penalizados: ${tagAffinity.penalizedTags
          .slice(0, 2)
          .join(', ')}`;
      } else if (softMutedTags.length > 0 && tagAffinity.positiveTagPoints <= 6) {
        noiseScore += 74 + Math.min(12, softMutedTags[0].mutedCount * 4);
        negativeSignal = `Comparte estilo con artistas silenciados: ${softMutedTags
          .slice(0, 2)
          .map((t) => t.label)
          .join(', ')}`;
      } else if (
        hasPositiveProfile &&
        summary.nearestDistanceKm <= weights.nearbyMaxDistanceKm &&
        tagAffinity.positiveTagPoints === 0 &&
        unfamiliarSpecificTags.length > 0
      ) {
        noiseScore += 28;
        negativeSignal = `Fuera de tus escenas (${unfamiliarSpecificTags
          .slice(0, 2)
          .map((t) => t.label)
          .join(', ')}) pero sale en tu agenda`;
      } else {
        continue;
      }

      const priority = noiseScore + proximityBonus + frequencyBonus;
      scoredCandidates.push({
        priority,
        primaryTagKey:
          suggestedBlockTag ??
          softMutedTags[0]?.key ??
          unfamiliarSpecificTags[0]?.key ??
          artist.id,
        suggestion: {
          artist: effectiveArtist,
          reason: `Posible ruido en ${summary.nearestVenueName} (${summary.nearestCity})`,
          negativeSignal,
          contextBadge,
          suggestedBlockTag,
          origin: 'catalog',
        },
      });
    }
  }

  scoredCandidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.suggestion.artist.name.localeCompare(b.suggestion.artist.name);
  });

  // Diversify so a single noisy/conflicting tag doesn't monopolize all 6 slots when other tags exist
  const selected: TunerSuggestion[] = [];
  const tagCounts = new Map<string, number>();
  const deferred: typeof scoredCandidates = [];

  for (const item of scoredCandidates) {
    const count = tagCounts.get(item.primaryTagKey) ?? 0;
    if (count < 2) {
      selected.push(item.suggestion);
      tagCounts.set(item.primaryTagKey, count + 1);
      if (selected.length >= limit) break;
    } else {
      deferred.push(item);
    }
  }

  if (selected.length < limit) {
    for (const item of deferred) {
      selected.push(item.suggestion);
      if (selected.length >= limit) break;
    }
  }

  return selected;
}
