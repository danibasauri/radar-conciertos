import { MOCK_VENUES } from '../../../src/data/mockVenues';
import {
  normalizeText,
  resolveVenue,
  slugify,
} from '../../../src/adapters/shared/normalization';
import type { Venue } from '../../../src/types';

const COUNTRY_NAME_BY_CODE: Record<string, string> = {
  GB: 'Reino Unido',
  UK: 'Reino Unido',
  ES: 'España',
  DE: 'Alemania',
  NL: 'Países Bajos',
  FR: 'Francia',
  IT: 'Italia',
  BE: 'Bélgica',
  PT: 'Portugal',
  IE: 'Irlanda',
  CH: 'Suiza',
  AT: 'Austria',
  PL: 'Polonia',
  SE: 'Suecia',
  DK: 'Dinamarca',
  NO: 'Noruega',
  CZ: 'Chequia',
  HR: 'Croacia',
  HU: 'Hungría',
  GR: 'Grecia',
  MT: 'Malta',
  AL: 'Albania',
  ME: 'Montenegro',
};

const LOCALIZED_CITY_NAMES: Record<string, string> = {
  london: 'Londres',
  berlin: 'Berlín',
  amsterdam: 'Ámsterdam',
  paris: 'París',
  manchester: 'Mánchester',
  brussels: 'Bruselas',
  bruxelles: 'Bruselas',
  turin: 'Turín',
  torino: 'Turín',
  milan: 'Milán',
  milano: 'Milán',
  rome: 'Roma',
  lisbon: 'Lisboa',
  prague: 'Praga',
  vienna: 'Viena',
  munich: 'Múnich',
  cologne: 'Colonia',
  'san sebastian': 'Donostia',
  donostia: 'Donostia',
  'donostia / san sebastian': 'Donostia',
  'donostia-san sebastian': 'Donostia',
  bilbo: 'Bilbao',
  bilbao: 'Bilbao',
  vitoria: 'Vitoria-Gasteiz',
  gasteiz: 'Vitoria-Gasteiz',
  'vitoria-gasteiz': 'Vitoria-Gasteiz',
  pamplona: 'Pamplona',
  iruna: 'Pamplona',
  'pamplona/iruna': 'Pamplona',
};

const EUROPEAN_CANONICAL_VENUE_ALIASES: Array<{
  venueId: string;
  patterns: string[];
}> = [
  { venueId: 'v-berghain', patterns: ['berghain', 'panorama bar', 'saule'] },
  { venueId: 'v-roundhouse', patterns: ['roundhouse'] },
  { venueId: 'v-bataclan', patterns: ['bataclan'] },
  { venueId: 'v-paradiso', patterns: ['paradiso'] },
  { venueId: 'v-razzmatazz', patterns: ['razzmatazz'] },
  { venueId: 'v-la-riviera', patterns: ['la riviera'] },
  { venueId: 'v-ab-brussels', patterns: ['ancienne belgique'] },
  { venueId: 'v-new-century-mcr', patterns: ['new century'] },
  { venueId: 'v-parc-del-forum', patterns: ['parc del forum'] },
  { venueId: 'v-parco-dora', patterns: ['parco dora'] },
  { venueId: 'v-amsterdamse-bos', patterns: ['amsterdamse bos'] },
  { venueId: 'v-dabadaba', patterns: ['dabadaba'] },
  { venueId: 'v-dantz-donostia', patterns: ['anfiteatro miramon', 'miramon'] },
  { venueId: 'v-jimmy-jazz', patterns: ['jimmy jazz', 'jj klub'] },
  { venueId: 'v-sala-sonora', patterns: ['sala sonora', 'sonora bilbao', 'sonora erandio'] },
  { venueId: 'v-pajaro-peligro', patterns: ['pajaro peligro', 'nido del pajaro'] },
  { venueId: 'v-kremlin', patterns: ['kremlin aretoa', 'kremlin bilbao'] },
  { venueId: 'v-le-bukowski', patterns: ['le bukowski', 'bukowski'] },
  { venueId: 'v-atabal', patterns: ['atabal'] },
  { venueId: 'v-stereorocks', patterns: ['stereorocks'] },
  { venueId: 'v-lumiere', patterns: ['lumiere'] },
  { venueId: 'v-kafe-antzokia', patterns: ['kafe antzokia'] },
  { venueId: 'v-santana-27', patterns: ['santana 27', 'fever bilbao', 'sala fever', 'bluefever'] },
  { venueId: 'v-sala-bbk', patterns: ['sala bbk'] },
  { venueId: 'v-stage-live', patterns: ['stage live'] },
  { venueId: 'v-azkena', patterns: ['sala azkena'] },
  { venueId: 'v-bilborock', patterns: ['bilborock'] },
  { venueId: 'v-nave-9', patterns: ['nave 9'] },
  { venueId: 'v-bec', patterns: ['bizkaia arena', 'bilbao exhibition centre'] },
  { venueId: 'v-euskalduna', patterns: ['euskalduna'] },
];

const MOCK_VENUES_BY_ID = new Map<string, Venue>(
  MOCK_VENUES.map((venue) => [venue.id, venue])
);

const GENRE_TAG_MAP: Record<string, string> = {
  electronic: 'electronic',
  electronica: 'electronic',
  electro: 'electro',
  techno: 'techno',
  'minimal techno': 'techno',
  'hard techno': 'techno',
  house: 'house',
  'deep house': 'house',
  'tech house': 'tech-house',
  'acid house': 'house',
  'progressive house': 'house',
  'afro house': 'house',
  disco: 'disco',
  'nu-disco': 'disco',
  'italo disco': 'disco',
  'uk garage': 'uk-garage',
  garage: 'uk-garage',
  '2-step': 'uk-garage',
  'drum and bass': 'drum-and-bass',
  'drum & bass': 'drum-and-bass',
  'd&b': 'drum-and-bass',
  dnb: 'drum-and-bass',
  jungle: 'jungle',
  breakbeat: 'breakbeat',
  breaks: 'breakbeat',
  dubstep: 'dubstep',
  'bass music': 'bass',
  bass: 'bass',
  grime: 'grime',
  trance: 'trance',
  ambient: 'ambient',
  experimental: 'experimental',
  minimal: 'minimal',
  dub: 'dub',
  reggae: 'reggae',
  ska: 'reggae',
  club: 'club',
  rave: 'rave',
  indie: 'indie',
  'indie rock': 'indie-rock',
  'indie pop': 'indie-pop',
  'post-punk': 'post-punk',
  'post punk': 'post-punk',
  punk: 'punk',
  hardcore: 'punk',
  rock: 'rock',
  'alternative rock': 'rock',
  alternative: 'indie',
  metal: 'metal',
  'heavy metal': 'metal',
  jazz: 'jazz',
  blues: 'blues',
  soul: 'soul',
  funk: 'funk',
  'r&b': 'soul',
  rnb: 'soul',
  'hip hop': 'rap',
  'hip-hop': 'rap',
  rap: 'rap',
  trap: 'rap',
  pop: 'pop',
  synthpop: 'synthpop',
  folk: 'folk',
  acoustic: 'folk',
  classical: 'clásica',
  orchestral: 'clásica',
  opera: 'clásica',
  flamenco: 'flamenco',
  reggaeton: 'reggaeton',
  regueton: 'reggaeton',
  perreo: 'reggaeton',
  dembow: 'reggaeton',
  neoperreo: 'reggaeton',
  latin: 'latin',
  afrobeats: 'afrobeats',
  'world music': 'world',
  tribute: 'tributo',
  covers: 'tributo',
  comedy: 'comedia',
};

const ELECTRONIC_CLUB_TAGS = new Set([
  'electronic',
  'electro',
  'techno',
  'house',
  'tech-house',
  'uk-garage',
  'drum-and-bass',
  'jungle',
  'breakbeat',
  'dubstep',
  'bass',
  'grime',
  'trance',
  'minimal',
  'rave',
]);

export function localizeCountryName(
  countryCode?: string | null,
  fallbackName?: string | null
): string {
  const code = (countryCode ?? '').trim().toUpperCase();
  if (code && COUNTRY_NAME_BY_CODE[code]) {
    return COUNTRY_NAME_BY_CODE[code];
  }
  const fallbackNorm = normalizeText(fallbackName ?? '');
  if (fallbackNorm === 'united kingdom' || fallbackNorm === 'uk') return 'Reino Unido';
  if (fallbackNorm === 'spain') return 'España';
  if (fallbackNorm === 'germany') return 'Alemania';
  if (fallbackNorm === 'netherlands') return 'Países Bajos';
  if (fallbackNorm === 'france') return 'Francia';
  if (fallbackNorm === 'italy') return 'Italia';
  if (fallbackNorm === 'belgium') return 'Bélgica';
  if (fallbackNorm === 'portugal') return 'Portugal';
  return fallbackName?.trim() || code || 'Europa';
}

export function localizeCityName(rawCity?: string | null): string {
  const trimmed = (rawCity ?? '').trim();
  if (!trimmed) return '';
  const norm = normalizeText(trimmed);
  return LOCALIZED_CITY_NAMES[norm] ?? trimmed;
}

export function normalizeGenreTags(
  rawGenres: Array<string | null | undefined>,
  options?: { addElectronicIfClub?: boolean; maxTags?: number }
): string[] {
  const maxTags = options?.maxTags ?? 6;
  const tags: string[] = [];
  const seen = new Set<string>();
  let hasElectronicSubgenre = false;

  const pushTag = (tag: string) => {
    const key = normalizeText(tag);
    if (!key || seen.has(key) || tags.length >= maxTags) return;
    seen.add(key);
    tags.push(tag);
  };

  for (const raw of rawGenres) {
    if (!raw) continue;
    const norm = normalizeText(raw).replace(/\s*\/\s*/g, ' / ');
    if (!norm) continue;
    const mapped = GENRE_TAG_MAP[norm] ?? slugify(norm);
    if (!mapped) continue;
    if (ELECTRONIC_CLUB_TAGS.has(mapped)) {
      hasElectronicSubgenre = true;
    }
    pushTag(mapped);
  }

  if (options?.addElectronicIfClub && hasElectronicSubgenre && !seen.has('electronic')) {
    tags.unshift('electronic');
    if (tags.length > maxTags) {
      tags.pop();
    }
  }

  return tags;
}

/**
 * Resolves a European or Basque venue against canonical `MOCK_VENUES` / `KNOWN_EXTRA_VENUES`
 * before falling back to a deterministic source-scoped venue ID.
 */
export function resolveEuropeanVenue(params: {
  sourcePrefix: 'ra' | 'skiddle';
  sourceVenueId?: string | number | null;
  rawName: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
  sourceUrl?: string;
}): Venue {
  const localizedCity = localizeCityName(params.city) || params.city;
  const normVenue = normalizeText(params.rawName);
  const normCity = normalizeText(localizedCity);

  // 1. Match canonical European & Basque venues (preserving canonical ID, coords, followed flag)
  for (const entry of EUROPEAN_CANONICAL_VENUE_ALIASES) {
    if (entry.patterns.some((p) => normVenue.includes(p))) {
      const canonical = MOCK_VENUES_BY_ID.get(entry.venueId);
      if (canonical) {
        const canonicalCity = normalizeText(canonical.city);
        // Guard against same-named venues in completely different cities (e.g. "Paradiso" in another city)
        if (!normCity || canonicalCity === normCity || normCity.includes(canonicalCity) || canonicalCity.includes(normCity)) {
          return { ...canonical };
        }
      }
    }
  }

  // 2. For Spain/Basque venues, reuse Euskadi canonical resolver (Zentral, Arriaga, Kursaal, etc.)
  if (normalizeText(params.country) === 'espana') {
    const basqueResolved = resolveVenue({
      rawVenueName: params.rawName,
      municipality: localizedCity,
      lat: params.lat,
      lng: params.lng,
    });
    if (
      !basqueResolved.id.startsWith('v-live-') ||
      basqueResolved.lat !== 43.263 ||
      normCity === 'bilbao'
    ) {
      return {
        ...basqueResolved,
        sourceUrl: basqueResolved.sourceUrl ?? params.sourceUrl,
      };
    }
  }

  const venueSlug = slugify(params.rawName) || 'venue';
  const citySlug = slugify(localizedCity) || 'eu';
  const id =
    params.sourceVenueId != null && String(params.sourceVenueId).trim()
      ? `v-${params.sourcePrefix}-${String(params.sourceVenueId).trim()}`
      : `v-live-${venueSlug}-${citySlug}`;

  return {
    id,
    name: params.rawName.trim() || localizedCity,
    city: localizedCity,
    country: params.country,
    lat: params.lat,
    lng: params.lng,
    followed: false,
    sourceUrl: params.sourceUrl,
  };
}

/**
 * Only returns `endsAt` when the event truly spans multiple calendar days (>= 24h duration
 * or explicit multi-day listing count), preventing overnight club marathons (e.g. 12:00 -> 08:00
 * or 22:00 -> 06:00) from expanding across 2 calendar days or being misclassified as festivals.
 */
export function resolveMultiDayEndsAt(
  startsAtIso: string,
  candidateEndIso?: string | null,
  options?: { forceMultiDay?: boolean; maxSpanDays?: number }
): string | undefined {
  if (!candidateEndIso) return undefined;
  const startDateKey = startsAtIso.slice(0, 10);
  const endDateKey = candidateEndIso.slice(0, 10);
  if (!endDateKey || endDateKey <= startDateKey) return undefined;

  const maxSpanDays = options?.maxSpanDays ?? 14;
  const startMs = Date.parse(startsAtIso);
  const endMs = Date.parse(candidateEndIso);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) {
    return options?.forceMultiDay ? candidateEndIso : undefined;
  }

  const durationHours = (endMs - startMs) / (60 * 60 * 1000);
  if (durationHours < 24 && !options?.forceMultiDay) {
    return undefined;
  }

  const spanDays = Math.round(durationHours / 24);
  if (spanDays > maxSpanDays) {
    return undefined;
  }

  return candidateEndIso;
}

/**
 * Shared non-music event filter across all venue parsers and feed assembly.
 * Filters stand-up comedy, monologues, theatre, podcasts, magic, wrestling,
 * bertsolaritza, and well-known Spanish/Basque comedians who regularly play
 * concert venues (Kubik, Jimmy Jazz, Zentral, Kursaal, Santana 27, etc.)
 * under their bare name without the word "monólogo" in the title.
 *
 * IMPORTANT: Always test against event titles/descriptions — NEVER venue names
 * (e.g. "Circo Price" or "Teatro Arriaga" host real music concerts).
 */
export const NON_MUSIC_EVENT_REGEX =
  /\b(?:pro\s*wrestling|wrestling|lucha\s+libre|mon[oó]logos?|stand[\s-]?up|comedy|comedia|humorista|c[oó]mic[oa]s?|noche\s+de\s+risas|club\s+de\s+la\s+comedia|show\s+de\s+humor|show\s+de\s+impro|impro\s+show|teatro\s+de\s+improvisaci[oó]n|open\s+mic\s+(?:de\s+)?(?:comedia|humor)|podcast|charla|hitzaldia|bertso(?:lari|ak|saio)?|antzerki|teatro|zine(?:ma)?|pelikula|cine|cineforum|cuentacuentos|taller(?:es)?\s+infantil|magia|circo|exposicion|exposici[oó]n|this\s+is\s+drag|drag\s+show|ene\s+kantak|pirritx|david\s+guapo|pablo\s+ibarburu|sergio\s+bezos|galder\s+varas|goyo\s+jim[eé]nez|luis\s+piedrahita|ignatius\s+farray|[aá]ngel\s+mart[ií]n|berto\s+romero|dani\s+rovira|eva\s+soriano|j\.?\s*j\.?\s+vaquero|[aá]lex\s+clavero|leo\s+harlem|ernesto\s+sevilla|joaqu[ií]n\s+reyes|pantomima\s+full|miguel\s+lago|agust[ií]n\s+jim[eé]nez|facu\s+d[ií]az|miguel\s+maldonado|susi\s+caramelo|martita\s+de\s+gran[aá]|antton\s+telleria|zuhaitz\s+gurrutxaga|mikel\s+bermejo|iker\s+plazaola|[oó]scar\s+terol|txabi\s+franquesa|dani\s+mateo|miki\s+nadal|jaime\s+caravaca|hovik\s+keuchkerian|mago\s+pop|jorge\s+blass|jandro)\b/i;

const NON_MUSIC_TAG_SET = new Set([
  'comedia',
  'comedy',
  'monologo',
  'stand-up',
  'standup',
  'humor',
  'podcast',
  'teatro',
  'magia',
  'circo',
  'bertsolaritza',
]);

export function isNonMusicEventText(text?: string | null): boolean {
  if (!text) return false;
  return NON_MUSIC_EVENT_REGEX.test(text);
}

export function isNonMusicOnlyTags(tags?: readonly string[] | null): boolean {
  if (!tags || tags.length === 0) return false;
  let hasNonMusic = false;
  for (const tag of tags) {
    const norm = normalizeText(tag);
    if (!norm) continue;
    if (NON_MUSIC_TAG_SET.has(norm)) {
      hasNonMusic = true;
    } else if (norm !== 'euskal-scene') {
      return false;
    }
  }
  return hasNonMusic;
}
