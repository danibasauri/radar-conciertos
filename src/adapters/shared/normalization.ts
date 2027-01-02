import { MOCK_VENUES } from '../../data/mockVenues';
import { BILBAO_HOME_LOCATION } from '../../scoring';
import type { Event, EventKind, EventLineupEntry, Venue } from '../../types';
import type { EventsQuery } from '../contracts';

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;

export function normalizeText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function slugify(value: string): string {
  return normalizeText(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const NAMED_HTML_ENTITIES: Record<string, string> = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  euro: '€',
  aacute: 'á',
  eacute: 'é',
  iacute: 'í',
  oacute: 'ó',
  uacute: 'ú',
  ntilde: 'ñ',
  uuml: 'ü',
  Aacute: 'Á',
  Eacute: 'É',
  Iacute: 'Í',
  Oacute: 'Ó',
  Uacute: 'Ú',
  Ntilde: 'Ñ',
  Uuml: 'Ü',
  iexcl: '¡',
  iquest: '¿',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
  ordm: 'º',
  ordf: 'ª',
};

export function decodeHtmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-f]+|#\d+|[a-zA-Z]+);/g, (match, entity: string) => {
    if (entity.startsWith('#x') || entity.startsWith('#X')) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (entity.startsWith('#')) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return NAMED_HTML_ENTITIES[entity] ?? match;
  });
}

export async function fetchWithTimeout(
  url: string,
  options?: {
    timeoutMs?: number;
    headers?: Record<string, string>;
  }
): Promise<Response> {
  const timeoutMs = options?.timeoutMs ?? DEFAULT_FETCH_TIMEOUT_MS;
  const controller = new AbortController();
  const timeoutId = setTimeout(() => {
    controller.abort();
  }, timeoutMs);

  try {
    return await fetch(url, {
      method: 'GET',
      headers: options?.headers,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Computes Madrid/Spain UTC offset (+01:00 CET or +02:00 CEST) for a calendar date.
 */
function getSpainUtcOffset(year: number, month1To12: number, day: number): string {
  if (month1To12 < 3 || month1To12 > 10) return '+01:00';
  if (month1To12 > 3 && month1To12 < 10) return '+02:00';

  const lastDayOfMonth = new Date(Date.UTC(year, month1To12, 0));
  const lastSunday = lastDayOfMonth.getUTCDate() - lastDayOfMonth.getUTCDay();

  if (month1To12 === 3) {
    return day >= lastSunday ? '+02:00' : '+01:00';
  }
  return day < lastSunday ? '+02:00' : '+01:00';
}

export function buildLocalIsoDateTime(
  year: number,
  month1To12: number,
  day: number,
  hour = 20,
  minute = 0
): string {
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month1To12).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  const hh = String(Math.min(23, Math.max(0, hour))).padStart(2, '0');
  const min = String(Math.min(59, Math.max(0, minute))).padStart(2, '0');
  const offset = getSpainUtcOffset(year, month1To12, day);
  return `${yyyy}-${mm}-${dd}T${hh}:${min}:00${offset}`;
}

export function parseOpeningTime(rawTime?: string | null): {
  hour: number;
  minute: number;
} {
  if (!rawTime) {
    return { hour: 20, minute: 0 };
  }
  const match = rawTime.match(/\b(\d{1,2})[:.](\d{2})\b/);
  if (match) {
    const hour = Number.parseInt(match[1], 10);
    const minute = Number.parseInt(match[2], 10);
    if (hour >= 0 && hour <= 23 && minute >= 0 && minute <= 59) {
      return { hour, minute };
    }
  }
  const hourOnly = rawTime.match(/\b(\d{1,2})\s*h\b/i);
  if (hourOnly) {
    const hour = Number.parseInt(hourOnly[1], 10);
    if (hour >= 0 && hour <= 23) {
      return { hour, minute: 0 };
    }
  }
  return { hour: 20, minute: 0 };
}

function smartTitleCaseIfAllCaps(text: string): string {
  const lettersOnly = text.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  if (lettersOnly.length <= 4) {
    return text;
  }
  if (lettersOnly !== lettersOnly.toUpperCase()) {
    return text;
  }

  return text
    .toLowerCase()
    .replace(/(^|[\s\-/(+&"“])([a-záéíóúüñ])/g, (_, sep: string, ch: string) => {
      return `${sep}${ch.toUpperCase()}`;
    });
}

const CYCLE_PREFIX_REGEX =
  /^(?:(?:negufest[i]?|sirimiri|hegufest|festival|ciclo|blues\s+gaua|mockers\s+day|demons\s+punk\s+festival|hay\s+poco\s+rock[\s'´`]*n[\s'´`]*roll|d[eé]cimo\s+aniversario[^:]*|homenaje[^:]*|rock\s+en\s+familia)[^:]*?\s+con\s+)(.+)$/i;

const PAREN_NOISE_REGEX =
  /\d{1,2}\s*(?:de\s+)?(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre|urtarril|otsail|martxo|apiril|maiatz|ekain|uztail|abuztu|irail|urri|azaro|abendu)|\d{1,2}[/-]\d{1,2}(?:[/-]\d{2,4})?|\b20\d{2}\b|\b(?:bilbao|bilbo|bilboko|donostia|san\s+sebastian|vitoria|gasteiz|barakaldo|getxo|algorta|las\s+arenas|portugalete|santurtzi|basauri|galdakao|durango|ermua|gernika|bermeo|sopela|pamplona|iruna|euskadi|bizkaia|gipuzkoa|araba)\b|\b(?:kafe\s+antzokia|antzokia|aretoa|sala|teatro|auditorio|kultur\s+etxea|gaztetxe|taberna|bukowski|bokowski|dabadaba|bilborock|santana\s*27|euskalduna|campos\s+eliseos|muxikebarri|jimmy\s+jazz|helldorado|plateruena|nave\s*9|azkena|stage\s+live|hika\s+ateneo|cotton\s+club|jazzon|kurtzio)\b|\b(?:presentacion|fin\s+de\s+gira|gira|tour|tributo\s+a|antologia\s+de|concierto|kontzertua|zuzenean|agotadas|agotado|sold\s*out|entrada\s+libre|gratis)\b/i;

const BOGUS_ACT_ONLY_REGEX =
  /^(?:gastos?\/?|gastos?\s+de\s+gesti[oó]n|taquilla|anticipada|ant\.?|taq\.?|agotad[oa]s?|sold\s*out|entrada\s+libre|gratis|gratuita|banda\s+invitada|artista\s+invitad[oa]|artistas?\s+invitad[oa]s?|invitad[oa]s?|teloner[oa]s?|special\s+guest|tba|por\s+confirmar|\d+(?:[.,]\d+)?\s*[€£$]+\/?|\d+\s*\/\s*\d+\s*[€£$]?)+$/i;

const LEADING_TICKET_PREFIX_REGEX =
  /^(?:entradas?(?:\s+para(?:\s+el)?)?(?:\s+concierto(?:\s+de)?)?|sarrerak(?:\s+kontzertua)?)\s+/i;

const TRAILING_TOUR_SUBTITLE_REGEX =
  /\s*(?:[:\-–—]\s*(?:(?:gira|tour|bira)\b.*|[uú]ltimos?\s+conciertos?.*|fin\s+de\s+gira.*|en\s+concierto.*|presentando\b.*|presentaci[oó]n\b.*))$/i;

function extractSignificantTokens(value?: string): string[] {
  if (!value) return [];
  return normalizeText(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 4);
}

function isParentheticalVenueOrMetaNoise(
  insideText: string,
  context?: { venueName?: string; municipality?: string }
): boolean {
  const norm = normalizeText(insideText);
  if (!norm) return true;
  if (PAREN_NOISE_REGEX.test(norm)) return true;

  // Also strip parenthetical if it overlaps with the event's venue name or municipality
  const contextTokens = [
    ...extractSignificantTokens(context?.venueName),
    ...extractSignificantTokens(context?.municipality),
  ];
  if (contextTokens.length > 0) {
    const insideTokens = extractSignificantTokens(insideText);
    if (
      insideTokens.some((tok) =>
        contextTokens.some(
          (ctxTok) =>
            ctxTok === tok ||
            (tok.length >= 5 && ctxTok.includes(tok)) ||
            (ctxTok.length >= 5 && tok.includes(ctxTok))
        )
      )
    ) {
      return true;
    }
  }

  return false;
}

function stripTrailingParentheticalNoise(
  value: string,
  context?: { venueName?: string; municipality?: string }
): string {
  let result = value.trim();
  let previous = '';
  while (result !== previous) {
    previous = result;
    const match = result.match(/\s*\(([^()]+)\)\s*$/);
    if (match && isParentheticalVenueOrMetaNoise(match[1], context)) {
      result = result.slice(0, result.length - match[0].length).trim();
    }
  }
  return result;
}

function stripLeftoverPriceFragments(value: string): string {
  return value
    .replace(
      /(?:[,.:;\-–]\s*|\s+)(?:entre\s+\d+(?:[.,]\d+)?\s*€\s*y\s*\d+(?:[.,]\d+)?\s*€|a\s+partir\s+de\s+\d+(?:[.,]\d+)?\s*€|\d+(?:[.,]\d+)?\s*€(?:\s*\+\s*gast[os]+)?(?:\s*\/\s*\d+(?:[.,]\d+)?\s*€?)?(?:\s*(?:anticipada|taquilla|ant\.?|taq\.?))?)\s*$/gi,
      ''
    )
    .replace(/\s*\+\s*gast[os]+(?:\/|\s+de\s+gesti[oó]n)?\s*$/gi, '')
    .replace(/[,.:;\-–/\s]+$/, '')
    .trim();
}

function splitSupportActs(
  rawLineup: string,
  context?: { venueName?: string; municipality?: string }
): string[] {
  const cleaned = stripLeftoverPriceFragments(rawLineup.trim());
  if (!cleaned) return [];

  // Split on `+` separators that separate bands (avoid breaking trailing `Peiremans+` or `+ gastos`).
  const safeForSplit = cleaned.replace(/\s*\+\s*gast[os]+[^+]*/gi, '');
  const parts = safeForSplit
    .split(/\s*\+\s+(?=\S)|\s+\+\s*(?=\S)/)
    .map((part) =>
      stripLeftoverPriceFragments(stripTrailingParentheticalNoise(part, context))
    )
    .filter((part) => Boolean(part) && !BOGUS_ACT_ONLY_REGEX.test(normalizeText(part)));

  return parts.length > 0 ? parts : [cleaned];
}

export interface ExtractedArtistInfo {
  title: string;
  artistName: string;
  artistId: string;
  lineup: EventLineupEntry[];
  inferredKind: EventKind;
}

const KNOWN_FESTIVAL_BRAND_REGEX =
  /\b(?:bbk\s+live|primavera\s+sound|dekmantel|dantz\s+festival|azkena\s+rock|sonar|kalorama|field\s+day|tomavistas|mad\s+cool|resurrection\s+fest|cruilla|low\s+festival|arenal\s+sound|bilbao\s+bbk|kappa\s+futur|glastonbury|coachella|sziget|nos\s+alive|all\s+points\s+east)\b/;

export function inferEventKind(params: {
  title?: string;
  inferredTags?: string[];
  startsAt?: string;
  endsAt?: string;
  lineupCount?: number;
}): EventKind {
  const normalizedTitle = normalizeText(params.title ?? '');
  const isMultiDay = Boolean(
    params.startsAt &&
      params.endsAt &&
      params.endsAt.slice(0, 10) > params.startsAt.slice(0, 10)
  );
  // Single-day gigs that belong to a festival cycle ("Festival SantasPascuas 2026: Artist",
  // "Jazz Cafe Festival 2027: Ezra Collective") are individual concerts, not full festivals.
  const isSingleDayCycleConcert =
    !isMultiDay &&
    /(?:^(?:festival|ciclo|negufest)[^:]{0,60}|^[^:]{2,50}\b(?:festival|fest)(?:\s+20\d{2})?):\s*\S/.test(
      normalizedTitle
    );

  const isTributeOrSingleActFestNoise =
    /\b(?:tributo|tributos|tribute|homenaje|covers?)\b/.test(normalizedTitle);

  const hasKnownFestivalBrand = KNOWN_FESTIVAL_BRAND_REGEX.test(normalizedTitle);
  const hasGenericFestivalWord =
    !isSingleDayCycleConcert &&
    !isTributeOrSingleActFestNoise &&
    /\b(?:festival|fest|weekender)\b/.test(normalizedTitle);

  const lineupCount = params.lineupCount ?? 1;

  // Single-day shows with <= 2 acts (e.g. "Masters Of Rock XL - Festival de Tributos",
  // "Brit Festival by NEON COLLECTIVE", "Aitzealdenk! Fest: PERLATA + LUMI") are concerts,
  // NOT festivals, unless they match a known major festival brand.
  // Multi-day single-artist residencies (e.g. Olaia Inziarte 2 nights, BOS) are also concerts
  // unless they have >= 3 acts or an explicit festival title.
  if (
    hasKnownFestivalBrand ||
    (isMultiDay && (lineupCount >= 3 || hasGenericFestivalWord)) ||
    (!isMultiDay && lineupCount >= 3 && hasGenericFestivalWord)
  ) {
    return 'festival';
  }
  const tags = new Set((params.inferredTags ?? []).map(normalizeText));
  if (
    tags.has('club') ||
    tags.has('rave') ||
    /\b(?:dj set|all night long|club night|showcase)\b/.test(normalizedTitle)
  ) {
    return 'club';
  }
  return 'concert';
}

export function extractArtistAndSupports(
  rawTitle: string,
  context?: { venueName?: string; municipality?: string }
): ExtractedArtistInfo {
  const cleanedTitle = stripLeftoverPriceFragments(
    stripTrailingParentheticalNoise(rawTitle.replace(/\s+/g, ' ').trim(), context)
  ).replace(LEADING_TICKET_PREFIX_REGEX, '').trim();
  const title = cleanedTitle || rawTitle.replace(/\s+/g, ' ').trim();
  let working = title;

  // Handle cycle/festival titles like "Negufest 2027 con Standstill"
  const cycleMatch = working.match(CYCLE_PREFIX_REGEX);
  if (cycleMatch && cycleMatch[1].trim().length >= 2) {
    working = cycleMatch[1].trim();
  }

  // Handle Kulturklik titles like `Festival SantasPascuas 2026: MARTIN + LILO` or `Aitzealdenk! Fest 2027: PERLATA`
  const festColonMatch = working.match(
    /^(?:(?:festival|ciclo|conciertos?\s+de|gaua|zuzeneko)[^:]{0,60}|[^:]{2,45}\bfest(?:\s+20\d{2})?):\s*(.+)$/i
  );
  if (festColonMatch && festColonMatch[1].trim().length >= 2) {
    working = festColonMatch[1].trim();
  }

  // Strip leading "Entradas " / "Entradas concierto " even after a cycle prefix
  working = working.replace(LEADING_TICKET_PREFIX_REGEX, '').trim();

  // Handle album/tour subtitles like `Smile: "Chispa"` or `Mirua: "Gazte eta lorios"`
  const quotedSubtitleMatch = working.match(/^([^:]{2,50}):\s*["«“][^"»”]+["»”]/);
  if (quotedSubtitleMatch && quotedSubtitleMatch[1].trim().length >= 2) {
    working = quotedSubtitleMatch[1].trim();
  }

  // Strip trailing tour subtitles like `Nøgen - gira despedida` or `Pantxoa eta Peio: últimos conciertos`
  working = working.replace(TRAILING_TOUR_SUBTITLE_REGEX, '').trim();

  working = stripLeftoverPriceFragments(
    stripTrailingParentheticalNoise(working, context)
  );

  const acts = splitSupportActs(working, context)
    .map((name) =>
      smartTitleCaseIfAllCaps(
        name
          .replace(LEADING_TICKET_PREFIX_REGEX, '')
          .replace(TRAILING_TOUR_SUBTITLE_REGEX, '')
          .replace(/^[–—-]\s*/, '')
          .trim()
      )
    )
    .filter((name) => Boolean(name) && !BOGUS_ACT_ONLY_REGEX.test(normalizeText(name)));

  const uniqueActs: string[] = [];
  const seenNames = new Set<string>();
  for (const act of acts) {
    const key = normalizeText(act);
    if (!key || seenNames.has(key)) continue;
    seenNames.add(key);
    uniqueActs.push(act);
  }

  const artistName = uniqueActs[0] || smartTitleCaseIfAllCaps(title) || 'Concierto';
  const lineup: EventLineupEntry[] = (uniqueActs.length > 0 ? uniqueActs : [artistName]).map(
    (name, idx) => ({
      artistId: `a-live-${slugify(name) || 'concierto'}`,
      artistName: name,
      role: idx === 0 ? 'headliner' : 'support',
    })
  );

  return {
    title: smartTitleCaseIfAllCaps(title),
    artistName,
    artistId: lineup[0].artistId,
    lineup,
    inferredKind: inferEventKind({ title, lineupCount: lineup.length }),
  };
}

interface TagKeywordRule {
  tag: string;
  keywords: string[];
}

const EVENT_TAG_RULES: TagKeywordRule[] = [
  // Format/event styles
  {
    tag: 'tributo',
    keywords: [
      'tributo',
      'tribute',
      'homenaje a',
      'antologia de',
      'cover band',
      'banda tributo',
      'versiones de',
      'covers',
    ],
  },
  {
    tag: 'coral',
    keywords: [
      'coral',
      'coro',
      'coros',
      'abesbatza',
      'orfeon',
      'polifonica',
      'polifonia',
      'schola cantorum',
      'masa coral',
      'kantagune',
    ],
  },
  {
    tag: 'gospel',
    keywords: ['gospel'],
  },
  {
    tag: 'clásica',
    keywords: [
      'orquesta',
      'orkestra',
      'orchestra',
      'sinfonica',
      'sinfonikoa',
      'symphonic',
      'symphony',
      'filarmonica',
      'philharmonic',
      'cuarteto de cuerda',
      'musica de camara',
      'camara',
      'opera',
      'zarzuela',
      'recital',
      'violonchelo',
      'violin',
      'cello',
      'barroco',
      'barroca',
      'musica clasica',
      'soprano',
      'mezzo',
      'mezzosoprano',
      'tenor',
      'baritono',
      'sonata',
      'concierto de ano nuevo',
      'strauss',
      'mozart',
      'beethoven',
      'bach',
      'vivaldi',
      'chopin',
      'bos',
    ],
  },
  {
    tag: 'infantil',
    keywords: [
      'infantil',
      'rock en familia',
      'txikientzat',
      'haurrentzat',
      'umeentzat',
      'cuento musical',
      'cuentacuentos',
      'payasos',
      'pirritx',
      'porrotx',
      'ene kantak',
      'go!azen',
    ],
  },
  {
    tag: 'musical',
    keywords: ['musical de cine', 'broadway', 'teatro musical'],
  },
  {
    tag: 'verbena',
    keywords: ['verbena', 'erromeria', 'romeria', 'bailables', 'orquesta de baile'],
  },

  // Broad musical genres
  {
    tag: 'jazz',
    keywords: ['jazz', 'swing', 'bebop', 'big band', 'quartet', 'quintet'],
  },
  {
    tag: 'blues',
    keywords: ['blues', 'boogie', 'rhythm & blues', 'rhythm and blues'],
  },
  {
    tag: 'punk',
    keywords: ['punk', 'hardcore', 'post-punk', 'oi!'],
  },
  {
    tag: 'metal',
    keywords: [
      'metal',
      'heavy metal',
      'thrash',
      'death metal',
      'doom',
      'stoner',
      'grindcore',
    ],
  },
  {
    tag: 'rock',
    keywords: [
      'rock',
      'rockabilly',
      'psychobilly',
      'grunge',
      'garage rock',
      'hard rock',
    ],
  },
  {
    tag: 'indie',
    keywords: ['indie', 'shoegaze', 'dream pop', 'britpop', 'indie-rock', 'indie-pop'],
  },
  {
    tag: 'reggaeton',
    keywords: [
      'reggaeton',
      'regueton',
      'perreo',
      'neoperreo',
      'dembow',
      'latin urban',
      'musica urbana',
      'pachanga',
      'pachangueo',
      'petardeo',
      'bachata',
      'twerk',
    ],
  },
  {
    tag: 'electrónica',
    keywords: [
      'electronica',
      'electronic',
      'techno',
      'house',
      'dj set',
      'synth',
      'modular',
      'breakbeat',
      'ambient',
      'rave',
    ],
  },
  {
    tag: 'folk',
    keywords: [
      'folk',
      'trikitixa',
      'txalaparta',
      'celta',
      'celtic',
      'bluegrass',
      'country',
      'honky tonk',
      'americana',
    ],
  },
  {
    tag: 'rap',
    keywords: ['rap', 'hip hop', 'hip-hop', 'trap', 'freestyle'],
  },
  {
    tag: 'flamenco',
    keywords: ['flamenco', 'cantaor', 'bailaor', 'tablao', 'rumba', 'bulerias'],
  },
  {
    tag: 'cantautor',
    keywords: ['cantautor', 'cantautora', 'cancion de autor', 'kantautore'],
  },
  {
    tag: 'reggae',
    keywords: ['reggae', 'ska', 'dub'],
  },
  {
    tag: 'soul',
    keywords: ['soul', 'funk', 'motown'],
  },
  {
    tag: 'pop',
    keywords: ['pop', 'synthpop'],
  },
];

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesKeyword(normalizedHaystack: string, normalizedKeyword: string): boolean {
  const pattern = new RegExp(
    `(?:^|[^a-z0-9])${escapeRegex(normalizedKeyword)}(?:$|[^a-z0-9])`
  );
  return pattern.test(normalizedHaystack);
}

/**
 * Infers deterministic category & genre tags from event title, optional HTML description,
 * and unambiguous venue hints (e.g. Jazzon Aretoa -> jazz).
 */
export function inferEventTags(params: {
  title?: string;
  description?: string;
  venueName?: string;
}): string[] {
  const cleanDescription = params.description
    ? decodeHtmlEntities(params.description).replace(/<[^>]+>/g, ' ')
    : '';
  const combinedText = normalizeText(`${params.title ?? ''} ${cleanDescription}`);
  const normalizedVenue = normalizeText(params.venueName ?? '');

  const found: string[] = [];
  const seen = new Set<string>();

  if (combinedText) {
    for (const rule of EVENT_TAG_RULES) {
      if (seen.has(rule.tag)) continue;
      if (rule.keywords.some((kw) => matchesKeyword(combinedText, normalizeText(kw)))) {
        seen.add(rule.tag);
        found.push(rule.tag);
        if (found.length >= 4) break;
      }
    }
  }

  // Unambiguous venue-based genre hints
  if (found.length < 4 && normalizedVenue.includes('jazzon') && !seen.has('jazz')) {
    seen.add('jazz');
    found.push('jazz');
  }

  return found;
}

interface PlaceCoords {
  city: string;
  lat: number;
  lng: number;
  neighborhood?: string;
}

const EUSKADI_PLACES: Record<string, PlaceCoords> = {
  bilbao: { city: 'Bilbao', lat: 43.263, lng: -2.935 },
  bilbo: { city: 'Bilbao', lat: 43.263, lng: -2.935 },
  deusto: { city: 'Bilbao', neighborhood: 'Deusto', lat: 43.2712, lng: -2.9478 },
  zorrotzaurre: { city: 'Bilbao', neighborhood: 'Zorrotzaurre', lat: 43.2742, lng: -2.9598 },
  zorrozaurre: { city: 'Bilbao', neighborhood: 'Zorrotzaurre', lat: 43.2742, lng: -2.9598 },
  zorroza: { city: 'Bilbao', neighborhood: 'Zorrotza', lat: 43.2752, lng: -2.9688 },
  zorrotza: { city: 'Bilbao', neighborhood: 'Zorrotza', lat: 43.2752, lng: -2.9688 },
  otxarkoaga: { city: 'Bilbao', neighborhood: 'Otxarkoaga', lat: 43.2577, lng: -2.8994 },
  barakaldo: { city: 'Barakaldo', lat: 43.2973, lng: -2.9879 },
  getxo: { city: 'Getxo', lat: 43.3474, lng: -3.0112 },
  algorta: { city: 'Getxo', neighborhood: 'Algorta', lat: 43.3496, lng: -3.0108 },
  'las arenas': { city: 'Getxo', neighborhood: 'Las Arenas', lat: 43.3266, lng: -3.0121 },
  romo: { city: 'Getxo', neighborhood: 'Romo', lat: 43.326, lng: -3.0044 },
  portugalete: { city: 'Portugalete', lat: 43.3208, lng: -3.0206 },
  santurtzi: { city: 'Santurtzi', lat: 43.3282, lng: -3.0328 },
  sestao: { city: 'Sestao', lat: 43.3108, lng: -3.0056 },
  basauri: { city: 'Basauri', lat: 43.2367, lng: -2.8856 },
  galdakao: { city: 'Galdakao', lat: 43.2315, lng: -2.8456 },
  leioa: { city: 'Leioa', lat: 43.3267, lng: -2.9877 },
  erandio: { city: 'Erandio', lat: 43.3037, lng: -2.9718 },
  durango: { city: 'Durango', lat: 43.1712, lng: -2.6338 },
  ermua: { city: 'Ermua', lat: 43.1869, lng: -2.5024 },
  mungia: { city: 'Mungia', lat: 43.3545, lng: -2.8469 },
  elorrio: { city: 'Elorrio', lat: 43.1306, lng: -2.543 },
  arrigorriaga: { city: 'Arrigorriaga', lat: 43.2063, lng: -2.8878 },
  balmaseda: { city: 'Balmaseda', lat: 43.1951, lng: -3.1932 },
  barrika: { city: 'Barrika', lat: 43.4063, lng: -2.9636 },
  sopela: { city: 'Sopela', lat: 43.3812, lng: -2.9817 },
  sopelana: { city: 'Sopela', lat: 43.3812, lng: -2.9817 },
  urduliz: { city: 'Urduliz', lat: 43.3775, lng: -2.9587 },
  berango: { city: 'Berango', lat: 43.3652, lng: -2.9963 },
  abadino: { city: 'Abadiño', lat: 43.1525, lng: -2.6077 },
  ondarroa: { city: 'Ondarroa', lat: 43.3219, lng: -2.4216 },
  ortuella: { city: 'Ortuella', lat: 43.3106, lng: -3.0566 },
  bermeo: { city: 'Bermeo', lat: 43.4209, lng: -2.7215 },
  berriz: { city: 'Berriz', lat: 43.1717, lng: -2.5758 },
  amorebieta: { city: 'Amorebieta-Etxano', lat: 43.2202, lng: -2.7336 },
  'ugao-miraballes': { city: 'Ugao-Miraballes', lat: 43.1806, lng: -2.9006 },
  'ugao- miraballes': { city: 'Ugao-Miraballes', lat: 43.1806, lng: -2.9006 },
  gernika: { city: 'Gernika-Lumo', lat: 43.3168, lng: -2.6783 },
  donostia: { city: 'Donostia', lat: 43.3183, lng: -1.9812 },
  'san sebastian': { city: 'Donostia', lat: 43.3183, lng: -1.9812 },
  'donostia / san sebastian': { city: 'Donostia', lat: 43.3183, lng: -1.9812 },
  vitoria: { city: 'Vitoria-Gasteiz', lat: 42.8467, lng: -2.6716 },
  'vitoria-gasteiz': { city: 'Vitoria-Gasteiz', lat: 42.8467, lng: -2.6716 },
  gasteiz: { city: 'Vitoria-Gasteiz', lat: 42.8467, lng: -2.6716 },
  tolosa: { city: 'Tolosa', lat: 43.1355, lng: -2.078 },
  pasaia: { city: 'Pasaia', lat: 43.3257, lng: -1.9225 },
  irun: { city: 'Irun', lat: 43.3378, lng: -1.7888 },
  errenteria: { city: 'Errenteria', lat: 43.3125, lng: -1.8992 },
  eibar: { city: 'Eibar', lat: 43.1843, lng: -2.4716 },
  pamplona: { city: 'Pamplona', lat: 42.8125, lng: -1.6458 },
  'pamplona/iruna': { city: 'Pamplona', lat: 42.8125, lng: -1.6458 },
  villava: { city: 'Villava', lat: 42.8304, lng: -1.6085 },
  zarautz: { city: 'Zarautz', lat: 43.2856, lng: -2.172 },
  biarritz: { city: 'Biarritz', lat: 43.4832, lng: -1.5586 },
};

const KNOWN_EXTRA_VENUES: Array<{
  patterns: string[];
  canonicalName: string;
  city: string;
  lat: number;
  lng: number;
  neighborhood?: string;
}> = [
  {
    patterns: ['muxikebarri'],
    canonicalName: 'Muxikebarri',
    city: 'Getxo',
    lat: 43.3474,
    lng: -3.0112,
    neighborhood: 'Algorta',
  },
  {
    patterns: ['campos eliseos', 'teatro campos', 'sala cupula'],
    canonicalName: 'Teatro Campos Elíseos',
    city: 'Bilbao',
    lat: 43.2602,
    lng: -2.9317,
    neighborhood: 'Abando',
  },
  {
    patterns: ['teatro arriaga', 'arriaga antzokia'],
    canonicalName: 'Teatro Arriaga',
    city: 'Bilbao',
    lat: 43.2594,
    lng: -2.9248,
    neighborhood: 'Casco Viejo',
  },
  {
    patterns: ['social antzokia'],
    canonicalName: 'Social Antzokia',
    city: 'Basauri',
    lat: 43.2367,
    lng: -2.8856,
  },
  {
    patterns: ['barakaldo antzokia', 'teatro barakaldo'],
    canonicalName: 'Teatro Barakaldo',
    city: 'Barakaldo',
    lat: 43.2957,
    lng: -2.9885,
  },
  {
    patterns: ['serantes kultur', 'ska santurtzi'],
    canonicalName: 'Serantes Kultur Aretoa',
    city: 'Santurtzi',
    lat: 43.3282,
    lng: -3.0328,
  },
  {
    patterns: ['plateruena'],
    canonicalName: 'Plateruena',
    city: 'Durango',
    lat: 43.1715,
    lng: -2.6331,
  },
  {
    patterns: ['kurtzio'],
    canonicalName: 'Kurtzio Kultur Etxea',
    city: 'Sopela',
    lat: 43.3812,
    lng: -2.9817,
  },
  {
    patterns: ['bilbao arena', 'miribilla'],
    canonicalName: 'Bilbao Arena',
    city: 'Bilbao',
    lat: 43.2512,
    lng: -2.9277,
    neighborhood: 'Miribilla',
  },
  {
    patterns: ['jazzon aretoa', 'jazzon'],
    canonicalName: 'Jazzon Aretoa',
    city: 'Bilbao',
    lat: 43.2616,
    lng: -2.9288,
    neighborhood: 'Centro',
  },
  {
    patterns: ['d8 sorkuntza', 'sorkuntza faktoria'],
    canonicalName: 'D8 Sorkuntza Faktoria',
    city: 'Bilbao',
    lat: 43.2752,
    lng: -2.9688,
    neighborhood: 'Zorrotza',
  },
  {
    patterns: ['crazy horse'],
    canonicalName: 'Crazy Horse',
    city: 'Bilbao',
    lat: 43.2687,
    lng: -2.9441,
    neighborhood: 'Campo Volantín',
  },
  {
    patterns: ['coppola'],
    canonicalName: 'Coppola',
    city: 'Bilbao',
    lat: 43.2619,
    lng: -2.9333,
    neighborhood: 'Abando',
  },
  {
    patterns: ['la nube'],
    canonicalName: 'La Nube Café Teatro',
    city: 'Bilbao',
    lat: 43.2605,
    lng: -2.9375,
    neighborhood: 'Indautxu',
  },
  {
    patterns: ['kubrick'],
    canonicalName: 'Kubrick',
    city: 'Bilbao',
    lat: 43.2643,
    lng: -2.9255,
    neighborhood: 'Uribitarte',
  },
  {
    patterns: ['kursaal'],
    canonicalName: 'Kursaal',
    city: 'Donostia',
    lat: 43.3243,
    lng: -1.9781,
    neighborhood: 'Gros',
  },
  {
    patterns: ['victoria eugenia'],
    canonicalName: 'Teatro Victoria Eugenia',
    city: 'Donostia',
    lat: 43.3227,
    lng: -1.981,
    neighborhood: 'Centro',
  },
  {
    patterns: ['tabakalera', 'kutxa fundazioa kluba', 'kluba tabakalera'],
    canonicalName: 'Tabakalera',
    city: 'Donostia',
    lat: 43.3164,
    lng: -1.9765,
    neighborhood: 'Egia',
  },
  {
    patterns: ['sanagustin'],
    canonicalName: 'Sanagustin Kulturgunea',
    city: 'Azpeitia',
    lat: 43.184,
    lng: -2.2654,
  },
  {
    patterns: ['helldorado', 'hell dorado'],
    canonicalName: 'Helldorado',
    city: 'Vitoria-Gasteiz',
    lat: 42.8427,
    lng: -2.6713,
  },
  {
    patterns: ['urban rock concept'],
    canonicalName: 'Urban Rock Concept',
    city: 'Vitoria-Gasteiz',
    lat: 42.8576,
    lng: -2.6606,
  },
  {
    patterns: ['zentral pamplona', 'sala zentral', 'zentral kafe', 'zentral cafe'],
    canonicalName: 'Zentral Pamplona',
    city: 'Pamplona',
    lat: 42.8172,
    lng: -1.6441,
  },
  {
    patterns: ['indara club', 'sala indara'],
    canonicalName: 'Indara Club',
    city: 'Pamplona',
    lat: 42.8116,
    lng: -1.6531,
  },
  {
    patterns: ['auditorio baluarte', 'baluarte'],
    canonicalName: 'Auditorio Baluarte',
    city: 'Pamplona',
    lat: 42.8141,
    lng: -1.6462,
  },
  {
    patterns: ['sala totem', 'totem aretoa'],
    canonicalName: 'Sala Totem',
    city: 'Villava',
    lat: 42.8304,
    lng: -1.6085,
  },
];

const MOCK_VENUE_ALIASES: Array<{ venueId: string; patterns: string[] }> = [
  { venueId: 'v-stereorocks', patterns: ['stereorocks'] },
  { venueId: 'v-lumiere', patterns: ['lumiere', 'bar lumiere'] },
  { venueId: 'v-kafe-antzokia', patterns: ['kafe antzokia', 'kafea antzokia'] },
  { venueId: 'v-santana-27', patterns: ['santana 27', 'fever bilbao', 'sala fever', 'fever club', 'fever blue', 'bluefever'] },
  { venueId: 'v-sala-bbk', patterns: ['sala bbk', 'bbk sala'] },
  { venueId: 'v-stage-live', patterns: ['stage live'] },
  { venueId: 'v-azkena', patterns: ['sala azkena', 'azkena bilbao'] },
  { venueId: 'v-bilborock', patterns: ['bilborock'] },
  { venueId: 'v-nave-9', patterns: ['nave 9'] },
  { venueId: 'v-shake', patterns: ['shake! bilbao', 'shake bilbao', 'sala shake'] },
  { venueId: 'v-dock', patterns: ['dock bilbao', 'sala dock'] },
  { venueId: 'v-hika-ateneo', patterns: ['hika ateneo'] },
  { venueId: 'v-crystal', patterns: ['sala crystal', 'crystal bilbao'] },
  { venueId: 'v-la-ribera', patterns: ['la ribera'] },
  { venueId: 'v-cotton-club', patterns: ['cotton club'] },
  {
    venueId: 'v-bec',
    patterns: ['bizkaia arena', 'bilbao exhibition centre', ' bec'],
  },
  { venueId: 'v-euskalduna', patterns: ['euskalduna'] },
  { venueId: 'v-dabadaba', patterns: ['dabadaba'] },
  { venueId: 'v-dantz-donostia', patterns: ['anfiteatro miramon', 'miramon', 'recinto dantz'] },
  { venueId: 'v-jimmy-jazz', patterns: ['jimmy jazz', 'jj klub'] },
  { venueId: 'v-sala-sonora', patterns: ['sala sonora', 'sonora bilbao', 'sonora erandio'] },
  { venueId: 'v-pajaro-peligro', patterns: ['pajaro peligro', 'nido del pajaro'] },
  { venueId: 'v-kremlin', patterns: ['kremlin aretoa', 'kremlin bilbao'] },
  { venueId: 'v-le-bukowski', patterns: ['le bukowski', 'club bukowski', 'bukowski'] },
  { venueId: 'v-atabal', patterns: ['atabal biarritz', 'atabal'] },
];

const MOCK_VENUES_BY_ID = new Map<string, Venue>(
  MOCK_VENUES.map((venue) => [venue.id, venue])
);

export function lookupPlaceCoords(rawLocation?: string): PlaceCoords | undefined {
  if (!rawLocation) return undefined;
  const normalized = normalizeText(rawLocation);
  if (!normalized) return undefined;

  if (EUSKADI_PLACES[normalized]) {
    return EUSKADI_PLACES[normalized];
  }

  // Try matching any known place token inside strings like "Avda. Madariaga, 10- Deusto"
  for (const [key, coords] of Object.entries(EUSKADI_PLACES)) {
    const regex = new RegExp(`(?:^|[\\s,\\-/(])${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[\\s,\\-/)])`);
    if (regex.test(normalized)) {
      return coords;
    }
  }
  return undefined;
}

export function resolveVenue(params: {
  rawVenueName?: string;
  municipality?: string;
  lat?: number;
  lng?: number;
}): Venue {
  const rawName = (params.rawVenueName ?? '').replace(/\s+/g, ' ').trim();
  const normalizedVenue = normalizeText(rawName);
  const paddedVenue = ` ${normalizedVenue} `;

  // 1. Match against canonical MOCK_VENUES (preserves followed status & coordinates)
  for (const entry of MOCK_VENUE_ALIASES) {
    if (entry.patterns.some((pattern) => paddedVenue.includes(pattern))) {
      const matched = MOCK_VENUES_BY_ID.get(entry.venueId);
      if (matched) {
        return { ...matched };
      }
    }
  }

  // 2. Match against well-known local extra venues
  for (const extra of KNOWN_EXTRA_VENUES) {
    if (extra.patterns.some((pattern) => normalizedVenue.includes(pattern))) {
      const slug = slugify(extra.canonicalName);
      return {
        id: `v-live-${slug}`,
        name: extra.canonicalName,
        city: extra.city,
        country: 'España',
        lat: extra.lat,
        lng: extra.lng,
        followed: false,
        neighborhood: extra.neighborhood,
      };
    }
  }

  // 3. Clean display name (strip trailing street address in parens for cleaner venue identity)
  let cleanVenueName = rawName;
  let parenLocation: string | undefined;
  const parenMatch = rawName.match(/^([^(]+)\(([^)]+)\)\s*$/);
  if (parenMatch) {
    cleanVenueName = parenMatch[1].trim();
    parenLocation = parenMatch[2].trim();
  }

  const placeFromMunicipality = lookupPlaceCoords(params.municipality);
  const placeFromParen = lookupPlaceCoords(parenLocation);
  const placeFromName = lookupPlaceCoords(cleanVenueName);
  const resolvedPlace = placeFromMunicipality ?? placeFromParen ?? placeFromName;

  const city =
    resolvedPlace?.city ??
    (params.municipality?.trim() || BILBAO_HOME_LOCATION.city);

  const hasValidCoords =
    typeof params.lat === 'number' &&
    Number.isFinite(params.lat) &&
    typeof params.lng === 'number' &&
    Number.isFinite(params.lng) &&
    Math.abs(params.lat) <= 90 &&
    Math.abs(params.lng) <= 180 &&
    !(Math.abs(params.lat) < 0.01 && Math.abs(params.lng) < 0.01) &&
    Math.abs(params.lat) > 1;

  const lat = hasValidCoords
    ? params.lat!
    : (resolvedPlace?.lat ?? BILBAO_HOME_LOCATION.lat);
  const lng = hasValidCoords
    ? params.lng!
    : (resolvedPlace?.lng ?? BILBAO_HOME_LOCATION.lng);

  const displayName = cleanVenueName || city;
  const venueSlug = slugify(displayName) || 'sala';
  const citySlug = slugify(city) || 'euskadi';
  const id = venueSlug === citySlug ? `v-live-${venueSlug}` : `v-live-${venueSlug}-${citySlug}`;

  return {
    id,
    name: displayName,
    city,
    country: 'España',
    lat,
    lng,
    followed: false,
    neighborhood: resolvedPlace?.neighborhood,
  };
}

export function isUpcomingOrToday(isoString: string, now: Date = new Date()): boolean {
  const eventDate = new Date(isoString);
  if (Number.isNaN(eventDate.getTime())) {
    return false;
  }
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return eventDate.getTime() >= startOfToday.getTime();
}

export function filterEventsByQuery(
  events: Event[],
  venuesById: Map<string, Venue>,
  query?: EventsQuery
): Event[] {
  if (!query) {
    return events;
  }

  let filtered = events;

  if (query.artistIds && query.artistIds.length > 0) {
    const allowed = new Set(query.artistIds);
    filtered = filtered.filter((e) =>
      e.lineup.some((entry) => allowed.has(entry.artistId))
    );
  }

  if (query.venueIds && query.venueIds.length > 0) {
    const allowed = new Set(query.venueIds);
    filtered = filtered.filter((e) => allowed.has(e.venueId));
  }

  if (query.sources && query.sources.length > 0) {
    const allowed = new Set(query.sources);
    filtered = filtered.filter((e) => allowed.has(e.source));
  }

  if (query.kinds && query.kinds.length > 0) {
    const allowed = new Set(query.kinds);
    filtered = filtered.filter((e) => allowed.has(e.kind));
  }

  if (query.city) {
    const targetCity = normalizeText(query.city);
    filtered = filtered.filter((e) => {
      const venue = venuesById.get(e.venueId);
      const city = venue?.city ?? e.municipality ?? '';
      return normalizeText(city) === targetCity;
    });
  }

  if (query.fromDate) {
    const fromDate = query.fromDate;
    filtered = filtered.filter((e) => (e.endsAt ?? e.startsAt) >= fromDate);
  }

  if (query.toDate) {
    const toDate = query.toDate;
    filtered = filtered.filter((e) => e.startsAt <= toDate);
  }

  return filtered;
}
