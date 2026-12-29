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
import {
  areArtistNamesTypoVariants,
  buildArtistCanonicalMap,
  canonicalArtistKey,
  type ArtistNameObservation,
} from '../adapters/shared/artistCanonicalization';
import { getBundledPastFestivalsArchive } from '../data/pastFestivals';
import {
  applyRadarPreferencesToWeights,
  DEFAULT_RADAR_PREFERENCES,
  DEFAULT_SCORING_WEIGHTS,
  normalizeArtistGraphKey,
  normalizeTag,
} from '../scoring';
import {
  fetchDeezerSimilarForArtist,
  loadLocalSimilarCache,
  saveLocalSimilarCache,
} from '../utils/deezerSimilar';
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
  ProfileSlot,
  RadarPreferences,
  ScoringWeights,
  TunerLaunchMode,
  TunerMode,
  TunerSeedOption,
  UserLocation,
  Venue,
} from '../types';

const STORAGE_KEY = 'radar-conciertos:user-overrides:v3';
const LEGACY_STORAGE_KEY_V2 = 'radar-conciertos:user-overrides:v2';
const SANDBOX_STORAGE_KEY = 'radar-conciertos:user-overrides:sandbox:v1';
const ACTIVE_PROFILE_SLOT_KEY = 'radar-conciertos:active-profile-slot:v1';
const OVERRIDES_SCHEMA_VERSION = 3;

function getStorageKeyForSlot(slot: ProfileSlot): string {
  return slot === 'sandbox' ? SANDBOX_STORAGE_KEY : STORAGE_KEY;
}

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
    onboardingCompleted: false,
    selectedSeeds: [],
    onboardingProfile: createEmptyOnboardingProfile(),
    tunerRoundIndex: 0,
    radarPreferences: { ...DEFAULT_RADAR_PREFERENCES },
    radarTourSeen: false,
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
  const all = Object.values(artistsById);
  const exact = all.find(
    (existing) => normalizeArtistName(existing.name) === target
  );
  if (exact) return exact;

  const targetKey = canonicalArtistKey(candidate.name!);
  if (!targetKey) return undefined;
  const canonicalMatch = all.find(
    (existing) => canonicalArtistKey(existing.name) === targetKey
  );
  if (canonicalMatch) return canonicalMatch;

  return all.find((existing) =>
    areArtistNamesTypoVariants(existing.name, candidate.name!)
  );
}

const ARTIST_STATUS_PRECEDENCE: Record<ArtistStatus, number> = {
  love: 3,
  like: 2,
  muted: 1,
  neutral: 0,
};

function mergeArtistStatus(a: ArtistStatus, b?: ArtistStatus): ArtistStatus {
  if (!b) return a;
  return ARTIST_STATUS_PRECEDENCE[b] > ARTIST_STATUS_PRECEDENCE[a] ? b : a;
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
  activeProfileSlot: ProfileSlot;
  radarPreferences: RadarPreferences;
  scoringWeights: ScoringWeights;
  onboardingCompleted: boolean;
  radarTourSeen: boolean;
  selectedSeeds: string[];
  onboardingProfile: OnboardingProfile;
  tunerRoundIndex: number;
  tunerInitialMode: TunerLaunchMode;
  tunerModalVisible: boolean;
  overrides: PersistedUserOverrides;
}

function mergeSeedWithOverrides(
  bundle: RawSeedBundle,
  overrides: PersistedUserOverrides
): Pick<AppState, 'artistsById' | 'venuesById' | 'eventsById'> {
  const archiveBundle = getBundledPastFestivalsArchive();
  const artistsById: Record<string, Artist> = {};
  const artistsByCanonKey = new Map<string, Artist>();
  const artistIdAlias = new Map<string, string>();

  // Build unified canonical artist map across seed, live feed, past archive, and user overrides
  const observations: ArtistNameObservation[] = [];
  for (const artist of bundle.seedArtists) {
    if (artist.name.trim()) {
      observations.push({ name: artist.name, weight: 5, preferred: true });
    }
  }
  for (const artist of bundle.feed.artists) {
    if (artist.name.trim()) {
      observations.push({ name: artist.name, weight: 3 });
    }
  }
  for (const artist of archiveBundle.artists) {
    if (artist.name.trim()) {
      observations.push({ name: artist.name, weight: 1 });
    }
  }
  for (const added of Object.values(overrides.addedArtists)) {
    if (added?.name?.trim()) {
      observations.push({ name: added.name, weight: 1 });
    }
  }
  const seenFeedArtistIds = new Set(bundle.feed.artists.map((a) => a.id));
  for (const event of bundle.feed.events) {
    for (const entry of event.lineup) {
      if (entry.artistName?.trim() && !seenFeedArtistIds.has(entry.artistId)) {
        observations.push({ name: entry.artistName, weight: 1 });
      }
    }
  }

  const canonMap = buildArtistCanonicalMap(observations);
  const resolveCanonKey = (name?: string): string => {
    if (!name) return '';
    const rawKey = canonicalArtistKey(name);
    if (!rawKey) return normalizeArtistName(name);
    return canonMap.keyToCanonicalKey.get(rawKey) ?? rawKey;
  };

  const registerArtist = (artist: Artist) => {
    artistsById[artist.id] = artist;
    artistIdAlias.set(artist.id, artist.id);
    const canonKey = resolveCanonKey(artist.name);
    if (canonKey && !artistsByCanonKey.has(canonKey)) {
      artistsByCanonKey.set(canonKey, artist);
    }
  };

  for (const artist of [
    ...bundle.seedArtists,
    ...bundle.feed.artists,
    ...archiveBundle.artists,
  ]) {
    const canonKey = resolveCanonKey(artist.name);
    const aliasedId = artistIdAlias.get(artist.id);
    const existing =
      (aliasedId ? artistsById[aliasedId] : undefined) ??
      artistsById[artist.id] ??
      (canonKey ? artistsByCanonKey.get(canonKey) : undefined);

    const statusOverride = mergeArtistStatus(
      overrides.artistStatuses[existing?.id ?? artist.id] ?? 'neutral',
      overrides.artistStatuses[artist.id]
    );
    const effectiveOverride =
      overrides.artistStatuses[existing?.id ?? artist.id] !== undefined ||
      overrides.artistStatuses[artist.id] !== undefined
        ? statusOverride
        : undefined;

    if (existing) {
      const canonicalDisplayName =
        (canonKey && canonMap.canonicalNameByKey.get(canonKey)) || existing.name;
      const merged: Artist = {
        ...existing,
        name: existing.id.startsWith('a-live-')
          ? canonicalDisplayName
          : existing.name,
        tags: mergeArtistTags(existing.tags, artist.tags),
        bio: existing.bio ?? artist.bio,
        externalIds:
          existing.externalIds || artist.externalIds
            ? { ...(artist.externalIds ?? {}), ...(existing.externalIds ?? {}) }
            : undefined,
        similarArtists:
          existing.similarArtists && existing.similarArtists.length > 0
            ? existing.similarArtists
            : artist.similarArtists,
        status: effectiveOverride ?? mergeArtistStatus(existing.status, artist.status),
      };
      artistsById[existing.id] = merged;
      artistIdAlias.set(artist.id, existing.id);
      if (canonKey) artistsByCanonKey.set(canonKey, merged);
      continue;
    }

    const canonicalDisplayName =
      artist.id.startsWith('a-live-') && canonKey
        ? canonMap.canonicalNameByKey.get(canonKey) ?? artist.name
        : artist.name;
    registerArtist({
      ...artist,
      name: canonicalDisplayName,
      tags: [...artist.tags],
      status: effectiveOverride ?? artist.status,
    });
  }

  for (const [id, addedArtist] of Object.entries(overrides.addedArtists)) {
    const canonKey = resolveCanonKey(addedArtist.name);
    const aliasedId = artistIdAlias.get(addedArtist.id) ?? artistIdAlias.get(id);
    const existing =
      (aliasedId ? artistsById[aliasedId] : undefined) ??
      artistsById[addedArtist.id] ??
      (canonKey ? artistsByCanonKey.get(canonKey) : undefined);

    const statusOverride =
      overrides.artistStatuses[id] ?? overrides.artistStatuses[addedArtist.id];

    if (existing) {
      // Carry over user rating/tags if the user previously rated a typo/variant spelling
      const nextStatus = mergeArtistStatus(
        existing.status,
        statusOverride ?? addedArtist.status
      );
      const updated: Artist = {
        ...existing,
        tags: mergeArtistTags(existing.tags, addedArtist.tags),
        similarArtists:
          existing.similarArtists && existing.similarArtists.length > 0
            ? existing.similarArtists
            : addedArtist.similarArtists,
        status: nextStatus,
      };
      artistsById[existing.id] = updated;
      artistIdAlias.set(id, existing.id);
      artistIdAlias.set(addedArtist.id, existing.id);
      if (canonKey) artistsByCanonKey.set(canonKey, updated);
    } else {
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
    venuesById[venue.id] = {
      ...venue,
      followed: false,
    };
  }

  const eventsById: Record<string, Event> = {};
  for (const event of [...bundle.feed.events, ...archiveBundle.events]) {
    if (eventsById[event.id]) continue;
    // Ensure dynamically discovered live venues exist in venuesById
    if (!venuesById[event.venueId] && event.venueName) {
      venuesById[event.venueId] = {
        id: event.venueId,
        name: event.venueName,
        city: event.municipality || BASAURI_HOME_LOCATION.city,
        country: 'España',
        lat: event.venueLat ?? BASAURI_HOME_LOCATION.lat,
        lng: event.venueLng ?? BASAURI_HOME_LOCATION.lng,
        followed: false,
      };
    }

    // Resolve every artist in event.lineup against rated/catalog artists by ID or canonical name
    const resolvedLineup: EventLineupEntry[] = [];
    const seenInEvent = new Set<string>();

    for (const entry of event.lineup) {
      let resolvedArtistId = artistIdAlias.get(entry.artistId) ?? entry.artistId;
      let existing = resolvedArtistId ? artistsById[resolvedArtistId] : undefined;
      if (!existing && entry.artistName) {
        const canonKey = resolveCanonKey(entry.artistName);
        if (canonKey) existing = artistsByCanonKey.get(canonKey);
      }

      if (existing) {
        resolvedArtistId = existing.id;
      } else if (entry.artistName) {
        const canonKey = resolveCanonKey(entry.artistName);
        const canonicalName =
          (canonKey && canonMap.canonicalNameByKey.get(canonKey)) || entry.artistName;
        const statusOverride = overrides.artistStatuses[resolvedArtistId];
        registerArtist({
          id: resolvedArtistId,
          name: canonicalName,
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
          const canonKey = resolveCanonKey(updated.name);
          if (canonKey) artistsByCanonKey.set(canonKey, updated);
        }
      }

      const dedupKey = `${resolvedArtistId}::${entry.day ?? ''}`;
      if (seenInEvent.has(dedupKey)) continue;
      seenInEvent.add(dedupKey);

      const resolvedArtist = artistsById[resolvedArtistId];
      resolvedLineup.push({
        ...entry,
        artistId: resolvedArtistId,
        artistName: resolvedArtist?.name ?? entry.artistName,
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
      slot: ProfileSlot;
    }
  | {
      type: 'SWITCH_PROFILE_SLOT';
      bundle: RawSeedBundle;
      overrides: PersistedUserOverrides;
      slot: ProfileSlot;
      openOnboardingIfEmpty?: boolean;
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
  | { type: 'SET_EVENT_INTENT'; eventId: string; intent: EventIntent | undefined }
  | { type: 'TOGGLE_EVENT_INTENT'; eventId: string; intent: EventIntent }
  | { type: 'SET_ONBOARDING_PROFILE'; profile: OnboardingProfile }
  | { type: 'TOGGLE_DISLIKED_STYLE_TAG'; tag: string }
  | { type: 'SET_TUNER_ROUND'; roundIndex: number }
  | { type: 'SET_TUNER_VISIBLE'; visible: boolean; mode?: TunerLaunchMode }
  | { type: 'REFRESH_FEED'; bundle: RawSeedBundle }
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
    activeProfileSlot: 'main',
    radarPreferences: { ...DEFAULT_RADAR_PREFERENCES },
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
    onboardingCompleted: false,
    radarTourSeen: false,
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
      const prefs: RadarPreferences = {
        ...DEFAULT_RADAR_PREFERENCES,
        ...(action.overrides.radarPreferences ?? {}),
      };
      return {
        ...state,
        ready: true,
        ...merged,
        activeProfileSlot: action.slot,
        radarPreferences: prefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          prefs
        ),
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        homeLocation: action.overrides.lastLocation ?? BASAURI_HOME_LOCATION,
        locationSource: action.overrides.lastLocation ? 'gps' : 'fallback',
        onboardingCompleted: action.overrides.onboardingCompleted,
        radarTourSeen: Boolean(action.overrides.radarTourSeen),
        selectedSeeds: action.overrides.selectedSeeds,
        onboardingProfile: action.overrides.onboardingProfile,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
        tunerModalVisible: !action.overrides.onboardingCompleted,
        overrides: action.overrides,
      };
    }

    case 'SWITCH_PROFILE_SLOT': {
      const merged = mergeSeedWithOverrides(action.bundle, action.overrides);
      const prefs: RadarPreferences = {
        ...DEFAULT_RADAR_PREFERENCES,
        ...(action.overrides.radarPreferences ?? {}),
      };
      const shouldOpenOnboarding = Boolean(
        action.openOnboardingIfEmpty && !action.overrides.onboardingCompleted
      );
      return {
        ...state,
        ...merged,
        activeProfileSlot: action.slot,
        radarPreferences: prefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          prefs
        ),
        onboardingCompleted: action.overrides.onboardingCompleted,
        radarTourSeen: Boolean(action.overrides.radarTourSeen),
        selectedSeeds: action.overrides.selectedSeeds,
        onboardingProfile: action.overrides.onboardingProfile,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
        tunerModalVisible: shouldOpenOnboarding,
        overrides: action.overrides,
      };
    }

    case 'SET_RADAR_PREFERENCES': {
      const nextPrefs: RadarPreferences = {
        ...state.radarPreferences,
        ...action.patch,
      };
      return {
        ...state,
        radarPreferences: nextPrefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          nextPrefs
        ),
        overrides: {
          ...state.overrides,
          radarPreferences: nextPrefs,
        },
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

    case 'MERGE_SIMILAR_ARTISTS': {
      let changed = false;
      const nextArtistsById = { ...state.artistsById };
      for (const [id, artist] of Object.entries(state.artistsById)) {
        if (artist.similarArtists && artist.similarArtists.length > 0) continue;
        const key = normalizeArtistGraphKey(artist.name);
        const incoming = key ? action.byKey[key] : undefined;
        if (incoming && incoming.length > 0) {
          nextArtistsById[id] = {
            ...artist,
            similarArtists: incoming,
          };
          changed = true;
        }
      }
      if (!changed) return state;
      return {
        ...state,
        artistsById: nextArtistsById,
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

    case 'MARK_RADAR_TOUR_SEEN': {
      if (state.radarTourSeen) return state;
      const overrides: PersistedUserOverrides = {
        ...state.overrides,
        radarTourSeen: true,
      };
      return {
        ...state,
        radarTourSeen: true,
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
        radarTourSeen: false,
        selectedSeeds: empty.selectedSeeds,
        onboardingProfile: empty.onboardingProfile,
        tunerRoundIndex: 0,
        radarPreferences: { ...DEFAULT_RADAR_PREFERENCES },
        scoringWeights: DEFAULT_SCORING_WEIGHTS,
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
  setOnboardingProfile: (profile: OnboardingProfile) => void;
  setRadarPreferences: (patch: Partial<RadarPreferences>) => void;
  switchProfileSlot: (
    slot: ProfileSlot,
    options?: { openOnboardingIfEmpty?: boolean }
  ) => Promise<void>;
  toggleDislikedStyleTag: (tag: string) => void;
  setTunerRoundIndex: (roundIndex: number) => void;
  openTuner: (mode?: TunerLaunchMode) => void;
  closeTuner: () => void;
  completeOnboarding: () => void;
  markRadarTourSeen: () => void;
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
    radarPreferences: parsed.radarPreferences
      ? {
          ...DEFAULT_RADAR_PREFERENCES,
          ...parsed.radarPreferences,
        }
      : { ...DEFAULT_RADAR_PREFERENCES },
    // Existing already-onboarded profiles skip the first-time tour; fresh profiles see it after onboarding
    radarTourSeen:
      typeof parsed.radarTourSeen === 'boolean'
        ? parsed.radarTourSeen
        : Boolean(parsed.onboardingCompleted),
  };
}

async function loadActiveProfileSlot(): Promise<ProfileSlot> {
  try {
    const raw = await AsyncStorage.getItem(ACTIVE_PROFILE_SLOT_KEY);
    return raw === 'sandbox' ? 'sandbox' : 'main';
  } catch {
    return 'main';
  }
}

async function loadPersistedOverrides(
  slot: ProfileSlot = 'main'
): Promise<PersistedUserOverrides> {
  try {
    const storageKey = getStorageKeyForSlot(slot);
    const rawCurrent = await AsyncStorage.getItem(storageKey);
    if (rawCurrent) {
      const parsed = JSON.parse(rawCurrent) as Partial<PersistedUserOverrides>;
      if (parsed.schemaVersion === OVERRIDES_SCHEMA_VERSION) {
        return hydrateOverridesPayload(parsed);
      }
    }

    // Seamless migration from v2 (`going` / `would_go` -> `interested`) for main slot only
    if (slot === 'main') {
      const rawV2 = await AsyncStorage.getItem(LEGACY_STORAGE_KEY_V2);
      if (rawV2) {
        const parsedV2 = JSON.parse(rawV2) as Partial<PersistedUserOverrides>;
        return hydrateOverridesPayload(parsedV2);
      }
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
      const activeSlot = await loadActiveProfileSlot();
      const [seedArtists, seedOptions, cachedFeed, overrides] =
        await Promise.all([
          adapters.artistSeedProvider.getSeedArtists(),
          adapters.artistSeedProvider.getOnboardingSeedOptions(),
          adapters.eventsRepository.getCachedFeed
            ? adapters.eventsRepository.getCachedFeed().catch(() => null)
            : Promise.resolve(null),
          loadPersistedOverrides(activeSlot),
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
        dispatch({ type: 'HYDRATE', bundle, overrides, slot: activeSlot });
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
      dispatch({ type: 'HYDRATE', bundle, overrides, slot: activeSlot });
    }
    hydrate();
    return () => {
      active = false;
    };
  }, [adapters, refreshFeed]);

  // Debounced persistence of user overrides (flushed immediately on background/unmount/profile switch)
  const pendingOverridesRef = useRef<{
    slot: ProfileSlot;
    overrides: PersistedUserOverrides;
  } | null>(null);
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
    lastPersistedOverridesRef.current = pending.overrides;
    AsyncStorage.setItem(
      getStorageKeyForSlot(pending.slot),
      JSON.stringify(pending.overrides)
    ).catch(() => {
      // Non-fatal in memory-only / restricted storage environments
    });
  }, []);

  useEffect(() => {
    if (!state.ready) return;
    // Skip redundant write immediately after initial hydration / slot switch
    if (lastPersistedOverridesRef.current === null) {
      lastPersistedOverridesRef.current = state.overrides;
      return;
    }
    if (lastPersistedOverridesRef.current === state.overrides) {
      return;
    }
    pendingOverridesRef.current = {
      slot: state.activeProfileSlot,
      overrides: state.overrides,
    };
    if (persistTimerRef.current !== null) {
      clearTimeout(persistTimerRef.current);
    }
    persistTimerRef.current = setTimeout(flushPersistedOverrides, 500);
  }, [
    state.ready,
    state.activeProfileSlot,
    state.overrides,
    flushPersistedOverrides,
  ]);

  useEffect(() => {
    return () => {
      flushPersistedOverrides();
    };
  }, [flushPersistedOverrides]);

  // Background Deezer /related enrichment for user-rated artists (love/like/muted)
  // that don't have `similarArtists` from the feed yet. Runs once for existing rated
  // artists on startup and incrementally whenever the user rates a new artist.
  const similarInFlightRef = useRef<Set<string>>(new Set());
  const similarWorkerRunningRef = useRef(false);
  const similarQueueRef = useRef<Array<{ key: string; name: string }>>([]);

  const ratedMissingSimilarSignature = useMemo(() => {
    if (!state.ready) return '';
    const keys: string[] = [];
    for (const [artistId, status] of Object.entries(
      state.overrides.artistStatuses
    )) {
      if (status !== 'love' && status !== 'like' && status !== 'muted') {
        continue;
      }
      const artist = state.artistsById[artistId];
      if (!artist || (artist.similarArtists && artist.similarArtists.length > 0)) {
        continue;
      }
      const key = normalizeArtistGraphKey(artist.name);
      if (key) keys.push(key);
    }
    keys.sort();
    return keys.join('|');
  }, [state.ready, state.overrides.artistStatuses, state.artistsById]);

  useEffect(() => {
    if (!state.ready) return;
    let cancelled = false;

    async function syncRatedSimilarGraph() {
      const localCache = await loadLocalSimilarCache();
      if (cancelled) return;

      // 1. Immediately apply any already-cached local similarArtists to in-memory state
      const cachedToApply: Record<string, string[]> = {};
      let applyCount = 0;
      const missing: Array<{ key: string; name: string }> = [];
      const seenKeys = new Set<string>();

      for (const artist of Object.values(stateRef.current.artistsById)) {
        const key = normalizeArtistGraphKey(artist.name);
        if (!key) continue;

        if (!artist.similarArtists || artist.similarArtists.length === 0) {
          const hit = localCache[key];
          if (hit && hit.similar.length > 0) {
            cachedToApply[key] = hit.similar;
            applyCount += 1;
            continue;
          }
        } else {
          continue;
        }

        if (
          (artist.status === 'love' ||
            artist.status === 'like' ||
            artist.status === 'muted') &&
          !localCache[key] &&
          !seenKeys.has(key) &&
          !similarInFlightRef.current.has(key)
        ) {
          seenKeys.add(key);
          missing.push({ key, name: artist.name });
        }
      }

      if (applyCount > 0) {
        dispatch({ type: 'MERGE_SIMILAR_ARTISTS', byKey: cachedToApply });
      }

      if (missing.length === 0) return;

      for (const item of missing) {
        similarInFlightRef.current.add(item.key);
        similarQueueRef.current.push(item);
      }

      if (similarWorkerRunningRef.current) return;
      similarWorkerRunningRef.current = true;

      try {
        let pendingBatch: Record<string, string[]> = {};
        let pendingCount = 0;
        let cacheDirty = false;
        let consecutiveFailures = 0;

        while (similarQueueRef.current.length > 0 && !cancelled) {
          const item = similarQueueRef.current.shift()!;
          const result = await fetchDeezerSimilarForArtist(item.name);
          if (cancelled) break;

          if (result === null) {
            // Network/CORS/quota error: allow retry on next app session
            similarInFlightRef.current.delete(item.key);
            consecutiveFailures += 1;
            if (consecutiveFailures >= 4) {
              similarQueueRef.current = [];
              break;
            }
          } else {
            consecutiveFailures = 0;
            localCache[item.key] = {
              similar: result,
              checkedAt: new Date().toISOString(),
            };
            cacheDirty = true;
            if (result.length > 0) {
              pendingBatch[item.key] = result;
              pendingCount += 1;
            }
          }

          if (pendingCount >= 4) {
            dispatch({ type: 'MERGE_SIMILAR_ARTISTS', byKey: pendingBatch });
            pendingBatch = {};
            pendingCount = 0;
          }
          if (cacheDirty && similarQueueRef.current.length % 5 === 0) {
            await saveLocalSimilarCache({ ...localCache });
            cacheDirty = false;
          }

          if (similarQueueRef.current.length > 0) {
            await new Promise((resolve) => setTimeout(resolve, 260));
          }
        }

        if (!cancelled && pendingCount > 0) {
          dispatch({ type: 'MERGE_SIMILAR_ARTISTS', byKey: pendingBatch });
        }
        if (cacheDirty) {
          await saveLocalSimilarCache({ ...localCache });
        }
      } finally {
        similarWorkerRunningRef.current = false;
      }
    }

    void syncRatedSimilarGraph();
    return () => {
      cancelled = true;
    };
  }, [state.ready, state.feedGeneratedAt, ratedMissingSimilarSignature]);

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

  // Celebrate with a trait unlock banner when user crosses a Radar calibration level threshold.
  // Deferred by 40ms so the tap's color/haptic animation renders immediately on the first frame.
  const lastKnownRadarLevelRef = useRef<number | null>(null);
  useEffect(() => {
    if (!state.ready) return;
    const timer = setTimeout(() => {
      const current = stateRef.current;
      const info = computeRadarLevel({
        artistsById: current.artistsById,
        eventsById: current.eventsById,
        venuesById: current.venuesById,
        homeLocation: current.homeLocation,
        dislikedStyles: current.onboardingProfile.dislikedStyles,
      });
      if (lastKnownRadarLevelRef.current === null) {
        lastKnownRadarLevelRef.current = info.level;
        return;
      }
      if (info.level > lastKnownRadarLevelRef.current) {
        lastKnownRadarLevelRef.current = info.level;
        triggerLevelUpCelebration(
          info.level,
          info.title,
          info.latestUnlockedTrait?.summary
        );
      } else if (info.level < lastKnownRadarLevelRef.current) {
        lastKnownRadarLevelRef.current = info.level;
      }
    }, 40);
    return () => {
      clearTimeout(timer);
    };
  }, [
    state.ready,
    state.overrides.artistStatuses,
    state.overrides.eventIntents,
  ]);

  const setOnboardingProfile = useCallback((profile: OnboardingProfile) => {
    dispatch({ type: 'SET_ONBOARDING_PROFILE', profile });
  }, []);

  const setRadarPreferences = useCallback((patch: Partial<RadarPreferences>) => {
    dispatch({ type: 'SET_RADAR_PREFERENCES', patch });
  }, []);

  const switchProfileSlot = useCallback(
    async (
      targetSlot: ProfileSlot,
      options?: { openOnboardingIfEmpty?: boolean }
    ) => {
      if (targetSlot === stateRef.current.activeProfileSlot) return;
      flushPersistedOverrides();
      // Ensure current slot's latest overrides are flushed cleanly before switching
      const currentSlot = stateRef.current.activeProfileSlot;
      const currentOverrides = stateRef.current.overrides;
      await AsyncStorage.setItem(
        getStorageKeyForSlot(currentSlot),
        JSON.stringify(currentOverrides)
      ).catch(() => {});

      const targetOverrides = await loadPersistedOverrides(targetSlot);
      await AsyncStorage.setItem(ACTIVE_PROFILE_SLOT_KEY, targetSlot).catch(
        () => {}
      );

      // Reset change-tracking refs so switching profiles never fires fake toasts or writes
      lastPersistedOverridesRef.current = targetOverrides;
      lastKnownRadarLevelRef.current = null;

      if (lastBundleRef.current) {
        dispatch({
          type: 'SWITCH_PROFILE_SLOT',
          bundle: lastBundleRef.current,
          overrides: targetOverrides,
          slot: targetSlot,
          openOnboardingIfEmpty: options?.openOnboardingIfEmpty ?? true,
        });
      }
    },
    [flushPersistedOverrides]
  );

  const toggleDislikedStyleTag = useCallback((tag: string) => {
    dispatch({ type: 'TOGGLE_DISLIKED_STYLE_TAG', tag });
  }, []);

  const setTunerRoundIndex = useCallback((roundIndex: number) => {
    dispatch({ type: 'SET_TUNER_ROUND', roundIndex });
  }, []);

  const openTuner = useCallback((mode?: TunerLaunchMode) => {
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

  const markRadarTourSeen = useCallback(() => {
    dispatch({ type: 'MARK_RADAR_TOUR_SEEN' });
  }, []);

  const resetUserOverrides = useCallback(
    async (options?: { reopenOnboarding?: boolean }) => {
      if (persistTimerRef.current !== null) {
        clearTimeout(persistTimerRef.current);
        persistTimerRef.current = null;
      }
      pendingOverridesRef.current = null;
      const slot = stateRef.current.activeProfileSlot;
      if (slot === 'sandbox') {
        await AsyncStorage.removeItem(SANDBOX_STORAGE_KEY).catch(() => {});
      } else {
        await Promise.all([
          AsyncStorage.removeItem(STORAGE_KEY).catch(() => {}),
          AsyncStorage.removeItem(LEGACY_STORAGE_KEY_V2).catch(() => {}),
        ]);
      }
      lastKnownRadarLevelRef.current = 0;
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
      setOnboardingProfile,
      setRadarPreferences,
      switchProfileSlot,
      toggleDislikedStyleTag,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      markRadarTourSeen,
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
      setOnboardingProfile,
      setRadarPreferences,
      switchProfileSlot,
      toggleDislikedStyleTag,
      setTunerRoundIndex,
      openTuner,
      closeTuner,
      completeOnboarding,
      markRadarTourSeen,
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
