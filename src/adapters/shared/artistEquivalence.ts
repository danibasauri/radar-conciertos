import {
  areArtistNamesTypoVariants,
  canonicalArtistKey,
} from './artistCanonicalization';
import { normalizeText } from './normalization';

export const ARTIST_STOPWORDS = new Set([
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

export function stripPerformanceNoiseForComparison(value: string): string {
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
  const bandSuffixMatch = normalized.match(
    /^(.+?)\s+(?:musika\s+taldea|taldea|banda)$/
  );
  if (bandSuffixMatch) {
    const core = bandSuffixMatch[1].trim();
    if (core.length >= 2 && !ARTIST_STOPWORDS.has(core)) {
      normalized = core;
    }
  }
  return normalized;
}

export function compactAlphaNum(value: string): string {
  return value.replace(/[^a-z0-9]/g, '');
}

export function extractMeaningfulTokens(
  value: string,
  filterStopwords = true
): string[] {
  const tokens = normalizeText(value)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((token) => token.length >= 2);
  if (!filterStopwords) return tokens;
  const filtered = tokens.filter((token) => !ARTIST_STOPWORDS.has(token));
  return filtered.length > 0 ? filtered : tokens;
}

export function tokenOverlapRatio(
  a: string,
  b: string,
  filterStopwords = true
): number {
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

export function bigramSimilarity(a: string, b: string): number {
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

export function hasWordBoundaryContainment(
  shorter: string,
  longer: string
): boolean {
  if (shorter.length < 4) return false;
  const escaped = shorter.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return new RegExp(`(?:^|\\s)${escaped}(?:$|\\s)`).test(longer);
}

/**
 * Determines whether two raw artist labels refer to the same artist despite
 * tour/live suffixes, accents, punctuation, or minor spelling variants.
 * Kept isolated from `deduplication.ts` so mobile runtime stays lean.
 */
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
