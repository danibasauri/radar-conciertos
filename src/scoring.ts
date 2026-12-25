import type {
  Artist,
  Event,
  Festival,
  LocalScoreBreakdown,
  ScoredEvent,
  ScoredFestival,
  ScoredTourEvent,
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
  localLove: 300,
  localLike: 100,
  localSuggested: 60,
  followedVenue: 80,
  distancePenaltyPerKm: 0.35,
  maxDistancePenalty: 120,
  localMaxRadiusKm: 180,
  intentSameArtistGoing: 45,
  intentSameArtistWouldGo: 38,
  intentSceneGoing: 20,
  intentSceneWouldGo: 16,
  travelSignalDistanceThresholdKm: 80,
  travelBonusMultiplier: 1.5,
  maxSameArtistIntentBonus: 150,
  maxSceneIntentBonus: 90,
  festivalLove: 10,
  festivalLike: 2,
  festivalSuggested: 1,
};

export interface ScoringContext {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  allEvents: Event[];
  homeLocation: UserLocation;
}

const EARTH_RADIUS_KM = 6371;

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

function normalizeTag(tag: string): string {
  return tag.trim().toLowerCase();
}

function countSharedTags(aTags: string[], bTags: string[]): number {
  if (aTags.length === 0 || bTags.length === 0) return 0;
  const setA = new Set(aTags.map(normalizeTag));
  let shared = 0;
  for (const tag of bTags) {
    if (setA.has(normalizeTag(tag))) {
      shared += 1;
    }
  }
  return shared;
}

/**
 * Computes the live-intent bonus for a target artist based on `going` / `would_go`
 * signals across all events. Signals marked `passed` never penalize an artist.
 * Events marked `going`/`would_go` far from `homeLocation` get amplified by
 * `travelBonusMultiplier` to reflect real willingness to travel for that artist/scene.
 */
export function computeArtistIntentBonus(
  targetArtist: Artist,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: { excludeEventId?: string; onlyTravelSignals?: boolean }
): number {
  let sameArtistBonus = 0;
  let sceneBonus = 0;

  for (const signalEvent of context.allEvents) {
    if (options?.excludeEventId && signalEvent.id === options.excludeEventId) {
      continue;
    }
    if (signalEvent.intent !== 'going' && signalEvent.intent !== 'would_go') {
      continue;
    }

    const signalArtist = context.artistsById[signalEvent.artistId];
    const signalVenue = context.venuesById[signalEvent.venueId];
    if (!signalArtist || !signalVenue) {
      continue;
    }

    const signalDistanceKm = haversineDistanceKm(context.homeLocation, signalVenue);
    const isTravelSignal = signalDistanceKm >= weights.travelSignalDistanceThresholdKm;
    if (options?.onlyTravelSignals && !isTravelSignal) {
      continue;
    }

    const multiplier = isTravelSignal ? weights.travelBonusMultiplier : 1;

    if (signalArtist.id === targetArtist.id) {
      const base =
        signalEvent.intent === 'going'
          ? weights.intentSameArtistGoing
          : weights.intentSameArtistWouldGo;
      sameArtistBonus += base * multiplier;
    } else {
      const sharedTags = countSharedTags(targetArtist.tags, signalArtist.tags);
      if (sharedTags > 0) {
        const base =
          signalEvent.intent === 'going'
            ? weights.intentSceneGoing
            : weights.intentSceneWouldGo;
        // Diminishing returns beyond 2 shared tags so generic tags don't dominate
        const tagFactor = Math.min(2, sharedTags) * 0.5 + 0.5;
        sceneBonus += base * tagFactor * multiplier;
      }
    }
  }

  const cappedSameArtist = Math.min(weights.maxSameArtistIntentBonus, sameArtistBonus);
  const cappedScene = Math.min(weights.maxSceneIntentBonus, sceneBonus);
  return Math.round(cappedSameArtist + cappedScene);
}

/**
 * Scores a single event for the Local Recommendations feed.
 * Returns null if the event should be excluded (muted artist, passed/hidden event, or outside local radius).
 */
export function scoreLocalEvent(
  event: Event,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ScoredEvent | null {
  if (event.hidden || event.intent === 'passed') {
    return null;
  }

  const artist = context.artistsById[event.artistId];
  const venue = context.venuesById[event.venueId];
  if (!artist || !venue) {
    return null;
  }

  if (artist.status === 'muted') {
    return null;
  }

  const distanceKm = haversineDistanceKm(context.homeLocation, venue);
  if (distanceKm > weights.localMaxRadiusKm) {
    return null;
  }

  let artistStatusPoints = 0;
  let suggestedPoints = 0;

  if (artist.status === 'love') {
    artistStatusPoints = weights.localLove;
  } else if (artist.status === 'like') {
    artistStatusPoints = weights.localLike;
  } else if (artist.source === 'suggested') {
    suggestedPoints = weights.localSuggested;
  }

  const followedVenuePoints = venue.followed ? weights.followedVenue : 0;
  const intentBonusPoints = computeArtistIntentBonus(artist, context, weights);
  const distancePenaltyPoints = -Math.min(
    weights.maxDistancePenalty,
    Math.round(distanceKm * weights.distancePenaltyPerKm)
  );

  const total =
    artistStatusPoints +
    suggestedPoints +
    followedVenuePoints +
    intentBonusPoints +
    distancePenaltyPoints;

  const breakdown: LocalScoreBreakdown = {
    artistStatusPoints,
    suggestedPoints,
    followedVenuePoints,
    intentBonusPoints,
    distancePenaltyPoints,
    distanceKm,
    total,
  };

  return {
    event,
    artist,
    venue,
    score: total,
    distanceKm,
    breakdown,
  };
}

/**
 * Ranks all eligible local events by descending score, breaking ties chronologically.
 */
export function rankLocalEvents(
  events: Event[],
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ScoredEvent[] {
  const scored: ScoredEvent[] = [];

  for (const event of events) {
    const item = scoreLocalEvent(event, context, weights);
    if (item) {
      scored.push(item);
    }
  }

  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return a.event.startsAt.localeCompare(b.event.startsAt);
  });
}

/**
 * Ranks tour dates for "Mis Artistas (Europa)" across all distances.
 * Includes `love` and `like` artists (or only `love` when `onlyLove` is true).
 * Applies travel bonus when the artist/scene has `going` or `would_go` signals
 * outside the user's home city.
 */
export function rankArtistTourEvents(
  events: Event[],
  context: ScoringContext,
  options?: { onlyLove?: boolean; sortBy?: 'relevance' | 'date' },
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ScoredTourEvent[] {
  const onlyLove = options?.onlyLove ?? false;
  const sortBy = options?.sortBy ?? 'relevance';
  const items: ScoredTourEvent[] = [];

  for (const event of events) {
    if (event.hidden || event.intent === 'passed') {
      continue;
    }

    const artist = context.artistsById[event.artistId];
    const venue = context.venuesById[event.venueId];
    if (!artist || !venue) {
      continue;
    }

    const isEligible =
      artist.status === 'love' || (!onlyLove && artist.status === 'like');
    if (!isEligible) {
      continue;
    }

    const distanceKm = haversineDistanceKm(context.homeLocation, venue);
    const statusBase = artist.status === 'love' ? weights.localLove : weights.localLike;
    const travelBonusPoints = computeArtistIntentBonus(artist, context, weights, {
      onlyTravelSignals: true,
    });
    const generalIntentBonus = computeArtistIntentBonus(artist, context, weights);
    // Gentle distance decay for European tours, offset when travel signals exist
    const distanceDecay = Math.min(80, Math.round(distanceKm * 0.04));
    const score = statusBase + generalIntentBonus + travelBonusPoints - distanceDecay;

    items.push({
      event,
      artist,
      venue,
      distanceKm,
      travelBonusPoints,
      score,
    });
  }

  return items.sort((a, b) => {
    if (sortBy === 'date') {
      return a.event.startsAt.localeCompare(b.event.startsAt);
    }
    if (b.score !== a.score) return b.score - a.score;
    return a.event.startsAt.localeCompare(b.event.startsAt);
  });
}

/**
 * Scores a festival based on lineup matches with `love`, `like`, and `suggested` artists.
 * `muted` artists are excluded from matches and score.
 */
export function scoreFestival(
  festival: Festival,
  artistsById: Record<string, Artist>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ScoredFestival {
  const loveArtists: Artist[] = [];
  const likeArtists: Artist[] = [];
  const suggestedArtists: Artist[] = [];
  const otherArtists: Artist[] = [];

  const seen = new Set<string>();
  for (const artistId of festival.lineupArtistIds) {
    if (seen.has(artistId)) continue;
    seen.add(artistId);

    const artist = artistsById[artistId];
    if (!artist || artist.status === 'muted') {
      continue;
    }

    if (artist.status === 'love') {
      loveArtists.push(artist);
    } else if (artist.status === 'like') {
      likeArtists.push(artist);
    } else if (artist.source === 'suggested') {
      suggestedArtists.push(artist);
    } else {
      otherArtists.push(artist);
    }
  }

  const score =
    loveArtists.length * weights.festivalLove +
    likeArtists.length * weights.festivalLike +
    suggestedArtists.length * weights.festivalSuggested;

  return {
    festival,
    score,
    loveArtists,
    likeArtists,
    suggestedArtists,
    otherArtists,
  };
}

/**
 * Ranks festivals by descending affinity score, breaking ties by `love` count then start date.
 */
export function rankFestivals(
  festivals: Festival[],
  artistsById: Record<string, Artist>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ScoredFestival[] {
  return festivals
    .map((festival) => scoreFestival(festival, artistsById, weights))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.loveArtists.length !== a.loveArtists.length) {
        return b.loveArtists.length - a.loveArtists.length;
      }
      return a.festival.startDate.localeCompare(b.festival.startDate);
    });
}
