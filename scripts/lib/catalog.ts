import { MOCK_ARTISTS } from '../../src/data/mockArtists';
import { MOCK_VENUES } from '../../src/data/mockVenues';
import {
  buildArtistCanonicalMap,
  canonicalArtistKey,
  type ArtistNameObservation,
} from '../../src/adapters/shared/artistCanonicalization';
import {
  deduplicateEventsWithStats,
  type DeduplicationResult,
} from '../../src/adapters/shared/deduplication';
import {
  isUpcomingOrToday,
  normalizeText,
  resolveVenue,
  slugify,
} from '../../src/adapters/shared/normalization';
import type {
  Artist,
  Event,
  EventLineupEntry,
  EventsFeedPayload,
  EventSource,
  Venue,
} from '../../src/types';

export interface FeedSourceSnapshot {
  sourceId: EventSource;
  events: Event[];
  venues: Venue[];
  artists?: Artist[];
}

export interface AssembleFeedOptions {
  now?: Date;
  includeCanonicalLocalVenues?: boolean;
  knownArtists?: Artist[];
}

export interface AssembleFeedResult {
  payload: EventsFeedPayload;
  dedupe: DeduplicationResult;
  rawEventCount: number;
  droppedPastCount: number;
  droppedMockCount: number;
}

const LOCAL_CANONICAL_CITIES = new Set([
  'bilbao',
  'barakaldo',
  'erandio',
  'donostia',
  'vitoria-gasteiz',
  'pamplona',
  'getxo',
  'basauri',
  'biarritz',
]);

function isLocalCanonicalVenue(venue: Venue): boolean {
  return LOCAL_CANONICAL_CITIES.has(normalizeText(venue.city));
}

function preferMixedCaseName(a: string, b: string): string {
  const aAllCaps = a.length > 4 && a === a.toUpperCase() && a !== a.toLowerCase();
  const bAllCaps = b.length > 4 && b === b.toUpperCase() && b !== b.toLowerCase();
  if (aAllCaps && !bAllCaps) return b;
  if (bAllCaps && !aAllCaps) return a;
  return a;
}

function mergeTags(existing: string[], incoming?: string[]): string[] {
  if (!incoming || incoming.length === 0) return existing;
  const seen = new Set(existing.map(normalizeText));
  const merged = [...existing];
  for (const tag of incoming) {
    const trimmed = tag.trim();
    const key = normalizeText(trimmed);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    merged.push(trimmed);
    if (merged.length >= 10) break;
  }
  return merged;
}

function stripUndefinedFields<T extends object>(obj: T): T {
  const cleaned: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned as T;
}

function mergeVenueRecord(existing: Venue | undefined, incoming: Venue): Venue {
  if (!existing) {
    return stripUndefinedFields({ ...incoming });
  }
  return stripUndefinedFields({
    ...existing,
    name: existing.name || incoming.name,
    city: existing.city || incoming.city,
    country: existing.country || incoming.country,
    neighborhood: existing.neighborhood ?? incoming.neighborhood,
    capacity: existing.capacity ?? incoming.capacity,
    sourceUrl: existing.sourceUrl ?? incoming.sourceUrl,
  });
}

function sanitizeEventForFeed(event: Event): Event {
  const cleanUrl =
    event.url &&
    /^https?:\/\/\S+$/i.test(event.url.trim()) &&
    !/conciertosultrasonicos\.blogspot\./i.test(event.url)
      ? event.url.trim()
      : undefined;

  const cleanImageUrl =
    event.imageUrl && /^https?:\/\/\S+$/i.test(event.imageUrl.trim())
      ? event.imageUrl.trim()
      : undefined;

  return stripUndefinedFields({
    id: event.id,
    title: event.title.trim(),
    kind: event.kind,
    venueId: event.venueId,
    startsAt: event.startsAt,
    endsAt: event.endsAt,
    lineup: event.lineup.map((entry) =>
      stripUndefinedFields({
        artistId: entry.artistId,
        artistName: entry.artistName?.trim() || undefined,
        day: entry.day,
        role: entry.role,
      })
    ),
    url: cleanUrl,
    source: event.source,
    priceLabel: event.priceLabel?.trim() || undefined,
    soldOut: event.soldOut ? true : undefined,
    imageUrl: cleanImageUrl,
    inferredTags:
      event.inferredTags && event.inferredTags.length > 0
        ? event.inferredTags
        : undefined,
    venueName: event.venueName?.trim() || undefined,
    municipality: event.municipality?.trim() || undefined,
    venueLat: event.venueLat,
    venueLng: event.venueLng,
  });
}

export const VENUES_JSON_FALLBACK_PREFIXES = [
  'vn-lasttour-',
  'vn-primaveratours-',
  'vn-dabadaba-',
  'vn-santana27-',
  'vn-kafe-antzokia-',
  'vn-stereorocks-',
  'vn-dantz-',
  'vn-lumiere-',
  'vn-whan-',
  'vn-planomato-',
  'vn-fever-',
  'vn-jimmyjazz-',
  'vn-zentral-',
  'vn-atabal-',
  'vn-noiz-',
  'vn-club-',
] as const;

const PARTIAL_OUTAGE_RATIO_THRESHOLD = 0.35;
const PARTIAL_OUTAGE_MIN_PREV_EVENTS = 20;

export interface PreviousFeedFallbackResult {
  snapshots: FeedSourceSnapshot[];
  preservedByKey: Record<string, number>;
}

/**
 * Protects daily/CI feed builds against transient provider outages, missing CI secrets
 * (e.g. `SKIDDLE_API_KEY`), or cloud-IP WAF blocks (e.g. `lasttour.org` blocking GitHub
 * Actions runners): when a provider returns 0 events (error/skipped) or a `venues_json`
 * sub-source prefix drops to 0, preserves its still-upcoming events from the previous
 * committed `public/events.json` instead of silently wiping them out.
 */
export function applyPreviousFeedFallback(params: {
  freshSnapshots: FeedSourceSnapshot[];
  previousPayload: EventsFeedPayload | null;
  now?: Date;
}): PreviousFeedFallbackResult {
  const { freshSnapshots, previousPayload } = params;
  if (!previousPayload || !Array.isArray(previousPayload.events) || previousPayload.events.length === 0) {
    return { snapshots: freshSnapshots, preservedByKey: {} };
  }

  const now = params.now ?? new Date();
  const prevVenuesById = new Map<string, Venue>(
    (previousPayload.venues ?? []).map((v) => [v.id, v])
  );
  const prevArtistsById = new Map<string, Artist>(
    (previousPayload.artists ?? []).map((a) => [a.id, a])
  );

  const collectReferenced = (events: Event[]): { venues: Venue[]; artists: Artist[] } => {
    const venues = new Map<string, Venue>();
    const artists = new Map<string, Artist>();
    for (const ev of events) {
      const v = prevVenuesById.get(ev.venueId);
      if (v) venues.set(v.id, v);
      for (const entry of ev.lineup ?? []) {
        const a = prevArtistsById.get(entry.artistId);
        if (a) artists.set(a.id, a);
      }
    }
    return {
      venues: Array.from(venues.values()),
      artists: Array.from(artists.values()),
    };
  };

  const nextSnapshots: FeedSourceSnapshot[] = freshSnapshots.map((s) => ({
    ...s,
    events: [...s.events],
    venues: [...s.venues],
    artists: s.artists ? [...s.artists] : [],
  }));
  const preservedByKey: Record<string, number> = {};

  const freshBySource = new Map<EventSource, FeedSourceSnapshot>(
    nextSnapshots.map((s) => [s.sourceId, s])
  );

  // 1. Source-level preservation: if a source from previousPayload produced 0 fresh events,
  // carry forward its still-upcoming events.
  const prevUpcomingBySource = new Map<EventSource, Event[]>();
  for (const ev of previousPayload.events) {
    if (ev.source === 'mock') continue;
    if (!isUpcomingOrToday(ev.endsAt ?? ev.startsAt, now)) continue;
    const list = prevUpcomingBySource.get(ev.source) ?? [];
    list.push(ev);
    prevUpcomingBySource.set(ev.source, list);
  }

  for (const [sourceId, prevEvents] of prevUpcomingBySource.entries()) {
    const fresh = freshBySource.get(sourceId);
    if (!fresh || fresh.events.length === 0) {
      const refs = collectReferenced(prevEvents);
      if (fresh) {
        fresh.events.push(...prevEvents);
        fresh.venues.push(...refs.venues);
        fresh.artists = [...(fresh.artists ?? []), ...refs.artists];
      } else {
        const fallbackSnapshot: FeedSourceSnapshot = {
          sourceId,
          events: prevEvents,
          venues: refs.venues,
          artists: refs.artists,
        };
        nextSnapshots.push(fallbackSnapshot);
        freshBySource.set(sourceId, fallbackSnapshot);
      }
      preservedByKey[sourceId] = prevEvents.length;
    } else if (
      prevEvents.length >= PARTIAL_OUTAGE_MIN_PREV_EVENTS &&
      fresh.events.length < prevEvents.length * PARTIAL_OUTAGE_RATIO_THRESHOLD
    ) {
      // Partial outage guard (e.g. mid-run 429 dropped a multi-page/multi-area source by >65%)
      const freshIds = new Set(fresh.events.map((ev) => ev.id));
      const missingPrev = prevEvents.filter((ev) => !freshIds.has(ev.id));
      if (missingPrev.length > 0) {
        const refs = collectReferenced(missingPrev);
        fresh.events.push(...missingPrev);
        fresh.venues.push(...refs.venues);
        fresh.artists = [...(fresh.artists ?? []), ...refs.artists];
        preservedByKey[`${sourceId}:partial`] = missingPrev.length;
      }
    }
  }

  // 2. Sub-source preservation inside `venues_json` (e.g. Last Tour blocked on CI while
  // Santana 27 / Dabadaba / Kafe Antzokia / Primavera Tours succeeded).
  const venuesSnapshot = freshBySource.get('venues_json');
  const prevVenuesEvents = prevUpcomingBySource.get('venues_json') ?? [];
  if (venuesSnapshot && venuesSnapshot.events.length > 0 && prevVenuesEvents.length > 0) {
    for (const prefix of VENUES_JSON_FALLBACK_PREFIXES) {
      const hasFreshForPrefix = venuesSnapshot.events.some((ev) =>
        ev.id.startsWith(prefix)
      );
      if (hasFreshForPrefix) continue;

      const prevForPrefix = prevVenuesEvents.filter((ev) =>
        ev.id.startsWith(prefix)
      );
      if (prevForPrefix.length === 0) continue;

      const refs = collectReferenced(prevForPrefix);
      venuesSnapshot.events.push(...prevForPrefix);
      venuesSnapshot.venues.push(...refs.venues);
      venuesSnapshot.artists = [...(venuesSnapshot.artists ?? []), ...refs.artists];
      preservedByKey[`venues_json:${prefix}`] = prevForPrefix.length;
    }
  }

  return { snapshots: nextSnapshots, preservedByKey };
}

/**
 * Consolidates raw multi-source snapshots into a clean, neutral, referentially
 * valid `EventsFeedPayload` (schemaVersion: 1).
 */
export function assembleEventsFeed(
  snapshots: FeedSourceSnapshot[],
  options?: AssembleFeedOptions
): AssembleFeedResult {
  const now = options?.now ?? new Date();
  const includeCanonicalLocalVenues =
    options?.includeCanonicalLocalVenues ?? true;
  const knownArtists = options?.knownArtists ?? MOCK_ARTISTS;

  let rawEventCount = 0;
  let droppedPastCount = 0;
  let droppedMockCount = 0;

  const candidateEvents: Event[] = [];
  const providerVenuesById = new Map<string, Venue>();
  const providerArtistsById = new Map<string, Artist>();

  for (const snapshot of snapshots) {
    for (const venue of snapshot.venues) {
      providerVenuesById.set(
        venue.id,
        mergeVenueRecord(providerVenuesById.get(venue.id), venue)
      );
    }

    for (const artist of snapshot.artists ?? []) {
      const existing = providerArtistsById.get(artist.id);
      providerArtistsById.set(artist.id, {
        ...artist,
        status: 'neutral',
        tags: mergeTags(existing?.tags ?? [], artist.tags),
      });
    }

    for (const event of snapshot.events) {
      rawEventCount += 1;
      if (event.source === 'mock') {
        droppedMockCount += 1;
        continue;
      }
      if (!isUpcomingOrToday(event.endsAt ?? event.startsAt, now)) {
        droppedPastCount += 1;
        continue;
      }
      if (!event.lineup || event.lineup.length === 0) {
        continue;
      }
      candidateEvents.push(sanitizeEventForFeed(event));
    }
  }

  const dedupe = deduplicateEventsWithStats(candidateEvents);

  // 1. Canonical venues map:
  // Always keep canonical local Basque venues so the Salas tab stays complete,
  // plus every canonical/live venue actually referenced by an event in the feed.
  const canonicalVenuesById = new Map<string, Venue>(
    MOCK_VENUES.map((venue) => [venue.id, { ...venue }])
  );
  const venuesById = new Map<string, Venue>();

  if (includeCanonicalLocalVenues) {
    for (const venue of MOCK_VENUES) {
      if (isLocalCanonicalVenue(venue)) {
        venuesById.set(venue.id, stripUndefinedFields({ ...venue }));
      }
    }
  }

  // 2. Seed canonical artist name lookup (forced neutral so the feed never injects tastes)
  // Merges tags and externalIds (e.g. Spotify IDs from Skiddle) across curated + provider artists,
  // and consolidates formatting/typo variants (e.g. "Fito & Fitipaldis" vs "Fito y Fitipaldis",
  // "CHRIS STASSY" vs "Chris Stussy", "Julian Anthony (DJ)" vs "Julian Anthony").
  const artistObservations: ArtistNameObservation[] = [];
  for (const artist of knownArtists) {
    if (artist.name.trim()) {
      artistObservations.push({ name: artist.name, weight: 5, preferred: true });
    }
  }
  for (const artist of providerArtistsById.values()) {
    if (artist.name.trim()) {
      artistObservations.push({ name: artist.name, weight: 2 });
    }
  }
  for (const event of dedupe.events) {
    for (const entry of event.lineup) {
      if (entry.artistName?.trim()) {
        artistObservations.push({ name: entry.artistName, weight: 1 });
      }
    }
  }

  const artistCanonMap = buildArtistCanonicalMap(artistObservations);
  const resolveCanonicalArtist = (
    rawName: string
  ): { canonicalKey: string; canonicalName: string } => {
    const rawKey = canonicalArtistKey(rawName);
    if (!rawKey) {
      return { canonicalKey: normalizeText(rawName), canonicalName: rawName };
    }
    const clusterKey = artistCanonMap.keyToCanonicalKey.get(rawKey) ?? rawKey;
    const canonicalName =
      artistCanonMap.canonicalNameByKey.get(clusterKey) ?? rawName;
    return { canonicalKey: clusterKey, canonicalName };
  };

  const knownByCanonicalKey = new Map<string, Artist>();
  const knownById = new Map<string, Artist>();
  for (const artist of [...knownArtists, ...providerArtistsById.values()]) {
    const cleanName = artist.name.trim();
    const { canonicalKey, canonicalName } = resolveCanonicalArtist(cleanName);
    if (!canonicalKey) continue;

    const existing =
      knownById.get(artist.id) ?? knownByCanonicalKey.get(canonicalKey);
    if (existing) {
      const mergedExternalIds =
        existing.externalIds || artist.externalIds
          ? stripUndefinedFields({
              ...artist.externalIds,
              ...existing.externalIds,
            })
          : undefined;
      const mergedArtist: Artist = stripUndefinedFields({
        ...existing,
        tags: mergeTags(existing.tags, artist.tags),
        bio: existing.bio ?? artist.bio,
        externalIds: mergedExternalIds,
      });
      knownById.set(mergedArtist.id, mergedArtist);
      knownById.set(artist.id, mergedArtist);
      knownByCanonicalKey.set(canonicalKey, mergedArtist);
    } else {
      const isCuratedId = Boolean(artist.id && !artist.id.startsWith('a-live-'));
      const resolvedKnownId = isCuratedId
        ? artist.id
        : `a-live-${slugify(canonicalName) || slugify(cleanName) || 'concierto'}`;
      const neutralArtist: Artist = stripUndefinedFields({
        id: resolvedKnownId,
        name: isCuratedId ? cleanName : canonicalName,
        status: 'neutral',
        source: artist.source ?? 'manual',
        tags: [...(artist.tags ?? [])],
        similarArtists:
          artist.similarArtists && artist.similarArtists.length > 0
            ? [...artist.similarArtists]
            : undefined,
        bio: artist.bio,
        externalIds: artist.externalIds,
      });
      knownById.set(neutralArtist.id, neutralArtist);
      knownById.set(artist.id, neutralArtist);
      knownByCanonicalKey.set(canonicalKey, neutralArtist);
    }
  }

  const artistsById = new Map<string, Artist>();
  const artistIdByCanonicalKey = new Map<string, string>();
  const finalizedEvents: Event[] = [];

  for (const event of dedupe.events) {
    // Ensure venue exists in venuesById and keep event venue metadata in sync
    let venue =
      venuesById.get(event.venueId) ??
      canonicalVenuesById.get(event.venueId) ??
      providerVenuesById.get(event.venueId);

    if (!venue) {
      venue = resolveVenue({
        rawVenueName: event.venueName ?? event.municipality ?? 'Euskadi',
        municipality: event.municipality,
        lat: event.venueLat,
        lng: event.venueLng,
      });
    } else if (providerVenuesById.has(venue.id)) {
      venue = mergeVenueRecord(venue, providerVenuesById.get(venue.id)!);
    }

    venuesById.set(venue.id, stripUndefinedFields({ ...venue }));

    // Canonicalize lineup artists and populate neutral artist catalog
    const canonicalLineup: EventLineupEntry[] = [];
    const seenInEvent = new Set<string>();

    for (const entry of event.lineup) {
      const rawName = (
        entry.artistName ??
        knownById.get(entry.artistId)?.name ??
        entry.artistId.replace(/^a-(?:live-)?/, '').replace(/-/g, ' ')
      ).trim();
      const { canonicalKey, canonicalName } = resolveCanonicalArtist(rawName);
      if (!canonicalKey) continue;

      const known =
        knownById.get(entry.artistId) ?? knownByCanonicalKey.get(canonicalKey);

      let resolvedId: string;
      if (known) {
        resolvedId = known.id;
      } else if (artistIdByCanonicalKey.has(canonicalKey)) {
        resolvedId = artistIdByCanonicalKey.get(canonicalKey)!;
      } else {
        const slug = slugify(canonicalName) || slugify(rawName) || 'concierto';
        resolvedId =
          entry.artistId && !entry.artistId.startsWith('a-live-')
            ? entry.artistId
            : `a-live-${slug}`;
      }

      artistIdByCanonicalKey.set(canonicalKey, resolvedId);

      const existingArtist = artistsById.get(resolvedId);
      const eventDerivedTags =
        event.lineup.length <= 2 ? event.inferredTags : undefined;

      if (!existingArtist) {
        const baseTags = known ? [...known.tags] : [];
        artistsById.set(
          resolvedId,
          stripUndefinedFields({
            id: resolvedId,
            name: known ? known.name : canonicalName,
            status: 'neutral',
            source: 'manual',
            tags: mergeTags(baseTags, eventDerivedTags),
            similarArtists: known?.similarArtists,
            bio: known?.bio,
            externalIds: known?.externalIds,
          })
        );
      } else {
        artistsById.set(
          resolvedId,
          stripUndefinedFields({
            ...existingArtist,
            name: preferMixedCaseName(existingArtist.name, canonicalName),
            tags: mergeTags(existingArtist.tags, eventDerivedTags),
            similarArtists: existingArtist.similarArtists ?? known?.similarArtists,
          })
        );
      }

      const lineupDedupKey = `${resolvedId}::${entry.day ?? ''}`;
      if (seenInEvent.has(lineupDedupKey)) continue;
      seenInEvent.add(lineupDedupKey);

      canonicalLineup.push(
        stripUndefinedFields({
          artistId: resolvedId,
          artistName: artistsById.get(resolvedId)!.name,
          day: entry.day,
          role: entry.role,
        })
      );
    }

    if (canonicalLineup.length === 0) continue;

    // Final safety guard: prevent single-day 1-2 artist gigs (e.g. tribute nights like
    // "Masters Of Rock XL - Festival de Tributos" or single-band cycle shows) from leaking
    // into the catalog as `kind: 'festival'` (curated watchlist entries are exempt).
    let finalKind = event.kind;
    if (
      finalKind === 'festival' &&
      event.source !== 'gemini_search' &&
      canonicalLineup.length <= 2
    ) {
      const normTitle = normalizeText(event.title);
      const isMultiDay = Boolean(
        event.endsAt && event.endsAt.slice(0, 10) > event.startsAt.slice(0, 10)
      );
      const isTributeOrSingleActFest =
        /\b(?:tributo|tributos|tribute|homenaje|covers?)\b/.test(normTitle);
      const hasKnownBrand =
        /\b(?:bbk\s+live|primavera\s+sound|dekmantel|dantz\s+festival|azkena\s+rock|sonar|kalorama|field\s+day|tomavistas|mad\s+cool|resurrection\s+fest|cruilla|low\s+festival|arenal\s+sound)\b/.test(
          normTitle
        );
      const hasGenericFestWord =
        !isTributeOrSingleActFest &&
        /\b(?:festival|fest|weekender)\b/.test(normTitle);

      const keepAsFestival =
        hasKnownBrand || (isMultiDay && hasGenericFestWord);
      if (!keepAsFestival) {
        const tagSet = new Set((event.inferredTags ?? []).map(normalizeText));
        finalKind =
          tagSet.has('club') ||
          tagSet.has('rave') ||
          event.source === 'resident_advisor'
            ? 'club'
            : 'concert';
      }
    }

    finalizedEvents.push(
      stripUndefinedFields({
        ...event,
        kind: finalKind,
        venueId: venue.id,
        venueName: venue.name,
        municipality: venue.city,
        venueLat: venue.lat,
        venueLng: venue.lng,
        lineup: canonicalLineup,
      })
    );
  }

  const sources = Array.from(
    new Set(finalizedEvents.map((event) => event.source))
  ).sort((a, b) => a.localeCompare(b));

  const venues = Array.from(venuesById.values()).sort((a, b) => {
    if (a.followed !== b.followed) return a.followed ? -1 : 1;
    const cityDiff = a.city.localeCompare(b.city);
    if (cityDiff !== 0) return cityDiff;
    const nameDiff = a.name.localeCompare(b.name);
    if (nameDiff !== 0) return nameDiff;
    return a.id.localeCompare(b.id);
  });

  const artists = Array.from(artistsById.values()).sort((a, b) => {
    const nameDiff = a.name.localeCompare(b.name);
    if (nameDiff !== 0) return nameDiff;
    return a.id.localeCompare(b.id);
  });

  const payload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: now.toISOString(),
    sources,
    venues,
    artists,
    events: finalizedEvents,
  };

  return {
    payload,
    dedupe,
    rawEventCount,
    droppedPastCount,
    droppedMockCount,
  };
}
