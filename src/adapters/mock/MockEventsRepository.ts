import { MOCK_EVENTS } from '../../data/mockEvents';
import { MOCK_FESTIVALS } from '../../data/mockFestivals';
import { MOCK_VENUES } from '../../data/mockVenues';
import { haversineDistanceKm } from '../../scoring';
import type { Event, Festival, Venue } from '../../types';
import type { EventsQuery, EventsRepository } from '../contracts';

/**
 * In-memory mock implementation of EventsRepository.
 * Returns fresh shallow copies so UI/state never mutates seed constants.
 */
export class MockEventsRepository implements EventsRepository {
  readonly sourceId = 'mock-events-v1';

  async getEvents(query?: EventsQuery): Promise<Event[]> {
    let events = MOCK_EVENTS.map((event) => ({ ...event }));

    if (!query) {
      return events;
    }

    const venuesById = new Map(MOCK_VENUES.map((v) => [v.id, v]));

    if (query.artistIds && query.artistIds.length > 0) {
      const allowed = new Set(query.artistIds);
      events = events.filter((e) => allowed.has(e.artistId));
    }

    if (query.venueIds && query.venueIds.length > 0) {
      const allowed = new Set(query.venueIds);
      events = events.filter((e) => allowed.has(e.venueId));
    }

    if (query.sources && query.sources.length > 0) {
      const allowed = new Set(query.sources);
      events = events.filter((e) => allowed.has(e.source));
    }

    if (query.city) {
      const targetCity = query.city.trim().toLowerCase();
      events = events.filter((e) => {
        const venue = venuesById.get(e.venueId);
        return venue?.city.toLowerCase() === targetCity;
      });
    }

    if (
      typeof query.lat === 'number' &&
      typeof query.lng === 'number' &&
      typeof query.radiusKm === 'number'
    ) {
      const origin = { lat: query.lat, lng: query.lng };
      const radiusKm = query.radiusKm;
      events = events.filter((e) => {
        const venue = venuesById.get(e.venueId);
        if (!venue) return false;
        return haversineDistanceKm(origin, venue) <= radiusKm;
      });
    }

    if (query.fromDate) {
      const fromDate = query.fromDate;
      events = events.filter((e) => e.startsAt >= fromDate);
    }

    if (query.toDate) {
      const toDate = query.toDate;
      events = events.filter((e) => e.startsAt <= toDate);
    }

    return events;
  }

  async getVenues(): Promise<Venue[]> {
    return MOCK_VENUES.map((venue) => ({ ...venue }));
  }

  async getFestivals(): Promise<Festival[]> {
    return MOCK_FESTIVALS.map((festival) => ({
      ...festival,
      lineupArtistIds: [...festival.lineupArtistIds],
    }));
  }
}
