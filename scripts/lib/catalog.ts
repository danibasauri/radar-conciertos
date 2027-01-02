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
  CompactPastEvent,
  Event,
  EventLineupEntry,
  EventsFeedPayload,
  EventSource,
  PastEventsArchivePayload,
  Venue,
} from '../../src/types';
import { isNonMusicEventText, isNonMusicOnlyTags } from './sources/shared';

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
  /**
   * Optional rolling window (in days) of recent past events to retain inside
   * `events.json` (e.g. 14 days so users can still look up last weekend's gigs
   * or mark "Fui" retroactively). Defaults to 0 (upcoming only).
   */
  retainPastDays?: number;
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
    festivalSeriesId: event.festivalSeriesId?.trim() || undefined,
    editionYear:
      typeof event.editionYear === 'number' && Number.isFinite(event.editionYear)
        ? event.editionYear
        : undefined,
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

function isWithinRetainedPastWindow(
  isoDate: string,
  now: Date,
  retainPastDays: number
): boolean {
  if (retainPastDays <= 0) {
    return isUpcomingOrToday(isoDate, now);
  }
  const cutoff = new Date(now.getTime() - retainPastDays * 24 * 60 * 60 * 1000);
  return isUpcomingOrToday(isoDate, cutoff);
}

/**
 * Carries over recently ended events (`[now - retainPastDays, now)`) from the
 * previous feed so `public/events.json` keeps a short rolling history (e.g. 14 days)
 * even after live scrapers stop returning yesterday's gigs.
 */
export function collectRecentPastSnapshots(params: {
  previousPayload: EventsFeedPayload | null;
  retainPastDays: number;
  now?: Date;
}): { snapshots: FeedSourceSnapshot[]; carriedCount: number } {
  const { previousPayload, retainPastDays } = params;
  if (
    !previousPayload ||
    !Array.isArray(previousPayload.events) ||
    retainPastDays <= 0
  ) {
    return { snapshots: [], carriedCount: 0 };
  }

  const now = params.now ?? new Date();
  const prevVenuesById = new Map<string, Venue>(
    (previousPayload.venues ?? []).map((v) => [v.id, v])
  );
  const prevArtistsById = new Map<string, Artist>(
    (previousPayload.artists ?? []).map((a) => [a.id, a])
  );

  const bySource = new Map<
    EventSource,
    { events: Event[]; venues: Map<string, Venue>; artists: Map<string, Artist> }
  >();
  let carriedCount = 0;

  for (const ev of previousPayload.events) {
    if (!ev || ev.source === 'mock' || ev.source === 'past_archive') continue;
    const refDate = ev.endsAt ?? ev.startsAt;
    if (isUpcomingOrToday(refDate, now)) continue;
    if (!isWithinRetainedPastWindow(refDate, now, retainPastDays)) continue;

    let bucket = bySource.get(ev.source);
    if (!bucket) {
      bucket = { events: [], venues: new Map(), artists: new Map() };
      bySource.set(ev.source, bucket);
    }
    bucket.events.push(ev);
    carriedCount += 1;

    const v = prevVenuesById.get(ev.venueId);
    if (v) bucket.venues.set(v.id, v);
    for (const entry of ev.lineup ?? []) {
      const a = prevArtistsById.get(entry.artistId);
      if (a) bucket.artists.set(a.id, a);
    }
  }

  const snapshots: FeedSourceSnapshot[] = Array.from(bySource.entries()).map(
    ([sourceId, bucket]) => ({
      sourceId,
      events: bucket.events,
      venues: Array.from(bucket.venues.values()),
      artists: Array.from(bucket.artists.values()),
    })
  );

  return { snapshots, carriedCount };
}

function compactPastSemanticKey(item: CompactPastEvent): string {
  const dateKey = item.s.slice(0, 10);
  const primary = normalizeText(item.l[0] ?? item.t);
  return `${dateKey}::${item.v}::${primary}`;
}

export function toCompactPastEvent(
  event: Event,
  venuesById: Map<string, Venue>
): CompactPastEvent {
  const venue = venuesById.get(event.venueId);
  const venueName = venue?.name ?? event.venueName ?? event.venueId;
  const city = venue?.city ?? event.municipality ?? 'Bilbao';
  const country = venue?.country;
  const lat = venue?.lat ?? event.venueLat;
  const lng = venue?.lng ?? event.venueLng;
  const lineup = (event.lineup ?? [])
    .map((entry) => entry.artistName?.trim())
    .filter((name): name is string => Boolean(name));

  const compact: CompactPastEvent = {
    id: event.id,
    t: event.title,
    k: event.kind,
    s: event.startsAt,
    v: event.venueId,
    vn: venueName,
    c: city,
    l: lineup.length > 0 ? lineup : [event.title],
    src: event.source,
  };
  if (event.endsAt && event.endsAt.slice(0, 10) > event.startsAt.slice(0, 10)) {
    compact.e = event.endsAt;
  }
  if (country && normalizeText(country) !== 'espana') {
    compact.co = country;
  }
  if (typeof lat === 'number' && Number.isFinite(lat)) {
    compact.lat = Math.round(lat * 10_000) / 10_000;
  }
  if (typeof lng === 'number' && Number.isFinite(lng)) {
    compact.lng = Math.round(lng * 10_000) / 10_000;
  }
  return compact;
}

/**
 * Merges newly ended events into the compact `public/past-events.json` archive,
 * deduplicating by event ID and semantic identity (`date + venueId + primaryArtist`).
 */
export function mergePastEventsArchive(params: {
  existingArchive: PastEventsArchivePayload | null;
  candidatePayload: EventsFeedPayload | null;
  now?: Date;
}): { archive: PastEventsArchivePayload; addedCount: number } {
  const now = params.now ?? new Date();
  const byId = new Map<string, CompactPastEvent>();
  const seenSemantic = new Set<string>();

  for (const item of params.existingArchive?.events ?? []) {
    if (!item?.id || !item.t || !item.s) continue;
    if (byId.has(item.id)) continue;
    const semKey = compactPastSemanticKey(item);
    if (seenSemantic.has(semKey)) continue;
    byId.set(item.id, item);
    seenSemantic.add(semKey);
  }

  let addedCount = 0;
  if (params.candidatePayload && Array.isArray(params.candidatePayload.events)) {
    const venuesById = new Map<string, Venue>(
      (params.candidatePayload.venues ?? []).map((v) => [v.id, v])
    );
    for (const ev of params.candidatePayload.events) {
      if (!ev || ev.source === 'mock' || ev.source === 'past_archive') continue;
      if (isUpcomingOrToday(ev.endsAt ?? ev.startsAt, now)) continue;
      const compact = toCompactPastEvent(ev, venuesById);
      if (byId.has(compact.id)) continue;
      const semKey = compactPastSemanticKey(compact);
      if (seenSemantic.has(semKey)) continue;
      byId.set(compact.id, compact);
      seenSemantic.add(semKey);
      addedCount += 1;
    }
  }

  const sorted = Array.from(byId.values()).sort(
    (a, b) => b.s.localeCompare(a.s) || a.id.localeCompare(b.id)
  );

  return {
    archive: {
      schemaVersion: 1,
      updatedAt: now.toISOString(),
      events: sorted,
    },
    addedCount,
  };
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
  const retainPastDays = Math.max(0, options?.retainPastDays ?? 0);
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
      const mergedExternalIds =
        existing?.externalIds || artist.externalIds
          ? stripUndefinedFields({
              ...existing?.externalIds,
              ...artist.externalIds,
            })
          : undefined;
      const mergedSimilar =
        existing?.similarArtists?.length || artist.similarArtists?.length
          ? Array.from(
              new Set([
                ...(existing?.similarArtists ?? []),
                ...(artist.similarArtists ?? []),
              ])
            )
          : undefined;
      providerArtistsById.set(
        artist.id,
        stripUndefinedFields({
          ...existing,
          ...artist,
          status: 'neutral',
          tags: mergeTags(existing?.tags ?? [], artist.tags),
          bio: artist.bio ?? existing?.bio,
          externalIds: mergedExternalIds,
          similarArtists: mergedSimilar,
        })
      );
    }

    for (const event of snapshot.events) {
      rawEventCount += 1;
      if (event.source === 'mock') {
        droppedMockCount += 1;
        continue;
      }
      if (!isWithinRetainedPastWindow(event.endsAt ?? event.startsAt, now, retainPastDays)) {
        droppedPastCount += 1;
        continue;
      }
      if (!event.lineup || event.lineup.length === 0) {
        continue;
      }
      if (
        isNonMusicEventText(event.title) ||
        isNonMusicOnlyTags(event.inferredTags)
      ) {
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
      const mergedSimilar =
        existing.similarArtists?.length || artist.similarArtists?.length
          ? Array.from(
              new Set([
                ...(existing.similarArtists ?? []),
                ...(artist.similarArtists ?? []),
              ])
            )
          : undefined;
      const mergedArtist: Artist = stripUndefinedFields({
        ...existing,
        tags: mergeTags(existing.tags, artist.tags),
        bio: existing.bio ?? artist.bio,
        externalIds: mergedExternalIds,
        similarArtists: mergedSimilar,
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

/**
 * Strips redundant, losslessly derivable fields from `EventsFeedPayload` before
 * writing `public/events.json` to disk/CDN (~-19.4% raw / ~477 KB saved, 100%
 * backwards-compatible with existing APKs because every `venueId` and `artistId`
 * is present in `payload.venues[]` and `payload.artists[]`).
 *
 * Set `stripArtistDefaults: true` only after all active clients hydrate missing
 * `artist.status` / `artist.source` defaults (-182 KB extra).
 */
export function compactFeedPayloadForWire(
  payload: EventsFeedPayload,
  options?: { stripArtistDefaults?: boolean }
): EventsFeedPayload {
  const venues = payload.venues.map((venue) => {
    if (venue.followed === false) {
      const { followed: _, ...rest } = venue;
      return rest as Venue;
    }
    return venue;
  });

  const artists = options?.stripArtistDefaults
    ? payload.artists.map((artist) => {
        const next: Record<string, unknown> = { ...artist };
        if (next.status === 'neutral') delete next.status;
        if (next.source === 'manual') delete next.source;
        return next as unknown as Artist;
      })
    : payload.artists;

  const events = payload.events.map((event) => {
    const {
      venueName: _vn,
      municipality: _m,
      venueLat: _lat,
      venueLng: _lng,
      ...rest
    } = event;
    const compactLineup: EventLineupEntry[] = event.lineup.map((entry) =>
      stripUndefinedFields({
        artistId: entry.artistId,
        day: entry.day,
        role: entry.role && entry.role !== 'artist' ? entry.role : undefined,
      })
    );
    return stripUndefinedFields({
      ...rest,
      lineup: compactLineup,
    });
  });

  return {
    ...payload,
    venues,
    artists,
    events,
  };
}

/**
 * Post-enrichment guard that drops stand-up comedy / theatre / podcast events
 * detected either by title or by enrichment tags (`comedia`, `teatro`, `podcast`),
 * pruning any artists that are no longer referenced by remaining events.
 */
export function filterNonMusicEventsFromPayload(
  payload: EventsFeedPayload
): { payload: EventsFeedPayload; droppedCount: number } {
  const artistsById = new Map(payload.artists.map((a) => [a.id, a]));
  const keptEvents: Event[] = [];
  let droppedCount = 0;

  for (const event of payload.events) {
    const titleBlocked = isNonMusicEventText(event.title);
    const inferredBlocked = isNonMusicOnlyTags(event.inferredTags);
    const lineupArtists = event.lineup
      .map((entry) => artistsById.get(entry.artistId))
      .filter((a): a is Artist => Boolean(a));
    const lineupBlocked =
      lineupArtists.length > 0 &&
      lineupArtists.every(
        (artist) =>
          isNonMusicEventText(artist.name) || isNonMusicOnlyTags(artist.tags)
      );

    if (titleBlocked || inferredBlocked || lineupBlocked) {
      droppedCount += 1;
      continue;
    }
    keptEvents.push(event);
  }

  if (droppedCount === 0) {
    return { payload, droppedCount: 0 };
  }

  const referencedArtistIds = new Set<string>();
  for (const event of keptEvents) {
    for (const entry of event.lineup) {
      referencedArtistIds.add(entry.artistId);
    }
  }

  return {
    payload: {
      ...payload,
      events: keptEvents,
      artists: payload.artists.filter((a) => referencedArtistIds.has(a.id)),
    },
    droppedCount,
  };
}
