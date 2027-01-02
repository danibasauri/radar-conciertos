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
import { fetchWithRetry, RADAR_BOT_USER_AGENT, runSequentially } from '../http';
import {
  localizeCityName,
  localizeCountryName,
  normalizeGenreTags,
  resolveEuropeanVenue,
  resolveMultiDayEndsAt,
} from './shared';

export const SKIDDLE_SEARCH_ENDPOINT =
  'https://www.skiddle.com/api/v1/events/search/';

export interface RawSkiddleArtist {
  artistid?: string | number;
  name?: string;
  image?: string | null;
  spotifyartisturl?: string | null;
}

export interface RawSkiddleGenre {
  genreid?: string | number;
  name?: string;
}

export interface RawSkiddleVenue {
  id?: string | number;
  name?: string;
  address?: string;
  town?: string;
  postcode_lookup?: string;
  region?: string;
  country?: string;
  latitude?: number | string;
  longitude?: number | string;
  type?: string;
}

export interface RawSkiddleEvent {
  id?: string | number;
  EventCode?: string;
  eventname?: string;
  cancelled?: string | number | boolean;
  venue?: RawSkiddleVenue | null;
  imageurl?: string;
  largeimageurl?: string;
  xlargeimageurl?: string;
  link?: string;
  date?: string;
  startdate?: string;
  enddate?: string;
  description?: string;
  openingtimes?: {
    doorsopen?: string;
    doorsclose?: string;
  };
  tickets?: boolean;
  ticketpricing?: {
    minPrice?: number | string;
    maxPrice?: number | string;
  } | null;
  entryprice?: string;
  currency?: string;
  artists?: RawSkiddleArtist[];
  genres?: RawSkiddleGenre[];
}

export interface RawSkiddleResponse {
  error?: number;
  errormessage?: string;
  totalcount?: string | number;
  pagecount?: number;
  results?: RawSkiddleEvent[];
}

export interface SkiddleSearchSlice {
  label: string;
  eventcode: 'LIVE' | 'CLUB' | 'FEST';
  latitude?: number;
  longitude?: number;
  radius?: number;
  country?: string;
  limit: number;
  order: 'trending' | 'date';
  /** When true, drops generic 0-artist club nights to keep European feed high-signal. */
  requireArtistsOrFestival?: boolean;
}

/**
 * Targeted, filtered Skiddle slices following the Skiddle Guidelines for API Clients:
 * - Strictly sequential (never parallel), short timeout (~5s), polite inter-request pause.
 * - Uses API-side filters (eventcode, coordinates/country, minDate, limit, order).
 */
export const DEFAULT_SKIDDLE_SLICES: SkiddleSearchSlice[] = [
  {
    label: 'London LIVE',
    eventcode: 'LIVE',
    latitude: 51.5074,
    longitude: -0.1278,
    radius: 15,
    limit: 40,
    order: 'trending',
    requireArtistsOrFestival: false,
  },
  {
    label: 'London CLUB',
    eventcode: 'CLUB',
    latitude: 51.5074,
    longitude: -0.1278,
    radius: 15,
    limit: 30,
    order: 'trending',
    requireArtistsOrFestival: true,
  },
  {
    label: 'Manchester LIVE',
    eventcode: 'LIVE',
    latitude: 53.4808,
    longitude: -2.2426,
    radius: 15,
    limit: 35,
    order: 'trending',
    requireArtistsOrFestival: false,
  },
  {
    label: 'Manchester CLUB',
    eventcode: 'CLUB',
    latitude: 53.4808,
    longitude: -2.2426,
    radius: 15,
    limit: 30,
    order: 'trending',
    requireArtistsOrFestival: true,
  },
  {
    label: 'UK FEST',
    eventcode: 'FEST',
    country: 'GB',
    limit: 40,
    order: 'trending',
    requireArtistsOrFestival: false,
  },
  {
    label: 'Spain FEST',
    eventcode: 'FEST',
    country: 'ES',
    limit: 30,
    order: 'date',
    requireArtistsOrFestival: false,
  },
  {
    label: 'Netherlands FEST',
    eventcode: 'FEST',
    country: 'NL',
    limit: 20,
    order: 'date',
    requireArtistsOrFestival: false,
  },
  {
    label: 'Germany FEST',
    eventcode: 'FEST',
    country: 'DE',
    limit: 20,
    order: 'date',
    requireArtistsOrFestival: false,
  },
];

export interface SkiddleEventsProviderOptions {
  apiKey?: string;
  slices?: SkiddleSearchSlice[];
  /** Per-request timeout in ms (Skiddle guidelines recommend ~5s). */
  timeoutMs?: number;
  /** Polite pause between sequential API requests in ms (default 650ms). */
  delayBetweenRequestsMs?: number;
  /** Max retries on 429/5xx/timeout (default 2). */
  maxRetries?: number;
  userAgent?: string;
}

function parseNumber(value?: number | string | null): number | undefined {
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined;
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function isCancelledSkiddleEvent(item: RawSkiddleEvent): boolean {
  return (
    item.cancelled === true ||
    item.cancelled === 1 ||
    String(item.cancelled ?? '').trim() === '1'
  );
}

function extractSpotifyArtistId(rawUrl?: string | null): string | undefined {
  if (!rawUrl) return undefined;
  const match = rawUrl.match(/spotify:artist:([A-Za-z0-9]+)/i);
  if (match) return match[1];
  const webMatch = rawUrl.match(/open\.spotify\.com\/artist\/([A-Za-z0-9]+)/i);
  return webMatch ? webMatch[1] : undefined;
}

function currencySymbol(currency?: string | null): string {
  const code = (currency ?? '').trim().toUpperCase();
  if (code === 'EUR') return '€';
  if (code === 'USD') return '$';
  return '£';
}

function formatPriceNumber(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(2).replace(/\.00$/, '');
}

function extractSkiddlePricing(item: RawSkiddleEvent): {
  priceLabel?: string;
  soldOut?: boolean;
} {
  const symbol = currencySymbol(item.currency);
  const rawEntry = decodeHtmlEntities((item.entryprice ?? '').trim());
  const textSignals = `${item.eventname ?? ''} ${rawEntry}`;
  const soldOut = /\bsold\s*out\b/i.test(textSignals);

  const minPrice = parseNumber(item.ticketpricing?.minPrice);
  const maxPrice = parseNumber(item.ticketpricing?.maxPrice);

  if (minPrice !== undefined && minPrice > 0) {
    if (maxPrice !== undefined && maxPrice > minPrice) {
      return {
        priceLabel: `${formatPriceNumber(minPrice)}-${formatPriceNumber(maxPrice)} ${symbol}`,
        soldOut: soldOut || undefined,
      };
    }
    return {
      priceLabel: `${formatPriceNumber(minPrice)} ${symbol}`,
      soldOut: soldOut || undefined,
    };
  }

  if (rawEntry && rawEntry !== '0' && rawEntry !== '0.00') {
    if (/^(?:free|free\s+entry|gratis)$/i.test(rawEntry)) {
      return { priceLabel: 'Gratis', soldOut: soldOut || undefined };
    }
    return {
      priceLabel: rawEntry.length > 40 ? `${rawEntry.slice(0, 37).trim()}...` : rawEntry,
      soldOut: soldOut || undefined,
    };
  }

  return { soldOut: soldOut || undefined };
}

function mapSkiddleEventKind(params: {
  eventCode?: string;
  endsAt?: string;
  title?: string;
  lineupCount?: number;
  tags?: string[];
}): EventKind {
  const code = (params.eventCode ?? '').trim().toUpperCase();
  const normTitle = normalizeText(params.title ?? '');
  const lineupCount = params.lineupCount ?? 0;
  const hasExplicitFestivalTitle =
    /\b(?:festival|fest|weekender|bbk live|primavera|dekmantel|sonar|kalorama)\b/.test(
      normTitle
    );

  if (
    (code === 'FEST' || Boolean(params.endsAt)) &&
    (lineupCount >= 3 || hasExplicitFestivalTitle)
  ) {
    return 'festival';
  }
  if (code === 'CLUB') return 'club';
  const tagSet = new Set((params.tags ?? []).map(normalizeText));
  if (tagSet.has('club') || tagSet.has('rave')) return 'club';
  return 'concert';
}

function sanitizeSkiddleUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  return /^https?:\/\/\S+$/i.test(trimmed) ? trimmed : undefined;
}

function cleanSkiddleArtistName(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\s*\((?:UK|US|DE|NL|ES|FR|Live|DJ\s*Set)\)\s*$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Pure mapper from raw Skiddle Events API v1 items to normalized Events, Venues, and Artists.
 * Designed for 100% offline unit testing against local JSON fixtures (`scripts/fixtures/skiddle-sample.json`).
 */
export function mapSkiddleEvents(
  rawResults: RawSkiddleEvent[],
  now: Date = new Date(),
  options?: { requireArtistsOrFestival?: boolean }
): EventsProviderResult {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const seenIds = new Set<string>();

  for (const item of rawResults) {
    if (!item || item.id == null || isCancelledSkiddleEvent(item)) continue;

    const skiddleId = String(item.id).trim();
    const eventId = `sk-${skiddleId}`;
    if (!skiddleId || seenIds.has(eventId)) continue;

    const title = decodeHtmlEntities((item.eventname ?? '').replace(/\s+/g, ' ').trim());
    if (!title) continue;

    // Must preserve Skiddle `link` per Skiddle API guidelines
    const url = sanitizeSkiddleUrl(item.link);
    if (!url) continue;

    const startsAt =
      item.startdate && /^\d{4}-\d{2}-\d{2}T/.test(item.startdate)
        ? item.startdate
        : item.date && /^\d{4}-\d{2}-\d{2}$/.test(item.date)
        ? `${item.date}T${item.openingtimes?.doorsopen || '20:00'}:00+00:00`
        : null;
    if (!startsAt) continue;

    const endsAt = resolveMultiDayEndsAt(startsAt, item.enddate, {
      maxSpanDays: 14,
    });
    if (!isUpcomingOrToday(endsAt ?? startsAt, now)) continue;

    const lat = parseNumber(item.venue?.latitude);
    const lng = parseNumber(item.venue?.longitude);
    if (
      lat === undefined ||
      lng === undefined ||
      (Math.abs(lat) < 0.01 && Math.abs(lng) < 0.01)
    ) {
      continue;
    }

    const rawCity =
      decodeHtmlEntities(
        (item.venue?.town || item.venue?.region || item.venue?.postcode_lookup || '').trim()
      ) || 'Londres';
    const city = localizeCityName(rawCity);
    const country = localizeCountryName(item.venue?.country);
    const rawVenueName =
      decodeHtmlEntities((item.venue?.name ?? '').replace(/\s+/g, ' ').trim()) || city;

    const venue = resolveEuropeanVenue({
      sourcePrefix: 'skiddle',
      sourceVenueId: item.venue?.id,
      rawName: rawVenueName,
      city,
      country,
      lat,
      lng,
    });
    venuesById.set(venue.id, venue);

    const rawCode = (item.EventCode ?? '').trim().toUpperCase();
    const isSkiddleFestCandidate = rawCode === 'FEST' || Boolean(endsAt);
    const inferredTags = normalizeGenreTags(
      (item.genres ?? []).map((g) => decodeHtmlEntities(g?.name ?? '')),
      {
        addElectronicIfClub: rawCode === 'CLUB',
        maxTags: 6,
      }
    );

    const rawArtists = Array.isArray(item.artists) ? item.artists : [];
    const shouldAttachEventTagsToArtists =
      !isSkiddleFestCandidate && rawArtists.length <= 2;
    const lineup: EventLineupEntry[] = [];
    const seenArtistNorms = new Set<string>();

    for (let i = 0; i < rawArtists.length; i += 1) {
      const rawArtist = rawArtists[i];
      const name = cleanSkiddleArtistName(rawArtist?.name ?? '');
      const norm = normalizeText(name);
      if (!name || !norm || seenArtistNorms.has(norm)) continue;
      seenArtistNorms.add(norm);

      const artistId = `a-live-${slugify(name) || 'artist'}`;
      const spotifyId = extractSpotifyArtistId(rawArtist?.spotifyartisturl);
      const existing = artistsById.get(artistId);
      const artistTags = shouldAttachEventTagsToArtists
        ? inferredTags.slice(0, 4)
        : [];
      if (!existing) {
        artistsById.set(artistId, {
          id: artistId,
          name,
          status: 'neutral',
          source: 'manual',
          tags: artistTags,
          externalIds: spotifyId ? { spotifyId } : undefined,
        });
      } else {
        const nextTags =
          existing.tags.length === 0 && artistTags.length > 0
            ? artistTags
            : existing.tags;
        const nextExternalIds =
          spotifyId && !existing.externalIds?.spotifyId
            ? { ...existing.externalIds, spotifyId }
            : existing.externalIds;
        if (nextTags !== existing.tags || nextExternalIds !== existing.externalIds) {
          artistsById.set(artistId, {
            ...existing,
            tags: nextTags,
            externalIds: nextExternalIds,
          });
        }
      }

      lineup.push({
        artistId,
        artistName: name,
        role: i === 0 ? 'headliner' : 'artist',
      });
    }

    if (lineup.length === 0) {
      if (options?.requireArtistsOrFestival && !isSkiddleFestCandidate) {
        continue;
      }
      const extracted = extractArtistAndSupports(title, {
        venueName: venue.name,
        municipality: venue.city,
      });
      for (const entry of extracted.lineup) {
        const name = entry.artistName ?? extracted.artistName;
        if (!artistsById.has(entry.artistId)) {
          artistsById.set(entry.artistId, {
            id: entry.artistId,
            name,
            status: 'neutral',
            source: 'manual',
            tags: inferredTags.slice(0, 4),
          });
        }
        lineup.push(entry);
      }
    }

    if (lineup.length === 0) continue;

    const kind = mapSkiddleEventKind({
      eventCode: item.EventCode,
      endsAt,
      title,
      lineupCount: lineup.length,
      tags: inferredTags,
    });

    const imageUrl =
      sanitizeSkiddleUrl(item.largeimageurl) ??
      sanitizeSkiddleUrl(item.xlargeimageurl) ??
      sanitizeSkiddleUrl(item.imageurl);

    const { priceLabel, soldOut } = extractSkiddlePricing(item);

    seenIds.add(eventId);
    events.push({
      id: eventId,
      title,
      kind,
      venueId: venue.id,
      startsAt,
      endsAt,
      lineup,
      url,
      source: 'skiddle',
      priceLabel,
      soldOut,
      imageUrl,
      inferredTags: inferredTags.length > 0 ? inferredTags : undefined,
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

export class SkiddleWafChallengeError extends Error {
  readonly status: number;
  readonly sliceLabel: string;

  constructor(status: number, contentType: string, sliceLabel: string) {
    super(
      `Skiddle WAF challenge (HTTP ${status}, content-type: ${contentType}, ${sliceLabel}) — aborted remaining slices`
    );
    this.name = 'SkiddleWafChallengeError';
    this.status = status;
    this.sliceLabel = sliceLabel;
  }
}

function isSkiddleAwsWafChallenge(
  response: Response,
  rawBody: string
): boolean {
  const wafAction = response.headers.get('x-amzn-waf-action');
  if (wafAction && /challenge|captcha/i.test(wafAction)) {
    return true;
  }
  const ct = response.headers.get('content-type') ?? '';
  return (
    response.status === 202 &&
    !rawBody.trim() &&
    /text\/html/i.test(ct)
  );
}
function sanitizeErrorWithoutSecrets(err: unknown, apiKey: string): string {
  const message = err instanceof Error ? err.message : String(err);
  return apiKey ? message.split(apiKey).join('[REDACTED]') : message;
}

/**
 * Server-only Skiddle Events API v1 provider strictly complying with Skiddle Guidelines:
 * - Stable User-Agent (`RadarConciertosBot/1.0 ...`).
 * - Strictly sequential requests (1 in-flight, polite pause between calls).
 * - Short per-request timeout (~5s) with backoff + jitter ONLY on 429/5xx/timeout;
 *   never retries 400/401/403/404.
 * - Uses API filters (eventcode, lat/lng/radius or country, minDate, limit, order).
 * - Preserves `link` and `source: 'skiddle'` attribution.
 */
export class SkiddleEventsProvider implements EventsProvider {
  readonly sourceId = 'skiddle' as const;
  private readonly apiKey: string;
  private readonly slices: SkiddleSearchSlice[];
  private readonly timeoutMs: number;
  private readonly delayBetweenRequestsMs: number;
  private readonly maxRetries: number;
  private readonly userAgent: string;

  constructor(options?: SkiddleEventsProviderOptions) {
    this.apiKey = (options?.apiKey ?? process.env.SKIDDLE_API_KEY ?? '').trim();
    this.slices = options?.slices ?? DEFAULT_SKIDDLE_SLICES;
    this.timeoutMs = options?.timeoutMs ?? 5_000;
    this.delayBetweenRequestsMs = options?.delayBetweenRequestsMs ?? 650;
    this.maxRetries = options?.maxRetries ?? 2;
    this.userAgent = options?.userAgent ?? RADAR_BOT_USER_AGENT;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private async fetchSlice(
    slice: SkiddleSearchSlice,
    minDate: string
  ): Promise<RawSkiddleEvent[]> {
    const url = new URL(SKIDDLE_SEARCH_ENDPOINT);
    url.searchParams.set('api_key', this.apiKey);
    url.searchParams.set('eventcode', slice.eventcode);
    url.searchParams.set('minDate', minDate);
    url.searchParams.set('limit', String(slice.limit));
    url.searchParams.set('order', slice.order);
    url.searchParams.set('description', '1');

    if (
      typeof slice.latitude === 'number' &&
      typeof slice.longitude === 'number'
    ) {
      url.searchParams.set('latitude', String(slice.latitude));
      url.searchParams.set('longitude', String(slice.longitude));
      if (typeof slice.radius === 'number') {
        url.searchParams.set('radius', String(slice.radius));
      }
    } else if (slice.country) {
      url.searchParams.set('country', slice.country);
    }

    const response = await fetchWithRetry(url.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
      },
      userAgent: this.userAgent,
      timeoutMs: this.timeoutMs,
      maxRetries: this.maxRetries,
      baseBackoffMs: 900,
      maxBackoffMs: 6_000,
    });

    if (!response.ok) {
      throw new Error(`Skiddle HTTP ${response.status} (${slice.label})`);
    }

    const rawBody = await response.text();
    if (isSkiddleAwsWafChallenge(response, rawBody)) {
      const ct = response.headers.get('content-type') ?? 'none';
      throw new SkiddleWafChallengeError(response.status, ct, slice.label);
    }
    if (!rawBody.trim()) {
      const ct = response.headers.get('content-type') ?? 'none';
      throw new Error(
        `Skiddle empty body (HTTP ${response.status}, content-type: ${ct}, ${slice.label})`
      );
    }

    let payload: RawSkiddleResponse;
    try {
      payload = JSON.parse(rawBody) as RawSkiddleResponse;
    } catch {
      const ct = response.headers.get('content-type') ?? 'none';
      throw new Error(
        `Skiddle non-JSON response (HTTP ${response.status}, content-type: ${ct}, len=${rawBody.length}, ${slice.label})`
      );
    }
    if (payload.error && payload.error !== 0) {
      throw new Error(
        `Skiddle API error ${payload.error} (${slice.label}): ${payload.errormessage ?? 'unknown'}`
      );
    }
    return Array.isArray(payload.results) ? payload.results : [];
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    if (!this.isConfigured()) {
      throw new Error('SKIDDLE_API_KEY is not configured');
    }

    const now = new Date();
    const minDate = now.toISOString().slice(0, 10);

    const allEvents: Event[] = [];
    const venuesById = new Map<string, Venue>();
    const artistsById = new Map<string, Artist>();
    const seenEventIds = new Set<string>();

    let succeededSlices = 0;
    let firstError: string | null = null;
    let wafBlockedError: string | null = null;

    // Strictly sequential execution: 1 request at a time with polite delay between slices
    await runSequentially(
      this.slices,
      this.delayBetweenRequestsMs,
      async (slice) => {
        if (wafBlockedError) return;
        try {
          const rawItems = await this.fetchSlice(slice, minDate);
          succeededSlices += 1;
          const mapped = mapSkiddleEvents(rawItems, now, {
            requireArtistsOrFestival: slice.requireArtistsOrFestival,
          });
          for (const venue of mapped.venues) {
            if (!venuesById.has(venue.id)) venuesById.set(venue.id, venue);
          }
          for (const artist of mapped.artists ?? []) {
            if (!artistsById.has(artist.id)) {
              artistsById.set(artist.id, artist);
            }
          }
          for (const event of mapped.events) {
            if (seenEventIds.has(event.id)) continue;
            seenEventIds.add(event.id);
            allEvents.push(event);
          }
        } catch (err) {
          const sanitized = sanitizeErrorWithoutSecrets(err, this.apiKey);
          if (err instanceof SkiddleWafChallengeError) {
            wafBlockedError = sanitized;
          }
          if (!firstError) {
            firstError = sanitized;
          }
        }
      }
    );

    if (succeededSlices === 0) {
      throw new Error(
        wafBlockedError ?? firstError ?? 'Skiddle API failed for all slices'
      );
    }

    const filteredEvents = filterEventsByQuery(allEvents, venuesById, query);
    return {
      events: filteredEvents,
      venues: Array.from(venuesById.values()),
      artists: Array.from(artistsById.values()),
    };
  }
}
