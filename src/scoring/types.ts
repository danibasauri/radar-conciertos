import type {
  Artist,
  Event,
  RadarDayEventItem,
  RadarPreferences,
  ScoringWeights,
  TagPreferenceOverride,
  TravelEffortTier,
  UserLocation,
  Venue,
} from '../types';
import type { HomeHubMatch } from './distance';

export const BILBAO_HOME_LOCATION: UserLocation = {
  city: 'Bilbao',
  lat: 43.263,
  lng: -2.935,
};

export const DEFAULT_SCORING_WEIGHTS: ScoringWeights = {
  artistIdol: 215,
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
  likeLineupWeights: [1.0, 0.7, 0.5, 0.38, 0.3],
  likeLineupFloor: 0.25,

  nearbyMaxDistanceKm: 120,

  attendedRecurringFestivalBonus: 26,
  attendedRecurringFestivalCap: 40,

  favoriteVenueBonus: 32,
  venueHistoryBonusSteps: [12, 20, 28],

  distanceFreeRadiusKm: 15,
  distanceNearRadiusKm: 120,
  distanceNearMaxPenalty: 45,
  distanceMidRadiusKm: 400,
  distanceMidMaxPenalty: 60,
  distanceFarRadiusKm: 1500,
  distanceFarMaxPenalty: 80,
  distanceAbsoluteMaxPenalty: 85,
  effortTier0MaxKm: 28,
  effortTier1MaxKm: 140,
  effortTier2MaxKm: 650,
  effortTier0WeekdayPenalty: 8,
  effortTier1BasePenalty: 18,
  effortTier1MaxPenalty: 45,
  effortTier1LateNightExtraPenalty: 8,
  effortTier2Penalty: 90,
  effortTier3Penalty: 130,
  effortTier4Penalty: 165,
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
  heatmapMaxScore: 260,
  clubScoreDelta: 0,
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

  if (
    mobility === DEFAULT_RADAR_PREFERENCES.mobility &&
    weekdays === DEFAULT_RADAR_PREFERENCES.weekdays &&
    discovery === DEFAULT_RADAR_PREFERENCES.discovery &&
    format === DEFAULT_RADAR_PREFERENCES.format
  ) {
    return base;
  }

  const next: ScoringWeights = { ...base };

  if (mobility === 'local_only') {
    next.effortTier1BasePenalty = 26;
    next.effortTier1MaxPenalty = 62;
    next.effortTier2Penalty = 118;
    next.effortTier3Penalty = 165;
    next.effortTier4Penalty = 205;
    next.ambientWeekendCutoffKm = 35;
  } else if (mobility === 'traveler') {
    next.effortTier1BasePenalty = 12;
    next.effortTier1MaxPenalty = 32;
    next.effortTier2Penalty = 65;
    next.effortTier3Penalty = 85;
    next.effortTier4Penalty = 125;
    next.distantNoiseMinScore = 15;
  }

  if (weekdays === 'weekend_only') {
    next.weekdayExtraDistancePenalty = 36;
    next.effortTier0WeekdayPenalty = 14;
    next.ambientWeekdayCutoffKm = 20;
  } else if (weekdays === 'any_day') {
    next.weekdayExtraDistancePenalty = 0;
    next.effortTier0WeekdayPenalty = 0;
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
    next.effortTier1LateNightExtraPenalty = 4;
  } else {
    next.clubScoreDelta = 0;
  }

  return next;
}

export interface TagProfile {
  positiveWeights: Map<string, number>;
  mutedCounts: Map<string, number>;
  explicitDislikedTags: Set<string>;
  tagSpecificity: Map<string, number>;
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
  status: 'idol' | 'love' | 'like' | 'muted';
  rankWeight: number;
}

export interface SimilarBridgeEdge {
  ratedArtist: Artist;
  status: 'idol' | 'love' | 'like';
  rankWeight: number;
  bridgeName: string;
}

export interface PreparedSimilarGraph {
  ratedByKey: Map<
    string,
    { artist: Artist; status: 'idol' | 'love' | 'like' | 'muted' }
  >;
  reverseFromRated: Map<string, SimilarRatedEdge[]>;
  secondDegreeBridges: Map<string, SimilarBridgeEdge[]>;
}

export interface PreparedScoringData {
  tagProfile: TagProfile;
  coBillingLinksByArtist: Map<string, CoBillingLink[]>;
  similarGraph: PreparedSimilarGraph;
  venueDistanceById: Map<string, number>;
  homeHubMatch: HomeHubMatch;
  venueEffortTierById?: Map<string, TravelEffortTier>;
  venueEffortTierCacheKey?: string;
  interestedSignals: PreparedSignalEvent[];
  passedSignals: PreparedSignalEvent[];
  passedArtistIds: Set<string>;
  interestedSignalArtistIds: Set<string>;
  interestedSignalAllTags: Set<string>;
  attendedFestivalEntriesBySeries: Map<string, AttendedFestivalEntry[]>;
  favoriteVenueIdSet: ReadonlySet<string>;
  venuePositiveEventIdsByVenue: Map<string, Set<string>>;
  /** Per-scoring-pass cache for `computeArtistSimilarAffinity` (keyed by artistId) */
  similarAffinityCache?: Map<string, ArtistSimilarAffinityResult>;
  similarAffinityCacheWeights?: ScoringWeights;
}

export interface ScoringContext {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  allEvents: Event[];
  homeLocation: UserLocation;
  /** Optional explicit disliked styles text from onboarding profile */
  dislikedStyles?: string;
  /** Optional per-tag manual overrides (`neutral` = ignore tag, `muted` = force penalize) */
  tagOverrides?: Record<string, TagPreferenceOverride>;
  /** Optional opt-in favorite venue IDs marked by the user */
  favoriteVenueIds?: readonly string[] | ReadonlySet<string>;
  /** Optional O(1) index of non-neutral artist IDs (`love` | `like` | `muted`) */
  ratedArtistIds?: ReadonlySet<string>;
  /** Optional O(1) indices of events with explicit user intent */
  interestedEventIds?: ReadonlySet<string>;
  attendedEventIds?: ReadonlySet<string>;
  passedEventIds?: ReadonlySet<string>;
  /** Increments only when catalog entities/structure change (never on status/intent toggles) */
  catalogVersion?: number;
  /** Optional precomputed index reused across batch scoring calls */
  prepared?: PreparedScoringData;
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

export interface ScoreEventOptions {
  /** Optional YYYY-MM-DD for scoring a specific day of a multi-day festival */
  forDay?: string;
  /** Keep distant events even if below `distantNoiseMinScore` (e.g. ArtistDetail / VenueDetail) */
  includeDistantNoise?: boolean;
  /** Keep events explicitly marked `passed` */
  includePassed?: boolean;
  /** Keep events whose artists are all `muted` with a negative score (`-100`) so Radar can keep them frozen or under "Fuera de radar" */
  includeMuted?: boolean;
}

export interface GroupByDayOptions extends ScoreEventOptions {
  /** Optional minimum date key `YYYY-MM-DD` (inclusive) */
  fromDateKey?: string;
  /** Optional filter predicate on scored items (e.g. local only, travels/festivals, interested) */
  filterItem?: (item: RadarDayEventItem) => boolean;
}

export interface CalibrationCandidatesOptions {
  mode: 'mixed' | 'noise';
  fromDateKey?: string;
  excludedArtistIds?: Set<string>;
  excludedNames?: Set<string>;
  limit?: number;
  weights?: ScoringWeights;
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
  neutralCapApplied?: boolean;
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
