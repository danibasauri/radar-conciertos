import {
  areArtistNamesTypoVariants,
  buildArtistCanonicalMap,
  canonicalArtistKey,
  type ArtistNameObservation,
} from '../adapters/shared/artistCanonicalization';
import { getBundledPastFestivalsArchive } from '../data/pastFestivals';
import { DEFAULT_RADAR_PREFERENCES } from '../scoring';
import type {
  Artist,
  ArtistStatus,
  Event,
  EventIntent,
  EventLineupEntry,
  OnboardingProfile,
  PersistedUserOverrides,
  ProfileSlot,
  Venue,
} from '../types';
import { getTodayDateKey } from '../utils/format';
import type { AppDerivedIndices, RawSeedBundle } from './appStoreTypes';

export const DEFAULT_HOME_LOCATION = {
  city: 'Basauri',
  lat: 43.2369,
  lng: -2.8858,
} as const;

export const STORAGE_KEY = 'radar-conciertos:user-overrides:v3';
export const LEGACY_STORAGE_KEY_V2 = 'radar-conciertos:user-overrides:v2';
export const SANDBOX_STORAGE_KEY = 'radar-conciertos:user-overrides:sandbox:v1';
export const ACTIVE_PROFILE_SLOT_KEY = 'radar-conciertos:active-profile-slot:v1';
export const OVERRIDES_SCHEMA_VERSION = 3;

export function getStorageKeyForSlot(slot: ProfileSlot): string {
  return slot === 'sandbox' ? SANDBOX_STORAGE_KEY : STORAGE_KEY;
}

export function createEmptyOnboardingProfile(): OnboardingProfile {
  return {
    favoriteArtists: '',
    favoriteFestivals: '',
    dreamConcert: '',
    dislikedStyles: '',
    selectedVibes: [],
  };
}

export function createEmptyOverrides(): PersistedUserOverrides {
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

export function normalizeArtistName(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

export function mergeArtistTags(
  existingTags: string[],
  extraTags?: string[]
): string[] {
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

/**
 * Fast O(1) artist lookup using derived normalized-name and canonical-key maps,
 * falling back to typo-variant scan only when no exact/canonical match exists.
 */
export function findArtistByIdOrName(
  artistsById: Record<string, Artist>,
  candidate: { id?: string; name?: string },
  indices?: Pick<AppDerivedIndices, 'artistIdByNormName' | 'artistIdByCanonKey'>
): Artist | undefined {
  if (candidate.id && artistsById[candidate.id]) {
    return artistsById[candidate.id];
  }
  const rawName = candidate.name;
  const target = rawName ? normalizeArtistName(rawName) : '';
  if (!target || !rawName) return undefined;

  if (indices) {
    const byNormId = indices.artistIdByNormName.get(target);
    if (byNormId && artistsById[byNormId]) {
      return artistsById[byNormId];
    }
    const targetKey = canonicalArtistKey(rawName);
    if (targetKey) {
      const byCanonId = indices.artistIdByCanonKey.get(targetKey);
      if (byCanonId && artistsById[byCanonId]) {
        return artistsById[byCanonId];
      }
    }
  } else {
    const all = Object.values(artistsById);
    const exact = all.find(
      (existing) => normalizeArtistName(existing.name) === target
    );
    if (exact) return exact;

    const targetKey = canonicalArtistKey(rawName);
    if (!targetKey) return undefined;
    const canonicalMatch = all.find(
      (existing) => canonicalArtistKey(existing.name) === targetKey
    );
    if (canonicalMatch) return canonicalMatch;

    return all.find((existing) =>
      areArtistNamesTypoVariants(existing.name, rawName)
    );
  }

  const targetKey = canonicalArtistKey(rawName);
  if (!targetKey) return undefined;
  for (const existing of Object.values(artistsById)) {
    if (areArtistNamesTypoVariants(existing.name, rawName)) {
      return existing;
    }
  }
  return undefined;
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

export function createEmptyIndices(todayKey = getTodayDateKey()): AppDerivedIndices {
  return {
    ratedArtistIds: new Set<string>(),
    loveArtistIds: new Set<string>(),
    likeArtistIds: new Set<string>(),
    mutedArtistIds: new Set<string>(),
    ratedCounts: { love: 0, like: 0, muted: 0, total: 0 },
    upcomingArtistIds: new Set<string>(),
    upcomingEventIds: new Set<string>(),
    upcomingIndexDateKey: todayKey,
    interestedEventIds: new Set<string>(),
    attendedEventIds: new Set<string>(),
    passedEventIds: new Set<string>(),
    artistIdByNormName: new Map<string, string>(),
    artistIdByCanonKey: new Map<string, string>(),
    catalogArtistCount: 0,
    catalogVersion: 0,
  };
}

/**
 * Single-pass construction of all O(1) derived indices after a catalog merge.
 */
export function buildDerivedIndices(
  artistsById: Record<string, Artist>,
  eventsById: Record<string, Event>,
  catalogVersion: number,
  todayKey = getTodayDateKey()
): AppDerivedIndices {
  const ratedArtistIds = new Set<string>();
  const loveArtistIds = new Set<string>();
  const likeArtistIds = new Set<string>();
  const mutedArtistIds = new Set<string>();
  const artistIdByNormName = new Map<string, string>();
  const artistIdByCanonKey = new Map<string, string>();

  let catalogArtistCount = 0;
  for (const artist of Object.values(artistsById)) {
    catalogArtistCount += 1;

    if (artist.status === 'love') {
      ratedArtistIds.add(artist.id);
      loveArtistIds.add(artist.id);
    } else if (artist.status === 'like') {
      ratedArtistIds.add(artist.id);
      likeArtistIds.add(artist.id);
    } else if (artist.status === 'muted') {
      ratedArtistIds.add(artist.id);
      mutedArtistIds.add(artist.id);
    }

    const norm = normalizeArtistName(artist.name);
    if (norm && !artistIdByNormName.has(norm)) {
      artistIdByNormName.set(norm, artist.id);
    }
    const canon = canonicalArtistKey(artist.name);
    if (canon && !artistIdByCanonKey.has(canon)) {
      artistIdByCanonKey.set(canon, artist.id);
    }
  }

  const upcomingArtistIds = new Set<string>();
  const upcomingEventIds = new Set<string>();
  const interestedEventIds = new Set<string>();
  const attendedEventIds = new Set<string>();
  const passedEventIds = new Set<string>();

  for (const event of Object.values(eventsById)) {
    if (!event.hidden) {
      if (event.intent === 'interested') {
        interestedEventIds.add(event.id);
      } else if (event.intent === 'attended') {
        attendedEventIds.add(event.id);
      } else if (event.intent === 'passed') {
        passedEventIds.add(event.id);
      }

      if (event.source !== 'past_archive') {
        const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
        if (endDateKey && endDateKey >= todayKey) {
          upcomingEventIds.add(event.id);
          for (const entry of event.lineup) {
            if (entry.artistId) {
              upcomingArtistIds.add(entry.artistId);
            }
          }
        }
      }
    }
  }

  return {
    ratedArtistIds,
    loveArtistIds,
    likeArtistIds,
    mutedArtistIds,
    ratedCounts: {
      love: loveArtistIds.size,
      like: likeArtistIds.size,
      muted: mutedArtistIds.size,
      total: ratedArtistIds.size,
    },
    upcomingArtistIds,
    upcomingEventIds,
    upcomingIndexDateKey: todayKey,
    interestedEventIds,
    attendedEventIds,
    passedEventIds,
    artistIdByNormName,
    artistIdByCanonKey,
    catalogArtistCount,
    catalogVersion,
  };
}

function setWith(prev: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(prev);
  next.add(id);
  return next;
}

function setWithout(prev: ReadonlySet<string>, id: string): Set<string> {
  const next = new Set(prev);
  next.delete(id);
  return next;
}

/**
 * Incremental O(1) update of artist rating sets (and name maps if a new artist is inserted).
 */
export function updateIndicesForArtistChange(
  prev: AppDerivedIndices,
  artist: Artist,
  prevStatus: ArtistStatus | undefined,
  isNewArtist: boolean
): AppDerivedIndices {
  const nextStatus = artist.status;
  const statusChanged = prevStatus !== nextStatus;

  if (!statusChanged && !isNewArtist) {
    return prev;
  }

  let ratedArtistIds = prev.ratedArtistIds;
  let loveArtistIds = prev.loveArtistIds;
  let likeArtistIds = prev.likeArtistIds;
  let mutedArtistIds = prev.mutedArtistIds;

  if (statusChanged) {
    if (prevStatus === 'love') {
      loveArtistIds = setWithout(loveArtistIds, artist.id);
    } else if (prevStatus === 'like') {
      likeArtistIds = setWithout(likeArtistIds, artist.id);
    } else if (prevStatus === 'muted') {
      mutedArtistIds = setWithout(mutedArtistIds, artist.id);
    }

    if (nextStatus === 'love') {
      loveArtistIds = setWith(loveArtistIds, artist.id);
    } else if (nextStatus === 'like') {
      likeArtistIds = setWith(likeArtistIds, artist.id);
    } else if (nextStatus === 'muted') {
      mutedArtistIds = setWith(mutedArtistIds, artist.id);
    }

    const wasRated =
      prevStatus === 'love' || prevStatus === 'like' || prevStatus === 'muted';
    const isRated =
      nextStatus === 'love' || nextStatus === 'like' || nextStatus === 'muted';
    if (wasRated && !isRated) {
      ratedArtistIds = setWithout(ratedArtistIds, artist.id);
    } else if (!wasRated && isRated) {
      ratedArtistIds = setWith(ratedArtistIds, artist.id);
    }
  }

  let artistIdByNormName = prev.artistIdByNormName;
  let artistIdByCanonKey = prev.artistIdByCanonKey;
  let catalogArtistCount = prev.catalogArtistCount;
  let catalogVersion = prev.catalogVersion;

  if (isNewArtist) {
    catalogArtistCount += 1;
    catalogVersion += 1;
    const norm = normalizeArtistName(artist.name);
    if (norm && !artistIdByNormName.has(norm)) {
      const nextMap = new Map(artistIdByNormName);
      nextMap.set(norm, artist.id);
      artistIdByNormName = nextMap;
    }
    const canon = canonicalArtistKey(artist.name);
    if (canon && !artistIdByCanonKey.has(canon)) {
      const nextMap = new Map(artistIdByCanonKey);
      nextMap.set(canon, artist.id);
      artistIdByCanonKey = nextMap;
    }
  }

  return {
    ...prev,
    ratedArtistIds,
    loveArtistIds,
    likeArtistIds,
    mutedArtistIds,
    ratedCounts: statusChanged
      ? {
          love: loveArtistIds.size,
          like: likeArtistIds.size,
          muted: mutedArtistIds.size,
          total: ratedArtistIds.size,
        }
      : prev.ratedCounts,
    artistIdByNormName,
    artistIdByCanonKey,
    catalogArtistCount,
    catalogVersion,
  };
}

/**
 * Incremental O(1) update of event intent sets (`interested` / `attended` / `passed`).
 */
export function updateIndicesForEventIntentChange(
  prev: AppDerivedIndices,
  event: Event,
  prevIntent: EventIntent | undefined,
  nextIntent: EventIntent | undefined
): AppDerivedIndices {
  if (event.hidden || prevIntent === nextIntent) {
    return prev;
  }

  let interestedEventIds = prev.interestedEventIds;
  let attendedEventIds = prev.attendedEventIds;
  let passedEventIds = prev.passedEventIds;

  if (prevIntent === 'interested') {
    interestedEventIds = setWithout(interestedEventIds, event.id);
  } else if (prevIntent === 'attended') {
    attendedEventIds = setWithout(attendedEventIds, event.id);
  } else if (prevIntent === 'passed') {
    passedEventIds = setWithout(passedEventIds, event.id);
  }

  if (nextIntent === 'interested') {
    interestedEventIds = setWith(interestedEventIds, event.id);
  } else if (nextIntent === 'attended') {
    attendedEventIds = setWith(attendedEventIds, event.id);
  } else if (nextIntent === 'passed') {
    passedEventIds = setWith(passedEventIds, event.id);
  }

  return {
    ...prev,
    interestedEventIds,
    attendedEventIds,
    passedEventIds,
  };
}

export function mergeSeedWithOverrides(
  bundle: RawSeedBundle,
  overrides: PersistedUserOverrides
): {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
} {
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
    if (!venuesById[event.venueId] && event.venueName) {
      venuesById[event.venueId] = {
        id: event.venueId,
        name: event.venueName,
        city: event.municipality || DEFAULT_HOME_LOCATION.city,
        country: 'España',
        lat: event.venueLat ?? DEFAULT_HOME_LOCATION.lat,
        lng: event.venueLng ?? DEFAULT_HOME_LOCATION.lng,
        followed: false,
      };
    }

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

export function hydrateOverridesPayload(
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
