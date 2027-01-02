import type { AppAdapters } from '../adapters';
import type { FeedOrigin } from '../adapters/contracts';
import type {
  Artist,
  ArtistStatus,
  Event,
  EventIntent,
  EventsFeedPayload,
  OnboardingProfile,
  PersistedUserOverrides,
  ProfileSlot,
  RadarPreferences,
  ScoringWeights,
  TagPreferenceOverride,
  TunerLaunchMode,
  TunerSeedOption,
  UserLocation,
  Venue,
} from '../types';
import type { SelectorInput } from './selectors';

export interface RawSeedBundle {
  seedArtists: Artist[];
  seedOptions: TunerSeedOption[];
  feed: EventsFeedPayload;
}

export interface RatedArtistCounts {
  readonly idol: number;
  readonly love: number;
  readonly like: number;
  readonly muted: number;
  readonly total: number;
}

/**
 * O(1) derived indices maintained incrementally alongside `artistsById` and `eventsById`
 * so screens and selectors never scan all ~8,800 merged feed+archive artists per render.
 */
export interface AppDerivedIndices {
  readonly ratedArtistIds: ReadonlySet<string>;
  readonly idolArtistIds: ReadonlySet<string>;
  readonly loveArtistIds: ReadonlySet<string>;
  readonly likeArtistIds: ReadonlySet<string>;
  readonly mutedArtistIds: ReadonlySet<string>;
  readonly ratedCounts: RatedArtistCounts;
  readonly upcomingArtistIds: ReadonlySet<string>;
  readonly upcomingEventIds: ReadonlySet<string>;
  readonly upcomingIndexDateKey: string;
  readonly interestedEventIds: ReadonlySet<string>;
  readonly attendedEventIds: ReadonlySet<string>;
  readonly passedEventIds: ReadonlySet<string>;
  readonly artistIdByNormName: ReadonlyMap<string, string>;
  readonly artistIdByCanonKey: ReadonlyMap<string, string>;
  readonly catalogArtistCount: number;
  /** Increments only when catalog entities/structure change (never on status/intent toggles). */
  readonly catalogVersion: number;
}

export interface FeedStatusSnapshot {
  readonly origin: FeedOrigin;
  readonly error: string | null;
  readonly refreshing: boolean;
}

/**
 * Ephemeral UI domain (modals, hydration readiness, GPS spinner, feed status).
 * Changes here never trigger catalog, user, or scoring re-renders.
 */
export interface AppUiSnapshot {
  readonly ready: boolean;
  readonly tunerModalVisible: boolean;
  readonly tunerInitialMode: TunerLaunchMode | null;
  readonly locationLoading: boolean;
  readonly feedStatus: FeedStatusSnapshot;
}

/**
 * Catalog domain (merged feed + historical festival archive + O(1) derived indices).
 */
export interface AppCatalogSnapshot {
  readonly artistsById: Record<string, Artist>;
  readonly venuesById: Record<string, Venue>;
  readonly eventsById: Record<string, Event>;
  readonly feedGeneratedAt: string | null;
  readonly onboardingSeedOptions: TunerSeedOption[];
  readonly indices: AppDerivedIndices;
}

/**
 * User overrides, profile slot (`main` vs `sandbox`), location, preferences, and onboarding state.
 */
export interface AppUserSnapshot {
  readonly activeProfileSlot: ProfileSlot;
  readonly overrides: PersistedUserOverrides;
  readonly homeLocation: UserLocation;
  readonly locationSource: 'gps' | 'fallback';
  readonly radarPreferences: RadarPreferences;
  readonly scoringWeights: ScoringWeights;
  readonly tagOverrides: Record<string, TagPreferenceOverride>;
  readonly favoriteVenueIds: readonly string[];
  readonly onboardingCompleted: boolean;
  readonly radarTourSeen: boolean;
  readonly selectedSeeds: string[];
  readonly onboardingProfile: OnboardingProfile;
  readonly tunerRoundIndex: number;
}

/**
 * Unified view of all domains (preserved for backwards compatibility with `useAppState()`).
 */
export interface AppState {
  ready: boolean;
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  feedGeneratedAt: string | null;
  onboardingSeedOptions: TunerSeedOption[];
  homeLocation: UserLocation;
  locationSource: 'gps' | 'fallback';
  locationLoading: boolean;
  activeProfileSlot: ProfileSlot;
  radarPreferences: RadarPreferences;
  scoringWeights: ScoringWeights;
  tagOverrides: Record<string, TagPreferenceOverride>;
  favoriteVenueIds: readonly string[];
  onboardingCompleted: boolean;
  radarTourSeen: boolean;
  selectedSeeds: string[];
  onboardingProfile: OnboardingProfile;
  tunerRoundIndex: number;
  tunerInitialMode: TunerLaunchMode | null;
  tunerModalVisible: boolean;
  feedStatus: FeedStatusSnapshot;
  overrides: PersistedUserOverrides;
}

/**
 * Internal store root holding referentially stable domain snapshots.
 */
export interface AppStoreState {
  readonly ui: AppUiSnapshot;
  readonly catalog: AppCatalogSnapshot;
  readonly user: AppUserSnapshot;
  readonly scoringInput: SelectorInput;
  readonly full: AppState;
}

export type AppStoreChannel = 'ui' | 'catalog' | 'user' | 'scoring' | 'all';

export interface AppStore {
  getStoreState: () => AppStoreState;
  getSnapshot: () => AppState;
  getUiSnapshot: () => AppUiSnapshot;
  getCatalogSnapshot: () => AppCatalogSnapshot;
  getUserSnapshot: () => AppUserSnapshot;
  getScoringInputSnapshot: () => SelectorInput;
  subscribe: (channel: AppStoreChannel, listener: () => void) => () => void;
  subscribeUi: (listener: () => void) => () => void;
  subscribeCatalog: (listener: () => void) => () => void;
  subscribeUser: (listener: () => void) => () => void;
  subscribeScoring: (listener: () => void) => () => void;
  subscribeAll: (listener: () => void) => () => void;
}

export interface AppActions {
  adapters: AppAdapters;
  setArtistStatus: (artistId: string, status: ArtistStatus) => void;
  toggleArtistStatus: (
    artistId: string,
    targetStatus: Exclude<ArtistStatus, 'neutral'>
  ) => void;
  rateTunerArtist: (artist: Artist, status: ArtistStatus) => void;
  saveNormalizedSeedArtists: (artists: Artist[]) => void;
  toggleEventIntent: (eventId: string, intent: EventIntent) => void;
  setOnboardingProfile: (profile: OnboardingProfile) => void;
  setRadarPreferences: (patch: Partial<RadarPreferences>) => void;
  switchProfileSlot: (
    slot: ProfileSlot,
    options?: { openOnboardingIfEmpty?: boolean }
  ) => Promise<void>;
  toggleDislikedStyleTag: (tag: string) => void;
  setTagOverride: (tag: string, override: TagPreferenceOverride | null) => void;
  toggleFavoriteVenue: (venueId: string) => void;
  setTunerRoundIndex: (roundIndex: number) => void;
  openTuner: (mode?: TunerLaunchMode) => void;
  closeTuner: () => void;
  completeOnboarding: () => void;
  markRadarTourSeen: () => void;
  refreshLocation: () => Promise<void>;
  refreshFeed: (options?: { force?: boolean }) => Promise<void>;
  loadPastEventsArchive: () => Promise<number>;
  importUserOverrides: (overrides: PersistedUserOverrides) => Promise<void>;
  resetUserOverrides: (options?: { reopenOnboarding?: boolean }) => Promise<void>;
}

export interface AppContextValue extends AppActions {
  state: AppState;
}

export type AppAction =
  | {
      type: 'HYDRATE';
      bundle: RawSeedBundle;
      overrides: PersistedUserOverrides;
      slot: ProfileSlot;
      todayKey?: string;
    }
  | {
      type: 'SWITCH_PROFILE_SLOT';
      bundle: RawSeedBundle;
      overrides: PersistedUserOverrides;
      slot: ProfileSlot;
      openOnboardingIfEmpty?: boolean;
      todayKey?: string;
    }
  | { type: 'SET_RADAR_PREFERENCES'; patch: Partial<RadarPreferences> }
  | { type: 'SET_ARTIST_STATUS'; artistId: string; status: ArtistStatus }
  | {
      type: 'TOGGLE_ARTIST_STATUS';
      artistId: string;
      targetStatus: Exclude<ArtistStatus, 'neutral'>;
    }
  | { type: 'UPSERT_ARTIST'; artist: Artist }
  | { type: 'UPSERT_NORMALIZED_SEEDS'; artists: Artist[] }
  | { type: 'MERGE_SIMILAR_ARTISTS'; byKey: Record<string, string[]> }
  | { type: 'TOGGLE_EVENT_INTENT'; eventId: string; intent: EventIntent }
  | { type: 'SET_ONBOARDING_PROFILE'; profile: OnboardingProfile }
  | { type: 'TOGGLE_DISLIKED_STYLE_TAG'; tag: string }
  | {
      type: 'SET_TAG_OVERRIDE';
      tag: string;
      override: TagPreferenceOverride | null;
    }
  | { type: 'TOGGLE_FAVORITE_VENUE'; venueId: string }
  | { type: 'SET_TUNER_ROUND'; roundIndex: number }
  | { type: 'SET_TUNER_VISIBLE'; visible: boolean; mode?: TunerLaunchMode }
  | {
      type: 'SET_FEED_STATUS';
      origin: FeedOrigin;
      error: string | null;
      refreshing: boolean;
    }
  | { type: 'REFRESH_FEED'; bundle: RawSeedBundle; todayKey?: string }
  | { type: 'MERGE_PAST_ARCHIVE'; events: Event[]; venues: Venue[] }
  | {
      type: 'IMPORT_OVERRIDES';
      bundle: RawSeedBundle;
      overrides: PersistedUserOverrides;
      todayKey?: string;
    }
  | { type: 'COMPLETE_ONBOARDING' }
  | { type: 'MARK_RADAR_TOUR_SEEN' }
  | {
      type: 'SET_LOCATION_LOADING';
      loading: boolean;
    }
  | {
      type: 'SET_HOME_LOCATION';
      location: UserLocation;
      source: 'gps' | 'fallback';
    }
  | {
      type: 'RESET_OVERRIDES';
      bundle: RawSeedBundle;
      reopenOnboarding: boolean;
      todayKey?: string;
    };
