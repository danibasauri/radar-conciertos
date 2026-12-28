import fs from 'node:fs';
import path from 'node:path';
import { normalizeText } from '../src/adapters/shared/normalization';
import type {
  PastFestivalEdition,
  PastFestivalsArchiveFile,
  PastFestivalSeries,
} from '../src/types';
import { loadLocalEnv } from './lib/env';
import {
  generateGroundedJson,
  generateJsonWithGemini,
  getGeminiApiKey,
} from './lib/geminiGrounding';
import { fetchWithRetry, RADAR_BOT_USER_AGENT, sleep } from './lib/http';

const ARCHIVE_PATH = path.resolve(process.cwd(), 'data/past-festivals.json');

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
  wikiPages: WikiPageSpec[];
  /** Optional fallback if Wikipedia lacks edition lineups (uses Gemini Search Grounding) */
  allowGroundingFallback?: boolean;
}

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
  },
  {
    id: 'fest-primavera-porto',
    name: 'Primavera Sound Porto',
    city: 'Oporto',
    country: 'Portugal',
    venueName: 'Parque da Cidade',
    lat: 41.1687,
    lng: -8.6801,
    officialUrl: 'https://www.primaverasound.com/es/porto',
    defaultTags: ['indie', 'indie-rock', 'post-punk', 'electronic'],
    firstYear: 2012,
    wikiPages: [
      { lang: 'pt', title: 'Primavera_Sound_Porto' },
      { lang: 'en', title: 'Primavera_Sound_Porto' },
      { lang: 'pt', title: 'NOS_Primavera_Sound' },
    ],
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
    wikiPages: [
      { lang: 'es', title: 'BIME_Live' },
      { lang: 'es', title: 'BIME' },
    ],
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

function writeArchive(archive: PastFestivalsArchiveFile): void {
  fs.mkdirSync(path.dirname(ARCHIVE_PATH), { recursive: true });
  fs.writeFileSync(ARCHIVE_PATH, `${JSON.stringify(archive, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  loadLocalEnv();
  const argv = process.argv.slice(2);
  const force = argv.includes('--force');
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

  if (!getGeminiApiKey()) {
    console.error(
      '[build-past-festivals] Missing GEMINI_API_KEY / EXPO_PUBLIC_GEMINI_API_KEY.'
    );
    process.exitCode = 1;
    return;
  }

  const todayKey = new Date().toISOString().slice(0, 10);
  const existingArchive = readExistingArchive();
  const bySeriesId = new Map<string, PastFestivalSeries>(
    existingArchive.festivals.map((f) => [f.id, f])
  );

  const targets = onlyIds
    ? ARCHIVE_TARGETS.filter((t) => onlyIds.has(t.id))
    : ARCHIVE_TARGETS;

  for (const target of targets) {
    const existingSeries = bySeriesId.get(target.id);
    if (
      !force &&
      existingSeries &&
      existingSeries.editions.length >= 3
    ) {
      console.log(
        `[skip] ${target.name} already cached (${existingSeries.editions.length} editions)`
      );
      continue;
    }

    console.log(`[fetch] ${target.name} (${target.city})...`);
    let collected: PastFestivalEdition[] = existingSeries?.editions ?? [];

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
      console.log(`  - trying Search Grounding fallback for ${target.name}...`);
      const grounded = await extractEditionsWithGroundingFallback(
        target,
        todayKey
      );
      console.log(`    -> grounded ${grounded.length} editions`);
      collected = mergeEditions(collected, grounded);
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

      // Persist incrementally after each festival so progress is never lost
      const ordered = ARCHIVE_TARGETS.map((t) => bySeriesId.get(t.id)).filter(
        (s): s is PastFestivalSeries => Boolean(s && s.editions.length > 0)
      );
      writeArchive({
        schemaVersion: 1,
        generatedAt: new Date().toISOString(),
        festivals: ordered,
      });
    } else {
      console.log(`  [empty] ${target.name}: no past editions extracted`);
    }
  }

  const finalArchive = readExistingArchive();
  const totalEditions = finalArchive.festivals.reduce(
    (sum, f) => sum + f.editions.length,
    0
  );
  console.log(
    `[done] Saved ${finalArchive.festivals.length} festivals / ${totalEditions} historical editions to ${path.relative(
      process.cwd(),
      ARCHIVE_PATH
    )}`
  );
}

main().catch((err) => {
  console.error('[build-past-festivals] Fatal:', err);
  process.exitCode = 1;
});
