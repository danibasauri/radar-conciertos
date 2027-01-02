import { canonicalArtistKey } from '../adapters/shared/artistCanonicalization';
import {
  applyRadarPreferencesToWeights,
  DEFAULT_RADAR_PREFERENCES,
  DEFAULT_SCORING_WEIGHTS,
  normalizeArtistGraphKey,
  normalizeTag,
} from '../scoring';
import type {
  Artist,
  ArtistStatus,
  Event,
  EventIntent,
  OnboardingProfile,
  PersistedUserOverrides,
  RadarPreferences,
  TagPreferenceOverride,
} from '../types';
import {
  createEmptyIndices,
  createEmptyOverrides,
  DEFAULT_HOME_LOCATION,
  findArtistByIdOrName,
  mergeSeedWithOverridesAndIndices,
  normalizeArtistName,
  updateIndicesForArtistChange,
  updateIndicesForEventIntentChange,
} from './appCatalogMerge';
import type {
  AppAction,
  AppCatalogSnapshot,
  AppState,
  AppStoreState,
  AppUiSnapshot,
  AppUserSnapshot,
} from './appStoreTypes';
import type { SelectorInput } from './selectors';

function composeFullState(
  ui: AppUiSnapshot,
  catalog: AppCatalogSnapshot,
  user: AppUserSnapshot
): AppState {
  return {
    ready: ui.ready,
    tunerModalVisible: ui.tunerModalVisible,
    tunerInitialMode: ui.tunerInitialMode,
    locationLoading: ui.locationLoading,
    feedStatus: ui.feedStatus,
    artistsById: catalog.artistsById,
    venuesById: catalog.venuesById,
    eventsById: catalog.eventsById,
    feedGeneratedAt: catalog.feedGeneratedAt,
    onboardingSeedOptions: catalog.onboardingSeedOptions,
    activeProfileSlot: user.activeProfileSlot,
    overrides: user.overrides,
    homeLocation: user.homeLocation,
    locationSource: user.locationSource,
    radarPreferences: user.radarPreferences,
    scoringWeights: user.scoringWeights,
    tagOverrides: user.tagOverrides,
    favoriteVenueIds: user.favoriteVenueIds,
    onboardingCompleted: user.onboardingCompleted,
    radarTourSeen: user.radarTourSeen,
    selectedSeeds: user.selectedSeeds,
    onboardingProfile: user.onboardingProfile,
    tunerRoundIndex: user.tunerRoundIndex,
  };
}

function buildScoringInput(
  catalog: AppCatalogSnapshot,
  user: AppUserSnapshot
): SelectorInput {
  return {
    artistsById: catalog.artistsById,
    venuesById: catalog.venuesById,
    eventsById: catalog.eventsById,
    homeLocation: user.homeLocation,
    scoringWeights: user.scoringWeights,
    dislikedStyles: user.onboardingProfile.dislikedStyles,
    tagOverrides: user.tagOverrides,
    favoriteVenueIds: user.favoriteVenueIds,
    activeProfileSlot: user.activeProfileSlot,
    ratedArtistIds: catalog.indices.ratedArtistIds,
    interestedEventIds: catalog.indices.interestedEventIds,
    attendedEventIds: catalog.indices.attendedEventIds,
    passedEventIds: catalog.indices.passedEventIds,
    catalogVersion: catalog.indices.catalogVersion,
  };
}

function commitSlices(
  prev: AppStoreState,
  nextUi: AppUiSnapshot,
  nextCatalog: AppCatalogSnapshot,
  nextUser: AppUserSnapshot
): AppStoreState {
  if (
    nextUi === prev.ui &&
    nextCatalog === prev.catalog &&
    nextUser === prev.user
  ) {
    return prev;
  }

  const prevScoring = prev.scoringInput;
  const scoringChanged =
    prevScoring.artistsById !== nextCatalog.artistsById ||
    prevScoring.venuesById !== nextCatalog.venuesById ||
    prevScoring.eventsById !== nextCatalog.eventsById ||
    prevScoring.homeLocation !== nextUser.homeLocation ||
    prevScoring.scoringWeights !== nextUser.scoringWeights ||
    prevScoring.dislikedStyles !== nextUser.onboardingProfile.dislikedStyles ||
    prevScoring.tagOverrides !== nextUser.tagOverrides ||
    prevScoring.favoriteVenueIds !== nextUser.favoriteVenueIds ||
    prevScoring.activeProfileSlot !== nextUser.activeProfileSlot ||
    prevScoring.ratedArtistIds !== nextCatalog.indices.ratedArtistIds ||
    prevScoring.interestedEventIds !== nextCatalog.indices.interestedEventIds ||
    prevScoring.attendedEventIds !== nextCatalog.indices.attendedEventIds ||
    prevScoring.passedEventIds !== nextCatalog.indices.passedEventIds;

  const scoringInput = scoringChanged
    ? buildScoringInput(nextCatalog, nextUser)
    : prevScoring;

  return {
    ui: nextUi,
    catalog: nextCatalog,
    user: nextUser,
    scoringInput,
    full: composeFullState(nextUi, nextCatalog, nextUser),
  };
}

export function createInitialStoreState(): AppStoreState {
  const overrides = createEmptyOverrides();
  const ui: AppUiSnapshot = {
    ready: false,
    tunerModalVisible: false,
    tunerInitialMode: null,
    locationLoading: false,
    feedStatus: {
      origin: 'remote',
      error: null,
      refreshing: false,
    },
  };
  const catalog: AppCatalogSnapshot = {
    artistsById: {},
    venuesById: {},
    eventsById: {},
    feedGeneratedAt: null,
    onboardingSeedOptions: [],
    indices: createEmptyIndices(),
  };
  const user: AppUserSnapshot = {
    activeProfileSlot: 'main',
    overrides,
    homeLocation: DEFAULT_HOME_LOCATION,
    locationSource: 'fallback',
    radarPreferences: { ...DEFAULT_RADAR_PREFERENCES },
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
    tagOverrides: {},
    favoriteVenueIds: [],
    onboardingCompleted: false,
    radarTourSeen: false,
    selectedSeeds: overrides.selectedSeeds,
    onboardingProfile: overrides.onboardingProfile,
    tunerRoundIndex: 0,
  };
  return {
    ui,
    catalog,
    user,
    scoringInput: buildScoringInput(catalog, user),
    full: composeFullState(ui, catalog, user),
  };
}

export function appStoreReducer(
  state: AppStoreState,
  action: AppAction
): AppStoreState {
  switch (action.type) {
    case 'HYDRATE': {
      const nextCatalogVersion = state.catalog.indices.catalogVersion + 1;
      const merged = mergeSeedWithOverridesAndIndices(
        action.bundle,
        action.overrides,
        nextCatalogVersion,
        action.todayKey
      );
      const prefs: RadarPreferences = {
        ...DEFAULT_RADAR_PREFERENCES,
        ...(action.overrides.radarPreferences ?? {}),
      };
      const nextUi: AppUiSnapshot = {
        ...state.ui,
        ready: true,
        tunerModalVisible: !action.overrides.onboardingCompleted,
      };
      const nextCatalog: AppCatalogSnapshot = {
        artistsById: merged.artistsById,
        venuesById: merged.venuesById,
        eventsById: merged.eventsById,
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        indices: merged.indices,
      };
      const nextUser: AppUserSnapshot = {
        activeProfileSlot: action.slot,
        overrides: action.overrides,
        homeLocation: action.overrides.lastLocation ?? DEFAULT_HOME_LOCATION,
        locationSource: action.overrides.lastLocation ? 'gps' : 'fallback',
        radarPreferences: prefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          prefs
        ),
        tagOverrides: action.overrides.tagOverrides ?? {},
        favoriteVenueIds: action.overrides.favoriteVenueIds ?? [],
        onboardingCompleted: action.overrides.onboardingCompleted,
        radarTourSeen: Boolean(action.overrides.radarTourSeen),
        selectedSeeds: action.overrides.selectedSeeds,
        onboardingProfile: action.overrides.onboardingProfile,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
      };
      return commitSlices(state, nextUi, nextCatalog, nextUser);
    }

    case 'SWITCH_PROFILE_SLOT': {
      const nextCatalogVersion = state.catalog.indices.catalogVersion + 1;
      const merged = mergeSeedWithOverridesAndIndices(
        action.bundle,
        action.overrides,
        nextCatalogVersion,
        action.todayKey
      );
      const prefs: RadarPreferences = {
        ...DEFAULT_RADAR_PREFERENCES,
        ...(action.overrides.radarPreferences ?? {}),
      };
      const shouldOpenOnboarding = Boolean(
        action.openOnboardingIfEmpty && !action.overrides.onboardingCompleted
      );
      const nextUi: AppUiSnapshot =
        state.ui.tunerModalVisible === shouldOpenOnboarding
          ? state.ui
          : {
              ...state.ui,
              tunerModalVisible: shouldOpenOnboarding,
            };
      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        artistsById: merged.artistsById,
        venuesById: merged.venuesById,
        eventsById: merged.eventsById,
        indices: merged.indices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        activeProfileSlot: action.slot,
        overrides: action.overrides,
        ...(action.overrides.lastLocation
          ? {
              homeLocation: action.overrides.lastLocation,
              locationSource: 'gps' as const,
            }
          : {}),
        radarPreferences: prefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          prefs
        ),
        tagOverrides: action.overrides.tagOverrides ?? {},
        favoriteVenueIds: action.overrides.favoriteVenueIds ?? [],
        onboardingCompleted: action.overrides.onboardingCompleted,
        radarTourSeen: Boolean(action.overrides.radarTourSeen),
        selectedSeeds: action.overrides.selectedSeeds,
        onboardingProfile: action.overrides.onboardingProfile,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
      };
      return commitSlices(state, nextUi, nextCatalog, nextUser);
    }

    case 'SET_RADAR_PREFERENCES': {
      const nextPrefs: RadarPreferences = {
        ...state.user.radarPreferences,
        ...action.patch,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        radarPreferences: nextPrefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          nextPrefs
        ),
        overrides: {
          ...state.user.overrides,
          radarPreferences: nextPrefs,
        },
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'SET_ARTIST_STATUS':
    case 'TOGGLE_ARTIST_STATUS': {
      const existing = state.catalog.artistsById[action.artistId];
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
        Boolean(state.user.overrides.addedArtists[action.artistId]);

      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        artistStatuses: {
          ...state.user.overrides.artistStatuses,
          [action.artistId]: nextStatus,
        },
        addedArtists: shouldPersistSnapshot
          ? {
              ...state.user.overrides.addedArtists,
              [action.artistId]: updatedArtist,
            }
          : state.user.overrides.addedArtists,
      };

      const nextIndices = updateIndicesForArtistChange(
        state.catalog.indices,
        updatedArtist,
        existing.status,
        false
      );
      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        artistsById: {
          ...state.catalog.artistsById,
          [action.artistId]: updatedArtist,
        },
        indices: nextIndices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, nextCatalog, nextUser);
    }

    case 'UPSERT_ARTIST': {
      const existing = findArtistByIdOrName(
        state.catalog.artistsById,
        action.artist,
        state.catalog.indices
      );
      const targetId = existing ? existing.id : action.artist.id;
      const mergedSimilar =
        existing?.similarArtists && existing.similarArtists.length > 0
          ? existing.similarArtists
          : action.artist.similarArtists;
      const mergedTags =
        existing && existing.tags.length > 0
          ? existing.tags
          : action.artist.tags;
      const mergedBio = existing ? existing.bio ?? action.artist.bio : action.artist.bio;
      const mergedArtist: Artist = existing
        ? {
            ...existing,
            status: action.artist.status,
            tags: mergedTags,
            ...(mergedBio ? { bio: mergedBio } : {}),
            ...(mergedSimilar && mergedSimilar.length > 0
              ? { similarArtists: mergedSimilar }
              : {}),
          }
        : action.artist;

      if (
        existing &&
        existing.status === mergedArtist.status &&
        existing.tags === mergedArtist.tags &&
        existing.bio === mergedArtist.bio &&
        existing.similarArtists === mergedArtist.similarArtists &&
        state.user.overrides.artistStatuses[targetId] === mergedArtist.status
      ) {
        return state;
      }

      const shouldPersistSnapshot =
        !existing ||
        targetId.startsWith('a-live-') ||
        Boolean(state.user.overrides.addedArtists[targetId]);

      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        artistStatuses: {
          ...state.user.overrides.artistStatuses,
          [targetId]: mergedArtist.status,
        },
        addedArtists: shouldPersistSnapshot
          ? {
              ...state.user.overrides.addedArtists,
              [targetId]: mergedArtist,
            }
          : state.user.overrides.addedArtists,
      };

      const nextIndices = updateIndicesForArtistChange(
        state.catalog.indices,
        mergedArtist,
        existing?.status,
        !existing
      );
      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        artistsById: {
          ...state.catalog.artistsById,
          [targetId]: mergedArtist,
        },
        indices: nextIndices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, nextCatalog, nextUser);
    }

    case 'UPSERT_NORMALIZED_SEEDS': {
      if (action.artists.length === 0) return state;

      const nextArtistsById = { ...state.catalog.artistsById };
      const nextStatuses = { ...state.user.overrides.artistStatuses };
      const nextAdded = { ...state.user.overrides.addedArtists };
      let nextIndices = state.catalog.indices;

      for (const candidate of action.artists) {
        const existing = findArtistByIdOrName(
          nextArtistsById,
          candidate,
          nextIndices
        );
        if (existing) {
          if (existing.status === 'neutral') {
            const updated: Artist = {
              ...existing,
              status: 'love',
              tags: existing.tags.length > 0 ? existing.tags : candidate.tags,
            };
            nextArtistsById[existing.id] = updated;
            nextStatuses[existing.id] = 'love';
            if (
              existing.id.startsWith('a-live-') ||
              Boolean(nextAdded[existing.id])
            ) {
              nextAdded[existing.id] = updated;
            }
            nextIndices = updateIndicesForArtistChange(
              nextIndices,
              updated,
              'neutral',
              false
            );
          }
        } else {
          const newArtist: Artist = { ...candidate, status: 'love' };
          nextArtistsById[newArtist.id] = newArtist;
          nextStatuses[newArtist.id] = 'love';
          nextAdded[newArtist.id] = newArtist;
          nextIndices = updateIndicesForArtistChange(
            nextIndices,
            newArtist,
            undefined,
            true
          );
        }
      }

      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        artistsById: nextArtistsById,
        indices: nextIndices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        overrides: {
          ...state.user.overrides,
          artistStatuses: nextStatuses,
          addedArtists: nextAdded,
        },
      };
      return commitSlices(state, state.ui, nextCatalog, nextUser);
    }

    case 'MERGE_SIMILAR_ARTISTS': {
      let changed = false;
      let nextArtistsById = state.catalog.artistsById;
      for (const [id, artist] of Object.entries(state.catalog.artistsById)) {
        if (artist.similarArtists && artist.similarArtists.length > 0) continue;
        const key = normalizeArtistGraphKey(artist.name);
        const incoming = key ? action.byKey[key] : undefined;
        if (incoming && incoming.length > 0) {
          if (!changed) {
            nextArtistsById = { ...state.catalog.artistsById };
            changed = true;
          }
          nextArtistsById[id] = {
            ...artist,
            similarArtists: incoming,
          };
        }
      }
      if (!changed) return state;
      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        artistsById: nextArtistsById,
      };
      return commitSlices(state, state.ui, nextCatalog, state.user);
    }

    case 'TOGGLE_EVENT_INTENT': {
      const existing = state.catalog.eventsById[action.eventId];
      if (!existing) return state;

      const nextIntent: EventIntent | undefined =
        existing.intent === action.intent ? undefined : action.intent;

      if (existing.intent === nextIntent) return state;

      // Never mutate artistsById here: passing an event must not penalize the artist.
      const updatedEvent: Event = {
        ...existing,
        intent: nextIntent,
      };

      // Persist a clean snapshot for `interested` / `attended` events so personal
      // history survives after events age out of the 14-day `events.json` window.
      const nextSavedEvents: Record<string, Event> = {
        ...(state.user.overrides.savedEvents ?? {}),
      };
      if (nextIntent === 'interested' || nextIntent === 'attended') {
        const snapshot: Event = { ...existing };
        delete snapshot.intent;
        delete snapshot.hidden;
        nextSavedEvents[action.eventId] = snapshot;
      } else {
        delete nextSavedEvents[action.eventId];
      }

      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        eventIntents: {
          ...state.user.overrides.eventIntents,
          [action.eventId]: nextIntent ?? null,
        },
        savedEvents: nextSavedEvents,
      };

      const nextIndices = updateIndicesForEventIntentChange(
        state.catalog.indices,
        updatedEvent,
        existing.intent,
        nextIntent
      );
      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        eventsById: {
          ...state.catalog.eventsById,
          [action.eventId]: updatedEvent,
        },
        indices: nextIndices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, nextCatalog, nextUser);
    }

    case 'SET_ONBOARDING_PROFILE': {
      const derivedSeeds = [
        ...action.profile.selectedVibes,
        ...action.profile.favoriteArtists
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean),
      ];
      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        onboardingProfile: action.profile,
        selectedSeeds: derivedSeeds,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        onboardingProfile: action.profile,
        selectedSeeds: derivedSeeds,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'TOGGLE_DISLIKED_STYLE_TAG': {
      const normalizedTarget = normalizeTag(action.tag);
      if (!normalizedTarget) return state;

      const currentParts = state.user.onboardingProfile.dislikedStyles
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
        ...state.user.onboardingProfile,
        dislikedStyles: nextParts.join(', '),
      };

      const nextTagOverrides: Record<string, TagPreferenceOverride> = {
        ...state.user.tagOverrides,
      };
      if (exists) {
        if (nextTagOverrides[normalizedTarget] === 'muted') {
          delete nextTagOverrides[normalizedTarget];
        }
      } else if (nextTagOverrides[normalizedTarget] === 'neutral') {
        delete nextTagOverrides[normalizedTarget];
      }

      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        onboardingProfile: nextProfile,
        tagOverrides: nextTagOverrides,
      };

      const nextUser: AppUserSnapshot = {
        ...state.user,
        onboardingProfile: nextProfile,
        tagOverrides: nextTagOverrides,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'SET_TAG_OVERRIDE': {
      const key = normalizeTag(action.tag);
      if (!key) return state;

      const nextTagOverrides: Record<string, TagPreferenceOverride> = {
        ...state.user.tagOverrides,
      };
      if (action.override === null) {
        delete nextTagOverrides[key];
      } else {
        nextTagOverrides[key] = action.override;
      }

      // If restoring or neutralizing a tag that was also saved in `dislikedStyles`, remove it cleanly there too
      let nextProfile = state.user.onboardingProfile;
      if (action.override !== 'muted' && state.user.onboardingProfile.dislikedStyles) {
        const parts = state.user.onboardingProfile.dislikedStyles
          .split(/[,;\n]+/)
          .map((part) => part.trim())
          .filter(Boolean);
        const filtered = parts.filter((part) => normalizeTag(part) !== key);
        if (filtered.length !== parts.length) {
          nextProfile = {
            ...state.user.onboardingProfile,
            dislikedStyles: filtered.join(', '),
          };
        }
      }

      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        onboardingProfile: nextProfile,
        tagOverrides: nextTagOverrides,
      };

      const nextUser: AppUserSnapshot = {
        ...state.user,
        onboardingProfile: nextProfile,
        tagOverrides: nextTagOverrides,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'TOGGLE_FAVORITE_VENUE': {
      const venueId = action.venueId.trim();
      if (!venueId) return state;
      const exists = state.user.favoriteVenueIds.includes(venueId);
      const nextFavoriteVenueIds = exists
        ? state.user.favoriteVenueIds.filter((id) => id !== venueId)
        : [...state.user.favoriteVenueIds, venueId];
      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        favoriteVenueIds: nextFavoriteVenueIds,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        favoriteVenueIds: nextFavoriteVenueIds,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'SET_TUNER_ROUND': {
      if (state.user.tunerRoundIndex === action.roundIndex) return state;
      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        tunerRoundIndex: action.roundIndex,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        tunerRoundIndex: action.roundIndex,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'SET_TUNER_VISIBLE': {
      const nextMode = action.visible
        ? action.mode ?? null
        : state.ui.tunerInitialMode;
      if (
        state.ui.tunerModalVisible === action.visible &&
        state.ui.tunerInitialMode === nextMode
      ) {
        return state;
      }
      const nextUi: AppUiSnapshot = {
        ...state.ui,
        tunerModalVisible: action.visible,
        tunerInitialMode: nextMode,
      };
      return commitSlices(state, nextUi, state.catalog, state.user);
    }

    case 'SET_FEED_STATUS': {
      const prev = state.ui.feedStatus;
      if (
        prev.origin === action.origin &&
        prev.error === action.error &&
        prev.refreshing === action.refreshing
      ) {
        return state;
      }
      const nextUi: AppUiSnapshot = {
        ...state.ui,
        feedStatus: {
          origin: action.origin,
          error: action.error,
          refreshing: action.refreshing,
        },
      };
      return commitSlices(state, nextUi, state.catalog, state.user);
    }

    case 'REFRESH_FEED': {
      const nextCatalogVersion = state.catalog.indices.catalogVersion + 1;
      const merged = mergeSeedWithOverridesAndIndices(
        action.bundle,
        state.user.overrides,
        nextCatalogVersion,
        action.todayKey
      );
      const nextCatalog: AppCatalogSnapshot = {
        artistsById: merged.artistsById,
        venuesById: merged.venuesById,
        eventsById: merged.eventsById,
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        indices: merged.indices,
      };
      return commitSlices(state, state.ui, nextCatalog, state.user);
    }

    case 'COMPLETE_ONBOARDING': {
      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        onboardingCompleted: true,
      };
      const nextUi: AppUiSnapshot = state.ui.tunerModalVisible
        ? { ...state.ui, tunerModalVisible: false }
        : state.ui;
      const nextUser: AppUserSnapshot = {
        ...state.user,
        onboardingCompleted: true,
        overrides: nextOverrides,
      };
      return commitSlices(state, nextUi, state.catalog, nextUser);
    }

    case 'MARK_RADAR_TOUR_SEEN': {
      if (state.user.radarTourSeen) return state;
      const nextOverrides: PersistedUserOverrides = {
        ...state.user.overrides,
        radarTourSeen: true,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        radarTourSeen: true,
        overrides: nextOverrides,
      };
      return commitSlices(state, state.ui, state.catalog, nextUser);
    }

    case 'SET_LOCATION_LOADING': {
      if (state.ui.locationLoading === action.loading) return state;
      const nextUi: AppUiSnapshot = {
        ...state.ui,
        locationLoading: action.loading,
      };
      return commitSlices(state, nextUi, state.catalog, state.user);
    }

    case 'SET_HOME_LOCATION': {
      const isSameLocation =
        state.user.locationSource === action.source &&
        state.user.homeLocation.city === action.location.city &&
        Math.abs(state.user.homeLocation.lat - action.location.lat) < 0.005 &&
        Math.abs(state.user.homeLocation.lng - action.location.lng) < 0.005;

      const nextUi: AppUiSnapshot = state.ui.locationLoading
        ? { ...state.ui, locationLoading: false }
        : state.ui;

      if (isSameLocation) {
        return commitSlices(state, nextUi, state.catalog, state.user);
      }

      const nextOverrides: PersistedUserOverrides =
        action.source === 'gps'
          ? {
              ...state.user.overrides,
              lastLocation: action.location,
            }
          : state.user.overrides;

      const nextUser: AppUserSnapshot = {
        ...state.user,
        homeLocation: action.location,
        locationSource: action.source,
        overrides: nextOverrides,
      };
      return commitSlices(state, nextUi, state.catalog, nextUser);
    }

    case 'RESET_OVERRIDES': {
      const empty = createEmptyOverrides();
      const nextCatalogVersion = state.catalog.indices.catalogVersion + 1;
      const merged = mergeSeedWithOverridesAndIndices(
        action.bundle,
        empty,
        nextCatalogVersion,
        action.todayKey
      );
      const nextUi: AppUiSnapshot =
        state.ui.tunerModalVisible === action.reopenOnboarding
          ? state.ui
          : {
              ...state.ui,
              tunerModalVisible: action.reopenOnboarding,
            };
      const nextCatalog: AppCatalogSnapshot = {
        artistsById: merged.artistsById,
        venuesById: merged.venuesById,
        eventsById: merged.eventsById,
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        indices: merged.indices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        onboardingCompleted: false,
        radarTourSeen: false,
        selectedSeeds: empty.selectedSeeds,
        onboardingProfile: empty.onboardingProfile,
        tunerRoundIndex: 0,
        radarPreferences: { ...DEFAULT_RADAR_PREFERENCES },
        scoringWeights: DEFAULT_SCORING_WEIGHTS,
        tagOverrides: {},
        favoriteVenueIds: [],
        overrides: empty,
      };
      return commitSlices(state, nextUi, nextCatalog, nextUser);
    }

    case 'MERGE_PAST_ARCHIVE': {
      if (action.events.length === 0) return state;

      let addedAny = false;
      let nextEventsById = state.catalog.eventsById;
      let eventsCloned = false;
      let nextVenuesById = state.catalog.venuesById;
      let venuesCloned = false;
      let nextArtistsById = state.catalog.artistsById;
      let artistsCloned = false;
      let nextNormMap: Map<string, string> | null = null;
      let nextCanonMap: Map<string, string> | null = null;
      let addedArtistsCount = 0;

      let nextAttended: Set<string> | null = null;
      let nextInterested: Set<string> | null = null;
      let nextPassed: Set<string> | null = null;

      for (const venue of action.venues) {
        if (!venue?.id || nextVenuesById[venue.id]) continue;
        if (!venuesCloned) {
          nextVenuesById = { ...state.catalog.venuesById };
          venuesCloned = true;
        }
        nextVenuesById[venue.id] = venue;
      }

      const lookupIndices: {
        artistIdByNormName: ReadonlyMap<string, string>;
        artistIdByCanonKey: ReadonlyMap<string, string>;
      } = {
        artistIdByNormName: state.catalog.indices.artistIdByNormName,
        artistIdByCanonKey: state.catalog.indices.artistIdByCanonKey,
      };

      for (const pastEvent of action.events) {
        if (!pastEvent?.id || nextEventsById[pastEvent.id]) continue;
        const resolvedLineup = pastEvent.lineup.map((entry) => {
          const existingArtist =
            nextArtistsById[entry.artistId] ??
            findArtistByIdOrName(
              nextArtistsById,
              { id: entry.artistId, name: entry.artistName },
              lookupIndices,
              { skipTypoScan: true }
            );
          if (existingArtist) {
            return {
              ...entry,
              artistId: existingArtist.id,
              artistName: existingArtist.name,
            };
          }
          if (entry.artistName) {
            if (!artistsCloned) {
              nextArtistsById = { ...state.catalog.artistsById };
              nextNormMap = new Map(state.catalog.indices.artistIdByNormName);
              nextCanonMap = new Map(state.catalog.indices.artistIdByCanonKey);
              lookupIndices.artistIdByNormName = nextNormMap;
              lookupIndices.artistIdByCanonKey = nextCanonMap;
              artistsCloned = true;
            }
            const newArtist: Artist = {
              id: entry.artistId,
              name: entry.artistName,
              status: 'neutral',
              source: 'manual',
              tags: [],
            };
            nextArtistsById[entry.artistId] = newArtist;
            addedArtistsCount += 1;
            const norm = normalizeArtistName(newArtist.name);
            if (norm && nextNormMap && !nextNormMap.has(norm)) {
              nextNormMap.set(norm, newArtist.id);
            }
            const canon = canonicalArtistKey(newArtist.name);
            if (canon && nextCanonMap && !nextCanonMap.has(canon)) {
              nextCanonMap.set(canon, newArtist.id);
            }
          }
          return entry;
        });

        const persistedIntent = state.user.overrides.eventIntents[pastEvent.id];
        if (!eventsCloned) {
          nextEventsById = { ...state.catalog.eventsById };
          eventsCloned = true;
        }
        nextEventsById[pastEvent.id] = {
          ...pastEvent,
          lineup: resolvedLineup,
          ...(persistedIntent ? { intent: persistedIntent } : {}),
        };
        if (persistedIntent === 'attended') {
          if (!nextAttended) {
            nextAttended = new Set(state.catalog.indices.attendedEventIds);
          }
          nextAttended.add(pastEvent.id);
        } else if (persistedIntent === 'interested') {
          if (!nextInterested) {
            nextInterested = new Set(state.catalog.indices.interestedEventIds);
          }
          nextInterested.add(pastEvent.id);
        } else if (persistedIntent === 'passed') {
          if (!nextPassed) {
            nextPassed = new Set(state.catalog.indices.passedEventIds);
          }
          nextPassed.add(pastEvent.id);
        }
        addedAny = true;
      }

      if (!addedAny) return state;

      const nextCatalog: AppCatalogSnapshot = {
        ...state.catalog,
        artistsById: nextArtistsById,
        venuesById: nextVenuesById,
        eventsById: nextEventsById,
        indices: {
          ...state.catalog.indices,
          artistIdByNormName: nextNormMap ?? state.catalog.indices.artistIdByNormName,
          artistIdByCanonKey: nextCanonMap ?? state.catalog.indices.artistIdByCanonKey,
          catalogArtistCount:
            state.catalog.indices.catalogArtistCount + addedArtistsCount,
          attendedEventIds: nextAttended ?? state.catalog.indices.attendedEventIds,
          interestedEventIds: nextInterested ?? state.catalog.indices.interestedEventIds,
          passedEventIds: nextPassed ?? state.catalog.indices.passedEventIds,
          catalogVersion: state.catalog.indices.catalogVersion + 1,
        },
      };
      return commitSlices(state, state.ui, nextCatalog, state.user);
    }

    case 'IMPORT_OVERRIDES': {
      const nextCatalogVersion = state.catalog.indices.catalogVersion + 1;
      const merged = mergeSeedWithOverridesAndIndices(
        action.bundle,
        action.overrides,
        nextCatalogVersion,
        action.todayKey
      );
      const nextPrefs: RadarPreferences = {
        ...DEFAULT_RADAR_PREFERENCES,
        ...(action.overrides.radarPreferences ?? {}),
      };
      const nextCatalog: AppCatalogSnapshot = {
        artistsById: merged.artistsById,
        venuesById: merged.venuesById,
        eventsById: merged.eventsById,
        feedGeneratedAt: action.bundle.feed.generatedAt,
        onboardingSeedOptions: action.bundle.seedOptions,
        indices: merged.indices,
      };
      const nextUser: AppUserSnapshot = {
        ...state.user,
        overrides: action.overrides,
        homeLocation: action.overrides.lastLocation ?? state.user.homeLocation,
        radarPreferences: nextPrefs,
        scoringWeights: applyRadarPreferencesToWeights(
          DEFAULT_SCORING_WEIGHTS,
          nextPrefs
        ),
        tagOverrides: action.overrides.tagOverrides ?? {},
        favoriteVenueIds: action.overrides.favoriteVenueIds ?? [],
        onboardingCompleted: action.overrides.onboardingCompleted,
        radarTourSeen: Boolean(action.overrides.radarTourSeen),
        selectedSeeds: action.overrides.selectedSeeds,
        onboardingProfile: action.overrides.onboardingProfile,
        tunerRoundIndex: action.overrides.tunerRoundIndex,
      };
      return commitSlices(state, state.ui, nextCatalog, nextUser);
    }

    default:
      return state;
  }
}
