import type { Artist, Event, ScoringWeights } from '../types';
import type { ScoringContext, TagProfile } from './types';

const MIN_IDF_CATALOG_SIZE = 50;

export const MIN_SUBGENRE_MUTE_CONSENSUS = 3;

/**
 * Broad macro-genres that must NEVER be auto-penalized from muting individual artists
 * (e.g. muting Fito should not penalize Geese; muting La Oreja should not penalize Magdalena Bay).
 */
export const BROAD_UMBRELLA_TAGS = new Set([
  'rock',
  'pop',
  'indie',
  'electronic',
  'electronica',
  'club',
  'house',
  'techno',
  'electro',
  'folk',
  'rap',
  'hip-hop',
  'euskal-scene',
  'euskal',
  'rock-y-alternativo',
  'alternativo',
  'blues',
  'soul',
  'funk',
  'jazz',
  'dance',
  'urban',
  'live',
  'concert',
  'irish',
  'spanish',
  'basque',
]);

const EXPLICIT_DISLIKED_PHRASE_ALIASES: Array<{ pattern: RegExp; tags: string[] }> = [
  { pattern: /\btribut/, tags: ['tributo'] },
  { pattern: /\bcoral|\bcoros?\b/, tags: ['coral'] },
  { pattern: /\bclasic|\borquesta|\bsinfonic/, tags: ['clasica'] },
  { pattern: /\bgospel/, tags: ['gospel'] },
  { pattern: /\binfantil|\bninos?\b/, tags: ['infantil'] },
  { pattern: /\bmusical(es)?\b/, tags: ['musical'] },
  { pattern: /\bverbena/, tags: ['verbena'] },
  { pattern: /\bregga?eton|\bregueton/, tags: ['reggaeton'] },
  { pattern: /\btrap\b/, tags: ['trap'] },
  { pattern: /\bhard\s*-?\s*techno/, tags: ['hard-techno', 'hard-dance', 'hardcore-hardstyle'] },
  { pattern: /\bhardcore|\bhardstyle/, tags: ['hardcore-hardstyle', 'hard-dance'] },
  { pattern: /\bhard\s*-?\s*trance/, tags: ['hard-trance'] },
  { pattern: /\bnu\s*-?\s*metal/, tags: ['nu-metal'] },
  { pattern: /\bmetal\b/, tags: ['metal', 'nu-metal'] },
  { pattern: /\bdubstep\b/, tags: ['dubstep'] },
  { pattern: /\bflamenco\b/, tags: ['flamenco'] },
  { pattern: /\bcumbia\b|\bsalsa\b|\bbachata\b/, tags: ['cumbia', 'salsa', 'bachata'] },
];

const NORMALIZE_TAG_CACHE_MAX = 10000;
const normalizeTagCache = new Map<string, string>();

export function normalizeTag(tag: string): string {
  const cached = normalizeTagCache.get(tag);
  if (cached !== undefined) return cached;
  const normalized = tag
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (normalizeTagCache.size >= NORMALIZE_TAG_CACHE_MAX) {
    normalizeTagCache.clear();
  }
  normalizeTagCache.set(tag, normalized);
  return normalized;
}

/**
 * Parses the user's explicit "¿Algo que NO quieras ver ni en pintura?" free-text field
 * into normalized penalized tags without accidentally nuking broad umbrella genres
 * from qualified phrases like "Pop comercial".
 */
export function parseExplicitDislikedTags(raw?: string): Set<string> {
  const result = new Set<string>();
  if (!raw || !raw.trim()) return result;

  const entries = raw
    .split(/[,;\n]+/)
    .map((part) => normalizeTag(part))
    .filter(Boolean);

  for (const entry of entries) {
    let matchedAlias = false;
    for (const rule of EXPLICIT_DISLIKED_PHRASE_ALIASES) {
      if (rule.pattern.test(entry)) {
        for (const t of rule.tags) result.add(t);
        matchedAlias = true;
      }
    }
    if (matchedAlias) continue;

    // Single-word explicit entries map directly if not qualified ("pop comercial" won't nuke all pop)
    if (!entry.includes(' ')) {
      result.add(entry);
    }
  }

  return result;
}

// Cached catalog IDF specificity table keyed by `catalogVersion` (tags never change on status/intent taps)
let cachedIdfVersion = -1;
let cachedTagSpecificity: Map<string, number> = new Map();

function getOrBuildTagSpecificity(
  context: ScoringContext
): Map<string, number> {
  if (
    context.catalogVersion !== undefined &&
    context.catalogVersion > 0 &&
    cachedIdfVersion === context.catalogVersion
  ) {
    return cachedTagSpecificity;
  }

  const docFreq = new Map<string, number>();
  let totalTaggedArtists = 0;

  for (const artist of Object.values(context.artistsById)) {
    if (artist.tags.length === 0) continue;
    totalTaggedArtists += 1;
    const seenForDoc = new Set<string>();
    for (const rawTag of artist.tags) {
      const key = normalizeTag(rawTag);
      if (!key || seenForDoc.has(key)) continue;
      seenForDoc.add(key);
      docFreq.set(key, (docFreq.get(key) ?? 0) + 1);
    }
  }

  // IDF-based specificity multiplier in [0.25, 1.0] for real catalogs (>= 50 tagged artists):
  // generic tags (electronic on 58% of catalog) give a soft nudge, niche tags (uk-garage, post-punk) get full weight.
  const tagSpecificity = new Map<string, number>();
  if (totalTaggedArtists >= MIN_IDF_CATALOG_SIZE) {
    for (const [key, df] of docFreq.entries()) {
      const idf = Math.log((totalTaggedArtists + 1) / (df + 1));
      const mult = Math.max(0.25, Math.min(1.0, idf / 3.2));
      tagSpecificity.set(key, mult);
    }
  }

  if (context.catalogVersion !== undefined && context.catalogVersion > 0) {
    cachedIdfVersion = context.catalogVersion;
    cachedTagSpecificity = tagSpecificity;
  }
  return tagSpecificity;
}

export function buildTagProfile(context: ScoringContext): TagProfile {
  const positiveWeights = new Map<string, number>();
  const mutedArtistTags = new Map<string, Set<string>>();
  const tagSpecificity = getOrBuildTagSpecificity(context);

  const ratedArtists: Iterable<Artist> = context.ratedArtistIds
    ? (function* () {
        for (const id of context.ratedArtistIds!) {
          const artist = context.artistsById[id];
          if (artist) yield artist;
        }
      })()
    : Object.values(context.artistsById);

  for (const artist of ratedArtists) {
    if (
      artist.status === 'idol' ||
      artist.status === 'love' ||
      artist.status === 'like'
    ) {
      const weight =
        artist.status === 'idol' ? 3 : artist.status === 'love' ? 2 : 1;
      const seenForArtist = new Set<string>();
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (!key || seenForArtist.has(key)) continue;
        seenForArtist.add(key);
        positiveWeights.set(key, (positiveWeights.get(key) ?? 0) + weight);
      }
    } else if (artist.status === 'muted') {
      const tagSet = new Set<string>();
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (key) tagSet.add(key);
      }
      mutedArtistTags.set(artist.id, tagSet);
    }
  }

  // Enrich muted artist tags with event-level inferredTags for solo events
  if (mutedArtistTags.size > 0) {
    for (const ev of context.allEvents) {
      if (!ev.inferredTags || ev.inferredTags.length === 0) continue;
      if (ev.lineup.length !== 1) continue;
      const soleId = ev.lineup[0]?.artistId;
      const tagSet = soleId ? mutedArtistTags.get(soleId) : undefined;
      if (!tagSet) continue;
      for (const rawTag of ev.inferredTags) {
        const key = normalizeTag(rawTag);
        if (key) tagSet.add(key);
      }
    }
  }

  const mutedCounts = new Map<string, number>();
  for (const tagSet of mutedArtistTags.values()) {
    for (const key of tagSet) {
      mutedCounts.set(key, (mutedCounts.get(key) ?? 0) + 1);
    }
  }

  const explicitDislikedTags = parseExplicitDislikedTags(context.dislikedStyles);

  if (context.tagOverrides) {
    for (const [rawKey, mode] of Object.entries(context.tagOverrides)) {
      const key = normalizeTag(rawKey);
      if (!key) continue;
      if (mode === 'neutral') {
        positiveWeights.delete(key);
        mutedCounts.delete(key);
        explicitDislikedTags.delete(key);
      } else if (mode === 'muted') {
        positiveWeights.delete(key);
        explicitDislikedTags.add(key);
      }
    }
  }

  return {
    positiveWeights,
    mutedCounts,
    explicitDislikedTags,
    tagSpecificity,
  };
}

export function computeArtistTagAffinity(
  artist: Artist,
  event: Event,
  tagProfile: TagProfile,
  weights: ScoringWeights
): {
  positiveTagPoints: number;
  negativeTagPoints: number;
  matchedTags: string[];
  penalizedTags: string[];
} {
  // Explicitly loved/liked artists are never penalized by muted tags and
  // already carry their explicit taste weight.
  if (
    artist.status === 'idol' ||
    artist.status === 'love' ||
    artist.status === 'like' ||
    (tagProfile.positiveWeights.size === 0 &&
      tagProfile.mutedCounts.size === 0 &&
      tagProfile.explicitDislikedTags.size === 0)
  ) {
    return {
      positiveTagPoints: 0,
      negativeTagPoints: 0,
      matchedTags: [],
      penalizedTags: [],
    };
  }

  const targetTags = new Map<string, string>();
  const sourceTags =
    event.lineup.length <= 2
      ? [...artist.tags, ...(event.inferredTags ?? [])]
      : artist.tags;

  for (const rawTag of sourceTags) {
    const key = normalizeTag(rawTag);
    if (key && !targetTags.has(key)) {
      targetTags.set(key, rawTag.trim());
    }
  }

  if (targetTags.size === 0) {
    return {
      positiveTagPoints: 0,
      negativeTagPoints: 0,
      matchedTags: [],
      penalizedTags: [],
    };
  }

  let negativeTotal = 0;
  const penalizedTags: string[] = [];

  for (const [key, displayLabel] of targetTags.entries()) {
    const mutedCount = tagProfile.mutedCounts.get(key) ?? 0;
    const positiveWeight = tagProfile.positiveWeights.get(key) ?? 0;
    const isExplicitDisliked = tagProfile.explicitDislikedTags.has(key);

    if (isExplicitDisliked && positiveWeight === 0) {
      penalizedTags.push(displayLabel);
      negativeTotal += weights.mutedGenrePenalty * 2;
      continue;
    }

    // Never auto-penalize broad umbrella genres (rock, pop, indie, electronic, etc.)
    // from individual artist mutes. Narrow subgenres/styles require organic consensus (>= 3 muted, 0 liked/loved).
    if (
      !BROAD_UMBRELLA_TAGS.has(key) &&
      mutedCount >= MIN_SUBGENRE_MUTE_CONSENSUS &&
      positiveWeight === 0
    ) {
      penalizedTags.push(displayLabel);
      const excess = mutedCount - MIN_SUBGENRE_MUTE_CONSENSUS + 1;
      negativeTotal += Math.min(2, excess) * weights.mutedGenrePenalty;
    }
  }

  const cappedNegative =
    negativeTotal > 0
      ? -Math.min(weights.maxNegativeTagPenalty, Math.round(negativeTotal))
      : 0;

  let positiveTotal = 0;
  const matchedTags: string[] = [];

  for (const [key, displayLabel] of targetTags.entries()) {
    const strength = tagProfile.positiveWeights.get(key) ?? 0;
    if (strength <= 0) continue;
    matchedTags.push(displayLabel);
    const specificity = tagProfile.tagSpecificity.get(key) ?? 1;
    // 1 liked artist tag -> +12, 1 loved artist tag -> +16, strong multi-artist tag -> +18,
    // scaled by corpus specificity (IDF) so generic macro-tags stay gentle.
    positiveTotal += Math.min(18, 8 + strength * 4) * specificity;
  }

  const cappedPositive =
    positiveTotal > 0
      ? Math.min(weights.maxPositiveTagAffinity, Math.round(positiveTotal))
      : 0;

  return {
    positiveTagPoints: cappedPositive,
    negativeTagPoints: cappedNegative,
    matchedTags,
    penalizedTags,
  };
}
