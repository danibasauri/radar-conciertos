import type { Artist, ScoringWeights } from '../types';
import { getCachedVenueDistance, resolveHomeHubMatch } from './distance';
import {
  buildCoBillingIndex,
  buildPreparedSimilarGraph,
  resolveFestivalSeriesId,
} from './similarity';
import { buildTagProfile, normalizeTag } from './tags';
import {
  DEFAULT_SCORING_WEIGHTS,
  type AttendedFestivalEntry,
  type PreparedScoringData,
  type PreparedSignalEvent,
  type ScoringContext,
} from './types';

/**
 * Precomputes the tag profile, venue distance cache, co-billing index, similarity graph,
 * and compact signal-event index once per scoring pass so batch scoring runs in O(E).
 */
export function prepareScoringData(context: ScoringContext): PreparedScoringData {
  const tagProfile = buildTagProfile(context);
  const coBillingLinksByArtist = buildCoBillingIndex(context);
  const similarGraph = buildPreparedSimilarGraph(
    context.artistsById,
    context.ratedArtistIds
  );
  const venueDistanceById = new Map<string, number>();
  const homeHubMatch = resolveHomeHubMatch(context.homeLocation);
  const interestedSignals: PreparedSignalEvent[] = [];
  const passedSignals: PreparedSignalEvent[] = [];
  const passedArtistIds = new Set<string>();
  const interestedSignalArtistIds = new Set<string>();
  const interestedSignalAllTags = new Set<string>();
  const attendedFestivalEntriesBySeries = new Map<
    string,
    AttendedFestivalEntry[]
  >();
  const favoriteVenueIdSet: ReadonlySet<string> =
    context.favoriteVenueIds instanceof Set
      ? context.favoriteVenueIds
      : new Set(context.favoriteVenueIds ?? []);
  const venuePositiveEventIdsByVenue = new Map<string, Set<string>>();

  // Fast O(I) signal event iteration when intent indices are available
  const hasIntentIndices =
    context.interestedEventIds !== undefined &&
    context.attendedEventIds !== undefined &&
    context.passedEventIds !== undefined;

  const signalEventCandidates: Iterable<typeof context.allEvents[number]> = hasIntentIndices
    ? (function* () {
        const byId = new Map<string, typeof context.allEvents[number]>();
        const totalIntents =
          context.interestedEventIds!.size +
          context.attendedEventIds!.size +
          context.passedEventIds!.size;
        if (totalIntents === 0) return;
        for (const ev of context.allEvents) {
          if (
            context.interestedEventIds!.has(ev.id) ||
            context.attendedEventIds!.has(ev.id) ||
            context.passedEventIds!.has(ev.id)
          ) {
            byId.set(ev.id, ev);
            if (byId.size >= totalIntents) break;
          }
        }
        yield* byId.values();
      })()
    : context.allEvents;

  for (const signalEvent of signalEventCandidates) {
    if (
      signalEvent.intent !== 'interested' &&
      signalEvent.intent !== 'passed' &&
      signalEvent.intent !== 'attended'
    ) {
      continue;
    }

    const signalVenue = context.venuesById[signalEvent.venueId];
    if (!signalVenue) continue;

    const isInterested = signalEvent.intent === 'interested';
    const isAttended = signalEvent.intent === 'attended';
    if ((isInterested || isAttended) && signalEvent.kind !== 'festival') {
      let set = venuePositiveEventIdsByVenue.get(signalEvent.venueId);
      if (!set) {
        set = new Set<string>();
        venuePositiveEventIdsByVenue.set(signalEvent.venueId, set);
      }
      set.add(signalEvent.id);
    }
    const isLargeFestivalSignal =
      (isInterested || isAttended) &&
      (signalEvent.kind === 'festival' || signalEvent.lineup.length > 4);

    if (isAttended && signalEvent.kind === 'festival') {
      const seriesId = resolveFestivalSeriesId(signalEvent);
      if (seriesId) {
        const year =
          signalEvent.editionYear ??
          Number.parseInt(signalEvent.startsAt.slice(0, 4), 10);
        if (!Number.isNaN(year)) {
          const list = attendedFestivalEntriesBySeries.get(seriesId) ?? [];
          list.push({ eventId: signalEvent.id, year });
          attendedFestivalEntriesBySeries.set(seriesId, list);
        }
      }
    }

    const artistIds = new Set<string>();
    const artistNormalizedTags: string[][] = [];
    const allNormalizedTags = new Set<string>();

    for (const entry of signalEvent.lineup) {
      const artist = context.artistsById[entry.artistId];
      if (!artist || artist.status === 'muted') continue;

      const isExplicitPositive =
        artist.status === 'idol' ||
        artist.status === 'love' ||
        artist.status === 'like';

      // For large festivals (e.g. 50+ acts), attending or bookmarking the festival calibrates
      // the festival's recurring loyalty and musical scene, NOT solo travel willingness for
      // every individual `like`/`love` artist on the poster (only focused gigs <= 4 acts do).
      if (isLargeFestivalSignal) {
        if (!isExplicitPositive) continue;
      } else {
        artistIds.add(artist.id);
      }

      if ((isInterested || isAttended) && artist.tags.length > 0) {
        const normalizedTags: string[] = [];
        for (const rawTag of artist.tags) {
          const key = normalizeTag(rawTag);
          if (key) {
            normalizedTags.push(key);
            allNormalizedTags.add(key);
          }
        }
        if (normalizedTags.length > 0) {
          artistNormalizedTags.push(normalizedTags);
        }
      }
    }

    // For large festivals, always include the festival's curated scene tags
    // so travel conviction calibrates for that musical scene even before rating individual acts.
    if (
      isLargeFestivalSignal &&
      signalEvent.inferredTags &&
      signalEvent.inferredTags.length > 0
    ) {
      const festTags: string[] = [];
      for (const rawTag of signalEvent.inferredTags) {
        const key = normalizeTag(rawTag);
        if (key) {
          festTags.push(key);
          allNormalizedTags.add(key);
        }
      }
      if (festTags.length > 0) {
        artistNormalizedTags.push(festTags);
      }
    }

    if (artistIds.size === 0 && allNormalizedTags.size === 0) continue;

    const distanceKm = getCachedVenueDistance(
      signalVenue,
      context,
      venueDistanceById
    );

    if (isInterested || isAttended) {
      interestedSignals.push({
        id: signalEvent.id,
        intent: isAttended ? 'attended' : 'interested',
        distanceKm,
        lineupLength: signalEvent.lineup.length,
        artistIds,
        artistNormalizedTags,
        allNormalizedTags,
      });
      for (const id of artistIds) {
        interestedSignalArtistIds.add(id);
      }
      for (const tag of allNormalizedTags) {
        interestedSignalAllTags.add(tag);
      }
    } else if (signalEvent.lineup.length <= 2) {
      passedSignals.push({
        id: signalEvent.id,
        intent: 'passed',
        distanceKm,
        lineupLength: signalEvent.lineup.length,
        artistIds,
        artistNormalizedTags,
        allNormalizedTags,
      });
      for (const id of artistIds) {
        passedArtistIds.add(id);
      }
    }
  }

  return {
    tagProfile,
    coBillingLinksByArtist,
    similarGraph,
    venueDistanceById,
    homeHubMatch,
    interestedSignals,
    passedSignals,
    passedArtistIds,
    interestedSignalArtistIds,
    interestedSignalAllTags,
    attendedFestivalEntriesBySeries,
    favoriteVenueIdSet,
    venuePositiveEventIdsByVenue,
  };
}

export function withPreparedContext(context: ScoringContext): ScoringContext {
  if (context.prepared) return context;
  return {
    ...context,
    prepared: prepareScoringData(context),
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
): {
  intentPoints: number;
  artistIntentPoints: number;
  sceneIntentPoints: number;
  travelPassPenaltyPoints: number;
} {
  const prepared = context.prepared ?? prepareScoringData(context);
  const isTargetTravel = targetDistanceKm >= weights.travelSignalMinDistanceKm;
  const excludeEventId = options?.excludeEventId;

  const shouldCheckPassed =
    isTargetTravel && prepared.passedArtistIds.has(targetArtist.id);

  if (prepared.interestedSignals.length === 0 && !shouldCheckPassed) {
    return {
      intentPoints: 0,
      artistIntentPoints: 0,
      sceneIntentPoints: 0,
      travelPassPenaltyPoints: 0,
    };
  }

  // Fast O(1) bailout when target artist isn't in any interested/attended signal
  // and shares zero tags with all interested/attended signals combined.
  let canMatchInterested = prepared.interestedSignalArtistIds.has(targetArtist.id);
  if (
    !canMatchInterested &&
    targetArtist.tags.length > 0 &&
    prepared.interestedSignalAllTags.size > 0
  ) {
    for (let i = 0; i < targetArtist.tags.length; i += 1) {
      const key = normalizeTag(targetArtist.tags[i]);
      if (key && prepared.interestedSignalAllTags.has(key)) {
        canMatchInterested = true;
        break;
      }
    }
  }
  if (!canMatchInterested && !shouldCheckPassed) {
    return {
      intentPoints: 0,
      artistIntentPoints: 0,
      sceneIntentPoints: 0,
      travelPassPenaltyPoints: 0,
    };
  }

  let hasDistantPassAtOrCloser = false;
  if (shouldCheckPassed) {
    for (const signal of prepared.passedSignals) {
      if (excludeEventId && signal.id === excludeEventId) continue;
      if (
        signal.artistIds.has(targetArtist.id) &&
        signal.distanceKm >= weights.travelSignalMinDistanceKm &&
        signal.distanceKm <= targetDistanceKm + 50
      ) {
        hasDistantPassAtOrCloser = true;
        break;
      }
    }
  }

  let localArtistBonus = 0;
  let localSceneBonus = 0;
  let travelArtistBonus = 0;
  let travelSceneBonus = 0;

  let targetTagSet: Set<string> | null = null;
  const getTargetTagSet = (): Set<string> => {
    if (targetTagSet !== null) return targetTagSet;
    targetTagSet = new Set<string>();
    for (const rawTag of targetArtist.tags) {
      const key = normalizeTag(rawTag);
      if (key) targetTagSet.add(key);
    }
    return targetTagSet;
  };

  for (const signal of prepared.interestedSignals) {
    if (excludeEventId && signal.id === excludeEventId) continue;

    const isSignalTravel = signal.distanceKm >= weights.travelSignalMinDistanceKm;
    // Travel targets only use travel-proven signals
    if (isTargetTravel && !isSignalTravel) continue;

    const isSignalLocal = signal.distanceKm <= weights.localSignalMaxDistanceKm;
    const includesTargetArtist = signal.artistIds.has(targetArtist.id);

    if (includesTargetArtist) {
      if (isSignalTravel) {
        travelArtistBonus += weights.travelInterestedArtistBonus;
      } else if (isSignalLocal || !isTargetTravel) {
        localArtistBonus += weights.localInterestedArtistBonus;
      }
    } else if (
      targetArtist.status !== 'idol' &&
      targetArtist.status !== 'love' &&
      targetArtist.tags.length > 0 &&
      signal.allNormalizedTags.size > 0
    ) {
      const targetSet = getTargetTagSet();
      if (targetSet.size === 0) continue;

      let hasAnyOverlap = false;
      for (const tag of targetSet) {
        if (signal.allNormalizedTags.has(tag)) {
          hasAnyOverlap = true;
          break;
        }
      }
      if (!hasAnyOverlap) continue;

      let maxSharedTags = 0;
      for (const signalTags of signal.artistNormalizedTags) {
        let shared = 0;
        for (const tag of signalTags) {
          if (targetSet.has(tag)) {
            shared += 1;
          }
        }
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

  let artistIntentPoints = 0;
  let sceneIntentPoints = 0;
  if (isTargetTravel) {
    // Only travel-proven signals boost long-distance events
    artistIntentPoints = Math.min(weights.travelInterestedArtistCap, travelArtistBonus);
    sceneIntentPoints = Math.min(weights.travelInterestedSceneCap, travelSceneBonus);
  } else {
    // Local / nearby events benefit from local signals (capped) + any travel conviction
    artistIntentPoints =
      Math.min(weights.localInterestedArtistCap, localArtistBonus) +
      Math.min(weights.travelInterestedArtistCap, travelArtistBonus) * 0.5;
    sceneIntentPoints = Math.min(weights.localInterestedSceneCap, localSceneBonus);
  }
  const intentPoints = artistIntentPoints + sceneIntentPoints;

  const travelPassPenaltyPoints =
    isTargetTravel && hasDistantPassAtOrCloser
      ? -weights.travelPassedDistanceExtraPenalty
      : 0;

  return {
    intentPoints: Math.round(intentPoints),
    artistIntentPoints: Math.round(artistIntentPoints),
    sceneIntentPoints: Math.round(sceneIntentPoints),
    travelPassPenaltyPoints,
  };
}
