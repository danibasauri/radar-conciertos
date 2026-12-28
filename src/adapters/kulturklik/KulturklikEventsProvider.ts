import type { Event, Venue } from '../../types';
import type {
  EventsProvider,
  EventsProviderResult,
  EventsQuery,
} from '../contracts';
import {
  buildLocalIsoDateTime,
  decodeHtmlEntities,
  DEFAULT_FETCH_TIMEOUT_MS,
  extractArtistAndSupports,
  fetchWithTimeout,
  filterEventsByQuery,
  inferEventKind,
  inferEventTags,
  isUpcomingOrToday,
  normalizeText,
  parseOpeningTime,
  resolveVenue,
} from '../shared/normalization';

const KULTURKLIK_UPCOMING_ENDPOINT =
  'https://api.euskadi.eus/culture/events/v1.0/events/upcoming';

const BIZKAIA_PROVINCE_CODE = '48';
const GIPUZKOA_PROVINCE_CODE = '20';
const ARABA_PROVINCE_CODE = '01';
const CONCERT_TYPE_CODE = 1;

export interface RawKulturklikImage {
  imageId?: string;
  imageFileName?: string;
  imageUrl?: string;
}

export interface RawKulturklikEvent {
  id?: string | number;
  type?: number | string;
  typeEs?: string;
  typeEu?: string;
  nameEs?: string;
  nameEu?: string;
  descriptionEs?: string;
  descriptionEu?: string;
  startDate?: string;
  endDate?: string;
  openingHoursEs?: string;
  openingHoursEu?: string;
  priceEs?: string;
  priceEu?: string;
  purchaseUrlEs?: string;
  purchaseUrlEu?: string;
  sourceUrlEs?: string;
  sourceUrlEu?: string;
  urlEventEs?: string;
  urlEventEu?: string;
  municipalityEs?: string;
  municipalityEu?: string;
  municipalityLatitude?: string | number;
  municipalityLongitude?: string | number;
  provinceNoraCode?: string | number;
  establishmentEs?: string;
  establishmentEu?: string;
  images?: RawKulturklikImage[];
}

interface KulturklikApiResponse {
  totalItems?: number;
  totalPages?: number;
  currentPage?: number;
  items?: RawKulturklikEvent[];
}

export interface KulturklikEventsProviderOptions {
  timeoutMs?: number;
  elementsPerPage?: number;
  includeRestOfEuskadi?: boolean;
  /** Number of Bizkaia (48) pages to fetch (default 2). */
  bizkaiaPages?: number;
  /** Number of Gipuzkoa (20) pages to fetch (default 0 for mobile, >0 for server feed). */
  gipuzkoaPages?: number;
  /** Number of Araba (01) pages to fetch (default 0 for mobile, >0 for server feed). */
  arabaPages?: number;
  /** Number of all-Euskadi pages to fetch when includeRestOfEuskadi is true (default 1). */
  euskadiPages?: number;
  /** Optional User-Agent header (recommended for server/CLI runs). */
  userAgent?: string;
  /** Optional pause in ms between sequential paginated fetches (default 0). */
  pageDelayMs?: number;
}

function isMusicConcertItem(item: RawKulturklikEvent): boolean {
  const numericType =
    typeof item.type === 'number'
      ? item.type
      : typeof item.type === 'string'
      ? Number.parseInt(item.type, 10)
      : Number.NaN;

  if (numericType === CONCERT_TYPE_CODE) {
    return true;
  }

  const typeLabel = normalizeText(`${item.typeEs ?? ''} ${item.typeEu ?? ''}`);
  if (!typeLabel) return false;

  return (
    typeLabel.includes('concierto') ||
    typeLabel.includes('kontzertua') ||
    typeLabel.includes('musica') ||
    typeLabel.includes('musika')
  );
}

function sanitizeHttpUrl(rawUrl?: string | null): string | undefined {
  if (!rawUrl || typeof rawUrl !== 'string') return undefined;
  const trimmed = rawUrl.trim();
  if (/^https?:\/\/\S+$/i.test(trimmed)) {
    return trimmed;
  }
  return undefined;
}

function parseNumericCoord(value?: string | number): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : undefined;
  }
  if (typeof value === 'string' && value.trim()) {
    const parsed = Number.parseFloat(value.replace(',', '.'));
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function cleanPriceAndSoldOut(rawPrice?: string | null): {
  priceLabel?: string;
  soldOut?: boolean;
} {
  if (!rawPrice || typeof rawPrice !== 'string') return {};
  const cleaned = decodeHtmlEntities(rawPrice)
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!cleaned) return {};
  const soldOut =
    /(?:entradas?\s+agotadas?|agotad[oa]s?|sold\s*out|sarrerak\s+agortuta|agortuta)/i.test(
      cleaned
    );
  const priceLabel =
    cleaned.length > 48 ? `${cleaned.slice(0, 45).trim()}...` : cleaned;
  return {
    priceLabel,
    soldOut: soldOut || undefined,
  };
}

function parseKulturklikStartDate(
  rawStartDate?: string,
  rawOpeningHours?: string
): string | null {
  if (!rawStartDate || typeof rawStartDate !== 'string') {
    return null;
  }
  const dateMatch = rawStartDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!dateMatch) {
    return null;
  }

  const year = Number.parseInt(dateMatch[1], 10);
  const month = Number.parseInt(dateMatch[2], 10);
  const day = Number.parseInt(dateMatch[3], 10);
  if (month < 1 || month > 12 || day < 1 || day > 31) {
    return null;
  }

  const { hour, minute } = parseOpeningTime(rawOpeningHours);
  return buildLocalIsoDateTime(year, month, day, hour, minute);
}

function getLocationPriority(
  provinceCode: string | number | undefined,
  municipality: string
): number {
  const normalizedCity = normalizeText(municipality);
  if (normalizedCity === 'bilbao' || normalizedCity === 'bilbo') {
    return 0;
  }
  if (String(provinceCode ?? '').trim() === BIZKAIA_PROVINCE_CODE) {
    return 1;
  }
  return 2;
}

/**
 * Pure mapper from raw Kulturklik API items to normalized internal Events + Venues.
 * Filters strictly to concerts/music, discards malformed items, and prioritizes Bilbao/Bizkaia.
 */
export function mapKulturklikItems(
  rawItems: RawKulturklikEvent[],
  now: Date = new Date()
): EventsProviderResult {
  const seenIds = new Set<string>();
  const venuesById = new Map<string, Venue>();
  const mapped: Array<{ event: Event; priority: number }> = [];

  for (const item of rawItems) {
    try {
      if (!item || !isMusicConcertItem(item)) {
        continue;
      }

      const rawId = item.id != null ? String(item.id).trim() : '';
      const rawTitle = decodeHtmlEntities(
        (item.nameEs || item.nameEu || '').trim()
      );
      if (!rawTitle) {
        continue;
      }

      // Skip cancelled / suspended events published by Kulturklik
      if (
        /\b(?:suspendid[oa]|cancelad[oa]|bertan\s+behera|anulad[oa])\b/i.test(
          normalizeText(rawTitle)
        )
      ) {
        continue;
      }

      const startsAt = parseKulturklikStartDate(
        item.startDate,
        item.openingHoursEs || item.openingHoursEu
      );
      if (!startsAt) {
        continue;
      }

      const endsAtRaw = item.endDate
        ? parseKulturklikStartDate(item.endDate, '23:59')
        : null;
      const spanDays =
        endsAtRaw && endsAtRaw.slice(0, 10) > startsAt.slice(0, 10)
          ? Math.round(
              (Date.parse(`${endsAtRaw.slice(0, 10)}T12:00:00Z`) -
                Date.parse(`${startsAt.slice(0, 10)}T12:00:00Z`)) /
                (24 * 60 * 60 * 1000)
            )
          : 0;
      // Treat multi-day ranges up to 7 days as genuine multi-day festivals/cycles;
      // longer spans (e.g. 26-day tour/Christmas umbrella records) should not expand
      // across every intermediate empty day or stay alive weeks past startDate.
      const endsAt = spanDays >= 1 && spanDays <= 7 ? endsAtRaw ?? undefined : undefined;

      if (!isUpcomingOrToday(endsAt ?? startsAt, now)) {
        continue;
      }

      const municipality = decodeHtmlEntities(
        (item.municipalityEs || item.municipalityEu || '').trim()
      );
      const establishment = decodeHtmlEntities(
        (item.establishmentEs || item.establishmentEu || '').trim()
      );
      const lat = parseNumericCoord(item.municipalityLatitude);
      const lng = parseNumericCoord(item.municipalityLongitude);

      const isStereorocksTitle = normalizeText(rawTitle).includes('stereorocks');
      const venue = resolveVenue({
        rawVenueName: isStereorocksTitle
          ? 'Stereorocks'
          : establishment || municipality || 'Euskadi',
        municipality: municipality || undefined,
        lat,
        lng,
      });
      venuesById.set(venue.id, venue);

      const artistInfo = extractArtistAndSupports(rawTitle, {
        venueName: venue.name,
        municipality: venue.city,
      });
      const eventId = rawId
        ? `kk-${rawId}`
        : `kk-${startsAt.slice(0, 10)}-${artistInfo.artistId}-${venue.id}`;

      if (seenIds.has(eventId)) {
        continue;
      }
      seenIds.add(eventId);

      const url =
        sanitizeHttpUrl(item.purchaseUrlEs) ??
        sanitizeHttpUrl(item.sourceUrlEs) ??
        sanitizeHttpUrl(item.urlEventEs) ??
        sanitizeHttpUrl(item.purchaseUrlEu) ??
        sanitizeHttpUrl(item.sourceUrlEu) ??
        sanitizeHttpUrl(item.urlEventEu);

      const imageUrl = Array.isArray(item.images)
        ? item.images
            .map((img) => sanitizeHttpUrl(img?.imageUrl))
            .find((imgUrl): imgUrl is string => Boolean(imgUrl))
        : undefined;

      const { priceLabel, soldOut } = cleanPriceAndSoldOut(
        item.priceEs || item.priceEu
      );
      const inferredTags = inferEventTags({
        title: rawTitle,
        description: item.descriptionEs || item.descriptionEu,
        venueName: venue.name,
      });

      const kind = inferEventKind({
        title: rawTitle,
        inferredTags,
        startsAt,
        endsAt,
        lineupCount: artistInfo.lineup.length,
      });

      const event: Event = {
        id: eventId,
        title: artistInfo.title,
        kind,
        venueId: venue.id,
        startsAt,
        endsAt,
        lineup: artistInfo.lineup,
        url,
        source: 'kulturklik',
        priceLabel,
        soldOut,
        imageUrl,
        venueName: venue.name,
        municipality: venue.city,
        venueLat: venue.lat,
        venueLng: venue.lng,
        inferredTags: inferredTags.length > 0 ? inferredTags : undefined,
      };

      mapped.push({
        event,
        priority: getLocationPriority(item.provinceNoraCode, venue.city),
      });
    } catch {
      // Ignore individual malformed records without aborting the batch
    }
  }

  mapped.sort((a, b) => {
    if (a.priority !== b.priority) {
      return a.priority - b.priority;
    }
    return a.event.startsAt.localeCompare(b.event.startsAt);
  });

  return {
    events: mapped.map((entry) => entry.event),
    venues: Array.from(venuesById.values()),
  };
}

/**
 * Open Data Euskadi / Kulturklik live concert provider (no API key required).
 * Queries upcoming music concerts prioritizing Bizkaia / Bilbao with a 15s AbortController timeout.
 */
export class KulturklikEventsProvider implements EventsProvider {
  readonly sourceId = 'kulturklik' as const;
  private readonly timeoutMs: number;
  private readonly elementsPerPage: number;
  private readonly includeRestOfEuskadi: boolean;
  private readonly bizkaiaPages: number;
  private readonly gipuzkoaPages: number;
  private readonly arabaPages: number;
  private readonly euskadiPages: number;
  private readonly userAgent?: string;
  private readonly pageDelayMs: number;

  constructor(options?: KulturklikEventsProviderOptions) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    this.elementsPerPage = options?.elementsPerPage ?? 50;
    this.includeRestOfEuskadi = options?.includeRestOfEuskadi ?? true;
    this.bizkaiaPages = Math.max(1, options?.bizkaiaPages ?? 2);
    this.gipuzkoaPages = Math.max(0, options?.gipuzkoaPages ?? 0);
    this.arabaPages = Math.max(0, options?.arabaPages ?? 0);
    this.euskadiPages = Math.max(1, options?.euskadiPages ?? 1);
    this.userAgent = options?.userAgent;
    this.pageDelayMs = Math.max(0, options?.pageDelayMs ?? 0);
  }

  private async fetchPage(
    params: Record<string, string | number>
  ): Promise<{ items: RawKulturklikEvent[]; totalPages?: number }> {
    const queryParts = Object.entries(params).map(
      ([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`
    );
    const url = `${KULTURKLIK_UPCOMING_ENDPOINT}?${queryParts.join('&')}`;

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (this.userAgent) {
      headers['User-Agent'] = this.userAgent;
    }

    const response = await fetchWithTimeout(url, {
      timeoutMs: this.timeoutMs,
      headers,
    });

    if (!response.ok) {
      throw new Error(`Kulturklik HTTP ${response.status}`);
    }

    const payload = (await response.json()) as KulturklikApiResponse;
    if (!payload || !Array.isArray(payload.items)) {
      return { items: [], totalPages: payload?.totalPages };
    }
    return {
      items: payload.items,
      totalPages:
        typeof payload.totalPages === 'number' ? payload.totalPages : undefined,
    };
  }

  private async fetchPaginatedSeries(
    baseParams: Record<string, string | number>,
    maxPages: number
  ): Promise<{
    items: RawKulturklikEvent[];
    succeededPages: number;
    firstError: unknown;
  }> {
    const items: RawKulturklikEvent[] = [];
    let succeededPages = 0;
    let firstError: unknown = null;

    for (let page = 1; page <= maxPages; page += 1) {
      if (page > 1 && this.pageDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, this.pageDelayMs));
      }
      try {
        const res = await this.fetchPage({ ...baseParams, _page: page });
        succeededPages += 1;
        items.push(...res.items);
        if (
          res.items.length === 0 ||
          res.items.length < this.elementsPerPage ||
          (typeof res.totalPages === 'number' && page >= res.totalPages)
        ) {
          break;
        }
      } catch (err) {
        if (!firstError) {
          firstError = err;
        }
        if (page === 1) {
          break;
        }
      }
    }

    return { items, succeededPages, firstError };
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    const bizkaiaSeries = await this.fetchPaginatedSeries(
      {
        _elements: this.elementsPerPage,
        type: CONCERT_TYPE_CODE,
        provinceNoraCode: BIZKAIA_PROVINCE_CODE,
      },
      this.bizkaiaPages
    );

    const gipuzkoaSeries =
      this.gipuzkoaPages > 0
        ? await this.fetchPaginatedSeries(
            {
              _elements: this.elementsPerPage,
              type: CONCERT_TYPE_CODE,
              provinceNoraCode: GIPUZKOA_PROVINCE_CODE,
            },
            this.gipuzkoaPages
          )
        : { items: [], succeededPages: 0, firstError: null };

    const arabaSeries =
      this.arabaPages > 0
        ? await this.fetchPaginatedSeries(
            {
              _elements: this.elementsPerPage,
              type: CONCERT_TYPE_CODE,
              provinceNoraCode: ARABA_PROVINCE_CODE,
            },
            this.arabaPages
          )
        : { items: [], succeededPages: 0, firstError: null };

    const euskadiSeries = this.includeRestOfEuskadi
      ? await this.fetchPaginatedSeries(
          {
            _elements: this.elementsPerPage,
            type: CONCERT_TYPE_CODE,
          },
          this.euskadiPages
        )
      : { items: [], succeededPages: 0, firstError: null };

    const totalSucceeded =
      bizkaiaSeries.succeededPages +
      gipuzkoaSeries.succeededPages +
      arabaSeries.succeededPages +
      euskadiSeries.succeededPages;
    const firstError =
      bizkaiaSeries.firstError ??
      gipuzkoaSeries.firstError ??
      arabaSeries.firstError ??
      euskadiSeries.firstError;

    if (totalSucceeded === 0) {
      throw firstError instanceof Error
        ? firstError
        : new Error('No se pudo conectar con la API de Kulturklik');
    }

    const combinedItems = [
      ...bizkaiaSeries.items,
      ...gipuzkoaSeries.items,
      ...arabaSeries.items,
      ...euskadiSeries.items,
    ];
    const mapped = mapKulturklikItems(combinedItems);
    const venuesById = new Map(mapped.venues.map((v) => [v.id, v]));
    const filteredEvents = filterEventsByQuery(mapped.events, venuesById, query);

    return {
      events: filteredEvents,
      venues: mapped.venues,
    };
  }
}
