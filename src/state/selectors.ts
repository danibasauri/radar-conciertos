import {
  DEFAULT_SCORING_WEIGHTS,
  haversineDistanceKm,
  rankArtistTourEvents,
  rankFestivals,
  rankLocalEvents,
  type ScoringContext,
} from '../scoring';
import type {
  Artist,
  Event,
  Festival,
  ScoredEvent,
  ScoredFestival,
  ScoredTourEvent,
  ScoringWeights,
  UserLocation,
  Venue,
} from '../types';

export interface SelectorInput {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  festivals: Festival[];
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

export function selectLocalFeed(input: SelectorInput): ScoredEvent[] {
  const ctx = buildScoringContext(input);
  return rankLocalEvents(
    ctx.allEvents,
    ctx,
    input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS
  );
}

export function selectEuropeTourFeed(
  input: SelectorInput,
  options?: { onlyLove?: boolean; sortBy?: 'relevance' | 'date' }
): ScoredTourEvent[] {
  const ctx = buildScoringContext(input);
  return rankArtistTourEvents(
    ctx.allEvents,
    ctx,
    options,
    input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS
  );
}

export function selectRankedFestivals(input: SelectorInput): ScoredFestival[] {
  return rankFestivals(
    input.festivals,
    input.artistsById,
    input.scoringWeights ?? DEFAULT_SCORING_WEIGHTS
  );
}

export interface LocalVenueItem {
  venue: Venue;
  distanceKm: number;
  upcomingCount: number;
}

/**
 * Returns venues within the local radius (Bilbao + nearby), followed venues first.
 */
export function selectLocalVenues(input: SelectorInput): LocalVenueItem[] {
  const events = Object.values(input.eventsById);
  const countByVenue: Record<string, number> = {};

  for (const event of events) {
    if (event.hidden || event.intent === 'passed') continue;
    const artist = input.artistsById[event.artistId];
    if (artist?.status === 'muted') continue;
    countByVenue[event.venueId] = (countByVenue[event.venueId] ?? 0) + 1;
  }

  return Object.values(input.venuesById)
    .map((venue) => ({
      venue,
      distanceKm: haversineDistanceKm(input.homeLocation, venue),
      upcomingCount: countByVenue[venue.id] ?? 0,
    }))
    .filter((item) => item.distanceKm <= input.scoringWeights.localMaxRadiusKm)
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

export interface VenueEventItem {
  event: Event;
  artist: Artist;
  venue: Venue;
  distanceKm: number;
}

export function selectEventsForVenue(
  input: SelectorInput,
  venueId: string
): VenueEventItem[] {
  const venue = input.venuesById[venueId];
  if (!venue) return [];
  const distanceKm = haversineDistanceKm(input.homeLocation, venue);

  return Object.values(input.eventsById)
    .filter((event) => {
      if (event.venueId !== venueId) return false;
      if (event.hidden || event.intent === 'passed') return false;
      const artist = input.artistsById[event.artistId];
      return Boolean(artist && artist.status !== 'muted');
    })
    .map((event) => ({
      event,
      artist: input.artistsById[event.artistId],
      venue,
      distanceKm,
    }))
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt));
}

export function selectEventsForArtist(
  input: SelectorInput,
  artistId: string
): VenueEventItem[] {
  const artist = input.artistsById[artistId];
  if (!artist) return [];

  return Object.values(input.eventsById)
    .filter((event) => {
      if (event.artistId !== artistId) return false;
      if (event.hidden || event.intent === 'passed') return false;
      return Boolean(input.venuesById[event.venueId]);
    })
    .map((event) => {
      const venue = input.venuesById[event.venueId];
      return {
        event,
        artist,
        venue,
        distanceKm: haversineDistanceKm(input.homeLocation, venue),
      };
    })
    .sort((a, b) => a.event.startsAt.localeCompare(b.event.startsAt));
}
