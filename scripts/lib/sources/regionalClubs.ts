import fs from 'node:fs';
import path from 'node:path';
import type { EventsProviderResult } from '../../../src/adapters/contracts';
import {
  buildLocalIsoDateTime,
  decodeHtmlEntities,
  extractArtistAndSupports,
  inferEventTags,
  isUpcomingOrToday,
  normalizeText,
  resolveVenue,
  slugify,
} from '../../../src/adapters/shared/normalization';
import type { Artist, Event, EventKind, EventLineupEntry, Venue } from '../../../src/types';
import { generateGroundedJson } from '../geminiGrounding';
import { NON_MUSIC_EVENT_REGEX, normalizeGenreTags } from './shared';

export const WHAN_LUMIERE_API_URL = 'https://app.whan.es/api/v1/public/club/lumiere';
export const PLANOMATO_BILBAO_VENUE_SLUGS: Array<{
  slug: string;
  venueName: string;
  municipality: string;
  defaultClub?: boolean;
}> = [
  { slug: 'lumiere', venueName: 'Lumiere', municipality: 'Bilbao' },
  { slug: 'sala-sonora', venueName: 'Sala Sonora', municipality: 'Erandio', defaultClub: true },
  { slug: 'fever-552', venueName: 'Santana 27', municipality: 'Bilbao' },
  { slug: 'kremlin-aretoa', venueName: 'Kremlin Aretoa', municipality: 'Bilbao' },
];
export const FEVER_BILBAO_URL = 'http://www.fever.es/';
export const JIMMY_JAZZ_WP_API_URL =
  'https://jimmyjazzgasteiz.com/wp-json/wp/v2/posts?categories=1336&per_page=100&_embed=wp:featuredmedia';
export const ZENTRAL_AGENDA_URL = 'https://www.zentralpamplona.com/es/agenda';
export const ATABAL_CONCERTS_URL = 'https://www.atabal-biarritz.fr/agenda/concerts/';
export const NOIZ_MUSIKA_BASE_URL = 'https://noizagenda.com/agenda?section=44';
export const DEFAULT_BILBAO_CLUBS_CACHE_PATH = path.resolve(
  process.cwd(),
  'data/bilbao-clubs-cache.json'
);

const SPANISH_MONTHS: Record<string, number> = {
  ene: 1,
  enero: 1,
  feb: 2,
  febrero: 2,
  mar: 3,
  marzo: 3,
  abr: 4,
  abril: 4,
  may: 5,
  mayo: 5,
  jun: 6,
  junio: 6,
  jul: 7,
  julio: 7,
  ago: 8,
  agosto: 8,
  sep: 9,
  sept: 9,
  set: 9,
  septiembre: 9,
  setiembre: 9,
  oct: 10,
  octubre: 10,
  nov: 11,
  noviembre: 11,
  dic: 12,
  diciembre: 12,
};

const NON_MUSIC_FILTER_REGEX = NON_MUSIC_EVENT_REGEX;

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

function inferYearForMonthDay(month: number, day: number, now: Date): number {
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();
  // If month/day is more than ~20 days in the past this calendar year, roll to next year.
  if (month < currentMonth || (month === currentMonth && day < currentDay - 20)) {
    return currentYear + 1;
  }
  return currentYear;
}

function formatEurPrice(amount: number): string {
  if (amount <= 0) return 'Gratis';
  return Number.isInteger(amount)
    ? `${amount} €`
    : `${amount.toFixed(2).replace('.', ',')} €`;
}

function buildLineupFromNames(
  names: string[],
  artistsById: Map<string, Artist>,
  tags: string[],
  fallbackSlug: string
): EventLineupEntry[] {
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const raw of names) {
    const cleaned = raw.replace(/\s+/g, ' ').trim();
    const key = normalizeText(cleaned);
    if (!cleaned || !key || seen.has(key)) continue;
    seen.add(key);
    unique.push(cleaned);
  }
  return unique.map((name, idx) => {
    const artistId = `a-live-${slugify(name) || fallbackSlug}`;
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
}

// ============================================================================
// 1. WHAN Public JSON:API (Lumière Bilbao DJs + Concerts)
// ============================================================================

export interface RawWhanClubEvent {
  type?: string;
  id?: string;
  attributes?: {
    name?: string;
    mainImage?: string | null;
    startDateTime?: string;
    endDateTime?: string;
    slug?: string;
    club?: {
      id?: string;
      name?: string;
      city?: string;
      mainImage?: string;
    };
    saleSummary?: {
      tickets?: {
        state?: string;
        fromPrice?: number | null;
        currency?: string | null;
        isFree?: boolean;
      };
    };
  };
}

export interface RawWhanClubPayload {
  data?: {
    id?: string;
    attributes?: {
      slug?: string;
      companyName?: string;
    };
  };
  included?: RawWhanClubEvent[];
}

function splitWhanDjNames(title: string, isClub: boolean): string[] {
  if (!isClub) {
    return [title];
  }
  // Handle "Curtis Club - Estrella Black" -> ["Estrella Black"]
  const cycleMatch = title.match(/^[^-–:]{2,40}\s+club\s*[-–:]\s*(.+)$/i);
  const working = cycleMatch ? cycleMatch[1].trim() : title;
  const parts = working
    .split(/\s*\+\s*|\s*,\s*|\s+b2b\s+|\s*&\s*/i)
    .map((p) => p.replace(/\s+/g, ' ').trim())
    .filter((p) => p.length >= 2);
  return parts.length > 0 ? parts : [title];
}

/**
 * Pure parser for WHAN's public club JSON:API (`https://app.whan.es/api/v1/public/club/lumiere`).
 * Captures BOTH weekly DJ sessions (`Nosoidj`, `Alva DJ`, `DJ Mediocre + Deu`, `Elosua + Deu`,
 * `Deu DJ`, `Curtis Club - Estrella Black`, `Bilbao United Soul`) and live concerts.
 */
export function parseWhanClubEventsJson(
  payload: RawWhanClubPayload,
  options: { venueName: string; municipality: string; clubSlug: string },
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: options.venueName,
    municipality: options.municipality,
  });

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenIds = new Set<string>();

  for (const item of payload.included ?? []) {
    if (item?.type && item.type !== 'club-events') continue;
    const attrs = item?.attributes;
    if (!attrs?.name || !attrs.startDateTime) continue;

    const title = decodeHtmlEntities(attrs.name).replace(/\s+/g, ' ').trim();
    if (!title || NON_MUSIC_FILTER_REGEX.test(title)) continue;

    const startsAt = attrs.startDateTime.trim();
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const startHourMatch = startsAt.match(/T(\d{2}):/);
    const startHour = startHourMatch ? Number.parseInt(startHourMatch[1], 10) : 21;
    const endHourMatch = (attrs.endDateTime ?? '').match(/T(\d{2}):/);
    const endHour = endHourMatch ? Number.parseInt(endHourMatch[1], 10) : null;

    const isClub =
      startHour >= 22 ||
      startHour <= 4 ||
      (endHour !== null && endHour >= 1 && endHour <= 7) ||
      /\b(?:dj|djs|nosoidj|club|soul|party|fiesta|session|sesi[oó]n|house|techno|disco|nochevieja|tardeo|vinyl|b2b|listening)\b/i.test(
        title
      );

    const inferredFromText = inferEventTags({ title, venueName: venue.name });
    const baseTags = isClub
      ? normalizeGenreTags(
          [
            ...inferredFromText,
            'club',
            /\bsoul\b/i.test(title) ? 'soul' : 'electronic',
            /\bsoul\b/i.test(title) ? 'funk' : 'disco',
          ],
          { maxTags: 5 }
        )
      : normalizeGenreTags(inferredFromText, { maxTags: 4 });

    const lineupNames = splitWhanDjNames(title, isClub);
    const lineup = buildLineupFromNames(lineupNames, artistsById, baseTags, 'lumiere');
    if (lineup.length === 0) continue;

    const eventId = item.id
      ? `vn-whan-${options.clubSlug}-${slugify(item.id)}`
      : `vn-whan-${options.clubSlug}-${startsAt.slice(0, 10)}-${slugify(title).slice(0, 32)}`;
    if (seenIds.has(eventId)) continue;
    seenIds.add(eventId);

    const tickets = attrs.saleSummary?.tickets;
    let priceLabel: string | undefined;
    if (tickets?.isFree) {
      priceLabel = 'Gratis';
    } else if (typeof tickets?.fromPrice === 'number' && tickets.fromPrice > 0) {
      priceLabel = formatEurPrice(tickets.fromPrice);
    }
    const soldOut = tickets?.state === 'sold_out' || undefined;

    const url = attrs.slug
      ? `https://app.whan.es/event/${attrs.slug}?ref=${encodeURIComponent(options.clubSlug)}`
      : `https://app.whan.es/${options.clubSlug}`;

    events.push({
      id: eventId,
      title,
      kind: isClub ? 'club' : 'concert',
      venueId: venue.id,
      startsAt,
      lineup,
      url,
      source: 'venues_json',
      priceLabel,
      soldOut,
      inferredTags: baseTags.length > 0 ? baseTags : undefined,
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

// ============================================================================
// 2. Planomato Bilbao Venue Pages (Lumière, Sala Sonora, Fever, Kremlin)
// ============================================================================

interface RawPlanomatoEvent {
  id?: number | string;
  name?: string;
  event_location?: string;
  event_date?: string;
  start_time?: string | null;
  summary?: string | null;
  link?: string | null;
  our_image_url?: string | null;
  activity_type?: number;
  friendly_url_path?: string | null;
  price?: string | null;
}

function extractBalancedJsonArray(source: string, openIdx: number): string | null {
  if (openIdx < 0 || source[openIdx] !== '[') return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = openIdx; i < source.length; i += 1) {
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
    } else if (ch === '[') {
      depth += 1;
    } else if (ch === ']') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(openIdx, i + 1);
      }
    }
  }
  return null;
}

function getMadridCalendarDate(isoUtc: string): { year: number; month: number; day: number } | null {
  const cleaned = isoUtc.replace(/^\$D/, '').trim();
  const dt = new Date(cleaned);
  if (Number.isNaN(dt.getTime())) return null;
  // Format in Europe/Madrid so "2026-12-31T23:00:00.000Z" becomes 2027-01-01 accurately
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Madrid',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(dt);
  const year = Number.parseInt(parts.find((p) => p.type === 'year')?.value ?? '', 10);
  const month = Number.parseInt(parts.find((p) => p.type === 'month')?.value ?? '', 10);
  const day = Number.parseInt(parts.find((p) => p.type === 'day')?.value ?? '', 10);
  if (!year || !month || !day) return null;
  return { year, month, day };
}

/**
 * Pure parser for Planomato venue pages (`https://www.planomato.com/es/bilbao/v/<slug>`),
 * reading the embedded Next.js RSC `lastEvents` JSON array.
 */
export function parsePlanomatoVenueHtml(
  html: string,
  fallback: { venueName: string; municipality: string; defaultClub?: boolean },
  now: Date = new Date()
): EventsProviderResult {
  let rawArrayText: string | null = null;
  const escapedMarker = '\\"lastEvents\\":';
  const unescapedMarker = '"lastEvents":';

  const escapedIdx = html.indexOf(escapedMarker);
  if (escapedIdx >= 0) {
    // Unescape inside a generous slice around the RSC payload chunk
    const slice = html.slice(escapedIdx, escapedIdx + 60_000);
    const unescaped = slice
      .replace(/\\\\/g, '\\')
      .replace(/\\"/g, '"')
      .replace(/\\u0026/gi, '&');
    const arrStart = unescaped.indexOf('[');
    rawArrayText = extractBalancedJsonArray(unescaped, arrStart);
  } else {
    const plainIdx = html.indexOf(unescapedMarker);
    if (plainIdx >= 0) {
      const arrStart = html.indexOf('[', plainIdx + unescapedMarker.length);
      rawArrayText = extractBalancedJsonArray(html, arrStart);
    }
  }

  if (!rawArrayText) {
    return { events: [], venues: [], artists: [] };
  }

  let items: RawPlanomatoEvent[];
  try {
    items = JSON.parse(rawArrayText) as RawPlanomatoEvent[];
  } catch {
    return { events: [], venues: [], artists: [] };
  }

  const venue = resolveVenue({
    rawVenueName: fallback.venueName,
    municipality: fallback.municipality,
  });

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  for (const item of items) {
    if (!item?.name || !item.event_date) continue;
    const rawTitle = decodeHtmlEntities(item.name).replace(/\s+/g, ' ').trim();
    const summary = decodeHtmlEntities(item.summary ?? '').replace(/\s+/g, ' ').trim();
    if (!rawTitle || NON_MUSIC_FILTER_REGEX.test(`${rawTitle} ${summary}`)) continue;

    const cal = getMadridCalendarDate(item.event_date);
    if (!cal) continue;

    const timeMatch = (item.start_time ?? '').match(/^(\d{1,2}):(\d{2})/);
    const hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : fallback.defaultClub ? 23 : 21;
    const minute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 0;

    const startsAt = buildLocalIsoDateTime(cal.year, cal.month, cal.day, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    // Clean trailing " - Sala Sonora" or " en Lumière" from Planomato titles
    const cleanTitle = rawTitle
      .replace(/\s*[-–]\s*(?:sala\s+sonora|lumi[eè]re(?:\s+bilbao)?|sala\s+fever(?:\s+blue)?|kremlin(?:\s+aretoa)?)\s*$/i, '')
      .trim() || rawTitle;

    const dateKey = `${String(cal.year).padStart(4, '0')}-${String(cal.month).padStart(2, '0')}-${String(cal.day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${slugify(cleanTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const isClub =
      Boolean(fallback.defaultClub) ||
      item.activity_type === 31 ||
      hour >= 22 ||
      hour <= 4 ||
      /\b(?:dj|club|techno|house|rave|party|fiesta|listening|soul|sesi[oó]n|session)\b/i.test(
        `${cleanTitle} ${summary}`
      );

    const textTags = inferEventTags({
      title: cleanTitle,
      description: summary,
      venueName: venue.name,
    });
    const planomatoHaystack = `${cleanTitle} ${summary}`;
    const hasUrbanCommercialCue =
      textTags.includes('reggaeton') ||
      /\b(?:perreo|regga?eton|reguet[oó]n|dembow|pachang|petardeo|comercial|hits|latino|bachata|twerk)\b/i.test(
        planomatoHaystack
      );
    const hasExplicitElectronicCue =
      textTags.includes('electrónica') ||
      /\b(?:hard\s*-?\s*techno|techno|house|tech\s*-?\s*house|electr[oó]nic[ao]?|underground|rave|acid|trance|dnb|drum\s*&\s*bass|breakbeat|synth|modular)\b/i.test(
        planomatoHaystack
      );
    const hasLiveBandCue = textTags.some((t) =>
      ['rock', 'metal', 'punk', 'rap', 'indie', 'pop', 'folk', 'jazz', 'blues', 'flamenco', 'cantautor', 'reggae'].includes(t)
    );
    const isSantanaFeverVenue = /\b(?:santana|fever)\b/i.test(venue.name);
    const shouldTagElectronic =
      isClub &&
      !hasUrbanCommercialCue &&
      !hasLiveBandCue &&
      (hasExplicitElectronicCue || (Boolean(fallback.defaultClub) && !isSantanaFeverVenue));

    const tags = isClub
      ? normalizeGenreTags(
          [
            ...textTags,
            ...(hasUrbanCommercialCue ? ['reggaeton'] : []),
            ...(shouldTagElectronic ? ['electronic'] : []),
            'club',
          ],
          { maxTags: 5 }
        )
      : normalizeGenreTags(textTags, { maxTags: 4 });

    const extracted = extractArtistAndSupports(cleanTitle, {
      venueName: venue.name,
      municipality: venue.city,
    });
    const lineup =
      extracted.lineup.length > 0
        ? extracted.lineup.map((entry) => {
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
            return entry;
          })
        : buildLineupFromNames([cleanTitle], artistsById, tags, 'planomato');

    const url =
      item.link && /^https?:\/\/\S+$/i.test(item.link.trim())
        ? item.link.trim()
        : item.friendly_url_path
        ? `https://www.planomato.com/es/bilbao/p/${item.friendly_url_path}`
        : undefined;
    const imageUrl =
      item.our_image_url && /^https?:\/\/\S+$/i.test(item.our_image_url.trim())
        ? item.our_image_url.trim()
        : undefined;
    const priceLabel =
      item.price && /^free$/i.test(item.price.trim()) ? 'Gratis' : undefined;

    events.push({
      id: `vn-planomato-${item.id ?? `${dateKey}-${slugify(cleanTitle).slice(0, 28)}`}`,
      title: extracted.title || cleanTitle,
      kind: isClub ? 'club' : extracted.inferredKind,
      venueId: venue.id,
      startsAt,
      lineup,
      url,
      source: 'venues_json',
      priceLabel,
      imageUrl,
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

// ============================================================================
// 3. Fever Bilbao / Santana 27 Club (`http://www.fever.es/`)
// ============================================================================

/**
 * Pure parser for Fever Bilbao (`http://www.fever.es/`), capturing Sala Blue,
 * Sala Gold, Sala Pink, and multi-room club nights at the Santana 27 complex.
 */
export function parseFeverBilbaoHtml(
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

  // Restrict parsing to the club section (before the "Conciertos" tab on fever.es)
  const conciertosIdx = html.search(/<span[^>]*>\s*Conciertos\s*<\/span>/i);
  const clubHtml = conciertosIdx > 0 ? html.slice(0, conciertosIdx) : html;

  // Each Fever block starts with `<a href="..." target="_top"><img ...></a><strong style="color: #e60003;">V28 ENERO</strong><br /><strong>TITLE</strong>`
  const blockRegex =
    /<a[^>]+href=["']([^"']+)["'][^>]*>\s*<img[^>]+src=["']([^"']+)["'][^>]*>\s*<\/a>\s*<strong[^>]*>\s*[LMXJVSD]\s*(\d{1,2})\s+([A-ZÁÉÍÓÚÑ]+)\s*<\/strong>\s*<br\s*\/?>\s*<strong[^>]*>([\s\S]*?)<\/strong>([\s\S]*?)(?=<a[^>]+href=["'][^"']+["'][^>]*>\s*<img[^>]+src=["']\/images\/|<\/article>)/gi;

  let match: RegExpExecArray | null;
  while ((match = blockRegex.exec(clubHtml)) !== null) {
    const rawUrl = decodeHtmlEntities(match[1]).trim();
    const rawImg = match[2].trim();
    let day = Number.parseInt(match[3], 10);
    const monthName = normalizeText(decodeHtmlEntities(match[4]));
    let month = SPANISH_MONTHS[monthName];
    const rawTitle = decodeHtmlEntities(match[5].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();
    const detailsHtml = match[6];
    const detailsText = decodeHtmlEntities(detailsHtml.replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();

    if (!rawTitle || !month || !day) continue;
    if (NON_MUSIC_FILTER_REGEX.test(rawTitle)) continue;

    // Resolve exact date/year from opening text ("01.01. 2027") or Fourvenues slug ("-29-01-2027-")
    let year = inferYearForMonthDay(month, day, now);
    const explicitDotDate = detailsText.match(/(\d{1,2})\.(\d{1,2})\.\s*(20\d{2})/);
    const urlDateMatch = rawUrl.match(/[-/](\d{2})-(\d{2})-(20\d{2})/);
    if (explicitDotDate) {
      day = Number.parseInt(explicitDotDate[1], 10);
      month = Number.parseInt(explicitDotDate[2], 10);
      year = Number.parseInt(explicitDotDate[3], 10);
    } else if (urlDateMatch) {
      const uDay = Number.parseInt(urlDateMatch[1], 10);
      const uMonth = Number.parseInt(urlDateMatch[2], 10);
      const uYear = Number.parseInt(urlDateMatch[3], 10);
      if (uMonth === month && Math.abs(uDay - day) <= 2) {
        day = uDay;
        year = uYear;
      }
    }

    const timeMatch = detailsText.match(/apertura\s*:\s*(\d{1,2}):(\d{2})/i);
    const hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 23;
    const minute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 59;

    const startsAt = buildLocalIsoDateTime(year, month, day, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const displayTitle = smartCaseAllCaps(rawTitle);
    const roomMatch = detailsText.match(/\b(Sala\s+(?:Blue|Gold|Pink|Black)|Todas\s+las\s+salas)\b/i);
    const fullTitle =
      roomMatch && !normalizeText(displayTitle).includes('fever')
        ? `Fever (${roomMatch[1]}): ${displayTitle}`
        : displayTitle;

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${slugify(displayTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const priceMatch = detailsText.match(/(\d+(?:[.,]\d{1,2})?)\s*€/);
    const priceLabel = priceMatch
      ? `${priceMatch[1].replace('.', ',')} €`
      : undefined;

    const rawImageUrl = rawImg.startsWith('http://www.fever.es/')
      ? `https://www.fever.es/${rawImg.slice('http://www.fever.es/'.length)}`
      : rawImg.startsWith('http')
      ? rawImg
      : rawImg.startsWith('/')
      ? `https://www.fever.es${rawImg}`
      : undefined;
    const imageUrl = rawImageUrl ? encodeURI(rawImageUrl) : undefined;
    const url = /^https?:\/\/\S+$/i.test(rawUrl) ? rawUrl : FEVER_BILBAO_URL;

    const feverHaystack = `${displayTitle} ${roomMatch?.[1] ?? ''} ${rawUrl} ${detailsText}`;
    const inferredFeverTags = inferEventTags({
      title: `${displayTitle} ${rawUrl}`,
      description: detailsText,
    });
    const isUrbanCommercialFever =
      inferredFeverTags.includes('reggaeton') ||
      /\b(?:perreo|regga?eton|reguet[oó]n|dembow|neoperreo|urbano|pachang|petardeo|comercial|hits|latino|bachata|twerk|sala\s+(?:gold|pink)|gold\s+fever|pink\s+fever)\b/i.test(
        feverHaystack
      );
    const isExplicitElectronicFever =
      inferredFeverTags.includes('electrónica') ||
      /\b(?:hard\s*-?\s*techno|techno|house|tech\s*-?\s*house|electr[oó]nic[ao]?|underground|rave|acid|trance|dnb|drum\s*&\s*bass|breakbeat|rada|radaя|alarma|guc|sala\s+blue|blue\s+fever)\b/i.test(
        feverHaystack
      );
    const isTechnoFever =
      /\b(?:hard\s*-?\s*techno|techno|underground|rave|acid|rada|radaя|alarma|guc|sala\s+blue|blue\s+fever)\b/i.test(
        feverHaystack
      );

    // Never blindly tag multi-room / commercial Fever sessions (e.g. "FEVER", Perreo, Carnaval,
    // Sala Gold/Pink) as electronic/house — only attach electronic/techno/house when the session
    // or room (e.g. Sala Blue / GUC / Radaя) explicitly signals electronic club programming.
    const rawFeverTags = isExplicitElectronicFever
      ? [
          ...inferredFeverTags,
          'electronic',
          'club',
          isTechnoFever ? 'techno' : 'house',
        ]
      : isUrbanCommercialFever
      ? [...inferredFeverTags, 'reggaeton', 'club']
      : [
          ...inferredFeverTags.filter(
            (t) => t !== 'electrónica' && t !== 'electronic'
          ),
          'club',
        ];

    const tags = normalizeGenreTags(rawFeverTags, { maxTags: 5 });

    const lineup = buildLineupFromNames([displayTitle], artistsById, tags, 'fever');
    events.push({
      id: `vn-fever-${dateKey}-${slugify(displayTitle).slice(0, 32)}`,
      title: fullTitle,
      kind: 'club',
      venueId: venue.id,
      startsAt,
      lineup,
      url,
      source: 'venues_json',
      priceLabel,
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
    venues: events.length > 0 ? [venue] : [],
    artists: Array.from(artistsById.values()),
  };
}

// ============================================================================
// 4. Jimmy Jazz Gasteiz + JJ Klub WordPress REST API
// ============================================================================

export interface RawJimmyJazzWpPost {
  id?: number;
  date?: string;
  link?: string;
  categories?: number[];
  title?: { rendered?: string };
  excerpt?: { rendered?: string };
  _embedded?: {
    'wp:featuredmedia'?: Array<{ source_url?: string }>;
  };
}

const JIMMY_JAZZ_DJS_CATEGORY_ID = 5;

/**
 * Pure parser for Jimmy Jazz Gasteiz's WordPress REST API (`categories=1336`),
 * capturing BOTH concerts (`category 30`) and **JJ Klub DJ nights** (`category 5`).
 */
export function parseJimmyJazzWpPosts(
  posts: RawJimmyJazzWpPost[],
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: 'Jimmy Jazz Gasteiz',
    municipality: 'Vitoria-Gasteiz',
  });

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  for (const post of posts) {
    const rawTitle = decodeHtmlEntities(
      (post.title?.rendered ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle || NON_MUSIC_FILTER_REGEX.test(rawTitle)) continue;

    const rawExcerpt = decodeHtmlEntities(
      (post.excerpt?.rendered ?? '')
        .replace(/<br\s*\/?>/gi, '\n')
        .replace(/<\/p>/gi, '\n')
        .replace(/<[^>]+>/g, ' ')
    );
    const flatExcerpt = rawExcerpt.replace(/\s+/g, ' ').trim();

    // Parse Spanish date from excerpt: "Jueves 31 Diciembre", "Sábado 2 Enero", "Viernes 8 Enero 2027"
    const dateMatch = flatExcerpt.match(
      /(?:lunes|martes|mi[eé]rcoles|jueves|viernes|s[aá]bado|domingo)\s+(\d{1,2})\s+(?:de\s+)?(enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)(?:\s+(?:de\s+)?(20\d{2}))?/i
    );
    if (!dateMatch) continue;

    const day = Number.parseInt(dateMatch[1], 10);
    const month = SPANISH_MONTHS[normalizeText(dateMatch[2])];
    if (!month || day < 1 || day > 31) continue;

    const imageUrl = post._embedded?.['wp:featuredmedia']?.[0]?.source_url?.trim();
    const filename = imageUrl ? imageUrl.split('/').pop() ?? '' : '';
    const imgYearMatch = filename.match(/(?:^|[^0-9])(202[6-9]|203\d)(?:$|[^0-9])/);
    let year = dateMatch[3]
      ? Number.parseInt(dateMatch[3], 10)
      : inferYearForMonthDay(month, day, now);
    if (!dateMatch[3] && imgYearMatch) {
      const candidateYear = Number.parseInt(imgYearMatch[1], 10);
      if (
        isUpcomingOrToday(
          buildLocalIsoDateTime(candidateYear, month, day, 23, 59),
          now
        )
      ) {
        year = candidateYear;
      }
    }

    const cats = new Set(post.categories ?? []);
    const isClub =
      cats.has(JIMMY_JAZZ_DJS_CATEGORY_ID) ||
      /^>\s*/.test(rawTitle) ||
      /\b(?:klub|dj\s+set|all\s+night\s+long|noche\s+vieja|noche\s+de\s+reyes)\b/i.test(
        `${rawTitle} ${flatExcerpt}`
      );

    const startsAt = buildLocalIsoDateTime(year, month, day, isClub ? 1 : 21, 0);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    // Extract lineup from title + excerpt (JJ Klub lists DJs prefixed with `>`)
    const excerptWithoutDate = flatExcerpt
      .replace(dateMatch[0], '')
      .replace(/\ball\s+night\s+long\b/gi, '')
      .trim();

    const cleanedTitle = rawTitle.replace(/^>\s*/, '').trim();
    let lineupNames: string[] = [];
    if (isClub) {
      const djMatches = [...`${rawTitle} ${excerptWithoutDate}`.matchAll(/>\s*([^>+]+)/g)]
        .map((m) => smartCaseAllCaps(m[1].replace(/\s+/g, ' ').trim()))
        .filter((name) => name.length >= 2 && !/^(?:jimmy\s+jazz\s+klub|all\s+night\s+long)$/i.test(name));
      lineupNames = djMatches.length > 0 ? djMatches : [smartCaseAllCaps(cleanedTitle)];
    } else {
      const combined = excerptWithoutDate.startsWith('+')
        ? `${cleanedTitle} ${excerptWithoutDate}`
        : cleanedTitle;
      const extracted = extractArtistAndSupports(smartCaseAllCaps(combined), {
        venueName: venue.name,
        municipality: venue.city,
      });
      lineupNames = extracted.lineup.map((l) => l.artistName ?? extracted.artistName);
    }

    if (lineupNames.length === 0) continue;

    const clubTags = ['electronic', 'club', 'techno', 'house', 'euskal-scene'];
    const tags = isClub
      ? clubTags
      : normalizeGenreTags(inferEventTags({ title: cleanedTitle, description: flatExcerpt }), {
          maxTags: 4,
        });
    const lineup = buildLineupFromNames(lineupNames, artistsById, tags, 'jimmy-jazz');

    const title =
      isClub &&
      /^(?:jimmy\s+jazz\s+klub|noche\s+vieja|noche\s+de\s+reyes)$/i.test(cleanedTitle) &&
      lineupNames.length > 0
        ? `${cleanedTitle}: ${lineupNames.join(' + ')}`
        : smartCaseAllCaps(cleanedTitle);

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${isClub ? 'club' : 'live'}::${slugify(title)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const soldOut =
      /agortuta|agotad[oa]s?|sold[\s_-]*out/i.test(
        `${rawTitle} ${flatExcerpt} ${imageUrl ?? ''}`
      ) || undefined;

    events.push({
      id: `vn-jimmyjazz-${post.id ?? `${dateKey}-${slugify(title).slice(0, 28)}`}`,
      title,
      kind: isClub ? 'club' : 'concert',
      venueId: venue.id,
      startsAt,
      lineup,
      url: post.link?.trim() || 'https://jimmyjazzgasteiz.com/agenda-conciertos-jimmy-jazz-vitoria-gasteiz/',
      source: 'venues_json',
      soldOut,
      imageUrl: imageUrl && /^https?:\/\//i.test(imageUrl) ? imageUrl : undefined,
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

// ============================================================================
// 5. Zentral Pamplona + Zentral Club (`https://www.zentralpamplona.com/es/agenda`)
// ============================================================================

/**
 * Pure parser for Zentral Pamplona's Drupal Views agenda (`https://www.zentralpamplona.com/es/agenda`),
 * capturing both concerts and **Zentral Club** nights in Pamplona/Iruña.
 */
export function parseZentralAgendaHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: 'Zentral Pamplona',
    municipality: 'Pamplona',
  });

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  const cardRegex =
    /<div class="col col-xs-12[^"]*">([\s\S]*?)<div class="views-field views-field-edit-node">/gi;
  let match: RegExpExecArray | null;

  while ((match = cardRegex.exec(html)) !== null) {
    const block = match[1];

    const titleLinkMatch = block.match(
      /views-field-title[\s\S]*?<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
    );
    if (!titleLinkMatch) continue;

    const eventPath = titleLinkMatch[1].trim();
    const rawTitle = decodeHtmlEntities(
      titleLinkMatch[2].replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();
    if (!rawTitle || NON_MUSIC_FILTER_REGEX.test(rawTitle)) continue;

    const dateBlockMatch = block.match(
      /views-field-field-fecha-evento-1[\s\S]*?<div class="field-content">([\s\S]*?)<\/div>/i
    );
    const dateText = decodeHtmlEntities(
      (dateBlockMatch?.[1] ?? '').replace(/<[^>]+>/g, ' ')
    )
      .replace(/\s+/g, ' ')
      .trim();

    const parsedDate = dateText.match(
      /(\d{1,2})\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|sept|set|oct|nov|dic|enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre)\.?(?:\s+(\d{4}))?(?:\s+(\d{1,2}):(\d{2})\s*h\.?)?/i
    );
    if (!parsedDate) continue;

    const day = Number.parseInt(parsedDate[1], 10);
    const month = SPANISH_MONTHS[normalizeText(parsedDate[2])];
    if (!month || day < 1 || day > 31) continue;

    const year = parsedDate[3]
      ? Number.parseInt(parsedDate[3], 10)
      : inferYearForMonthDay(month, day, now);
    const hour = parsedDate[4] ? Number.parseInt(parsedDate[4], 10) : 21;
    const minute = parsedDate[5] ? Number.parseInt(parsedDate[5], 10) : 0;

    const startsAt = buildLocalIsoDateTime(year, month, day, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const catMatch = block.match(/views-field-field-categoria[\s\S]*?<li>([\s\S]*?)<\/li>/i);
    const categoryText = normalizeText(
      decodeHtmlEntities((catMatch?.[1] ?? '').replace(/<[^>]+>/g, ' '))
    );
    const isClub =
      categoryText.includes('club') ||
      categoryText.includes('fiesta') ||
      hour >= 23 ||
      hour <= 4 ||
      /\b(?:zentral\s+club|club|nochevieja|petardeo|dj\s+set|party)\b/i.test(rawTitle);

    const ticketMatch = block.match(
      /views-field-field-tickets[\s\S]*?<a[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/i
    );
    const ticketLabel = decodeHtmlEntities(
      (ticketMatch?.[2] ?? '').replace(/<[^>]+>/g, ' ')
    ).trim();
    const soldOut = /agotad[oa]s?|sold\s*out/i.test(`${rawTitle} ${ticketLabel}`) || undefined;
    const priceLabel = /\bgratuita|gratis|libre\b/i.test(ticketLabel) ? 'Gratis' : undefined;

    const imgMatch = block.match(/<img[^>]+src=["']([^"']+)["']/i);
    const rawImg = imgMatch?.[1]?.trim();
    const imageUrl = rawImg
      ? rawImg.startsWith('http')
        ? rawImg
        : `https://www.zentralpamplona.com${rawImg}`
      : undefined;

    const url =
      ticketMatch?.[1]?.trim() ||
      (eventPath.startsWith('http')
        ? eventPath
        : `https://www.zentralpamplona.com${eventPath}`);

    const displayTitle = smartCaseAllCaps(rawTitle);
    const extracted = extractArtistAndSupports(displayTitle, {
      venueName: venue.name,
      municipality: venue.city,
    });
    const tags = isClub
      ? normalizeGenreTags(
          [...inferEventTags({ title: displayTitle }), 'electronic', 'club'],
          { maxTags: 4 }
        )
      : normalizeGenreTags(inferEventTags({ title: displayTitle }), { maxTags: 4 });

    const lineup =
      extracted.lineup.length > 0
        ? extracted.lineup.map((entry) => {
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
            return entry;
          })
        : buildLineupFromNames([displayTitle], artistsById, tags, 'zentral');

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${slugify(extracted.title || displayTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    events.push({
      id: `vn-zentral-${dateKey}-${slugify(extracted.title || displayTitle).slice(0, 32)}`,
      title: extracted.title || displayTitle,
      kind: isClub ? 'club' : extracted.inferredKind,
      venueId: venue.id,
      startsAt,
      lineup,
      url,
      source: 'venues_json',
      priceLabel,
      soldOut,
      imageUrl,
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

// ============================================================================
// 6. Atabal Biarritz (`https://www.atabal-biarritz.fr/agenda/concerts/`)
// ============================================================================

/**
 * Pure parser for Atabal Biarritz (`https://www.atabal-biarritz.fr/agenda/concerts/`),
 * covering concerts and electronic nights just 1h45 from Bilbao across the border.
 */
export function parseAtabalAgendaHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const venue = resolveVenue({
    rawVenueName: 'Atabal Biarritz',
    municipality: 'Biarritz',
  });
  venue.country = 'Francia';

  const events: Event[] = [];
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  const itemRegex =
    /id=["']?mosaique-item-(\d+)["']?([\s\S]*?)(?=id=["']?mosaique-item-\d+|<\/article>)/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(html)) !== null) {
    const itemId = match[1];
    const block = match[2];

    const linkMatch = block.match(/class=["']?dih_link["']?\s+href=["']?([^"'\s>]+)/i);
    const url = linkMatch?.[1]?.trim() || ATABAL_CONCERTS_URL;
    if (/\/expositions\//i.test(url)) continue;

    const dateMatch = block.match(/<h5[^>]*>\s*(\d{2})\.(\d{2})\.(\d{2,4})\s*<\/h5>/i);
    if (!dateMatch) continue;
    const day = Number.parseInt(dateMatch[1], 10);
    const month = Number.parseInt(dateMatch[2], 10);
    const rawYear = Number.parseInt(dateMatch[3], 10);
    const year = rawYear < 100 ? 2000 + rawYear : rawYear;

    const startsAt = buildLocalIsoDateTime(year, month, day, 20, 30);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const h3Match = block.match(/<h3[^>]*>([\s\S]*?)<\/h3>/i);
    const h4Match = block.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i);
    const headliner = smartCaseAllCaps(
      decodeHtmlEntities((h3Match?.[1] ?? '').replace(/<[^>]+>/g, ' '))
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (!headliner || NON_MUSIC_FILTER_REGEX.test(headliner)) continue;

    const supportParts = (h4Match?.[1] ?? '')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<[^>]+>/g, ' ')
      .split(/\n|\s*~\s*|\s+\+\s+/)
      .map((s) => smartCaseAllCaps(decodeHtmlEntities(s).replace(/\s+/g, ' ').trim()))
      .filter((s) => s.length >= 2 && !/^(?:complet|sold\s*out|gratuit)$/i.test(s));

    const soldOut = /\b(?:complet|sold\s*out)\b/i.test(block) || undefined;
    const imgMatch = block.match(/<img[^>]+src=["'](https?:\/\/[^"']+)["']/i);
    const imageUrl = imgMatch?.[1] ? decodeHtmlEntities(imgMatch[1]).trim() : undefined;

    const isClub = /\b(?:club|dj\s+set|rave|techno|house|electro|sound\s*system|dub\s+club)\b/i.test(
      `${headliner} ${supportParts.join(' ')}`
    );
    const tags = normalizeGenreTags(
      [
        ...inferEventTags({ title: `${headliner} ${supportParts.join(' ')}` }),
        ...(isClub ? ['electronic', 'club'] : []),
      ],
      { maxTags: 4 }
    );

    const lineupNames = [headliner, ...supportParts];
    const lineup = buildLineupFromNames(lineupNames, artistsById, tags, 'atabal');
    const title =
      supportParts.length > 0 ? `${headliner} + ${supportParts.join(' + ')}` : headliner;

    const dateKey = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    const dedupKey = `${dateKey}::${slugify(headliner)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    events.push({
      id: `vn-atabal-${itemId}-${dateKey}`,
      title,
      kind: isClub ? 'club' : 'concert',
      venueId: venue.id,
      startsAt,
      lineup,
      url,
      source: 'venues_json',
      soldOut,
      imageUrl,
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

// ============================================================================
// 7. Noiz Agenda Musika (`https://noizagenda.com/agenda?section=44&d=YYYY-MM-DD`)
// ============================================================================

/**
 * Pure parser for Noiz Agenda's music section (`section=44`), capturing underground
 * Bizkaia/Euskadi listings (El Nido del Pájaro Peligro, Kremlin Aretoa, Hell Dorado,
 * Shake!, Nave 9, local DJ collectives, etc.) from its `schema.org/Event` microdata.
 */
export function parseNoizAgendaHtml(
  html: string,
  now: Date = new Date()
): EventsProviderResult {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  const eventRegex =
    /<span\s+itemprop=["']name["']\s+content=["']([^"']+)["'][^>]*><\/span>[\s\S]*?<a\s+itemprop=["']url["']\s+href=["']([^"']+)["'][^>]*>[\s\S]*?<span\s+itemprop=["']startDate["']\s+content=["']([^"']+)["'][^>]*>[\s\S]*?<span\s+itemprop=["']location["'][^>]*>[\s\S]*?<span\s+itemprop=["']name["']>([\s\S]*?)<\/span>/gi;

  let match: RegExpExecArray | null;
  while ((match = eventRegex.exec(html)) !== null) {
    const rawTitle = decodeHtmlEntities(match[1]).replace(/\s+/g, ' ').trim();
    const url = match[2].trim();
    const rawStart = match[3].trim();
    const rawVenue = decodeHtmlEntities(match[4].replace(/<[^>]+>/g, ' '))
      .replace(/\s+/g, ' ')
      .trim();

    if (!rawTitle || NON_MUSIC_FILTER_REGEX.test(rawTitle)) continue;

    // Format: "2027-01-16CET20:30:00" or "2027-06-16CEST21:00:00"
    const dtMatch = rawStart.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ]|CEST|CET)(\d{2}):(\d{2})/);
    if (!dtMatch) continue;
    const year = Number.parseInt(dtMatch[1], 10);
    const month = Number.parseInt(dtMatch[2], 10);
    const day = Number.parseInt(dtMatch[3], 10);
    const hour = Number.parseInt(dtMatch[4], 10);
    const minute = Number.parseInt(dtMatch[5], 10);

    const startsAt = buildLocalIsoDateTime(year, month, day, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const venue = resolveVenue({
      rawVenueName: rawVenue || 'Bilbao',
      municipality: undefined,
    });
    venuesById.set(venue.id, venue);

    const displayTitle = smartCaseAllCaps(rawTitle);
    const extracted = extractArtistAndSupports(displayTitle, {
      venueName: venue.name,
      municipality: venue.city,
    });
    if (extracted.lineup.length === 0) continue;

    const isClub =
      hour >= 23 ||
      hour <= 4 ||
      /\b(?:dj|club|techno|house|rave|party|fiesta|sesi[oó]n|session|b2b)\b/i.test(rawTitle);
    const tags = normalizeGenreTags(
      [
        ...inferEventTags({ title: displayTitle, venueName: venue.name }),
        ...(isClub ? ['electronic', 'club'] : []),
      ],
      { maxTags: 4 }
    );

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

    const dateKey = `${dtMatch[1]}-${dtMatch[2]}-${dtMatch[3]}`;
    const dedupKey = `${dateKey}::${venue.id}::${slugify(extracted.title || displayTitle)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const idNum = url.match(/\/agenda\/(\d+)\//)?.[1];
    events.push({
      id: idNum
        ? `vn-noiz-${idNum}`
        : `vn-noiz-${dateKey}-${slugify(extracted.title || displayTitle).slice(0, 28)}`,
      title: extracted.title || displayTitle,
      kind: isClub ? 'club' : extracted.inferredKind,
      venueId: venue.id,
      startsAt,
      lineup: extracted.lineup,
      url,
      source: 'venues_json',
      inferredTags: tags.length > 0 ? tags : undefined,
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

// ============================================================================
// 8. Bilbao Underground & Electronic Clubs Cache (Sala Sonora, Pájaro Peligro, Kremlin)
// ============================================================================

export interface CachedBilbaoClubEvent {
  venueName: string;
  municipality: string;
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

export interface BilbaoClubsCacheFile {
  lastVerifiedAt: string | null;
  events: CachedBilbaoClubEvent[];
}

export function mapBilbaoClubsCacheEvents(
  entries: CachedBilbaoClubEvent[],
  now: Date = new Date()
): EventsProviderResult {
  const events: Event[] = [];
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const seenKeys = new Set<string>();

  for (const item of entries) {
    if (!item?.date || !/^\d{4}-\d{2}-\d{2}$/.test(item.date)) continue;
    const title = (item.title ?? '').replace(/\s+/g, ' ').trim();
    if (!title || !item.venueName) continue;

    const [y, m, d] = item.date.split('-').map((n) => Number.parseInt(n, 10));
    const timeMatch = (item.time ?? '').match(/^(\d{1,2}):(\d{2})$/);
    const hour = timeMatch ? Number.parseInt(timeMatch[1], 10) : 23;
    const minute = timeMatch ? Number.parseInt(timeMatch[2], 10) : 59;
    const startsAt = buildLocalIsoDateTime(y, m, d, hour, minute);
    if (!isUpcomingOrToday(startsAt, now)) continue;

    const venue = resolveVenue({
      rawVenueName: item.venueName,
      municipality: item.municipality,
    });
    venuesById.set(venue.id, venue);

    const dedupKey = `${item.date}::${venue.id}::${slugify(title)}`;
    if (seenKeys.has(dedupKey)) continue;
    seenKeys.add(dedupKey);

    const rawArtists = Array.isArray(item.artists)
      ? item.artists.map((a) => a.trim()).filter(Boolean)
      : [];
    const lineupNames = rawArtists.length > 0 ? rawArtists : [title];
    const tags = normalizeGenreTags(item.tags ?? ['electronic', 'club'], { maxTags: 5 });
    const lineup = buildLineupFromNames(lineupNames, artistsById, tags, slugify(venue.name));

    const cleanUrl =
      item.url && /^https?:\/\/\S+$/i.test(item.url.trim())
        ? item.url.trim()
        : venue.sourceUrl;

    events.push({
      id: `vn-club-${slugify(venue.name).slice(0, 14)}-${item.date}-${slugify(lineupNames[0]).slice(0, 24)}`,
      title,
      kind: item.kind ?? 'club',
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
    venues: Array.from(venuesById.values()),
    artists: Array.from(artistsById.values()),
  };
}

export function readBilbaoClubsCache(cachePath: string): BilbaoClubsCacheFile {
  try {
    if (fs.existsSync(cachePath)) {
      const parsed = JSON.parse(fs.readFileSync(cachePath, 'utf8')) as BilbaoClubsCacheFile;
      if (parsed && Array.isArray(parsed.events)) {
        return parsed;
      }
    }
  } catch {
    // Fallback to empty cache
  }
  return { lastVerifiedAt: null, events: [] };
}

export async function refreshBilbaoClubsViaGrounding(
  now: Date
): Promise<CachedBilbaoClubEvent[]> {
  const todayKey = now.toISOString().slice(0, 10);
  const prompt = `Usa Google Search para listar los próximos eventos confirmados (>= ${todayKey}) de música electrónica, techno, house, post-punk o clubbing en estas salas de Bilbao y Gran Bilbao:
1. **Sala Sonora** (Erandio / Astrabudua — Sala 909 / Sala 808; consulta Fourvenues, PaidNite, TicketSwap, Planesyocio, Resident Advisor)
2. **El Nido del Pájaro Peligro** (Zorrotzaurre / Ribera de Deusto, Bilbao — @peligropajaropeligro, Noiz Agenda, conciertos post-punk/underground)
3. **Kremlin Aretoa** (Bilbao La Vieja — conciertos y sesiones DJ underground)

Devuelve ÚNICAMENTE un objeto JSON válido:
{
  "events": [
    {
      "venueName": "Sala Sonora" | "El Nido del Pájaro Peligro" | "Kremlin Aretoa",
      "municipality": "Erandio" | "Bilbao",
      "date": "YYYY-MM-DD",
      "time": "HH:MM",
      "title": "Nombre del evento",
      "artists": ["Artista 1", "Artista 2"],
      "kind": "club" | "concert",
      "tags": ["electronic", "techno", "club"],
      "priceLabel": "15 €",
      "soldOut": false,
      "url": "https://..."
    }
  ]
}

Reglas estrictas:
- SOLO eventos con fecha exacta confirmada >= ${todayKey}. Nunca inventes fechas ni artistas.
- Si una sala no tiene próximos eventos confirmados en los resultados, simplemente omítela.`;

  const response = await generateGroundedJson<{ events?: CachedBilbaoClubEvent[] }>(
    prompt,
    { timeoutMs: 25_000 }
  );
  if (!response || !Array.isArray(response.events)) return [];
  return response.events.filter(
    (e) =>
      e &&
      typeof e.venueName === 'string' &&
      typeof e.date === 'string' &&
      /^\d{4}-\d{2}-\d{2}$/.test(e.date) &&
      typeof e.title === 'string' &&
      e.title.trim().length >= 2
  );
}
