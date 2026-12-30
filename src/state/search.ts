import {
  DEFAULT_SCORING_WEIGHTS,
  getEventDateKeys,
  haversineDistanceKm,
  isUnannouncedLineupEvent,
  normalizeTag,
  scoreEvent,
} from '../scoring';
import type {
  Artist,
  Event,
  ScoreBreakdown,
  ScoredEvent,
  Venue,
} from '../types';
import { buildScoringContext, type SelectorInput } from './selectors';

export type SearchScope = 'all' | 'events' | 'artists' | 'venues' | 'festivals';
export type SearchSectionKey = 'artists' | 'venues' | 'events';

export interface SearchArtistResult {
  artist: Artist;
  upcomingCount: number;
  pastCount: number;
  nearestUpcomingDistanceKm: number | null;
  nearestUpcomingCity?: string;
  matchScore: number;
  rankScore: number;
}

export interface SearchVenueResult {
  venue: Venue;
  distanceKm: number;
  upcomingCount: number;
  pastCount: number;
  matchScore: number;
  rankScore: number;
}

export interface SearchEventResult {
  scored: ScoredEvent;
  isPast: boolean;
  allMuted: boolean;
  matchScore: number;
  rankScore: number;
}

export interface CatalogTagSuggestion {
  key: string;
  label: string;
  count: number;
}

export interface GlobalSearchResult {
  query: string;
  hasQuery: boolean;
  artists: SearchArtistResult[];
  venues: SearchVenueResult[];
  events: SearchEventResult[];
  festivals: SearchEventResult[];
  totalArtists: number;
  totalVenues: number;
  totalEvents: number;
  totalFestivals: number;
  sectionOrder: SearchSectionKey[];
  hiddenPastEventCount: number;
  hiddenPastFestivalCount: number;
  mentionsYear: boolean;
}

interface IndexedArtist {
  artist: Artist;
  primaryNorm: string;
  primaryWords: string[];
  secondaryNorm: string;
  allNorm: string;
  upcomingCount: number;
  pastCount: number;
  nearestUpcomingDistanceKm: number | null;
  nearestUpcomingCity?: string;
}

interface IndexedVenue {
  venue: Venue;
  distanceKm: number;
  upcomingCount: number;
  pastCount: number;
  primaryNorm: string;
  primaryWords: string[];
  secondaryNorm: string;
  allNorm: string;
}

interface IndexedEvent {
  event: Event;
  venue: Venue;
  isPast: boolean;
  distanceKm: number;
  primaryNorm: string;
  primaryWords: string[];
  lineupNormNames: string[];
  venuePrimaryNorm: string;
  secondaryNorm: string;
  allNorm: string;
}

export interface SearchIndex {
  todayKey: string;
  artists: IndexedArtist[];
  venues: IndexedVenue[];
  events: IndexedEvent[];
  topCatalogTags: CatalogTagSuggestion[];
}

const MONTH_KEYWORDS_ES: Record<number, string> = {
  1: 'enero ene',
  2: 'febrero feb',
  3: 'marzo mar',
  4: 'abril abr',
  5: 'mayo may',
  6: 'junio jun',
  7: 'julio jul',
  8: 'agosto ago',
  9: 'septiembre sep sept',
  10: 'octubre oct',
  11: 'noviembre nov',
  12: 'diciembre dic',
};

const ALIAS_GROUPS: string[][] = [
  ['donostia', 'san sebastian', 'donosti'],
  ['bilbao', 'bilbo'],
  ['vitoria', 'gasteiz', 'vitoria gasteiz'],
  ['pamplona', 'iruna', 'irunea'],
  ['barcelona', 'bcn'],
  ['londres', 'london'],
  ['manchester', 'mcr'],
  ['turin', 'torino'],
  ['bruselas', 'brussels'],
  ['festival', 'festivales', 'festi', 'festis'],
  ['concierto', 'conciertos', 'bolo', 'bolos'],
  ['club', 'clubbing', 'sesion', 'sesiones'],
  ['electronica', 'electronic'],
  ['post punk', 'postpunk'],
  ['hip hop', 'hiphop'],
  ['drum and bass', 'dnb', 'drum bass'],
  ['indie rock', 'indierock'],
  ['synth pop', 'synthpop'],
];

/**
 * Strips accents/diacritics, lowercases, and collapses non-alphanumeric separators
 * so queries like "sonar", "fred again" or "post-punk" match smoothly.
 */
export function normalizeSearchText(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenizeSearchQuery(normQuery: string): string[] {
  if (!normQuery) return [];
  return normQuery.split(' ').filter(Boolean);
}

/**
 * Expands known local city & music synonyms into a normalized searchable string.
 */
function expandWithAliases(normText: string): string {
  if (!normText) return '';
  const padded = ` ${normText} `;
  const extras: string[] = [];

  for (const group of ALIAS_GROUPS) {
    let matched = false;
    for (const term of group) {
      if (padded.includes(` ${term} `)) {
        matched = true;
        break;
      }
    }
    if (matched) {
      for (const term of group) {
        if (!padded.includes(` ${term} `)) {
          extras.push(term);
        }
      }
    }
  }

  return extras.length > 0 ? `${normText} ${extras.join(' ')}` : normText;
}

export function isEventPast(event: Event, todayKey: string): boolean {
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  return Boolean(endDateKey && endDateKey < todayKey);
}

/**
 * Bounded Levenshtein edit distance with early abort once every cell in a row
 * exceeds `maxDistance`. Used only as a lightweight fallback for typos.
 */
function boundedLevenshtein(
  a: string,
  b: string,
  maxDistance: number
): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDistance) return maxDistance + 1;
  if (a === b) return 0;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  let prev = new Array<number>(lenB + 1);
  let curr = new Array<number>(lenB + 1);
  for (let j = 0; j <= lenB; j += 1) {
    prev[j] = j;
  }

  for (let i = 1; i <= lenA; i += 1) {
    curr[0] = i;
    let rowMin = i;
    const chA = a.charCodeAt(i - 1);

    for (let j = 1; j <= lenB; j += 1) {
      const cost = chA === b.charCodeAt(j - 1) ? 0 : 1;
      const val = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
      curr[j] = val;
      if (val < rowMin) rowMin = val;
    }

    if (rowMin > maxDistance) return maxDistance + 1;
    const swap = prev;
    prev = curr;
    curr = swap;
  }

  return prev[lenB];
}

function matchesWordPrefix(words: string[], token: string): boolean {
  for (let i = 0; i < words.length; i += 1) {
    if (words[i].startsWith(token)) return true;
  }
  return false;
}

function matchesAllTokensStrict(allNorm: string, tokens: string[]): boolean {
  for (let i = 0; i < tokens.length; i += 1) {
    if (!allNorm.includes(tokens[i])) return false;
  }
  return true;
}

function matchesAllTokensFuzzy(
  allNorm: string,
  primaryWords: string[],
  tokens: string[]
): boolean {
  if (tokens.length === 0) return false;
  let usedFuzzy = false;

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (allNorm.includes(token)) continue;
    if (token.length < 4 || /^\d+$/.test(token)) return false;

    const maxDist = token.length >= 7 ? 2 : 1;
    let matchedWord = false;
    for (let j = 0; j < primaryWords.length; j += 1) {
      const word = primaryWords[j];
      if (word.length < 3) continue;
      if (boundedLevenshtein(token, word, maxDist) <= maxDist) {
        matchedWord = true;
        break;
      }
    }
    if (!matchedWord) return false;
    usedFuzzy = true;
  }

  return usedFuzzy;
}

function computePrimaryMatchScore(
  normQuery: string,
  tokens: string[],
  primaryNorm: string,
  primaryWords: string[],
  secondaryNorm: string
): number {
  if (primaryNorm === normQuery) return 100;
  if (primaryNorm.startsWith(normQuery)) return 92;

  if (tokens.length === 1) {
    if (matchesWordPrefix(primaryWords, tokens[0])) return 84;
    if (primaryNorm.includes(tokens[0])) return 76;
  } else {
    let allInPrimary = true;
    let allPrefixPrimary = true;
    let anyInPrimary = false;
    for (const token of tokens) {
      const inPrimary = primaryNorm.includes(token);
      if (inPrimary) anyInPrimary = true;
      else allInPrimary = false;
      if (!matchesWordPrefix(primaryWords, token)) {
        allPrefixPrimary = false;
      }
    }
    if (allPrefixPrimary) return 86;
    if (allInPrimary) return 78;
    if (anyInPrimary) return 60;
  }

  // Secondary field match (tags, city, venue, lineup, month)
  const paddedSecondary = ` ${secondaryNorm} `;
  if (paddedSecondary.includes(` ${normQuery} `)) return 56;
  if (tokens.every((token) => paddedSecondary.includes(` ${token}`))) {
    return 52;
  }
  return 44;
}

function buildFallbackMutedScoredEvent(
  event: Event,
  venue: Venue,
  distanceKm: number,
  artistsById: Record<string, Artist>
): ScoredEvent | null {
  const lineupArtists: Artist[] = [];
  const seen = new Set<string>();
  for (const entry of event.lineup) {
    if (seen.has(entry.artistId)) continue;
    seen.add(entry.artistId);
    const artist = artistsById[entry.artistId];
    if (artist) lineupArtists.push(artist);
  }
  if (lineupArtists.length === 0) return null;

  const breakdown: ScoreBreakdown = {
    musicScore: 0,
    explicitArtistPoints: 0,
    positiveTagPoints: 0,
    negativeTagPoints: 0,
    intentBonusPoints: 0,
    travelPassPenaltyPoints: 0,
    distancePenaltyPoints: 0,
    weekdayDistancePenaltyPoints: 0,
    distanceKm,
    artistContributions: [],
    total: 0,
  };

  return {
    event,
    venue,
    primaryArtist: lineupArtists[0],
    lineupArtists,
    loveArtists: [],
    likeArtists: [],
    suggestedArtists: [],
    otherArtists: lineupArtists,
    score: 0,
    distanceKm,
    breakdown,
  };
}

interface CachedEventText {
  venueId: string;
  primaryNorm: string;
  primaryWords: string[];
  lineupNormNames: string[];
  venuePrimaryNorm: string;
  secondaryNorm: string;
  allNorm: string;
}

interface CachedArtistText {
  primaryNorm: string;
  primaryWords: string[];
  secondaryNorm: string;
  allNorm: string;
}

interface CachedVenueText {
  primaryNorm: string;
  primaryWords: string[];
  secondaryNorm: string;
  allNorm: string;
}

const eventTextCache = new WeakMap<Event, CachedEventText>();
const artistTextCache = new WeakMap<Artist, CachedArtistText>();
const venueTextCache = new WeakMap<Venue, CachedVenueText>();

interface CachedSearchIndexEntry {
  catalogVersion: number;
  homeCity: string;
  homeLat: number;
  homeLng: number;
  todayKey: string;
  index: SearchIndex;
}

let cachedSearchIndexEntry: CachedSearchIndexEntry | null = null;

/**
 * O(1) synchronous cache lookup for `SearchIndex`. Returns `null` when not yet built
 * so `SearchScreen` can finish its navigation transition on frame 0 and build lazily after.
 */
export function getCachedSearchIndex(
  input: Pick<SelectorInput, 'homeLocation' | 'catalogVersion'>,
  todayKey: string
): SearchIndex | null {
  const { homeLocation, catalogVersion } = input;
  if (
    catalogVersion !== undefined &&
    catalogVersion > 0 &&
    cachedSearchIndexEntry &&
    cachedSearchIndexEntry.catalogVersion === catalogVersion &&
    cachedSearchIndexEntry.homeCity === homeLocation.city &&
    cachedSearchIndexEntry.homeLat === homeLocation.lat &&
    cachedSearchIndexEntry.homeLng === homeLocation.lng &&
    cachedSearchIndexEntry.todayKey === todayKey
  ) {
    return cachedSearchIndexEntry.index;
  }
  return null;
}

/**
 * Builds a pre-normalized, memoizable search index for the entire catalog.
 * When `catalogVersion > 0` is provided, reuses the structural index across status/intent
 * votes (live artist statuses & event intents are resolved at query time in `executeGlobalSearch`).
 */
export function buildSearchIndex(
  input: Pick<
    SelectorInput,
    'artistsById' | 'venuesById' | 'eventsById' | 'homeLocation' | 'catalogVersion'
  >,
  todayKey: string
): SearchIndex {
  const cached = getCachedSearchIndex(input, todayKey);
  if (cached) return cached;

  const { artistsById, venuesById, eventsById, homeLocation, catalogVersion } =
    input;

  const venueDistances = new Map<string, number>();
  for (const venue of Object.values(venuesById)) {
    venueDistances.set(venue.id, haversineDistanceKm(homeLocation, venue));
  }

  const artistUpcomingCount = new Map<string, number>();
  const artistPastCount = new Map<string, number>();
  const artistNearestDist = new Map<string, { km: number; city: string }>();
  const placeholderArtistIds = new Set<string>();
  const realLineupArtistIds = new Set<string>();
  const venueUpcomingCount = new Map<string, number>();
  const venuePastCount = new Map<string, number>();
  const tagCounts = new Map<string, { label: string; count: number }>();

  const indexedEvents: IndexedEvent[] = [];

  for (const event of Object.values(eventsById)) {
    if (event.hidden) continue;
    const venue = venuesById[event.venueId];
    if (!venue) continue;

    const past = isEventPast(event, todayKey);
    const unannounced = isUnannouncedLineupEvent(event, artistsById);
    const distanceKm =
      venueDistances.get(venue.id) ?? haversineDistanceKm(homeLocation, venue);

    if (past) {
      venuePastCount.set(venue.id, (venuePastCount.get(venue.id) ?? 0) + 1);
    } else {
      venueUpcomingCount.set(
        venue.id,
        (venueUpcomingCount.get(venue.id) ?? 0) + 1
      );
    }

    const cachedText = eventTextCache.get(event);
    const needsTextBuild = !cachedText || cachedText.venueId !== venue.id;

    const lineupNormNames: string[] = [];
    const lineupRawTags: string[] = [];
    const seenArtistInEvent = new Set<string>();

    for (const entry of event.lineup) {
      if (seenArtistInEvent.has(entry.artistId)) continue;
      seenArtistInEvent.add(entry.artistId);

      if (unannounced) {
        placeholderArtistIds.add(entry.artistId);
        continue;
      }

      realLineupArtistIds.add(entry.artistId);
      const artist = artistsById[entry.artistId];

      if (needsTextBuild) {
        const displayName = artist?.name ?? entry.artistName ?? '';
        if (displayName) {
          const normName = normalizeSearchText(displayName);
          if (normName) lineupNormNames.push(normName);
        }
        if (artist && artist.tags.length > 0 && lineupRawTags.length < 24) {
          for (const tag of artist.tags.slice(0, 3)) {
            lineupRawTags.push(tag);
          }
        }
      }

      if (artist) {
        if (past) {
          artistPastCount.set(
            artist.id,
            (artistPastCount.get(artist.id) ?? 0) + 1
          );
        } else {
          artistUpcomingCount.set(
            artist.id,
            (artistUpcomingCount.get(artist.id) ?? 0) + 1
          );
          const prevNearest = artistNearestDist.get(artist.id);
          if (!prevNearest || distanceKm < prevNearest.km) {
            artistNearestDist.set(artist.id, { km: distanceKm, city: venue.city });
          }
        }
      }
    }

    let resolvedText: CachedEventText;
    if (!needsTextBuild && cachedText) {
      resolvedText = cachedText;
    } else {
      const dateKeys = getEventDateKeys(event);
      const monthTokens = new Set<string>();
      const yearTokens = new Set<string>();
      for (const key of dateKeys) {
        const year = key.slice(0, 4);
        const month = Number.parseInt(key.slice(5, 7), 10);
        if (year) yearTokens.add(year);
        if (MONTH_KEYWORDS_ES[month]) monthTokens.add(MONTH_KEYWORDS_ES[month]);
      }

      const kindKeyword =
        event.kind === 'festival'
          ? 'festival'
          : event.kind === 'club'
          ? 'club'
          : 'concierto';

      const primaryNorm = normalizeSearchText(event.title);
      const primaryWords = tokenizeSearchQuery(primaryNorm);
      const venuePrimaryNorm = normalizeSearchText(venue.name);

      const rawSecondaryParts = [
        venue.name,
        venue.neighborhood ?? '',
        venue.city,
        venue.country,
        event.municipality ?? '',
        kindKeyword,
        ...Array.from(monthTokens),
        ...Array.from(yearTokens),
        ...(event.inferredTags ?? []),
        ...lineupRawTags,
        ...lineupNormNames,
      ];
      const secondaryNorm = expandWithAliases(
        normalizeSearchText(rawSecondaryParts.join(' '))
      );
      const allNorm = `${primaryNorm} ${secondaryNorm}`.trim();

      resolvedText = {
        venueId: venue.id,
        primaryNorm,
        primaryWords,
        lineupNormNames,
        venuePrimaryNorm,
        secondaryNorm,
        allNorm,
      };
      eventTextCache.set(event, resolvedText);
    }

    indexedEvents.push({
      event,
      venue,
      isPast: past,
      distanceKm,
      primaryNorm: resolvedText.primaryNorm,
      primaryWords: resolvedText.primaryWords,
      lineupNormNames: resolvedText.lineupNormNames,
      venuePrimaryNorm: resolvedText.venuePrimaryNorm,
      secondaryNorm: resolvedText.secondaryNorm,
      allNorm: resolvedText.allNorm,
    });
  }

  const indexedArtists: IndexedArtist[] = [];
  for (const artist of Object.values(artistsById)) {
    if (
      placeholderArtistIds.has(artist.id) &&
      !realLineupArtistIds.has(artist.id) &&
      artist.status === 'neutral'
    ) {
      continue;
    }
    const upcoming = artistUpcomingCount.get(artist.id) ?? 0;
    const past = artistPastCount.get(artist.id) ?? 0;
    const nearest = artistNearestDist.get(artist.id);

    if (upcoming > 0) {
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (!key) continue;
        const prev = tagCounts.get(key);
        if (prev) prev.count += 1;
        else tagCounts.set(key, { label: rawTag.trim(), count: 1 });
      }
    }

    let text = artistTextCache.get(artist);
    if (!text) {
      const primaryNorm = normalizeSearchText(artist.name);
      const primaryWords = tokenizeSearchQuery(primaryNorm);
      const secondaryNorm = expandWithAliases(
        normalizeSearchText(artist.tags.join(' '))
      );
      const allNorm = secondaryNorm
        ? `${primaryNorm} ${secondaryNorm}`
        : primaryNorm;
      text = { primaryNorm, primaryWords, secondaryNorm, allNorm };
      artistTextCache.set(artist, text);
    }

    indexedArtists.push({
      artist,
      primaryNorm: text.primaryNorm,
      primaryWords: text.primaryWords,
      secondaryNorm: text.secondaryNorm,
      allNorm: text.allNorm,
      upcomingCount: upcoming,
      pastCount: past,
      nearestUpcomingDistanceKm: nearest ? nearest.km : null,
      nearestUpcomingCity: nearest?.city,
    });
  }

  const indexedVenues: IndexedVenue[] = [];
  for (const venue of Object.values(venuesById)) {
    const distanceKm =
      venueDistances.get(venue.id) ?? haversineDistanceKm(homeLocation, venue);
    const upcoming = venueUpcomingCount.get(venue.id) ?? 0;
    const past = venuePastCount.get(venue.id) ?? 0;

    let text = venueTextCache.get(venue);
    if (!text) {
      const primaryNorm = normalizeSearchText(venue.name);
      const primaryWords = tokenizeSearchQuery(primaryNorm);
      const secondaryNorm = expandWithAliases(
        normalizeSearchText(
          [venue.neighborhood ?? '', venue.city, venue.country].join(' ')
        )
      );
      const allNorm = secondaryNorm
        ? `${primaryNorm} ${secondaryNorm}`
        : primaryNorm;
      text = { primaryNorm, primaryWords, secondaryNorm, allNorm };
      venueTextCache.set(venue, text);
    }

    indexedVenues.push({
      venue,
      distanceKm,
      upcomingCount: upcoming,
      pastCount: past,
      primaryNorm: text.primaryNorm,
      primaryWords: text.primaryWords,
      secondaryNorm: text.secondaryNorm,
      allNorm: text.allNorm,
    });
  }

  const topCatalogTags: CatalogTagSuggestion[] = Array.from(tagCounts.entries())
    .map(([key, item]) => ({
      key,
      label: item.label,
      count: item.count,
    }))
    .sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      return a.label.localeCompare(b.label);
    })
    .slice(0, 20);

  const index: SearchIndex = {
    todayKey,
    artists: indexedArtists,
    venues: indexedVenues,
    events: indexedEvents,
    topCatalogTags,
  };

  if (catalogVersion !== undefined && catalogVersion > 0) {
    cachedSearchIndexEntry = {
      catalogVersion,
      homeCity: homeLocation.city,
      homeLat: homeLocation.lat,
      homeLng: homeLocation.lng,
      todayKey,
      index,
    };
  }

  return index;
}

function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function computeArtistRankScore(
  item: IndexedArtist,
  liveArtist: Artist,
  matchScore: number
): number {
  let score = matchScore * 10;
  if (liveArtist.status === 'idol') score += 120;
  else if (liveArtist.status === 'love') score += 95;
  else if (liveArtist.status === 'like') score += 45;
  else if (liveArtist.status === 'muted') score -= 120;
  else if (liveArtist.source === 'suggested') score += 12;

  if (item.upcomingCount > 0) {
    score += 60 + Math.min(30, item.upcomingCount * 8);
  }
  if (
    item.nearestUpcomingDistanceKm !== null &&
    item.nearestUpcomingDistanceKm <= 120
  ) {
    score += 25;
  }
  return score;
}

function computeVenueRankScore(
  item: IndexedVenue,
  matchScore: number
): number {
  let score = matchScore * 10;
  if (item.distanceKm <= 25) score += 55;
  else if (item.distanceKm <= 120) score += 35;
  else if (item.distanceKm <= 400) score += 10;
  score += Math.min(45, item.upcomingCount * 4);
  return score;
}

function computeEventMatchScore(
  item: IndexedEvent,
  normQuery: string,
  tokens: string[]
): number {
  const base = computePrimaryMatchScore(
    normQuery,
    tokens,
    item.primaryNorm,
    item.primaryWords,
    item.secondaryNorm
  );
  if (base >= 76) return base;

  // Boost when query matches an artist in the lineup or the venue directly
  let lineupBoost = 0;
  for (const artistNorm of item.lineupNormNames) {
    if (artistNorm === normQuery) {
      lineupBoost = 76;
      break;
    }
    if (artistNorm.startsWith(normQuery)) {
      lineupBoost = Math.max(lineupBoost, 70);
    } else if (
      tokens.length > 0 &&
      tokens.every((token) => artistNorm.includes(token))
    ) {
      lineupBoost = Math.max(lineupBoost, 64);
    }
  }

  let venueBoost = 0;
  if (item.venuePrimaryNorm === normQuery) {
    venueBoost = 72;
  } else if (item.venuePrimaryNorm.startsWith(normQuery)) {
    venueBoost = 66;
  }

  return Math.max(base, lineupBoost, venueBoost);
}

export interface ExecuteGlobalSearchOptions {
  includePast?: boolean;
  /**
   * Optional active UI scope to avoid scoring/sorting unused categories
   * (especially critical when query is empty on the Search tab).
   */
  scope?: SearchScope;
  /** Limits applied to non-empty query results to keep rendering snappy */
  maxArtists?: number;
  maxVenues?: number;
  maxEvents?: number;
}

/**
 * Executes a fast, alias-aware, multi-token + typo-tolerant global search across
 * artists, venues, events, and festivals. Also returns curated browse lists when
 * `rawQuery` is empty.
 */
export function executeGlobalSearch(
  index: SearchIndex,
  selectorInput: SelectorInput,
  rawQuery: string,
  options?: ExecuteGlobalSearchOptions
): GlobalSearchResult {
  const includePast = Boolean(options?.includePast);
  const scope = options?.scope;
  const maxArtists = options?.maxArtists ?? 80;
  const maxVenues = options?.maxVenues ?? 80;
  const maxEvents = options?.maxEvents ?? 100;

  const trimmed = rawQuery.trim();
  const normQuery = normalizeSearchText(trimmed);
  const tokens = tokenizeSearchQuery(normQuery);
  const hasQuery = tokens.length > 0;
  const mentionsYear = /\b(19|20)\d{2}\b/.test(trimmed);

  const weights = selectorInput.scoringWeights ?? DEFAULT_SCORING_WEIGHTS;

  // Fast exit: zero-state `all` screen only displays recent searches + genre tags (0 scoring!)
  if (!hasQuery && scope === 'all') {
    return {
      query: rawQuery,
      hasQuery: false,
      artists: [],
      venues: [],
      events: [],
      festivals: [],
      totalArtists: 0,
      totalVenues: index.venues.length,
      totalEvents: 0,
      totalFestivals: 0,
      sectionOrder: ['artists', 'venues', 'events'],
      hiddenPastEventCount: 0,
      hiddenPastFestivalCount: 0,
      mentionsYear,
    };
  }

  let cachedScoringCtx: ReturnType<typeof buildScoringContext> | null = null;
  const getScoringCtx = () => {
    if (!cachedScoringCtx) {
      cachedScoringCtx = buildScoringContext(selectorInput);
    }
    return cachedScoringCtx;
  };

  const scoreEventCandidate = (
    item: IndexedEvent,
    matchScore: number
  ): SearchEventResult | null => {
    const liveEvent = selectorInput.eventsById[item.event.id] ?? item.event;
    const scoredRaw = scoreEvent(liveEvent, getScoringCtx(), weights, {
      includeDistantNoise: true,
      includePassed: true,
    });
    const allMuted = !scoredRaw;
    const scored =
      scoredRaw ??
      buildFallbackMutedScoredEvent(
        liveEvent,
        item.venue,
        item.distanceKm,
        selectorInput.artistsById
      );
    if (!scored) return null;

    let rankScore = matchScore * 10 + scored.score * 1.4;
    if (item.isPast) rankScore -= 160;
    if (liveEvent.intent === 'passed') rankScore -= 110;
    if (allMuted) rankScore -= 140;
    if (item.distanceKm <= 25) rankScore += 20;
    else if (item.distanceKm <= 120) rankScore += 10;

    return {
      scored,
      isPast: item.isPast,
      allMuted,
      matchScore,
      rankScore,
    };
  };

  // --- Empty query: curated browse views per scope (only computes the active scope) ---
  if (!hasQuery) {
    const needVenues = !scope || scope === 'venues';
    const needArtists = !scope || scope === 'artists';
    const needEvents = !scope || scope === 'events';
    const needFestivals = !scope || scope === 'festivals';

    const browseVenues: SearchVenueResult[] = needVenues
      ? index.venues
          .map((item) => ({
            venue: item.venue,
            distanceKm: item.distanceKm,
            upcomingCount: item.upcomingCount,
            pastCount: item.pastCount,
            matchScore: 0,
            rankScore: computeVenueRankScore(item, 0),
          }))
          .sort((a, b) => {
            const aLocal = a.distanceKm <= weights.nearbyMaxDistanceKm;
            const bLocal = b.distanceKm <= weights.nearbyMaxDistanceKm;
            if (aLocal !== bLocal) return aLocal ? -1 : 1;
            if (b.upcomingCount !== a.upcomingCount) {
              return b.upcomingCount - a.upcomingCount;
            }
            return a.distanceKm - b.distanceKm;
          })
          .slice(0, maxVenues)
      : [];

    const browseArtists: SearchArtistResult[] = needArtists
      ? index.artists
          .reduce<SearchArtistResult[]>((acc, item) => {
            const liveArtist =
              selectorInput.artistsById[item.artist.id] ?? item.artist;
            if (
              liveArtist.status !== 'muted' &&
              (item.upcomingCount > 0 ||
                liveArtist.status === 'idol' ||
                liveArtist.status === 'love' ||
                liveArtist.status === 'like')
            ) {
              acc.push({
                artist: liveArtist,
                upcomingCount: item.upcomingCount,
                pastCount: item.pastCount,
                nearestUpcomingDistanceKm: item.nearestUpcomingDistanceKm,
                nearestUpcomingCity: item.nearestUpcomingCity,
                matchScore: 0,
                rankScore: computeArtistRankScore(item, liveArtist, 0),
              });
            }
            return acc;
          }, [])
          .sort((a, b) => {
            if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
            return a.artist.name.localeCompare(b.artist.name);
          })
          .slice(0, maxArtists)
      : [];

    let hiddenPastEventCount = 0;
    let hiddenPastFestivalCount = 0;
    const scoredBrowseEvents: SearchEventResult[] = [];
    let allBrowseFestivals: SearchEventResult[] = [];

    if (needEvents || needFestivals) {
      const onlyFestivals = needFestivals && !needEvents;
      const eligibleEvents: IndexedEvent[] = [];

      for (const item of index.events) {
        const liveEvent = selectorInput.eventsById[item.event.id] ?? item.event;
        if (onlyFestivals && liveEvent.kind !== 'festival') continue;
        if (item.isPast && !includePast) {
          hiddenPastEventCount += 1;
          if (liveEvent.kind === 'festival') hiddenPastFestivalCount += 1;
          continue;
        }
        if (!includePast && liveEvent.intent === 'passed') continue;
        eligibleEvents.push(item);
      }

      for (const item of eligibleEvents) {
        const res = scoreEventCandidate(item, 0);
        if (res && !res.allMuted) {
          scoredBrowseEvents.push(res);
        }
      }

      scoredBrowseEvents.sort((a, b) => {
        if (a.isPast !== b.isPast) return a.isPast ? 1 : -1;
        if (a.isPast && b.isPast) {
          return compareIso(b.scored.event.startsAt, a.scored.event.startsAt);
        }
        if (b.scored.score !== a.scored.score) {
          return b.scored.score - a.scored.score;
        }
        return compareIso(a.scored.event.startsAt, b.scored.event.startsAt);
      });

      allBrowseFestivals = onlyFestivals
        ? scoredBrowseEvents
        : scoredBrowseEvents.filter(
            (item) => item.scored.event.kind === 'festival'
          );
    }

    return {
      query: rawQuery,
      hasQuery: false,
      artists: browseArtists,
      venues: browseVenues,
      events: needEvents ? scoredBrowseEvents.slice(0, maxEvents) : [],
      festivals: needFestivals ? allBrowseFestivals.slice(0, maxEvents) : [],
      totalArtists: browseArtists.length,
      totalVenues: index.venues.length,
      totalEvents: needEvents ? scoredBrowseEvents.length : 0,
      totalFestivals: needFestivals ? allBrowseFestivals.length : 0,
      sectionOrder: ['artists', 'venues', 'events'],
      hiddenPastEventCount,
      hiddenPastFestivalCount,
      mentionsYear,
    };
  }

  // --- Active query matching ---
  const canTryFuzzy = tokens.some((token) => token.length >= 4);

  // 1. Artists
  const matchedArtists: SearchArtistResult[] = [];
  for (const item of index.artists) {
    if (!matchesAllTokensStrict(item.allNorm, tokens)) continue;
    const liveArtist = selectorInput.artistsById[item.artist.id] ?? item.artist;
    const matchScore = computePrimaryMatchScore(
      normQuery,
      tokens,
      item.primaryNorm,
      item.primaryWords,
      item.secondaryNorm
    );
    matchedArtists.push({
      artist: liveArtist,
      upcomingCount: item.upcomingCount,
      pastCount: item.pastCount,
      nearestUpcomingDistanceKm: item.nearestUpcomingDistanceKm,
      nearestUpcomingCity: item.nearestUpcomingCity,
      matchScore,
      rankScore: computeArtistRankScore(item, liveArtist, matchScore),
    });
  }

  if (canTryFuzzy && matchedArtists.length < 5) {
    const seenIds = new Set(matchedArtists.map((r) => r.artist.id));
    for (const item of index.artists) {
      if (seenIds.has(item.artist.id)) continue;
      if (!matchesAllTokensFuzzy(item.allNorm, item.primaryWords, tokens)) {
        continue;
      }
      const liveArtist = selectorInput.artistsById[item.artist.id] ?? item.artist;
      const matchScore = 26;
      matchedArtists.push({
        artist: liveArtist,
        upcomingCount: item.upcomingCount,
        pastCount: item.pastCount,
        nearestUpcomingDistanceKm: item.nearestUpcomingDistanceKm,
        nearestUpcomingCity: item.nearestUpcomingCity,
        matchScore,
        rankScore: computeArtistRankScore(item, liveArtist, matchScore),
      });
    }
  }

  matchedArtists.sort((a, b) => {
    if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
    return a.artist.name.localeCompare(b.artist.name);
  });

  // 2. Venues
  const matchedVenues: SearchVenueResult[] = [];
  for (const item of index.venues) {
    if (!matchesAllTokensStrict(item.allNorm, tokens)) continue;
    const matchScore = computePrimaryMatchScore(
      normQuery,
      tokens,
      item.primaryNorm,
      item.primaryWords,
      item.secondaryNorm
    );
    matchedVenues.push({
      venue: item.venue,
      distanceKm: item.distanceKm,
      upcomingCount: item.upcomingCount,
      pastCount: item.pastCount,
      matchScore,
      rankScore: computeVenueRankScore(item, matchScore),
    });
  }

  if (canTryFuzzy && matchedVenues.length < 5) {
    const seenIds = new Set(matchedVenues.map((r) => r.venue.id));
    for (const item of index.venues) {
      if (seenIds.has(item.venue.id)) continue;
      if (!matchesAllTokensFuzzy(item.allNorm, item.primaryWords, tokens)) {
        continue;
      }
      const matchScore = 26;
      matchedVenues.push({
        venue: item.venue,
        distanceKm: item.distanceKm,
        upcomingCount: item.upcomingCount,
        pastCount: item.pastCount,
        matchScore,
        rankScore: computeVenueRankScore(item, matchScore),
      });
    }
  }

  matchedVenues.sort((a, b) => {
    if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
    return a.distanceKm - b.distanceKm;
  });

  // 3. Events & Festivals
  const rawEventMatches: Array<{ item: IndexedEvent; matchScore: number }> = [];
  let hiddenPastEventCount = 0;
  let hiddenPastFestivalCount = 0;

  for (const item of index.events) {
    if (!matchesAllTokensStrict(item.allNorm, tokens)) continue;
    if (item.isPast && !includePast) {
      hiddenPastEventCount += 1;
      if (item.event.kind === 'festival') hiddenPastFestivalCount += 1;
      continue;
    }
    rawEventMatches.push({
      item,
      matchScore: computeEventMatchScore(item, normQuery, tokens),
    });
  }

  if (canTryFuzzy && rawEventMatches.length < 5) {
    const seenIds = new Set(rawEventMatches.map((m) => m.item.event.id));
    const matchedArtistIdSet = new Set(matchedArtists.map((a) => a.artist.id));
    for (const item of index.events) {
      if (seenIds.has(item.event.id)) continue;
      const fuzzyTitleMatch = matchesAllTokensFuzzy(
        item.allNorm,
        item.primaryWords,
        tokens
      );
      const fuzzyLineupArtistMatch =
        !fuzzyTitleMatch &&
        matchedArtistIdSet.size > 0 &&
        item.event.lineup.some((entry) =>
          matchedArtistIdSet.has(entry.artistId)
        );
      if (!fuzzyTitleMatch && !fuzzyLineupArtistMatch) {
        continue;
      }
      if (item.isPast && !includePast) {
        hiddenPastEventCount += 1;
        if (item.event.kind === 'festival') hiddenPastFestivalCount += 1;
        continue;
      }
      rawEventMatches.push({ item, matchScore: 26 });
    }
  }

  // Pre-cap extreme broad 1-char queries before running full event scoring.
  // When searching in `artists` or `venues` scope, skip scoring events entirely
  // while keeping accurate badge counts (`totalEvents` / `totalFestivals`).
  const rawFestivalMatchesCount = rawEventMatches.reduce(
    (acc, m) => acc + (m.item.event.kind === 'festival' ? 1 : 0),
    0
  );

  const shouldScoreEvents =
    !scope || scope === 'all' || scope === 'events' || scope === 'festivals';

  const matchedEvents: SearchEventResult[] = [];
  if (shouldScoreEvents) {
    const candidatesPool =
      scope === 'festivals'
        ? rawEventMatches.filter((m) => m.item.event.kind === 'festival')
        : rawEventMatches;

    candidatesPool.sort((a, b) => {
      if (a.item.isPast !== b.item.isPast) return a.item.isPast ? 1 : -1;
      if (b.matchScore !== a.matchScore) return b.matchScore - a.matchScore;
      if (a.item.isPast && b.item.isPast) {
        return compareIso(b.item.event.startsAt, a.item.event.startsAt);
      }
      return compareIso(a.item.event.startsAt, b.item.event.startsAt);
    });

    const scoreCap =
      scope === 'all' ? Math.min(maxEvents, 60) : Math.max(maxEvents * 2, 180);
    const eventsToScore = candidatesPool.slice(0, scoreCap);
    for (const candidate of eventsToScore) {
      const scoredRes = scoreEventCandidate(candidate.item, candidate.matchScore);
      if (scoredRes) {
        matchedEvents.push(scoredRes);
      }
    }

    matchedEvents.sort((a, b) => {
      if (a.isPast !== b.isPast) return a.isPast ? 1 : -1;
      if (a.isPast && b.isPast) {
        if (Math.abs(b.matchScore - a.matchScore) >= 8) {
          return b.matchScore - a.matchScore;
        }
        return compareIso(b.scored.event.startsAt, a.scored.event.startsAt);
      }
      if (b.rankScore !== a.rankScore) return b.rankScore - a.rankScore;
      return compareIso(a.scored.event.startsAt, b.scored.event.startsAt);
    });
  }

  const allMatchedFestivals =
    scope === 'festivals'
      ? matchedEvents
      : matchedEvents.filter((item) => item.scored.event.kind === 'festival');

  const finalArtists = matchedArtists.slice(0, maxArtists);
  const finalVenues = matchedVenues.slice(0, maxVenues);
  const finalEvents = matchedEvents.slice(0, maxEvents);
  const finalFestivals = allMatchedFestivals.slice(0, maxEvents);

  // Dynamic section ordering based on strongest textual match in each category
  const sectionStrength: Array<{
    key: SearchSectionKey;
    strength: number;
    defaultOrder: number;
  }> = [
    {
      key: 'artists',
      strength: finalArtists[0]?.matchScore ?? -1,
      defaultOrder: 0,
    },
    {
      key: 'venues',
      strength: finalVenues[0]?.matchScore ?? -1,
      defaultOrder: 1,
    },
    {
      key: 'events',
      strength: finalEvents[0]?.matchScore ?? -1,
      defaultOrder: 2,
    },
  ];

  sectionStrength.sort((a, b) => {
    if (b.strength !== a.strength) return b.strength - a.strength;
    return a.defaultOrder - b.defaultOrder;
  });

  return {
    query: rawQuery,
    hasQuery: true,
    artists: finalArtists,
    venues: finalVenues,
    events: finalEvents,
    festivals: finalFestivals,
    totalArtists: matchedArtists.length,
    totalVenues: matchedVenues.length,
    totalEvents: rawEventMatches.length,
    totalFestivals: rawFestivalMatchesCount,
    sectionOrder: sectionStrength.map((s) => s.key),
    hiddenPastEventCount,
    hiddenPastFestivalCount,
    mentionsYear,
  };
}
