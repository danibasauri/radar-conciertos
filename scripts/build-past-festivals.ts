import fs from 'node:fs';
import path from 'node:path';
import {
  buildArtistCanonicalMap,
  canonicalArtistKey,
  type ArtistNameObservation,
} from '../src/adapters/shared/artistCanonicalization';
import { normalizeText } from '../src/adapters/shared/normalization';
import type {
  EventsFeedPayload,
  PastFestivalEdition,
  PastFestivalsArchiveFile,
  PastFestivalSeries,
} from '../src/types';
import { enrichArtistNamesIntoCache } from './lib/enrichment/enrichArtists';
import { loadLocalEnv } from './lib/env';
import {
  generateGroundedJson,
  generateJsonWithGemini,
  getGeminiApiKey,
} from './lib/geminiGrounding';
import { fetchWithRetry, RADAR_BOT_USER_AGENT, sleep } from './lib/http';

const ARCHIVE_PATH = path.resolve(process.cwd(), 'data/past-festivals.json');
const FEED_PATH = path.resolve(process.cwd(), 'public/events.json');
const SHORT_EDITION_MIN_YEAR = 2021;
const SHORT_EDITION_MIN_ARTISTS = 15;

interface WikiPageSpec {
  lang: 'en' | 'es' | 'pt' | 'ca' | 'it' | 'nl' | 'fr';
  title: string;
}

interface FestivalArchiveTarget {
  id: string;
  name: string;
  city: string;
  country: string;
  venueId?: string;
  venueName: string;
  lat: number;
  lng: number;
  officialUrl: string;
  defaultTags: string[];
  firstYear: number;
  /** Optional final active year for discontinued festivals (e.g. BIME Live 2019) */
  lastYear?: number;
  /** Optional known hiatus/cancelled years beyond standard 2020/2021 COVID years */
  skipYears?: number[];
  wikiPages: WikiPageSpec[];
  /** Optional fallback if Wikipedia lacks edition lineups (uses Gemini Search Grounding) */
  allowGroundingFallback?: boolean;
}

const DEFAULT_COVID_SKIP_YEARS = new Set([2020, 2021]);

const ARCHIVE_TARGETS: FestivalArchiveTarget[] = [
  {
    id: 'fest-bilbao-bbk-live',
    name: 'Bilbao BBK Live',
    city: 'Bilbao',
    country: 'España',
    venueId: 'v-kobetamendi',
    venueName: 'Kobetamendi',
    lat: 43.2591,
    lng: -2.9639,
    officialUrl: 'https://bilbaobbklive.com',
    defaultTags: ['indie', 'indie-rock', 'electronic', 'post-punk', 'euskal-scene'],
    firstYear: 2006,
    wikiPages: [
      { lang: 'es', title: 'Bilbao_BBK_Live' },
      { lang: 'en', title: 'Bilbao_BBK_Live' },
    ],
  },
  {
    id: 'fest-azkena-rock',
    name: 'Azkena Rock Festival',
    city: 'Vitoria-Gasteiz',
    country: 'España',
    venueName: 'Mendizabala',
    lat: 42.8384,
    lng: -2.6852,
    officialUrl: 'https://azkenarockfestival.com',
    defaultTags: ['rock', 'punk', 'post-punk', 'garage-rock', 'euskal-scene'],
    firstYear: 2002,
    wikiPages: [
      { lang: 'es', title: 'Azkena_Rock_Festival' },
      { lang: 'en', title: 'Azkena_Rock_Festival' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-primavera-sound-bcn',
    name: 'Primavera Sound Barcelona',
    city: 'Barcelona',
    country: 'España',
    venueId: 'v-parc-del-forum',
    venueName: 'Parc del Fòrum',
    lat: 41.4106,
    lng: 2.2248,
    officialUrl: 'https://www.primaverasound.com/es/barcelona',
    defaultTags: ['indie', 'indie-rock', 'post-punk', 'electronic', 'experimental'],
    firstYear: 2001,
    wikiPages: [
      { lang: 'en', title: 'Primavera_Sound' },
      { lang: 'es', title: 'Primavera_Sound' },
      { lang: 'en', title: 'Primavera_Sound_2022' },
      { lang: 'en', title: 'Primavera_Sound_2023' },
      { lang: 'en', title: 'Primavera_Sound_2024' },
      { lang: 'en', title: 'Primavera_Sound_2025' },
      { lang: 'en', title: 'Primavera_Sound_2026' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-sonar-barcelona',
    name: 'Sónar Barcelona',
    city: 'Barcelona',
    country: 'España',
    venueName: 'Fira Montjuïc / Fira Gran Via',
    lat: 41.3728,
    lng: 2.1516,
    officialUrl: 'https://sonar.es',
    defaultTags: ['electronic', 'techno', 'club', 'experimental', 'live-av'],
    firstYear: 1994,
    wikiPages: [
      { lang: 'es', title: 'Sónar_(festival)' },
      { lang: 'en', title: 'Sónar' },
      { lang: 'ca', title: 'Sónar' },
      { lang: 'fr', title: 'Sónar' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-kappa-futur',
    name: 'Kappa FuturFestival',
    city: 'Turín',
    country: 'Italia',
    venueId: 'v-parco-dora',
    venueName: 'Parco Dora',
    lat: 45.0897,
    lng: 7.6694,
    officialUrl: 'https://www.kappafuturfestival.it',
    defaultTags: ['electronic', 'techno', 'house', 'club'],
    firstYear: 2012,
    wikiPages: [
      { lang: 'it', title: 'Kappa_FuturFestival' },
      { lang: 'en', title: 'Kappa_FuturFestival' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-dekmantel',
    name: 'Dekmantel Festival',
    city: 'Ámsterdam',
    country: 'Países Bajos',
    venueId: 'v-amsterdamse-bos',
    venueName: 'Amsterdamse Bos',
    lat: 52.3136,
    lng: 4.8303,
    officialUrl: 'https://dekmantelfestival.com',
    defaultTags: ['electronic', 'techno', 'house', 'club', 'uk-garage', 'experimental'],
    firstYear: 2013,
    wikiPages: [
      { lang: 'nl', title: 'Dekmantel' },
      { lang: 'en', title: 'Dekmantel' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-dantz-festival',
    name: 'Dantz Festival',
    city: 'Donostia',
    country: 'España',
    venueId: 'v-dantz-donostia',
    venueName: 'Miramon / Recinto Dantz',
    lat: 43.2896,
    lng: -1.9854,
    officialUrl: 'https://dantz.eu/festival',
    defaultTags: ['electronic', 'techno', 'house', 'club', 'experimental', 'euskal-scene'],
    firstYear: 2017,
    wikiPages: [{ lang: 'es', title: 'Dantz_Festival' }],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-monegros',
    name: 'Monegros Desert Festival',
    city: 'Fraga',
    country: 'España',
    venueName: 'Desierto de los Monegros',
    lat: 41.522,
    lng: 0.3514,
    officialUrl: 'https://monegrosfestival.com',
    defaultTags: ['techno', 'hard-techno', 'electronic', 'rave', 'club'],
    firstYear: 1994,
    skipYears: [2015, 2016, 2017, 2018, 2019, 2020, 2021],
    wikiPages: [
      { lang: 'es', title: 'Monegros_Desert_Festival' },
      { lang: 'en', title: 'Monegros_Desert_Festival' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-fib-benicassim',
    name: 'FIB Benicàssim',
    city: 'Benicàssim',
    country: 'España',
    venueName: 'Recinto de Festivales',
    lat: 40.0566,
    lng: 0.0631,
    officialUrl: 'https://fiberfib.com',
    defaultTags: ['indie', 'indie-rock', 'electronic', 'alternative'],
    firstYear: 1995,
    wikiPages: [
      { lang: 'en', title: 'Festival_Internacional_de_Benicàssim' },
      { lang: 'es', title: 'Festival_Internacional_de_Benicàssim' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-mad-cool',
    name: 'Mad Cool Festival',
    city: 'Madrid',
    country: 'España',
    venueName: 'Iberdrola Music / Villaverde',
    lat: 40.3413,
    lng: -3.7117,
    officialUrl: 'https://madcoolfestival.es',
    defaultTags: ['indie', 'rock', 'alternative', 'electronic'],
    firstYear: 2016,
    wikiPages: [
      { lang: 'es', title: 'Mad_Cool' },
      { lang: 'en', title: 'Mad_Cool' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-nos-alive',
    name: 'NOS Alive',
    city: 'Lisboa',
    country: 'Portugal',
    venueName: 'Passeio Marítimo de Algés',
    lat: 38.6989,
    lng: -9.2301,
    officialUrl: 'https://nosalive.com',
    defaultTags: ['indie', 'indie-rock', 'electronic', 'alternative'],
    firstYear: 2007,
    wikiPages: [
      { lang: 'en', title: 'NOS_Alive_line-ups' },
      { lang: 'en', title: 'NOS_Alive' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-paredes-de-coura',
    name: 'Vodafone Paredes de Coura',
    city: 'Paredes de Coura',
    country: 'Portugal',
    venueName: 'Praia Fluvial do Taboão',
    lat: 41.9087,
    lng: -8.5673,
    officialUrl: 'https://www.paredesdecoura.com',
    defaultTags: ['indie-rock', 'post-punk', 'electronic', 'indie'],
    firstYear: 1993,
    wikiPages: [
      { lang: 'pt', title: 'Festival_de_Paredes_de_Coura' },
      { lang: 'en', title: 'Festival_de_Paredes_de_Coura' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-canelaparty',
    name: 'CanelaParty',
    city: 'Torremolinos',
    country: 'España',
    venueName: 'Recinto Ferial de Torremolinos',
    lat: 36.6219,
    lng: -4.4998,
    officialUrl: 'https://canelaparty.com',
    defaultTags: ['indie-rock', 'post-punk', 'garage-rock', 'punk', 'alternative'],
    firstYear: 2007,
    wikiPages: [{ lang: 'es', title: 'CanelaParty' }],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-tomavistas',
    name: 'Tomavistas',
    city: 'Madrid',
    country: 'España',
    venueName: 'Caja Mágica / Parque Enrique Tierno Galván',
    lat: 40.369,
    lng: -3.6844,
    officialUrl: 'https://tomavistasfestival.com',
    defaultTags: ['indie', 'indie-rock', 'post-punk', 'electronic', 'alternative'],
    firstYear: 2014,
    wikiPages: [{ lang: 'es', title: 'Tomavistas' }],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-resurrection-fest',
    name: 'Resurrection Fest',
    city: 'Viveiro',
    country: 'España',
    venueName: 'Campo de Fútbol de Celeiro',
    lat: 43.6797,
    lng: -7.5896,
    officialUrl: 'https://www.resurrectionfest.es',
    defaultTags: ['metal', 'punk', 'hardcore', 'rock'],
    firstYear: 2006,
    wikiPages: [
      { lang: 'es', title: 'Resurrection_Fest' },
      { lang: 'en', title: 'Resurrection_Fest' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-vina-rock',
    name: 'Viña Rock',
    city: 'Villarrobledo',
    country: 'España',
    venueName: 'Recinto Ferial de Villarrobledo',
    lat: 39.2699,
    lng: -2.6042,
    officialUrl: 'https://www.vina-rock.com',
    defaultTags: ['rock', 'punk', 'rap', 'ska', 'rock-estatal'],
    firstYear: 1996,
    wikiPages: [{ lang: 'es', title: 'Viña_Rock' }],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-ehz',
    name: 'EHZ - Euskal Herria Zuzenean',
    city: 'Euskal Herria',
    country: 'Francia',
    venueName: 'Irisarri / Arberatze',
    lat: 43.2575,
    lng: -1.2333,
    officialUrl: 'https://ehz.eus',
    defaultTags: ['euskal-scene', 'rock', 'punk', 'folk', 'electronic'],
    firstYear: 1996,
    wikiPages: [
      { lang: 'es', title: 'Euskal_Herria_Zuzenean' },
      { lang: 'en', title: 'Euskal_Herria_Zuzenean' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-sonorama-ribera',
    name: 'Sonorama Ribera',
    city: 'Aranda de Duero',
    country: 'España',
    venueName: 'El Picón',
    lat: 41.6704,
    lng: -3.6892,
    officialUrl: 'https://sonoramaribera.com',
    defaultTags: ['indie', 'indie-pop', 'rock', 'indie-espanol'],
    firstYear: 1998,
    wikiPages: [{ lang: 'es', title: 'Sonorama_Ribera' }],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-arenal-sound',
    name: 'Arenal Sound',
    city: 'Burriana',
    country: 'España',
    venueName: 'Playa El Arenal',
    lat: 39.8788,
    lng: -0.0686,
    officialUrl: 'https://www.arenalsound.com',
    defaultTags: ['pop', 'indie-pop', 'urban', 'reggaeton', 'edm'],
    firstYear: 2010,
    wikiPages: [{ lang: 'es', title: 'Arenal_Sound_Festival' }],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-cruilla',
    name: 'Festival Cruïlla',
    city: 'Barcelona',
    country: 'España',
    venueId: 'v-parc-del-forum',
    venueName: 'Parc del Fòrum',
    lat: 41.4106,
    lng: 2.2248,
    officialUrl: 'https://www.cruillabarcelona.com',
    defaultTags: ['indie', 'pop', 'rock', 'electronic'],
    firstYear: 2008,
    wikiPages: [
      { lang: 'ca', title: 'Festival_Cruïlla' },
      { lang: 'es', title: 'Festival_Cruïlla' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-bime-live',
    name: 'BIME Live',
    city: 'Barakaldo',
    country: 'España',
    venueName: 'Bilbao Exhibition Centre (BEC)',
    lat: 43.2873,
    lng: -2.9901,
    officialUrl: 'https://bime.org',
    defaultTags: ['indie', 'electronic', 'post-punk', 'euskal-scene'],
    firstYear: 2013,
    lastYear: 2019,
    wikiPages: [
      { lang: 'es', title: 'BIME_Live' },
      { lang: 'es', title: 'BIME' },
    ],
    allowGroundingFallback: true,
  },
  {
    id: 'fest-glastonbury',
    name: 'Glastonbury Festival',
    city: 'Pilton',
    country: 'Reino Unido',
    venueName: 'Worthy Farm',
    lat: 51.155,
    lng: -2.5856,
    officialUrl: 'https://glastonburyfestivals.co.uk',
    defaultTags: ['indie', 'rock', 'electronic', 'alternative'],
    firstYear: 1970,
    wikiPages: [{ lang: 'en', title: 'Glastonbury_Festival_line-ups' }],
  },
];

interface MediaWikiQueryResponse {
  query?: {
    pages?: Array<{
      missing?: boolean;
      title?: string;
      revisions?: Array<{
        slots?: {
          main?: {
            content?: string;
          };
        };
      }>;
    }>;
  };
}

async function fetchWikipediaWikitext(
  spec: WikiPageSpec
): Promise<{ title: string; url: string; wikitext: string } | null> {
  const apiUrl = `https://${spec.lang}.wikipedia.org/w/api.php?action=query&prop=revisions&rvprop=content&rvslots=main&redirects=1&format=json&formatversion=2&titles=${encodeURIComponent(
    spec.title
  )}`;

  try {
    const res = await fetchWithRetry(apiUrl, {
      timeoutMs: 15_000,
      maxRetries: 2,
      userAgent: `${RADAR_BOT_USER_AGENT} (https://github.com/danibasauri/radar-conciertos)`,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as MediaWikiQueryResponse;
    const page = data.query?.pages?.[0];
    if (!page || page.missing) return null;
    const content = page.revisions?.[0]?.slots?.main?.content;
    if (!content || content.trim().length < 200) return null;
    const resolvedTitle = page.title ?? spec.title;
    return {
      title: resolvedTitle,
      url: `https://${spec.lang}.wikipedia.org/wiki/${encodeURIComponent(
        resolvedTitle.replace(/ /g, '_')
      )}`,
      wikitext: content,
    };
  } catch {
    return null;
  }
}

/**
 * Strips heavy MediaWiki markup (refs, files, citations, HTML comments) while
 * keeping headings, years, dates, tables, and artist links intact.
 */
function cleanWikitext(raw: string): string {
  return raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<ref[^>]*\/>/gi, '')
    .replace(/<ref[^>]*>[\s\S]*?<\/ref>/gi, '')
    .replace(/\[\[(?:File|Image|Archivo|Imagen|Fitxer|Ficheiro):[^\]]+\]\]/gi, '')
    .replace(/\{\{(?:cite|cita|reflist|listaref|control de autoridades|commonscat|commons|official website|authority control|portal)[^}]*\}\}/gi, '')
    .replace(/\[\[[^\]|]+\|([^\]]+)\]\]/g, '$1')
    .replace(/\[\[([^\]]+)\]\]/g, '$1')
    .replace(/'''?/g, '')
    .replace(/<br\s*\/?>/gi, ', ')
    .replace(/<\/?(?:small|big|sup|sub|span|div|center|font|nowiki)[^>]*>/gi, '')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Splits cleaned wikitext into chunks <= maxChars at section/table boundaries
 * so long multi-decade Wikipedia articles are extracted completely without truncation.
 */
function chunkWikitext(cleaned: string, maxChars = 24_000): string[] {
  if (cleaned.length <= maxChars) return [cleaned];

  const blocks = cleaned.split(/\n(?=={2,4}\s|\|-\n)/);
  const chunks: string[] = [];
  let current = '';

  for (const block of blocks) {
    if (block.length > maxChars) {
      if (current.trim()) {
        chunks.push(current.trim());
        current = '';
      }
      for (let i = 0; i < block.length; i += maxChars) {
        chunks.push(block.slice(i, i + maxChars));
      }
      continue;
    }

    if (current.length + block.length + 1 > maxChars && current.trim()) {
      chunks.push(current.trim());
      current = block;
    } else {
      current = current ? `${current}\n${block}` : block;
    }
  }
  if (current.trim()) chunks.push(current.trim());
  return chunks;
}

interface ExtractedEditionsPayload {
  editions?: Array<{
    year?: number;
    startDate?: string | null;
    endDate?: string | null;
    lineup?: string[];
  }>;
}

/**
 * Anti-hallucination guard: checks that an extracted artist name actually appears
 * in the real Wikipedia source text (either exact normalized substring or all
 * significant words present in order/proximity).
 */
function artistExistsInSourceText(
  artistName: string,
  normSource: string
): boolean {
  const normArtist = normalizeText(artistName)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  if (normArtist.length < 2) return false;
  if (normSource.includes(normArtist)) return true;

  const words = normArtist.split(' ').filter((w) => w.length >= 2);
  if (words.length === 0) return false;
  return words.every((w) => normSource.includes(w));
}

function sanitizeLineupList(
  rawLineup: unknown,
  normSource?: string,
  maxArtists = 70
): string[] {
  if (!Array.isArray(rawLineup)) return [];
  const seen = new Set<string>();
  const cleaned: string[] = [];

  for (const raw of rawLineup) {
    if (typeof raw !== 'string') continue;
    const name = raw
      .replace(/\s*\([^)]*(?:cancelad|cancelled|dj set|live|b2b|reemplaz)[^)]*\)/gi, '')
      .replace(/\s+/g, ' ')
      .trim();
    if (name.length < 2 || name.length > 75) continue;
    if (/^(?:tba|tbc|n\/a|various|otros|etc\.?|cancelado|cancelled|none|sin datos)$/i.test(name)) {
      continue;
    }
    const key = normalizeText(name);
    if (!key || seen.has(key)) continue;
    if (normSource && !artistExistsInSourceText(name, normSource)) {
      continue;
    }
    seen.add(key);
    cleaned.push(name);
    if (cleaned.length >= maxArtists) break;
  }

  return cleaned;
}

function isValidPastDate(dateStr: unknown, maxDateKey: string): dateStr is string {
  if (typeof dateStr !== 'string') return false;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return false;
  return dateStr < maxDateKey;
}

function isReasonableFestivalSpan(startDate: string, endDate: string): boolean {
  const startMs = Date.parse(`${startDate}T12:00:00Z`);
  const endMs = Date.parse(`${endDate}T12:00:00Z`);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return false;
  const days = (endMs - startMs) / (24 * 60 * 60 * 1000);
  return days > 0 && days <= 11;
}

async function extractEditionsFromWikitext(
  target: FestivalArchiveTarget,
  page: { title: string; url: string; wikitext: string },
  todayKey: string
): Promise<PastFestivalEdition[]> {
  const cleaned = cleanWikitext(page.wikitext);
  const normSource = normalizeText(cleaned).replace(/[^a-z0-9]+/g, ' ');
  const chunks = chunkWikitext(cleaned, 24_000);
  const maxYear = Number.parseInt(todayKey.slice(0, 4), 10);

  const byYear = new Map<number, PastFestivalEdition>();

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const prompt = `Eres un extractor estructurado estricto. Analiza ÚNICAMENTE el fragmento de Wikipedia de "${target.name}" (${target.city}, ${target.country}) y extrae todas las ediciones PASADAS (año <= ${maxYear}, fecha < ${todayKey}) con sus fechas y artistas mencionados LITERALMENTE en el texto.

REGLAS ESTRICTAS:
1. Devuelve SOLO JSON válido con el esquema:
{
  "editions": [
    {
      "year": 2019,
      "startDate": "2019-07-11",
      "endDate": "2019-07-13",
      "lineup": ["Headliner 1", "Headliner 2", "Artista 3"]
    }
  ]
}
2. PROHIBIDO inventar artistas o completar de memoria. Solo incluye artistas que aparezcan explícitamente en el texto de abajo para esa edición.
3. Si una edición fue cancelada por COVID (ej. 2020 o 2021) y no se celebró, NO la incluyas.
4. Si un año aparece con cartel pero sin días exactos, estima el mes típico del festival solo si el mes sí aparece en el texto (ej. "julio 2008" -> "2008-07-10"), o usa "YYYY-07-01" si no hay fecha exacta.
5. Ordena "lineup" poniendo primero los cabezas de cartel / headliners y luego el resto (hasta 70 artistas por edición).
6. Si en este fragmento no hay datos de ediciones/carteles, devuelve {"editions": []}.

FRAGMENTO DE WIKIPEDIA (${page.title}, parte ${i + 1}/${chunks.length}):
${chunk}`;

    try {
      const extracted = await generateJsonWithGemini<ExtractedEditionsPayload>(
        prompt,
        {
          timeoutMs: 35_000,
          temperature: 0,
        }
      );

      for (const rawEd of extracted?.editions ?? []) {
        const year =
          typeof rawEd.year === 'number' && Number.isInteger(rawEd.year)
            ? rawEd.year
            : typeof rawEd.startDate === 'string'
            ? Number.parseInt(rawEd.startDate.slice(0, 4), 10)
            : Number.NaN;
        if (
          Number.isNaN(year) ||
          year < target.firstYear ||
          year > maxYear
        ) {
          continue;
        }

        const lineup = sanitizeLineupList(rawEd.lineup, normSource, 70);
        if (lineup.length < 3) continue;

        const startDate = isValidPastDate(rawEd.startDate, todayKey)
          ? rawEd.startDate
          : `${year}-07-01`;
        if (startDate >= todayKey) continue;

        const endDate =
          isValidPastDate(rawEd.endDate, todayKey) &&
          isReasonableFestivalSpan(startDate, rawEd.endDate)
            ? rawEd.endDate
            : undefined;

        const existing = byYear.get(year);
        if (!existing) {
          byYear.set(year, {
            year,
            startDate,
            ...(endDate ? { endDate } : {}),
            lineup,
            sourceUrl: page.url,
          });
        } else {
          // Merge lineups across chunks/pages preserving order and preferring exact non-placeholder dates
          const mergedLineup = sanitizeLineupList(
            [...existing.lineup, ...lineup],
            undefined,
            75
          );
          const existingIsPlaceholder = existing.startDate.endsWith('-07-01');
          const nextIsPlaceholder = startDate.endsWith('-07-01');
          byYear.set(year, {
            year,
            startDate:
              existingIsPlaceholder && !nextIsPlaceholder
                ? startDate
                : existing.startDate,
            endDate: endDate ?? existing.endDate,
            lineup: mergedLineup,
            sourceUrl: existing.sourceUrl ?? page.url,
          });
        }
      }
    } catch (err) {
      console.warn(
        `  [warn] chunk ${i + 1}/${chunks.length} failed for ${page.title}: ${
          err instanceof Error ? err.message : String(err)
        }`
      );
    }

    if (i + 1 < chunks.length) {
      await sleep(700);
    }
  }

  return Array.from(byYear.values()).sort((a, b) => b.year - a.year);
}

async function extractEditionsWithGroundingFallback(
  target: FestivalArchiveTarget,
  todayKey: string
): Promise<PastFestivalEdition[]> {
  const maxYear = Number.parseInt(todayKey.slice(0, 4), 10);
  const prompt = `Usa Google Search para recopilar las ediciones pasadas (${target.firstYear}–${maxYear}, anteriores a ${todayKey}) del festival "${target.name}" (${target.city}, ${target.country}, ${target.officialUrl}).

Devuelve ÚNICAMENTE JSON válido:
{
  "editions": [
    {
      "year": 2024,
      "startDate": "2024-08-02",
      "endDate": "2024-08-04",
      "lineup": ["Artista 1", "Artista 2"]
    }
  ]
}

Reglas:
- Incluye solo ediciones realmente celebradas (omite canceladas) y solo artistas reales confirmados en el cartel de cada edición (entre 10 y 35 artistas destacados por edición).
- Ordena de más reciente a más antigua.`;

  try {
    const res = await generateGroundedJson<ExtractedEditionsPayload>(prompt, {
      timeoutMs: 35_000,
    });
    const editions: PastFestivalEdition[] = [];
    const seenYears = new Set<number>();

    for (const rawEd of res?.editions ?? []) {
      const year =
        typeof rawEd.year === 'number' && Number.isInteger(rawEd.year)
          ? rawEd.year
          : Number.NaN;
      if (
        Number.isNaN(year) ||
        year < target.firstYear ||
        year > maxYear ||
        seenYears.has(year)
      ) {
        continue;
      }
      const lineup = sanitizeLineupList(rawEd.lineup, undefined, 45);
      if (lineup.length < 3) continue;
      const startDate = isValidPastDate(rawEd.startDate, todayKey)
        ? rawEd.startDate
        : `${year}-07-01`;
      if (startDate >= todayKey) continue;
      const endDate =
        isValidPastDate(rawEd.endDate, todayKey) && rawEd.endDate > startDate
          ? rawEd.endDate
          : undefined;
      seenYears.add(year);
      editions.push({
        year,
        startDate,
        ...(endDate ? { endDate } : {}),
        lineup,
        sourceUrl: target.officialUrl,
      });
    }

    return editions.sort((a, b) => b.year - a.year);
  } catch (err) {
    console.warn(
      `  [warn] grounding fallback failed for ${target.name}: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return [];
  }
}

function mergeEditions(
  existing: PastFestivalEdition[],
  incoming: PastFestivalEdition[]
): PastFestivalEdition[] {
  const byYear = new Map<number, PastFestivalEdition>();
  for (const ed of existing) {
    byYear.set(ed.year, ed);
  }
  for (const ed of incoming) {
    const prev = byYear.get(ed.year);
    if (!prev) {
      byYear.set(ed.year, ed);
      continue;
    }
    const mergedLineup = sanitizeLineupList(
      [...prev.lineup, ...ed.lineup],
      undefined,
      75
    );
    const prevIsPlaceholder = prev.startDate.endsWith('-07-01');
    const nextIsPlaceholder = ed.startDate.endsWith('-07-01');
    byYear.set(ed.year, {
      year: ed.year,
      startDate:
        prevIsPlaceholder && !nextIsPlaceholder ? ed.startDate : prev.startDate,
      endDate: prev.endDate ?? ed.endDate,
      lineup: mergedLineup,
      sourceUrl: prev.sourceUrl ?? ed.sourceUrl,
    });
  }
  return Array.from(byYear.values()).sort((a, b) => b.year - a.year);
}

interface SingleEditionGroundedPayload {
  startDate?: string | null;
  endDate?: string | null;
  lineup?: string[];
}

/**
 * Enriches an incomplete OR missing past festival edition using Gemini + Google Search Grounding.
 */
async function enrichSingleShortEditionWithGrounding(
  target: FestivalArchiveTarget,
  edition: PastFestivalEdition,
  todayKey: string
): Promise<PastFestivalEdition | null> {
  const existingHint = edition.lineup.slice(0, 12).join(', ');
  const hintLine = existingHint
    ? `Algunos artistas ya conocidos de esa edición: ${existingHint}.\n`
    : '';
  const prompt = `Usa Google Search para obtener las fechas exactas y el cartel completo confirmado de la edición ${edition.year} del festival "${target.name}" (${target.city}, ${target.country}, web: ${target.officialUrl}).
${hintLine}
Devuelve ÚNICAMENTE JSON válido con este esquema:
{
  "startDate": "${edition.year}-07-10",
  "endDate": "${edition.year}-07-12",
  "lineup": ["Headliner 1", "Headliner 2", "Artista 3", "..."]
}

Reglas estrictas:
- Incluye SOLO artistas reales que actuaron o estuvieron confirmados oficialmente en "${target.name} ${edition.year}" (entre 25 y 60 artistas, empezando por cabezas de cartel y luego el resto del cartel).
- NO mezcles artistas de otros años ni inventes nombres.
- Si "${target.name}" NO se celebró en ${edition.year} (cancelado o año de pausa), devuelve {"lineup": []}.
- Si el cartel completo de ${edition.year} no está disponible en fuentes fiables, incluye solo los artistas realmente verificados.`;

  try {
    const res = await generateGroundedJson<SingleEditionGroundedPayload>(prompt, {
      timeoutMs: 35_000,
      temperature: 0,
    });
    const groundedLineup = sanitizeLineupList(res?.lineup, undefined, 70);
    const minRequired = edition.lineup.length === 0 ? 5 : edition.lineup.length + 1;
    if (groundedLineup.length < minRequired) {
      return null;
    }

    const mergedLineup = sanitizeLineupList(
      [...edition.lineup, ...groundedLineup],
      undefined,
      75
    );
    const prevIsPlaceholder = edition.startDate.endsWith('-07-01');
    const validStart =
      isValidPastDate(res?.startDate, todayKey) &&
      res.startDate.startsWith(`${edition.year}-`)
        ? res.startDate
        : undefined;
    const nextStart =
      prevIsPlaceholder && validStart ? validStart : edition.startDate;
    const validEnd =
      isValidPastDate(res?.endDate, todayKey) &&
      isReasonableFestivalSpan(nextStart, res.endDate)
        ? res.endDate
        : undefined;

    return {
      year: edition.year,
      startDate: nextStart,
      ...(validEnd ?? edition.endDate
        ? { endDate: validEnd ?? edition.endDate }
        : {}),
      lineup: mergedLineup,
      sourceUrl: edition.sourceUrl ?? target.officialUrl,
    };
  } catch (err) {
    console.warn(
      `  [warn] grounding single edition ${target.name} ${edition.year} failed: ${
        err instanceof Error ? err.message : String(err)
      }`
    );
    return null;
  }
}

function loadFeedSeedArtistTags(): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  try {
    if (!fs.existsSync(FEED_PATH)) return map;
    const feed = JSON.parse(
      fs.readFileSync(FEED_PATH, 'utf8')
    ) as EventsFeedPayload;
    for (const artist of feed.artists ?? []) {
      if (!artist?.name || !Array.isArray(artist.tags) || artist.tags.length === 0) {
        continue;
      }
      const key = normalizeText(artist.name);
      if (key && !map[key]) {
        map[key] = artist.tags.slice(0, 5);
      }
    }
  } catch {
    // Non-fatal
  }
  return map;
}

function collectAllArchiveArtistNames(festivals: PastFestivalSeries[]): string[] {
  // Prioritize billing rank across recent editions (2022+ headliners of ALL festivals first,
  // then 2016-2021 headliners, then deeper slots) so every festival's key onboarding artists
  // get 100% tags + Deezer similarArtists coverage even under capped lookup budgets.
  const recentEditions: PastFestivalEdition[] = [];
  const midEditions: PastFestivalEdition[] = [];
  const olderEditions: PastFestivalEdition[] = [];

  for (const series of festivals) {
    for (const edition of series.editions) {
      if (edition.year >= 2022) recentEditions.push(edition);
      else if (edition.year >= 2016) midEditions.push(edition);
      else olderEditions.push(edition);
    }
  }

  const interleaveBySlot = (editions: PastFestivalEdition[]): string[] => {
    const sorted = [...editions].sort((a, b) => b.year - a.year);
    const maxLen = sorted.reduce((m, e) => Math.max(m, e.lineup.length), 0);
    const out: string[] = [];
    for (let slot = 0; slot < maxLen; slot += 1) {
      for (const ed of sorted) {
        if (slot < ed.lineup.length) {
          out.push(ed.lineup[slot]);
        }
      }
    }
    return out;
  };

  return [
    ...interleaveBySlot(recentEditions),
    ...interleaveBySlot(midEditions),
    ...interleaveBySlot(olderEditions),
  ];
}

function readExistingArchive(): PastFestivalsArchiveFile {
  if (!fs.existsSync(ARCHIVE_PATH)) {
    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      festivals: [],
    };
  }
  return JSON.parse(
    fs.readFileSync(ARCHIVE_PATH, 'utf8')
  ) as PastFestivalsArchiveFile;
}

/**
 * Canonicalizes artist spellings across all historical festival editions and `artistTags`
 * using the shared Tier 1 + Tier 2 artist canonicalizer (removing Wikipedia typos like
 * "Red Hot Chilli Peppers" -> "Red Hot Chili Peppers" and formatting variants like
 * "2 Many DJ's" / "2ManyDJs" -> "2manydjs").
 */
export function canonicalizePastFestivalsArchive(
  archive: PastFestivalsArchiveFile,
  extraObservations: ArtistNameObservation[] = []
): {
  archive: PastFestivalsArchiveFile;
  replacedSlots: number;
  mergedClustersCount: number;
} {
  const observations: ArtistNameObservation[] = [...extraObservations];
  for (const series of archive.festivals ?? []) {
    for (const edition of series.editions ?? []) {
      for (const rawName of edition.lineup ?? []) {
        const clean = rawName.replace(/\s+/g, ' ').trim();
        if (clean) observations.push({ name: clean, weight: 1 });
      }
    }
  }

  const canonMap = buildArtistCanonicalMap(observations);
  let replacedSlots = 0;

  const festivals: PastFestivalSeries[] = (archive.festivals ?? []).map(
    (series) => ({
      ...series,
      editions: (series.editions ?? []).map((edition) => {
        const nextLineup: string[] = [];
        const seenKeys = new Set<string>();
        for (const rawName of edition.lineup ?? []) {
          const clean = rawName.replace(/\s+/g, ' ').trim();
          if (!clean) continue;
          const rawKey = canonicalArtistKey(clean);
          const clusterKey =
            (rawKey && canonMap.keyToCanonicalKey.get(rawKey)) || rawKey;
          const canonicalName =
            (clusterKey && canonMap.canonicalNameByKey.get(clusterKey)) || clean;
          const dedupKey = clusterKey || normalizeText(canonicalName);
          if (canonicalName !== clean) replacedSlots += 1;
          if (seenKeys.has(dedupKey)) continue;
          seenKeys.add(dedupKey);
          nextLineup.push(canonicalName);
        }
        return {
          ...edition,
          lineup: nextLineup,
        };
      }),
    })
  );

  // Re-key and merge artistTags under canonical normalized names
  const nextArtistTags: Record<string, string[]> = {};
  for (const [rawKey, tags] of Object.entries(archive.artistTags ?? {})) {
    if (!Array.isArray(tags) || tags.length === 0) continue;
    const cKey = canonicalArtistKey(rawKey);
    const clusterKey = (cKey && canonMap.keyToCanonicalKey.get(cKey)) || cKey;
    const canonicalName = clusterKey
      ? canonMap.canonicalNameByKey.get(clusterKey)
      : undefined;
    const targetKey = canonicalName ? normalizeText(canonicalName) : rawKey;
    if (!targetKey) continue;

    const existing = nextArtistTags[targetKey] ?? [];
    const seen = new Set(existing.map(normalizeText));
    const merged = [...existing];
    for (const tag of tags) {
      const tk = normalizeText(tag);
      if (!tk || seen.has(tk)) continue;
      seen.add(tk);
      merged.push(tag);
      if (merged.length >= 5) break;
    }
    if (merged.length > 0) {
      nextArtistTags[targetKey] = merged;
    }
  }

  const sortedArtistTags: Record<string, string[]> = {};
  for (const key of Object.keys(nextArtistTags).sort((a, b) => a.localeCompare(b))) {
    sortedArtistTags[key] = nextArtistTags[key];
  }

  // Re-key and merge artistSimilar under canonical normalized names
  const nextArtistSimilar: Record<string, string[]> = {};
  for (const [rawKey, simList] of Object.entries(archive.artistSimilar ?? {})) {
    if (!Array.isArray(simList) || simList.length === 0) continue;
    const cKey = canonicalArtistKey(rawKey);
    const clusterKey = (cKey && canonMap.keyToCanonicalKey.get(cKey)) || cKey;
    const canonicalName = clusterKey
      ? canonMap.canonicalNameByKey.get(clusterKey)
      : undefined;
    const targetKey = canonicalName ? normalizeText(canonicalName) : rawKey;
    if (!targetKey) continue;

    const existing = nextArtistSimilar[targetKey] ?? [];
    const seen = new Set(existing.map(normalizeText));
    const merged = [...existing];
    for (const sim of simList) {
      const clean = typeof sim === 'string' ? sim.trim() : '';
      const sk = normalizeText(clean);
      if (!sk || seen.has(sk)) continue;
      seen.add(sk);
      merged.push(clean);
      if (merged.length >= 8) break;
    }
    if (merged.length > 0) {
      nextArtistSimilar[targetKey] = merged;
    }
  }

  const sortedArtistSimilar: Record<string, string[]> = {};
  for (const key of Object.keys(nextArtistSimilar).sort((a, b) => a.localeCompare(b))) {
    sortedArtistSimilar[key] = nextArtistSimilar[key];
  }

  return {
    archive: {
      ...archive,
      festivals,
      ...(Object.keys(sortedArtistTags).length > 0
        ? { artistTags: sortedArtistTags }
        : {}),
      ...(Object.keys(sortedArtistSimilar).length > 0
        ? { artistSimilar: sortedArtistSimilar }
        : {}),
    },
    replacedSlots,
    mergedClustersCount: canonMap.mergedClusters.length,
  };
}

function writeArchive(archive: PastFestivalsArchiveFile): void {
  fs.mkdirSync(path.dirname(ARCHIVE_PATH), { recursive: true });
  fs.writeFileSync(ARCHIVE_PATH, `${JSON.stringify(archive, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  loadLocalEnv();
  const argv = process.argv.slice(2);
  const force = argv.includes('--force');
  const fillShort = argv.includes('--fill-short');
  const fillMissingYears = argv.includes('--fill-missing-years');
  const fillSimilar = argv.includes('--fill-similar');
  const tagsOnly = argv.includes('--tags-only');
  const skipTags = argv.includes('--skip-tags');
  const skipGemini = argv.includes('--skip-gemini');
  const cleanOnly = argv.includes('--clean-only');
  const minYearIdx = argv.indexOf('--min-year');
  const minYearOverride =
    minYearIdx >= 0 && argv[minYearIdx + 1]
      ? Number.parseInt(argv[minYearIdx + 1], 10)
      : Number.NaN;
  const maxSimilarIdx = argv.indexOf('--max-similar');
  const maxSimilarLookups = fillSimilar
    ? maxSimilarIdx >= 0 && argv[maxSimilarIdx + 1]
      ? Math.max(1, Number.parseInt(argv[maxSimilarIdx + 1], 10) || 400)
      : 400
    : 0;
  const onlyIdx = argv.indexOf('--only');
  const onlyIds =
    onlyIdx >= 0 && argv[onlyIdx + 1]
      ? new Set(
          argv[onlyIdx + 1]
            .split(',')
            .map((s) => s.trim())
            .filter(Boolean)
        )
      : null;

  if (cleanOnly) {
    const existingArchive = readExistingArchive();
    const allowedIds = new Set(ARCHIVE_TARGETS.map((t) => t.id));
    const filtered: PastFestivalsArchiveFile = {
      ...existingArchive,
      festivals: existingArchive.festivals.filter((f) => allowedIds.has(f.id)),
    };
    const cleaned = canonicalizePastFestivalsArchive(filtered);
    writeArchive({
      ...cleaned.archive,
      generatedAt: new Date().toISOString(),
    });
    console.log(
      `[clean-only] Canonicalized ${cleaned.mergedClustersCount} artist variant cluster(s) (${cleaned.replacedSlots} lineup slots normalized) in ${path.relative(
        process.cwd(),
        ARCHIVE_PATH
      )}`
    );
    return;
  }

  if (!getGeminiApiKey() && !tagsOnly) {
    console.error(
      '[build-past-festivals] Missing GEMINI_API_KEY / EXPO_PUBLIC_GEMINI_API_KEY.'
    );
    process.exitCode = 1;
    return;
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  const currentMaxYear = Number.parseInt(todayKey.slice(0, 4), 10);
  const shortMinYear = Number.isInteger(minYearOverride)
    ? minYearOverride
    : SHORT_EDITION_MIN_YEAR;
  const missingMinYear = Number.isInteger(minYearOverride)
    ? minYearOverride
    : 2018;
  const existingArchive = readExistingArchive();
  const existingArtistTags = existingArchive.artistTags ?? {};
  const existingArtistSimilar = existingArchive.artistSimilar ?? {};
  const bySeriesId = new Map<string, PastFestivalSeries>(
    existingArchive.festivals.map((f) => [f.id, f])
  );

  const targets = onlyIds
    ? ARCHIVE_TARGETS.filter((t) => onlyIds.has(t.id))
    : ARCHIVE_TARGETS;

  const saveIncremental = (
    artistTagsMap = existingArtistTags,
    artistSimilarMap = existingArtistSimilar
  ) => {
    const ordered = ARCHIVE_TARGETS.map((t) => bySeriesId.get(t.id)).filter(
      (s): s is PastFestivalSeries => Boolean(s && s.editions.length > 0)
    );
    writeArchive({
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      festivals: ordered,
      ...(Object.keys(artistTagsMap).length > 0
        ? { artistTags: artistTagsMap }
        : {}),
      ...(Object.keys(artistSimilarMap).length > 0
        ? { artistSimilar: artistSimilarMap }
        : {}),
    });
  };

  if (!tagsOnly) {
    for (const target of targets) {
      const existingSeries = bySeriesId.get(target.id);
      const needsWikiFetch =
        force || !existingSeries || existingSeries.editions.length < 3;

      let collected: PastFestivalEdition[] = existingSeries?.editions ?? [];

      if (needsWikiFetch) {
        console.log(`[fetch] ${target.name} (${target.city})...`);
        for (const pageSpec of target.wikiPages) {
          const page = await fetchWikipediaWikitext(pageSpec);
          if (!page) {
            console.log(`  - ${pageSpec.lang}:${pageSpec.title} (not found)`);
            continue;
          }
          console.log(
            `  - ${pageSpec.lang}:${page.title} (${page.wikitext.length} chars)`
          );
          const extracted = await extractEditionsFromWikitext(
            target,
            page,
            todayKey
          );
          console.log(`    -> extracted ${extracted.length} editions`);
          collected = mergeEditions(collected, extracted);
          await sleep(500);
        }

        if (collected.length < 3 && target.allowGroundingFallback) {
          console.log(
            `  - trying Search Grounding fallback for ${target.name}...`
          );
          const grounded = await extractEditionsWithGroundingFallback(
            target,
            todayKey
          );
          console.log(`    -> grounded ${grounded.length} editions`);
          collected = mergeEditions(collected, grounded);
        }
      } else if (!fillShort && !fillMissingYears) {
        console.log(
          `[skip] ${target.name} already cached (${existingSeries.editions.length} editions)`
        );
      }

      // Fill completely missing recent years via Search Grounding when `--fill-missing-years` is passed
      if (fillMissingYears && target.allowGroundingFallback) {
        const existingYearSet = new Set(collected.map((e) => e.year));
        const customSkip = new Set(target.skipYears ?? []);
        const startY = Math.max(target.firstYear, missingMinYear);
        const endY = Math.min(currentMaxYear, target.lastYear ?? currentMaxYear);
        const missingYears: number[] = [];
        for (let y = endY; y >= startY; y -= 1) {
          if (existingYearSet.has(y)) continue;
          if (DEFAULT_COVID_SKIP_YEARS.has(y) || customSkip.has(y)) continue;
          missingYears.push(y);
        }

        if (missingYears.length > 0) {
          console.log(
            `[fill-missing] ${target.name}: fetching ${missingYears.length} missing edition(s) (${missingYears.join(', ')})...`
          );
          for (const year of missingYears) {
            const enriched = await enrichSingleShortEditionWithGrounding(
              target,
              {
                year,
                startDate: `${year}-07-01`,
                lineup: [],
                sourceUrl: target.officialUrl,
              },
              todayKey
            );
            if (enriched) {
              console.log(
                `    -> ${target.name} ${year}: +${enriched.lineup.length} artists (${enriched.startDate})`
              );
              collected = mergeEditions(collected, [enriched]);
            } else {
              console.log(`    -> ${target.name} ${year}: not found / not held`);
            }
            await sleep(750);
          }
        }
      }

      // Enrich incomplete recent editions (< 15 artists since shortMinYear) via Search Grounding
      if ((fillShort || needsWikiFetch) && collected.length > 0) {
        const shortEditions = collected.filter(
          (ed) =>
            ed.year >= shortMinYear &&
            ed.lineup.length < SHORT_EDITION_MIN_ARTISTS
        );
        if (shortEditions.length > 0) {
          console.log(
            `[fill-short] ${target.name}: enriching ${shortEditions.length} short edition(s) (${shortEditions
              .map((e) => `${e.year}:${e.lineup.length}`)
              .join(', ')})...`
          );
          for (const shortEd of shortEditions) {
            const enriched = await enrichSingleShortEditionWithGrounding(
              target,
              shortEd,
              todayKey
            );
            if (enriched) {
              console.log(
                `    -> ${target.name} ${shortEd.year}: ${shortEd.lineup.length} -> ${enriched.lineup.length} artists`
              );
              collected = mergeEditions(collected, [enriched]);
            }
            await sleep(700);
          }
        }
      }

      if (collected.length > 0) {
        const years = collected.map((e) => e.year);
        const totalActs = collected.reduce((sum, e) => sum + e.lineup.length, 0);
        console.log(
          `  [ok] ${target.name}: ${collected.length} editions (${Math.min(
            ...years
          )}–${Math.max(...years)}), ${totalActs} artist slots`
        );
        bySeriesId.set(target.id, {
          id: target.id,
          name: target.name,
          city: target.city,
          country: target.country,
          ...(target.venueId ? { venueId: target.venueId } : {}),
          venueName: target.venueName,
          lat: target.lat,
          lng: target.lng,
          officialUrl: target.officialUrl,
          defaultTags: target.defaultTags,
          editions: collected,
        });
        saveIncremental();
      } else {
        console.log(`  [empty] ${target.name}: no past editions extracted`);
      }
    }
  }

  // Enrich artist genre/style tags + optional similarArtists across all past festival editions
  if (!skipTags) {
    const currentArchive = readExistingArchive();
    const allNames = collectAllArchiveArtistNames(currentArchive.festivals);
    const seedTagsByNormName = loadFeedSeedArtistTags();
    console.log(
      `[enrich-tags] Checking style tags${fillSimilar ? ' + Deezer similarArtists' : ''} for historical festival artists...`
    );
    const maxBatchesIdx = argv.indexOf('--max-batches');
    const maxGeminiBatches =
      maxBatchesIdx >= 0 && argv[maxBatchesIdx + 1]
        ? Math.max(1, Number.parseInt(argv[maxBatchesIdx + 1], 10) || 40)
        : 40;
    const tagRes = await enrichArtistNamesIntoCache(allNames, {
      seedTagsByNormName,
      maxGeminiBatches,
      geminiBatchSize: 30,
      delayBetweenBatchesMs: 4_200,
      skipGemini,
      maxSimilarLookups,
      similarDelayMs: 220,
      onProgress: (msg) => console.log(`[enrich-tags] ${msg}`),
    });
    console.log(
      `[enrich-tags] Tagged ${tagRes.taggedCount}/${tagRes.totalUnique} unique past-festival artists (cache hits=${tagRes.cacheHits}, gemini=${tagRes.geminiEnriched}, similar=${tagRes.similarCount} [+${tagRes.similarDeezerEnriched} deezer])`
    );
    writeArchive({
      ...currentArchive,
      generatedAt: new Date().toISOString(),
      artistTags: tagRes.artistTags,
      ...(Object.keys(tagRes.artistSimilar).length > 0
        ? { artistSimilar: tagRes.artistSimilar }
        : {}),
    });
  }

  const finalArchiveRaw = readExistingArchive();
  const allowedIds = new Set(ARCHIVE_TARGETS.map((t) => t.id));
  const { archive: finalArchive, mergedClustersCount, replacedSlots } =
    canonicalizePastFestivalsArchive({
      ...finalArchiveRaw,
      festivals: finalArchiveRaw.festivals.filter((f) => allowedIds.has(f.id)),
    });
  writeArchive({
    ...finalArchive,
    generatedAt: new Date().toISOString(),
  });
  const totalEditions = finalArchive.festivals.reduce(
    (sum, f) => sum + f.editions.length,
    0
  );
  const taggedArtistCount = Object.keys(finalArchive.artistTags ?? {}).length;
  const similarArtistCount = Object.keys(finalArchive.artistSimilar ?? {}).length;
  console.log(
    `[done] Saved ${finalArchive.festivals.length} festivals / ${totalEditions} historical editions / ${taggedArtistCount} tagged / ${similarArtistCount} similar artists (${mergedClustersCount} variant clusters, ${replacedSlots} normalized slots) to ${path.relative(
      process.cwd(),
      ARCHIVE_PATH
    )}`
  );
}

main().catch((err) => {
  console.error('[build-past-festivals] Fatal:', err);
  process.exitCode = 1;
});
