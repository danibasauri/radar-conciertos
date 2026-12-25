import AsyncStorage from '@react-native-async-storage/async-storage';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useReducer,
  useRef,
} from 'react';
import { createDefaultAdapters, type AppAdapters } from '../adapters';
import { BILBAO_HOME_LOCATION, DEFAULT_SCORING_WEIGHTS } from '../scoring';
import type {
  Artist,
  ArtistStatus,
  Event,
  EventIntent,
  Festival,
  PersistedUserOverrides,
  ScoringWeights,
  TunerSeedOption,
  UserLocation,
  Venue,
} from '../types';

const STORAGE_KEY = 'radar-conciertos:user-overrides:v1';
const OVERRIDES_SCHEMA_VERSION = 1;

function createEmptyOverrides(): PersistedUserOverrides {
  return {
    schemaVersion: OVERRIDES_SCHEMA_VERSION,
    artistStatuses: {},
    addedArtists: {},
    eventIntents: {},
    followedVenues: {},
    onboardingCompleted: false,
    selectedSeeds: ['Four Tet', 'Fontaines D.C.', 'Bicep'],
    tunerRoundIndex: 0,
  };
}

interface RawSeedBundle {
  seedArtists: Artist[];
  seedOptions: TunerSeedOption[];
  venues: Venue[];
  events: Event[];
  festivals: Festival[];
}

export interface AppState {
  ready: boolean;
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  festivals: Festival[];
  onboardingSeedOptions: TunerSeedOption[];
  homeLocation: UserLocation;
  scoringWeights: ScoringWeights;
  onboardingCompleted: boolean;
  selectedSeeds: string[];
  tunerRoundIndex: number;
  tunerModalVisible: boolean;
  overrides: PersistedUserOverrides;
}

function mergeSeedWithOverrides(
  bundle: RawSeedBundle,
  overrides: PersistedUserOverrides
): Pick<AppState, 'artistsById' | 'venuesById' | 'eventsById' | 'festivals'> {
  const artistsById: Record<string, Artist> = {};
  for (const artist of bundle.seedArtists) {
    const statusOverride = overrides.artistStatuses[artist.id];
    artistsById[artist.id] = {
      ...artist,
      status: statusOverride ?? artist.status,
    };
  }
  for (const [id, addedArtist] of Object.entries(overrides.addedArtists)) {
    if (!artistsById[id]) {
      const statusOverride = overrides.artistStatuses[id];
      artistsById[id] = {
        ...addedArtist,
        status: statusOverride ?? addedArtist.status,
      };
    }
  }

  const venuesById: Record<string, Venue> = {};
  for (const venue of bundle.venues) {
    const followedOverride = overrides.followedVenues[venue.id];
    venuesById[venue.id] = {
      ...venue,
      followed:
        typeof followedOverride === 'boolean' ? followedOverride : venue.followed,
    };
  }

  const eventsById: Record<string, Event> = {};
  for (const event of bundle.events) {
    const hasIntentOverride = Object.prototype.hasOwnProperty.call(
      overrides.eventIntents,
      event.id
    );
    const intentOverride = overrides.eventIntents[event.id];
    eventsById[event.id] = {
      ...event,
      intent: hasIntentOverride ? intentOverride ?? undefined : event.intent,
    };
  }

  return {
    artistsById,
    venuesById,
    eventsById,
    festivals: bundle.festivals,
  };
}

type Action =
  | {
      type: 'HYDRATE';
      bundle: RawSeedBundle;
      overrides: PersistedUserOverrides;
    }
  | { type: 'SET_ARTIST_STATUS'; artistId: string; status: ArtistStatus }
  | { type: 'UPSERT_ARTIST'; artist: Artist }
  | { type: 'SET_EVENT_INTENT'; eventId: string; intent: EventIntent | undefined }
  | { type: 'TOGGLE_FOLLOW_VENUE'; venueId: string }
  | { type: 'SET_SELECTED_SEEDS'; seeds: string[] }
  | { type: 'SET_TUNER_ROUND'; roundIndex: number }
  | { type: 'SET_TUNER_VISIBLE'; visible: boolean }
  | { type: 'COMPLETE_ONBOARDING' }
  | { type: 'RESET_OVERRIDES'; bundle: RawSeedBundle };

function createInitialState(): AppState {
  const overrides = createEmptyOverrides();
  return {
    ready: false,
    artistsById: {},
    venuesById: {},
    eventsById: {},
    festivals: [],
    onboardingSeedOptions: [],
    homeLocation: BILBAO_HOME_LOCATION,
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
    onboardingCompleted: false,
    selectedSeeds: overrides.selectedSeeds,
    tunerRoundIndex: 0,
    tunerModalVisible: false,
    overrides,
  };
}

function appReducer(state: AppState, action: Action): AppState {
  switch (action.type) {
    case 'HYDRATE': {
      const merged = mergeSeedWithOverrides(action.bundle, action.overrides);
      return {
        ...state,
        ready: true,
        ...merged,
        onboardingSeedOptions: action.bundle.seedOptions,
        onboardingCompleted: action.overrides.onboardingCompleted,
        selectedSeeds: action.overrides.selectedSeeds,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
        tunerModalVisible: !action.overrides.onboardingCompleted,
        overrides: action.overrides,
      };
    }

    case 'SET_ARTIST_STATUS': {
      const existing = state.artistsById[action.artistId];
      if (!existing) return state;

      const updatedArtist: Artist = { ...existing, status: action.status };
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        artistStatuses: {
          ...state.overrides.artistStatuses,
          [action.artistId]: action.status,
        },
      };

      return {
        ...state,
        artistsById: {
          ...state.artistsById,
          [action.artistId]: updatedArtist,
        },
        overrides,
      };
    }

    case 'UPSERT_ARTIST': {
      const existing = state.artistsById[action.artist.id];
      const mergedArtist: Artist = existing
        ? {
            ...existing,
            status: action.artist.status,
            tags: existing.tags.length > 0 ? existing.tags : action.artist.tags,
            bio: existing.bio ?? action.artist.bio,
          }
        : action.artist;

      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        artistStatuses: {
          ...state.overrides.artistStatuses,
          [mergedArtist.id]: mergedArtist.status,
        },
        addedArtists: existing
          ? state.overrides.addedArtists
          : {
              ...state.overrides.addedArtists,
              [mergedArtist.id]: mergedArtist,
            },
      };

      return {
        ...state,
        artistsById: {
          ...state.artistsById,
          [mergedArtist.id]: mergedArtist,
        },
        overrides,
      };
    }

    case 'SET_EVENT_INTENT': {
      const existing = state.eventsById[action.eventId];
      if (!existing) return state;

      // Never touch artistsById here: marking `passed` must not penalize the artist.
      const updatedEvent: Event = {
        ...existing,
        intent: action.intent,
      };

      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        eventIntents: {
          ...state.overrides.eventIntents,
          [action.eventId]: action.intent ?? null,
        },
      };

      return {
        ...state,
        eventsById: {
          ...state.eventsById,
          [action.eventId]: updatedEvent,
        },
        overrides,
      };
    }

    case 'TOGGLE_FOLLOW_VENUE': {
      const existing = state.venuesById[action.venueId];
      if (!existing) return state;

      const nextFollowed = !existing.followed;
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        followedVenues: {
          ...state.overrides.followedVenues,
          [action.venueId]: nextFollowed,
        },
      };

      return {
        ...state,
        venuesById: {
          ...state.venuesById,
          [action.venueId]: {
            ...existing,
            followed: nextFollowed,
          },
        },
        overrides,
      };
    }

    case 'SET_SELECTED_SEEDS': {
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        selectedSeeds: action.seeds,
      };
      return {
        ...state,
        selectedSeeds: action.seeds,
        overrides,
      };
    }

    case 'SET_TUNER_ROUND': {
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        tunerRoundIndex: action.roundIndex,
      };
      return {
        ...state,
        tunerRoundIndex: action.roundIndex,
        overrides,
      };
    }

    case 'SET_TUNER_VISIBLE':
      return {
        ...state,
        tunerModalVisible: action.visible,
      };

    case 'COMPLETE_ONBOARDING': {
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        onboardingCompleted: true,
      };
      return {
        ...state,
        onboardingCompleted: true,
        tunerModalVisible: false,
        overrides,
      };
    }

    case 'RESET_OVERRIDES': {
      const empty = createEmptyOverrides();
      const merged = mergeSeedWithOverrides(action.bundle, empty);
      return {
        ...state,
        ...merged,
        onboardingSeedOptions: action.bundle.seedOptions,
        onboardingCompleted: false,
        selectedSeeds: empty.selectedSeeds,
        tunerRoundIndex: 0,
        tunerModalVisible: false,
        overrides: empty,
      };
    }

    default:
      return state;
  }
}

export interface AppContextValue {
  state: AppState;
  adapters: AppAdapters;
  setArtistStatus: (artistId: string, status: ArtistStatus) => void;
  rateTunerArtist: (artist: Artist, status: ArtistStatus) => void;
  toggleEventIntent: (eventId: string, intent: EventIntent) => void;
  toggleFollowVenue: (venueId: string) => void;
  setSelectedSeeds: (seeds: string[]) => void;
  setTunerRoundIndex: (roundIndex: number) => void;
  openTuner: () => void;
  closeTuner: () => void;
  completeOnboarding: () => void;
  resetUserOverrides: () => Promise<void>;
}

const AppStateContext = createContext<AppContextValue | null>(null);

async function loadPersistedOverrides(): Promise<PersistedUserOverrides> {
  try {
    const raw = await AsyncStorage.getItem(STORAGE_KEY);
    if (!raw) return createEmptyOverrides();
    const parsed = JSON.parse(raw) as Partial<PersistedUserOverrides>;
    if (parsed.schemaVersion !== OVERRIDES_SCHEMA_VERSION) {
      return createEmptyOverrides();
    }
    const base = createEmptyOverrides();
    return {
      schemaVersion: OVERRIDES_SCHEMA_VERSION,
      artistStatuses: parsed.artistStatuses ?? base.artistStatuses,
      addedArtists: parsed.addedArtists ?? base.addedArtists,
      eventIntents: parsed.eventIntents ?? base.eventIntents,
      followedVenues: parsed.followedVenues ?? base.followedVenues,
      onboardingCompleted: Boolean(parsed.onboardingCompleted),
      selectedSeeds:
        Array.isArray(parsed.selectedSeeds) && parsed.selectedSeeds.length > 0
          ? parsed.selectedSeeds
          : base.selectedSeeds,
      tunerRoundIndex:
        typeof parsed.tunerRoundIndex === 'number' ? parsed.tunerRoundIndex : 0,
    };
  } catch {
    return createEmptyOverrides();
  }
}

export const AppStateProvider: React.FC<{
  children: React.ReactNode;
  adapters?: AppAdapters;
}> = ({ children, adapters: injectedAdapters }) => {
  const adapters = useMemo(
    () => injectedAdapters ?? createDefaultAdapters(),
    [injectedAdapters]
  );
  const [state, dispatch] = useReducer(appReducer, undefined, createInitialState);
  const lastBundleRef = useRef<RawSeedBundle | null>(null);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      const [seedArtists, seedOptions, venues, events, festivals, overrides] =
        await Promise.all([
          adapters.artistSeedProvider.getSeedArtists(),
          adapters.artistSeedProvider.getOnboardingSeedOptions(),
          adapters.eventsRepository.getVenues(),
          adapters.eventsRepository.getEvents(),
          adapters.eventsRepository.getFestivals(),
          loadPersistedOverrides(),
        ]);

      if (!active) return;
      const bundle: RawSeedBundle = {
        seedArtists,
        seedOptions,
        venues,
        events,
        festivals,
      };
      lastBundleRef.current = bundle;
      dispatch({ type: 'HYDRATE', bundle, overrides });
    }
    hydrate();
    return () => {
      active = false;
    };
  }, [adapters]);

  // Persist ONLY user overrides whenever they change after hydration
  useEffect(() => {
    if (!state.ready) return;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(state.overrides)).catch(() => {
      // Non-fatal in memory-only / restricted storage environments
    });
  }, [state.ready, state.overrides]);

  const setArtistStatus = useCallback((artistId: string, status: ArtistStatus) => {
    dispatch({ type: 'SET_ARTIST_STATUS', artistId, status });
  }, []);

  const rateTunerArtist = useCallback((artist: Artist, status: ArtistStatus) => {
    dispatch({
      type: 'UPSERT_ARTIST',
      artist: { ...artist, status },
    });
  }, []);

  const toggleEventIntent = useCallback(
    (eventId: string, intent: EventIntent) => {
      const current = state.eventsById[eventId]?.intent;
      const nextIntent = current === intent ? undefined : intent;
      dispatch({ type: 'SET_EVENT_INTENT', eventId, intent: nextIntent });
    },
    [state.eventsById]
  );

  const toggleFollowVenue = useCallback((venueId: string) => {
    dispatch({ type: 'TOGGLE_FOLLOW_VENUE', venueId });
  }, []);

  const setSelectedSeeds = useCallback((seeds: string[]) => {
    dispatch({ type: 'SET_SELECTED_SEEDS', seeds });
  }, []);

  const setTunerRoundIndex = useCallback((roundIndex: number) => {
    dispatch({ type: 'SET_TUNER_ROUND', roundIndex });
  }, []);

  const openTuner = useCallback(() => {
    dispatch({ type: 'SET_TUNER_VISIBLE', visible: true });
  }, []);

  const closeTuner = useCallback(() => {
    dispatch({ type: 'SET_TUNER_VISIBLE', visible: false });
  }, []);

  const completeOnboarding = useCallback(() => {
    dispatch({ type: 'COMPLETE_ONBOARDING' });
  }, []);

  const resetUserOverrides = useCallback(async () => {
    await AsyncStorage.removeItem(STORAGE_KEY).catch(() => {});
    if (lastBundleRef.current) {
      dispatch({ type: 'RESET_OVERRIDES', bundle: lastBundleRef.current });
    }
  }, []);

  const value = useMemo<AppContextValue>(
    () => ({
      state,
      adapters,
      setArtistStatus,
      rateTunerArtist,
      toggleEventIntent,
      toggleFollowVenue,
      setSelectedSeeds,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      resetUserOverrides,
    }),
    [
      state,
      adapters,
      setArtistStatus,
      rateTunerArtist,
      toggleEventIntent,
      toggleFollowVenue,
      setSelectedSeeds,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      resetUserOverrides,
    ]
  );

  return (
    <AppStateContext.Provider value={value}>{children}</AppStateContext.Provider>
  );
};

export function useAppState(): AppContextValue {
  const ctx = useContext(AppStateContext);
  if (!ctx) {
    throw new Error('useAppState must be used inside AppStateProvider');
  }
  return ctx;
}
