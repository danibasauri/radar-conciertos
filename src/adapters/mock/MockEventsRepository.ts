import { buildMockEventsFeedPayload } from '../../data/mockEvents';
import { haversineDistanceKm } from '../../scoring';
import type { Event, EventsFeedPayload, Venue } from '../../types';
import type { EventsQuery, EventsRepository } from '../contracts';
import { filterEventsByQuery } from '../shared/normalization';

/**
 * In-memory mock implementation of EventsRepository matching the exact
 * `EventsFeedPayload` contract of the future daily `events.json` pipeline.
 */
export class MockEventsRepository implements EventsRepository {
  readonly sourceId = 'mock-events-v2';

  async getFeed(query?: EventsQuery): Promise<EventsFeedPayload> {
    const payload = buildMockEventsFeedPayload();
    if (!query) {
      return payload;
    }

    const venuesById = new Map(payload.venues.map((v) => [v.id, v]));
    let events = filterEventsByQuery(payload.events, venuesById, query);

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

    return {
      ...payload,
      events,
    };
  }

  async getEvents(query?: EventsQuery): Promise<Event[]> {
    const feed = await this.getFeed(query);
    return feed.events;
  }

  async getVenues(): Promise<Venue[]> {
    const feed = await this.getFeed();
    return feed.venues;
  }
}
