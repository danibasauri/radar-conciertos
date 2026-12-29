import {
  DEFAULT_REMOTE_FEED_URL,
} from '../adapters/remote/RemoteEventsRepository';
import {
  fetchWithTimeout,
  slugify,
} from '../adapters/shared/normalization';
import { DEFAULT_HOME_LOCATION } from '../state/appCatalogMerge';
import type {
  Event,
  EventLineupEntry,
  PastEventsArchivePayload,
  Venue,
} from '../types';

export function resolvePastArchiveUrl(feedUrl?: string): string {
  const base =
    feedUrl?.trim() ||
    process.env.EXPO_PUBLIC_EVENTS_FEED_URL?.trim() ||
    DEFAULT_REMOTE_FEED_URL;
  if (/\/events\.json(\?.*)?$/i.test(base)) {
    return base.replace(/\/events\.json(\?.*)?$/i, '/past-events.json');
  }
  const trimmed = base.replace(/\/+$/, '');
  return `${trimmed}/past-events.json`;
}

export function isValidPastArchivePayload(
  raw: unknown
): raw is PastEventsArchivePayload {
  if (!raw || typeof raw !== 'object') return false;
  const candidate = raw as Partial<PastEventsArchivePayload>;
  return (
    candidate.schemaVersion === 1 &&
    typeof candidate.updatedAt === 'string' &&
    Array.isArray(candidate.events)
  );
}

/**
 * Expands compact `public/past-events.json` records back into full `Event` and `Venue`
 * entities tagged as `source: 'past_archive'` so they integrate into Search, ArtistDetail,
 * and VenueDetail without inflating upcoming Radar indices.
 */
export function expandCompactPastEvents(payload: PastEventsArchivePayload): {
  events: Event[];
  venues: Venue[];
} {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();

  for (const item of payload.events) {
    if (!item?.id || !item.t || !item.s || !item.v) continue;

    if (!venuesById.has(item.v)) {
      venuesById.set(item.v, {
        id: item.v,
        name: item.vn || item.c || item.v,
        city: item.c || DEFAULT_HOME_LOCATION.city,
        country: item.co || 'España',
        lat: typeof item.lat === 'number' ? item.lat : DEFAULT_HOME_LOCATION.lat,
        lng: typeof item.lng === 'number' ? item.lng : DEFAULT_HOME_LOCATION.lng,
        followed: false,
      });
    }

    const lineupNames =
      Array.isArray(item.l) && item.l.length > 0 ? item.l : [item.t];
    const lineup: EventLineupEntry[] = lineupNames.map((name, idx) => ({
      artistId: `a-live-${slugify(name) || 'artist'}`,
      artistName: name,
      role: idx === 0 ? 'headliner' : 'artist',
    }));

    events.push({
      id: item.id,
      title: item.t,
      kind: item.k || 'concert',
      venueId: item.v,
      startsAt: item.s,
      ...(item.e ? { endsAt: item.e } : {}),
      lineup,
      source: 'past_archive',
      venueName: item.vn,
      municipality: item.c,
      venueLat: item.lat,
      venueLng: item.lng,
    });
  }

  return {
    events,
    venues: Array.from(venuesById.values()),
  };
}

let cachedPastArchive: {
  url: string;
  events: Event[];
  venues: Venue[];
} | null = null;
let inFlightPastArchive: Promise<{ events: Event[]; venues: Venue[] } | null> | null =
  null;

export function clearPastArchiveMemoryCache(): void {
  cachedPastArchive = null;
  inFlightPastArchive = null;
}

/**
 * Fetches `past-events.json` on demand (cached in memory after first load).
 */
export async function fetchRemotePastEventsArchive(options?: {
  feedUrl?: string;
  timeoutMs?: number;
}): Promise<{ events: Event[]; venues: Venue[] } | null> {
  const url = resolvePastArchiveUrl(options?.feedUrl);
  if (cachedPastArchive && cachedPastArchive.url === url) {
    return {
      events: cachedPastArchive.events,
      venues: cachedPastArchive.venues,
    };
  }
  if (inFlightPastArchive) {
    return inFlightPastArchive;
  }

  inFlightPastArchive = (async () => {
    try {
      const response = await fetchWithTimeout(url, {
        timeoutMs: options?.timeoutMs ?? 10_000,
        headers: { Accept: 'application/json' },
      });
      if (!response.ok) return null;
      const raw = (await response.json()) as unknown;
      if (!isValidPastArchivePayload(raw)) return null;
      const expanded = expandCompactPastEvents(raw);
      cachedPastArchive = { url, ...expanded };
      return expanded;
    } catch {
      return null;
    } finally {
      inFlightPastArchive = null;
    }
  })();

  return inFlightPastArchive;
}
