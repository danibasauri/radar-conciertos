import {
  areArtistNamesTypoVariants,
  canonicalArtistKey,
} from '../adapters/shared/artistCanonicalization';
import { getBundledPastFestivalsArchive } from '../data/pastFestivals';
import { DEFAULT_RADAR_PREFERENCES } from '../scoring';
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
  TagPreferenceOverride,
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
    tagOverrides: {},
    savedEvents: {},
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
  idol: 4,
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
    idolArtistIds: new Set<string>(),
    loveArtistIds: new Set<string>(),
    likeArtistIds: new Set<string>(),
    mutedArtistIds: new Set<string>(),
    ratedCounts: { idol: 0, love: 0, like: 0, muted: 0, total: 0 },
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
  const idolArtistIds = new Set<string>();
  const loveArtistIds = new Set<string>();
  const likeArtistIds = new Set<string>();
  const mutedArtistIds = new Set<string>();
  const artistIdByNormName = new Map<string, string>();
  const artistIdByCanonKey = new Map<string, string>();

  let catalogArtistCount = 0;
  for (const artist of Object.values(artistsById)) {
    catalogArtistCount += 1;

    if (artist.status === 'idol') {
      ratedArtistIds.add(artist.id);
      idolArtistIds.add(artist.id);
    } else if (artist.status === 'love') {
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
    idolArtistIds,
    loveArtistIds,
    likeArtistIds,
    mutedArtistIds,
    ratedCounts: {
      idol: idolArtistIds.size,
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
  let idolArtistIds = prev.idolArtistIds;
  let loveArtistIds = prev.loveArtistIds;
  let likeArtistIds = prev.likeArtistIds;
  let mutedArtistIds = prev.mutedArtistIds;

  if (statusChanged) {
    if (prevStatus === 'idol') {
      idolArtistIds = setWithout(idolArtistIds, artist.id);
    } else if (prevStatus === 'love') {
      loveArtistIds = setWithout(loveArtistIds, artist.id);
    } else if (prevStatus === 'like') {
      likeArtistIds = setWithout(likeArtistIds, artist.id);
    } else if (prevStatus === 'muted') {
      mutedArtistIds = setWithout(mutedArtistIds, artist.id);
    }

    if (nextStatus === 'idol') {
      idolArtistIds = setWith(idolArtistIds, artist.id);
    } else if (nextStatus === 'love') {
      loveArtistIds = setWith(loveArtistIds, artist.id);
    } else if (nextStatus === 'like') {
      likeArtistIds = setWith(likeArtistIds, artist.id);
    } else if (nextStatus === 'muted') {
      mutedArtistIds = setWith(mutedArtistIds, artist.id);
    }

    const wasRated =
      prevStatus === 'idol' ||
      prevStatus === 'love' ||
      prevStatus === 'like' ||
      prevStatus === 'muted';
    const isRated =
      nextStatus === 'idol' ||
      nextStatus === 'love' ||
      nextStatus === 'like' ||
      nextStatus === 'muted';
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
    idolArtistIds,
    loveArtistIds,
    likeArtistIds,
    mutedArtistIds,
    ratedCounts: statusChanged
      ? {
          idol: idolArtistIds.size,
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

interface ResolvedBaseCatalog {
  feedRef: EventsFeedPayload;
  seedArtistsRef: Artist[];
  todayKey: string;
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  artistIdAlias: Map<string, string>;
  artistIdByNormName: Map<string, string>;
  artistIdByCanonKey: Map<string, string>;
  artistEntriesByFirstChar: Map<string, Array<{ id: string; canonKey: string }>>;
  baseRatedArtistIds: string[];
  baseIntentEventIds: string[];
  upcomingArtistIds: ReadonlySet<string>;
  upcomingEventIds: ReadonlySet<string>;
  catalogArtistCount: number;
}

let cachedBaseCatalog: ResolvedBaseCatalog | null = null;

/**
 * Builds (and memoizes) the neutral base catalog from seed artists + live feed + bundled
 * historical festivals archive in a single O(N) pass using Tier-1 canonical keys.
 * Both `events.json` and `past-festivals.json` are already Tier-2 canonicalized offline
 * at build time, so skipping redundant pairwise typo clustering cuts cold boot by ~5-8x
 * and makes profile slot switches (`main` <-> `sandbox`) O(overrides) (< 3ms).
 */
function resolveBaseCatalog(
  bundle: RawSeedBundle,
  todayKey: string
): ResolvedBaseCatalog {
  if (
    cachedBaseCatalog &&
    cachedBaseCatalog.feedRef === bundle.feed &&
    cachedBaseCatalog.seedArtistsRef === bundle.seedArtists &&
    cachedBaseCatalog.todayKey === todayKey
  ) {
    return cachedBaseCatalog;
  }

  const archiveBundle = getBundledPastFestivalsArchive();
  const artistsById: Record<string, Artist> = {};
  const artistIdAlias = new Map<string, string>();
  const artistIdByNormName = new Map<string, string>();
  const artistIdByCanonKey = new Map<string, string>();
  const artistEntriesByFirstChar = new Map<
    string,
    Array<{ id: string; canonKey: string }>
  >();
  const canonKeyCache = new Map<string, string>();

  const getCanonKey = (name?: string): string => {
    if (!name) return '';
    const hit = canonKeyCache.get(name);
    if (hit !== undefined) return hit;
    const rawKey = canonicalArtistKey(name);
    const resolved = rawKey || normalizeArtistName(name);
    canonKeyCache.set(name, resolved);
    return resolved;
  };

  let catalogArtistCount = 0;

  const registerBaseArtist = (artist: Artist, canonKey: string) => {
    artistsById[artist.id] = artist;
    artistIdAlias.set(artist.id, artist.id);
    catalogArtistCount += 1;
    const norm = normalizeArtistName(artist.name);
    if (norm && !artistIdByNormName.has(norm)) {
      artistIdByNormName.set(norm, artist.id);
    }
    if (canonKey && !artistIdByCanonKey.has(canonKey)) {
      artistIdByCanonKey.set(canonKey, artist.id);
      if (canonKey.length >= 5) {
        const ch = canonKey[0];
        let bucket = artistEntriesByFirstChar.get(ch);
        if (!bucket) {
          bucket = [];
          artistEntriesByFirstChar.set(ch, bucket);
        }
        bucket.push({ id: artist.id, canonKey });
      }
    }
  };

  // Precedence order: curated seedArtists -> live feed artists -> historical archive artists
  const sourceGroups: Artist[][] = [
    bundle.seedArtists,
    bundle.feed.artists,
    archiveBundle.artists,
  ];
  for (const group of sourceGroups) {
    for (const artist of group) {
      const canonKey = getCanonKey(artist.name);
      const aliasedId = artistIdAlias.get(artist.id);
      const canonId = canonKey ? artistIdByCanonKey.get(canonKey) : undefined;
      const existing =
        (aliasedId ? artistsById[aliasedId] : undefined) ??
        artistsById[artist.id] ??
        (canonId ? artistsById[canonId] : undefined);

      if (existing) {
        const merged: Artist = {
          ...existing,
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
          status: mergeArtistStatus(existing.status, artist.status),
        };
        artistsById[existing.id] = merged;
        artistIdAlias.set(artist.id, existing.id);
        continue;
      }

      registerBaseArtist(
        {
          ...artist,
          tags: [...artist.tags],
        },
        canonKey
      );
    }
  }

  const venuesById: Record<string, Venue> = {};
  for (const venue of bundle.feed.venues) {
    if (venuesById[venue.id]) continue;
    venuesById[venue.id] = { ...venue, followed: false };
  }
  for (const venue of archiveBundle.venues) {
    if (venuesById[venue.id]) continue;
    venuesById[venue.id] = { ...venue, followed: false };
  }

  const eventsById: Record<string, Event> = {};
  const upcomingArtistIds = new Set<string>();
  const upcomingEventIds = new Set<string>();
  const baseIntentEventIds: string[] = [];

  const eventGroups: Event[][] = [bundle.feed.events, archiveBundle.events];
  for (const group of eventGroups) {
    for (const event of group) {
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
      const canEnrichTags =
        event.lineup.length <= 2 &&
        Boolean(event.inferredTags && event.inferredTags.length > 0);

      for (const entry of event.lineup) {
        let resolvedArtistId =
          artistIdAlias.get(entry.artistId) ?? entry.artistId;
        let existing = resolvedArtistId
          ? artistsById[resolvedArtistId]
          : undefined;
        if (!existing && entry.artistName) {
          const canonKey = getCanonKey(entry.artistName);
          const canonId = canonKey
            ? artistIdByCanonKey.get(canonKey)
            : undefined;
          if (canonId) existing = artistsById[canonId];
        }

        if (existing) {
          resolvedArtistId = existing.id;
        } else if (entry.artistName) {
          const canonKey = getCanonKey(entry.artistName);
          registerBaseArtist(
            {
              id: resolvedArtistId,
              name: entry.artistName,
              status: 'neutral',
              source: 'manual',
              tags: canEnrichTags ? [...event.inferredTags!] : [],
            },
            canonKey
          );
        }

        if (canEnrichTags && artistsById[resolvedArtistId]) {
          const currentArtist = artistsById[resolvedArtistId];
          const enrichedTags = mergeArtistTags(
            currentArtist.tags,
            event.inferredTags
          );
          if (enrichedTags.length !== currentArtist.tags.length) {
            artistsById[resolvedArtistId] = {
              ...currentArtist,
              tags: enrichedTags,
            };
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

      const resolvedEvent: Event = {
        ...event,
        lineup: resolvedLineup,
      };
      eventsById[event.id] = resolvedEvent;

      if (!resolvedEvent.hidden) {
        if (resolvedEvent.intent) {
          baseIntentEventIds.push(resolvedEvent.id);
        }
        if (resolvedEvent.source !== 'past_archive') {
          const endDateKey = (
            resolvedEvent.endsAt ?? resolvedEvent.startsAt
          ).slice(0, 10);
          if (endDateKey && endDateKey >= todayKey) {
            upcomingEventIds.add(resolvedEvent.id);
            for (const line of resolvedLineup) {
              if (line.artistId) {
                upcomingArtistIds.add(line.artistId);
              }
            }
          }
        }
      }
    }
  }

  const baseRatedArtistIds: string[] = [];
  for (const artist of Object.values(artistsById)) {
    if (artist.status !== 'neutral') {
      baseRatedArtistIds.push(artist.id);
    }
  }

  cachedBaseCatalog = {
    feedRef: bundle.feed,
    seedArtistsRef: bundle.seedArtists,
    todayKey,
    artistsById,
    venuesById,
    eventsById,
    artistIdAlias,
    artistIdByNormName,
    artistIdByCanonKey,
    artistEntriesByFirstChar,
    baseRatedArtistIds,
    baseIntentEventIds,
    upcomingArtistIds,
    upcomingEventIds,
    catalogArtistCount,
  };

  return cachedBaseCatalog;
}

/**
 * Merges the (cached) base catalog with the active profile's overrides and produces
 * all O(1) derived indices in a single pass with zero redundant artist scans.
 */
export function mergeSeedWithOverridesAndIndices(
  bundle: RawSeedBundle,
  overrides: PersistedUserOverrides,
  catalogVersion: number,
  todayKey = getTodayDateKey()
): {
  artistsById: Record<string, Artist>;
  venuesById: Record<string, Venue>;
  eventsById: Record<string, Event>;
  indices: AppDerivedIndices;
} {
  const base = resolveBaseCatalog(bundle, todayKey);
  const artistsById: Record<string, Artist> = { ...base.artistsById };
  const eventsById: Record<string, Event> = { ...base.eventsById };
  let venuesById: Record<string, Venue> = base.venuesById;
  let venuesCloned = false;

  let artistIdByNormName: Map<string, string> = base.artistIdByNormName;
  let artistIdByCanonKey: Map<string, string> = base.artistIdByCanonKey;
  let nameMapsCloned = false;
  let catalogArtistCount = base.catalogArtistCount;

  const ensureMutableNameMaps = () => {
    if (!nameMapsCloned) {
      artistIdByNormName = new Map(base.artistIdByNormName);
      artistIdByCanonKey = new Map(base.artistIdByCanonKey);
      nameMapsCloned = true;
    }
  };

  const touchedArtistIds = new Set<string>(base.baseRatedArtistIds);

  // 1. Apply status overrides (resolving any raw/aliased IDs in O(1))
  const effectiveStatusById = new Map<string, ArtistStatus>();
  for (const [rawId, status] of Object.entries(overrides.artistStatuses)) {
    const targetId = base.artistIdAlias.get(rawId) ?? rawId;
    const prev = effectiveStatusById.get(targetId);
    effectiveStatusById.set(
      targetId,
      prev ? mergeArtistStatus(prev, status) : status
    );
  }

  for (const [targetId, status] of effectiveStatusById.entries()) {
    const existing = artistsById[targetId];
    if (!existing) continue;
    if (existing.status !== status) {
      artistsById[targetId] = { ...existing, status };
    }
    touchedArtistIds.add(targetId);
  }

  // 2. Apply user-added artists (matching existing catalog entries via Tier-1 canon key
  // and fast bucketed Tier-2 typo fallback so stale persisted variants like
  // "Red Hot Chilli Peppers" or "Bicep Live" collapse cleanly into canonical artists)
  for (const [id, addedArtist] of Object.entries(overrides.addedArtists)) {
    if (!addedArtist) continue;
    const canonKey =
      canonicalArtistKey(addedArtist.name) ||
      normalizeArtistName(addedArtist.name);
    const aliasedId =
      base.artistIdAlias.get(addedArtist.id) ?? base.artistIdAlias.get(id);
    const canonId = canonKey ? artistIdByCanonKey.get(canonKey) : undefined;
    let existing =
      (aliasedId ? artistsById[aliasedId] : undefined) ??
      artistsById[addedArtist.id] ??
      (canonId ? artistsById[canonId] : undefined);

    if (!existing && canonKey.length >= 5) {
      const bucket = base.artistEntriesByFirstChar.get(canonKey[0]);
      if (bucket) {
        for (const entry of bucket) {
          if (Math.abs(entry.canonKey.length - canonKey.length) > 2) continue;
          const candidate = artistsById[entry.id];
          if (
            candidate &&
            areArtistNamesTypoVariants(addedArtist.name, candidate.name)
          ) {
            existing = candidate;
            break;
          }
        }
      }
    }

    const statusOverride =
      overrides.artistStatuses[id] ?? overrides.artistStatuses[addedArtist.id];

    if (existing) {
      // If the user explicitly reset the canonical artist back to `neutral`,
      // don't let a stale duplicate snapshot resurrect an old vote.
      const canonicalExplicitlyCleared =
        existing.id !== id &&
        existing.id !== addedArtist.id &&
        overrides.artistStatuses[existing.id] === 'neutral';
      const nextStatus = canonicalExplicitlyCleared
        ? existing.status
        : mergeArtistStatus(
            existing.status,
            statusOverride ?? addedArtist.status
          );
      const nextTags =
        existing.tags.length > 0 ? existing.tags : addedArtist.tags;
      const nextSimilar =
        existing.similarArtists && existing.similarArtists.length > 0
          ? existing.similarArtists
          : addedArtist.similarArtists;

      if (
        nextStatus !== existing.status ||
        nextTags !== existing.tags ||
        nextSimilar !== existing.similarArtists
      ) {
        artistsById[existing.id] = {
          ...existing,
          tags: nextTags,
          similarArtists: nextSimilar,
          status: nextStatus,
        };
      }
      touchedArtistIds.add(existing.id);
    } else {
      const created: Artist = {
        ...addedArtist,
        tags: [...addedArtist.tags],
        status: statusOverride ?? addedArtist.status,
      };
      artistsById[created.id] = created;
      catalogArtistCount += 1;
      ensureMutableNameMaps();
      const norm = normalizeArtistName(created.name);
      if (norm && !artistIdByNormName.has(norm)) {
        artistIdByNormName.set(norm, created.id);
      }
      if (canonKey && !artistIdByCanonKey.has(canonKey)) {
        artistIdByCanonKey.set(canonKey, created.id);
      }
      touchedArtistIds.add(created.id);
    }
  }

  // 2.5. Re-inject user-saved event snapshots (marked `interested` or `attended`)
  // that have aged out of `events.json` so personal history is never lost.
  for (const [savedId, savedEvent] of Object.entries(
    overrides.savedEvents ?? {}
  )) {
    if (!savedEvent || !savedEvent.id || eventsById[savedId]) continue;
    const intentOverride = overrides.eventIntents[savedId];
    if (intentOverride !== 'interested' && intentOverride !== 'attended') {
      continue;
    }

    if (!venuesById[savedEvent.venueId]) {
      if (!venuesCloned) {
        venuesById = { ...base.venuesById };
        venuesCloned = true;
      }
      venuesById[savedEvent.venueId] = {
        id: savedEvent.venueId,
        name: savedEvent.venueName || savedEvent.municipality || savedEvent.venueId,
        city: savedEvent.municipality || DEFAULT_HOME_LOCATION.city,
        country: 'España',
        lat: savedEvent.venueLat ?? DEFAULT_HOME_LOCATION.lat,
        lng: savedEvent.venueLng ?? DEFAULT_HOME_LOCATION.lng,
        followed: false,
      };
    }

    const resolvedLineup: EventLineupEntry[] = [];
    for (const entry of savedEvent.lineup ?? []) {
      const aliasedId = base.artistIdAlias.get(entry.artistId) ?? entry.artistId;
      let existing = artistsById[aliasedId];
      if (!existing && entry.artistName) {
        const canonKey =
          canonicalArtistKey(entry.artistName) ||
          normalizeArtistName(entry.artistName);
        const canonId = canonKey ? artistIdByCanonKey.get(canonKey) : undefined;
        if (canonId) existing = artistsById[canonId];
      }
      if (!existing && entry.artistName) {
        const created: Artist = {
          id: aliasedId,
          name: entry.artistName,
          status: 'neutral',
          source: 'manual',
          tags: [],
        };
        artistsById[created.id] = created;
        existing = created;
      }
      resolvedLineup.push({
        ...entry,
        artistId: existing?.id ?? aliasedId,
        artistName: existing?.name ?? entry.artistName,
      });
    }

    eventsById[savedId] = {
      ...savedEvent,
      lineup: resolvedLineup.length > 0 ? resolvedLineup : savedEvent.lineup,
      intent: intentOverride,
    };
  }

  // 3. Apply event intent overrides in O(intents)
  const touchedEventIds = new Set<string>(base.baseIntentEventIds);
  for (const [eventId, rawIntent] of Object.entries(overrides.eventIntents)) {
    const existing = eventsById[eventId];
    if (!existing) continue;
    const nextIntent = rawIntent ?? undefined;
    if (existing.intent !== nextIntent) {
      eventsById[eventId] = { ...existing, intent: nextIntent };
    }
    touchedEventIds.add(eventId);
  }

  // 4. Build O(1) rated & intent index sets from touched IDs only (O(R + I))
  const ratedArtistIds = new Set<string>();
  const idolArtistIds = new Set<string>();
  const loveArtistIds = new Set<string>();
  const likeArtistIds = new Set<string>();
  const mutedArtistIds = new Set<string>();

  for (const artistId of touchedArtistIds) {
    const artist = artistsById[artistId];
    if (!artist) continue;
    if (artist.status === 'idol') {
      ratedArtistIds.add(artistId);
      idolArtistIds.add(artistId);
    } else if (artist.status === 'love') {
      ratedArtistIds.add(artistId);
      loveArtistIds.add(artistId);
    } else if (artist.status === 'like') {
      ratedArtistIds.add(artistId);
      likeArtistIds.add(artistId);
    } else if (artist.status === 'muted') {
      ratedArtistIds.add(artistId);
      mutedArtistIds.add(artistId);
    }
  }

  const interestedEventIds = new Set<string>();
  const attendedEventIds = new Set<string>();
  const passedEventIds = new Set<string>();

  for (const eventId of touchedEventIds) {
    const event = eventsById[eventId];
    if (!event || event.hidden) continue;
    if (event.intent === 'interested') {
      interestedEventIds.add(eventId);
    } else if (event.intent === 'attended') {
      attendedEventIds.add(eventId);
    } else if (event.intent === 'passed') {
      passedEventIds.add(eventId);
    }
  }

  return {
    artistsById,
    venuesById,
    eventsById,
    indices: {
      ratedArtistIds,
      idolArtistIds,
      loveArtistIds,
      likeArtistIds,
      mutedArtistIds,
      ratedCounts: {
        idol: idolArtistIds.size,
        love: loveArtistIds.size,
        like: likeArtistIds.size,
        muted: mutedArtistIds.size,
        total: ratedArtistIds.size,
      },
      upcomingArtistIds: base.upcomingArtistIds,
      upcomingEventIds: base.upcomingEventIds,
      upcomingIndexDateKey: todayKey,
      interestedEventIds,
      attendedEventIds,
      passedEventIds,
      artistIdByNormName,
      artistIdByCanonKey,
      catalogArtistCount,
      catalogVersion,
    },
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
  const { artistsById, venuesById, eventsById } =
    mergeSeedWithOverridesAndIndices(bundle, overrides, 0);
  return { artistsById, venuesById, eventsById };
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

  const hydratedTagOverrides: Record<string, TagPreferenceOverride> = {};
  if (parsed.tagOverrides && typeof parsed.tagOverrides === 'object') {
    for (const [key, val] of Object.entries(parsed.tagOverrides)) {
      if (val === 'neutral' || val === 'muted') {
        hydratedTagOverrides[key] = val;
      }
    }
  }

  const hydratedSavedEvents: Record<string, Event> = {};
  if (parsed.savedEvents && typeof parsed.savedEvents === 'object') {
    for (const [id, ev] of Object.entries(parsed.savedEvents)) {
      if (
        ev &&
        typeof ev === 'object' &&
        typeof ev.id === 'string' &&
        typeof ev.title === 'string' &&
        typeof ev.startsAt === 'string' &&
        typeof ev.venueId === 'string' &&
        Array.isArray(ev.lineup)
      ) {
        hydratedSavedEvents[id] = {
          ...ev,
          intent: undefined,
          hidden: undefined,
        };
      }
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
    tagOverrides: hydratedTagOverrides,
    savedEvents: hydratedSavedEvents,
    // Existing already-onboarded profiles skip the first-time tour; fresh profiles see it after onboarding
    radarTourSeen:
      typeof parsed.radarTourSeen === 'boolean'
        ? parsed.radarTourSeen
        : Boolean(parsed.onboardingCompleted),
  };
}
