import type {
  Artist,
  ArtistScoreContribution,
  Event,
  EventLineupEntry,
  MonthHeatmapData,
  MonthHeatmapDay,
  RadarDayEventItem,
  RadarDaySection,
  RadarPreferences,
  ScoreBreakdown,
  ScoredEvent,
  ScoringWeights,
  TunerSuggestion,
  UserLocation,
  Venue,
} from './types';

export const BILBAO_HOME_LOCATION: UserLocation = {
  city: 'Bilbao',
  lat: 43.263,
  lng: -2.935,
};

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  artistLove: 100,
  artistLike: 55,
  artistSuggested: 30,

  maxPositiveTagAffinity: 14,
  mutedGenrePenalty: 18,
  maxNegativeTagPenalty: 70,

  maxSimilarDirectAffinity: 52,
  maxSimilarSecondDegreeAffinity: 18,
  maxSimilarCombinedAffinity: 56,
  similarMutedConsensusPenalty: 18,

  maxCoBillingAffinity: 30,
  maxCombinedAmbientAffinity: 36,

  lineupWeights: [1.0, 0.45, 0.25, 0.15],
  lineupTailWeight: 0.08,

  nearbyMaxDistanceKm: 120,

  attendedRecurringFestivalBonus: 26,
  attendedRecurringFestivalCap: 40,

  distanceFreeRadiusKm: 15,
  distanceNearRadiusKm: 120,
  distanceNearMaxPenalty: 45,
  distanceMidRadiusKm: 400,
  distanceMidMaxPenalty: 60,
  distanceFarRadiusKm: 1500,
  distanceFarMaxPenalty: 80,
  distanceAbsoluteMaxPenalty: 85,
  weekdayPenaltyRampEndKm: 35,
  weekdayExtraDistancePenalty: 22,
  ambientWeekdayCutoffKm: 30,
  ambientWeekendCutoffKm: 75,

  localSignalMaxDistanceKm: 30,
  travelSignalMinDistanceKm: 150,
  localInterestedArtistBonus: 12,
  localInterestedArtistCap: 18,
  localInterestedSceneBonus: 6,
  localInterestedSceneCap: 12,
  travelInterestedArtistBonus: 25,
  travelInterestedArtistCap: 40,
  travelInterestedSceneBonus: 10,
  travelInterestedSceneCap: 20,
  travelPassedDistanceExtraPenalty: 30,

  distantNoiseMinDistanceKm: 150,
  distantNoiseMinScore: 20,

  heatmapMinScore: 15,
  heatmapMaxScore: 115,
};

export const DEFAULT_RADAR_PREFERENCES: RadarPreferences = {
  mobility: 'regional',
  weekdays: 'balanced',
  discovery: 'balanced',
  format: 'all',
};

/**
 * Derives effective `ScoringWeights` from user-configurable Radar context preferences.
 * When all preferences are at their defaults, returns `base` unchanged.
 */
export function applyRadarPreferencesToWeights(
  base: ScoringWeights,
  prefs?: Partial<RadarPreferences>
): ScoringWeights {
  if (!prefs) return base;
  const mobility = prefs.mobility ?? DEFAULT_RADAR_PREFERENCES.mobility;
  const weekdays = prefs.weekdays ?? DEFAULT_RADAR_PREFERENCES.weekdays;
  const discovery = prefs.discovery ?? DEFAULT_RADAR_PREFERENCES.discovery;
  const format = prefs.format ?? DEFAULT_RADAR_PREFERENCES.format;

  const next: ScoringWeights = { ...base };

  if (mobility === 'local_only') {
    next.distanceNearMaxPenalty = 64;
    next.distanceMidMaxPenalty = 78;
    next.distanceFarMaxPenalty = 92;
    next.distanceAbsoluteMaxPenalty = 98;
    next.ambientWeekendCutoffKm = 35;
  } else if (mobility === 'traveler') {
    next.distanceNearMaxPenalty = 36;
    next.distanceMidMaxPenalty = 48;
    next.distanceFarMaxPenalty = 62;
    next.distanceAbsoluteMaxPenalty = 68;
    next.distantNoiseMinScore = 15;
  }

  if (weekdays === 'weekend_only') {
    next.weekdayExtraDistancePenalty = 36;
    next.ambientWeekdayCutoffKm = 20;
  } else if (weekdays === 'any_day') {
    next.weekdayExtraDistancePenalty = 0;
    next.ambientWeekdayCutoffKm = 65;
  }

  if (discovery === 'safe') {
    next.maxPositiveTagAffinity = 8;
    next.maxCoBillingAffinity = 18;
    next.maxCombinedAmbientAffinity = 22;
    next.maxSimilarSecondDegreeAffinity = 10;
  } else if (discovery === 'explorer') {
    next.maxPositiveTagAffinity = 20;
    next.maxCoBillingAffinity = 38;
    next.maxCombinedAmbientAffinity = 46;
    next.maxSimilarSecondDegreeAffinity = 24;
  }

  if (format === 'concerts_festivals') {
    next.clubScoreDelta = -10;
  } else if (format === 'club_friendly') {
    next.clubScoreDelta = 8;
  } else {
    next.clubScoreDelta = 0;
  }

  return next;
}

export interface PreparedSignalEvent {
  id: string;
  intent: 'interested' | 'passed' | 'attended';
  distanceKm: number;
  lineupLength: number;
  artistIds: Set<string>;
  artistNormalizedTags: string[][];
  allNormalizedTags: Set<string>;
}

export interface CoBillingLink {
  seedArtistId: string;
  seedArtistName: string;
  weight: number;
  eventId: string;
}

export interface AttendedFestivalEntry {
  eventId: string;
  year: number;
}

export interface SimilarRatedEdge {
  ratedArtist: Artist;
  status: 'love' | 'like' | 'muted';
  rankWeight: number;
}

export interface SimilarBridgeEdge {
  ratedArtist: Artist;
  status: 'love' | 'like';
  rankWeight: number;
  bridgeName: string;
}

export interface PreparedSimilarGraph {
  ratedByKey: Map<string, { artist: Artist; status: 'love' | 'like' | 'muted' }>;
  reverseFromRated: Map<string, SimilarRatedEdge[]>;
  secondDegreeBridges: Map<string, SimilarBridgeEdge[]>;
}

export interface PreparedScoringData {
  tagProfile: TagProfile;
  coBillingLinksByArtist: Map<string, CoBillingLink[]>;
  similarGraph: PreparedSimilarGraph;
  venueDistanceById: Map<string, number>;
  interestedSignals: PreparedSignalEvent[];
  passedSignals: PreparedSignalEvent[];
  passedArtistIds: Set<string>;
  attendedFestivalEntriesBySeries: Map<string, AttendedFestivalEntry[]>;
}

export interface ScoringContext {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  allEvents: Event[];
  homeLocation: UserLocation;
  /** Optional explicit disliked styles text from onboarding profile */
  dislikedStyles?: string;
  /** Optional O(1) index of non-neutral artist IDs (`love` | `like` | `muted`) */
  ratedArtistIds?: ReadonlySet<string>;
  /** Optional precomputed index reused across batch scoring calls */
  prepared?: PreparedScoringData;
}

const EARTH_RADIUS_KM = 6371;
const MAX_MULTI_DAY_SPAN = 14;
const MAX_FOCUSED_COBILLING_LINEUP = 15;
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

function toRadians(degrees: number): number {
  return (degrees * Math.PI) / 180;
}

/**
 * Great-circle distance between two coordinates in kilometers (1 decimal precision).
 */
export function haversineDistanceKm(
  a: { lat: number; lng: number },
  b: { lat: number; lng: number }
): number {
  const dLat = toRadians(b.lat - a.lat);
  const dLng = toRadians(b.lng - a.lng);
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);

  const sinLat = Math.sin(dLat / 2);
  const sinLng = Math.sin(dLng / 2);

  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  const km = 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
  return Math.round(km * 10) / 10;
}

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
 * Continuous distance penalty curve (no hard cutoff):
 * - 0..15 km (Bilbao / Gran Bilbao metro): 0
 * - 15..120 km (Euskadi / day drive, concave ramp): 0 -> -45
 *   (e.g. Aretxabaleta 38 km ≈ -16, Vitoria ~47-50 km ≈ -20, Donostia ~74-78 km ≈ -31/-32)
 * - 120..400 km (weekend trip): -45 -> -60
 * - 400..1500+ km (European flight): -60 -> -80 (absolute cap -85)
 */
export function computeDistancePenalty(
  distanceKm: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (distanceKm <= weights.distanceFreeRadiusKm) {
    return 0;
  }

  let penalty = 0;

  if (distanceKm <= weights.distanceNearRadiusKm) {
    const ratio =
      (distanceKm - weights.distanceFreeRadiusKm) /
      Math.max(1, weights.distanceNearRadiusKm - weights.distanceFreeRadiusKm);
    penalty = Math.pow(ratio, 0.7) * weights.distanceNearMaxPenalty;
  } else if (distanceKm <= weights.distanceMidRadiusKm) {
    const ratio =
      (distanceKm - weights.distanceNearRadiusKm) /
      Math.max(1, weights.distanceMidRadiusKm - weights.distanceNearRadiusKm);
    penalty =
      weights.distanceNearMaxPenalty +
      ratio * (weights.distanceMidMaxPenalty - weights.distanceNearMaxPenalty);
  } else if (distanceKm <= weights.distanceFarRadiusKm) {
    const ratio =
      (distanceKm - weights.distanceMidRadiusKm) /
      Math.max(1, weights.distanceFarRadiusKm - weights.distanceMidRadiusKm);
    penalty =
      weights.distanceMidMaxPenalty +
      ratio * (weights.distanceFarMaxPenalty - weights.distanceMidMaxPenalty);
  } else {
    const extraKm = distanceKm - weights.distanceFarRadiusKm;
    penalty = Math.min(
      weights.distanceAbsoluteMaxPenalty,
      weights.distanceFarMaxPenalty + extraKm * 0.005
    );
  }

  const rounded = Math.round(penalty);
  return rounded === 0 ? 0 : -rounded;
}

const SUNDAY_WORKDAY_START_HOUR = 17;

function extractLocalStartHour(iso?: string): number | null {
  if (!iso) return null;
  const match = iso.match(/T(\d{2}):(\d{2})/);
  if (!match) return null;
  const hour = Number.parseInt(match[1], 10);
  return Number.isNaN(hour) ? null : hour;
}

/**
 * Returns true if a `YYYY-MM-DD` date falls on a strict workday (Monday..Wednesday).
 * Thursday is intentionally excluded (user is willing to sacrifice sleep on Thursdays).
 */
export function isWeekdayDateKey(dateKey: string): boolean {
  const dt = parseDateKeyToUtcDate(dateKey);
  if (!dt) return false;
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat
  return dow >= 1 && dow <= 3;
}

/**
 * Returns true if an event on `dateKey` falls in the workday-eve window:
 * Sunday afternoon/evening (>= 17:00) through Wednesday evening.
 *
 * Exempt:
 * - Thursday, Friday, Saturday (all day)
 * - Sunday early morning (00:00..05:59 = Saturday night clubbing) and Sunday matinee/vermouth (< 17:00)
 * - Multi-day festivals covering at least one Thu/Fri/Sat day
 */
export function isWorkdayEvent(
  dateKey: string,
  event?: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>
): boolean {
  const dt = parseDateKeyToUtcDate(dateKey);
  if (!dt) return false;
  const dow = dt.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue, 3=Wed, 4=Thu, 5=Fri, 6=Sat

  // Thu, Fri, Sat are never workday-penalized
  if (dow === 4 || dow === 5 || dow === 6) {
    return false;
  }

  // Exempt multi-day festivals that cover at least one Thu/Fri/Sat day
  if (event && event.kind === 'festival' && event.endsAt) {
    const keys = getEventDateKeys(event as Event);
    if (
      keys.length > 1 &&
      keys.some((k) => {
        const d = parseDateKeyToUtcDate(k)?.getUTCDay();
        return d === 4 || d === 5 || d === 6;
      })
    ) {
      return false;
    }
  }

  // Monday..Wednesday are workdays all day
  if (dow >= 1 && dow <= 3) {
    return true;
  }

  // Sunday (dow === 0): workday only from 17:00 onward (Sunday afternoon/evening)
  if (!event) {
    return false;
  }
  const startDateKey = event.startsAt.slice(0, 10);
  if (startDateKey === dateKey) {
    const hour = extractLocalStartHour(event.startsAt);
    if (hour !== null) {
      return hour >= SUNDAY_WORKDAY_START_HOUR;
    }
    return event.kind !== 'festival';
  }

  // Multi-day non-festival event spilling into Sunday without a Sunday start time:
  // treat as weekend if it also covers Fri or Sat.
  if (event.endsAt) {
    const keys = getEventDateKeys(event as Event);
    if (
      keys.some((k) => {
        const d = parseDateKeyToUtcDate(k)?.getUTCDay();
        return d === 5 || d === 6;
      })
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Extra distance surcharge on workday nights (Sun >= 17:00 through Wed) for concerts/club nights
 * outside the user's immediate local metro area (> 15 km, ramping smoothly to -22 pts at 35 km+).
 * Thursday..Saturday, Sunday morning/vermouth (< 17:00), and weekend-spanning festivals are exempt.
 */
export function computeWeekdayDistancePenalty(
  distanceKm: number,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (distanceKm <= weights.distanceFreeRadiusKm) {
    return 0;
  }
  if (!isWorkdayEvent(dateKey, event)) {
    return 0;
  }

  const rampSpan = Math.max(
    1,
    weights.weekdayPenaltyRampEndKm - weights.distanceFreeRadiusKm
  );
  const ratio = Math.min(
    1,
    Math.max(0, (distanceKm - weights.distanceFreeRadiusKm) / rampSpan)
  );
  const rounded = Math.round(ratio * weights.weekdayExtraDistancePenalty);
  return rounded === 0 ? 0 : -rounded;
}

/**
 * Retention factor [0..1] for passive ambient affinity (genre tags, co-billing,
 * and local scene intent) as distance grows from the user's immediate metro area.
 *
 * Rationale: passive tag similarity is a local discovery signal (<= 15 km), NOT
 * a reason to drive 45+ minutes on a workday night for an unknown artist.
 * Active conviction (`love`, `like`, `suggested`, explicit artist intent, attended
 * festivals) is NEVER attenuated by this factor.
 * - <= 15 km: 1.0 (100% ambient discovery)
 * - Workday nights (Sun >= 17:00 .. Wed): linear decay 15 km -> 30 km (0% beyond 30 km)
 * - Thu..Sat, Sun < 17:00 & weekend festivals: linear decay 15 km -> 75 km (0% beyond 75 km)
 */
export function computeAmbientDistanceFactor(
  distanceKm: number,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (distanceKm <= weights.distanceFreeRadiusKm) {
    return 1;
  }

  const treatAsWorkday = isWorkdayEvent(dateKey, event);

  const cutoffKm = treatAsWorkday
    ? weights.ambientWeekdayCutoffKm
    : weights.ambientWeekendCutoffKm;

  if (distanceKm >= cutoffKm) {
    return 0;
  }

  const span = Math.max(1, cutoffKm - weights.distanceFreeRadiusKm);
  const remaining = (cutoffKm - distanceKm) / span;
  return Math.max(0, Math.min(1, remaining));
}

interface TagProfile {
  positiveWeights: Map<string, number>;
  mutedCounts: Map<string, number>;
  explicitDislikedTags: Set<string>;
  tagSpecificity: Map<string, number>;
}

function buildTagProfile(context: ScoringContext): TagProfile {
  const positiveWeights = new Map<string, number>();
  const mutedArtistTags = new Map<string, Set<string>>();
  const docFreq = new Map<string, number>();
  let totalTaggedArtists = 0;

  for (const artist of Object.values(context.artistsById)) {
    if (artist.tags.length > 0) {
      totalTaggedArtists += 1;
      const seenForDoc = new Set<string>();
      for (const rawTag of artist.tags) {
        const key = normalizeTag(rawTag);
        if (!key || seenForDoc.has(key)) continue;
        seenForDoc.add(key);
        docFreq.set(key, (docFreq.get(key) ?? 0) + 1);
      }
    }

    if (artist.status === 'love' || artist.status === 'like') {
      const weight = artist.status === 'love' ? 2 : 1;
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

  const explicitDislikedTags = parseExplicitDislikedTags(context.dislikedStyles);

  return {
    positiveWeights,
    mutedCounts,
    explicitDislikedTags,
    tagSpecificity,
  };
}

/**
 * Builds a 1-hop artist-to-artist co-billing graph from focused bills (2..15 artists)
 * so neutral artists who share club nights / showcases / support bills with the user's
 * `love` or `like` artists receive a micro-scene proximity boost on their other dates.
 * Huge eclectic festivals (> 15 acts) are intentionally excluded to avoid cross-genre noise.
 */
function buildCoBillingIndex(
  context: ScoringContext
): Map<string, CoBillingLink[]> {
  const linksByArtist = new Map<string, CoBillingLink[]>();

  // Quick exit if user has no loved/liked artists yet (O(R) when ratedArtistIds is provided)
  let hasAnySeed = false;
  if (context.ratedArtistIds) {
    for (const id of context.ratedArtistIds) {
      const artist = context.artistsById[id];
      if (artist && (artist.status === 'love' || artist.status === 'like')) {
        hasAnySeed = true;
        break;
      }
    }
  } else {
    for (const artist of Object.values(context.artistsById)) {
      if (artist.status === 'love' || artist.status === 'like') {
        hasAnySeed = true;
        break;
      }
    }
  }
  if (!hasAnySeed) return linksByArtist;

  const processBillGroup = (eventId: string, artistIds: string[]) => {
    const k = artistIds.length;
    if (k < 2 || k > MAX_FOCUSED_COBILLING_LINEUP) return;

    const seeds: Array<{ artist: Artist; weight: number }> = [];
    const targets: Artist[] = [];

    for (const id of artistIds) {
      const artist = context.artistsById[id];
      if (!artist || artist.status === 'muted') continue;
      if (artist.status === 'love') {
        seeds.push({ artist, weight: 1.0 });
      } else if (artist.status === 'like') {
        seeds.push({ artist, weight: 0.55 });
      } else {
        targets.push(artist);
      }
    }

    if (seeds.length === 0 || targets.length === 0) return;

    const billTightness = 1 / Math.sqrt(k - 1);
    for (const target of targets) {
      let list = linksByArtist.get(target.id);
      if (!list) {
        list = [];
        linksByArtist.set(target.id, list);
      }
      for (const seed of seeds) {
        list.push({
          seedArtistId: seed.artist.id,
          seedArtistName: seed.artist.name,
          weight: seed.weight * billTightness,
          eventId,
        });
      }
    }
  };

  for (const event of context.allEvents) {
    if (event.hidden || event.lineup.length < 2) continue;

    // If festival/event has per-day lineup splits, evaluate each day as its own focused bill
    let hasDaySplits = false;
    for (const entry of event.lineup) {
      if (entry.day) {
        hasDaySplits = true;
        break;
      }
    }

    if (hasDaySplits) {
      const byDay = new Map<string, Set<string>>();
      for (const entry of event.lineup) {
        const key = entry.day ?? '__all__';
        let set = byDay.get(key);
        if (!set) {
          set = new Set<string>();
          byDay.set(key, set);
        }
        set.add(entry.artistId);
      }
      for (const idSet of byDay.values()) {
        processBillGroup(event.id, Array.from(idSet));
      }
    } else {
      const uniqueIds = new Set<string>();
      for (const entry of event.lineup) {
        uniqueIds.add(entry.artistId);
      }
      processBillGroup(event.id, Array.from(uniqueIds));
    }
  }

  return linksByArtist;
}

function getCachedVenueDistance(
  venue: Venue,
  context: ScoringContext,
  venueDistanceById: Map<string, number>
): number {
  const cached = venueDistanceById.get(venue.id);
  if (cached !== undefined) return cached;
  const km = haversineDistanceKm(context.homeLocation, venue);
  venueDistanceById.set(venue.id, km);
  return km;
}

const FESTIVAL_SERIES_TITLE_MATCHERS: Array<{
  seriesId: string;
  test: (normTitle: string) => boolean;
}> = [
  {
    seriesId: 'fest-primavera-porto',
    test: (t) => t.includes('primavera') && (t.includes('porto') || t.includes('oporto')),
  },
  {
    seriesId: 'fest-primavera-sound-bcn',
    test: (t) => t.includes('primavera sound') && !t.includes('madrid'),
  },
  {
    seriesId: 'fest-bilbao-bbk-live',
    test: (t) => t.includes('bbk live') || t.includes('bilbao live festival'),
  },
  {
    seriesId: 'fest-azkena-rock',
    test: (t) => t.includes('azkena rock'),
  },
  {
    seriesId: 'fest-sonar-barcelona',
    test: (t) =>
      /\bsonar\b/.test(t) &&
      !t.includes('lisboa') &&
      !t.includes('istanbul') &&
      !t.includes('reykjavik'),
  },
  {
    seriesId: 'fest-fib-benicassim',
    test: (t) => t.includes('benicassim') || /\bfib\b/.test(t),
  },
  {
    seriesId: 'fest-mad-cool',
    test: (t) => t.includes('mad cool'),
  },
  {
    seriesId: 'fest-nos-alive',
    test: (t) => t.includes('nos alive') || t.includes('optimus alive'),
  },
  {
    seriesId: 'fest-paredes-de-coura',
    test: (t) => t.includes('paredes de coura'),
  },
  {
    seriesId: 'fest-resurrection-fest',
    test: (t) => t.includes('resurrection fest'),
  },
  {
    seriesId: 'fest-sonorama-ribera',
    test: (t) => t.includes('sonorama'),
  },
  {
    seriesId: 'fest-cruilla',
    test: (t) => t.includes('cruilla'),
  },
  {
    seriesId: 'fest-bime-live',
    test: (t) => /\bbime\b/.test(t),
  },
  {
    seriesId: 'fest-dekmantel',
    test: (t) => t.includes('dekmantel'),
  },
  {
    seriesId: 'fest-dantz-festival',
    test: (t) => t.includes('dantz festival'),
  },
  {
    seriesId: 'fest-kappa-futur',
    test: (t) => t.includes('kappa futur'),
  },
  {
    seriesId: 'fest-glastonbury',
    test: (t) => t.includes('glastonbury'),
  },
  {
    seriesId: 'fest-monegros',
    test: (t) => t.includes('monegros'),
  },
  {
    seriesId: 'fest-canelaparty',
    test: (t) => t.includes('canelaparty') || t.includes('canela party'),
  },
  {
    seriesId: 'fest-tomavistas',
    test: (t) => t.includes('tomavistas'),
  },
  {
    seriesId: 'fest-vina-rock',
    test: (t) => t.includes('vina rock'),
  },
  {
    seriesId: 'fest-arenal-sound',
    test: (t) => t.includes('arenal sound'),
  },
  {
    seriesId: 'fest-ehz',
    test: (t) => t.includes('euskal herria zuzenean') || /\behz\b/.test(t),
  },
];

/**
 * Resolves a canonical recurring festival series ID (e.g. `fest-bilbao-bbk-live`)
 * from explicit metadata, watchlist/archive ID conventions, or title normalization.
 */
export function resolveFestivalSeriesId(event: Event): string | null {
  if (event.festivalSeriesId) return event.festivalSeriesId;

  const idMatch = event.id.match(/^(?:wl|past)-(fest-[a-z0-9-]+)-\d{4}$/);
  if (idMatch?.[1]) return idMatch[1];

  if (event.kind !== 'festival') return null;

  const normTitle = event.title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  for (const matcher of FESTIVAL_SERIES_TITLE_MATCHERS) {
    if (matcher.test(normTitle)) return matcher.seriesId;
  }

  return null;
}

/**
 * Precomputes the tag profile, venue distance cache, and compact signal-event index
 * once per scoring pass so batch scoring (`groupEventsByDay`, `rankEvents`, etc.)
 * runs in O(E) instead of O(E * (A + E)).
 */
export function normalizeArtistGraphKey(name: string): string {
  const base = normalizeTag(name)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!base) return '';
  if (base.startsWith('the ') && base.length > 7) {
    return base.slice(4);
  }
  return base;
}

function getSimilarRankWeight(rankIndex: number): number {
  if (rankIndex < 3) return 1.0;
  if (rankIndex < 7) return 0.78;
  if (rankIndex < 12) return 0.58;
  return 0.42;
}

function buildPreparedSimilarGraph(
  artistsById: Record<string, Artist>,
  ratedArtistIds?: ReadonlySet<string>
): PreparedSimilarGraph {
  const ratedByKey = new Map<
    string,
    { artist: Artist; status: 'love' | 'like' | 'muted' }
  >();
  const reverseFromRated = new Map<string, SimilarRatedEdge[]>();
  const secondDegreeBridges = new Map<string, SimilarBridgeEdge[]>();

  const statusPriority: Record<'love' | 'like' | 'muted', number> = {
    love: 3,
    like: 2,
    muted: 1,
  };

  const candidates: Iterable<Artist> = ratedArtistIds
    ? (function* () {
        for (const id of ratedArtistIds) {
          const artist = artistsById[id];
          if (artist) yield artist;
        }
      })()
    : Object.values(artistsById);

  for (const artist of candidates) {
    if (
      artist.status !== 'love' &&
      artist.status !== 'like' &&
      artist.status !== 'muted'
    ) {
      continue;
    }
    const key = normalizeArtistGraphKey(artist.name);
    if (!key) continue;

    const prev = ratedByKey.get(key);
    if (!prev || statusPriority[artist.status] > statusPriority[prev.status]) {
      ratedByKey.set(key, { artist, status: artist.status });
    }
  }

  for (const { artist: ratedArtist, status } of ratedByKey.values()) {
    const neighbors = ratedArtist.similarArtists;
    if (!neighbors || neighbors.length === 0) continue;

    for (let i = 0; i < neighbors.length; i += 1) {
      const neighborName = neighbors[i];
      const neighborKey = normalizeArtistGraphKey(neighborName);
      if (!neighborKey) continue;
      const rankWeight = getSimilarRankWeight(i);

      const revList = reverseFromRated.get(neighborKey);
      const revEdge: SimilarRatedEdge = { ratedArtist, status, rankWeight };
      if (revList) revList.push(revEdge);
      else reverseFromRated.set(neighborKey, [revEdge]);

      if (status === 'love' || status === 'like') {
        const bridgeList = secondDegreeBridges.get(neighborKey);
        const bridgeEdge: SimilarBridgeEdge = {
          ratedArtist,
          status,
          rankWeight,
          bridgeName: neighborName.trim(),
        };
        if (bridgeList) bridgeList.push(bridgeEdge);
        else secondDegreeBridges.set(neighborKey, [bridgeEdge]);
      }
    }
  }

  return {
    ratedByKey,
    reverseFromRated,
    secondDegreeBridges,
  };
}

export interface ArtistSimilarAffinityResult {
  similarPoints: number;
  similarNegativePoints: number;
  directPoints: number;
  secondDegreePoints: number;
  matchedArtists: string[];
  degree?: 1 | 2;
  mutedArtists: string[];
  hasMutedConflict: boolean;
}

const SIMILAR_DIMINISHING_WEIGHTS = [1.0, 0.45, 0.25, 0.15];

function computeArtistSimilarAffinity(
  artist: Artist,
  prepared: PreparedScoringData,
  weights: ScoringWeights
): ArtistSimilarAffinityResult {
  if (artist.status !== 'neutral') {
    return {
      similarPoints: 0,
      similarNegativePoints: 0,
      directPoints: 0,
      secondDegreePoints: 0,
      matchedArtists: [],
      mutedArtists: [],
      hasMutedConflict: false,
    };
  }

  const graph = prepared.similarGraph;
  if (graph.ratedByKey.size === 0) {
    return {
      similarPoints: 0,
      similarNegativePoints: 0,
      directPoints: 0,
      secondDegreePoints: 0,
      matchedArtists: [],
      mutedArtists: [],
      hasMutedConflict: false,
    };
  }

  const artistKey = normalizeArtistGraphKey(artist.name);
  const directPositive = new Map<
    string,
    { name: string; basePoints: number; weight: number; mutual: boolean }
  >();
  const directMuted = new Map<string, { name: string; weight: number }>();

  // Direction A: candidate's own similarArtists -> user's rated artists
  const ownNeighbors = artist.similarArtists ?? [];
  for (let i = 0; i < ownNeighbors.length; i += 1) {
    const neighborKey = normalizeArtistGraphKey(ownNeighbors[i]);
    if (!neighborKey || neighborKey === artistKey) continue;
    const rated = graph.ratedByKey.get(neighborKey);
    if (!rated) continue;

    const rw = getSimilarRankWeight(i);
    if (rated.status === 'love' || rated.status === 'like') {
      const basePoints = rated.status === 'love' ? 36 : 20;
      const existing = directPositive.get(neighborKey);
      if (!existing || rw > existing.weight) {
        directPositive.set(neighborKey, {
          name: rated.artist.name,
          basePoints,
          weight: rw,
          mutual: existing?.mutual ?? false,
        });
      }
    } else if (rated.status === 'muted') {
      const existing = directMuted.get(neighborKey);
      if (!existing || rw > existing.weight) {
        directMuted.set(neighborKey, { name: rated.artist.name, weight: rw });
      }
    }
  }

  // Direction B: user's rated artists' similarArtists -> candidate artist
  if (artistKey) {
    const revEdges = graph.reverseFromRated.get(artistKey) ?? [];
    for (const edge of revEdges) {
      const ratedKey = normalizeArtistGraphKey(edge.ratedArtist.name);
      if (!ratedKey || ratedKey === artistKey) continue;
      if (edge.status === 'love' || edge.status === 'like') {
        const basePoints = edge.status === 'love' ? 36 : 20;
        const existing = directPositive.get(ratedKey);
        if (existing) {
          existing.weight = Math.max(existing.weight, edge.rankWeight);
          existing.mutual = true;
        } else {
          directPositive.set(ratedKey, {
            name: edge.ratedArtist.name,
            basePoints,
            weight: edge.rankWeight,
            mutual: false,
          });
        }
      } else if (edge.status === 'muted') {
        const existing = directMuted.get(ratedKey);
        if (!existing || edge.rankWeight > existing.weight) {
          directMuted.set(ratedKey, {
            name: edge.ratedArtist.name,
            weight: edge.rankWeight,
          });
        }
      }
    }
  }

  const rankedDirect = Array.from(directPositive.values())
    .map((m) => ({
      name: m.name,
      score: m.basePoints * m.weight * (m.mutual ? 1.15 : 1.0),
    }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  let directRaw = 0;
  for (
    let i = 0;
    i < rankedDirect.length && i < SIMILAR_DIMINISHING_WEIGHTS.length;
    i += 1
  ) {
    directRaw += rankedDirect[i].score * SIMILAR_DIMINISHING_WEIGHTS[i];
  }
  const directPoints = Math.min(
    weights.maxSimilarDirectAffinity,
    Math.round(directRaw)
  );

  // 2nd-degree bridge affinity: requires >= 2 distinct bridge artists shared with user's love/like
  let secondDegreePoints = 0;
  const secondDegreeMatches: Array<{ name: string; score: number }> = [];

  if (ownNeighbors.length > 0 && graph.secondDegreeBridges.size > 0) {
    const sharedBridgeKeys = new Set<string>();
    const ratedViaBridges = new Map<
      string,
      { name: string; score: number; bridges: Set<string> }
    >();

    for (let i = 0; i < ownNeighbors.length; i += 1) {
      const bridgeKey = normalizeArtistGraphKey(ownNeighbors[i]);
      if (!bridgeKey || bridgeKey === artistKey) continue;
      const edges = graph.secondDegreeBridges.get(bridgeKey);
      if (!edges || edges.length === 0) continue;

      const candWeight = getSimilarRankWeight(i);
      for (const edge of edges) {
        const ratedKey = normalizeArtistGraphKey(edge.ratedArtist.name);
        if (!ratedKey || ratedKey === artistKey || directPositive.has(ratedKey)) {
          continue;
        }
        sharedBridgeKeys.add(bridgeKey);
        const stepScore =
          (edge.status === 'love' ? 9 : 5) * candWeight * edge.rankWeight;
        const prev = ratedViaBridges.get(ratedKey);
        if (prev) {
          prev.bridges.add(bridgeKey);
          prev.score += stepScore;
        } else {
          ratedViaBridges.set(ratedKey, {
            name: edge.ratedArtist.name,
            score: stepScore,
            bridges: new Set([bridgeKey]),
          });
        }
      }
    }

    if (sharedBridgeKeys.size >= 2 && ratedViaBridges.size > 0) {
      const ranked2nd = Array.from(ratedViaBridges.values()).sort(
        (a, b) =>
          b.bridges.size - a.bridges.size ||
          b.score - a.score ||
          a.name.localeCompare(b.name)
      );
      let raw2nd = 0;
      for (let i = 0; i < ranked2nd.length && i < 3; i += 1) {
        raw2nd += ranked2nd[i].score * (i === 0 ? 1.0 : i === 1 ? 0.5 : 0.25);
        secondDegreeMatches.push({
          name: ranked2nd[i].name,
          score: ranked2nd[i].score,
        });
      }
      secondDegreePoints = Math.min(
        weights.maxSimilarSecondDegreeAffinity,
        Math.round(raw2nd)
      );
    }
  }

  const similarPoints = Math.min(
    weights.maxSimilarCombinedAffinity,
    directPoints + secondDegreePoints
  );

  const matchedArtists = [
    ...rankedDirect.map((m) => m.name),
    ...secondDegreeMatches.map((m) => m.name),
  ].slice(0, 3);

  const degree: 1 | 2 | undefined =
    directPoints > 0 ? 1 : secondDegreePoints > 0 ? 2 : undefined;

  // Conservative negative consensus: ONLY penalize when >= 2 muted artists match AND
  // there is ZERO positive similarity match. Single-muted or mixed matches incur 0 penalty
  // and feed "Resolver dudas" for manual calibration.
  const mutedList = Array.from(directMuted.values())
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
    .map((m) => m.name);

  let similarNegativePoints = 0;
  if (mutedList.length >= 2 && directPositive.size === 0) {
    const basePen = weights.similarMutedConsensusPenalty;
    similarNegativePoints = -Math.min(
      basePen + 8,
      basePen + (mutedList.length - 2) * 5
    );
  }

  const hasMutedConflict =
    mutedList.length > 0 &&
    (directPositive.size > 0 || mutedList.length === 1);

  return {
    similarPoints,
    similarNegativePoints,
    directPoints,
    secondDegreePoints,
    matchedArtists,
    degree,
    mutedArtists: mutedList.slice(0, 3),
    hasMutedConflict,
  };
}

/**
 * Distance retention factor for 1st-degree similarity graph matches:
 * Holds stronger than generic tags on weekend regional trips (up to ~120 km),
 * while decaying to 0 for distant European acts without explicit artist rating.
 */
function computeSimilarDirectDistanceFactor(
  distanceKm: number,
  dateKey: string,
  event: Pick<Event, 'kind' | 'startsAt' | 'endsAt'>
): number {
  const isWorkday = isWorkdayEvent(dateKey, event);
  if (isWorkday) {
    if (distanceKm <= 18) return 1;
    if (distanceKm >= 45) return 0;
    return 1 - (distanceKm - 18) / (45 - 18);
  }
  if (distanceKm <= 25) return 1;
  if (distanceKm <= 115) {
    return 1 - ((distanceKm - 25) / (115 - 25)) * 0.55;
  }
  if (distanceKm >= 160) return 0;
  return 0.45 * (1 - (distanceKm - 115) / (160 - 115));
}

export function prepareScoringData(context: ScoringContext): PreparedScoringData {
  const tagProfile = buildTagProfile(context);
  const coBillingLinksByArtist = buildCoBillingIndex(context);
  const similarGraph = buildPreparedSimilarGraph(
    context.artistsById,
    context.ratedArtistIds
  );
  const venueDistanceById = new Map<string, number>();
  const interestedSignals: PreparedSignalEvent[] = [];
  const passedSignals: PreparedSignalEvent[] = [];
  const passedArtistIds = new Set<string>();
  const attendedFestivalEntriesBySeries = new Map<
    string,
    AttendedFestivalEntry[]
  >();

  for (const signalEvent of context.allEvents) {
    if (
      signalEvent.intent !== 'interested' &&
      signalEvent.intent !== 'passed' &&
      signalEvent.intent !== 'attended'
    ) {
      continue;
    }

    const signalVenue = context.venuesById[signalEvent.venueId];
    if (!signalVenue) continue;

    const isInterested = signalEvent.intent === 'interested';
    const isAttended = signalEvent.intent === 'attended';
    const isLargeAttendedFestival =
      isAttended &&
      (signalEvent.kind === 'festival' || signalEvent.lineup.length > 4);

    if (isAttended && signalEvent.kind === 'festival') {
      const seriesId = resolveFestivalSeriesId(signalEvent);
      if (seriesId) {
        const year =
          signalEvent.editionYear ??
          Number.parseInt(signalEvent.startsAt.slice(0, 4), 10);
        if (!Number.isNaN(year)) {
          const list = attendedFestivalEntriesBySeries.get(seriesId) ?? [];
          list.push({ eventId: signalEvent.id, year });
          attendedFestivalEntriesBySeries.set(seriesId, list);
        }
      }
    }

    const artistIds = new Set<string>();
    const artistNormalizedTags: string[][] = [];
    const allNormalizedTags = new Set<string>();

    for (const entry of signalEvent.lineup) {
      const artist = context.artistsById[entry.artistId];
      if (!artist || artist.status === 'muted') continue;

      // For large attended festivals (e.g. 50+ acts), only treat explicitly loved/liked acts
      // as direct artist conviction signals so neutral acts the user didn't see aren't inflated.
      if (
        isLargeAttendedFestival &&
        artist.status !== 'love' &&
        artist.status !== 'like'
      ) {
        continue;
      }

      artistIds.add(artist.id);

      if ((isInterested || isAttended) && artist.tags.length > 0) {
        const normalizedTags: string[] = [];
        for (const rawTag of artist.tags) {
          const key = normalizeTag(rawTag);
          if (key) {
            normalizedTags.push(key);
            allNormalizedTags.add(key);
          }
        }
        if (normalizedTags.length > 0) {
          artistNormalizedTags.push(normalizedTags);
        }
      }
    }

    // For large attended festivals, always include the festival's curated scene tags
    // so travel conviction calibrates for that musical scene even before rating individual acts.
    if (
      isLargeAttendedFestival &&
      signalEvent.inferredTags &&
      signalEvent.inferredTags.length > 0
    ) {
      const festTags: string[] = [];
      for (const rawTag of signalEvent.inferredTags) {
        const key = normalizeTag(rawTag);
        if (key) {
          festTags.push(key);
          allNormalizedTags.add(key);
        }
      }
      if (festTags.length > 0) {
        artistNormalizedTags.push(festTags);
      }
    }

    if (artistIds.size === 0 && allNormalizedTags.size === 0) continue;

    const distanceKm = getCachedVenueDistance(
      signalVenue,
      context,
      venueDistanceById
    );

    if (isInterested || isAttended) {
      interestedSignals.push({
        id: signalEvent.id,
        intent: isAttended ? 'attended' : 'interested',
        distanceKm,
        lineupLength: signalEvent.lineup.length,
        artistIds,
        artistNormalizedTags,
        allNormalizedTags,
      });
    } else if (signalEvent.lineup.length <= 2) {
      passedSignals.push({
        id: signalEvent.id,
        intent: 'passed',
        distanceKm,
        lineupLength: signalEvent.lineup.length,
        artistIds,
        artistNormalizedTags,
        allNormalizedTags,
      });
      for (const id of artistIds) {
        passedArtistIds.add(id);
      }
    }
  }

  return {
    tagProfile,
    coBillingLinksByArtist,
    similarGraph,
    venueDistanceById,
    interestedSignals,
    passedSignals,
    passedArtistIds,
    attendedFestivalEntriesBySeries,
  };
}

function withPreparedContext(context: ScoringContext): ScoringContext {
  if (context.prepared) return context;
  return {
    ...context,
    prepared: prepareScoringData(context),
  };
}

function computeArtistTagAffinity(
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

function computeArtistCoBillingAffinity(
  artist: Artist,
  currentEventId: string,
  prepared: PreparedScoringData,
  weights: ScoringWeights
): { coBillingPoints: number; relatedArtists: string[] } {
  if (artist.status === 'love' || artist.status === 'like') {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  const links = prepared.coBillingLinksByArtist.get(artist.id);
  if (!links || links.length === 0) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  // Exclude links originating from the current event so an opening act doesn't
  // gain artificial co-billing points on the seed artist's own gig.
  const weightBySeed = new Map<string, { name: string; weight: number }>();
  const seenSeedEvent = new Set<string>();
  let totalWeight = 0;

  for (const link of links) {
    if (link.eventId === currentEventId) continue;
    const dedupKey = `${link.seedArtistId}::${link.eventId}`;
    if (seenSeedEvent.has(dedupKey)) continue;
    seenSeedEvent.add(dedupKey);

    totalWeight += link.weight;
    const prev = weightBySeed.get(link.seedArtistId);
    if (prev) {
      prev.weight += link.weight;
    } else {
      weightBySeed.set(link.seedArtistId, {
        name: link.seedArtistName,
        weight: link.weight,
      });
    }
  }

  if (totalWeight <= 0) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  const coBillingPoints = Math.min(
    weights.maxCoBillingAffinity,
    Math.round(totalWeight * 42)
  );
  if (coBillingPoints <= 0) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  const relatedArtists = Array.from(weightBySeed.values())
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((entry) => entry.name);

  return { coBillingPoints, relatedArtists };
}

/**
 * Calibrates local vs. travel willingness from historical `interested` and `passed` events:
 * - Local `interested` (<= 30 km) reinforces local/nearby affinity up to a strict cap,
 *   and does NOT inflate an artist into a European travel recommendation.
 * - Distant `interested` (>= 150 km) boosts travel affinity for that artist and their scene.
 * - Distant `passed` (>= 150 km) never hurts local affinity, but dampens future distant
 *   events of the same artist at that distance or farther ("like locally, won't travel").
 */
export function computeArtistIntentCalibration(
  targetArtist: Artist,
  targetDistanceKm: number,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: { excludeEventId?: string }
): {
  intentPoints: number;
  artistIntentPoints: number;
  sceneIntentPoints: number;
  travelPassPenaltyPoints: number;
} {
  const prepared = context.prepared ?? prepareScoringData(context);
  const isTargetTravel = targetDistanceKm >= weights.travelSignalMinDistanceKm;
  const excludeEventId = options?.excludeEventId;

  const shouldCheckPassed =
    isTargetTravel && prepared.passedArtistIds.has(targetArtist.id);

  if (prepared.interestedSignals.length === 0 && !shouldCheckPassed) {
    return {
      intentPoints: 0,
      artistIntentPoints: 0,
      sceneIntentPoints: 0,
      travelPassPenaltyPoints: 0,
    };
  }

  let hasDistantPassAtOrCloser = false;
  if (shouldCheckPassed) {
    for (const signal of prepared.passedSignals) {
      if (excludeEventId && signal.id === excludeEventId) continue;
      if (
        signal.artistIds.has(targetArtist.id) &&
        signal.distanceKm >= weights.travelSignalMinDistanceKm &&
        signal.distanceKm <= targetDistanceKm + 50
      ) {
        hasDistantPassAtOrCloser = true;
        break;
      }
    }
  }

  let localArtistBonus = 0;
  let localSceneBonus = 0;
  let travelArtistBonus = 0;
  let travelSceneBonus = 0;

  let targetTagSet: Set<string> | null = null;
  const getTargetTagSet = (): Set<string> => {
    if (targetTagSet !== null) return targetTagSet;
    targetTagSet = new Set<string>();
    for (const rawTag of targetArtist.tags) {
      const key = normalizeTag(rawTag);
      if (key) targetTagSet.add(key);
    }
    return targetTagSet;
  };

  for (const signal of prepared.interestedSignals) {
    if (excludeEventId && signal.id === excludeEventId) continue;

    const isSignalTravel = signal.distanceKm >= weights.travelSignalMinDistanceKm;
    // Travel targets only use travel-proven signals
    if (isTargetTravel && !isSignalTravel) continue;

    const isSignalLocal = signal.distanceKm <= weights.localSignalMaxDistanceKm;
    const includesTargetArtist = signal.artistIds.has(targetArtist.id);

    if (includesTargetArtist) {
      if (isSignalTravel) {
        travelArtistBonus += weights.travelInterestedArtistBonus;
      } else if (isSignalLocal || !isTargetTravel) {
        localArtistBonus += weights.localInterestedArtistBonus;
      }
    } else if (
      targetArtist.tags.length > 0 &&
      signal.allNormalizedTags.size > 0
    ) {
      const targetSet = getTargetTagSet();
      if (targetSet.size === 0) continue;

      let hasAnyOverlap = false;
      for (const tag of targetSet) {
        if (signal.allNormalizedTags.has(tag)) {
          hasAnyOverlap = true;
          break;
        }
      }
      if (!hasAnyOverlap) continue;

      let maxSharedTags = 0;
      for (const signalTags of signal.artistNormalizedTags) {
        let shared = 0;
        for (const tag of signalTags) {
          if (targetSet.has(tag)) {
            shared += 1;
          }
        }
        if (shared > maxSharedTags) maxSharedTags = shared;
      }

      if (maxSharedTags > 0) {
        const tagFactor = Math.min(2, maxSharedTags) * 0.5 + 0.5;
        if (isSignalTravel) {
          travelSceneBonus += weights.travelInterestedSceneBonus * tagFactor;
        } else if (isSignalLocal || !isTargetTravel) {
          localSceneBonus += weights.localInterestedSceneBonus * tagFactor;
        }
      }
    }
  }

  let artistIntentPoints = 0;
  let sceneIntentPoints = 0;
  if (isTargetTravel) {
    // Only travel-proven signals boost long-distance events
    artistIntentPoints = Math.min(weights.travelInterestedArtistCap, travelArtistBonus);
    sceneIntentPoints = Math.min(weights.travelInterestedSceneCap, travelSceneBonus);
  } else {
    // Local / nearby events benefit from local signals (capped) + any travel conviction
    artistIntentPoints =
      Math.min(weights.localInterestedArtistCap, localArtistBonus) +
      Math.min(weights.travelInterestedArtistCap, travelArtistBonus) * 0.5;
    sceneIntentPoints = Math.min(weights.localInterestedSceneCap, localSceneBonus);
  }
  const intentPoints = artistIntentPoints + sceneIntentPoints;

  const travelPassPenaltyPoints =
    isTargetTravel && hasDistantPassAtOrCloser
      ? -weights.travelPassedDistanceExtraPenalty
      : 0;

  return {
    intentPoints: Math.round(intentPoints),
    artistIntentPoints: Math.round(artistIntentPoints),
    sceneIntentPoints: Math.round(sceneIntentPoints),
    travelPassPenaltyPoints,
  };
}

const MAX_LINEUP_TAIL_STEPS = 6;
const LINEUP_TAIL_DECAY = 0.55;

function getLineupWeight(rankIndex: number, weights: ScoringWeights): number {
  if (rankIndex < weights.lineupWeights.length) {
    return weights.lineupWeights[rankIndex];
  }
  const tailStep = rankIndex - weights.lineupWeights.length;
  if (tailStep >= MAX_LINEUP_TAIL_STEPS) {
    return 0;
  }
  return weights.lineupTailWeight * Math.pow(LINEUP_TAIL_DECAY, tailStep);
}

function resolveLineupEntriesForDay(
  event: Event,
  forDay?: string
): EventLineupEntry[] {
  if (!forDay) return event.lineup;
  const daySpecific = event.lineup.filter((entry) => entry.day === forDay);
  return daySpecific.length > 0 ? daySpecific : event.lineup;
}

export interface ScoreEventOptions {
  /** Optional YYYY-MM-DD for scoring a specific day of a multi-day festival */
  forDay?: string;
  /** Keep distant events even if below `distantNoiseMinScore` (e.g. ArtistDetail / VenueDetail) */
  includeDistantNoise?: boolean;
  /** Keep events explicitly marked `passed` */
  includePassed?: boolean;
}

/**
 * Unified scoring engine for every event type:
 * solo concerts, multi-band local nights, European showcases, and multi-day festivals.
 */
export function scoreEvent(
  event: Event,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: ScoreEventOptions
): ScoredEvent | null {
  if (event.hidden) return null;
  if (!options?.includePassed && event.intent === 'passed') return null;

  const venue = context.venuesById[event.venueId];
  if (!venue) return null;

  const effectiveContext = withPreparedContext(context);
  const prepared = effectiveContext.prepared!;

  const distanceKm = getCachedVenueDistance(
    venue,
    effectiveContext,
    prepared.venueDistanceById
  );
  const tagProfile = prepared.tagProfile;
  const activeEntries = resolveLineupEntriesForDay(event, options?.forDay);

  const uniqueArtists: Artist[] = [];
  const seenArtistIds = new Set<string>();
  let totalResolvedArtists = 0;
  let mutedArtistCount = 0;

  for (const entry of activeEntries) {
    if (seenArtistIds.has(entry.artistId)) continue;
    seenArtistIds.add(entry.artistId);

    const artist = context.artistsById[entry.artistId];
    if (!artist) continue;
    totalResolvedArtists += 1;

    if (artist.status === 'muted') {
      mutedArtistCount += 1;
      continue;
    }
    uniqueArtists.push(artist);
  }

  // If every artist in the bill is muted (or none resolved), exclude the event
  if (totalResolvedArtists === 0 || uniqueArtists.length === 0) {
    return null;
  }
  if (mutedArtistCount === totalResolvedArtists) {
    return null;
  }

  // Score each individual artist
  const rawContributions: Array<
    ArtistScoreContribution & {
      _artistIntentPoints: number;
      _sceneIntentPoints: number;
      _similarDirectPoints: number;
      _similarSecondDegreePoints: number;
    }
  > = uniqueArtists.map((artist) => {
    let explicitPoints = 0;
    if (artist.status === 'love') {
      explicitPoints = weights.artistLove;
    } else if (artist.status === 'like') {
      explicitPoints = weights.artistLike;
    } else if (artist.source === 'suggested') {
      explicitPoints = weights.artistSuggested;
    }

    const tagAffinity = computeArtistTagAffinity(artist, event, tagProfile, weights);
    const similar = computeArtistSimilarAffinity(artist, prepared, weights);
    const coBilling = computeArtistCoBillingAffinity(
      artist,
      event.id,
      prepared,
      weights
    );
    const intentCal = computeArtistIntentCalibration(
      artist,
      distanceKm,
      effectiveContext,
      weights,
      { excludeEventId: event.id }
    );

    const rawScore =
      explicitPoints +
      similar.similarPoints +
      similar.similarNegativePoints +
      tagAffinity.positiveTagPoints +
      tagAffinity.negativeTagPoints +
      coBilling.coBillingPoints +
      intentCal.intentPoints +
      intentCal.travelPassPenaltyPoints;

    return {
      artist,
      explicitPoints,
      positiveTagPoints: tagAffinity.positiveTagPoints,
      negativeTagPoints: tagAffinity.negativeTagPoints,
      similarPoints: similar.similarPoints > 0 ? similar.similarPoints : undefined,
      similarNegativePoints:
        similar.similarNegativePoints < 0
          ? similar.similarNegativePoints
          : undefined,
      similarMatchedArtists:
        similar.matchedArtists.length > 0 ? similar.matchedArtists : undefined,
      similarDegree: similar.degree,
      similarMutedArtists:
        similar.mutedArtists.length > 0 ? similar.mutedArtists : undefined,
      coBillingPoints: coBilling.coBillingPoints,
      coBillingRelatedArtists:
        coBilling.relatedArtists.length > 0
          ? coBilling.relatedArtists
          : undefined,
      intentPoints: intentCal.intentPoints,
      travelPassPenaltyPoints: intentCal.travelPassPenaltyPoints,
      matchedTags: tagAffinity.matchedTags,
      penalizedTags: tagAffinity.penalizedTags,
      rawScore,
      weightedContribution: 0,
      _artistIntentPoints: intentCal.artistIntentPoints,
      _sceneIntentPoints: intentCal.sceneIntentPoints,
      _similarDirectPoints: similar.directPoints,
      _similarSecondDegreePoints: similar.secondDegreePoints,
    };
  });

  // Sort by individual affinity descending so the strongest acts lead the diminishing curve
  rawContributions.sort((a, b) => {
    if (b.rawScore !== a.rawScore) return b.rawScore - a.rawScore;
    if (b.explicitPoints !== a.explicitPoints) return b.explicitPoints - a.explicitPoints;
    return a.artist.name.localeCompare(b.artist.name);
  });

  const targetDateKey = options?.forDay ?? event.startsAt.slice(0, 10);
  const ambientFactor = computeAmbientDistanceFactor(
    distanceKm,
    targetDateKey,
    event,
    weights
  );
  const similarDirectDistanceFactor = computeSimilarDirectDistanceFactor(
    distanceKm,
    targetDateKey,
    event
  );

  // Combine with diminishing returns, capping event-level ambient signals (tags, co-billing & scene intent)
  // and keeping artist similarity graph as the primary discovery driver for neutral artists.
  let musicScoreFloat = 0;
  let explicitSum = 0;
  let positiveTagSum = 0;
  let negativeTagSum = 0;
  let similarDirectSum = 0;
  let similarSecondDegreeSum = 0;
  let similarNegativeSum = 0;
  let coBillingSum = 0;
  let intentSum = 0;
  let artistIntentSum = 0;
  let sceneIntentSum = 0;
  let travelPassSum = 0;

  const allNegative = rawContributions[0].rawScore < 0;

  if (allNegative) {
    const primary = rawContributions[0];
    const adjPosTags = primary.positiveTagPoints * ambientFactor;
    const adjCoBilling = (primary.coBillingPoints ?? 0) * ambientFactor;
    const adjSimDirect =
      primary._similarDirectPoints * similarDirectDistanceFactor;
    const adjSim2nd = primary._similarSecondDegreePoints * ambientFactor;
    const adjSimNeg = primary.similarNegativePoints ?? 0;
    const isTargetTravel = distanceKm >= weights.travelSignalMinDistanceKm;
    const adjSceneIntent = isTargetTravel
      ? primary._sceneIntentPoints
      : primary._sceneIntentPoints * ambientFactor;
    const adjIntent = primary._artistIntentPoints + adjSceneIntent;
    const adjRaw =
      primary.explicitPoints +
      adjSimDirect +
      adjSim2nd +
      adjSimNeg +
      adjPosTags +
      adjCoBilling +
      primary.negativeTagPoints +
      adjIntent +
      primary.travelPassPenaltyPoints;

    primary.weightedContribution = Math.round(adjRaw * 10) / 10;
    musicScoreFloat = adjRaw;
    explicitSum = primary.explicitPoints;
    positiveTagSum = adjPosTags;
    negativeTagSum = primary.negativeTagPoints;
    similarDirectSum = adjSimDirect;
    similarSecondDegreeSum = adjSim2nd;
    similarNegativeSum = adjSimNeg;
    coBillingSum = adjCoBilling;
    intentSum = adjIntent;
    travelPassSum = primary.travelPassPenaltyPoints;
  } else {
    let positiveRank = 0;
    for (const contrib of rawContributions) {
      if (contrib.rawScore < 0) {
        contrib.weightedContribution = 0;
        continue;
      }
      const factor = getLineupWeight(positiveRank, weights);
      positiveRank += 1;
      if (factor <= 0) {
        contrib.weightedContribution = 0;
        continue;
      }
      contrib.weightedContribution = Math.round(contrib.rawScore * factor * 10) / 10;
      explicitSum += contrib.explicitPoints * factor;
      positiveTagSum += contrib.positiveTagPoints * factor;
      negativeTagSum += contrib.negativeTagPoints * factor;
      similarDirectSum += contrib._similarDirectPoints * factor;
      similarSecondDegreeSum += contrib._similarSecondDegreePoints * factor;
      similarNegativeSum += (contrib.similarNegativePoints ?? 0) * factor;
      coBillingSum += (contrib.coBillingPoints ?? 0) * factor;
      artistIntentSum += contrib._artistIntentPoints * factor;
      sceneIntentSum += contrib._sceneIntentPoints * factor;
      travelPassSum += contrib.travelPassPenaltyPoints * factor;
    }

    const isTargetTravel = distanceKm >= weights.travelSignalMinDistanceKm;
    const maxEventArtistIntent = isTargetTravel
      ? weights.travelInterestedArtistCap
      : weights.localInterestedArtistCap + weights.travelInterestedArtistCap * 0.5;
    const maxEventSceneIntent = isTargetTravel
      ? weights.travelInterestedSceneCap
      : weights.localInterestedSceneCap;

    positiveTagSum = Math.min(weights.maxPositiveTagAffinity, positiveTagSum);
    coBillingSum = Math.min(weights.maxCoBillingAffinity, coBillingSum);
    if (positiveTagSum + coBillingSum > weights.maxCombinedAmbientAffinity) {
      positiveTagSum = Math.max(
        0,
        weights.maxCombinedAmbientAffinity - coBillingSum
      );
    }

    similarDirectSum = Math.min(weights.maxSimilarDirectAffinity, similarDirectSum);
    similarSecondDegreeSum = Math.min(
      weights.maxSimilarSecondDegreeAffinity,
      similarSecondDegreeSum
    );
    if (
      similarDirectSum + similarSecondDegreeSum >
      weights.maxSimilarCombinedAffinity
    ) {
      similarSecondDegreeSum = Math.max(
        0,
        weights.maxSimilarCombinedAffinity - similarDirectSum
      );
    }

    // Attenuate passive ambient signals by distance & weekday.
    // 1st-degree similarity graph holds stronger on regional weekend trips than generic tags.
    positiveTagSum *= ambientFactor;
    coBillingSum *= ambientFactor;
    similarDirectSum *= similarDirectDistanceFactor;
    similarSecondDegreeSum *= ambientFactor;

    artistIntentSum = Math.min(maxEventArtistIntent, artistIntentSum);
    sceneIntentSum = Math.min(maxEventSceneIntent, sceneIntentSum);
    if (!isTargetTravel) {
      sceneIntentSum *= ambientFactor;
    }
    intentSum = artistIntentSum + sceneIntentSum;

    musicScoreFloat =
      explicitSum +
      similarDirectSum +
      similarSecondDegreeSum +
      similarNegativeSum +
      positiveTagSum +
      coBillingSum +
      negativeTagSum +
      intentSum +
      travelPassSum;
  }

  const musicScore = Math.round(musicScoreFloat);

  let attendedFestivalPoints = 0;
  let attendedFestivalYears: number[] | undefined;
  if (event.kind === 'festival') {
    const seriesId = resolveFestivalSeriesId(event);
    const attendedEntries = seriesId
      ? prepared.attendedFestivalEntriesBySeries.get(seriesId)
      : undefined;
    if (attendedEntries && attendedEntries.length > 0) {
      const otherYears = Array.from(
        new Set(
          attendedEntries
            .filter((entry) => entry.eventId !== event.id)
            .map((entry) => entry.year)
        )
      ).sort((a, b) => b - a);
      if (otherYears.length > 0) {
        const baseBonus = weights.attendedRecurringFestivalBonus ?? 26;
        const capBonus = weights.attendedRecurringFestivalCap ?? 40;
        attendedFestivalPoints = Math.min(
          capBonus,
          baseBonus + (otherYears.length - 1) * 10
        );
        attendedFestivalYears = otherYears;
      }
    }
  }

  const distancePenaltyPoints = computeDistancePenalty(distanceKm, weights);
  const weekdayDistancePenaltyPoints = computeWeekdayDistancePenalty(
    distanceKm,
    targetDateKey,
    event,
    weights
  );

  const formatDelta =
    event.kind === 'club' && weights.clubScoreDelta ? weights.clubScoreDelta : 0;

  const total =
    musicScore +
    attendedFestivalPoints +
    distancePenaltyPoints +
    weekdayDistancePenaltyPoints +
    formatDelta;

  // Distant noise cutoff: keep the agenda clean of irrelevant far-away events
  // unless the user already marked the event as `interested` or `attended`.
  if (
    !options?.includeDistantNoise &&
    event.intent !== 'interested' &&
    event.intent !== 'attended' &&
    distanceKm >= weights.distantNoiseMinDistanceKm &&
    total < weights.distantNoiseMinScore
  ) {
    return null;
  }

  const matchedTagsSet = new Set<string>();
  const penalizedTagsSet = new Set<string>();
  const coBillingRelatedSet = new Set<string>();
  const similarMatchedSet = new Set<string>();
  const similarMutedSet = new Set<string>();
  let eventSimilarDegree: 1 | 2 | undefined;
  for (const c of rawContributions) {
    for (const tag of c.matchedTags) matchedTagsSet.add(tag);
    for (const tag of c.penalizedTags) penalizedTagsSet.add(tag);
    if (c.coBillingRelatedArtists) {
      for (const name of c.coBillingRelatedArtists) {
        coBillingRelatedSet.add(name);
      }
    }
    if (c.similarMatchedArtists) {
      for (const name of c.similarMatchedArtists) {
        similarMatchedSet.add(name);
      }
    }
    if (c.similarMutedArtists) {
      for (const name of c.similarMutedArtists) {
        similarMutedSet.add(name);
      }
    }
    if (c.similarDegree === 1) {
      eventSimilarDegree = 1;
    } else if (c.similarDegree === 2 && !eventSimilarDegree) {
      eventSimilarDegree = 2;
    }
  }

  const loveArtists: Artist[] = [];
  const likeArtists: Artist[] = [];
  const suggestedArtists: Artist[] = [];
  const otherArtists: Artist[] = [];

  for (const c of rawContributions) {
    if (c.artist.status === 'love') loveArtists.push(c.artist);
    else if (c.artist.status === 'like') likeArtists.push(c.artist);
    else if (c.artist.source === 'suggested') suggestedArtists.push(c.artist);
    else otherArtists.push(c.artist);
  }

  const roundedCoBilling = Math.round(coBillingSum);
  const roundedSimilarPos = Math.round(similarDirectSum + similarSecondDegreeSum);
  const roundedSimilarNeg = Math.round(similarNegativeSum);
  const breakdown: ScoreBreakdown = {
    musicScore,
    explicitArtistPoints: Math.round(explicitSum),
    positiveTagPoints: Math.round(positiveTagSum),
    negativeTagPoints: Math.round(negativeTagSum),
    similarPoints: roundedSimilarPos > 0 ? roundedSimilarPos : undefined,
    similarNegativePoints: roundedSimilarNeg < 0 ? roundedSimilarNeg : undefined,
    similarMatchedArtists:
      roundedSimilarPos > 0 && similarMatchedSet.size > 0
        ? Array.from(similarMatchedSet).slice(0, 3)
        : undefined,
    similarDegree: roundedSimilarPos > 0 ? eventSimilarDegree : undefined,
    similarMutedArtists:
      similarMutedSet.size > 0
        ? Array.from(similarMutedSet).slice(0, 3)
        : undefined,
    coBillingPoints: roundedCoBilling > 0 ? roundedCoBilling : undefined,
    coBillingRelatedArtists:
      roundedCoBilling > 0 && coBillingRelatedSet.size > 0
        ? Array.from(coBillingRelatedSet).slice(0, 3)
        : undefined,
    intentBonusPoints: Math.round(intentSum),
    travelPassPenaltyPoints: Math.round(travelPassSum),
    attendedFestivalPoints:
      attendedFestivalPoints > 0 ? attendedFestivalPoints : undefined,
    attendedFestivalYears,
    distancePenaltyPoints,
    weekdayDistancePenaltyPoints,
    ambientDistanceFactor:
      ambientFactor < 1 ? Math.round(ambientFactor * 100) / 100 : undefined,
    distanceKm,
    matchedTags: matchedTagsSet.size > 0 ? Array.from(matchedTagsSet) : undefined,
    penalizedTags: penalizedTagsSet.size > 0 ? Array.from(penalizedTagsSet) : undefined,
    artistContributions: rawContributions.map(
      ({
        _artistIntentPoints: _,
        _sceneIntentPoints: __,
        _similarDirectPoints: ___,
        _similarSecondDegreePoints: ____,
        ...publicContrib
      }) => publicContrib
    ),
    total,
  };

  return {
    event,
    venue,
    primaryArtist: rawContributions[0].artist,
    lineupArtists: rawContributions.map((c) => c.artist),
    loveArtists,
    likeArtists,
    suggestedArtists,
    otherArtists,
    score: total,
    distanceKm,
    breakdown,
  };
}

function compareIso(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Ranks all eligible events across all distances by descending unified score.
 */
export function rankEvents(
  events: Event[],
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: ScoreEventOptions
): ScoredEvent[] {
  const effectiveContext = withPreparedContext(context);
  const scored: ScoredEvent[] = [];
  for (const event of events) {
    const item = scoreEvent(event, effectiveContext, weights, options);
    if (item) scored.push(item);
  }

  return scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return compareIso(a.event.startsAt, b.event.startsAt);
  });
}

function parseDateKeyToUtcDate(dateKey: string): Date | null {
  const match = dateKey.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!match) return null;
  const y = Number.parseInt(match[1], 10);
  const m = Number.parseInt(match[2], 10);
  const d = Number.parseInt(match[3], 10);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function formatUtcDateKey(date: Date): string {
  const y = String(date.getUTCFullYear()).padStart(4, '0');
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Expands an event's start..end range into calendar `YYYY-MM-DD` keys.
 * Single-day events return `[startsAt.slice(0, 10)]`; multi-day festivals return
 * every date covered (capped to 14 days as a safety guard).
 */
export function getEventDateKeys(event: Event): string[] {
  const startKey = event.startsAt.slice(0, 10);
  const startDate = parseDateKeyToUtcDate(startKey);
  if (!startDate) return [];

  const endKey = event.endsAt ? event.endsAt.slice(0, 10) : startKey;
  const endDate = parseDateKeyToUtcDate(endKey);
  if (!endDate || endDate.getTime() <= startDate.getTime()) {
    return [formatUtcDateKey(startDate)];
  }

  const keys: string[] = [];
  const cursor = new Date(startDate.getTime());
  while (cursor.getTime() <= endDate.getTime() && keys.length < MAX_MULTI_DAY_SPAN) {
    keys.push(formatUtcDateKey(cursor));
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return keys;
}

/**
 * Normalizes a day's heat score to `[0, 1]` for the blue -> red monthly heatmap.
 */
export function normalizeHeatIntensity(
  heatScore: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): number {
  if (heatScore <= weights.heatmapMinScore) return 0;
  const span = Math.max(1, weights.heatmapMaxScore - weights.heatmapMinScore);
  return Math.min(1, Math.max(0, (heatScore - weights.heatmapMinScore) / span));
}

function lerpChannel(a: number, b: number, t: number): number {
  return Math.round(a + (b - a) * t);
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${[r, g, b]
    .map((v) => Math.min(255, Math.max(0, v)).toString(16).padStart(2, '0'))
    .join('')}`;
}

/**
 * Smooth dark-UI perceptual color ramp from cool blue (0) -> indigo/violet (0.35)
 * -> warm orange (0.7) -> vibrant red (1.0).
 */
export function heatIntensityToColor(intensity: number, hasEvents = true): string {
  if (!hasEvents) {
    return '#141B2D';
  }
  const t = Math.min(1, Math.max(0, intensity));

  const stops: Array<{ pos: number; rgb: [number, number, number] }> = [
    { pos: 0.0, rgb: [30, 64, 175] },   // #1e40af cool blue
    { pos: 0.35, rgb: [124, 58, 237] }, // #7c3aed violet-indigo (moves away from blue)
    { pos: 0.7, rgb: [249, 115, 22] },  // #f97316 warm orange
    { pos: 1.0, rgb: [239, 68, 68] },   // #ef4444 intense red
  ];

  for (let i = 0; i < stops.length - 1; i += 1) {
    const left = stops[i];
    const right = stops[i + 1];
    if (t >= left.pos && t <= right.pos) {
      const localT = (t - left.pos) / Math.max(0.0001, right.pos - left.pos);
      return rgbToHex(
        lerpChannel(left.rgb[0], right.rgb[0], localT),
        lerpChannel(left.rgb[1], right.rgb[1], localT),
        lerpChannel(left.rgb[2], right.rgb[2], localT)
      );
    }
  }

  return '#ef4444';
}

export interface GroupByDayOptions extends ScoreEventOptions {
  /** Optional minimum date key `YYYY-MM-DD` (inclusive) */
  fromDateKey?: string;
  /** Optional filter predicate on scored items (e.g. local only, travels/festivals, interested) */
  filterItem?: (item: RadarDayEventItem) => boolean;
}

function buildRadarDaySection(
  dateKey: string,
  dayEvents: RadarDayEventItem[],
  weights: ScoringWeights
): RadarDaySection {
  const maxScore = dayEvents[0]?.score ?? 0;
  // Slight synergy boost (+4 per extra strong event >= 40 pts, up to +8)
  let extraGoodEvents = 0;
  for (let i = 1; i < dayEvents.length; i += 1) {
    if (dayEvents[i].score >= 40) {
      extraGoodEvents += 1;
      if (extraGoodEvents >= 2) break;
    }
  }
  const heatScore = maxScore + Math.min(8, extraGoodEvents * 4);
  const heatIntensity = normalizeHeatIntensity(heatScore, weights);
  const heatColor = heatIntensityToColor(heatIntensity, dayEvents.length > 0);

  return {
    dateKey,
    events: dayEvents,
    maxScore,
    heatScore,
    heatIntensity,
    heatColor,
  };
}

/**
 * Filters already-scored daily sections by maximum distance without re-running
 * the scoring engine. Preserves exact event ordering and recomputes day heat.
 */
export function filterDaySectionsByDistance(
  sections: RadarDaySection[],
  maxDistanceKm: number | null,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): RadarDaySection[] {
  if (maxDistanceKm === null) return sections;

  const filtered: RadarDaySection[] = [];
  for (const section of sections) {
    const matching = section.events.filter(
      (item) => item.distanceKm <= maxDistanceKm
    );
    if (matching.length === 0) continue;
    if (matching.length === section.events.length) {
      filtered.push(section);
    } else {
      filtered.push(buildRadarDaySection(section.dateKey, matching, weights));
    }
  }
  return filtered;
}

/**
 * Groups events by calendar day (`YYYY-MM-DD`), expanding multi-day festivals across
 * each of their days, sorting events within every day by descending affinity score,
 * and computing each day's heatmap temperature & color.
 */
export function groupEventsByDay(
  events: Event[],
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  options?: GroupByDayOptions
): RadarDaySection[] {
  const effectiveContext = withPreparedContext(context);
  const byDate = new Map<string, RadarDayEventItem[]>();

  for (const event of events) {
    if (event.hidden) continue;
    if (!options?.includePassed && event.intent === 'passed') continue;

    const dateKeys = getEventDateKeys(event);
    const totalDays = dateKeys.length;
    if (totalDays === 0) continue;

    // For multi-day events whose lineup isn't split by day, score once and reuse across days.
    let daysWithSpecificLineup: Set<string> | null = null;
    if (totalDays > 1) {
      for (const entry of event.lineup) {
        if (entry.day) {
          if (!daysWithSpecificLineup) daysWithSpecificLineup = new Set<string>();
          daysWithSpecificLineup.add(entry.day);
        }
      }
    }

    // For multi-day events whose lineup isn't split by day, cache by weekday flag
    // so Thursday vs Friday correctly reflect weekday distance penalties.
    let cachedWeekdayScored: ScoredEvent | null | undefined;
    let cachedWeekendScored: ScoredEvent | null | undefined;

    for (let idx = 0; idx < totalDays; idx += 1) {
      const dateKey = dateKeys[idx];
      if (options?.fromDateKey && dateKey < options.fromDateKey) {
        continue;
      }

      const useDaySpecific =
        totalDays > 1 && Boolean(daysWithSpecificLineup?.has(dateKey));

      let scored: ScoredEvent | null;
      if (useDaySpecific) {
        scored = scoreEvent(event, effectiveContext, weights, {
          ...options,
          forDay: dateKey,
        });
      } else if (isWorkdayEvent(dateKey, event)) {
        if (cachedWeekdayScored === undefined) {
          cachedWeekdayScored = scoreEvent(event, effectiveContext, weights, {
            ...options,
            forDay: dateKey,
          });
        }
        scored = cachedWeekdayScored;
      } else {
        if (cachedWeekendScored === undefined) {
          cachedWeekendScored = scoreEvent(event, effectiveContext, weights, {
            ...options,
            forDay: dateKey,
          });
        }
        scored = cachedWeekendScored;
      }

      if (!scored) continue;

      const dayItem: RadarDayEventItem = {
        ...scored,
        dateKey,
        dayIndex: idx + 1,
        totalDays,
      };

      if (options?.filterItem && !options.filterItem(dayItem)) {
        continue;
      }

      const list = byDate.get(dateKey);
      if (list) list.push(dayItem);
      else byDate.set(dateKey, [dayItem]);
    }
  }

  const sections: RadarDaySection[] = [];
  const sortedDates = Array.from(byDate.keys()).sort(compareIso);

  for (const dateKey of sortedDates) {
    const dayEvents = byDate.get(dateKey)!;
    dayEvents.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return compareIso(a.event.startsAt, b.event.startsAt);
    });

    sections.push(buildRadarDaySection(dateKey, dayEvents, weights));
  }

  return sections;
}

/**
 * Builds a complete Monday-first calendar month grid with blue -> red heatmap
 * colors derived from the grouped daily sections.
 */
export function buildMonthlyHeatmap(
  daySections: RadarDaySection[],
  year: number,
  month1To12: number,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS,
  prebuiltSectionByDate?: Map<string, RadarDaySection>
): MonthHeatmapData {
  const sectionByDate =
    prebuiltSectionByDate ?? new Map(daySections.map((s) => [s.dateKey, s]));
  const firstDayUtc = new Date(Date.UTC(year, month1To12 - 1, 1));
  const daysInMonth = new Date(Date.UTC(year, month1To12, 0)).getUTCDate();

  // Convert JS getUTCDay() (0=Sun..6=Sat) to Monday-first (0=Mon..6=Sun)
  const leadingEmptyCells = (firstDayUtc.getUTCDay() + 6) % 7;

  const days: MonthHeatmapDay[] = [];
  for (let day = 1; day <= daysInMonth; day += 1) {
    const dateKey = `${String(year).padStart(4, '0')}-${String(month1To12).padStart(
      2,
      '0'
    )}-${String(day).padStart(2, '0')}`;
    const section = sectionByDate.get(dateKey);

    if (section && section.events.length > 0) {
      days.push({
        dateKey,
        dayOfMonth: day,
        eventCount: section.events.length,
        maxScore: section.maxScore,
        heatScore: section.heatScore,
        heatIntensity: section.heatIntensity,
        heatColor: section.heatColor,
        topEventTitle: section.events[0]?.event.title,
      });
    } else {
      const heatIntensity = normalizeHeatIntensity(0, weights);
      days.push({
        dateKey,
        dayOfMonth: day,
        eventCount: 0,
        maxScore: 0,
        heatScore: 0,
        heatIntensity,
        heatColor: heatIntensityToColor(heatIntensity, false),
      });
    }
  }

  return {
    year,
    month: month1To12,
    leadingEmptyCells,
    days,
  };
}

export interface CalibrationCandidatesOptions {
  mode: 'mixed' | 'noise';
  fromDateKey?: string;
  excludedArtistIds?: Set<string>;
  excludedNames?: Set<string>;
  limit?: number;
  weights?: ScoringWeights;
}

interface ArtistUpcomingSummary {
  artist: Artist;
  upcomingCount: number;
  nearestDistanceKm: number;
  nearestCity: string;
  nearestVenueName: string;
  sampleEvent: Event;
}

function normalizeCandidateName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

/**
 * Selects real catalog artists for Active Learning calibration:
 * - `mixed`: neutral artists with BOTH positive pull (matching tags, co-billing with loved/liked acts,
 *   or followed local venues) AND negative/tension pull (penalized tags, soft-muted tag overlap,
 *   strong negative categories, distant pass, or unfamiliar subgenres on a followed/co-billed gig).
 * - `noise`: neutral artists suspected of being noise for the user (format categories like tributo/coral,
 *   penalized or soft-muted subgenres, or nearby local artists whose tags sit completely outside the
 *   user's positive taste profile).
 */
export function findCalibrationCandidates(
  context: ScoringContext,
  options: CalibrationCandidatesOptions
): TunerSuggestion[] {
  const weights = options.weights ?? DEFAULT_SCORING_WEIGHTS;
  const limit = options.limit ?? 6;
  const effectiveContext = withPreparedContext(context);
  const prepared = effectiveContext.prepared!;
  const tagProfile = prepared.tagProfile;
  const fromDateKey = options.fromDateKey;

  const summaryByArtistId = new Map<string, ArtistUpcomingSummary>();

  for (const event of effectiveContext.allEvents) {
    if (event.hidden || event.intent === 'passed') continue;
    if (fromDateKey) {
      const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
      if (endDateKey < fromDateKey) continue;
    }

    const venue = effectiveContext.venuesById[event.venueId];
    if (!venue) continue;

    const distanceKm = getCachedVenueDistance(
      venue,
      effectiveContext,
      prepared.venueDistanceById
    );

    const seenInEvent = new Set<string>();
    for (const entry of event.lineup) {
      if (seenInEvent.has(entry.artistId)) continue;
      seenInEvent.add(entry.artistId);

      const artist = effectiveContext.artistsById[entry.artistId];
      if (!artist || artist.status !== 'neutral') continue;
      if (options.excludedArtistIds?.has(artist.id)) continue;
      if (options.excludedNames?.has(normalizeCandidateName(artist.name))) continue;

      const existing = summaryByArtistId.get(artist.id);
      if (!existing) {
        summaryByArtistId.set(artist.id, {
          artist,
          upcomingCount: 1,
          nearestDistanceKm: distanceKm,
          nearestCity: venue.city,
          nearestVenueName: venue.name,
          sampleEvent: event,
        });
      } else {
        existing.upcomingCount += 1;
        if (distanceKm < existing.nearestDistanceKm) {
          existing.nearestDistanceKm = distanceKm;
          existing.nearestCity = venue.city;
          existing.nearestVenueName = venue.name;
          existing.sampleEvent = event;
        }
      }
    }
  }

  if (summaryByArtistId.size === 0) {
    return [];
  }

  const hasPositiveProfile = tagProfile.positiveWeights.size > 0;
  const scoredCandidates: Array<{
    suggestion: TunerSuggestion;
    priority: number;
    primaryTagKey: string;
  }> = [];

  for (const summary of summaryByArtistId.values()) {
    const { artist, sampleEvent } = summary;
    const tagAffinity = computeArtistTagAffinity(
      artist,
      sampleEvent,
      tagProfile,
      weights
    );
    // Use a synthetic event id so co-billing links from the artist's actual upcoming gig are visible
    const coBilling = computeArtistCoBillingAffinity(
      artist,
      '__calibration__',
      prepared,
      weights
    );
    const similar = computeArtistSimilarAffinity(artist, prepared, weights);

    const targetTags = new Map<string, string>();
    const rawSourceTags =
      sampleEvent.lineup.length <= 2
        ? [...artist.tags, ...(sampleEvent.inferredTags ?? [])]
        : artist.tags;
    for (const rawTag of rawSourceTags) {
      const key = normalizeTag(rawTag);
      if (key && !targetTags.has(key)) {
        targetTags.set(key, rawTag.trim());
      }
    }

    const softMutedTags: Array<{ key: string; label: string; mutedCount: number }> = [];
    const explicitConflictTags: Array<{ key: string; label: string }> = [];
    const unfamiliarSpecificTags: Array<{ key: string; label: string }> = [];

    for (const [key, label] of targetTags.entries()) {
      const mutedCount = tagProfile.mutedCounts.get(key) ?? 0;
      const positiveWeight = tagProfile.positiveWeights.get(key) ?? 0;
      const isBroad = BROAD_UMBRELLA_TAGS.has(key);
      const isExplicit = tagProfile.explicitDislikedTags.has(key);

      if (isExplicit) {
        explicitConflictTags.push({ key, label });
      }
      if (!isBroad && mutedCount > 0 && positiveWeight === 0) {
        softMutedTags.push({ key, label, mutedCount });
      }
      if (!isBroad && positiveWeight === 0) {
        unfamiliarSpecificTags.push({ key, label });
      }
    }

    // Pick a safe, specific non-umbrella tag the user can block in 1 tap (never broad umbrella genres)
    let suggestedBlockTag: string | undefined;
    const blockPool = [
      ...softMutedTags.map((t) => ({ key: t.key, label: t.label })),
      ...unfamiliarSpecificTags,
    ];
    for (const item of blockPool) {
      if (BROAD_UMBRELLA_TAGS.has(item.key)) continue;
      if (tagProfile.explicitDislikedTags.has(item.key)) continue;
      const posW = tagProfile.positiveWeights.get(item.key) ?? 0;
      if (posW > 0) continue;
      suggestedBlockTag = item.key;
      break;
    }

    const proximityBonus =
      summary.nearestDistanceKm <= 30
        ? 24
        : summary.nearestDistanceKm <= 120
        ? 14
        : summary.nearestDistanceKm <= 400
        ? 4
        : 0;
    const frequencyBonus = Math.min(10, (summary.upcomingCount - 1) * 3);
    const contextBadge = `${summary.nearestCity} · ${summary.upcomingCount} ${
      summary.upcomingCount === 1 ? 'fecha' : 'fechas'
    }`;

    const effectiveArtist: Artist =
      artist.tags.length > 0
        ? artist
        : {
            ...artist,
            tags: Array.from(targetTags.values()).slice(0, 4),
          };

    if (options.mode === 'mixed') {
      const positiveParts: string[] = [];
      let positiveStrength = 0;

      if (similar.similarPoints > 0 && similar.matchedArtists.length > 0) {
        positiveParts.push(
          `Similar a ${similar.matchedArtists.slice(0, 2).join(' y ')}`
        );
        positiveStrength += Math.min(36, similar.similarPoints);
      }
      if (coBilling.coBillingPoints > 0 && coBilling.relatedArtists.length > 0) {
        positiveParts.push(
          `Comparte cartel con ${coBilling.relatedArtists.slice(0, 2).join(' y ')}`
        );
        positiveStrength += 28;
      }
      if (tagAffinity.positiveTagPoints > 0 && tagAffinity.matchedTags.length > 0) {
        positiveParts.push(
          `Afín por ${tagAffinity.matchedTags.slice(0, 2).join(', ')}`
        );
        positiveStrength += Math.min(28, tagAffinity.positiveTagPoints);
      }

      const hasSingleMutedGraphDoubt =
        similar.hasMutedConflict && similar.mutedArtists.length > 0;

      if (positiveStrength <= 0 && !hasSingleMutedGraphDoubt) continue;

      const negativeParts: string[] = [];
      let negativeStrength = 0;

      if (hasSingleMutedGraphDoubt) {
        negativeParts.push(
          `Similar a ${similar.mutedArtists.slice(0, 2).join(' y ')} (👎)`
        );
        negativeStrength += similar.similarPoints > 0 ? 38 : 30;
        if (positiveStrength <= 0) {
          positiveParts.push('Cerca en tu radar sin señal clara');
          positiveStrength = 22;
        }
      }

      if (tagAffinity.penalizedTags.length > 0) {
        negativeParts.push(
          `Choca con descartes: ${tagAffinity.penalizedTags.slice(0, 2).join(', ')}`
        );
        negativeStrength += 36;
      } else if (explicitConflictTags.length > 0) {
        negativeParts.push(
          `Mezcla con estilo evitado: ${explicitConflictTags
            .slice(0, 2)
            .map((t) => t.label)
            .join(', ')}`
        );
        negativeStrength += 34;
      }

      const uniqueSoftMuted = softMutedTags.filter(
        (t) =>
          !tagAffinity.penalizedTags.some((p) => normalizeTag(p) === t.key) &&
          !explicitConflictTags.some((e) => e.key === t.key)
      );
      if (uniqueSoftMuted.length > 0) {
        negativeParts.push(
          `Coincide con silenciados: ${uniqueSoftMuted
            .slice(0, 2)
            .map((t) => t.label)
            .join(', ')}`
        );
        negativeStrength += 28;
      }

      if (prepared.passedArtistIds.has(artist.id)) {
        negativeParts.push('Ya pasaste de una fecha suya');
        negativeStrength += 22;
      }

      if (
        negativeStrength === 0 &&
        unfamiliarSpecificTags.length > 0 &&
        (coBilling.coBillingPoints > 0 ||
          (tagAffinity.positiveTagPoints > 0 &&
            tagAffinity.positiveTagPoints <= 16 &&
            unfamiliarSpecificTags.length >= 2))
      ) {
        negativeParts.push(
          `Explora territorio nuevo: ${unfamiliarSpecificTags
            .slice(0, 2)
            .map((t) => t.label)
            .join(', ')}`
        );
        negativeStrength += coBilling.coBillingPoints > 0 ? 22 : 14;
      }

      if (negativeStrength <= 0) continue;

      const balanceScore = Math.min(positiveStrength, negativeStrength) * 2;
      const priority = balanceScore + proximityBonus + frequencyBonus;
      const positiveSignal = positiveParts.slice(0, 2).join(' · ');
      const negativeSignal = negativeParts.slice(0, 2).join(' · ');

      scoredCandidates.push({
        priority,
        primaryTagKey:
          suggestedBlockTag ??
          unfamiliarSpecificTags[0]?.key ??
          targetTags.keys().next().value ??
          artist.id,
        suggestion: {
          artist: effectiveArtist,
          reason: 'Señales mixtas en tu radar: ¿te encaja o mejor descartarlo?',
          positiveSignal,
          negativeSignal,
          contextBadge,
          suggestedBlockTag:
            tagAffinity.penalizedTags.length > 0 || uniqueSoftMuted.length > 0
              ? suggestedBlockTag
              : undefined,
          origin: 'catalog',
        },
      });
    } else {
      // mode === 'noise'
      const hasStrongPositivePull =
        similar.similarPoints >= 18 ||
        tagAffinity.positiveTagPoints >= 10 ||
        coBilling.coBillingPoints > 0;
      if (hasStrongPositivePull) continue;

      let noiseScore = 0;
      let negativeSignal = '';

      if (similar.similarNegativePoints < 0 && similar.mutedArtists.length > 0) {
        noiseScore += 54;
        negativeSignal = `Muy similar a descartados: ${similar.mutedArtists
          .slice(0, 2)
          .join(', ')}`;
      } else if (tagAffinity.negativeTagPoints < 0 && tagAffinity.penalizedTags.length > 0) {
        noiseScore += 52;
        negativeSignal = `Coincide con estilos penalizados: ${tagAffinity.penalizedTags
          .slice(0, 2)
          .join(', ')}`;
      } else if (softMutedTags.length > 0 && tagAffinity.positiveTagPoints <= 6) {
        noiseScore += 44 + Math.min(10, softMutedTags[0].mutedCount * 4);
        negativeSignal = `Comparte estilo con artistas silenciados: ${softMutedTags
          .slice(0, 2)
          .map((t) => t.label)
          .join(', ')}`;
      } else if (
        hasPositiveProfile &&
        summary.nearestDistanceKm <= weights.nearbyMaxDistanceKm &&
        tagAffinity.positiveTagPoints === 0 &&
        unfamiliarSpecificTags.length > 0
      ) {
        noiseScore += 28;
        negativeSignal = `Fuera de tus escenas (${unfamiliarSpecificTags
          .slice(0, 2)
          .map((t) => t.label)
          .join(', ')}) pero sale en tu agenda`;
      } else {
        continue;
      }

      const priority = noiseScore + proximityBonus + frequencyBonus;
      scoredCandidates.push({
        priority,
        primaryTagKey:
          suggestedBlockTag ??
          softMutedTags[0]?.key ??
          unfamiliarSpecificTags[0]?.key ??
          artist.id,
        suggestion: {
          artist: effectiveArtist,
          reason: `Posible ruido en ${summary.nearestVenueName} (${summary.nearestCity})`,
          negativeSignal,
          contextBadge,
          suggestedBlockTag,
          origin: 'catalog',
        },
      });
    }
  }

  scoredCandidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    return a.suggestion.artist.name.localeCompare(b.suggestion.artist.name);
  });

  // Diversify so a single noisy/conflicting tag doesn't monopolize all 6 slots when other tags exist
  const selected: TunerSuggestion[] = [];
  const tagCounts = new Map<string, number>();
  const deferred: typeof scoredCandidates = [];

  for (const item of scoredCandidates) {
    const count = tagCounts.get(item.primaryTagKey) ?? 0;
    if (count < 2) {
      selected.push(item.suggestion);
      tagCounts.set(item.primaryTagKey, count + 1);
      if (selected.length >= limit) break;
    } else {
      deferred.push(item);
    }
  }

  if (selected.length < limit) {
    for (const item of deferred) {
      selected.push(item.suggestion);
      if (selected.length >= limit) break;
    }
  }

  return selected;
}

export interface ArtistTagScoreDetail {
  tag: string;
  normalizedKey: string;
  positiveStrength: number;
  specificity: number;
  rawPositivePoints: number;
  mutedArtistCount: number;
  isExplicitDisliked: boolean;
  penalized: boolean;
  penaltyReason?: 'explicit_disliked' | 'muted_consensus';
  rawPenaltyPoints: number;
}

export interface ArtistScoreExplanation {
  artist: Artist;
  explicitPoints: number;
  explicitReason: string;
  positiveTagPoints: number;
  positiveTagUncapped: number;
  negativeTagPoints: number;
  negativeTagUncapped: number;
  tagDetails: ArtistTagScoreDetail[];
  similarPoints: number;
  similarNegativePoints: number;
  similarMatchedArtists: string[];
  similarDegree?: 1 | 2;
  similarMutedArtists: string[];
  coBillingPoints: number;
  coBillingUncapped: number;
  coBillingRelatedArtists: Array<{ name: string; weight: number }>;
  ambientCombinedCapped: boolean;
  effectivePositiveTagPoints: number;
  localIntentPoints: number;
  localArtistIntentPoints: number;
  localSceneIntentPoints: number;
  travelIntentPoints: number;
  travelArtistIntentPoints: number;
  travelSceneIntentPoints: number;
  travelPassPenaltyPoints: number;
  /** Net standalone artist affinity at local distance (<= 20 km) */
  localBaseScore: number;
  inheritedEventTags: string[];
  caps: {
    maxPositiveTagAffinity: number;
    maxCoBillingAffinity: number;
    maxCombinedAmbientAffinity: number;
    maxNegativeTagPenalty: number;
  };
}

export interface FastNeutralArtistEvaluation {
  similarPoints: number;
  similarNegativePoints: number;
  similarMatchedArtists: string[];
  similarDegree?: 1 | 2;
  similarMutedArtists: string[];
  coBillingPoints: number;
  coBillingRelatedArtists: string[];
  positiveTagPoints: number;
  negativeTagPoints: number;
  matchedTags: string[];
  penalizedTags: string[];
}

const EMPTY_EVENT_FOR_FAST_TAGS: Pick<Event, 'lineup' | 'inferredTags'> = {
  lineup: [],
  inferredTags: undefined,
};

/**
 * O(1) standalone affinity evaluation for a neutral artist against `prepared` indices
 * (no `allEvents` scan). Ideal for fast batch mining in onboarding & local affinity rounds.
 */
export function evaluateNeutralArtistFast(
  artist: Artist,
  prepared: PreparedScoringData,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): FastNeutralArtistEvaluation {
  const similar = computeArtistSimilarAffinity(artist, prepared, weights);
  const tagRes = computeArtistTagAffinity(
    artist,
    EMPTY_EVENT_FOR_FAST_TAGS as Event,
    prepared.tagProfile,
    weights
  );
  const coBilling = computeArtistCoBillingAffinity(
    artist,
    '__fast_eval__',
    prepared,
    weights
  );

  return {
    similarPoints: similar.similarPoints,
    similarNegativePoints: similar.similarNegativePoints,
    similarMatchedArtists: similar.matchedArtists,
    similarDegree: similar.degree,
    similarMutedArtists: similar.mutedArtists,
    coBillingPoints: coBilling.coBillingPoints,
    coBillingRelatedArtists: coBilling.relatedArtists,
    positiveTagPoints: tagRes.positiveTagPoints,
    negativeTagPoints: tagRes.negativeTagPoints,
    matchedTags: tagRes.matchedTags,
    penalizedTags: tagRes.penalizedTags,
  };
}

/**
 * Produces a transparent, human-inspectable breakdown of how the scoring engine
 * evaluates a single artist (explicit rating, IDF-weighted tags, negative tags,
 * co-billing graph, ambient cap, and local/travel intent history).
 */
export function explainArtistScore(
  artistId: string,
  context: ScoringContext,
  weights: ScoringWeights = DEFAULT_SCORING_WEIGHTS
): ArtistScoreExplanation | null {
  const artist = context.artistsById[artistId];
  if (!artist) return null;

  const effectiveContext = withPreparedContext(context);
  const prepared = effectiveContext.prepared!;
  const tagProfile = prepared.tagProfile;

  let explicitPoints = 0;
  let explicitReason = 'Neutral (sin valoración explícita)';
  if (artist.status === 'love') {
    explicitPoints = weights.artistLove;
    explicitReason = 'Imprescindible (Love)';
  } else if (artist.status === 'like') {
    explicitPoints = weights.artistLike;
    explicitReason = 'Me gusta (Like)';
  } else if (artist.status === 'muted') {
    explicitPoints = 0;
    explicitReason = 'Silenciado (excluido del Radar)';
  } else if (artist.source === 'suggested') {
    explicitPoints = weights.artistSuggested;
    explicitReason = 'Sugerido por tu perfil / IA';
  }

  // Collect any inferredTags from solo/duo events for this artist (mirrors scoreEvent)
  const ownKeys = new Set(artist.tags.map(normalizeTag).filter(Boolean));
  const inheritedEventTags: string[] = [];
  const seenInherited = new Set<string>();
  for (const ev of effectiveContext.allEvents) {
    if (ev.hidden || ev.lineup.length > 2 || !ev.inferredTags?.length) continue;
    if (!ev.lineup.some((e) => e.artistId === artist.id)) continue;
    for (const rawTag of ev.inferredTags) {
      const key = normalizeTag(rawTag);
      if (!key || ownKeys.has(key) || seenInherited.has(key)) continue;
      seenInherited.add(key);
      inheritedEventTags.push(rawTag.trim());
    }
  }

  const targetTags = new Map<string, string>();
  for (const rawTag of [...artist.tags, ...inheritedEventTags]) {
    const key = normalizeTag(rawTag);
    if (key && !targetTags.has(key)) {
      targetTags.set(key, rawTag.trim());
    }
  }

  const isExplicitlyRated =
    artist.status === 'love' || artist.status === 'like';

  const tagDetails: ArtistTagScoreDetail[] = [];
  let negativeUncapped = 0;

  for (const [key, displayLabel] of targetTags.entries()) {
    const mutedCount = tagProfile.mutedCounts.get(key) ?? 0;
    const positiveStrength = tagProfile.positiveWeights.get(key) ?? 0;
    const specificity = tagProfile.tagSpecificity.get(key) ?? 1;
    const isExplicitDisliked = tagProfile.explicitDislikedTags.has(key);

    let penalized = false;
    let penaltyReason: ArtistTagScoreDetail['penaltyReason'];
    let rawPenaltyPoints = 0;

    if (!isExplicitlyRated && artist.status !== 'muted') {
      if (isExplicitDisliked && positiveStrength === 0) {
        penalized = true;
        penaltyReason = 'explicit_disliked';
        rawPenaltyPoints = weights.mutedGenrePenalty * 2;
        negativeUncapped += rawPenaltyPoints;
      } else if (
        !BROAD_UMBRELLA_TAGS.has(key) &&
        mutedCount >= MIN_SUBGENRE_MUTE_CONSENSUS &&
        positiveStrength === 0
      ) {
        penalized = true;
        penaltyReason = 'muted_consensus';
        const excess = mutedCount - MIN_SUBGENRE_MUTE_CONSENSUS + 1;
        rawPenaltyPoints = Math.min(2, excess) * weights.mutedGenrePenalty;
        negativeUncapped += rawPenaltyPoints;
      }
    }

    const rawPositivePoints =
      !isExplicitlyRated && artist.status !== 'muted' && positiveStrength > 0
        ? Math.round(Math.min(18, 8 + positiveStrength * 4) * specificity * 10) /
          10
        : 0;

    tagDetails.push({
      tag: displayLabel,
      normalizedKey: key,
      positiveStrength,
      specificity: Math.round(specificity * 100) / 100,
      rawPositivePoints,
      mutedArtistCount: mutedCount,
      isExplicitDisliked,
      penalized,
      penaltyReason,
      rawPenaltyPoints,
    });
  }

  const positiveTagUncappedFloat = tagDetails.reduce(
    (sum, d) => sum + d.rawPositivePoints,
    0
  );
  const positiveTagUncapped = Math.round(positiveTagUncappedFloat);
  const positiveTagPoints =
    positiveTagUncappedFloat > 0
      ? Math.min(
          weights.maxPositiveTagAffinity,
          Math.round(positiveTagUncappedFloat)
        )
      : 0;
  const negativeTagUncapped = negativeUncapped > 0 ? -Math.round(negativeUncapped) : 0;
  const negativeTagPoints =
    negativeUncapped > 0
      ? -Math.min(weights.maxNegativeTagPenalty, Math.round(negativeUncapped))
      : 0;

  const similar = computeArtistSimilarAffinity(artist, prepared, weights);

  // Co-billing links across all focused bills (synthetic exclude id so all real shared bills are visible)
  const coBillingRelatedArtists: Array<{ name: string; weight: number }> = [];
  let coBillingUncapped = 0;
  let coBillingPoints = 0;

  if (!isExplicitlyRated && artist.status !== 'muted') {
    const links = prepared.coBillingLinksByArtist.get(artist.id) ?? [];
    const weightBySeed = new Map<string, { name: string; weight: number }>();
    const seenSeedEvent = new Set<string>();
    let totalWeight = 0;

    for (const link of links) {
      const dedupKey = `${link.seedArtistId}::${link.eventId}`;
      if (seenSeedEvent.has(dedupKey)) continue;
      seenSeedEvent.add(dedupKey);
      totalWeight += link.weight;
      const prev = weightBySeed.get(link.seedArtistId);
      if (prev) prev.weight += link.weight;
      else {
        weightBySeed.set(link.seedArtistId, {
          name: link.seedArtistName,
          weight: link.weight,
        });
      }
    }

    if (totalWeight > 0) {
      coBillingUncapped = Math.round(totalWeight * 42);
      coBillingPoints = Math.min(weights.maxCoBillingAffinity, coBillingUncapped);
      for (const entry of Array.from(weightBySeed.values())
        .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
        .slice(0, 5)) {
        coBillingRelatedArtists.push({
          name: entry.name,
          weight: Math.round(entry.weight * 100) / 100,
        });
      }
    }
  }

  let effectivePositiveTagPoints = positiveTagPoints;
  let ambientCombinedCapped = false;
  if (positiveTagPoints + coBillingPoints > weights.maxCombinedAmbientAffinity) {
    ambientCombinedCapped = true;
    effectivePositiveTagPoints = Math.max(
      0,
      weights.maxCombinedAmbientAffinity - coBillingPoints
    );
  }

  // Local (0 km) and travel (500 km) intent calibration signals
  const localIntent =
    artist.status === 'muted'
      ? {
          intentPoints: 0,
          artistIntentPoints: 0,
          sceneIntentPoints: 0,
          travelPassPenaltyPoints: 0,
        }
      : computeArtistIntentCalibration(artist, 0, effectiveContext, weights);

  const travelIntent =
    artist.status === 'muted'
      ? {
          intentPoints: 0,
          artistIntentPoints: 0,
          sceneIntentPoints: 0,
          travelPassPenaltyPoints: 0,
        }
      : computeArtistIntentCalibration(
          artist,
          Math.max(weights.travelSignalMinDistanceKm + 100, 500),
          effectiveContext,
          weights
        );

  const localBaseScore =
    artist.status === 'muted'
      ? 0
      : explicitPoints +
        similar.similarPoints +
        similar.similarNegativePoints +
        effectivePositiveTagPoints +
        coBillingPoints +
        negativeTagPoints +
        localIntent.intentPoints;

  tagDetails.sort((a, b) => {
    if (a.penalized !== b.penalized) return a.penalized ? -1 : 1;
    if (b.rawPositivePoints !== a.rawPositivePoints) {
      return b.rawPositivePoints - a.rawPositivePoints;
    }
    return a.tag.localeCompare(b.tag);
  });

  return {
    artist,
    explicitPoints,
    explicitReason,
    positiveTagPoints,
    positiveTagUncapped,
    negativeTagPoints,
    negativeTagUncapped,
    tagDetails,
    similarPoints: similar.similarPoints,
    similarNegativePoints: similar.similarNegativePoints,
    similarMatchedArtists: similar.matchedArtists,
    similarDegree: similar.degree,
    similarMutedArtists: similar.mutedArtists,
    coBillingPoints,
    coBillingUncapped,
    coBillingRelatedArtists,
    ambientCombinedCapped,
    effectivePositiveTagPoints,
    localIntentPoints: localIntent.intentPoints,
    localArtistIntentPoints: localIntent.artistIntentPoints,
    localSceneIntentPoints: localIntent.sceneIntentPoints,
    travelIntentPoints: travelIntent.intentPoints,
    travelArtistIntentPoints: travelIntent.artistIntentPoints,
    travelSceneIntentPoints: travelIntent.sceneIntentPoints,
    travelPassPenaltyPoints: travelIntent.travelPassPenaltyPoints,
    localBaseScore,
    inheritedEventTags,
    caps: {
      maxPositiveTagAffinity: weights.maxPositiveTagAffinity,
      maxCoBillingAffinity: weights.maxCoBillingAffinity,
      maxCombinedAmbientAffinity: weights.maxCombinedAmbientAffinity,
      maxNegativeTagPenalty: weights.maxNegativeTagPenalty,
    },
  };
}
