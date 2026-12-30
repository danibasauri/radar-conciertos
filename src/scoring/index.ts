export {
  applyRadarPreferencesToWeights,
  BILBAO_HOME_LOCATION,
  DEFAULT_RADAR_PREFERENCES,
  DEFAULT_SCORING_WEIGHTS,
  type ArtistScoreExplanation,
  type ArtistSimilarAffinityResult,
  type ArtistTagScoreDetail,
  type AttendedFestivalEntry,
  type CalibrationCandidatesOptions,
  type CoBillingLink,
  type FastNeutralArtistEvaluation,
  type GroupByDayOptions,
  type PreparedScoringData,
  type PreparedSignalEvent,
  type PreparedSimilarGraph,
  type ScoreEventOptions,
  type ScoringContext,
  type SimilarBridgeEdge,
  type SimilarRatedEdge,
} from './types';

export {
  BROAD_UMBRELLA_TAGS,
  MIN_SUBGENRE_MUTE_CONSENSUS,
  normalizeTag,
  parseExplicitDislikedTags,
} from './tags';

export {
  classifyTravelEffortTier,
  computeAmbientDistanceFactor,
  computeDistancePenalty,
  computeWeekdayDistancePenalty,
  evaluateTravelEffort,
  getEventDateKeys,
  haversineDistanceKm,
  isWeekdayDateKey,
  isWorkdayEvent,
  TRAVEL_EFFORT_LABELS,
  type TravelEffortAssessment,
} from './distance';

export {
  normalizeArtistGraphKey,
  resolveFestivalSeriesId,
} from './similarity';

export {
  computeArtistIntentCalibration,
  prepareScoringData,
} from './prepare';

export { rankEvents, scoreEvent } from './eventScoring';

export {
  getUnannouncedEventTags,
  isPlaceholderArtistName,
  isUnannouncedLineupEvent,
} from './unannounced';

export {
  buildMonthlyHeatmap,
  filterDaySectionsByDistance,
  filterDaySectionsByEffort,
  groupEventsByDay,
  HEAT_FLAME_MIN_INTENSITY,
  heatIntensityToColor,
  isFlameHeatIntensity,
  normalizeHeatIntensity,
} from './calendar';

export { findCalibrationCandidates } from './calibration';

export {
  evaluateNeutralArtistFast,
  explainArtistScore,
} from './explanation';
