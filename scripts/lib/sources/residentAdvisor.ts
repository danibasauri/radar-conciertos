import type {
  EventsProvider,
  EventsProviderResult,
  EventsQuery,
} from '../../../src/adapters/contracts';
import {
  decodeHtmlEntities,
  extractArtistAndSupports,
  filterEventsByQuery,
  isUpcomingOrToday,
  normalizeText,
  slugify,
} from '../../../src/adapters/shared/normalization';
import type { Artist, Event, EventKind, EventLineupEntry, Venue } from '../../../src/types';
import { fetchWithRetry, runSequentially } from '../http';
import {
  localizeCityName,
  localizeCountryName,
  normalizeGenreTags,
  resolveEuropeanVenue,
  resolveMultiDayEndsAt,
} from './shared';

export const RA_GRAPHQL_ENDPOINT = 'https://ra.co/graphql';

// RA blocks obvious bot User-Agents on GraphQL; browser UA + Referer matches public web client.
const RA_REQUEST_HEADERS: Record<string, string> = {
  'Content-Type': 'application/json',
  Accept: 'application/json',
  Referer: 'https://ra.co/events',
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const RA_EVENT_LISTINGS_QUERY = `query GET_EVENT_LISTINGS($filters: FilterInputDtoInput, $pageSize: Int, $page: Int, $sort: SortInputDtoInput) {
  eventListings(filters: $filters, pageSize: $pageSize, page: $page, sort: $sort) {
    totalResults
    data {
      id
      listingDate
      event {
        id
        title
        date
        startTime
        endTime
        contentUrl
        images {
          id
          filename
          type
        }
        cost
        isTicketed
        attending
        pick {
          id
        }
        venue {
          id
          name
          address
          contentUrl
          area {
            id
            name
            country {
              name
              urlCode
            }
          }
        }
        artists {
          id
          name
        }
        genres {
          id
          name
        }
      }
    }
  }
}`;

export interface RawResidentAdvisorArtist {
  id?: string | number;
  name?: string;
}

export interface RawResidentAdvisorGenre {
  id?: string | number;
  name?: string;
}

export interface RawResidentAdvisorImage {
  id?: string | number;
  filename?: string;
  type?: string;
}

export interface RawResidentAdvisorVenue {
  id?: string | number;
  name?: string;
  address?: string;
  contentUrl?: string;
  area?: {
    id?: string | number;
    name?: string;
    country?: {
      name?: string;
      urlCode?: string;
    };
  };
}

export interface RawResidentAdvisorEvent {
  id?: string | number;
  title?: string;
  date?: string;
  startTime?: string;
  endTime?: string;
  contentUrl?: string;
  images?: RawResidentAdvisorImage[];
  cost?: string | null;
  isTicketed?: boolean;
  attending?: number;
  pick?: { id?: string | number } | null;
  venue?: RawResidentAdvisorVenue | null;
  artists?: RawResidentAdvisorArtist[];
  genres?: RawResidentAdvisorGenre[];
}

export interface RawResidentAdvisorListing {
  id?: string | number;
  listingDate?: string;
  event?: RawResidentAdvisorEvent | null;
}

export interface RawResidentAdvisorResponse {
  data?: {
    eventListings?: {
      totalResults?: number;
      data?: RawResidentAdvisorListing[];
    };
  };
  errors?: Array<{ message?: string }>;
}

export interface ResidentAdvisorAreaConfig {
  areaId: number;
  city: string;
  country: string;
  lat: number;
  lng: number;
  currency: '€' | '£';
  pageSize: number;
  maxEvents: number;
  requireNamedArtists: boolean;
  /**
   * When true, runs additional time-windowed `attending: DESCENDING` passes
   * (+21..+120 days and +121+ days) so big summer/autumn travel shows (e.g.
   * Bicep at Old Royal Naval College, Drumsheds, ADE, open-air festivals) are
   * never crowded out by imminent club nights.
   */
  fetchFutureAttending?: boolean;
  /** Optional city/address filter (used for multi-city RA regions like North UK / North Spain). */
  subcityMatcher?: (venue: RawResidentAdvisorVenue | null | undefined, title: string) => {
    keep: boolean;
    city?: string;
    lat?: number;
    lng?: number;
  };
}

export interface RaListingWindowQuery {
  label: string;
  filters: Record<string, unknown>;
  pageSize: number;
  sort: Record<string, unknown>;
}

const DESTINATION_COUNTRY_COORDS: Record<
  string,
  { defaultCity: string; lat: number; lng: number }
> = {
  HR: { defaultCity: 'Tisno', lat: 43.7972, lng: 15.6436 },
  PT: { defaultCity: 'Lisboa', lat: 38.7223, lng: -9.1393 },
  IT: { defaultCity: 'Milán', lat: 45.4642, lng: 9.19 },
  ES: { defaultCity: 'Ibiza', lat: 38.9067, lng: 1.4206 },
  BE: { defaultCity: 'Bruselas', lat: 50.8503, lng: 4.3517 },
  FR: { defaultCity: 'París', lat: 48.8566, lng: 2.3522 },
  DE: { defaultCity: 'Berlín', lat: 52.52, lng: 13.405 },
  NL: { defaultCity: 'Ámsterdam', lat: 52.3676, lng: 4.9041 },
  GB: { defaultCity: 'Londres', lat: 51.5074, lng: -0.1278 },
  MT: { defaultCity: 'Malta', lat: 35.8989, lng: 14.5146 },
  AL: { defaultCity: 'Dhërmi', lat: 40.1516, lng: 19.6395 },
  ME: { defaultCity: 'Budva', lat: 42.2911, lng: 18.8403 },
  GR: { defaultCity: 'Atenas', lat: 37.9838, lng: 23.7275 },
  CH: { defaultCity: 'Zúrich', lat: 47.3769, lng: 8.5417 },
  AT: { defaultCity: 'Viena', lat: 48.2082, lng: 16.3738 },
  IE: { defaultCity: 'Dublín', lat: 53.3498, lng: -6.2603 },
};

const DESTINATION_AREA_COORDS: Record<string, { city: string; lat: number; lng: number }> = {
  croatia: { city: 'Tisno', lat: 43.7972, lng: 15.6436 },
  tisno: { city: 'Tisno', lat: 43.7972, lng: 15.6436 },
  ibiza: { city: 'Ibiza', lat: 38.9067, lng: 1.4206 },
  bristol: { city: 'Bristol', lat: 51.4545, lng: -2.5879 },
  lisbon: { city: 'Lisboa', lat: 38.7223, lng: -9.1393 },
  porto: { city: 'Oporto', lat: 41.1579, lng: -8.6291 },
  brussels: { city: 'Bruselas', lat: 50.8503, lng: 4.3517 },
  antwerp: { city: 'Amberes', lat: 51.2194, lng: 4.4025 },
  rotterdam: { city: 'Róterdam', lat: 51.9244, lng: 4.4777 },
  utrecht: { city: 'Utrecht', lat: 52.0907, lng: 5.1214 },
  milan: { city: 'Milán', lat: 45.4642, lng: 9.19 },
  turin: { city: 'Turín', lat: 45.0703, lng: 7.6869 },
  rome: { city: 'Roma', lat: 41.9028, lng: 12.4964 },
};

function addDaysIsoStart(now: Date, days: number): string {
  const dt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  return `${dt.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

function addDaysIsoEnd(now: Date, days: number): string {
  const dt = new Date(now.getTime() + days * 24 * 60 * 60 * 1000);
  return `${dt.toISOString().slice(0, 10)}T23:59:59.999Z`;
}

/**
 * Builds the Resident Advisor GraphQL listing queries for an area:
 * - Always runs Pass 1 (`score: DESCENDING` from today) for imminent highlights.
 * - For major European hubs (`fetchFutureAttending: true`), adds two future
 *   `attending: DESCENDING` windows (+21..+120 days and +121+ days) so headline
 *   spring/summer/autumn travel shows surface reliably months in advance.
 */
export function buildRaAreaListingQueries(
  area: ResidentAdvisorAreaConfig,
  now: Date = new Date()
): RaListingWindowQuery[] {
  const todayIso = addDaysIsoStart(now, 0);
  const queries: RaListingWindowQuery[] = [
    {
      label: `${area.city} (score)`,
      filters: {
        areas: { eq: area.areaId },
        listingDate: { gte: todayIso },
      },
      pageSize: area.pageSize,
      sort: {
        score: { order: 'DESCENDING' },
      },
    },
  ];

  if (area.fetchFutureAttending) {
    queries.push(
      {
        label: `${area.city} (attending +21..+120d)`,
        filters: {
          areas: { eq: area.areaId },
          listingDate: {
            gte: addDaysIsoStart(now, 21),
            lte: addDaysIsoEnd(now, 120),
          },
        },
        pageSize: 80,
        sort: {
          attending: { priority: 1, order: 'DESCENDING' },
        },
      },
      {
        label: `${area.city} (attending +121d+)`,
        filters: {
          areas: { eq: area.areaId },
          listingDate: {
            gte: addDaysIsoStart(now, 121),
          },
        },
        pageSize: 80,
        sort: {
          attending: { priority: 1, order: 'DESCENDING' },
        },
      }
    );
  }

  return queries;
}

const UK_NORTH_SUBCITIES: Array<{
  pattern: RegExp;
  city: string;
  lat: number;
  lng: number;
}> = [
  { pattern: /\bmanchester\b|\bsalford\b/i, city: 'Mánchester', lat: 53.4808, lng: -2.2426 },
  { pattern: /\bleeds\b/i, city: 'Leeds', lat: 53.8008, lng: -1.5491 },
  { pattern: /\bliverpool\b/i, city: 'Liverpool', lat: 53.4084, lng: -2.9916 },
  { pattern: /\bsheffield\b/i, city: 'Sheffield', lat: 53.3811, lng: -1.4701 },
];

const EUSKADI_NAVARRA_SUBCITIES: Array<{
  pattern: RegExp;
  city: string;
  lat: number;
  lng: number;
}> = [
  { pattern: /\bbilbao\b|\bbilbo\b|\bbarakaldo\b|\bgetxo\b|\bbolueta\b/i, city: 'Bilbao', lat: 43.263, lng: -2.935 },
  { pattern: /\bdonostia\b|\bsan\s+sebasti[aá]n\b|\bdabadaba\b|\begia\b|\bgipuzkoa\b/i, city: 'Donostia', lat: 43.3183, lng: -1.9812 },
  { pattern: /\bvitoria\b|\bgasteiz\b|\bjimmy\s+jazz\b|\baraba\b/i, city: 'Vitoria-Gasteiz', lat: 42.8467, lng: -2.6716 },
  { pattern: /\bpamplona\b|\biru[nñ]a\b|\bzentral\b|\bnavarra\b|\bvillava\b/i, city: 'Pamplona', lat: 42.8125, lng: -1.6458 },
  { pattern: /\bbiarritz\b|\bbayonne\b|\bbayona\b/i, city: 'Biarritz', lat: 43.4832, lng: -1.5586 },
];

export const DEFAULT_RA_AREAS: ResidentAdvisorAreaConfig[] = [
  {
    areaId: 13,
    city: 'Londres',
    country: 'Reino Unido',
    lat: 51.5074,
    lng: -0.1278,
    currency: '£',
    pageSize: 70,
    maxEvents: 140,
    requireNamedArtists: true,
    fetchFutureAttending: true,
  },
  {
    areaId: 34,
    city: 'Berlín',
    country: 'Alemania',
    lat: 52.52,
    lng: 13.405,
    currency: '€',
    pageSize: 70,
    maxEvents: 120,
    requireNamedArtists: true,
    fetchFutureAttending: true,
  },
  {
    areaId: 29,
    city: 'Ámsterdam',
    country: 'Países Bajos',
    lat: 52.3676,
    lng: 4.9041,
    currency: '€',
    pageSize: 60,
    maxEvents: 110,
    requireNamedArtists: true,
    fetchFutureAttending: true,
  },
  {
    areaId: 20,
    city: 'Barcelona',
    country: 'España',
    lat: 41.3874,
    lng: 2.1686,
    currency: '€',
    pageSize: 60,
    maxEvents: 100,
    requireNamedArtists: true,
    fetchFutureAttending: true,
  },
  {
    areaId: 41,
    city: 'Madrid',
    country: 'España',
    lat: 40.4168,
    lng: -3.7038,
    currency: '€',
    pageSize: 60,
    maxEvents: 100,
    requireNamedArtists: true,
    fetchFutureAttending: true,
  },
  {
    areaId: 44,
    city: 'París',
    country: 'Francia',
    lat: 48.8566,
    lng: 2.3522,
    currency: '€',
    pageSize: 60,
    maxEvents: 100,
    requireNamedArtists: true,
    fetchFutureAttending: true,
  },
  {
    areaId: 16,
    city: 'Mánchester',
    country: 'Reino Unido',
    lat: 53.4808,
    lng: -2.2426,
    currency: '£',
    pageSize: 60,
    maxEvents: 80,
    requireNamedArtists: true,
    fetchFutureAttending: true,
    subcityMatcher: (venue, title) => {
      const haystack = `${venue?.name ?? ''} ${venue?.address ?? ''} ${title}`;
      for (const candidate of UK_NORTH_SUBCITIES) {
        if (candidate.pattern.test(haystack)) {
          return {
            keep: true,
            city: candidate.city,
            lat: candidate.lat,
            lng: candidate.lng,
          };
        }
      }
      // Keep Manchester-centric fallback only if no conflicting UK city is detected
      return { keep: false };
    },
  },
  {
    areaId: 612,
    city: 'Bilbao',
    country: 'España',
    lat: 43.263,
    lng: -2.935,
    currency: '€',
    pageSize: 50,
    maxEvents: 60,
    requireNamedArtists: false,
  },
  {
    areaId: 170,
    city: 'Donostia',
    country: 'España',
    lat: 43.3183,
    lng: -1.9812,
    currency: '€',
    pageSize: 60,
    maxEvents: 60,
    requireNamedArtists: false,
    subcityMatcher: (venue, title) => {
      const haystack = `${venue?.name ?? ''} ${venue?.address ?? ''} ${title}`;
      for (const candidate of EUSKADI_NAVARRA_SUBCITIES) {
        if (candidate.pattern.test(haystack)) {
          return {
            keep: true,
            city: candidate.city,
            lat: candidate.lat,
            lng: candidate.lng,
          };
        }
      }
      return { keep: false };
    },
  },
];

export interface ResidentAdvisorProviderOptions {
  areas?: ResidentAdvisorAreaConfig[];
  timeoutMs?: number;
  delayBetweenAreasMs?: number;
  endpoint?: string;
}

function cleanRaArtistName(rawName: string): string {
  return decodeHtmlEntities(rawName)
    .replace(/\s*\(\d+\)\s*$/, '')
    .replace(/\s*\((?:UK|US|DE|NL|ES|FR|IT|BE|SE|NO|DK|PL|AU|CA|JP|BR|AR|CH|AT|IE|PT|Live|DJ\s*Set)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function formatRaPrice(
  rawCost: string | null | undefined,
  currency: '€' | '£'
): { priceLabel?: string; soldOut?: boolean } {
  if (!rawCost) return {};
  const cleaned = decodeHtmlEntities(rawCost).replace(/\s+/g, ' ').trim();
  if (!cleaned) return {};

  const soldOut = /\bsold\s*out\b|\bagotad[oa]s?\b/i.test(cleaned);
  if (/^(?:free|gratis|0(?:[.,]00?)?)$/i.test(cleaned)) {
    return { priceLabel: 'Gratis', soldOut: soldOut || undefined };
  }
  if (/^\d+(?:[.,]\d+)?(?:\s*[-–/]\s*\d+(?:[.,]\d+)?)?$/.test(cleaned)) {
    return {
      priceLabel: `${cleaned} ${currency}`,
      soldOut: soldOut || undefined,
    };
  }
  return {
    priceLabel: cleaned.length > 42 ? `${cleaned.slice(0, 39).trim()}...` : cleaned,
    soldOut: soldOut || undefined,
  };
}

function normalizeRaIsoDateTime(rawDate?: string | null, fallbackDate?: string | null): string | null {
  const source = (rawDate || fallbackDate || '').trim();
  if (!source) return null;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(source)) {
    // Strip millisecond zeros and append Z if timezone offset is absent
    const withoutMs = source.replace(/\.\d+$/, '');
    return /[zZ]|[+-]\d{2}:\d{2}$/.test(withoutMs) ? withoutMs : `${withoutMs}Z`;
  }
  const dateMatch = source.match(/^(\d{4}-\d{2}-\d{2})/);
  if (dateMatch) {
    return `${dateMatch[1]}T22:00:00Z`;
  }
  return null;
}

function inferRaEventKind(params: {
  title: string;
  endsAt?: string;
  tags: string[];
  lineupCount: number;
}): EventKind {
  const normTitle = normalizeText(params.title);
  const isSingleArtistFestivalSlot =
    !params.endsAt &&
    params.lineupCount <= 1 &&
    /^[^:]{2,55}\b(?:festival|fest)(?:\s+20\d{2})?:\s*\S/.test(normTitle);

  const hasExplicitFestivalTitle =
    !isSingleArtistFestivalSlot &&
    /\b(?:festival|fest|dekmantel|primavera|sonar|mutek|junction 2|field day|wide awake|dantz festival)\b/.test(
      normTitle
    );

  // Only classify as festival if it's an explicit festival or a multi-day event with >= 3 acts.
  // Single-act "Open Air" nights or 2-day 1-2 artist club bookings stay 'club' or 'concert'.
  if (hasExplicitFestivalTitle || (params.endsAt && params.lineupCount >= 3)) {
    return 'festival';
  }
  const tagSet = new Set(params.tags);
  if (
    (tagSet.has('rock') ||
      tagSet.has('indie-rock') ||
      tagSet.has('post-punk') ||
      tagSet.has('jazz') ||
      tagSet.has('folk')) &&
    !tagSet.has('techno') &&
    !tagSet.has('house') &&
    !tagSet.has('club')
  ) {
    return 'concert';
  }
  return 'club';
}

/**
 * Pure mapper from raw Resident Advisor GraphQL `eventListings.data` rows to
 * normalized `Events`, `Venues`, and `Artists`.
 * Collapses multi-day RA listing rows that share the same `event.id` into a single event.
 */
export function mapResidentAdvisorListings(
  rows: RawResidentAdvisorListing[],
  area: ResidentAdvisorAreaConfig,
  now: Date = new Date()
): EventsProviderResult {
  // Collapse multi-day rows by event.id
  const grouped = new Map<
    string,
    { event: RawResidentAdvisorEvent; listingDates: Set<string> }
  >();

  for (const row of rows) {
    const rawEvent = row?.event;
    if (!rawEvent || rawEvent.id == null) continue;
    const id = String(rawEvent.id).trim();
    if (!id) continue;

    const listingDateKey = (row.listingDate ?? rawEvent.date ?? '').slice(0, 10);
    const existing = grouped.get(id);
    if (!existing) {
      grouped.set(id, {
        event: rawEvent,
        listingDates: new Set(listingDateKey ? [listingDateKey] : []),
      });
    } else if (listingDateKey) {
      existing.listingDates.add(listingDateKey);
    }
  }

  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();

  for (const [raEventId, entry] of grouped) {
    if (events.length >= area.maxEvents) break;

    const rawEvent = entry.event;
    const title = decodeHtmlEntities((rawEvent.title ?? '').replace(/\s+/g, ' ').trim());
    if (!title) continue;

    // Optional regional subcity filter (North UK -> Manchester/Leeds/Liverpool; North Spain -> Euskadi/Navarra)
    let resolvedCity = area.city;
    let resolvedLat = area.lat;
    let resolvedLng = area.lng;
    if (area.subcityMatcher) {
      const match = area.subcityMatcher(rawEvent.venue, title);
      if (!match.keep) continue;
      if (match.city) resolvedCity = match.city;
      if (typeof match.lat === 'number') resolvedLat = match.lat;
      if (typeof match.lng === 'number') resolvedLng = match.lng;
    }

    const rawArtists = Array.isArray(rawEvent.artists) ? rawEvent.artists : [];
    const cleanedArtists: string[] = [];
    const seenArtistKeys = new Set<string>();
    for (const artist of rawArtists) {
      const cleaned = cleanRaArtistName(artist?.name ?? '');
      const key = normalizeText(cleaned);
      if (!cleaned || !key || seenArtistKeys.has(key)) continue;
      seenArtistKeys.add(key);
      cleanedArtists.push(cleaned);
    }

    if (area.requireNamedArtists && cleanedArtists.length === 0) {
      continue;
    }

    const sortedDates = Array.from(entry.listingDates).sort();
    const startsAt = normalizeRaIsoDateTime(
      rawEvent.startTime,
      sortedDates[0] ?? rawEvent.date
    );
    if (!startsAt) continue;

    const candidateEndIso =
      normalizeRaIsoDateTime(rawEvent.endTime) ??
      (sortedDates.length > 1
        ? `${sortedDates[sortedDates.length - 1]}T23:59:00Z`
        : undefined);
    const endsAt = resolveMultiDayEndsAt(startsAt, candidateEndIso, {
      forceMultiDay: sortedDates.length > 1,
      maxSpanDays: 10,
    });

    if (!isUpcomingOrToday(endsAt ?? startsAt, now)) {
      continue;
    }

    const rawVenueName = decodeHtmlEntities(
      (rawEvent.venue?.name ?? '').replace(/\s+/g, ' ').trim()
    );

    const country = localizeCountryName(
      rawEvent.venue?.area?.country?.urlCode,
      rawEvent.venue?.area?.country?.name ?? area.country
    );

    // Guard against cross-country promoted destination festivals (e.g. Croatia's Dimensions
    // listed inside London's RA feed) getting stamped with London city/coordinates.
    const isCrossCountryPromoted =
      !area.subcityMatcher &&
      Boolean(rawEvent.venue?.area?.country?.urlCode) &&
      normalizeText(country) !== normalizeText(area.country);
    if (isCrossCountryPromoted) {
      const venueAreaNorm = normalizeText(rawEvent.venue?.area?.name ?? '');
      const venueNameNorm = normalizeText(rawVenueName);
      const areaHit =
        DESTINATION_AREA_COORDS[venueAreaNorm] ??
        (venueNameNorm.includes('tisno') ? DESTINATION_AREA_COORDS.tisno : undefined);
      const code = (rawEvent.venue?.area?.country?.urlCode ?? '').trim().toUpperCase();
      const countryHit = DESTINATION_COUNTRY_COORDS[code];
      if (areaHit) {
        resolvedCity = areaHit.city;
        resolvedLat = areaHit.lat;
        resolvedLng = areaHit.lng;
      } else if (countryHit) {
        resolvedCity = localizeCityName(rawEvent.venue?.area?.name) || countryHit.defaultCity;
        resolvedLat = countryHit.lat;
        resolvedLng = countryHit.lng;
      } else {
        // Unknown non-European or unmapped destination promoted in this hub -> skip
        continue;
      }
    }

    const venueDisplayName =
      !rawVenueName || /^tba$/i.test(rawVenueName)
        ? `${resolvedCity} (TBA)`
        : rawVenueName;

    const city =
      localizeCityName(resolvedCity) ||
      localizeCityName(rawEvent.venue?.area?.name) ||
      area.city;

    const venueSourceUrl = rawEvent.venue?.contentUrl
      ? `https://ra.co${rawEvent.venue.contentUrl}`
      : undefined;

    const venue = resolveEuropeanVenue({
      sourcePrefix: 'ra',
      sourceVenueId: rawEvent.venue?.id,
      rawName: venueDisplayName,
      city,
      country,
      lat: resolvedLat,
      lng: resolvedLng,
      sourceUrl: venueSourceUrl,
    });
    venuesById.set(venue.id, venue);

    const rawGenres = (rawEvent.genres ?? []).map((g) => g?.name);
    const explicitGenreTags = normalizeGenreTags(rawGenres, {
      addElectronicIfClub: true,
      maxTags: 6,
    });
    const inferredTags =
      explicitGenreTags.length > 0
        ? explicitGenreTags
        : ['electronic', 'club'];

    const lineupNames =
      cleanedArtists.length > 0
        ? cleanedArtists
        : extractArtistAndSupports(title, {
            venueName: venue.name,
            municipality: venue.city,
          })
            .lineup.map((entry) => entry.artistName ?? '')
            .filter(Boolean);
    const resolvedNames = lineupNames.length > 0 ? lineupNames : [title];
    const kind = inferRaEventKind({
      title,
      endsAt,
      tags: inferredTags,
      lineupCount: resolvedNames.length,
    });
    // Avoid polluting individual artists with generic fallback ['electronic', 'club']
    // or giant multi-artist bill genres so downstream iTunes/Deezer/Gemini enrichment runs.
    const artistSeedTags =
      explicitGenreTags.length > 0 && resolvedNames.length <= 3
        ? explicitGenreTags.slice(0, 4)
        : [];
    const lineup: EventLineupEntry[] = resolvedNames.map((name, idx) => {
      const artistId = `a-live-${slugify(name) || 'artist'}`;
      if (!artistsById.has(artistId)) {
        artistsById.set(artistId, {
          id: artistId,
          name,
          status: 'neutral',
          source: 'manual',
          tags: [...artistSeedTags],
        });
      }
      return {
        artistId,
        artistName: name,
        role: idx === 0 ? 'headliner' : 'artist',
      };
    });

    const contentUrl = rawEvent.contentUrl?.trim();
    const url = contentUrl
      ? contentUrl.startsWith('http')
        ? contentUrl
        : `https://ra.co${contentUrl}`
      : `https://ra.co/events/${raEventId}`;

    const imageUrl = (rawEvent.images ?? [])
      .map((img) => img?.filename?.trim())
      .find((u): u is string => Boolean(u && /^https?:\/\/\S+$/i.test(u)));

    const effectiveCurrency: '€' | '£' =
      isCrossCountryPromoted &&
      (rawEvent.venue?.area?.country?.urlCode ?? '').toUpperCase() !== 'UK'
        ? '€'
        : area.currency;
    const { priceLabel, soldOut } = formatRaPrice(rawEvent.cost, effectiveCurrency);

    events.push({
      id: `ra-${raEventId}`,
      title,
      kind,
      venueId: venue.id,
      startsAt,
      endsAt,
      lineup,
      url,
      source: 'resident_advisor',
      priceLabel,
      soldOut,
      imageUrl,
      inferredTags,
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: Array.from(venuesById.values()),
    artists: Array.from(artistsById.values()),
  };
}

/**
 * Server-side Resident Advisor public GraphQL provider (no API key required).
 * Queries configured European & Euskadi areas sequentially with polite delays.
 */
export class ResidentAdvisorEventsProvider implements EventsProvider {
  readonly sourceId = 'resident_advisor' as const;
  private readonly areas: ResidentAdvisorAreaConfig[];
  private readonly timeoutMs: number;
  private readonly delayBetweenAreasMs: number;
  private readonly endpoint: string;

  constructor(options?: ResidentAdvisorProviderOptions) {
    this.areas = options?.areas ?? DEFAULT_RA_AREAS;
    this.timeoutMs = options?.timeoutMs ?? 10_000;
    this.delayBetweenAreasMs = options?.delayBetweenAreasMs ?? 350;
    this.endpoint = options?.endpoint ?? RA_GRAPHQL_ENDPOINT;
  }

  private async fetchListingWindow(
    windowQuery: RaListingWindowQuery
  ): Promise<RawResidentAdvisorListing[]> {
    const body = JSON.stringify({
      operationName: 'GET_EVENT_LISTINGS',
      variables: {
        filters: windowQuery.filters,
        pageSize: windowQuery.pageSize,
        page: 1,
        sort: windowQuery.sort,
      },
      query: RA_EVENT_LISTINGS_QUERY,
    });

    const response = await fetchWithRetry(this.endpoint, {
      method: 'POST',
      headers: RA_REQUEST_HEADERS,
      body,
      timeoutMs: this.timeoutMs,
      maxRetries: 2,
      baseBackoffMs: 700,
    });

    if (!response.ok) {
      throw new Error(`RA GraphQL HTTP ${response.status} (${windowQuery.label})`);
    }

    const payload = (await response.json()) as RawResidentAdvisorResponse;
    if (payload.errors && payload.errors.length > 0 && !payload.data?.eventListings) {
      throw new Error(
        `RA GraphQL error (${windowQuery.label}): ${payload.errors[0].message ?? 'unknown'}`
      );
    }

    return payload.data?.eventListings?.data ?? [];
  }

  private async fetchAreaListings(
    area: ResidentAdvisorAreaConfig,
    now: Date
  ): Promise<RawResidentAdvisorListing[]> {
    const windows = buildRaAreaListingQueries(area, now);
    const rowsByWindow: RawResidentAdvisorListing[][] = [];
    let succeededWindows = 0;
    let firstWindowError: unknown = null;

    await runSequentially(windows, this.delayBetweenAreasMs, async (win) => {
      try {
        const rows = await this.fetchListingWindow(win);
        succeededWindows += 1;
        rowsByWindow.push(rows);
      } catch (err) {
        if (!firstWindowError) firstWindowError = err;
      }
    });

    if (succeededWindows === 0) {
      throw firstWindowError instanceof Error
        ? firstWindowError
        : new Error(`RA GraphQL failed for area ${area.areaId}`);
    }

    // Round-robin interleave returned time windows so near-term passes never
    // starve the +121d+ horizon before `area.maxEvents` is reached.
    const combined: RawResidentAdvisorListing[] = [];
    const maxLen = rowsByWindow.reduce((acc, list) => Math.max(acc, list.length), 0);
    for (let i = 0; i < maxLen; i += 1) {
      for (const list of rowsByWindow) {
        if (i < list.length) {
          combined.push(list[i]);
        }
      }
    }

    return combined;
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    const now = new Date();
    const allEvents: Event[] = [];
    const venuesById = new Map<string, Venue>();
    const artistsById = new Map<string, Artist>();
    const seenEventIds = new Set<string>();

    let succeededAreas = 0;
    let firstError: unknown = null;

    await runSequentially(
      this.areas,
      this.delayBetweenAreasMs,
      async (area) => {
        try {
          const rows = await this.fetchAreaListings(area, now);
          succeededAreas += 1;
          const mapped = mapResidentAdvisorListings(rows, area, now);
          for (const venue of mapped.venues) {
            if (!venuesById.has(venue.id)) venuesById.set(venue.id, venue);
          }
          for (const artist of mapped.artists ?? []) {
            if (!artistsById.has(artist.id)) artistsById.set(artist.id, artist);
          }
          for (const event of mapped.events) {
            if (seenEventIds.has(event.id)) continue;
            seenEventIds.add(event.id);
            allEvents.push(event);
          }
        } catch (err) {
          if (!firstError) firstError = err;
        }
      }
    );

    if (succeededAreas === 0) {
      throw firstError instanceof Error
        ? firstError
        : new Error('Resident Advisor GraphQL failed for all areas');
    }

    const filteredEvents = filterEventsByQuery(allEvents, venuesById, query);
    return {
      events: filteredEvents,
      venues: Array.from(venuesById.values()),
      artists: Array.from(artistsById.values()),
    };
  }
}
