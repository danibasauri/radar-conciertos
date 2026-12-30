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
  resolveVenue,
  slugify,
} from '../shared/normalization';

export const ULTRASONICOS_AGENDA_URL =
  'https://conciertosultrasonicos.blogspot.com/p/agenda-de-conciertos.html';

const SPANISH_MONTHS: Record<string, number> = {
  enero: 1,
  febrero: 2,
  marzo: 3,
  abril: 4,
  mayo: 5,
  junio: 6,
  julio: 7,
  agosto: 8,
  septiembre: 9,
  setiembre: 9,
  octubre: 10,
  noviembre: 11,
  diciembre: 12,
};

const WEEKDAY_PATTERN =
  '(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo)';

const DAY_HEADER_REGEX = new RegExp(
  `^(?:${WEEKDAY_PATTERN}\\s+)?(\\d{1,2})\\s+de\\s+([a-z]+)(?:\\s+(?:de\\s+)?(\\d{4}))?$`,
  'i'
);

const MONTH_HEADER_REGEX = /^([a-z]+)(?:\s+(\d{4}))?$/i;

// Matches: "Sala Azkena: 21:00h. ...", "Ermua Antzokia. 20:30h. ...", "Benta (Getxo): 12:30h.Santi..."
const CONCERT_LINE_REGEX =
  /^([^:\n]{2,110}?)\s*[:.]\s*(\d{1,2})[:.](\d{2})\s*h\.?\s*(.+)$/i;

export interface UltrasonicosEventsProviderOptions {
  timeoutMs?: number;
  agendaUrl?: string;
  /** Optional User-Agent header (recommended for server/CLI runs). */
  userAgent?: string;
}

function extractPostBodyHtml(fullHtml: string): string {
  const postBodyMatch = fullHtml.match(
    /<div[^>]*class=['"][^'"]*post-body[^'"]*['"][^>]*>([\s\S]*?)<div\s+style=['"]clear:\s*both;?/i
  );
  if (postBodyMatch && postBodyMatch[1]) {
    return postBodyMatch[1];
  }

  const entryContentMatch = fullHtml.match(
    /<div[^>]*class=['"][^'"]*entry-content[^'"]*['"][^>]*>([\s\S]*?)<\/article>/i
  );
  if (entryContentMatch && entryContentMatch[1]) {
    return entryContentMatch[1];
  }

  return fullHtml;
}

function htmlToCleanLines(html: string): string[] {
  const contentHtml = extractPostBodyHtml(html);

  const withoutScripts = contentHtml
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');

  const withLineBreaks = withoutScripts
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(?:p|div|li|tr|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, '');

  const decoded = decodeHtmlEntities(withLineBreaks).replace(/\u00a0/g, ' ');

  return decoded
    .split(/\r?\n/)
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
}

function inferYearForMonth(
  month: number,
  referenceDate: Date,
  previousMonth: number | null,
  currentYear: number
): number {
  if (previousMonth !== null && month < previousMonth && previousMonth - month >= 6) {
    return currentYear + 1;
  }

  if (previousMonth === null) {
    const refMonth = referenceDate.getMonth() + 1;
    // Example: reference is Dec (12) and first section is Jan (1) -> next year
    if (refMonth >= 11 && month <= 2) {
      return referenceDate.getFullYear() + 1;
    }
    // Example: reference is Jan (1) and stale top section is Dec (12) -> previous year
    if (refMonth <= 2 && month >= 11) {
      return referenceDate.getFullYear() - 1;
    }
    return referenceDate.getFullYear();
  }

  return currentYear;
}

function extractBandAndPrice(rest: string): {
  bandText: string;
  priceLabel?: string;
  soldOut?: boolean;
} {
  let working = rest.trim().replace(/\.+$/, '').trim();
  const priceParts: string[] = [];
  let soldOut = false;

  // 0. Check parenthetical or trailing sold-out indicators (e.g. "(agotadas)", "entradas agotadas")
  const soldOutPatterns: RegExp[] = [
    /\s*\(\s*(?:entradas?\s+)?agotad[oa]s?\s*\)\.?$/i,
    /\s*\(\s*sold\s*out\s*\)\.?$/i,
    /(?:[,.:;\-–]\s*|\s+)entradas?\s+agotadas?\.?$/i,
    /(?:[,.:;\-–]\s*|\s+)sold\s*out\.?$/i,
    /(?:[,.:;\-–]\s*|\s+)agotad[oa]s?\.?$/i,
  ];
  for (const regex of soldOutPatterns) {
    if (regex.test(working)) {
      soldOut = true;
      working = working.replace(regex, '').trim().replace(/[,.:;\-–]+$/, '').trim();
      break;
    }
  }

  // 1. Check trailing ticket status phrases first (can appear after numeric price too!)
  const statusPatterns: Array<{ regex: RegExp; label: string }> = [
    { regex: /(?:[,.:;\-–]\s*|\s+)entrada\s+libre\.?$/i, label: 'Gratis' },
    { regex: /(?:[,.:;\-–]\s*|\s+)entrada\s+gratuita\.?$/i, label: 'Gratis' },
    { regex: /(?:[,.:;\-–]\s*|\s+)gratis\.?$/i, label: 'Gratis' },
    {
      regex: /(?:[,.:;\-–]\s*|\s+)entrada\s+con\s+invitaci[oó]n\.?$/i,
      label: 'Con invitación',
    },
    { regex: /(?:[,.:;\-–]\s*|\s+)la\s+voluntad\.?$/i, label: 'La voluntad' },
    { regex: /(?:[,.:;\-–]\s*|\s+)taquilla\s+inversa\.?$/i, label: 'Taquilla inversa' },
  ];

  for (const status of statusPatterns) {
    if (status.regex.test(working)) {
      working = working.replace(status.regex, '').trim().replace(/[,.:;\-–]+$/, '').trim();
      priceParts.unshift(status.label);
      break;
    }
  }

  // 2. Check trailing numeric euro price expressions:
  // Handles ", 20€ + gastos/ 25€", ". 15€ + gastos/ 18€ en taquilla", "12/15€", "15€ + gastos de gestión", etc.
  const euroPatterns: RegExp[] = [
    /(?:[,.:;\-–]\s*|\s+)(entre\s+\d+(?:[.,]\d+)?\s*€\s*y\s*\d+(?:[.,]\d+)?\s*€(?:\s+seg[uú]n\s+zona)?)\.?$/i,
    /(?:[,.:;\-–]\s*|\s+)(a\s+partir\s+de\s+\d+(?:[.,]\d+)?\s*€(?:\s+seg[uú]n\s+zona)?)\.?$/i,
    /(?:[,.:;\-–]\s*|\s+)(\d+(?:[.,]\d+)?\s*€?(?:\s*\+\s*gast[os]+(?:\s+de\s+gesti[oó]n)?)?(?:\s*(?:en\s+)?(?:anticipada|ant\.?))?\s*\/\s*\d+(?:[.,]\d+)?\s*€?(?:\s*\+\s*gast[os]+)?(?:\s*(?:en\s+)?(?:taquilla|taq\.?|puerta|anticipada|ant\.?))?)\.?$/i,
    /(?:[,.:;\-–]\s*|\s+)(\d+(?:[.,]\d+)?\s*€(?:\s*\+\s*gast[os]+(?:\s+de\s+gesti[oó]n)?)?(?:\s*\/)?(?:\s*(?:en\s+)?(?:anticipada|taquilla|puerta|ant\.?|taq\.?))?)\.?$/i,
  ];

  for (const regex of euroPatterns) {
    const match = working.match(regex);
    if (match && match[1]) {
      const normalizedPrice = match[1]
        .replace(/gastso/gi, 'gastos')
        .replace(/\s+/g, ' ')
        .trim();
      priceParts.unshift(normalizedPrice);
      working = working
        .slice(0, working.length - match[0].length)
        .trim()
        .replace(/[,.:;\-–]+$/, '')
        .trim();
      break;
    }
  }

  const priceLabel = priceParts.length > 0 ? priceParts.join(' · ') : undefined;
  return {
    bandText: working,
    priceLabel,
    soldOut: soldOut || undefined,
  };
}

function inferMunicipalityFromVenueLabel(rawVenue: string): string | undefined {
  const parenMatch = rawVenue.match(/\(([^)]+)\)\s*$/);
  if (!parenMatch) return undefined;

  const inside = parenMatch[1].trim();
  // Ignore room labels like "(sala superior)", "(sala blue)", "(Sala Cúpula)", "(sala A2)"
  if (/^sala\b/i.test(inside)) {
    return undefined;
  }

  // Handle "Las Mercedes, 31- Las Arenas" or "Avda. Madariaga, 10- Deusto"
  const dashParts = inside.split(/\s*-\s*/).map((part) => part.trim()).filter(Boolean);
  const candidate = dashParts.length > 1 ? dashParts[dashParts.length - 1] : inside;

  // Ignore bare Bilbao street addresses like "(Lersundi, 2)" or "(2 de mayo, 18)"
  if (/\d/.test(candidate) || /,/.test(candidate)) {
    return undefined;
  }

  return candidate;
}

/**
 * Pure parser for the Conciertos Ultrasónicos agenda HTML page.
 * Tolerates irregular/malformed lines by skipping them without aborting the rest.
 */
export function parseUltrasonicosAgendaHtml(
  html: string,
  referenceDate: Date = new Date()
): EventsProviderResult {
  const lines = htmlToCleanLines(html);
  const venuesById = new Map<string, Venue>();
  const events: Event[] = [];
  const seenIds = new Set<string>();

  let currentYear = referenceDate.getFullYear();
  let currentMonth: number | null = null;
  let currentDay: number | null = null;
  let previousMonth: number | null = null;

  for (const line of lines) {
    try {
      const normalizedLine = normalizeText(line);
      if (!normalizedLine) continue;

      // 1. Standalone month header (e.g. "DICIEMBRE", "ENERO")
      const monthMatch = normalizedLine.match(MONTH_HEADER_REGEX);
      if (monthMatch && SPANISH_MONTHS[monthMatch[1]]) {
        const parsedMonth = SPANISH_MONTHS[monthMatch[1]];
        currentYear = monthMatch[2]
          ? Number.parseInt(monthMatch[2], 10)
          : inferYearForMonth(parsedMonth, referenceDate, previousMonth, currentYear);
        previousMonth = parsedMonth;
        currentMonth = parsedMonth;
        currentDay = null;
        continue;
      }

      // 2. Day header (e.g. "SÁBADO 26 DE DICIEMBRE", "SABADO 2 DE ENERO")
      const dayMatch = normalizedLine.match(DAY_HEADER_REGEX);
      if (dayMatch && SPANISH_MONTHS[dayMatch[2]]) {
        const parsedDay = Number.parseInt(dayMatch[1], 10);
        const parsedMonth = SPANISH_MONTHS[dayMatch[2]];
        if (parsedDay >= 1 && parsedDay <= 31) {
          currentYear = dayMatch[3]
            ? Number.parseInt(dayMatch[3], 10)
            : inferYearForMonth(parsedMonth, referenceDate, previousMonth, currentYear);
          previousMonth = parsedMonth;
          currentMonth = parsedMonth;
          currentDay = parsedDay;
          continue;
        }
      }

      // Cannot build a date until a day header has been seen
      if (currentMonth === null || currentDay === null) {
        continue;
      }

      // 3. Concert entry line
      const concertMatch = line.match(CONCERT_LINE_REGEX);
      if (!concertMatch) {
        // Irregular line: skip cleanly without aborting
        continue;
      }

      const rawVenue = concertMatch[1].trim();
      const hour = Number.parseInt(concertMatch[2], 10);
      const minute = Number.parseInt(concertMatch[3], 10);
      const rest = concertMatch[4].trim();

      if (
        !rawVenue ||
        !rest ||
        Number.isNaN(hour) ||
        Number.isNaN(minute) ||
        hour < 0 ||
        hour > 23 ||
        minute < 0 ||
        minute > 59
      ) {
        continue;
      }

      const startsAt = buildLocalIsoDateTime(
        currentYear,
        currentMonth,
        currentDay,
        hour,
        minute
      );
      if (!isUpcomingOrToday(startsAt, referenceDate)) {
        continue;
      }

      const { bandText, priceLabel, soldOut } = extractBandAndPrice(rest);
      if (!bandText || bandText.length < 2) {
        continue;
      }

      const municipalityHint = inferMunicipalityFromVenueLabel(rawVenue);
      const isStereorocksLine = normalizeText(bandText).includes('stereorocks');
      const venue = resolveVenue({
        rawVenueName: isStereorocksLine ? 'Stereorocks' : rawVenue,
        municipality: municipalityHint,
      });
      venuesById.set(venue.id, venue);

      const artistInfo = extractArtistAndSupports(bandText, {
        venueName: venue.name,
        municipality: venue.city,
      });
      const dateKey = startsAt.slice(0, 10);
      const timeKey = `${String(hour).padStart(2, '0')}${String(minute).padStart(2, '0')}`;
      const eventId = `us-${dateKey}-${timeKey}-${slugify(venue.id)}-${slugify(artistInfo.artistName) || 'live'}`;

      if (seenIds.has(eventId)) {
        continue;
      }
      seenIds.add(eventId);

      const inferredTags = inferEventTags({
        title: bandText,
        venueName: venue.name,
      });

      const kind = inferEventKind({
        title: artistInfo.title,
        inferredTags,
        startsAt,
        lineupCount: artistInfo.lineup.length,
      });

      events.push({
        id: eventId,
        title: artistInfo.title,
        kind,
        venueId: venue.id,
        startsAt,
        lineup: artistInfo.lineup,
        source: 'ultrasonicos',
        priceLabel,
        soldOut,
        venueName: venue.name,
        municipality: venue.city,
        venueLat: venue.lat,
        venueLng: venue.lng,
        inferredTags: inferredTags.length > 0 ? inferredTags : undefined,
      });
    } catch {
      // Tolerate any unexpected irregular line without aborting the rest of the agenda
    }
  }

  return {
    events,
    venues: Array.from(venuesById.values()),
  };
}

/**
 * Conciertos Ultrasónicos (Bizkaia/Bilbao blog agenda) live concert provider.
 * Fetches the public HTML agenda with a 15s AbortController timeout and parses entries tolerantly.
 */
export class UltrasonicosEventsProvider implements EventsProvider {
  readonly sourceId = 'ultrasonicos' as const;
  private readonly timeoutMs: number;
  private readonly agendaUrl: string;
  private readonly userAgent?: string;

  constructor(options?: UltrasonicosEventsProviderOptions) {
    this.timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
    this.agendaUrl = options?.agendaUrl ?? ULTRASONICOS_AGENDA_URL;
    this.userAgent = options?.userAgent;
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    const headers: Record<string, string> = {
      Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
    };
    if (this.userAgent) {
      headers['User-Agent'] = this.userAgent;
    }

    const maxAttempts = 2;
    let response: Response | null = null;
    let lastError: unknown = null;
    for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
      try {
        response = await fetchWithTimeout(this.agendaUrl, {
          timeoutMs: this.timeoutMs,
          headers,
        });
      } catch (err) {
        lastError = err;
        if (attempt === maxAttempts) {
          throw err;
        }
        await new Promise((resolve) => setTimeout(resolve, 1_500));
        continue;
      }
      if (
        response.ok ||
        (response.status !== 429 && response.status < 500) ||
        attempt === maxAttempts
      ) {
        break;
      }
      const retryAfterRaw = response.headers?.get('retry-after');
      const retryAfterSec = retryAfterRaw ? Number.parseFloat(retryAfterRaw) : Number.NaN;
      const delayMs = Number.isFinite(retryAfterSec)
        ? Math.min(5_000, Math.max(500, Math.round(retryAfterSec * 1000)))
        : 1_500;
      await response.text().catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }

    if (!response || !response.ok) {
      if (lastError instanceof Error) throw lastError;
      throw new Error(
        `Conciertos Ultrasónicos HTTP ${response?.status ?? 'unknown'}`
      );
    }

    const html = await response.text();
    const parsed = parseUltrasonicosAgendaHtml(html, new Date());
    const venuesById = new Map(parsed.venues.map((v) => [v.id, v]));
    const filteredEvents = filterEventsByQuery(parsed.events, venuesById, query);

    return {
      events: filteredEvents,
      venues: parsed.venues,
    };
  }
}
