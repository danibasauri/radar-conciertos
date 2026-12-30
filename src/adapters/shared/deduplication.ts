import { haversineDistanceKm } from '../../scoring';
import type { Event, EventKind, EventLineupEntry, EventSource } from '../../types';
import {
  areArtistNamesTypoVariants,
  canonicalArtistKey,
} from './artistCanonicalization';
import { normalizeText } from './normalization';

export interface DuplicateMergeRecord {
  keptId: string;
  droppedId: string;
  keptSource: EventSource;
  droppedSource: EventSource;
  dateKey: string;
  title: string;
  venueName?: string;
  reason: string;
}

export interface DeduplicationResult {
  events: Event[];
  mergedCount: number;
  crossSourceMerges: number;
  intraSourceMerges: number;
  merges: DuplicateMergeRecord[];
}

const ARTIST_STOPWORDS = new Set([
  'the',
  'los',
  'las',
  'el',
  'la',
  'de',
  'del',
  'da',
  'do',
  'y',
  'e',
  'and',
  'et',
  'con',
  'feat',
  'ft',
  'live',
  'band',
  'trio',
  'quartet',
  'quintet',
  'dj',
  'set',
  'tour',
  'gira',
  'concierto',
  'kontzertua',
  'zuzenean',
  'en',
  'a',
]);

const VENUE_SYNONYM_REPLACEMENTS: Array<[RegExp, string]> = [
  [/\bantzokia\b/g, 'teatro'],
  [/\baretoa\b/g, 'sala'],
  [/\bjauregia\b/g, 'palacio'],
  [/\bkultur\s+etxea\b/g, 'centro cultural'],
  [/\bcasa\s+de\s+cultura\b/g, 'centro cultural'],
  [/\bkulturgunea\b/g, 'centro cultural'],
  [/\bauditorioa\b/g, 'auditorio'],
  [/\beliza\b/g, 'iglesia'],
  [/\bliburutegia\b/g, 'biblioteca'],
  [/\bkafea\b/g, 'kafe'],
  [/\bsan\s+sebastian\b/g, 'donostia'],
  [/\bbilbo\b/g, 'bilbao'],
  [/\bvitoria\b/g, 'gasteiz'],
  [/\biruna\b/g, 'pamplona'],
];

const SOURCE_PRIORITY: Record<EventSource, number> = {
  venues_json: 90,
  resident_advisor: 82,
  skiddle: 80,
  kulturklik: 70,
  ultrasonicos: 60,
  jambase: 55,
  ticketmaster: 55,
  gemini_search: 45,
  past_archive: 42,
  feed_json: 40,
  manual: 30,
  mock: 10,
};

const KIND_SPECIFICITY: Record<EventKind, number> = {
  festival: 3,
  club: 2,
  concert: 1,
};

function stripPerformanceNoiseForComparison(value: string): string {
  let cleaned = normalizeText(value);
  // Strip parenthetical descriptors like "(live)", "(dj set)", "(fin de gira)", "(bilbao)"
  cleaned = cleaned.replace(/\([^)]*\)/g, ' ');
  // Strip leading ticket/cycle/concert boilerplate
  cleaned = cleaned.replace(
    /^(?:entradas?(?:\s+para(?:\s+el)?)?(?:\s+concierto(?:\s+de)?)?|concierto\s+de|concierto|kontzertua|ciclo[^:]*:|festival[^:]*:|negufest[^:]*con)\s+/i,
    ''
  );
  // Strip trailing tour/album/format markers
  cleaned = cleaned.replace(
    /\s*(?:[:\-–—]\s*(?:gira|tour|bira|ultimos?\s+conciertos?|presentacion|fin\s+de\s+gira|en\s+concierto|zuzenean|live|dj\s+set|acustico).*$|\b(?:dj\s+set|live\s+set|all\s+night\s+long|en\s+concierto|zuzenean|fin\s+de\s+gira)\b.*)$/i,
    ''
  );
  let normalized = cleaned
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Strip trailing Basque/Spanish generic band suffix (e.g. "UR Taldea" -> "ur", "Barbis Taldea" -> "barbis")
  // while protecting names whose prefix is only an article/stopword (e.g. "La Banda").
  const bandSuffixMatch = normalized.match(/^(.+?)\s+(?:musika\s+taldea|taldea|banda)$/);
  if (bandSuffixMatch) {
    const core = bandSuffixMatch[1].trim();
    if (core.length >= 2 && !ARTIST_STOPWORDS.has(core)) {
      normalized = core;
    }
  }
  return normalized;
}

function compactAlphaNum(value: string): string {
  return value.replace(/[^a-z0-9]/g, '');
}

function extractMeaningfulTokens(value: string, filterStopwords = true): string[] {
  const tokens = normalizeText(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);
  if (!filterStopwords) return tokens;
  const filtered = tokens.filter((token) => !ARTIST_STOPWORDS.has(token));
  return filtered.length > 0 ? filtered : tokens;
}

function tokenOverlapRatio(a: string, b: string, filterStopwords = true): number {
  const tokensA = extractMeaningfulTokens(a, filterStopwords);
  const tokensB = extractMeaningfulTokens(b, filterStopwords);
  if (tokensA.length === 0 || tokensB.length === 0) return 0;

  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let shared = 0;
  for (const token of setA) {
    if (setB.has(token)) shared += 1;
  }
  const minSize = Math.min(setA.size, setB.size);
  return minSize > 0 ? shared / minSize : 0;
}

function bigramSimilarity(a: string, b: string): number {
  const normA = compactAlphaNum(normalizeText(a));
  const normB = compactAlphaNum(normalizeText(b));
  if (!normA || !normB) return 0;
  if (normA.length < 2 || normB.length < 2) {
    return normA === normB ? 1 : 0;
  }

  const bigramsA = new Map<string, number>();
  for (let i = 0; i < normA.length - 1; i += 1) {
    const bg = normA.slice(i, i + 2);
    bigramsA.set(bg, (bigramsA.get(bg) ?? 0) + 1);
  }

  let intersection = 0;
  for (let i = 0; i < normB.length - 1; i += 1) {
    const bg = normB.slice(i, i + 2);
    const count = bigramsA.get(bg) ?? 0;
    if (count > 0) {
      intersection += 1;
      bigramsA.set(bg, count - 1);
    }
  }

  return (2 * intersection) / (normA.length - 1 + (normB.length - 1));
}

function hasWordBoundaryContainment(shorter: string, longer: string): boolean {
  if (shorter.length < 4) return false;
  const escaped = shorter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(longer);
}

export function areArtistLabelsEquivalent(rawA: string, rawB: string): boolean {
  const cleanA = stripPerformanceNoiseForComparison(rawA);
  const cleanB = stripPerformanceNoiseForComparison(rawB);
  if (!cleanA || !cleanB) return false;
  if (cleanA === cleanB) return true;

  const compactA = compactAlphaNum(cleanA);
  const compactB = compactAlphaNum(cleanB);
  if (compactA.length >= 3 && compactA === compactB) {
    return true;
  }

  const canonA = canonicalArtistKey(rawA);
  const canonB = canonicalArtistKey(rawB);
  if (canonA && canonB && canonA === canonB) {
    return true;
  }
  if (areArtistNamesTypoVariants(rawA, rawB)) {
    return true;
  }

  const [shorter, longer] =
    cleanA.length <= cleanB.length ? [cleanA, cleanB] : [cleanB, cleanA];
  if (hasWordBoundaryContainment(shorter, longer)) {
    return true;
  }

  const overlap = tokenOverlapRatio(cleanA, cleanB, true);
  const sim = bigramSimilarity(cleanA, cleanB);
  if (overlap >= 0.75 && sim >= 0.55) {
    return true;
  }

  return sim >= 0.8;
}

function extractLineupLabels(event: Event): string[] {
  const labels: string[] = [];
  const seen = new Set<string>();
  for (const entry of event.lineup) {
    const label =
      entry.artistName ??
      entry.artistId.replace(/^a-(?:live-)?/, '').replace(/-/g, ' ');
    const key = stripPerformanceNoiseForComparison(label);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    labels.push(label);
  }
  return labels;
}

function getPrimaryEventLabel(event: Event): string {
  const first = event.lineup[0];
  return first?.artistName ?? event.title ?? first?.artistId ?? '';
}

interface ArtistMatchEvaluation {
  matched: boolean;
  strong: boolean;
  reason: string;
}

function evaluateArtistMatch(a: Event, b: Event): ArtistMatchEvaluation {
  const primaryA = getPrimaryEventLabel(a);
  const primaryB = getPrimaryEventLabel(b);

  const cleanPrimaryA = stripPerformanceNoiseForComparison(primaryA);
  const cleanPrimaryB = stripPerformanceNoiseForComparison(primaryB);
  if (
    cleanPrimaryA &&
    cleanPrimaryB &&
    (cleanPrimaryA === cleanPrimaryB ||
      (compactAlphaNum(cleanPrimaryA).length >= 3 &&
        compactAlphaNum(cleanPrimaryA) === compactAlphaNum(cleanPrimaryB)))
  ) {
    return { matched: true, strong: true, reason: 'exact-primary-artist' };
  }

  if (areArtistLabelsEquivalent(primaryA, primaryB)) {
    return { matched: true, strong: true, reason: 'similar-primary-artist' };
  }

  if (areArtistLabelsEquivalent(a.title, b.title)) {
    return { matched: true, strong: true, reason: 'similar-title' };
  }

  // For festivals on overlapping dates, compare titles ignoring generic "festival" / city words
  // (e.g. "Sónar Barcelona" vs "Sonar Festival")
  if (a.kind === 'festival' && b.kind === 'festival') {
    const cleanFestTitle = (t: string, city?: string) => {
      let s = normalizeText(t)
        .replace(/\b(?:festival|fest|20\d{2})\b/g, ' ')
        .replace(/[^a-z0-9\s]/g, ' ');
      const c = normalizeCityForComparison(city);
      if (c) {
        s = s.replace(new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'), ' ');
      }
      return s.replace(/\s+/g, ' ').trim();
    };
    const festA = cleanFestTitle(a.title, a.municipality);
    const festB = cleanFestTitle(b.title, b.municipality);
    if (festA.length >= 3 && festB.length >= 3 && areArtistLabelsEquivalent(festA, festB)) {
      return { matched: true, strong: true, reason: 'similar-festival-name' };
    }
  }

  // Cross-check full lineups (catches reversed bills "A + B" vs "B + A" or partial bills "A + B" vs "A")
  const lineupA = extractLineupLabels(a);
  const lineupB = extractLineupLabels(b);
  if (lineupA.length > 0 && lineupB.length > 0) {
    let matchedCount = 0;
    let matchedHeadliner = false;

    for (let i = 0; i < lineupA.length; i += 1) {
      const labelA = lineupA[i];
      for (let j = 0; j < lineupB.length; j += 1) {
        if (areArtistLabelsEquivalent(labelA, lineupB[j])) {
          matchedCount += 1;
          if (i === 0 || j === 0) {
            matchedHeadliner = true;
          }
          break;
        }
      }
    }

    const minSize = Math.min(lineupA.length, lineupB.length);
    const overlapRatio = minSize > 0 ? matchedCount / minSize : 0;

    if (
      (matchedHeadliner && overlapRatio >= 0.5) ||
      (matchedCount >= 2 && overlapRatio >= 0.5) ||
      overlapRatio >= 0.75
    ) {
      return {
        matched: true,
        strong: matchedHeadliner || matchedCount >= 2,
        reason: 'lineup-overlap',
      };
    }
  }

  return { matched: false, strong: false, reason: 'none' };
}

function normalizeVenueForComparison(raw?: string): string {
  if (!raw) return '';
  let text = normalizeText(raw).replace(/\([^)]*\)/g, ' ');
  for (const [regex, replacement] of VENUE_SYNONYM_REPLACEMENTS) {
    text = text.replace(regex, replacement);
  }
  return text
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeCityForComparison(raw?: string): string {
  if (!raw) return '';
  let text = normalizeText(raw);
  for (const [regex, replacement] of VENUE_SYNONYM_REPLACEMENTS) {
    text = text.replace(regex, replacement);
  }
  return text
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isCanonicalVenueId(venueId: string): boolean {
  return (
    Boolean(venueId) &&
    !venueId.startsWith('v-live-') &&
    !venueId.startsWith('v-ra-') &&
    !venueId.startsWith('v-skiddle-')
  );
}

function isGenericCityVenue(event: Event): boolean {
  if (isCanonicalVenueId(event.venueId)) return false;
  const venueNorm = normalizeCityForComparison(event.venueName);
  const cityNorm = normalizeCityForComparison(event.municipality);
  if (!venueNorm || !cityNorm) return true;
  return venueNorm === cityNorm || venueNorm === 'euskadi';
}

function getDistanceBetweenEventsKm(a: Event, b: Event): number | null {
  if (
    typeof a.venueLat === 'number' &&
    typeof a.venueLng === 'number' &&
    typeof b.venueLat === 'number' &&
    typeof b.venueLng === 'number' &&
    Number.isFinite(a.venueLat) &&
    Number.isFinite(a.venueLng) &&
    Number.isFinite(b.venueLat) &&
    Number.isFinite(b.venueLng)
  ) {
    return haversineDistanceKm(
      { lat: a.venueLat, lng: a.venueLng },
      { lat: b.venueLat, lng: b.venueLng }
    );
  }
  return null;
}

interface VenueMatchEvaluation {
  matched: boolean;
  reason: string;
}

function evaluateVenueMatch(
  a: Event,
  b: Event,
  artistMatch: ArtistMatchEvaluation
): VenueMatchEvaluation {
  if (a.venueId === b.venueId) {
    return { matched: true, reason: 'same-venue-id' };
  }

  const cityA = normalizeCityForComparison(a.municipality);
  const cityB = normalizeCityForComparison(b.municipality);
  const distKm = getDistanceBetweenEventsKm(a, b);
  const citiesCompatible =
    !cityA ||
    !cityB ||
    cityA === cityB ||
    (distKm !== null && distKm <= 25);

  const venueA = normalizeVenueForComparison(a.venueName);
  const venueB = normalizeVenueForComparison(b.venueName);

  if (venueA && venueB && citiesCompatible) {
    if (venueA === venueB) {
      return { matched: true, reason: 'same-normalized-venue' };
    }
    const [shorter, longer] =
      venueA.length <= venueB.length ? [venueA, venueB] : [venueB, venueA];
    if (hasWordBoundaryContainment(shorter, longer)) {
      return { matched: true, reason: 'venue-name-containment' };
    }
    if (tokenOverlapRatio(venueA, venueB, false) >= 0.67) {
      return { matched: true, reason: 'venue-token-overlap' };
    }
    if (bigramSimilarity(venueA, venueB) >= 0.78) {
      return { matched: true, reason: 'venue-bigram-similar' };
    }
  }

  // Same building / immediate proximity (< 0.45 km) with strong artist match
  if (distKm !== null && distKm <= 0.45 && artistMatch.strong) {
    // Avoid merging two distinct canonical venues that happen to sit near each other (e.g. Casco Viejo bars)
    if (!(isCanonicalVenueId(a.venueId) && isCanonicalVenueId(b.venueId))) {
      return { matched: true, reason: 'same-coords-proximity' };
    }
  }

  // One source only knows the municipality (e.g. Kulturklik missing establishment) while the other knows the exact venue
  if (
    cityA &&
    cityB &&
    cityA === cityB &&
    artistMatch.strong &&
    (isGenericCityVenue(a) || isGenericCityVenue(b))
  ) {
    return { matched: true, reason: 'same-city-generic-venue' };
  }

  // Two festivals with strong festival-name/lineup match in the same city or <= 25 km
  // (e.g. same festival listed under neighboring towns like Palma / Calvià or Barcelona / Sant Adrià)
  if (
    a.kind === 'festival' &&
    b.kind === 'festival' &&
    artistMatch.strong &&
    ((Boolean(cityA) && Boolean(cityB) && cityA === cityB) ||
      (distKm !== null && distKm <= 25))
  ) {
    return { matched: true, reason: 'same-festival-region' };
  }

  // Cross-source same city + strong artist match when not contradicting two distinct canonical venues
  if (
    a.source !== b.source &&
    cityA &&
    cityB &&
    cityA === cityB &&
    artistMatch.strong &&
    !(isCanonicalVenueId(a.venueId) && isCanonicalVenueId(b.venueId))
  ) {
    return { matched: true, reason: 'cross-source-same-city' };
  }

  return { matched: false, reason: 'none' };
}

function cleanFestivalNameForComparison(title: string, city?: string): string {
  let s = normalizeText(title)
    .replace(/\b(?:festival|fest|20\d{2})\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ');
  const c = normalizeCityForComparison(city);
  if (c) {
    s = s.replace(
      new RegExp(`\\b${c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'g'),
      ' '
    );
  }
  return s.replace(/\s+/g, ' ').trim();
}

function doesVenueNameMatchFestivalTitle(
  soloVenueName: string | undefined,
  festival: Event
): boolean {
  if (!soloVenueName) return false;
  const rawVenueNorm = normalizeText(soloVenueName).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  const rawFestNorm = normalizeText(festival.title).replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!rawVenueNorm || !rawFestNorm) return false;

  if (rawVenueNorm === rawFestNorm) return true;

  // Guard against confusing a regular indoor venue like "Sala BBK" with "Bilbao BBK Live"
  if (/^(?:sala|teatro|antzokia|auditorio|club|bar|kafe)\b/.test(rawVenueNorm)) {
    return false;
  }

  const cleanVenue = cleanFestivalNameForComparison(soloVenueName, festival.municipality);
  const cleanFest = cleanFestivalNameForComparison(festival.title, festival.municipality);
  if (cleanVenue.length < 4 || cleanFest.length < 4) return false;

  if (cleanVenue === cleanFest) return true;
  if (compactAlphaNum(cleanVenue) === compactAlphaNum(cleanFest)) return true;

  // Require strong similarity if festival keyword is present on the solo venue name
  const venueLooksLikeFestival =
    /\b(?:festival|fest|live|sound|sonar|dekmantel|kalorama)\b/i.test(rawVenueNorm);
  if (venueLooksLikeFestival && bigramSimilarity(cleanVenue, cleanFest) >= 0.82) {
    return true;
  }

  return false;
}

function isSamePhysicalVenueStrict(a: Event, b: Event): boolean {
  if (a.venueId === b.venueId && !isGenericCityVenue(a)) {
    return true;
  }
  const cityA = normalizeCityForComparison(a.municipality);
  const cityB = normalizeCityForComparison(b.municipality);
  const distKm = getDistanceBetweenEventsKm(a, b);
  const citiesCompatible =
    !cityA || !cityB || cityA === cityB || (distKm !== null && distKm <= 25);
  if (!citiesCompatible) return false;

  const venueA = normalizeVenueForComparison(a.venueName);
  const venueB = normalizeVenueForComparison(b.venueName);
  if (!venueA || !venueB) return false;
  if (venueA === venueB) return true;
  const [shorter, longer] =
    venueA.length <= venueB.length ? [venueA, venueB] : [venueB, venueA];
  return hasWordBoundaryContainment(shorter, longer);
}

/**
 * Detects when a standalone concert/club event is actually an individual slot of a
 * multi-day (or full-lineup) festival already present in the feed (e.g. Last Tour
 * listing "Pixies @ Bilbao BBK Live" or "Wilco @ Azkena Rock Festival" separately).
 */
function detectFestivalSlotAbsorptionReason(
  a: Event,
  b: Event
): { reason: string; festivalIsA: boolean } | null {
  if ((a.kind === 'festival') === (b.kind === 'festival')) {
    return null;
  }
  const festivalIsA = a.kind === 'festival';
  const fest = festivalIsA ? a : b;
  const solo = festivalIsA ? b : a;

  const soloDate = solo.startsAt.slice(0, 10);
  const festStart = fest.startsAt.slice(0, 10);
  const festEnd = (fest.endsAt ?? fest.startsAt).slice(0, 10);
  if (soloDate < festStart || soloDate > festEnd) {
    return null;
  }

  // Must be in the same city or within 25 km (never merge Pixies in Sevilla into BBK Live in Bilbao!)
  const cityA = normalizeCityForComparison(fest.municipality);
  const cityB = normalizeCityForComparison(solo.municipality);
  const distKm = getDistanceBetweenEventsKm(fest, solo);
  const locationCompatible =
    fest.venueId === solo.venueId ||
    (Boolean(cityA) && Boolean(cityB) && cityA === cityB) ||
    (distKm !== null && distKm <= 25);
  if (!locationCompatible) {
    return null;
  }

  // Case 1: Solo's venueName IS the festival name itself (e.g. "Pixies @ Bilbao BBK Live",
  // "Wilco @ Azkena Rock Festival", "Barrrk @ Azkena Rock Festival")
  if (doesVenueNameMatchFestivalTitle(solo.venueName, fest)) {
    return { reason: 'festival-slot-venue-name', festivalIsA };
  }

  // Case 2: Solo is at the exact same physical venue as the festival AND shares lineup/title
  // (e.g. multi-day Kafe Antzokia bill vs single-day Kafe Antzokia listing)
  if (isSamePhysicalVenueStrict(fest, solo)) {
    const artistMatch = evaluateArtistMatch(fest, solo);
    if (artistMatch.matched) {
      return {
        reason: `festival-slot-same-venue+${artistMatch.reason}`,
        festivalIsA,
      };
    }
  }

  return null;
}

function datesMatchForDuplicate(a: Event, b: Event): boolean {
  const startA = a.startsAt.slice(0, 10);
  const startB = b.startsAt.slice(0, 10);
  if (startA === startB) {
    return true;
  }

  // Allow overlapping date spans for multi-day festivals
  if (a.kind === 'festival' && b.kind === 'festival') {
    const endA = (a.endsAt ?? a.startsAt).slice(0, 10);
    const endB = (b.endsAt ?? b.startsAt).slice(0, 10);
    return startA <= endB && startB <= endA;
  }

  // Midnight rollover across different sources (e.g. RA 23:59Z on Friday vs venue 00:30+01:00 on Saturday)
  if (a.source !== b.source) {
    const msA = Date.parse(a.startsAt);
    const msB = Date.parse(b.startsAt);
    if (!Number.isNaN(msA) && !Number.isNaN(msB)) {
      const diffMs = Math.abs(msA - msB);
      if (diffMs <= 6 * 60 * 60 * 1000) {
        const earlier = startA < startB ? a : b;
        const later = startA < startB ? b : a;
        const earlierMins = extractMinutesOfDay(earlier.startsAt);
        const laterMins = extractMinutesOfDay(later.startsAt);
        if (
          earlierMins !== null &&
          laterMins !== null &&
          earlierMins >= 21 * 60 &&
          laterMins <= 5 * 60
        ) {
          return true;
        }
      }
    }
  }

  return false;
}

function extractMinutesOfDay(isoString: string): number | null {
  const match = isoString.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const hour = Number.parseInt(match[1], 10);
  const minute = Number.parseInt(match[2], 10);
  if (Number.isNaN(hour) || Number.isNaN(minute)) return null;
  return hour * 60 + minute;
}

function isLikelySeparateDoubleSession(a: Event, b: Event): boolean {
  if (a.kind === 'festival' || b.kind === 'festival') return false;
  if (a.source !== b.source) return false;
  if (a.startsAt.slice(0, 10) !== b.startsAt.slice(0, 10)) return false;
  const minsA = extractMinutesOfDay(a.startsAt);
  const minsB = extractMinutesOfDay(b.startsAt);
  if (minsA === null || minsB === null) return false;
  // Two shows listed by the SAME source at the SAME venue >= 2h apart are usually matinée + evening sessions (2º pase)
  return Math.abs(minsA - minsB) >= 120;
}

const SHOWCASE_TITLE_NOISE = new Set([
  'festival',
  'festi',
  'fest',
  'ciclo',
  'concierto',
  'kontzertua',
  'noche',
  'fiesta',
  'show',
  'gala',
  'xxl',
  'xl',
  'edicion',
  'edition',
  'vol',
  'parte',
  'part',
  'live',
  'directo',
  'bilbao',
  'donostia',
  'vitoria',
  'gasteiz',
  'pamplona',
  'iruna',
  'madrid',
  'barcelona',
  'con',
  'and',
  'the',
  'los',
  'las',
  'del',
  'de',
  'en',
]);

function normalizeShowcaseTitleCore(title: string): {
  clean: string;
  tokens: string[];
} {
  const withoutParens = normalizeText(title)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/\b20\d{2}\b/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const rawTokens = withoutParens.split(' ').filter((t) => t.length >= 2);
  const tokens = rawTokens.filter((t) => !SHOWCASE_TITLE_NOISE.has(t));
  return {
    clean: tokens.join(' '),
    tokens,
  };
}

/**
 * Detects when two same-venue, same-start-time listings describe the same named
 * showcase/mini-festival (e.g. "Festival Grunge is Not Dead 2027" vs
 * "Festival Grunge is Not Dead XXL con Radiobleach (tributo a Nirvana) + Black Hole Jam...").
 */
function titlesRepresentSameShowcase(titleA: string, titleB: string): boolean {
  const a = normalizeShowcaseTitleCore(titleA);
  const b = normalizeShowcaseTitleCore(titleB);
  if (a.tokens.length < 2 || b.tokens.length < 2) return false;

  const [shorter, longer] =
    a.tokens.length <= b.tokens.length ? [a, b] : [b, a];

  if (
    shorter.clean.length >= 8 &&
    hasWordBoundaryContainment(shorter.clean, longer.clean)
  ) {
    return true;
  }

  const longerSet = new Set(longer.tokens);
  let shared = 0;
  for (const token of new Set(shorter.tokens)) {
    if (longerSet.has(token)) shared += 1;
  }
  const shorterUnique = new Set(shorter.tokens).size;
  return shorterUnique >= 2 && shared >= 2 && shared / shorterUnique >= 0.8;
}

function detectDuplicateReason(a: Event, b: Event): string | null {
  const festSlot = detectFestivalSlotAbsorptionReason(a, b);
  if (festSlot) {
    return festSlot.reason;
  }

  if (!datesMatchForDuplicate(a, b)) {
    return null;
  }

  if (isLikelySeparateDoubleSession(a, b)) {
    return null;
  }

  const artistMatch = evaluateArtistMatch(a, b);
  const venueMatch = evaluateVenueMatch(a, b, artistMatch);

  if (artistMatch.matched && venueMatch.matched) {
    return `${artistMatch.reason}+${venueMatch.reason}`;
  }

  // Same exact venue & exact same start time with moderately similar title/artist
  if (
    venueMatch.matched &&
    a.startsAt.slice(0, 16) === b.startsAt.slice(0, 16) &&
    bigramSimilarity(
      stripPerformanceNoiseForComparison(getPrimaryEventLabel(a) || a.title),
      stripPerformanceNoiseForComparison(getPrimaryEventLabel(b) || b.title)
    ) >= 0.58
  ) {
    return `same-time-fuzzy-artist+${venueMatch.reason}`;
  }

  // Same concrete venue & exact same start time with overlapping showcase/festival title
  if (
    venueMatch.matched &&
    !isGenericCityVenue(a) &&
    !isGenericCityVenue(b) &&
    a.startsAt.slice(0, 16) === b.startsAt.slice(0, 16) &&
    titlesRepresentSameShowcase(a.title, b.title)
  ) {
    return `same-time-title-overlap+${venueMatch.reason}`;
  }

  return null;
}

function isDirectUrl(url?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!/^https?:\/\/\S+$/i.test(trimmed)) return false;
  if (/conciertosultrasonicos\.blogspot\./i.test(trimmed)) return false;
  return true;
}

function urlQualityScore(url?: string): number {
  if (!isDirectUrl(url)) return 0;
  const lower = url!.toLowerCase();
  // Direct ticket sellers & official venue sites score highest
  if (
    /(?:entradas|tickets|ticketmaster|dice\.fm|ra\.co|skiddle|wegow|feverup|enterticket|vivetix|sarrerak|kafeantzokia|santana27|salabbk|dabadabass|jimmyjazzgasteiz|zentralpamplona|euskalduna|teatroarriaga|camposeliseos|kursaal|kutxabank)/i.test(
      lower
    )
  ) {
    return 3;
  }
  // Open Data portal / generic event listing page
  if (/euskadi\.eus|kulturklik/i.test(lower)) {
    return 1;
  }
  return 2;
}

function priceQualityScore(priceLabel?: string): number {
  if (!priceLabel) return 0;
  const trimmed = priceLabel.trim();
  if (!trimmed) return 0;
  if (/^(?:consultar|de\s+pago|ver\s+web|por\s+confirmar|tbd)$/i.test(trimmed)) {
    return 1;
  }
  if (
    /\d/.test(trimmed) ||
    /\b(?:gratis|gratuita|entrada\s+libre|invitaci[oó]n|voluntad|taquilla\s+inversa|doan)\b/i.test(
      trimmed
    )
  ) {
    return 3;
  }
  return 2;
}

function venuePrecisionScore(event: Event): number {
  let score = 0;
  if (isCanonicalVenueId(event.venueId)) score += 4;
  if (!isGenericCityVenue(event)) score += 2;
  if (typeof event.venueLat === 'number' && typeof event.venueLng === 'number') {
    score += 1;
  }
  return score;
}

function richnessScore(event: Event): number {
  let score = 0;
  score += urlQualityScore(event.url);
  if (event.imageUrl) score += 2;
  if (isCanonicalVenueId(event.venueId)) score += 2;
  score += priceQualityScore(event.priceLabel) >= 2 ? 2 : priceQualityScore(event.priceLabel);
  if (event.lineup.length > 1) score += 2;
  if (event.endsAt) score += 1;
  if (event.soldOut) score += 1;
  if (event.inferredTags && event.inferredTags.length > 0) score += 1;
  score += Math.floor((SOURCE_PRIORITY[event.source] ?? 0) / 30);
  return score;
}

function mergeTagLists(a?: string[], b?: string[]): string[] | undefined {
  const combined: string[] = [];
  const seen = new Set<string>();
  for (const tag of [...(a ?? []), ...(b ?? [])]) {
    const key = normalizeText(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    combined.push(tag);
    if (combined.length >= 8) break;
  }
  return combined.length > 0 ? combined : undefined;
}

function preferCleanerArtistName(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  const aIsAllCaps = a.length > 4 && a === a.toUpperCase() && a !== a.toLowerCase();
  const bIsAllCaps = b.length > 4 && b === b.toUpperCase() && b !== b.toLowerCase();
  if (aIsAllCaps && !bIsAllCaps) return b;
  if (bIsAllCaps && !aIsAllCaps) return a;
  // Prefer shorter cleaner artist name if one includes extra parenthetical/tour text
  if (a.length > b.length + 8 && normalizeText(a).includes(normalizeText(b))) {
    return b;
  }
  return a;
}

function isFestivalTitlePlaceholderLineup(event: Event): boolean {
  if (event.lineup.length !== 1) return false;
  const sole = event.lineup[0]?.artistName ?? '';
  if (!sole) return false;
  if (event.kind === 'festival') {
    return areArtistLabelsEquivalent(sole, event.title);
  }
  return (
    /\b(?:festival|festi|ciclo|homenaje|tributo|noche\s+de|fiesta|show|gala)\b/i.test(
      event.title
    ) && areArtistLabelsEquivalent(sole, event.title)
  );
}

function mergeLineups(
  primary: EventLineupEntry[],
  secondary: EventLineupEntry[],
  options?: { dropPrimaryPlaceholder?: boolean; dropSecondaryPlaceholder?: boolean }
): EventLineupEntry[] {
  const merged: EventLineupEntry[] = [];
  const sourceEntries = [
    ...(options?.dropPrimaryPlaceholder ? [] : primary),
    ...(options?.dropSecondaryPlaceholder ? [] : secondary),
  ];

  for (const entry of sourceEntries) {
    const candidateLabel = entry.artistName ?? entry.artistId;
    if (!candidateLabel) continue;

    const existingIdx = merged.findIndex((existing) => {
      if (existing.day && entry.day && existing.day !== entry.day) {
        return false;
      }
      if (existing.artistId === entry.artistId) return true;
      return areArtistLabelsEquivalent(
        existing.artistName ?? existing.artistId,
        candidateLabel
      );
    });

    if (existingIdx === -1) {
      merged.push({ ...entry });
    } else {
      const existing = merged[existingIdx];
      const existingIsCanonical = !existing.artistId.startsWith('a-live-');
      const candidateIsCanonical = !entry.artistId.startsWith('a-live-');
      const artistId =
        !existingIsCanonical && candidateIsCanonical
          ? entry.artistId
          : existing.artistId;
      const role =
        existing.role === 'headliner' || entry.role === 'headliner'
          ? 'headliner'
          : existing.role ?? entry.role;
      merged[existingIdx] = {
        ...existing,
        artistId,
        artistName: preferCleanerArtistName(existing.artistName, entry.artistName),
        day: existing.day ?? entry.day,
        role,
      };
    }
  }

  return merged;
}

function chooseBestStartsAt(winner: Event, donor: Event): string {
  // If winner is Kulturklik with fallback 20:00 and donor (e.g. Ultrasónicos or direct venue)
  // has an explicit different time on the same calendar date, prefer the explicit showtime.
  if (
    winner.startsAt.slice(0, 10) === donor.startsAt.slice(0, 10) &&
    winner.source === 'kulturklik' &&
    winner.startsAt.slice(11, 16) === '20:00' &&
    (donor.source === 'ultrasonicos' || donor.source === 'venues_json') &&
    donor.startsAt.slice(11, 16) !== '20:00'
  ) {
    return donor.startsAt;
  }
  return winner.startsAt;
}

function chooseBestEndsAt(a?: string, b?: string): string | undefined {
  if (!a) return b;
  if (!b) return a;
  return a >= b ? a : b;
}

function absorbSoloIntoFestival(festival: Event, solo: Event): {
  merged: Event;
  kept: Event;
  dropped: Event;
} {
  // Always preserve the festival's identity, dates, canonical venue, title, URL, and artwork.
  // Only enrich the festival lineup with any missing artists from the standalone slot.
  const mergedLineup = mergeLineups(festival.lineup, solo.lineup, {
    dropPrimaryPlaceholder:
      isFestivalTitlePlaceholderLineup(festival) &&
      solo.lineup.length > 0 &&
      !isFestivalTitlePlaceholderLineup(solo),
  });

  const merged: Event = {
    ...festival,
    lineup: mergedLineup,
    imageUrl: festival.imageUrl ?? solo.imageUrl,
  };

  return { merged, kept: festival, dropped: solo };
}

function mergeDuplicatePair(
  primary: Event,
  secondary: Event,
  reason?: string
): {
  merged: Event;
  kept: Event;
  dropped: Event;
} {
  if (
    reason?.startsWith('festival-slot-') &&
    (primary.kind === 'festival') !== (secondary.kind === 'festival')
  ) {
    return primary.kind === 'festival'
      ? absorbSoloIntoFestival(primary, secondary)
      : absorbSoloIntoFestival(secondary, primary);
  }

  const primaryScore = richnessScore(primary);
  const secondaryScore = richnessScore(secondary);

  let winner: Event;
  let donor: Event;
  if (primaryScore > secondaryScore) {
    winner = primary;
    donor = secondary;
  } else if (secondaryScore > primaryScore) {
    winner = secondary;
    donor = primary;
  } else {
    const prioDiff =
      (SOURCE_PRIORITY[primary.source] ?? 0) -
      (SOURCE_PRIORITY[secondary.source] ?? 0);
    if (prioDiff > 0) {
      winner = primary;
      donor = secondary;
    } else if (prioDiff < 0) {
      winner = secondary;
      donor = primary;
    } else {
      [winner, donor] =
        primary.id.localeCompare(secondary.id) <= 0
          ? [primary, secondary]
          : [secondary, primary];
    }
  }

  const venueSource =
    venuePrecisionScore(donor) > venuePrecisionScore(winner) ? donor : winner;

  const url =
    urlQualityScore(donor.url) > urlQualityScore(winner.url)
      ? donor.url
      : isDirectUrl(winner.url)
      ? winner.url
      : isDirectUrl(donor.url)
      ? donor.url
      : undefined;

  const priceLabel =
    priceQualityScore(donor.priceLabel) > priceQualityScore(winner.priceLabel)
      ? donor.priceLabel
      : winner.priceLabel ?? donor.priceLabel;

  const kind =
    KIND_SPECIFICITY[donor.kind] > KIND_SPECIFICITY[winner.kind]
      ? donor.kind
      : winner.kind;

  const merged: Event = {
    ...winner,
    kind,
    title: preferCleanerArtistName(winner.title, donor.title) || winner.title || donor.title,
    startsAt: chooseBestStartsAt(winner, donor),
    endsAt: chooseBestEndsAt(winner.endsAt, donor.endsAt),
    venueId: venueSource.venueId,
    venueName: venueSource.venueName ?? winner.venueName ?? donor.venueName,
    municipality:
      venueSource.municipality ?? winner.municipality ?? donor.municipality,
    venueLat: venueSource.venueLat ?? winner.venueLat ?? donor.venueLat,
    venueLng: venueSource.venueLng ?? winner.venueLng ?? donor.venueLng,
    url,
    imageUrl: winner.imageUrl ?? donor.imageUrl,
    priceLabel,
    soldOut: winner.soldOut || donor.soldOut || undefined,
    lineup: mergeLineups(winner.lineup, donor.lineup, {
      dropPrimaryPlaceholder:
        isFestivalTitlePlaceholderLineup(winner) &&
        donor.lineup.length > 0 &&
        !isFestivalTitlePlaceholderLineup(donor),
      dropSecondaryPlaceholder:
        isFestivalTitlePlaceholderLineup(donor) &&
        winner.lineup.length > 0 &&
        !isFestivalTitlePlaceholderLineup(winner),
    }),
    inferredTags: mergeTagLists(winner.inferredTags, donor.inferredTags),
    ...(winner.festivalSeriesId ?? donor.festivalSeriesId
      ? { festivalSeriesId: winner.festivalSeriesId ?? donor.festivalSeriesId }
      : {}),
    ...(winner.editionYear ?? donor.editionYear
      ? { editionYear: winner.editionYear ?? donor.editionYear }
      : {}),
  };

  return { merged, kept: winner, dropped: donor };
}

/**
 * Deterministic deduplication across providers with merge diagnostics:
 * - Sorts input deterministically so daily runs keep stable event IDs.
 * - Matches across full lineups, bilingual venue aliases, coordinates, city fallbacks,
 *   festival-slot absorptions, and midnight rollovers.
 * - Iterates to a fixed point (max 4 passes) so transitive merges never leave residual duplicates.
 * - Protects same-source double sessions (>= 2h apart at the same venue).
 * - Preserves canonical venues, best ticket URLs, explicit showtimes, prices, soldOut, and tags.
 */
export function deduplicateEventsWithStats(events: Event[]): DeduplicationResult {
  const sortCandidates = (list: Event[]): Event[] =>
    [...list].sort((a, b) => {
      // Process multi-day festivals before standalone concerts on the same start date
      // so festivals absorb standalone festival-slot duplicates cleanly.
      const dateDiff = a.startsAt.slice(0, 10).localeCompare(b.startsAt.slice(0, 10));
      if (dateDiff !== 0) return dateDiff;
      const kindDiff = KIND_SPECIFICITY[b.kind] - KIND_SPECIFICITY[a.kind];
      if (kindDiff !== 0) return kindDiff;
      const prioDiff =
        (SOURCE_PRIORITY[b.source] ?? 0) - (SOURCE_PRIORITY[a.source] ?? 0);
      if (prioDiff !== 0) return prioDiff;
      return a.id.localeCompare(b.id);
    });

  let current = sortCandidates(events);
  const merges: DuplicateMergeRecord[] = [];
  let crossSourceMerges = 0;
  let intraSourceMerges = 0;

  const MAX_PASSES = 4;
  for (let pass = 0; pass < MAX_PASSES; pass += 1) {
    const nextResult: Event[] = [];
    let mergedThisPass = 0;

    for (const candidate of current) {
      let matchedIndex = -1;
      let matchedReason: string | null = null;

      for (let i = 0; i < nextResult.length; i += 1) {
        const reason = detectDuplicateReason(nextResult[i], candidate);
        if (reason) {
          matchedIndex = i;
          matchedReason = reason;
          break;
        }
      }

      if (matchedIndex === -1) {
        nextResult.push(candidate);
      } else {
        const existing = nextResult[matchedIndex];
        const { merged, kept, dropped } = mergeDuplicatePair(
          existing,
          candidate,
          matchedReason ?? undefined
        );
        nextResult[matchedIndex] = merged;
        mergedThisPass += 1;

        if (kept.source !== dropped.source) {
          crossSourceMerges += 1;
        } else {
          intraSourceMerges += 1;
        }

        merges.push({
          keptId: kept.id,
          droppedId: dropped.id,
          keptSource: kept.source,
          droppedSource: dropped.source,
          dateKey: merged.startsAt.slice(0, 10),
          title: merged.title,
          venueName: merged.venueName,
          reason: matchedReason ?? 'duplicate',
        });
      }
    }

    current = sortCandidates(nextResult);
    if (mergedThisPass === 0) break;
  }

  current.sort((a, b) => {
    const startDiff = a.startsAt.localeCompare(b.startsAt);
    if (startDiff !== 0) return startDiff;
    const venueDiff = a.venueId.localeCompare(b.venueId);
    if (venueDiff !== 0) return venueDiff;
    return a.id.localeCompare(b.id);
  });

  return {
    events: current,
    mergedCount: merges.length,
    crossSourceMerges,
    intraSourceMerges,
    merges,
  };
}

/**
 * Deduplicates events across providers, merging lineups and keeping the richer metadata record.
 */
export function deduplicateEvents(events: Event[]): Event[] {
  return deduplicateEventsWithStats(events).events;
}
