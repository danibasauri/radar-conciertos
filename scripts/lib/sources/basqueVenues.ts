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
  isSearchGroundingEnabled,
} from '../geminiGrounding';
import { fetchWithRetry, sleep } from '../http';
import { normalizeGenreTags } from './shared';

export const STEREOROCKS_URL = 'https://www.stereorocks.eus/';
export const KAFE_ANTZOKIA_AGENDA_URL = 'https://www.kafeantzokia.eus/es/agenda/';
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
  skipGrounding?: boolean;
}

/**
 * Focused local extractors for key Basque electronic & clubbing venues:
 * 1. Stereorocks (Kafe Antzokia, Bilbao) via `stereorocks.eus` + `kafeantzokia.eus/es/agenda/`
 * 2. Dantz Point & Dantz Festival via `dantz.eu/agenda`
 * 3. Bar Lumière (Bilbao, Calle Ripa 3) via cached Gemini Google Search grounding (`data/lumiere-cache.json`)
 */
export class BasqueKeyVenuesProvider implements EventsProvider {
  readonly sourceId = 'venues_json' as const;
  private readonly timeoutMs: number;
  private readonly lumiereCachePath: string;
  private readonly lumiereCacheTtlMs: number;
  private readonly skipGrounding: boolean;

  constructor(options?: BasqueKeyVenuesProviderOptions) {
    this.timeoutMs = options?.timeoutMs ?? 12_000;
    this.lumiereCachePath = options?.lumiereCachePath ?? DEFAULT_LUMIERE_CACHE_PATH;
    this.lumiereCacheTtlMs = (options?.lumiereCacheTtlHours ?? 72) * 60 * 60 * 1000;
    this.skipGrounding = options?.skipGrounding ?? false;
  }

  private async fetchHtml(url: string): Promise<string | null> {
    try {
      const response = await fetchWithRetry(url, {
        method: 'GET',
        headers: BROWSER_HEADERS,
        timeoutMs: this.timeoutMs,
        maxRetries: 1,
      });
      if (!response.ok) return null;
      return await response.text();
    } catch {
      return null;
    }
  }

  private async loadLumiereEvents(now: Date): Promise<EventsProviderResult> {
    const cache = readLumiereCache(this.lumiereCachePath);
    const lastMs = cache.lastVerifiedAt ? Date.parse(cache.lastVerifiedAt) : Number.NaN;
    const isStale =
      Number.isNaN(lastMs) || now.getTime() - lastMs >= this.lumiereCacheTtlMs;

    let currentEvents = cache.events;

    if (
      isStale &&
      !this.skipGrounding &&
      isSearchGroundingEnabled() &&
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
        }
      } catch {
        // Non-fatal: continue with cached Lumiere events
      }
    }

    return mapLumiereCacheEvents(currentEvents, now);
  }

  async fetchUpcomingEvents(query?: EventsQuery): Promise<EventsProviderResult> {
    const now = new Date();
    const allEvents: Event[] = [];
    const venuesById = new Map<string, Venue>();
    const artistsById = new Map<string, Artist>();

    const mergeResult = (res: EventsProviderResult) => {
      for (const venue of res.venues) venuesById.set(venue.id, venue);
      for (const artist of res.artists ?? []) {
        if (!artistsById.has(artist.id)) artistsById.set(artist.id, artist);
      }
      allEvents.push(...res.events);
    };

    // 1. Stereorocks (stereorocks.eus + Kafe Antzokia agenda cross-check)
    const srHtml = await this.fetchHtml(STEREOROCKS_URL);
    await sleep(250);
    const kaHtml = await this.fetchHtml(KAFE_ANTZOKIA_AGENDA_URL);
    if (srHtml || kaHtml) {
      mergeResult(parseStereorocksHtml(srHtml ?? '', kaHtml ?? undefined, now));
    }

    // 2. Dantz Agenda (Dantz Point + Dantz Festival)
    await sleep(250);
    const dantzHtml = await this.fetchHtml(DANTZ_AGENDA_URL);
    if (dantzHtml) {
      mergeResult(parseDantzAgendaHtml(dantzHtml, now));
    }

    // 3. Bar Lumière Bilbao (cached Gemini grounding)
    mergeResult(await this.loadLumiereEvents(now));

    const filteredEvents = filterEventsByQuery(allEvents, venuesById, query);
    return {
      events: filteredEvents,
      venues: Array.from(venuesById.values()),
      artists: Array.from(artistsById.values()),
    };
  }
}
