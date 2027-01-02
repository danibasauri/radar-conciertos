import fs from 'node:fs';
import path from 'node:path';
import type {
  EventsProvider,
  EventsProviderResult,
  EventsQuery,
} from '../../../src/adapters/contracts';
import {
  buildLocalIsoDateTime,
  decodeHtmlEntities,
  extractArtistAndSupports,
  filterEventsByQuery,
  isUpcomingOrToday,
  normalizeText,
  resolveVenue,
  slugify,
} from '../../../src/adapters/shared/normalization';
import type { Artist, Event, EventKind, EventLineupEntry, Venue } from '../../../src/types';
import {
  generateGroundedJson,
  getGeminiApiKey,
  isSearchGroundingCircuitOpen,
  isSearchGroundingEnabled,
  isVenueGroundingEnabled,
} from '../geminiGrounding';
import { fetchWithRetry, sleep } from '../http';
import type { SubSourceRunSummary } from '../quality';
import {
  ATABAL_CONCERTS_URL,
  DEFAULT_BILBAO_CLUBS_CACHE_PATH,
  FEVER_BILBAO_URL,
  JIMMY_JAZZ_WP_API_URL,
  mapBilbaoClubsCacheEvents,
  NOIZ_MUSIKA_BASE_URL,
  parseAtabalAgendaHtml,
  parseFeverBilbaoHtml,
  parseJimmyJazzWpPosts,
  parseNoizAgendaHtml,
  parsePlanomatoVenueHtml,
  parseWhanClubEventsJson,
  parseZentralAgendaHtml,
  PLANOMATO_BILBAO_VENUE_SLUGS,
  readBilbaoClubsCache,
  refreshBilbaoClubsViaGrounding,
  WHAN_LUMIERE_API_URL,
  ZENTRAL_AGENDA_URL,
  type BilbaoClubsCacheFile,
  type CachedBilbaoClubEvent,
  type RawJimmyJazzWpPost,
  type RawWhanClubPayload,
} from './regionalClubs';
import { normalizeGenreTags } from './shared';

export const STEREOROCKS_URL = 'https://www.stereorocks.eus/';
export const KAFE_ANTZOKIA_AGENDA_URL = 'https://www.kafeantzokia.eus/es/agenda/';
export const KAFE_ANTZOKIA_FEED_URL = 'https://www.kafeantzokia.eus/es/agenda/feed/';
export const SANTANA27_CONCIERTOS_URL = 'https://www.santana27.com/conciertos/';
export const LAST_TOUR_AGENDA_URL = 'https://lasttour.org/es/agenda/';
export const DABADABA_EVENTS_URL = 'https://dabadabass.com/events';
export const PRIMAVERA_TOURS_URL = 'https://www.primaverasound.com/es/tours';
export const DANTZ_AGENDA_URL = 'https://dantz.eu/agenda';
export const DEFAULT_LUMIERE_CACHE_PATH = path.resolve(
  process.cwd(),
  'data/lumiere-cache.json'
);

const BROWSER_HEADERS: Record<string, string> = {
  Accept: 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.8',
  'User-Agent':
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
};

const SPANISH_MONTHS_BY_NAME: Record<string, number> = {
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

function smartCaseAllCaps(value: string): string {
  const letters = value.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (letters.length <= 3 || letters !== letters.toUpperCase()) {
    return value;
  }
  return value
    .toLowerCase()
    .replace(/(^|[\s\-/(+&"“])([a-záéíóúüñ])/g, (_, sep: string, ch: string) => {
      return `${sep}${ch.toUpperCase()}`;
    });
}

interface KafeAntzokiaStereorocksRow {
  dateKey: string;
  hour: number;
  minute: number;
  title: string;
  url?: string;
  imageUrl?: string;
  soldOut: boolean;
}

/**
 * Extracts Stereorocks rows from `kafeantzokia.eus/es/agenda/` to enrich exact start time,
 * `(Entradas agotadas)` status, and any dates listed before stereorocks.eus updates.
 */
function parseKafeAntzokiaStereorocksRows(
  html: string,
  now: Date
): KafeAntzokiaStereorocksRow[] {
  const rows: KafeAntzokiaStereorocksRow[] = [];
  // Month headers appear as e.g. `<h2>Enero 2027</h2>` or `<h3 ...>Enero 2027</h3>` before <tr> rows
  const tokenRegex =
    /<h[1-4][^>]*>([\s\S]*?)<\/h[1-4]>|<tr[^>]*>([\s\S]*?)<\/tr>/gi;

  let currentYear = now.getFullYear();
  let currentMonth: number | null = null;
  let match: RegExpExecArray | null;

  while ((match = tokenRegex.exec(html)) !== null) {
    if (match[1]) {
      const heading = normalizeText(
        decodeHtmlEntities(match[1].replace(/<[^>]+>/g, ' '))
      );
      const monthMatch = heading.match(
        /\b(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\b(?:\s+(\d{4}))?/i
      );
      if (monthMatch) {
        const m = SPANISH_MONTHS_BY_NAME[monthMatch[1].toLowerCase()];
        if (m) {
          currentMonth = m;
          if (monthMatch[2]) {
            currentYear = Number.parseInt(monthMatch[2], 10);
          } else if (now.getMonth() + 1 >= 11 && m <= 2) {
            currentYear = now.getFullYear() + 1;
          }
        }
      }
      continue;
    }

    const trHtml = match[2];
    if (!trHtml || !/stereorocks/i.test(trHtml)) continue;
    if (currentMonth === null) continue;

    const dayMatch = trHtml.match(/class=["'][^"']*data_handia[^"']*["'][^>]*>\s*(\d{1,2})/i);
    if (!dayMatch) continue;
    const day = Number.parseInt(dayMatch[1], 10);
    if (day < 1 || day > 31) continue;

    const timeMatch = trHtml.match(/(\d{1,2}):(\d{2})/);
    const hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 23;
    const minute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 59;

    const titleCell = trHtml.match(
      /class=["'][^"']*zerrenda_izenburua[^"']*["'][^>]*>([\s\S]*?)<\/td>/i
    );
    const linkMatch = titleCell?.[1]?.match(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    const rawTitle = decodeHtmlEntities(
      (linkMatch?.[2] ?? titleCell?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle) continue;

    const imgMatch = trHtml.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    const soldOut = /agotad[oa]s?|sold\s*out|agortuta/i.test(rawTitle);
    const cleanTitle = rawTitle
      .replace(/\s*\(\s*en\s+la\s+sala\s+de\s+arriba\s*\)/gi, '')
      .replace(/\s*\(\s*entradas?\s+agotadas?\s*\)/gi, '')
      .replace(/\s*\(\s*sarrerak\s+agortuta\s*\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const dateKey = `${String(currentYear).padStart(4, '0')}-${String(currentMonth).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    rows.push({
      dateKey,
      hour,
      minute,
      title: cleanTitle,
      url: linkMatch?.[1]?.trim(),
      imageUrl: imgMatch?.[1]?.trim(),
      soldOut,
    });
  }

  return rows;
}

/**
 * Pure parser for Stereorocks (`https://www.stereorocks.eus/`) with optional
 * enrichment from Kafe Antzokia's agenda HTML (exact showtime + soldOut flag).
 */
export function parseStereorocksHtml(
  stereorocksHtml: string,
  kafeAntzokiaHtml?: string,
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({ rawVenueName: 'Stereorocks', municipality: 'Bilbao' });
  const kaRows = kafeAntzokiaHtml
    ? parseKafeAntzokiaStereorocksRows(kafeAntzokiaHtml, now)
    : [];
  const kaByDate = new Map(kaRows.map((row) => [row.dateKey, row]));

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenDates = new Set<string>();
  const baseTags = ['electronic', 'club', 'techno', 'house'];

  // Parse `<div id="imagebox-item-..." class="mk-imagebox-item ...">` blocks in "Next gigs"
  const itemRegex =
    /<div[^>]*class=["'][^"']*mk-imagebox-item[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<\/div>\s*<\/div>\s*<\/div>/gi;

  let match: RegExpExecArray | null;
  while ((match = itemRegex.exec(stereorocksHtml)) !== null) {
    const block = match[1];
    const dateMatch = block.match(/<h5[^>]*>\s*(\d{4})\/(\d{2})\/(\d{2})\s*<\/h5>/i);
    if (!dateMatch) continue;

    const year = Number.parseInt(dateMatch[1], 10);
    const month = Number.parseInt(dateMatch[2], 10);
    const day = Number.parseInt(dateMatch[3], 10);
    const dateKey = `${dateMatch[1]}-${dateMatch[2]}-${dateMatch[3]}`;

    const kaMatch = kaByDate.get(dateKey);
    const startsAt = buildLocalIsoDateTime(
      year,
      month,
      day,
      kaMatch?.hour ?? 23,
      kaMatch?.minute ?? 59
    );
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const imgMatch = block.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    const hrefMatch = block.match(/<div[^>]*class=["'][^"']*item-button[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["'](https?:\/\/[^"']+)["']/i);
    const contentMatch = block.match(/<div[^>]*class=["'][^"']*item-content[^"']*["'][^>]*>([\s\S]*?)<\/div>/i);

    const rawLines = (contentMatch?.[1] ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/p>/gi, '\n')
      .replace(/<[^>]+>/g, '')
      .split(/\r?\n/)
      .map((line) => decodeHtmlEntities(line).replace(/\s+/g, ' ').trim())
      .filter(Boolean);

    if (rawLines.length === 0) continue;

    const headerLine = rawLines[0];
    const artistLines = rawLines
      .slice(1)
      .flatMap((line) => line.split(/\s+\+\s+|\s*,\s*/))
      .map((name) => smartCaseAllCaps(name.trim()))
      .filter((name) => name.length >= 2);

    const uniqueArtists: string[] = [];
    const seenNorm = new Set<string>();
    for (const name of artistLines) {
      const key = normalizeText(name);
      if (!key || seenNorm.has(key)) continue;
      seenNorm.add(key);
      uniqueArtists.push(name);
    }

    const lineupNames = uniqueArtists.length > 0 ? uniqueArtists : [headerLine];
    const lineup: EventLineupEntry[] = lineupNames.map((name, idx) => {
      const artistId = `a-live-${slugify(name) || 'stereorocks'}`;
      if (!artistsById.has(artistId)) {
        artistsById.set(artistId, {
          id: artistId,
          name,
          status: 'neutral',
          source: 'manual',
          tags: [...baseTags],
        });
      }
      return {
        artistId,
        artistName: name,
        role: idx === 0 ? 'headliner' : 'artist',
      };
    });

    const title =
      kaMatch?.title ||
      (uniqueArtists.length > 0
        ? `${headerLine}: ${uniqueArtists.join(' + ')}`
        : headerLine);

    seenDates.add(dateKey);
    events.push({
      id: `vn-stereorocks-${dateKey}`,
      title,
      kind: 'club',
      venueId: venue.id,
      startsAt,
      lineup,
      url: hrefMatch?.[1]?.trim() ?? kaMatch?.url ?? STEREOROCKS_URL,
      source: 'venues_json',
      soldOut: kaMatch?.soldOut || undefined,
      imageUrl: imgMatch?.[1]?.trim() ?? kaMatch?.imageUrl,
      inferredTags: [...baseTags],
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  // Add any Stereorocks nights listed on Kafe Antzokia agenda not yet shown on stereorocks.eus
  for (const row of kaRows) {
    if (seenDates.has(row.dateKey)) continue;
    const [y, m, d] = row.dateKey.split('-').map((n) => Number.parseInt(n, 10));
    const startsAt = buildLocalIsoDateTime(y, m, d, row.hour, row.minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const cleanedTitle = row.title.replace(/^stereorocks(?:\s+x\s+[^:]+)?\s*[:\-–]\s*/i, '').trim();
    const extracted = extractArtistAndSupports(cleanedTitle || row.title, {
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
          tags: [...baseTags],
        });
      }
    }

    events.push({
      id: `vn-stereorocks-${row.dateKey}`,
      title: row.title,
      kind: 'club',
      venueId: venue.id,
      startsAt,
      lineup: extracted.lineup,
      url: row.url ?? KAFE_ANTZOKIA_AGENDA_URL,
      source: 'venues_json',
      soldOut: row.soldOut || undefined,
      imageUrl: row.imageUrl,
      inferredTags: [...baseTags],
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: events.length > 0 ? [venue] : [],
    artists: Array.from(artistsById.values()),
  };
}

function resolveDantzVenue(venueLine: string): Venue {
  const parts = venueLine
    .split('·')
    .map((part) => part.trim())
    .filter(Boolean);
  const rawVenue = parts[0] || venueLine;
  const rawCity = parts[1];

  const norm = normalizeText(venueLine);
  if (norm.includes('miramon')) {
    return resolveVenue({ rawVenueName: 'Anfiteatro Miramón', municipality: 'Donostia' });
  }
  if (norm.includes('ciudadela')) {
    return {
      id: 'v-live-ciudadela-pamplona',
      name: 'Parque de la Ciudadela',
      city: 'Pamplona',
      country: 'España',
      lat: 42.8125,
      lng: -1.6495,
      followed: false,
    };
  }
  return resolveVenue({
    rawVenueName: rawVenue,
    municipality: rawCity,
  });
}

function parseDantzDateRange(rawDate: string): {
  startYear: number;
  startMonth: number;
  startDay: number;
  endYear?: number;
  endMonth?: number;
  endDay?: number;
} | null {
  const cleaned = rawDate.replace(/\s+/g, '').trim();
  // Range within same month: "8–10.4.27" or "3-4.9.27"
  const sameMonthRange = cleaned.match(/^(\d{1,2})[–\-](\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (sameMonthRange) {
    const year =
      sameMonthRange[4].length === 2
        ? 2000 + Number.parseInt(sameMonthRange[4], 10)
        : Number.parseInt(sameMonthRange[4], 10);
    const month = Number.parseInt(sameMonthRange[3], 10);
    return {
      startYear: year,
      startMonth: month,
      startDay: Number.parseInt(sameMonthRange[1], 10),
      endYear: year,
      endMonth: month,
      endDay: Number.parseInt(sameMonthRange[2], 10),
    };
  }
  // Cross-month range: "30.4–2.5.27"
  const crossMonthRange = cleaned.match(
    /^(\d{1,2})\.(\d{1,2})[–\-](\d{1,2})\.(\d{1,2})\.(\d{2,4})$/
  );
  if (crossMonthRange) {
    const year =
      crossMonthRange[5].length === 2
        ? 2000 + Number.parseInt(crossMonthRange[5], 10)
        : Number.parseInt(crossMonthRange[5], 10);
    return {
      startYear: year,
      startMonth: Number.parseInt(crossMonthRange[2], 10),
      startDay: Number.parseInt(crossMonthRange[1], 10),
      endYear: year,
      endMonth: Number.parseInt(crossMonthRange[4], 10),
      endDay: Number.parseInt(crossMonthRange[3], 10),
    };
  }
  // Single date: "12.6.27"
  const single = cleaned.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2,4})$/);
  if (single) {
    const year =
      single[3].length === 2
        ? 2000 + Number.parseInt(single[3], 10)
        : Number.parseInt(single[3], 10);
    return {
      startYear: year,
      startMonth: Number.parseInt(single[2], 10),
      startDay: Number.parseInt(single[1], 10),
    };
  }
  return null;
}

/**
 * Pure parser for the official Dantz Agenda (`https://dantz.eu/agenda`), automatically
 * capturing Dantz Point sessions, Dantz Festival, and Dantz Congress across Euskadi & Navarra.
 */
export function parseDantzAgendaHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const seenSlugs = new Set<string>();

  const cardRegex = /<a[^>]+href=["'](\/agenda\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let match: RegExpExecArray | null;

  while ((match = cardRegex.exec(html)) !== null) {
    const href = match[1].trim();
    const slug = href.replace(/^\/agenda\//, '').replace(/\/+$/, '');
    if (!slug || seenSlugs.has(slug)) continue;

    const inner = match[2];
    const titleMatch = inner.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const title = decodeHtmlEntities(
      (titleMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!title) continue;

    // Skip non-music conference entries unless explicitly Point or Festival
    const normTitle = normalizeText(title);
    if (normTitle.includes('congress') && !normTitle.includes('point') && !normTitle.includes('festival')) {
      continue;
    }

    const dateTextMatch = inner.match(/<p[^>]*font-bold[^>]*>([^<]+)<\/p>/i);
    if (!dateTextMatch) continue;
    const parsedRange = parseDantzDateRange(decodeHtmlEntities(dateTextMatch[1]));
    if (!parsedRange) continue;

    const timeMatch = inner.match(/<p[^>]*class=["'][^"']*text-dato[^"']*["'][^>]*>\s*(\d{1,2}):(\d{2})\s*<\/p>/i);
    const hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 17;
    const minute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 0;

    const startsAt = buildLocalIsoDateTime(
      parsedRange.startYear,
      parsedRange.startMonth,
      parsedRange.startDay,
      hour,
      minute
    );
    const endsAt =
      parsedRange.endYear && parsedRange.endMonth && parsedRange.endDay
        ? buildLocalIsoDateTime(
            parsedRange.endYear,
            parsedRange.endMonth,
            parsedRange.endDay,
            23,
            59
          )
        : undefined;

    if (!isUpcomingOrToday(endsAt ?? startsAt, now)) continue;

    const venueMatch = inner.match(/<p[^>]*class=["'][^"']*text-cuerpo[^"']*["'][^>]*>([\s\S]*?)<\/p>/i);
    const venueLine = decodeHtmlEntities(
      (venueMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    const venue = resolveDantzVenue(venueLine || 'Donostia');
    venuesById.set(venue.id, venue);

    const imgMatch = inner.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    const imageUrl = imgMatch?.[1]
      ? decodeHtmlEntities(imgMatch[1]).trim()
      : undefined;

    const kind: EventKind =
      endsAt || normTitle.includes('festival') ? 'festival' : 'club';
    const tags = ['electronic', 'club', 'techno', 'house', 'euskal-scene'];

    const artistId = `a-live-${slugify(title) || 'dantz'}`;
    if (!artistsById.has(artistId)) {
      artistsById.set(artistId, {
        id: artistId,
        name: title,
        status: 'neutral',
        source: 'manual',
        tags,
      });
    }

    seenSlugs.add(slug);
    events.push({
      id: `vn-dantz-${slug}`,
      title,
      kind,
      venueId: venue.id,
      startsAt,
      endsAt,
      lineup: [{ artistId, artistName: title, role: 'headliner' }],
      url: `https://dantz.eu${href}`,
      source: 'venues_json',
      imageUrl,
      inferredTags: tags,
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

export interface CachedLumiereEvent {
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM
  title: string;
  artists: string[];
  kind?: EventKind;
  tags?: string[];
  priceLabel?: string;
  soldOut?: boolean;
  url?: string;
}

export interface LumiereCacheFile {
  venue: 'Lumiere Bilbao';
  lastVerifiedAt: string | null;
  events: CachedLumiereEvent[];
}

export function mapLumiereCacheEvents(
  entries: CachedLumiereEvent[],
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({ rawVenueName: 'Lumiere', municipality: 'Bilbao' });
  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  for (const item of entries) {
    if (!item?.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
    const title = (item.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title) continue;

    const [y, m, d] = item.date.split('-').map((n) => Number.parseInt(n, 10));
    const timeMatch = (item.time ?? '').match(/^(\d{1,2}):(\d{2})$/);
    const hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 20;
    const minute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 15;
    const startsAt = buildLocalIsoDateTime(y, m, d, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const dedupKey = `${item.date}::${slugify(title)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const rawArtists = Array.isArray(item.artists)
      ? item.artists.map((a) => a.trim()).filter(Boolean)
      : [];
    const lineupNames = rawArtists.length > 0 ? rawArtists : [title];
    const tags = normalizeGenreTags(item.tags ?? [], { maxTags: 5 });

    const lineup: EventLineupEntry[] = lineupNames.map((name, idx) => {
      const artistId = `a-live-${slugify(name) || 'lumiere'}`;
      if (!artistsById.has(artistId)) {
        artistsById.set(artistId, {
          id: artistId,
          name,
          status: 'neutral',
          source: 'manual',
          tags: tags.slice(0, 4),
        });
      }
      return {
        artistId,
        artistName: name,
        role: idx === 0 ? 'headliner' : 'artist',
      };
    });

    const cleanUrl =
      item.url && /^https?:\/\/\S+$/i.test(item.url.trim())
        ? item.url.trim()
        : undefined;

    events.push({
      id: `vn-lumiere-${item.date}-${slugify(lineupNames[0]) || 'live'}`,
      title,
      kind: item.kind === 'club' ? 'club' : 'concert',
      venueId: venue.id,
      startsAt,
      lineup,
      url: cleanUrl,
      source: 'venues_json',
      priceLabel: item.priceLabel?.trim() || undefined,
      soldOut: item.soldOut || undefined,
      inferredTags: tags.length > 0 ? tags : undefined,
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: events.length > 0 ? [venue] : [],
    artists: Array.from(artistsById.values()),
  };
}

function readLumiereCache(cachePath: string): LumiereCacheFile {
  try {
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as LumiereCacheFile;
      if (parsed && Array.isArray(parsed.events)) {
        return parsed;
      }
    }
  } catch {
    // Fallback to empty cache
  }
  return {
    venue: 'Lumiere Bilbao',
    lastVerifiedAt: null,
    events: [],
  };
}

async function refreshLumiereViaGrounding(
  now: Date
): Promise<CachedLumiereEvent[]> {
  const todayKey = now.toISOString().slice(0, 10);
  const prompt = `Busca en Google los próximos conciertos en directo, sesiones de DJ y eventos musicales confirmados en el **Bar Lumière / Lumière Bilbao** (Erripa Kalea / Calle Ripa 3, Bilbao) a partir de hoy (${todayKey}) en plataformas como Entradium, Whan, Fourvenues, Ticketgate, Kulturklik, Humo Internacional o prensa local.

Devuelve ÚNICAMENTE un objeto JSON válido con este formato exacto (sin texto adicional):
{
  "events": [
    {
      "date": "YYYY-MM-DD",
      "time": "HH:MM",
      "title": "Nombre del concierto o sesión",
      "artists": ["Artista 1", "Artista 2"],
      "kind": "concert" | "club",
      "tags": ["post-punk", "soul", "electronic"],
      "priceLabel": "10 €",
      "soldOut": false,
      "url": "https://..."
    }
  ]
}

Reglas estrictas:
- Incluye SOLO eventos con fecha exacta confirmada >= ${todayKey}. Nunca inventes fechas ni artistas.
- Usa "club" para sesiones DJ/clubbing (soul, electrónica, disco) y "concert" para bandas/directos.
- En "url" pon el enlace real de venta o ficha si existe en los resultados; si no hay enlace directo fiable, omite el campo.
- Si no encuentras eventos confirmados nuevos, devuelve {"events": []}.`;

  const response = await generateGroundedJson<{ events?: CachedLumiereEvent[] }>(
    prompt,
    { timeoutMs: 25_000 }
  );
  if (!response || !Array.isArray(response.events)) {
    return [];
  }
  return response.events.filter(
    (e) =>
      e &&
      typeof e.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
      typeof e.title === 'string' &&
      e.title.trim().length >= 2
  );
}

export interface BasqueKeyVenuesProviderOptions {
  timeoutMs?: number;
  lumiereCachePath?: string;
  lumiereCacheTtlHours?: number;
  bilbaoClubsCachePath?: string;
  bilbaoClubsCacheTtlHours?: number;
  noizDaysAhead?: number;
  skipGrounding?: boolean;
  /**
   * Opt-in Gemini Search Grounding refresh for Lumiere & Bilbao clubs caches.
   * Defaults to `isVenueGroundingEnabled()` (`false` unless `GEMINI_ENABLE_VENUE_GROUNDING=1`),
   * because live structured sources (WHAN, Planomato, Fever, Noiz) already cover them
   * without consuming Gemini Search Grounding quota.
   */
  enableVenueGrounding?: boolean;
}

/**
 * Focused local extractors for key Basque electronic & clubbing venues:
 * 1. Stereorocks (Kafe Antzokia, Bilbao) via `stereorocks.eus` + `kafeantzokia.eus/es/agenda/`
 * 2. Dantz Point & Dantz Festival via `dantz.eu/agenda`
 * 3. Bar Lumière (Bilbao, Calle Ripa 3) via cached Gemini Google Search grounding (`data/lumiere-cache.json`)
 */
const NON_MUSIC_VENUE_EVENT_REGEX =
  /\b(?:pro\s*wrestling|wrestling|lucha\s+libre|mon[oó]logo|stand[\s-]?up|comedy|comedia|humorista|podcast|charla|hitzaldia|bertso(?:lari|ak|saio)?|antzerki|teatro|zine(?:ma)?|pelikula|cine|cineforum|ene\s+kantak|pablo\s+ibarburu|sergio\s+bezos|magia|circo|exposicion|exposici[oó]n)\b/i;

const LAST_TOUR_ALLOWED_CITIES: Record<
  string,
  { city: string; country: string; lat: number; lng: number }
> = {
  bilbao: { city: 'Bilbao', country: 'España', lat: 43.263, lng: -2.935 },
  barakaldo: { city: 'Barakaldo', country: 'España', lat: 43.2973, lng: -2.9896 },
  donostia: { city: 'Donostia', country: 'España', lat: 43.3183, lng: -1.9812 },
  'san sebastian': { city: 'Donostia', country: 'España', lat: 43.3183, lng: -1.9812 },
  'vitoria-gasteiz': { city: 'Vitoria-Gasteiz', country: 'España', lat: 42.8467, lng: -2.6716 },
  vitoria: { city: 'Vitoria-Gasteiz', country: 'España', lat: 42.8467, lng: -2.6716 },
  gasteiz: { city: 'Vitoria-Gasteiz', country: 'España', lat: 42.8467, lng: -2.6716 },
  pamplona: { city: 'Pamplona', country: 'España', lat: 42.8125, lng: -1.6458 },
  'pamplona-iruna': { city: 'Pamplona', country: 'España', lat: 42.8125, lng: -1.6458 },
  'iruna-pamplona': { city: 'Pamplona', country: 'España', lat: 42.8125, lng: -1.6458 },
  iruna: { city: 'Pamplona', country: 'España', lat: 42.8125, lng: -1.6458 },
  errenteria: { city: 'Errenteria', country: 'España', lat: 43.3125, lng: -1.9022 },
  bergara: { city: 'Bergara', country: 'España', lat: 43.118, lng: -2.4133 },
  villabona: { city: 'Villabona', country: 'España', lat: 43.1897, lng: -2.0528 },
  getxo: { city: 'Getxo', country: 'España', lat: 43.3569, lng: -3.0115 },
  durango: { city: 'Durango', country: 'España', lat: 43.1715, lng: -2.6331 },
  santander: { city: 'Santander', country: 'España', lat: 43.4623, lng: -3.8099 },
  madrid: { city: 'Madrid', country: 'España', lat: 40.4168, lng: -3.7038 },
  barcelona: { city: 'Barcelona', country: 'España', lat: 41.3874, lng: 2.1686 },
  valencia: { city: 'Valencia', country: 'España', lat: 39.4699, lng: -0.3763 },
  sevilla: { city: 'Sevilla', country: 'España', lat: 37.3891, lng: -5.9845 },
  malaga: { city: 'Málaga', country: 'España', lat: 36.7213, lng: -4.4214 },
  zaragoza: { city: 'Zaragoza', country: 'España', lat: 41.6488, lng: -0.8891 },
  lisboa: { city: 'Lisboa', country: 'Portugal', lat: 38.7223, lng: -9.1393 },
  oporto: { city: 'Oporto', country: 'Portugal', lat: 41.1579, lng: -8.6291 },
  porto: { city: 'Oporto', country: 'Portugal', lat: 41.1579, lng: -8.6291 },
  londres: { city: 'Londres', country: 'Reino Unido', lat: 51.5074, lng: -0.1278 },
  london: { city: 'Londres', country: 'Reino Unido', lat: 51.5074, lng: -0.1278 },
};

function parseKafeAntzokiaAgendaImagesByUrl(html: string): Map<string, string> {
  const imagesByUrl = new Map<string, string>();
  const trRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
  let match: RegExpExecArray | null;
  while ((match = trRegex.exec(html)) !== null) {
    const tr = match[1];
    const linkMatch = tr.match(
      /class=["'][^"']*zerrenda_izenburua[^"']*["'][^>]*>[\s\S]*?<a[^>]+href=["'](https?:\/\/[^"']+)["']/i
    );
    const imgMatch = tr.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    if (linkMatch?.[1] && imgMatch?.[1]) {
      imagesByUrl.set(linkMatch[1].trim(), imgMatch[1].trim());
    }
  }
  return imagesByUrl;
}

/**
 * Pure parser for Kafe Antzokia's full RSS agenda (`https://www.kafeantzokia.eus/es/agenda/feed/`),
 * emitting all upcoming concerts & club nights at Kafe Antzokia / Kutxa Beltza (excluding
 * Stereorocks rows, which are handled with richer DJ lineups by `parseStereorocksHtml`).
 */
export function parseKafeAntzokiaFeedXml(
  rssXml: string,
  agendaHtml?: string,
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: 'Kafe Antzokia',
    municipality: 'Bilbao',
  });
  const imagesByUrl = agendaHtml
    ? parseKafeAntzokiaAgendaImagesByUrl(agendaHtml)
    : new Map<string, string>();

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(rssXml)) !== null) {
    const block = match[1];
    const rawTitleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const linkMatch = block.match(/<link>([\s\S]*?)<\/link>/i);
    const descMatch = block.match(/<description>([\s\S]*?)<\/description>/i);
    const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);

    const rawTitle = decodeHtmlEntities(
      (rawTitleMatch?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle) continue;

    // Stereorocks nights are emitted separately under `v-stereorocks`
    if (/stereorocks/i.test(rawTitle)) continue;
    if (NON_MUSIC_VENUE_EVENT_REGEX.test(rawTitle)) continue;

    const descText = decodeHtmlEntities(
      (descMatch?.[1] ?? '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    );

    let year = 0;
    let month = 0;
    let day = 0;
    let hour = 21;
    let minute = 0;

    // Description format: `2026/12/28 - 8:30 pm` or `2027/01/15 - 21:30`
    const descDateMatch = descText.match(
      /(\d{4})\/(\d{1,2})\/(\d{1,2})(?:\s*[-–]\s*(\d{1,2}):(\d{2})\s*(am|pm)?)?/i
    );
    if (descDateMatch) {
      year = Number.parseInt(descDateMatch[1], 10);
      month = Number.parseInt(descDateMatch[2], 10);
      day = Number.parseInt(descDateMatch[3], 10);
      if (descDateMatch[4] && descDateMatch[5]) {
        hour = Number.parseInt(descDateMatch[4], 10);
        minute = Number.parseInt(descDateMatch[5], 10);
        const meridiem = descDateMatch[6]?.toLowerCase();
        if (meridiem === 'pm' && hour < 12) hour += 12;
        if (meridiem === 'am' && hour === 12) hour = 0;
      }
    } else if (pubDateMatch?.[1]) {
      const dt = new Date(pubDateMatch[1].trim());
      if (!Number.isNaN(dt.getTime())) {
        const parts = new Intl.DateTimeFormat('en-CA', {
          timeZone: 'Europe/Madrid',
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).formatToParts(dt);
        const partVal = (type: string) =>
          Number.parseInt(parts.find((p) => p.type === type)?.value ?? '', 10);
        const localY = partVal('year');
        const localM = partVal('month');
        const localD = partVal('day');
        const localH = partVal('hour');
        const localMin = partVal('minute');
        if (
          Number.isFinite(localY) &&
          Number.isFinite(localM) &&
          Number.isFinite(localD)
        ) {
          year = localY;
          month = localM;
          day = localD;
          hour = Number.isFinite(localH) ? localH % 24 : 21;
          minute = Number.isFinite(localMin) ? localMin : 0;
        }
      }
    }

    if (!year || !month || !day) continue;

    const startsAt = buildLocalIsoDateTime(year, month, day, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const soldOut = /agotad[oa]s?|sold\s*out|agortuta/i.test(rawTitle);
    const cleanTitle = rawTitle
      .replace(/\s*\(\s*en\s+la\s+sala\s+[^)]+\)/gi, '')
      .replace(/\s*\(\s*goiko\s+aretoan[^)]*\)/gi, '')
      .replace(/\s*\(\s*kutxa\s+beltza[^)]*\)/gi, '')
      .replace(/\s*\(\s*(?:entradas?\s+agotadas?|sarrerak\s+agortuta|sold\s*out)\s*\)/gi, '')
      .replace(/\s*\(\s*(?:bigarren|hirugarren|segunda|tercera)\s+(?:data|fecha)[^)]*\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();

    const displayTitle = smartCaseAllCaps(cleanTitle || rawTitle);
    const extracted = extractArtistAndSupports(displayTitle, {
      venueName: venue.name,
      municipality: venue.city,
    });
    if (extracted.lineup.length === 0) continue;

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(
      2,
      '0'
    )}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${slugify(extracted.title || displayTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    for (const entry of extracted.lineup) {
      const artistName = entry.artistName ?? extracted.artistName;
      if (!artistsById.has(entry.artistId)) {
        artistsById.set(entry.artistId, {
          id: entry.artistId,
          name: artistName,
          status: 'neutral',
          source: 'manual',
          tags: [],
        });
      }
    }

    const url = linkMatch?.[1]?.trim() || KAFE_ANTZOKIA_AGENDA_URL;
    const isClub =
      hour >= 23 ||
      hour <= 4 ||
      /\b(?:club|dj\s+set|party|fiesta|jaia|gabonzaharra|session)\b/i.test(
        rawTitle
      );

    events.push({
      id: `vn-kafe-antzokia-${dateKey}-${slugify(extracted.title || displayTitle).slice(0, 36)}`,
      title: extracted.title || displayTitle,
      kind: isClub ? 'club' : extracted.inferredKind,
      venueId: venue.id,
      startsAt,
      lineup: extracted.lineup,
      url,
      source: 'venues_json',
      soldOut: soldOut || undefined,
      imageUrl: imagesByUrl.get(url),
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: events.length > 0 ? [venue] : [],
    artists: Array.from(artistsById.values()),
  };
}

/**
 * Pure parser for Santana 27 (`https://www.santana27.com/conciertos/`).
 * Extracts concert title, exact date & showtime, price, poster image, and ticket page URL.
 */
export function parseSantana27Html(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: 'Santana 27',
    municipality: 'Bilbao',
  });

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  const liRegex = /<li[^>]*class=["'][^"']*\bs27-evento\b[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let match: RegExpExecArray | null;

  while ((match = liRegex.exec(html)) !== null) {
    const block = match[1];
    const titleLinkMatch = block.match(
      /<h4[^>]*class=["'][^"']*s27-evento__titulo[^"']*["'][^>]*>\s*<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
    );
    if (!titleLinkMatch) continue;

    const url = titleLinkMatch[1].trim();
    const rawTitle = decodeHtmlEntities(
      titleLinkMatch[2].replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle || NON_MUSIC_VENUE_EVENT_REGEX.test(rawTitle)) continue;

    const dateTextMatch = block.match(
      /class=["'][^"']*s27-evento__fecha-texto[^"']*["'][^>]*>([\s\S]*?)<\/p>/i
    );
    const dateText = decodeHtmlEntities(
      (dateTextMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    );
    const parsedDate = dateText.match(
      /(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\s+de\s+(\d{4})/i
    );
    if (!parsedDate) continue;

    const day = Number.parseInt(parsedDate[1], 10);
    const month = SPANISH_MONTHS_BY_NAME[parsedDate[2].toLowerCase()];
    const year = Number.parseInt(parsedDate[3], 10);
    if (!month || !day || !year) continue;

    const datosMatch = block.match(
      /class=["'][^"']*s27-evento__datos[^"']*["'][^>]*>([\s\S]*?)<\/p>/i
    );
    const datosText = decodeHtmlEntities(
      (datosMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    const showTimeMatch =
      datosText.match(/concierto\s*:\s*(\d{1,2}):(\d{2})/i) ??
      datosText.match(/apertura\s*:\s*(\d{1,2}):(\d{2})/i) ??
      datosText.match(/(\d{1,2}):(\d{2})\s*h/i);
    const hour = showTimeMatch ? Number.parseInt(showTimeMatch[1], 10) : 21;
    const minute = showTimeMatch ? Number.parseInt(showTimeMatch[2], 10) : 0;

    const startsAt = buildLocalIsoDateTime(year, month, day, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const soldOut = /agotad[oa]s?|sold\s*out|agortuta/i.test(
      `${rawTitle} ${datosText}`
    );
    const priceMatch = datosText.match(/(\d+(?:[.,]\d{1,2})?)\s*€/);
    const priceLabel = priceMatch
      ? `${priceMatch[1].replace('.', ',')} €`
      : /\bgratis|gratuita|libre\b/i.test(datosText)
      ? 'Gratis'
      : undefined;

    const imgMatch = block.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    const cleanTitle = smartCaseAllCaps(
      rawTitle
        .replace(/\s*\(\s*(?:entradas?\s+agotadas?|sold\s*out)\s*\)/gi, '')
        .trim()
    );
    const extracted = extractArtistAndSupports(cleanTitle, {
      venueName: venue.name,
      municipality: venue.city,
    });
    if (extracted.lineup.length === 0) continue;

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(
      2,
      '0'
    )}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${slugify(extracted.title || cleanTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    for (const entry of extracted.lineup) {
      const artistName = entry.artistName ?? extracted.artistName;
      if (!artistsById.has(entry.artistId)) {
        artistsById.set(entry.artistId, {
          id: entry.artistId,
          name: artistName,
          status: 'neutral',
          source: 'manual',
          tags: [],
        });
      }
    }

    const isClub =
      hour >= 23 ||
      hour <= 4 ||
      /\b(?:fever|club|dj|techno|reggaeton\s+party|fiesta)\b/i.test(rawTitle);

    events.push({
      id: `vn-santana27-${dateKey}-${slugify(extracted.title || cleanTitle).slice(0, 36)}`,
      title: extracted.title || cleanTitle,
      kind: isClub ? 'club' : extracted.inferredKind,
      venueId: venue.id,
      startsAt,
      lineup: extracted.lineup,
      url,
      source: 'venues_json',
      priceLabel,
      soldOut: soldOut || undefined,
      imageUrl: imgMatch?.[1]?.trim(),
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: events.length > 0 ? [venue] : [],
    artists: Array.from(artistsById.values()),
  };
}

/**
 * Pure parser for Last Tour's agenda (`https://lasttour.org/es/agenda/`), covering
 * major tours & arena/club shows across Euskadi, Navarra, Madrid, Barcelona, Lisbon,
 * Porto, and London.
 */
export function parseLastTourAgendaHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  const articleRegex =
    /<article[^>]*class=["'][^"']*\blist-item-event\b[^"']*["'][^>]*>([\s\S]*?)<\/article>/gi;
  let match: RegExpExecArray | null;

  while ((match = articleRegex.exec(html)) !== null) {
    const fullTag = match[0];
    const block = match[1];

    const cityAttrMatch =
      fullTag.match(/data-city-text=["']([^"']+)["']/i) ??
      block.match(/<span[^>]*class=["'][^"']*\bcity\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const rawCity = decodeHtmlEntities(
      (cityAttrMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawCity) continue;

    const cityInfo = LAST_TOUR_ALLOWED_CITIES[normalizeText(rawCity)];
    if (!cityInfo) continue;

    const nameMatches = [
      ...block.matchAll(/<h2[^>]*class=["'][^"']*\bname\b[^"']*["'][^>]*>([\s\S]*?)<\/h2>/gi),
    ];
    const rawTitle = decodeHtmlEntities(
      nameMatches
        .map((m) => m[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim())
        .filter(Boolean)
        .join(' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle || NON_MUSIC_VENUE_EVENT_REGEX.test(rawTitle)) continue;

    const dateSpanMatch = block.match(
      /<span[^>]*class=["'][^"']*\bdate\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const dateSpanText = decodeHtmlEntities(
      (dateSpanMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    let year = 0;
    let month = 0;
    let day = 0;
    const textDateMatch = dateSpanText.match(
      /(\d{1,2})\s+de\s+(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+de)?\s+(\d{4})/i
    );
    if (textDateMatch) {
      day = Number.parseInt(textDateMatch[1], 10);
      month = SPANISH_MONTHS_BY_NAME[textDateMatch[2].toLowerCase()];
      year = Number.parseInt(textDateMatch[3], 10);
    } else {
      const qsDateMatch = block.match(/[?&]date=(\d{2})-(\d{2})-(\d{4})/);
      if (qsDateMatch) {
        day = Number.parseInt(qsDateMatch[1], 10);
        month = Number.parseInt(qsDateMatch[2], 10);
        year = Number.parseInt(qsDateMatch[3], 10);
      }
    }
    if (!year || !month || !day) continue;

    const startsAt = buildLocalIsoDateTime(year, month, day, 21, 0);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const venueSpanMatch = block.match(
      /<span[^>]*class=["'][^"']*\bvenue\b[^"']*["'][^>]*>([\s\S]*?)<\/span>/i
    );
    const rawVenueName = decodeHtmlEntities(
      (venueSpanMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    const venue = resolveVenue({
      rawVenueName: rawVenueName || `${cityInfo.city} (Last Tour)`,
      municipality: cityInfo.city,
      lat: cityInfo.lat,
      lng: cityInfo.lng,
    });
    if (!venue.country || venue.country === 'España') {
      venue.country = cityInfo.country;
    }
    venuesById.set(venue.id, venue);

    const ticketLinkMatch =
      block.match(
        /<a[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*class=["'][^"']*purchase_url[^"']*["']/i
      ) ??
      block.match(
        /<a[^>]+class=["'][^"']*button[^"']*["'][^>]+href=["'](https?:\/\/[^"']+)["']/i
      );
    const infoLinkMatch = block.match(
      /<a[^>]+class=["'][^"']*link-outer[^"']*["'][^>]+href=["'](https?:\/\/[^"']+)["']/i
    );
    const url =
      (ticketLinkMatch?.[1] && ticketLinkMatch[1] !== '#'
        ? ticketLinkMatch[1].trim()
        : undefined) ??
      infoLinkMatch?.[1]?.trim() ??
      LAST_TOUR_AGENDA_URL;

    const imgMatch = block.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    const soldOut = /agotad[oa]s?|sold\s*out/i.test(block);

    const displayTitle = smartCaseAllCaps(rawTitle);
    const extracted = extractArtistAndSupports(displayTitle, {
      venueName: venue.name,
      municipality: venue.city,
    });
    if (extracted.lineup.length === 0) continue;

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(
      2,
      '0'
    )}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${venue.id}::${slugify(
      extracted.title || displayTitle
    )}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    for (const entry of extracted.lineup) {
      const artistName = entry.artistName ?? extracted.artistName;
      if (!artistsById.has(entry.artistId)) {
        artistsById.set(entry.artistId, {
          id: entry.artistId,
          name: artistName,
          status: 'neutral',
          source: 'manual',
          tags: [],
        });
      }
    }

    events.push({
      id: `vn-lasttour-${dateKey}-${slugify(venue.city)}-${slugify(
        extracted.title || displayTitle
      ).slice(0, 32)}`,
      title: extracted.title || displayTitle,
      kind: extracted.inferredKind,
      venueId: venue.id,
      startsAt,
      lineup: extracted.lineup,
      url,
      source: 'venues_json',
      soldOut: soldOut || undefined,
      imageUrl: imgMatch?.[1]?.trim(),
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

interface DabadabaSchemaEventItem {
  name?: string;
  url?: string;
  startDate?: string;
  endDate?: string;
  description?: string;
  image?: string | string[];
  eventStatus?: string;
  performer?: Array<{ name?: string }> | { name?: string };
}

interface DabadabaSchemaItemList {
  itemListElement?: Array<{
    item?: DabadabaSchemaEventItem;
  }>;
}

/**
 * Pure parser for Dabadaba Donostia (`https://dabadabass.com/events/page/N`),
 * reading its official `schema.org` JSON-LD `ItemList` with performers, exact
 * start times, prices, and posters.
 */
export function parseDabadabaEventsHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: 'Dabadaba',
    municipality: 'Donostia',
  });

  const scriptMatch =
    html.match(
      /<script[^>]*data-dabadaba-event-schema=["']1["'][^>]*>([\s\S]*?)<\/script>/i
    ) ??
    html.match(
      /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?"@type"\s*:\s*"ItemList"[\s\S]*?)<\/script>/i
    );
  if (!scriptMatch?.[1]) {
    return { events: [], venues: [], artists: [] };
  }

  let parsed: DabadabaSchemaItemList;
  try {
    parsed = JSON.parse(scriptMatch[1]) as DabadabaSchemaItemList;
  } catch {
    return { events: [], venues: [], artists: [] };
  }

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  for (const wrapper of parsed.itemListElement ?? []) {
    const item = wrapper?.item;
    if (!item?.name || !item?.startDate) continue;
    if (
      item.eventStatus &&
      /EventCancelled/i.test(item.eventStatus)
    ) {
      continue;
    }

    const rawTitle = decodeHtmlEntities(item.name).replace(/\s+/g, ' ').trim();
    if (!rawTitle || NON_MUSIC_VENUE_EVENT_REGEX.test(rawTitle)) continue;

    const startsAt = item.startDate.trim();
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const rawPerformers = Array.isArray(item.performer)
      ? item.performer
      : item.performer
      ? [item.performer]
      : [];

    const performerNames: string[] = [];
    const seenPerformer = new Set<string>();
    for (const p of rawPerformers) {
      const name = decodeHtmlEntities(p?.name ?? '').replace(/\s+/g, ' ').trim();
      const key = normalizeText(name);
      if (!name || !key || seenPerformer.has(key)) continue;
      seenPerformer.add(key);
      performerNames.push(smartCaseAllCaps(name));
    }

    let lineup: EventLineupEntry[];
    let inferredKind: EventKind = 'concert';
    if (performerNames.length > 0) {
      lineup = performerNames.map((name, idx) => {
        const artistId = `a-live-${slugify(name) || 'dabadaba'}`;
        if (!artistsById.has(artistId)) {
          artistsById.set(artistId, {
            id: artistId,
            name,
            status: 'neutral',
            source: 'manual',
            tags: [],
          });
        }
        return {
          artistId,
          artistName: name,
          role: idx === 0 ? 'headliner' : 'artist',
        };
      });
    } else {
      const extracted = extractArtistAndSupports(smartCaseAllCaps(rawTitle), {
        venueName: venue.name,
        municipality: venue.city,
      });
      if (extracted.lineup.length === 0) continue;
      lineup = extracted.lineup;
      inferredKind = extracted.inferredKind;
      for (const entry of lineup) {
        const name = entry.artistName ?? extracted.artistName;
        if (!artistsById.has(entry.artistId)) {
          artistsById.set(entry.artistId, {
            id: entry.artistId,
            name,
            status: 'neutral',
            source: 'manual',
            tags: [],
          });
        }
      }
    }

    const dateKey = startsAt.slice(0, 10);
    const dedupKey = `${dateKey}::${slugify(rawTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const hourMatch = startsAt.match(/T(\d{2}):/);
    const hour = hourMatch ? Number.parseInt(hourMatch[1], 10) : 21;
    const isClub =
      hour >= 23 ||
      hour <= 4 ||
      /\b(?:club|dj|techno|house|rave|electro|noche|gauean|party|fiesta)\b/i.test(
        rawTitle
      );

    const desc = decodeHtmlEntities(item.description ?? '');
    const priceMatch = desc.match(/(\d+(?:[.,]\d{1,2})?)\s*€/);
    const priceLabel = priceMatch
      ? `${priceMatch[1].replace('.', ',')} €`
      : /\bgratis|free|doan|libre\b/i.test(desc)
      ? 'Gratis'
      : undefined;
    const soldOut = /agotad[oa]s?|sold\s*out|agortuta/i.test(
      `${rawTitle} ${desc}`
    );

    const imageUrl =
      typeof item.image === 'string'
        ? item.image.trim()
        : Array.isArray(item.image) && typeof item.image[0] === 'string'
        ? item.image[0].trim()
        : undefined;

    events.push({
      id: `vn-dabadaba-${dateKey}-${slugify(rawTitle).slice(0, 36)}`,
      title: smartCaseAllCaps(rawTitle),
      kind: isClub ? 'club' : inferredKind,
      venueId: venue.id,
      startsAt,
      lineup,
      url: item.url?.trim() || DABADABA_EVENTS_URL,
      source: 'venues_json',
      priceLabel,
      soldOut: soldOut || undefined,
      imageUrl,
      venueName: venue.name,
      municipality: venue.city,
      venueLat: venue.lat,
      venueLng: venue.lng,
    });
  }

  return {
    events,
    venues: events.length > 0 ? [venue] : [],
    artists: Array.from(artistsById.values()),
  };
}

interface RawPrimaveraTourDate {
  date?: string;
  city?: string;
  venue?: string;
  state?: string;
  price?: number | null;
  currency?: string;
  posLink?: string | null;
}

interface RawPrimaveraTour {
  eventPageSlug?: string;
  artist?: { en?: string; es?: string; ca?: string; pt?: string } | string;
  image?: { en?: string; es?: string; ca?: string; pt?: string } | string;
  genres?: string[];
  dates?: RawPrimaveraTourDate[];
  priceFrom?: number | null;
  currency?: string;
}

function extractBalancedJsonObject(
  source: string,
  openBraceIdx: number
): string | null {
  if (openBraceIdx < 0 || source[openBraceIdx] !== '{') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = openBraceIdx; i < source.length; i += 1) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
    } else if (ch === '{') {
      depth += 1;
    } else if (ch === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openBraceIdx, i + 1);
      }
    }
  }
  return null;
}

/**
 * Pure parser for Primavera Tours (`https://www.primaverasound.com/es/tours`),
 * extracting its embedded `"toursFeed"` JSON payload with artist names, genres,
 * venues, prices, sold-out flags, posters, and direct ticket URLs.
 */
export function parsePrimaveraToursHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const markerIdx = html.indexOf('"toursFeed"');
  if (markerIdx < 0) return { events: [], venues: [], artists: [] };

  const openBraceIdx = html.indexOf('{', markerIdx + '"toursFeed"'.length);
  const rawJson = extractBalancedJsonObject(html, openBraceIdx);
  if (!rawJson) return { events: [], venues: [], artists: [] };

  let parsed: { tours?: RawPrimaveraTour[] };
  try {
    parsed = JSON.parse(rawJson) as { tours?: RawPrimaveraTour[] };
  } catch {
    return { events: [], venues: [], artists: [] };
  }

  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  for (const tour of parsed.tours ?? []) {
    const artistName =
      typeof tour.artist === 'string'
        ? tour.artist.trim()
        : (tour.artist?.es || tour.artist?.en || tour.artist?.ca || '').trim();
    if (!artistName) continue;

    const rawImage =
      typeof tour.image === 'string'
        ? tour.image.trim()
        : (tour.image?.es || tour.image?.en || tour.image?.ca || '').trim();
    const imageUrl =
      rawImage && /^https?:\/\//i.test(rawImage) ? rawImage : undefined;

    const tags = normalizeGenreTags(tour.genres ?? [], { maxTags: 5 });
    const displayArtist = smartCaseAllCaps(artistName);

    for (const d of tour.dates ?? []) {
      if (!d?.date || !/^\d{4}-\d{2}-\d{2}$/.test(d.date)) continue;
      const [y, m, day] = d.date.split('-').map((n) => Number.parseInt(n, 10));
      const startsAt = buildLocalIsoDateTime(y, m, day, 21, 0);
      if (!isUpcomingOrToday(startsAt, now)) continue;

      const rawCity = (d.city ?? '').trim();
      const cityInfo = LAST_TOUR_ALLOWED_CITIES[normalizeText(rawCity)];
      if (!cityInfo) continue;

      const rawVenue = (d.venue ?? '').trim();
      const venue = resolveVenue({
        rawVenueName: rawVenue || `${cityInfo.city} (Primavera Tours)`,
        municipality: cityInfo.city,
        lat: cityInfo.lat,
        lng: cityInfo.lng,
      });
      if (!venue.country || venue.country === 'España') {
        venue.country = cityInfo.country;
      }
      venuesById.set(venue.id, venue);

      const extracted = extractArtistAndSupports(displayArtist, {
        venueName: venue.name,
        municipality: venue.city,
      });
      if (extracted.lineup.length === 0) continue;

      const dedupKey = `${d.date}::${venue.id}::${slugify(displayArtist)}`;
      if (seenKeys.has(dedupKey)) continue;
      seenKeys.add(dedupKey);

      for (const entry of extracted.lineup) {
        const name = entry.artistName ?? extracted.artistName;
        if (!artistsById.has(entry.artistId)) {
          artistsById.set(entry.artistId, {
            id: entry.artistId,
            name,
            status: 'neutral',
            source: 'manual',
            tags: tags.slice(0, 4),
          });
        }
      }

      const soldOut = Boolean(d.state && /sold\s*out/i.test(d.state));
      const priceNum =
        typeof d.price === 'number' && d.price > 0
          ? d.price
          : typeof tour.priceFrom === 'number' && tour.priceFrom > 0
          ? tour.priceFrom
          : null;
      const currencySymbol =
        (d.currency ?? tour.currency ?? 'EUR').toUpperCase() === 'GBP'
          ? '£'
          : '€';
      const priceLabel = priceNum
        ? `${String(priceNum).replace('.', ',')} ${currencySymbol}`
        : undefined;

      const url =
        d.posLink && /^https?:\/\//i.test(d.posLink.trim())
          ? d.posLink.trim()
          : tour.eventPageSlug
          ? `https://www.primaverasound.com/es/tours/${tour.eventPageSlug}`
          : PRIMAVERA_TOURS_URL;

      events.push({
        id: `vn-primaveratours-${d.date}-${slugify(venue.city)}-${slugify(
          displayArtist
        ).slice(0, 32)}`,
        title: displayArtist,
        kind: extracted.inferredKind,
        venueId: venue.id,
        startsAt,
        lineup: extracted.lineup,
        url,
        source: 'venues_json',
        priceLabel,
        soldOut: soldOut || undefined,
        imageUrl,
        inferredTags: tags.length > 0 ? tags : undefined,
        venueName: venue.name,
        municipality: venue.city,
        venueLat: venue.lat,
        venueLng: venue.lng,
      });
    }
  }

  return {
    events,
    venues: Array.from(venuesById.values()),
    artists: Array.from(artistsById.values()),
  };
}

/**
 * Provider aggregating high-value Basque & Spanish live music venues/promoters:
 * 1. Stereorocks (`stereorocks.eus` + `kafeantzokia.eus/es/agenda/`)
 * 2. Kafe Antzokia full agenda (`kafeantzokia.eus/es/agenda/feed/`)
 * 3. Santana 27 (`santana27.com/conciertos/`)
 * 4. Dabadaba Donostia (`dabadabass.com/events/page/1..5`)
 * 5. Last Tour (`lasttour.org/es/agenda/`)
 * 6. Primavera Tours (`primaverasound.com/es/tours`)
 * 7. Dantz Point & Dantz Festival (`dantz.eu/agenda`)
 * 8. Bar Lumière Bilbao (`data/lumiere-cache.json`)
 */
interface FetchDiagnostic<T> {
  data: T | null;
  httpStatus?: number;
  wafBlocked?: boolean;
  error?: string;
  durationMs: number;
}

function detectWafChallenge(
  response: Response,
  bodySnippet: string
): { blocked: boolean; reason?: string } {
  const cfMitigated = response.headers.get('cf-mitigated');
  if (cfMitigated) {
    return { blocked: true, reason: `HTTP ${response.status} Cloudflare (${cfMitigated})` };
  }
  const wafAction = response.headers.get('x-amzn-waf-action');
  if (wafAction && /challenge|captcha/i.test(wafAction)) {
    return { blocked: true, reason: `HTTP ${response.status} AWS WAF (${wafAction})` };
  }
  const server = response.headers.get('server') ?? '';
  const ct = response.headers.get('content-type') ?? '';
  if (response.status === 202 && !bodySnippet.trim() && /text\/html/i.test(ct)) {
    return { blocked: true, reason: `HTTP 202 WAF challenge (${server || 'empty html'})` };
  }
  if (
    (response.status === 403 || response.status === 503) &&
    (/cloudflare/i.test(server) ||
      /just a moment|cf-browser-verification|challenges\.cloudflare\.com|attention required/i.test(
        bodySnippet
      ))
  ) {
    return {
      blocked: true,
      reason: `HTTP ${response.status} Cloudflare challenge`,
    };
  }
  return { blocked: false };
}

export class BasqueKeyVenuesProvider implements EventsProvider {
  readonly sourceId = 'venues_json' as const;
  private readonly timeoutMs: number;
  private readonly lumiereCachePath: string;
  private readonly lumiereCacheTtlMs: number;
  private readonly bilbaoClubsCachePath: string;
  private readonly bilbaoClubsCacheTtlMs: number;
  private readonly noizDaysAhead: number;
  private readonly skipGrounding: boolean;
  private readonly enableVenueGrounding: boolean;
  private lastSubSourceSummaries: SubSourceRunSummary[] = [];

  constructor(options?: BasqueKeyVenuesProviderOptions) {
    this.timeoutMs = options?.timeoutMs ?? 12_000;
    this.lumiereCachePath = options?.lumiereCachePath ?? DEFAULT_LUMIERE_CACHE_PATH;
    this.lumiereCacheTtlMs = (options?.lumiereCacheTtlHours ?? 336) * 60 * 60 * 1000;
    this.bilbaoClubsCachePath =
      options?.bilbaoClubsCachePath ?? DEFAULT_BILBAO_CLUBS_CACHE_PATH;
    this.bilbaoClubsCacheTtlMs =
      (options?.bilbaoClubsCacheTtlHours ?? 336) * 60 * 60 * 1000;
    this.noizDaysAhead = options?.noizDaysAhead ?? 21;
    this.skipGrounding = options?.skipGrounding ?? false;
    this.enableVenueGrounding =
      options?.enableVenueGrounding ?? isVenueGroundingEnabled();
  }

  getLastSubSourceSummaries(): SubSourceRunSummary[] {
    return [...this.lastSubSourceSummaries];
  }

  private async fetchHtmlWithDiag(url: string): Promise<FetchDiagnostic<string>> {
    const startedAt = Date.now();
    try {
      const response = await fetchWithRetry(url, {
        method: 'GET',
        headers: BROWSER_HEADERS,
        timeoutMs: this.timeoutMs,
        maxRetries: 1,
      });
      const text = await response.text().catch(() => '');
      const durationMs = Date.now() - startedAt;
      const waf = detectWafChallenge(response, text.slice(0, 2000));
      if (waf.blocked) {
        return {
          data: null,
          httpStatus: response.status,
          wafBlocked: true,
          error: waf.reason,
          durationMs,
        };
      }
      if (!response.ok) {
        return {
          data: null,
          httpStatus: response.status,
          error: `HTTP ${response.status}`,
          durationMs,
        };
      }
      return { data: text, httpStatus: response.status, durationMs };
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    }
  }

  private async fetchJsonWithDiag<T>(url: string): Promise<FetchDiagnostic<T>> {
    const startedAt = Date.now();
    try {
      const response = await fetchWithRetry(url, {
        method: 'GET',
        headers: {
          ...BROWSER_HEADERS,
          Accept: 'application/json',
        },
        timeoutMs: this.timeoutMs,
        maxRetries: 1,
      });
      const rawText = await response.text().catch(() => '');
      const durationMs = Date.now() - startedAt;
      const waf = detectWafChallenge(response, rawText.slice(0, 2000));
      if (waf.blocked) {
        return {
          data: null,
          httpStatus: response.status,
          wafBlocked: true,
          error: waf.reason,
          durationMs,
        };
      }
      if (!response.ok) {
        return {
          data: null,
          httpStatus: response.status,
          error: `HTTP ${response.status}`,
          durationMs,
        };
      }
      try {
        return {
          data: JSON.parse(rawText) as T,
          httpStatus: response.status,
          durationMs,
        };
      } catch {
        return {
          data: null,
          httpStatus: response.status,
          error: 'Invalid JSON response',
          durationMs,
        };
      }
    } catch (err) {
      return {
        data: null,
        error: err instanceof Error ? err.message : String(err),
        durationMs: Date.now() - startedAt,
      };
    }
  }

  private async loadBilbaoClubsEvents(now: Date): Promise<EventsProviderResult> {
    const cache = readBilbaoClubsCache(this.bilbaoClubsCachePath);
    const lastMs = cache.lastVerifiedAt ? Date.parse(cache.lastVerifiedAt) : Number.NaN;
    const isStale =
      Number.isNaN(lastMs) || now.getTime() - lastMs >= this.bilbaoClubsCacheTtlMs;

    let currentEvents = cache.events;

    if (
      isStale &&
      this.enableVenueGrounding &&
      !this.skipGrounding &&
      isSearchGroundingEnabled() &&
      !isSearchGroundingCircuitOpen() &&
      getGeminiApiKey()
    ) {
      try {
        const fresh = await refreshBilbaoClubsViaGrounding(now);
        if (fresh.length > 0 || cache.events.length === 0) {
          const mergedByKey = new Map<string, CachedBilbaoClubEvent>();
          for (const item of [...cache.events, ...fresh]) {
            if (!isUpcomingOrToday(`${item.date}T23:59:00+01:00`, now)) continue;
            mergedByKey.set(
              `${item.date}::${slugify(item.venueName)}::${slugify(item.title)}`,
              item
            );
          }
          currentEvents = Array.from(mergedByKey.values()).sort((a, b) =>
            a.date.localeCompare(b.date)
          );
          const nextCache: BilbaoClubsCacheFile = {
            lastVerifiedAt: now.toISOString(),
            events: currentEvents,
          };
          fs.mkdirSync(path.dirname(this.bilbaoClubsCachePath), { recursive: true });
          fs.writeFileSync(
            this.bilbaoClubsCachePath,
            `${JSON.stringify(nextCache, null, 2)}\n`,
            'utf8'
          );
          console.log(
            `[basque-venues] Grounding refreshed Bilbao clubs cache (${fresh.length} fresh, ${currentEvents.length} upcoming).`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[basque-venues] Bilbao clubs grounding skipped: ${msg}`);
      }
    }

    return mapBilbaoClubsCacheEvents(currentEvents, now);
  }

  private async loadLumiereEvents(now: Date): Promise<EventsProviderResult> {
    const cache = readLumiereCache(this.lumiereCachePath);
    const lastMs = cache.lastVerifiedAt ? Date.parse(cache.lastVerifiedAt) : Number.NaN;
    const isStale =
      Number.isNaN(lastMs) || now.getTime() - lastMs >= this.lumiereCacheTtlMs;

    let currentEvents = cache.events;

    if (
      isStale &&
      this.enableVenueGrounding &&
      !this.skipGrounding &&
      isSearchGroundingEnabled() &&
      !isSearchGroundingCircuitOpen() &&
      getGeminiApiKey()
    ) {
      try {
        const fresh = await refreshLumiereViaGrounding(now);
        if (fresh.length > 0 || cache.events.length === 0) {
          // Keep still-upcoming cached events merged with fresh grounded ones
          const mergedByKey = new Map<string, CachedLumiereEvent>();
          for (const item of [...cache.events, ...fresh]) {
            if (!isUpcomingOrToday(`${item.date}T23:59:00+01:00`, now)) continue;
            mergedByKey.set(`${item.date}::${slugify(item.title)}`, item);
          }
          currentEvents = Array.from(mergedByKey.values()).sort((a, b) =>
            a.date.localeCompare(b.date)
          );
          const nextCache: LumiereCacheFile = {
            venue: 'Lumiere Bilbao',
            lastVerifiedAt: now.toISOString(),
            events: currentEvents,
          };
          fs.mkdirSync(path.dirname(this.lumiereCachePath), { recursive: true });
          fs.writeFileSync(
            this.lumiereCachePath,
            `${JSON.stringify(nextCache, null, 2)}\n`,
            'utf8'
          );
          console.log(
            `[basque-venues] Grounding refreshed Lumiere cache (${fresh.length} fresh, ${currentEvents.length} upcoming).`
          );
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[basque-venues] Lumiere grounding skipped: ${msg}`);
      }
    }

    return mapLumiereCacheEvents(currentEvents, now);
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    const now = new Date();
    const allEvents: Event[] = [];
    const venuesById = new Map<string, Venue>();
    const artistsById = new Map<string, Artist>();
    const subSources: SubSourceRunSummary[] = [];

    const mergeResult = (res: EventsProviderResult) => {
      for (const venue of res.venues) venuesById.set(venue.id, venue);
      for (const artist of res.artists ?? []) {
        if (!artistsById.has(artist.id)) artistsById.set(artist.id, artist);
      }
      allEvents.push(...res.events);
    };

    const recordSubSource = (summary: SubSourceRunSummary) => {
      subSources.push(summary);
      if (summary.status === 'waf_blocked' || summary.status === 'error') {
        console.warn(
          `[basque-venues] Sub-source "${summary.id}" ${
            summary.status === 'waf_blocked' ? 'WAF-blocked' : 'failed'
          }: ${summary.detail ?? 'unknown'} (${summary.durationMs}ms)`
        );
      }
    };

    const recordSingleFetchSubSource = <T>(
      id: string,
      label: string,
      diag: FetchDiagnostic<T>,
      parse: (data: T) => EventsProviderResult
    ): void => {
      if (diag.data !== null) {
        const parsed = parse(diag.data);
        mergeResult(parsed);
        recordSubSource({
          id,
          label,
          status: parsed.events.length > 0 ? 'ok' : 'empty',
          events: parsed.events.length,
          durationMs: diag.durationMs,
          httpStatus: diag.httpStatus,
          detail: parsed.events.length === 0 ? 'HTTP 200 but 0 upcoming events parsed' : undefined,
        });
      } else {
        recordSubSource({
          id,
          label,
          status: diag.wafBlocked ? 'waf_blocked' : 'error',
          events: 0,
          durationMs: diag.durationMs,
          httpStatus: diag.httpStatus,
          detail: diag.error,
        });
      }
    };

    // 1. Stereorocks + Kafe Antzokia full agenda (RSS feed + page 1 thumbnails)
    const srDiag = await this.fetchHtmlWithDiag(STEREOROCKS_URL);
    await sleep(250);
    const kaDiag = await this.fetchHtmlWithDiag(KAFE_ANTZOKIA_AGENDA_URL);
    if (srDiag.data !== null || kaDiag.data !== null) {
      const srParsed = parseStereorocksHtml(
        srDiag.data ?? '',
        kaDiag.data ?? undefined,
        now
      );
      mergeResult(srParsed);
      recordSubSource({
        id: 'stereorocks',
        label: 'Stereorocks',
        status: srParsed.events.length > 0 ? 'ok' : 'empty',
        events: srParsed.events.length,
        durationMs: srDiag.durationMs,
        httpStatus: srDiag.httpStatus,
        detail: srDiag.data === null ? `stereorocks.eus failed (${srDiag.error}); used KA agenda` : undefined,
      });
    } else {
      recordSubSource({
        id: 'stereorocks',
        label: 'Stereorocks',
        status: srDiag.wafBlocked ? 'waf_blocked' : 'error',
        events: 0,
        durationMs: srDiag.durationMs,
        httpStatus: srDiag.httpStatus,
        detail: srDiag.error,
      });
    }
    await sleep(250);
    const kaFeedDiag = await this.fetchHtmlWithDiag(KAFE_ANTZOKIA_FEED_URL);
    recordSingleFetchSubSource('kafe_antzokia', 'Kafe Antzokia RSS', kaFeedDiag, (xml) =>
      parseKafeAntzokiaFeedXml(xml, kaDiag.data ?? undefined, now)
    );

    // 2. Santana 27 full concert agenda (Bilbao)
    await sleep(250);
    const santanaDiag = await this.fetchHtmlWithDiag(SANTANA27_CONCIERTOS_URL);
    recordSingleFetchSubSource('santana27', 'Santana 27', santanaDiag, (html) =>
      parseSantana27Html(html, now)
    );

    // 3. Dabadaba Donostia (paginated schema.org JSON-LD agenda, up to 5 pages)
    {
      const t0 = Date.now();
      let dabadabaEvents = 0;
      let firstFail: FetchDiagnostic<string> | null = null;
      for (let page = 1; page <= 5; page += 1) {
        await sleep(200);
        const url =
          page === 1
            ? DABADABA_EVENTS_URL
            : `${DABADABA_EVENTS_URL}/page/${page}`;
        const diag = await this.fetchHtmlWithDiag(url);
        if (diag.data === null) {
          if (page === 1) firstFail = diag;
          break;
        }
        const parsedPage = parseDabadabaEventsHtml(diag.data, now);
        if (parsedPage.events.length === 0) break;
        mergeResult(parsedPage);
        dabadabaEvents += parsedPage.events.length;
      }
      recordSubSource({
        id: 'dabadaba',
        label: 'Dabadaba Donostia',
        status:
          dabadabaEvents > 0
            ? 'ok'
            : firstFail
            ? firstFail.wafBlocked
              ? 'waf_blocked'
              : 'error'
            : 'empty',
        events: dabadabaEvents,
        durationMs: Date.now() - t0,
        httpStatus: firstFail?.httpStatus,
        detail: firstFail?.error,
      });
    }

    // 4. Last Tour agenda (Euskadi + Madrid/BCN/Lisbon/Porto/London tours)
    await sleep(250);
    const lastTourDiag = await this.fetchHtmlWithDiag(LAST_TOUR_AGENDA_URL);
    recordSingleFetchSubSource('last_tour', 'Last Tour', lastTourDiag, (html) =>
      parseLastTourAgendaHtml(html, now)
    );

    // 5. Primavera Tours (Spain / Bilbao / Madrid / Barcelona tours)
    await sleep(250);
    const primaveraDiag = await this.fetchHtmlWithDiag(PRIMAVERA_TOURS_URL);
    recordSingleFetchSubSource('primavera_tours', 'Primavera Tours', primaveraDiag, (html) =>
      parsePrimaveraToursHtml(html, now)
    );

    // 6. Dantz Agenda (Dantz Point + Dantz Festival)
    await sleep(250);
    const dantzDiag = await this.fetchHtmlWithDiag(DANTZ_AGENDA_URL);
    recordSingleFetchSubSource('dantz', 'Dantz Agenda', dantzDiag, (html) =>
      parseDantzAgendaHtml(html, now)
    );

    // 7. Bar Lumière Bilbao (curated cache + live WHAN public JSON:API for DJs & concerts)
    {
      const t0 = Date.now();
      const lumiereCached = await this.loadLumiereEvents(now);
      mergeResult(lumiereCached);
      recordSubSource({
        id: 'lumiere_cache',
        label: 'Lumiere Cache',
        status: lumiereCached.events.length > 0 ? 'ok' : 'empty',
        events: lumiereCached.events.length,
        durationMs: Date.now() - t0,
      });
    }
    await sleep(200);
    const whanDiag = await this.fetchJsonWithDiag<RawWhanClubPayload>(WHAN_LUMIERE_API_URL);
    recordSingleFetchSubSource('whan_lumiere', 'WHAN Lumiere', whanDiag, (payload) =>
      parseWhanClubEventsJson(
        payload,
        { venueName: 'Lumiere', municipality: 'Bilbao', clubSlug: 'lumiere' },
        now
      )
    );

    // 8. Planomato Bilbao club & underground venue pages (Lumière, Sala Sonora, Fever, Kremlin)
    {
      const t0 = Date.now();
      let pmEvents = 0;
      let pmFailures = 0;
      let lastErr: string | undefined;
      let wafBlocked = false;
      for (const target of PLANOMATO_BILBAO_VENUE_SLUGS) {
        await sleep(200);
        const diag = await this.fetchHtmlWithDiag(
          `https://www.planomato.com/es/bilbao/v/${target.slug}`
        );
        if (diag.data !== null) {
          const parsed = parsePlanomatoVenueHtml(
            diag.data,
            {
              venueName: target.venueName,
              municipality: target.municipality,
              defaultClub: target.defaultClub,
            },
            now
          );
          mergeResult(parsed);
          pmEvents += parsed.events.length;
        } else {
          pmFailures += 1;
          lastErr = diag.error;
          if (diag.wafBlocked) wafBlocked = true;
        }
      }
      recordSubSource({
        id: 'planomato',
        label: 'Planomato Bilbao',
        status:
          pmEvents > 0
            ? 'ok'
            : pmFailures === PLANOMATO_BILBAO_VENUE_SLUGS.length
            ? wafBlocked
              ? 'waf_blocked'
              : 'error'
            : 'empty',
        events: pmEvents,
        durationMs: Date.now() - t0,
        detail: pmFailures > 0 ? `${pmFailures}/${PLANOMATO_BILBAO_VENUE_SLUGS.length} slugs failed (${lastErr ?? 'error'})` : undefined,
      });
    }

    // 9. Fever Bilbao / Santana 27 Club (Sala Blue, Gold, Pink)
    await sleep(200);
    const feverDiag = await this.fetchHtmlWithDiag(FEVER_BILBAO_URL);
    recordSingleFetchSubSource('fever_bilbao', 'Fever Bilbao', feverDiag, (html) =>
      parseFeverBilbaoHtml(html, now)
    );

    // 10. Jimmy Jazz Gasteiz + JJ Klub DJ sessions (WordPress REST API)
    await sleep(200);
    const jimmyDiag = await this.fetchJsonWithDiag<RawJimmyJazzWpPost[]>(JIMMY_JAZZ_WP_API_URL);
    recordSingleFetchSubSource('jimmy_jazz', 'Jimmy Jazz WP', jimmyDiag, (posts) =>
      Array.isArray(posts)
        ? parseJimmyJazzWpPosts(posts, now)
        : { events: [], venues: [], artists: [] }
    );

    // 11. Zentral Pamplona + Zentral Club (Drupal Views paginated agenda)
    {
      const t0 = Date.now();
      let zentralEvents = 0;
      let firstFail: FetchDiagnostic<string> | null = null;
      for (let page = 0; page <= 3; page += 1) {
        await sleep(200);
        const url = page === 0 ? ZENTRAL_AGENDA_URL : `${ZENTRAL_AGENDA_URL}?page=${page}`;
        const diag = await this.fetchHtmlWithDiag(url);
        if (diag.data === null) {
          if (page === 0) firstFail = diag;
          break;
        }
        const parsedPage = parseZentralAgendaHtml(diag.data, now);
        if (parsedPage.events.length === 0) break;
        mergeResult(parsedPage);
        zentralEvents += parsedPage.events.length;
      }
      recordSubSource({
        id: 'zentral',
        label: 'Zentral Pamplona',
        status:
          zentralEvents > 0
            ? 'ok'
            : firstFail
            ? firstFail.wafBlocked
              ? 'waf_blocked'
              : 'error'
            : 'empty',
        events: zentralEvents,
        durationMs: Date.now() - t0,
        httpStatus: firstFail?.httpStatus,
        detail: firstFail?.error,
      });
    }

    // 12. Atabal Biarritz (Iparralde concerts & electronic nights)
    await sleep(200);
    const atabalDiag = await this.fetchHtmlWithDiag(ATABAL_CONCERTS_URL);
    recordSingleFetchSubSource('atabal', 'Atabal Biarritz', atabalDiag, (html) =>
      parseAtabalAgendaHtml(html, now)
    );

    // 13. Noiz Agenda Musika (underground Bizkaia/Euskadi — Pájaro Peligro, Kremlin, collectives)
    {
      const t0 = Date.now();
      let noizEvents = 0;
      let noizFailures = 0;
      let lastErr: string | undefined;
      for (let dayOffset = 0; dayOffset < this.noizDaysAhead; dayOffset += 1) {
        const dt = new Date(now.getTime() + dayOffset * 24 * 60 * 60 * 1000);
        const dateKey = dt.toISOString().slice(0, 10);
        await sleep(120);
        const diag = await this.fetchHtmlWithDiag(`${NOIZ_MUSIKA_BASE_URL}&d=${dateKey}`);
        if (diag.data !== null) {
          const parsed = parseNoizAgendaHtml(diag.data, now);
          mergeResult(parsed);
          noizEvents += parsed.events.length;
        } else {
          noizFailures += 1;
          lastErr = diag.error;
        }
      }
      recordSubSource({
        id: 'noiz',
        label: 'Noiz Agenda',
        status:
          noizEvents > 0
            ? 'ok'
            : noizFailures === this.noizDaysAhead
            ? 'error'
            : 'empty',
        events: noizEvents,
        durationMs: Date.now() - t0,
        detail: noizFailures > 0 ? `${noizFailures}/${this.noizDaysAhead} days failed (${lastErr ?? 'error'})` : undefined,
      });
    }

    // 14. Bilbao electronic & underground clubs cache (Sala Sonora, Pájaro Peligro, Kremlin)
    {
      const t0 = Date.now();
      const clubsCached = await this.loadBilbaoClubsEvents(now);
      mergeResult(clubsCached);
      recordSubSource({
        id: 'bilbao_clubs_cache',
        label: 'Bilbao Clubs Cache',
        status: clubsCached.events.length > 0 ? 'ok' : 'empty',
        events: clubsCached.events.length,
        durationMs: Date.now() - t0,
      });
    }

    this.lastSubSourceSummaries = subSources;

    const filteredEvents = filterEventsByQuery(allEvents, venuesById, query);
    return {
      events: filteredEvents,
      venues: Array.from(venuesById.values()),
      artists: Array.from(artistsById.values()),
    };
  }
}
