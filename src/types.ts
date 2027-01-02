export type ArtistStatus = 'idol' | 'love' | 'like' | 'neutral' | 'muted';
export type TravelEffortTier = 0 | 1 | 2 | 3 | 4;

export type ArtistSource = 'manual' | 'suggested' | 'spotify';

/**
 * 3-state event feedback:
 * - `interested`: Me encaja (voy o iría a un evento futuro; calibra afinidad + disposición a desplazarse)
 * - `passed`: Paso de esta fecha (oculta solo este evento futuro; no castiga al artista,
 *   y si está lejos enseña el límite de viaje para ese artista)
 * - `attended`: Fui a este evento pasado (hemeroteca personal + calibra afinidad por festival
 *   recurrente y disposición real a viajar por esa escena sin inflar artistas que no viste)
 */
export type EventIntent = 'interested' | 'passed' | 'attended';

export type EventKind = 'concert' | 'club' | 'festival';

export type EventSource =
  | 'mock'
  | 'feed_json'
  | 'kulturklik'
  | 'ultrasonicos'
  | 'resident_advisor'
  | 'skiddle'
  | 'jambase'
  | 'ticketmaster'
  | 'gemini_search'
  | 'venues_json'
  | 'past_archive'
  | 'manual';

export interface ArtistExternalIds {
  spotifyId?: string;
  deezerId?: string;
  ticketmasterId?: string;
  musicBrainzId?: string;
  youtubeChannelId?: string;
}

export interface Artist {
  id: string;
  name: string;
  status: ArtistStatus;
  source: ArtistSource;
  tags: string[];
  /** Ordered list of similar artist names (closest first, from Deezer / Gemini graph) */
  similarArtists?: string[];
  bio?: string;
  externalIds?: ArtistExternalIds;
}

export interface Venue {
  id: string;
  name: string;
  city: string;
  country: string;
  lat: number;
  lng: number;
  /** @deprecated Venue following was removed; kept optional for feed backwards compatibility. */
  followed?: boolean;
  neighborhood?: string;
  capacity?: number;
  sourceUrl?: string;
}

export interface EventLineupEntry {
  artistId: string;
  /** Optional display name for dynamically discovered acts */
  artistName?: string;
  /** Optional YYYY-MM-DD when a multi-day festival publishes day-by-day lineups */
  day?: string;
  role?: 'headliner' | 'support' | 'artist';
}

/**
 * Unified event entity covering:
 * - Solo / support concerts (1 day, 1-3 artists)
 * - Multi-artist club nights & showcases (1 day, N artists, e.g. Bilborock / Eat Your Own Ears)
 * - Multi-day festivals (N days, N artists, e.g. BBK Live / Primavera / Kappa Futur / Dantz)
 */
export interface Event {
  id: string;
  title: string;
  kind: EventKind;
  venueId: string;
  /** ISO-8601 start date/time */
  startsAt: string;
  /** Optional ISO-8601 end date/time or YYYY-MM-DD for multi-day events */
  endsAt?: string;
  /** Ordered lineup of 1..N artists participating in this event */
  lineup: EventLineupEntry[];
  url?: string;
  source: EventSource;
  hidden?: boolean;
  intent?: EventIntent;
  priceLabel?: string;
  soldOut?: boolean;
  imageUrl?: string;
  /** Auto-detected or enriched genre/category tags for this event */
  inferredTags?: string[];
  /** Optional canonical festival series ID linking past & future editions (e.g. `fest-bilbao-bbk-live`) */
  festivalSeriesId?: string;
  /** Optional edition year for recurring festivals */
  editionYear?: number;
  /** Optional venue fallback metadata for dynamically discovered events */
  venueName?: string;
  municipality?: string;
  venueLat?: number;
  venueLng?: number;
}

/**
 * Stable contract for the daily pre-generated `events.json` catalog.
 * Neutral with respect to user tastes; the mobile app merges this with
 * local user overrides and scores everything on-device.
 */
export interface EventsFeedPayload {
  schemaVersion: 1;
  generatedAt: string; // ISO-8601
  sources: EventSource[];
  venues: Venue[];
  artists: Artist[];
  events: Event[];
}

/**
 * Lean archive record for expired events persisted in `public/past-events.json`
 * (~150 bytes/event) so the app can load historical gigs on demand without
 * bloating the daily `events.json` feed.
 */
export interface CompactPastEvent {
  id: string;
  /** Event title */
  t: string;
  /** Event kind */
  k: EventKind;
  /** ISO start datetime */
  s: string;
  /** Optional ISO end datetime (multi-day events only) */
  e?: string;
  /** Venue ID */
  v: string;
  /** Venue display name */
  vn: string;
  /** Municipality / city */
  c: string;
  /** Country (omitted when "España") */
  co?: string;
  lat?: number;
  lng?: number;
  /** Ordered lineup artist names */
  l: string[];
  /** Original provider source */
  src: EventSource;
}

export interface PastEventsArchivePayload {
  schemaVersion: 1;
  updatedAt: string; // ISO-8601
  events: CompactPastEvent[];
}

export interface UserLocation {
  city: string;
  lat: number;
  lng: number;
}

export interface ScoringWeights {
  // Explicit artist status points
  artistIdol: number;
  artistLove: number;
  artistLike: number;
  artistSuggested: number;

  // Tag/scene affinity (positive discovery + organic muted penalty)
  maxPositiveTagAffinity: number;
  mutedGenrePenalty: number;
  maxNegativeTagPenalty: number;

  // Artist similarity graph (Deezer / Gemini bidirectional 1st-degree & 2nd-degree)
  maxSimilarDirectAffinity: number;
  maxSimilarSecondDegreeAffinity: number;
  maxSimilarCombinedAffinity: number;
  similarMutedConsensusPenalty: number;

  // Artist-to-artist co-billing proximity on focused lineups
  maxCoBillingAffinity: number;
  maxCombinedAmbientAffinity: number;

  // Diminishing-returns weights for multi-artist events
  // (`love` artists stack linearly at 1.0; `like` uses a gentler curve with a floor;
  // `lineupWeights` / `lineupTailWeight` govern neutral/discovery acts)
  lineupWeights: number[];
  lineupTailWeight: number;
  likeLineupWeights?: number[];
  likeLineupFloor?: number;

  // Regional radius for local/nearby filters and venue browse ordering
  nearbyMaxDistanceKm: number;

  // Recurring festival loyalty from past `attended` ("Fui") editions
  attendedRecurringFestivalBonus: number;
  attendedRecurringFestivalCap: number;

  // Venue affinity (explicit favorite venues + organic history of `interested`/`attended` nights)
  favoriteVenueBonus?: number;
  venueHistoryBonusSteps?: [number, number, number];

  // Continuous distance penalty curve (legacy) + dynamic 5-tier travel effort model (0..4)
  distanceFreeRadiusKm: number;
  distanceNearRadiusKm: number;
  distanceNearMaxPenalty: number;
  distanceMidRadiusKm: number;
  distanceMidMaxPenalty: number;
  distanceFarRadiusKm: number;
  distanceFarMaxPenalty: number;
  distanceAbsoluteMaxPenalty: number;
  effortTier0MaxKm?: number;
  effortTier1MaxKm?: number;
  effortTier2MaxKm?: number;
  effortTier0WeekdayPenalty?: number;
  effortTier1BasePenalty?: number;
  effortTier1MaxPenalty?: number;
  effortTier1LateNightExtraPenalty?: number;
  effortTier2Penalty?: number;
  effortTier3Penalty?: number;
  effortTier4Penalty?: number;
  weekdayPenaltyRampEndKm: number;
  weekdayExtraDistancePenalty: number;
  /** Distance (km) beyond which passive ambient affinity (tags/co-billing) decays to 0 on weekdays (Mon-Thu) */
  ambientWeekdayCutoffKm: number;
  /** Distance (km) beyond which passive ambient affinity (tags/co-billing) decays to 0 on weekends (Fri-Sun) */
  ambientWeekendCutoffKm: number;

  // Local vs. travel calibration from `interested` / `passed` history
  localSignalMaxDistanceKm: number;
  travelSignalMinDistanceKm: number;
  localInterestedArtistBonus: number;
  localInterestedArtistCap: number;
  localInterestedSceneBonus: number;
  localInterestedSceneCap: number;
  travelInterestedArtistBonus: number;
  travelInterestedArtistCap: number;
  travelInterestedSceneBonus: number;
  travelInterestedSceneCap: number;
  travelPassedDistanceExtraPenalty: number;

  // Visibility cutoff for distant low-relevance events
  distantNoiseMinDistanceKm: number;
  distantNoiseMinScore: number;

  // Optional subtle format modifier (applied when user sets format preference)
  clubScoreDelta?: number;

  // Monthly heatmap normalization bounds
  heatmapMinScore: number;
  heatmapMaxScore: number;
}

export interface ArtistScoreContribution {
  artist: Artist;
  explicitPoints: number;
  positiveTagPoints: number;
  negativeTagPoints: number;
  similarPoints?: number;
  similarNegativePoints?: number;
  similarMatchedArtists?: string[];
  similarDegree?: 1 | 2;
  similarMutedArtists?: string[];
  coBillingPoints?: number;
  coBillingRelatedArtists?: string[];
  intentPoints: number;
  travelPassPenaltyPoints: number;
  matchedTags: string[];
  penalizedTags: string[];
  rawScore: number;
  weightedContribution: number;
}

export interface ScoreBreakdown {
  musicScore: number;
  explicitArtistPoints: number;
  positiveTagPoints: number;
  negativeTagPoints: number;
  similarPoints?: number;
  similarNegativePoints?: number;
  similarMatchedArtists?: string[];
  similarDegree?: 1 | 2;
  similarMutedArtists?: string[];
  coBillingPoints?: number;
  coBillingRelatedArtists?: string[];
  intentBonusPoints: number;
  travelPassPenaltyPoints: number;
  attendedFestivalPoints?: number;
  attendedFestivalYears?: number[];
  /** Bonus from explicit favorite venue or organic history of `interested`/`attended` events at the same venue */
  venueAffinityPoints?: number;
  venueAffinitySource?: 'favorite' | 'history';
  venueAffinityCount?: number;
  distancePenaltyPoints: number;
  weekdayDistancePenaltyPoints: number;
  /** Optional format preference adjustment (e.g. club_friendly +8 or concerts_festivals -10 on clubs) */
  formatDelta?: number;
  /** Dynamic 5-tier travel effort (0=local/metro, 1=regional, 2=weekend trip, 3=direct Europe, 4=complex/stopover) */
  travelEffortTier?: TravelEffortTier;
  travelEffortLabel?: string;
  /** 0..1 retention factor applied to passive ambient affinity (tags/co-billing/local scene) by distance & weekday */
  ambientDistanceFactor?: number;
  distanceKm: number;
  matchedTags?: string[];
  penalizedTags?: string[];
  artistContributions: ArtistScoreContribution[];
  total: number;
}

export interface ScoredEvent {
  event: Event;
  venue: Venue;
  /** Highest-affinity non-muted artist for quick display */
  primaryArtist: Artist;
  /** All resolved non-muted artists in the event, sorted by affinity */
  lineupArtists: Artist[];
  /** True when the event (typically a future festival edition) has no confirmed artists yet */
  lineupUnannounced?: boolean;
  idolArtists?: Artist[];
  loveArtists: Artist[];
  likeArtists: Artist[];
  suggestedArtists: Artist[];
  otherArtists: Artist[];
  score: number;
  distanceKm: number;
  travelEffortTier?: TravelEffortTier;
  breakdown: ScoreBreakdown;
}

export interface RadarDayEventItem extends ScoredEvent {
  dateKey: string; // YYYY-MM-DD
  dayIndex: number; // 1..totalDays
  totalDays: number;
}

export interface RadarDaySection {
  dateKey: string; // YYYY-MM-DD
  events: RadarDayEventItem[];
  maxScore: number;
  heatScore: number;
  /** Normalized 0..1 intensity for blue -> red heatmap */
  heatIntensity: number;
  heatColor: string;
  /** True if at least one event on this day features an artist rated `idol` */
  hasIdolArtist?: boolean;
}

export interface MonthHeatmapDay {
  dateKey: string; // YYYY-MM-DD
  dayOfMonth: number;
  eventCount: number;
  maxScore: number;
  heatScore: number;
  heatIntensity: number;
  heatColor: string;
  topEventTitle?: string;
  hasIdolArtist?: boolean;
}

export interface MonthHeatmapData {
  year: number;
  month: number; // 1..12
  /** Monday = 0 .. Sunday = 6 offset for the 1st day of the month */
  leadingEmptyCells: number;
  days: MonthHeatmapDay[];
}

export interface TunerSeedOption {
  id: string;
  label: string;
  kind: 'artist' | 'genre';
  artistId?: string;
  tags: string[];
}

export interface TunerRatedArtist {
  artistId: string;
  name: string;
  status: ArtistStatus;
  tags: string[];
}

export interface TunerLiveIntentSignal {
  artistName: string;
  intent: 'interested';
  city?: string;
  venueName?: string;
  distanceKm?: number;
  tags: string[];
}

export interface OnboardingProfile {
  favoriteArtists: string;
  favoriteFestivals: string;
  dreamConcert: string;
  dislikedStyles: string;
  selectedVibes: string[];
}

export type TunerMode = 'affinity' | 'mixed' | 'noise';
export type TunerLaunchMode = TunerMode | 'festivals';

export interface TunerRoundSummary {
  loveNames: string[];
  likeNames: string[];
  mutedNames: string[];
  neutralNames: string[];
}

export interface TunerRequest {
  roundIndex: number;
  mode?: TunerMode;
  selectedSeeds: string[];
  onboardingProfile?: OnboardingProfile;
  ratedArtists: TunerRatedArtist[];
  excludedArtistIds: string[];
  liveIntentSignals?: TunerLiveIntentSignal[];
  knownArtistNames?: string[];
  recentRoundSummary?: TunerRoundSummary;
}

export interface TunerSuggestion {
  artist: Artist;
  reason: string;
  matchedSeeds?: string[];
  /** Positive signal explaining why this artist might fit (used in `mixed` mode) */
  positiveSignal?: string;
  /** Negative or tension signal explaining why this artist might not fit (`mixed` / `noise`) */
  negativeSignal?: string;
  /** Short context chip (e.g. "Bilbao · 2 fechas" or "Frontera IA") */
  contextBadge?: string;
  /** Optional specific non-umbrella tag that can be blocked in one tap */
  suggestedBlockTag?: string;
  /** Whether the suggestion came from the real local/remote catalog or AI */
  origin?: 'catalog' | 'ai';
}

export type TunerProviderId = 'mock' | 'gemini';

export interface TunerBatch {
  roundIndex: number;
  mode?: TunerMode;
  totalRounds: number | null;
  title: string;
  subtitle: string;
  suggestions: TunerSuggestion[];
  normalizedSeedArtists?: Artist[];
  hasMore: boolean;
  provider: TunerProviderId;
}

export interface PastFestivalEdition {
  year: number;
  startDate: string; // YYYY-MM-DD
  endDate?: string; // YYYY-MM-DD
  lineup: string[];
  sourceUrl?: string;
}

export interface PastFestivalSeries {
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
  editions: PastFestivalEdition[];
}

export interface PastFestivalsArchiveFile {
  schemaVersion: 1;
  generatedAt: string;
  festivals: PastFestivalSeries[];
  /** Compact normalized-artist-name -> style tags map shared across all historical editions */
  artistTags?: Record<string, string[]>;
  /** Compact normalized-artist-name -> ordered similar artist names map for instant graph calibration */
  artistSimilar?: Record<string, string[]>;
}

export type ProfileSlot = 'main' | 'sandbox';

export type MobilityPreference = 'local_only' | 'regional' | 'traveler';
export type WeekdayPreference = 'weekend_only' | 'balanced' | 'any_day';
export type DiscoveryPreference = 'safe' | 'balanced' | 'explorer';
export type FormatPreference = 'all' | 'concerts_festivals' | 'club_friendly';

export interface RadarPreferences {
  mobility: MobilityPreference;
  weekdays: WeekdayPreference;
  discovery: DiscoveryPreference;
  format: FormatPreference;
}

export type TagPreferenceOverride = 'neutral' | 'muted';

/**
 * Only user mutations are persisted in AsyncStorage so edits to mock seeds
 * (or future remote `events.json` syncs) are always visible and never masked.
 */
export interface PersistedUserOverrides {
  schemaVersion: number;
  artistStatuses: Record<string, ArtistStatus>;
  addedArtists: Record<string, Artist>;
  eventIntents: Record<string, EventIntent | null>;
  onboardingCompleted: boolean;
  selectedSeeds: string[];
  onboardingProfile: OnboardingProfile;
  tunerRoundIndex: number;
  lastLocation?: UserLocation;
  radarPreferences?: RadarPreferences;
  /** Optional per-tag overrides from Profile ("neutral" = ignore learned boost/penalty, "muted" = force penalize) */
  tagOverrides?: Record<string, TagPreferenceOverride>;
  /** Opt-in favorite venue IDs marked by the user (e.g. trusted clubs/rooms where lineups are often unknown DJs) */
  favoriteVenueIds?: string[];
  /** Local snapshots of events the user marked (`interested` / `attended`) so personal history never disappears when events expire from `events.json` */
  savedEvents?: Record<string, Event>;
  /** True once the brief 3-step Radar UI tour after onboarding has been seen/dismissed */
  radarTourSeen?: boolean;
}
