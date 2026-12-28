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
import { AppState as RNAppState } from 'react-native';
import { createDefaultAdapters, type AppAdapters } from '../adapters';
import { getBundledPastFestivalsArchive } from '../data/pastFestivals';
import { DEFAULT_SCORING_WEIGHTS, normalizeTag } from '../scoring';
import {
  BASAURI_HOME_LOCATION,
  detectUserLocation,
} from '../utils/location';
import {
  hydrateFeedbackPreferences,
  triggerInteractionFeedback,
  triggerLevelUpCelebration,
} from '../utils/feedback';
import { computeRadarLevel } from '../utils/radarLevel';
import type {
  Artist,
  ArtistStatus,
  Event,
  EventIntent,
  EventLineupEntry,
  EventsFeedPayload,
  OnboardingProfile,
  PersistedUserOverrides,
  ScoringWeights,
  TunerMode,
  TunerSeedOption,
  UserLocation,
  Venue,
} from '../types';

const STORAGE_KEY = 'radar-conciertos:user-overrides:v3';
const LEGACY_STORAGE_KEY_V2 = 'radar-conciertos:user-overrides:v2';
const OVERRIDES_SCHEMA_VERSION = 3;

function createEmptyOnboardingProfile(): OnboardingProfile {
  return {
    favoriteArtists: '',
    favoriteFestivals: '',
    dreamConcert: '',
    dislikedStyles: '',
    selectedVibes: [],
  };
}

function createEmptyOverrides(): PersistedUserOverrides {
  return {
    schemaVersion: OVERRIDES_SCHEMA_VERSION,
    artistStatuses: {},
    addedArtists: {},
    eventIntents: {},
    followedVenues: {},
    onboardingCompleted: false,
    selectedSeeds: [],
    onboardingProfile: createEmptyOnboardingProfile(),
    tunerRoundIndex: 0,
  };
}

function normalizeArtistName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function mergeArtistTags(existingTags: string[], extraTags?: string[]): string[] {
  if (!extraTags || extraTags.length === 0) return existingTags;
  const seen = new Set(existingTags.map(normalizeArtistName));
  const merged = [...existingTags];
  for (const tag of extraTags) {
    const key = normalizeArtistName(tag);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(tag);
  }
  return merged;
}

function findArtistByIdOrName(
  artistsById: Record<string, Artist>,
  candidate: { id?: string; name?: string }
): Artist | undefined {
  if (candidate.id && artistsById[candidate.id]) {
    return artistsById[candidate.id];
  }
  const target = candidate.name ? normalizeArtistName(candidate.name) : '';
  if (!target) return undefined;
  return Object.values(artistsById).find(
    (existing) => normalizeArtistName(existing.name) === target
  );
}

interface RawSeedBundle {
  seedArtists: Artist[];
  seedOptions: TunerSeedOption[];
  feed: EventsFeedPayload;
}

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
  scoringWeights: ScoringWeights;
  onboardingCompleted: boolean;
  selectedSeeds: string[];
  onboardingProfile: OnboardingProfile;
  tunerRoundIndex: number;
  tunerInitialMode: TunerMode;
  tunerModalVisible: boolean;
  overrides: PersistedUserOverrides;
}

function mergeSeedWithOverrides(
  bundle: RawSeedBundle,
  overrides: PersistedUserOverrides
): Pick<AppState, 'artistsById' | 'venuesById' | 'eventsById'> {
  const archiveBundle = getBundledPastFestivalsArchive();
  const artistsById: Record<string, Artist> = {};
  const artistsByNormName = new Map<string, Artist>();

  const registerArtist = (artist: Artist) => {
    artistsById[artist.id] = artist;
    const norm = normalizeArtistName(artist.name);
    if (norm && !artistsByNormName.has(norm)) {
      artistsByNormName.set(norm, artist);
    }
  };

  for (const artist of [
    ...bundle.seedArtists,
    ...bundle.feed.artists,
    ...archiveBundle.artists,
  ]) {
    const normIncoming = normalizeArtistName(artist.name);
    const existing =
      artistsById[artist.id] ??
      (normIncoming ? artistsByNormName.get(normIncoming) : undefined);
    const statusOverride =
      overrides.artistStatuses[existing?.id ?? artist.id] ??
      overrides.artistStatuses[artist.id];
    if (existing) {
      const merged: Artist = {
        ...existing,
        tags: mergeArtistTags(existing.tags, artist.tags),
        bio: existing.bio ?? artist.bio,
        externalIds:
          existing.externalIds || artist.externalIds
            ? { ...(artist.externalIds ?? {}), ...(existing.externalIds ?? {}) }
            : undefined,
        status: statusOverride ?? existing.status,
      };
      artistsById[existing.id] = merged;
      const norm = normalizeArtistName(merged.name);
      if (norm) artistsByNormName.set(norm, merged);
      continue;
    }
    registerArtist({
      ...artist,
      tags: [...artist.tags],
      status: statusOverride ?? artist.status,
    });
  }

  for (const [id, addedArtist] of Object.entries(overrides.addedArtists)) {
    const norm = normalizeArtistName(addedArtist.name);
    const existing =
      artistsById[addedArtist.id] ??
      (norm ? artistsByNormName.get(norm) : undefined);
    if (!existing) {
      const statusOverride = overrides.artistStatuses[id];
      registerArtist({
        ...addedArtist,
        tags: [...addedArtist.tags],
        status: statusOverride ?? addedArtist.status,
      });
    }
  }

  const venuesById: Record<string, Venue> = {};
  for (const venue of [...bundle.feed.venues, ...archiveBundle.venues]) {
    if (venuesById[venue.id]) continue;
    const followedOverride = overrides.followedVenues[venue.id];
    venuesById[venue.id] = {
      ...venue,
      followed:
        typeof followedOverride === 'boolean' ? followedOverride : venue.followed,
    };
  }

  const eventsById: Record<string, Event> = {};
  for (const event of [...bundle.feed.events, ...archiveBundle.events]) {
    if (eventsById[event.id]) continue;
    // Ensure dynamically discovered live venues exist in venuesById
    if (!venuesById[event.venueId] && event.venueName) {
      const followedOverride = overrides.followedVenues[event.venueId];
      venuesById[event.venueId] = {
        id: event.venueId,
        name: event.venueName,
        city: event.municipality || BASAURI_HOME_LOCATION.city,
        country: 'España',
        lat: event.venueLat ?? BASAURI_HOME_LOCATION.lat,
        lng: event.venueLng ?? BASAURI_HOME_LOCATION.lng,
        followed: typeof followedOverride === 'boolean' ? followedOverride : false,
      };
    }

    // Resolve every artist in event.lineup against rated/catalog artists by ID or name
    const resolvedLineup: EventLineupEntry[] = [];
    const seenInEvent = new Set<string>();

    for (const entry of event.lineup) {
      let resolvedArtistId = entry.artistId;
      let existing = entry.artistId ? artistsById[entry.artistId] : undefined;
      if (!existing && entry.artistName) {
        const norm = normalizeArtistName(entry.artistName);
        if (norm) existing = artistsByNormName.get(norm);
      }

      if (existing) {
        resolvedArtistId = existing.id;
      } else if (entry.artistName) {
        const statusOverride = overrides.artistStatuses[resolvedArtistId];
        registerArtist({
          id: resolvedArtistId,
          name: entry.artistName,
          status: statusOverride ?? 'neutral',
          source: 'manual',
          tags:
            event.lineup.length <= 2 && event.inferredTags
              ? [...event.inferredTags]
              : [],
        });
      }

      // Enrich solo/duo event artists with inferred event tags without overwriting existing ones
      if (
        event.lineup.length <= 2 &&
        event.inferredTags &&
        event.inferredTags.length > 0 &&
        artistsById[resolvedArtistId]
      ) {
        const currentArtist = artistsById[resolvedArtistId];
        const enrichedTags = mergeArtistTags(currentArtist.tags, event.inferredTags);
        if (enrichedTags.length !== currentArtist.tags.length) {
          const updated = {
            ...currentArtist,
            tags: enrichedTags,
          };
          artistsById[resolvedArtistId] = updated;
          const norm = normalizeArtistName(updated.name);
          if (norm) artistsByNormName.set(norm, updated);
        }
      }

      const dedupKey = `${resolvedArtistId}::${entry.day ?? ''}`;
      if (seenInEvent.has(dedupKey)) continue;
      seenInEvent.add(dedupKey);

      resolvedLineup.push({
        ...entry,
        artistId: resolvedArtistId,
      });
    }

    const hasIntentOverride = Object.prototype.hasOwnProperty.call(
      overrides.eventIntents,
      event.id
    );
    const intentOverride = overrides.eventIntents[event.id];
    eventsById[event.id] = {
      ...event,
      lineup: resolvedLineup,
      intent: hasIntentOverride ? intentOverride ?? undefined : event.intent,
    };
  }

  return {
    artistsById,
    venuesById,
    eventsById,
  };
}

type Action =
  | {
      type: 'HYDRATE';
      bundle: RawSeedBundle;
      overrides: PersistedUserOverrides;
    }
  | { type: 'SET_ARTIST_STATUS'; artistId: string; status: ArtistStatus }
  | {
      type: 'TOGGLE_ARTIST_STATUS';
      artistId: string;
      targetStatus: Exclude<ArtistStatus, 'neutral'>;
    }
  | { type: 'UPSERT_ARTIST'; artist: Artist }
  | { type: 'UPSERT_NORMALIZED_SEEDS'; artists: Artist[] }
  | { type: 'SET_EVENT_INTENT'; eventId: string; intent: EventIntent | undefined }
  | { type: 'TOGGLE_EVENT_INTENT'; eventId: string; intent: EventIntent }
  | { type: 'TOGGLE_FOLLOW_VENUE'; venueId: string }
  | { type: 'SET_ONBOARDING_PROFILE'; profile: OnboardingProfile }
  | { type: 'TOGGLE_DISLIKED_STYLE_TAG'; tag: string }
  | { type: 'SET_TUNER_ROUND'; roundIndex: number }
  | { type: 'SET_TUNER_VISIBLE'; visible: boolean; mode?: TunerMode }
  | { type: 'REFRESH_FEED'; bundle: RawSeedBundle }
  | { type: 'COMPLETE_ONBOARDING' }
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
    };

function createInitialState(): AppState {
  const overrides = createEmptyOverrides();
  return {
    ready: false,
    artistsById: {},
    venuesById: {},
    eventsById: {},
    feedGeneratedAt: null,
    onboardingSeedOptions: [],
    homeLocation: BASAURI_HOME_LOCATION,
    locationSource: 'fallback',
    locationLoading: false,
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
    onboardingCompleted: false,
    selectedSeeds: overrides.selectedSeeds,
    onboardingProfile: overrides.onboardingProfile,
    tunerRoundIndex: 0,
    tunerInitialMode: 'affinity',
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
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        homeLocation: action.overrides.lastLocation ?? BASAURI_HOME_LOCATION,
        locationSource: action.overrides.lastLocation ? 'gps' : 'fallback',
        onboardingCompleted: action.overrides.onboardingCompleted,
        selectedSeeds: action.overrides.selectedSeeds,
        onboardingProfile: action.overrides.onboardingProfile,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
        tunerModalVisible: !action.overrides.onboardingCompleted,
        overrides: action.overrides,
      };
    }

    case 'SET_ARTIST_STATUS':
    case 'TOGGLE_ARTIST_STATUS': {
      const existing = state.artistsById[action.artistId];
      if (!existing) return state;

      const nextStatus: ArtistStatus =
        action.type === 'TOGGLE_ARTIST_STATUS'
          ? existing.status === action.targetStatus
            ? 'neutral'
            : action.targetStatus
          : action.status;

      if (existing.status === nextStatus) return state;

      const updatedArtist: Artist = { ...existing, status: nextStatus };
      const shouldPersistSnapshot =
        action.artistId.startsWith('a-live-') ||
        Boolean(state.overrides.addedArtists[action.artistId]);

      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        artistStatuses: {
          ...state.overrides.artistStatuses,
          [action.artistId]: nextStatus,
        },
        addedArtists: shouldPersistSnapshot
          ? {
              ...state.overrides.addedArtists,
              [action.artistId]: updatedArtist,
            }
          : state.overrides.addedArtists,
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
      const existing = findArtistByIdOrName(state.artistsById, action.artist);
      const targetId = existing ? existing.id : action.artist.id;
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
          [targetId]: mergedArtist.status,
        },
        addedArtists: existing
          ? state.overrides.addedArtists
          : {
              ...state.overrides.addedArtists,
              [targetId]: mergedArtist,
            },
      };

      return {
        ...state,
        artistsById: {
          ...state.artistsById,
          [targetId]: mergedArtist,
        },
        overrides,
      };
    }

    case 'UPSERT_NORMALIZED_SEEDS': {
      if (action.artists.length === 0) return state;

      const nextArtistsById = { ...state.artistsById };
      const nextStatuses = { ...state.overrides.artistStatuses };
      const nextAdded = { ...state.overrides.addedArtists };

      for (const candidate of action.artists) {
        const existing = findArtistByIdOrName(nextArtistsById, candidate);
        if (existing) {
          if (existing.status === 'neutral') {
            nextArtistsById[existing.id] = {
              ...existing,
              status: 'love',
              tags: existing.tags.length > 0 ? existing.tags : candidate.tags,
            };
            nextStatuses[existing.id] = 'love';
          }
        } else {
          const newArtist: Artist = { ...candidate, status: 'love' };
          nextArtistsById[newArtist.id] = newArtist;
          nextStatuses[newArtist.id] = 'love';
          nextAdded[newArtist.id] = newArtist;
        }
      }

      return {
        ...state,
        artistsById: nextArtistsById,
        overrides: {
          ...state.overrides,
          artistStatuses: nextStatuses,
          addedArtists: nextAdded,
        },
      };
    }

    case 'SET_EVENT_INTENT':
    case 'TOGGLE_EVENT_INTENT': {
      const existing = state.eventsById[action.eventId];
      if (!existing) return state;

      const nextIntent: EventIntent | undefined =
        action.type === 'TOGGLE_EVENT_INTENT'
          ? existing.intent === action.intent
            ? undefined
            : action.intent
          : action.intent;

      if (existing.intent === nextIntent) return state;

      // Never mutate artistsById here: passing an event must not penalize the artist.
      const updatedEvent: Event = {
        ...existing,
        intent: nextIntent,
      };

      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        eventIntents: {
          ...state.overrides.eventIntents,
          [action.eventId]: nextIntent ?? null,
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

    case 'SET_ONBOARDING_PROFILE': {
      const derivedSeeds = [
        ...action.profile.selectedVibes,
        ...action.profile.favoriteArtists
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ];
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        onboardingProfile: action.profile,
        selectedSeeds: derivedSeeds,
      };
      return {
        ...state,
        onboardingProfile: action.profile,
        selectedSeeds: derivedSeeds,
        overrides,
      };
    }

    case 'TOGGLE_DISLIKED_STYLE_TAG': {
      const normalizedTarget = normalizeTag(action.tag);
      if (!normalizedTarget) return state;

      const currentParts = state.onboardingProfile.dislikedStyles
        .split(/[,;\n]+/)
        .map((part) => part.trim())
        .filter(Boolean);

      const exists = currentParts.some(
        (part) => normalizeTag(part) === normalizedTarget
      );
      const nextParts = exists
        ? currentParts.filter((part) => normalizeTag(part) !== normalizedTarget)
        : [...currentParts, normalizedTarget];

      const nextProfile: OnboardingProfile = {
        ...state.onboardingProfile,
        dislikedStyles: nextParts.join(', '),
      };

      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        onboardingProfile: nextProfile,
      };

      return {
        ...state,
        onboardingProfile: nextProfile,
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
        tunerInitialMode: action.mode ?? state.tunerInitialMode,
      };

    case 'REFRESH_FEED': {
      const merged = mergeSeedWithOverrides(action.bundle, state.overrides);
      return {
        ...state,
        ...merged,
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
      };
    }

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

    case 'SET_LOCATION_LOADING':
      if (state.locationLoading === action.loading) return state;
      return {
        ...state,
        locationLoading: action.loading,
      };

    case 'SET_HOME_LOCATION': {
      const isSameLocation =
        state.locationSource === action.source &&
        state.homeLocation.city === action.location.city &&
        Math.abs(state.homeLocation.lat - action.location.lat) < 0.005 &&
        Math.abs(state.homeLocation.lng - action.location.lng) < 0.005;

      if (isSameLocation) {
        return state.locationLoading
          ? { ...state, locationLoading: false }
          : state;
      }

      const overrides: PersistedUserOverrides =
        action.source === 'gps'
          ? {
              ...state.overrides,
              lastLocation: action.location,
            }
          : state.overrides;
      return {
        ...state,
        homeLocation: action.location,
        locationSource: action.source,
        locationLoading: false,
        overrides,
      };
    }

    case 'RESET_OVERRIDES': {
      const empty = createEmptyOverrides();
      const merged = mergeSeedWithOverrides(action.bundle, empty);
      return {
        ...state,
        ...merged,
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        onboardingCompleted: false,
        selectedSeeds: empty.selectedSeeds,
        onboardingProfile: empty.onboardingProfile,
        tunerRoundIndex: 0,
        tunerModalVisible: action.reopenOnboarding,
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
  toggleArtistStatus: (
    artistId: string,
    targetStatus: Exclude<ArtistStatus, 'neutral'>
  ) => void;
  rateTunerArtist: (artist: Artist, status: ArtistStatus) => void;
  saveNormalizedSeedArtists: (artists: Artist[]) => void;
  toggleEventIntent: (eventId: string, intent: EventIntent) => void;
  toggleFollowVenue: (venueId: string) => void;
  setOnboardingProfile: (profile: OnboardingProfile) => void;
  toggleDislikedStyleTag: (tag: string) => void;
  setTunerRoundIndex: (roundIndex: number) => void;
  openTuner: (mode?: TunerMode) => void;
  closeTuner: () => void;
  completeOnboarding: () => void;
  refreshLocation: () => Promise<void>;
  refreshFeed: () => Promise<void>;
  resetUserOverrides: (options?: { reopenOnboarding?: boolean }) => Promise<void>;
}

const AppStateContext = createContext<AppContextValue | null>(null);

function normalizePersistedIntent(raw: unknown): EventIntent | null {
  if (raw === 'interested' || raw === 'going' || raw === 'would_go') {
    return 'interested';
  }
  if (raw === 'passed') {
    return 'passed';
  }
  if (raw === 'attended') {
    return 'attended';
  }
  return null;
}

function hydrateOverridesPayload(
  parsed: Partial<PersistedUserOverrides> & {
    eventIntents?: Record<string, unknown>;
  }
): PersistedUserOverrides {
  const base = createEmptyOverrides();
  const migratedIntents: Record<string, EventIntent | null> = {};
  if (parsed.eventIntents && typeof parsed.eventIntents === 'object') {
    for (const [eventId, rawIntent] of Object.entries(parsed.eventIntents)) {
      migratedIntents[eventId] = normalizePersistedIntent(rawIntent);
    }
  }

  return {
    schemaVersion: OVERRIDES_SCHEMA_VERSION,
    artistStatuses: parsed.artistStatuses ?? base.artistStatuses,
    addedArtists: parsed.addedArtists ?? base.addedArtists,
    eventIntents: migratedIntents,
    followedVenues: parsed.followedVenues ?? base.followedVenues,
    onboardingCompleted: Boolean(parsed.onboardingCompleted),
    selectedSeeds: Array.isArray(parsed.selectedSeeds)
      ? parsed.selectedSeeds
      : base.selectedSeeds,
    onboardingProfile: {
      ...base.onboardingProfile,
      ...(parsed.onboardingProfile ?? {}),
      selectedVibes: Array.isArray(parsed.onboardingProfile?.selectedVibes)
        ? parsed.onboardingProfile.selectedVibes
        : base.onboardingProfile.selectedVibes,
    },
    tunerRoundIndex:
      typeof parsed.tunerRoundIndex === 'number' ? parsed.tunerRoundIndex : 0,
    lastLocation:
      parsed.lastLocation &&
      typeof parsed.lastLocation.lat === 'number' &&
      typeof parsed.lastLocation.lng === 'number'
        ? parsed.lastLocation
        : undefined,
  };
}

async function loadPersistedOverrides(): Promise<PersistedUserOverrides> {
  try {
    const rawV3 = await AsyncStorage.getItem(STORAGE_KEY);
    if (rawV3) {
      const parsed = JSON.parse(rawV3) as Partial<PersistedUserOverrides>;
      if (parsed.schemaVersion === OVERRIDES_SCHEMA_VERSION) {
        return hydrateOverridesPayload(parsed);
      }
    }

    // Seamless migration from v2 (`going` / `would_go` -> `interested`)
    const rawV2 = await AsyncStorage.getItem(LEGACY_STORAGE_KEY_V2);
    if (rawV2) {
      const parsedV2 = JSON.parse(rawV2) as Partial<PersistedUserOverrides>;
      return hydrateOverridesPayload(parsedV2);
    }

    return createEmptyOverrides();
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
  const lastFeedRefreshAtRef = useRef<number>(Date.now());
  const stateRef = useRef<AppState>(state);
  stateRef.current = state;
  const homeLocationRef = useRef<UserLocation>(state.homeLocation);
  const locationSourceRef = useRef<'gps' | 'fallback'>(state.locationSource);
  homeLocationRef.current = state.homeLocation;
  locationSourceRef.current = state.locationSource;

  useEffect(() => {
    hydrateFeedbackPreferences();
  }, []);

  const refreshFeed = useCallback(async () => {
    try {
      const feed = await adapters.eventsRepository.getFeed();
      lastFeedRefreshAtRef.current = Date.now();
      if (!lastBundleRef.current) return;
      if (
        lastBundleRef.current.feed.generatedAt === feed.generatedAt &&
        lastBundleRef.current.feed.events.length === feed.events.length
      ) {
        return;
      }
      const nextBundle: RawSeedBundle = {
        ...lastBundleRef.current,
        feed,
      };
      lastBundleRef.current = nextBundle;
      dispatch({ type: 'REFRESH_FEED', bundle: nextBundle });
    } catch {
      // Non-fatal: keep current cached feed
    }
  }, [adapters.eventsRepository]);

  useEffect(() => {
    let active = true;
    async function hydrate() {
      const [seedArtists, seedOptions, cachedFeed, overrides] =
        await Promise.all([
          adapters.artistSeedProvider.getSeedArtists(),
          adapters.artistSeedProvider.getOnboardingSeedOptions(),
          adapters.eventsRepository.getCachedFeed
            ? adapters.eventsRepository.getCachedFeed().catch(() => null)
            : Promise.resolve(null),
          loadPersistedOverrides(),
        ]);

      if (!active) return;

      // Instant startup when offline cache exists; revalidate via ETag in background
      if (cachedFeed) {
        const bundle: RawSeedBundle = {
          seedArtists,
          seedOptions,
          feed: cachedFeed,
        };
        lastBundleRef.current = bundle;
        dispatch({ type: 'HYDRATE', bundle, overrides });
        void refreshFeed();
        return;
      }

      const feed = await adapters.eventsRepository.getFeed();
      if (!active) return;
      lastFeedRefreshAtRef.current = Date.now();
      const bundle: RawSeedBundle = {
        seedArtists,
        seedOptions,
        feed,
      };
      lastBundleRef.current = bundle;
      dispatch({ type: 'HYDRATE', bundle, overrides });
    }
    hydrate();
    return () => {
      active = false;
    };
  }, [adapters, refreshFeed]);

  // Debounced persistence of user overrides (flushed immediately on background/unmount)
  const pendingOverridesRef = useRef<PersistedUserOverrides | null>(null);
  const persistTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastPersistedOverridesRef = useRef<PersistedUserOverrides | null>(null);

  const flushPersistedOverrides = useCallback(() => {
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
      persistTimerRef.current = null;
    }
    const pending = pendingOverridesRef.current;
    if (!pending) return;
    pendingOverridesRef.current = null;
    lastPersistedOverridesRef.current = pending;
    AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(pending)).catch(() => {
      // Non-fatal in memory-only / restricted storage environments
    });
  }, []);

  useEffect(() => {
    if (!state.ready) return;
    // Skip redundant write immediately after initial hydration
    if (lastPersistedOverridesRef.current === null) {
      lastPersistedOverridesRef.current = state.overrides;
      return;
    }
    if (lastPersistedOverridesRef.current === state.overrides) {
      return;
    }
    pendingOverridesRef.current = state.overrides;
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = setTimeout(flushPersistedOverrides, 500);
  }, [state.ready, state.overrides, flushPersistedOverrides]);

  useEffect(() => {
    return () => {
      flushPersistedOverrides();
    };
  }, [flushPersistedOverrides]);

  const setArtistStatus = useCallback((artistId: string, status: ArtistStatus) => {
    const prev = stateRef.current.artistsById[artistId]?.status;
    if (prev !== status) {
      if (status === 'love') {
        triggerInteractionFeedback('love', { countTowardsStreak: true });
      } else if (status === 'like') {
        triggerInteractionFeedback('like', { countTowardsStreak: true });
      } else if (status === 'muted') {
        triggerInteractionFeedback('dismiss', { countTowardsStreak: true });
      } else {
        triggerInteractionFeedback('untoggle');
      }
    }
    dispatch({ type: 'SET_ARTIST_STATUS', artistId, status });
  }, []);

  const toggleArtistStatus = useCallback(
    (artistId: string, targetStatus: Exclude<ArtistStatus, 'neutral'>) => {
      const prev = stateRef.current.artistsById[artistId]?.status;
      const next: ArtistStatus = prev === targetStatus ? 'neutral' : targetStatus;
      if (next === 'love') {
        triggerInteractionFeedback('love', { countTowardsStreak: true });
      } else if (next === 'like') {
        triggerInteractionFeedback('like', { countTowardsStreak: true });
      } else if (next === 'muted') {
        triggerInteractionFeedback('dismiss', { countTowardsStreak: true });
      } else {
        triggerInteractionFeedback('untoggle');
      }
      dispatch({ type: 'TOGGLE_ARTIST_STATUS', artistId, targetStatus });
    },
    []
  );

  const rateTunerArtist = useCallback((artist: Artist, status: ArtistStatus) => {
    if (status === 'love') {
      triggerInteractionFeedback('love', { countTowardsStreak: true });
    } else if (status === 'like') {
      triggerInteractionFeedback('like', { countTowardsStreak: true });
    } else if (status === 'muted') {
      triggerInteractionFeedback('dismiss', { countTowardsStreak: true });
    } else {
      triggerInteractionFeedback('untoggle');
    }
    dispatch({
      type: 'UPSERT_ARTIST',
      artist: { ...artist, status },
    });
  }, []);

  const saveNormalizedSeedArtists = useCallback((artists: Artist[]) => {
    dispatch({ type: 'UPSERT_NORMALIZED_SEEDS', artists });
  }, []);

  const toggleEventIntent = useCallback(
    (eventId: string, intent: EventIntent) => {
      const prev = stateRef.current.eventsById[eventId]?.intent;
      const next = prev === intent ? undefined : intent;
      if (next === 'interested' || next === 'attended') {
        triggerInteractionFeedback('cuadra', { countTowardsStreak: true });
      } else if (next === 'passed') {
        triggerInteractionFeedback('dismiss');
      } else {
        triggerInteractionFeedback('untoggle');
      }
      dispatch({ type: 'TOGGLE_EVENT_INTENT', eventId, intent });
    },
    []
  );

  const toggleFollowVenue = useCallback((venueId: string) => {
    const prevFollowed = stateRef.current.venuesById[venueId]?.followed;
    triggerInteractionFeedback(prevFollowed ? 'untoggle' : 'follow');
    dispatch({ type: 'TOGGLE_FOLLOW_VENUE', venueId });
  }, []);

  // Celebrate discreetly when user crosses a Radar calibration level threshold
  const lastKnownRadarLevelRef = useRef<number | null>(null);
  useEffect(() => {
    if (!state.ready) return;
    const info = computeRadarLevel({
      artistsById: state.artistsById,
      eventsById: state.eventsById,
      venuesById: state.venuesById,
    });
    if (lastKnownRadarLevelRef.current === null) {
      lastKnownRadarLevelRef.current = info.level;
      return;
    }
    if (info.level > lastKnownRadarLevelRef.current) {
      lastKnownRadarLevelRef.current = info.level;
      triggerLevelUpCelebration(info.level, info.title);
    } else if (info.level < lastKnownRadarLevelRef.current) {
      lastKnownRadarLevelRef.current = info.level;
    }
  }, [
    state.ready,
    state.overrides.artistStatuses,
    state.overrides.eventIntents,
    state.overrides.followedVenues,
  ]);

  const setOnboardingProfile = useCallback((profile: OnboardingProfile) => {
    dispatch({ type: 'SET_ONBOARDING_PROFILE', profile });
  }, []);

  const toggleDislikedStyleTag = useCallback((tag: string) => {
    dispatch({ type: 'TOGGLE_DISLIKED_STYLE_TAG', tag });
  }, []);

  const setTunerRoundIndex = useCallback((roundIndex: number) => {
    dispatch({ type: 'SET_TUNER_ROUND', roundIndex });
  }, []);

  const openTuner = useCallback((mode?: TunerMode) => {
    dispatch({
      type: 'SET_TUNER_VISIBLE',
      visible: true,
      mode: mode ?? 'affinity',
    });
  }, []);

  const closeTuner = useCallback(() => {
    dispatch({ type: 'SET_TUNER_VISIBLE', visible: false });
  }, []);

  // Flush pending storage writes on background, and auto-refresh daily feed after > 30 minutes
  useEffect(() => {
    if (!state.ready) return;
    const subscription = RNAppState.addEventListener('change', (nextAppState) => {
      if (nextAppState !== 'active') {
        flushPersistedOverrides();
        return;
      }
      const elapsedMs = Date.now() - lastFeedRefreshAtRef.current;
      if (elapsedMs > 30 * 60_000) {
        void refreshFeed();
      }
    });
    return () => {
      subscription.remove();
    };
  }, [state.ready, refreshFeed, flushPersistedOverrides]);

  const refreshLocationInternal = useCallback(async (silent: boolean) => {
    if (!silent) {
      dispatch({ type: 'SET_LOCATION_LOADING', loading: true });
    }
    const previousLocation =
      locationSourceRef.current === 'gps' ? homeLocationRef.current : undefined;
    const result = await detectUserLocation(
      BASAURI_HOME_LOCATION,
      previousLocation
    );
    dispatch({
      type: 'SET_HOME_LOCATION',
      location: result.location,
      source: result.source,
    });
  }, []);

  const refreshLocation = useCallback(
    () => refreshLocationInternal(false),
    [refreshLocationInternal]
  );

  // Refresh device location once silently after hydration
  const locationRequestedRef = useRef(false);
  useEffect(() => {
    if (!state.ready || locationRequestedRef.current) return;
    locationRequestedRef.current = true;
    void refreshLocationInternal(true);
  }, [state.ready, refreshLocationInternal]);

  const completeOnboarding = useCallback(() => {
    dispatch({ type: 'COMPLETE_ONBOARDING' });
  }, []);

  const resetUserOverrides = useCallback(
    async (options?: { reopenOnboarding?: boolean }) => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingOverridesRef.current = null;
      await Promise.all([
        AsyncStorage.removeItem(STORAGE_KEY).catch(() => {}),
        AsyncStorage.removeItem(LEGACY_STORAGE_KEY_V2).catch(() => {}),
      ]);
      if (lastBundleRef.current) {
        dispatch({
          type: 'RESET_OVERRIDES',
          bundle: lastBundleRef.current,
          reopenOnboarding: options?.reopenOnboarding ?? true,
        });
      }
    },
    []
  );

  const value = useMemo<AppContextValue>(
    () => ({
      state,
      adapters,
      setArtistStatus,
      toggleArtistStatus,
      rateTunerArtist,
      saveNormalizedSeedArtists,
      toggleEventIntent,
      toggleFollowVenue,
      setOnboardingProfile,
      toggleDislikedStyleTag,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      refreshLocation,
      refreshFeed,
      resetUserOverrides,
    }),
    [
      state,
      adapters,
      setArtistStatus,
      toggleArtistStatus,
      rateTunerArtist,
      saveNormalizedSeedArtists,
      toggleEventIntent,
      toggleFollowVenue,
      setOnboardingProfile,
      toggleDislikedStyleTag,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      refreshLocation,
      refreshFeed,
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
