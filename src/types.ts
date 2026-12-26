export type ArtistStatus = 'love' | 'like' | 'neutral' | 'muted';

export type ArtistSource = 'manual' | 'suggested' | 'spotify';

export type EventIntent = 'going' | 'would_go' | 'passed';

export type EventSource = 'mock' | 'ticketmaster' | 'venues_json' | 'manual';

export interface ArtistExternalIds {
  spotifyId?: string;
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
  followed: boolean;
  neighborhood?: string;
  capacity?: number;
  sourceUrl?: string;
}

export interface Event {
  id: string;
  artistId: string;
  venueId: string;
  startsAt: string; // ISO-8601
  url?: string;
  source: EventSource;
  hidden?: boolean;
  intent?: EventIntent;
  priceLabel?: string;
  supportArtistNames?: string[];
}

export interface Festival {
  id: string;
  name: string;
  city: string;
  country: string;
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  lineupArtistIds: string[];
  url?: string;
}

export interface UserLocation {
  city: string;
  lat: number;
  lng: number;
}

export interface ScoringWeights {
  localLove: number;
  localLike: number;
  localSuggested: number;
  followedVenue: number;
  distancePenaltyPerKm: number;
  maxDistancePenalty: number;
  localMaxRadiusKm: number;
  intentSameArtistGoing: number;
  intentSameArtistWouldGo: number;
  intentSceneGoing: number;
  intentSceneWouldGo: number;
  travelSignalDistanceThresholdKm: number;
  travelBonusMultiplier: number;
  maxSameArtistIntentBonus: number;
  maxSceneIntentBonus: number;
  festivalLove: number;
  festivalLike: number;
  festivalSuggested: number;
}

export interface LocalScoreBreakdown {
  artistStatusPoints: number;
  suggestedPoints: number;
  followedVenuePoints: number;
  intentBonusPoints: number;
  distancePenaltyPoints: number;
  distanceKm: number;
  total: number;
}

export interface ScoredEvent {
  event: Event;
  artist: Artist;
  venue: Venue;
  score: number;
  distanceKm: number;
  breakdown: LocalScoreBreakdown;
}

export interface ScoredTourEvent {
  event: Event;
  artist: Artist;
  venue: Venue;
  distanceKm: number;
  travelBonusPoints: number;
  score: number;
}

export interface ScoredFestival {
  festival: Festival;
  score: number;
  loveArtists: Artist[];
  likeArtists: Artist[];
  suggestedArtists: Artist[];
  otherArtists: Artist[];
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
  intent: Extract<EventIntent, 'going' | 'would_go'>;
  city?: string;
  venueName?: string;
  tags: string[];
}

export interface OnboardingProfile {
  favoriteArtists: string;
  favoriteFestivals: string;
  dreamConcert: string;
  dislikedStyles: string;
  selectedVibes: string[];
}

export interface TunerRoundSummary {
  loveNames: string[];
  likeNames: string[];
  mutedNames: string[];
  neutralNames: string[];
}

export interface TunerRequest {
  roundIndex: number;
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
}

export type TunerProviderId = 'mock' | 'gemini';

export interface TunerBatch {
  roundIndex: number;
  totalRounds: number | null;
  title: string;
  subtitle: string;
  suggestions: TunerSuggestion[];
  normalizedSeedArtists?: Artist[];
  hasMore: boolean;
  provider: TunerProviderId;
}

/**
 * Only user mutations are persisted in AsyncStorage so edits to mock seeds
 * (or future remote syncs) are always visible and never masked by stale snapshots.
 */
export interface PersistedUserOverrides {
  schemaVersion: number;
  artistStatuses: Record<string, ArtistStatus>;
  addedArtists: Record<string, Artist>;
  eventIntents: Record<string, EventIntent | null>;
  followedVenues: Record<string, boolean>;
  onboardingCompleted: boolean;
  selectedSeeds: string[];
  onboardingProfile: OnboardingProfile;
  tunerRoundIndex: number;
}
