const LOCAL_FESTIVALS: string[] = [
  'Primavera Sound',
  'Bilbao BBK Live',
  'Sónar',
  'Azkena Rock Festival',
  'Dekmantel',
  'Mad Cool',
  'FIB Benicàssim',
  'CanelaParty',
  'Tomavistas',
  'Vida Festival',
  'Cala Mijas',
  'Kalorama',
  'BIME',
  'Dantz Festival',
  'Resurrection Fest',
  'Viña Rock',
  'Sonorama Ribera',
  'Low Festival',
  'Arenal Sound',
  'Cruïlla',
  'Festival Noroeste',
  'Monkey Week',
  'MIRA Festival',
  'Mutek',
  'Glastonbury',
  'Rock Werchter',
  'Pukkelpop',
  'Lowlands',
  'All Points East',
  'Field Day',
  'Best Kept Secret',
  'NOS Alive',
  'NOS Primavera Sound Porto',
  'Le Guess Who?',
  'Time Warp',
  'Awakenings',
  'Melt Festival',
  'Way Out West',
  'Øya Festival',
  'Coachella',
];

const LOCAL_ARTISTS: string[] = [
  'Radiohead',
  'Arctic Monkeys',
  'Tame Impala',
  'Bicep',
  'Four Tet',
  'Fred again..',
  'Overmono',
  'Fontaines D.C.',
  'IDLES',
  'Rosalía',
  'C. Tangana',
  'Caribou',
  'Floating Points',
  'Jamie xx',
  'The xx',
  'Khruangbin',
  'Moderat',
  'LCD Soundsystem',
  'Daft Punk',
  'Justice',
  'The Chemical Brothers',
  'Massive Attack',
  'Portishead',
  'Aphex Twin',
  'Boards of Canada',
  'Bonobo',
  'Rival Consoles',
  'Kelly Lee Owens',
  'Peggy Gou',
  'Ben UFO',
  'John Talabot',
  'Romy',
  'King Krule',
  'Nilüfer Yanya',
  'bar italia',
  'Squid',
  'Shame',
  'Dry Cleaning',
  'Wet Leg',
  'Turnstile',
  'Viagra Boys',
  'Parquet Courts',
  'The Strokes',
  'The Cure',
  'Depeche Mode',
  'Blur',
  'Oasis',
  'Pulp',
  'Gorillaz',
  'Arcade Fire',
  'Vampire Weekend',
  'Phoenix',
  'Metronomy',
  'Parcels',
  'Jungle',
  'Kaytranada',
  'Anderson .Paak',
  'Kendrick Lamar',
  'Tyler, The Creator',
  'Frank Ocean',
  'Little Simz',
  'SZA',
  'FKA twigs',
  'Charli XCX',
  'Caroline Polachek',
  'Billie Eilish',
  'Lana Del Rey',
  'Phoebe Bridgers',
  'Big Thief',
  'Beach House',
  'Slowdive',
  'My Bloody Valentine',
  'Belako',
  'Ezpalak',
  'Merina Gris',
  'Los Planetas',
  'Carolina Durante',
  'Alizzz',
  'Los Punsetes',
  'Vetusta Morla',
  'Love of Lesbian',
  'Izaro',
  'Zetak',
  'Nathy Peluso',
  'Bad Gyal',
  'Quevedo',
  'Extremoduro',
  'Berri Txarrak',
  'Kase.O',
  'Cruz Cafuné',
  'Disclosure',
  'Flume',
  'Rüfüs Du Sol',
  'Solomun',
  'Amelie Lens',
  'Charlotte de Witte',
  'Nina Kraviz',
  'Ben Böhmer',
  'Max Cooper',
  'Nils Frahm',
  'Ólafur Arnalds',
  'BadBadNotGood',
  'Kamasi Washington',
  'Ezra Collective',
  'Yussef Dayes',
];

function normalizeQuery(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function rankLocalMatches(
  query: string,
  candidates: string[],
  limit: number
): string[] {
  const norm = normalizeQuery(query);
  if (norm.length < 2) return [];

  const startsWith: string[] = [];
  const includes: string[] = [];
  const seen = new Set<string>();

  for (const name of candidates) {
    const normName = normalizeQuery(name);
    if (seen.has(normName) || normName === norm) continue;
    if (normName.startsWith(norm)) {
      startsWith.push(name);
      seen.add(normName);
    } else if (normName.includes(norm)) {
      includes.push(name);
      seen.add(normName);
    }
  }

  return [...startsWith, ...includes].slice(0, limit);
}

const LOCAL_STYLES: string[] = [
  'Reggaeton comercial',
  'Pop comercial',
  'Metal extremo',
  'Heavy metal',
  'Death metal',
  'Hard techno',
  'EDM comercial',
  'Trap mainstream',
  'Tributos',
  'Bachata',
  'Salsa',
  'Cumbia',
  'Flamenco pop',
  'Rumba',
  'Música latina comercial',
  'Country',
  'Dubstep',
  'Psytrance',
  'Hardstyle',
  'Punk hardcore',
  'Ska',
  'Ópera',
  'Música clásica',
  'Jazz fusión',
  'K-pop',
  'Indie mainstream',
];

export function getLocalArtistSuggestions(
  query: string,
  extraArtistNames: string[] = [],
  limit = 6
): string[] {
  return rankLocalMatches(query, [...extraArtistNames, ...LOCAL_ARTISTS], limit);
}

export function getLocalFestivalSuggestions(query: string, limit = 6): string[] {
  return rankLocalMatches(query, LOCAL_FESTIVALS, limit);
}

export function getLocalDislikedSuggestions(
  query: string,
  extraArtistNames: string[] = [],
  limit = 6
): string[] {
  return rankLocalMatches(
    query,
    [...LOCAL_STYLES, ...extraArtistNames, ...LOCAL_ARTISTS],
    limit
  );
}

interface ITunesSearchResponse {
  results?: Array<{
    artistName?: string;
  }>;
}

/**
 * Lightweight, zero-key public autocomplete via iTunes Search API.
 * Silently returns [] on network/timeout errors so typing is never blocked.
 */
export async function searchRemoteArtists(
  query: string,
  signal?: AbortSignal,
  limit = 6
): Promise<string[]> {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];

  try {
    const url = `https://itunes.apple.com/search?term=${encodeURIComponent(
      trimmed
    )}&entity=musicArtist&limit=${limit}`;
    const response = await fetch(url, { signal });
    if (!response.ok) return [];
    const data = (await response.json()) as ITunesSearchResponse;
    if (!Array.isArray(data.results)) return [];

    const seen = new Set<string>();
    const names: string[] = [];
    for (const item of data.results) {
      if (typeof item.artistName !== 'string') continue;
      const clean = item.artistName.trim();
      const norm = normalizeQuery(clean);
      if (!clean || seen.has(norm)) continue;
      seen.add(norm);
      names.push(clean);
    }
    return names;
  } catch {
    return [];
  }
}

export function mergeSuggestions(
  primary: string[],
  secondary: string[],
  limit = 6
): string[] {
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const item of [...primary, ...secondary]) {
    const norm = normalizeQuery(item);
    if (seen.has(norm)) continue;
    seen.add(norm);
    merged.push(item);
    if (merged.length >= limit) break;
  }
  return merged;
}
