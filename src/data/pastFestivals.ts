import rawPastFestivals from '../../data/past-festivals.json';
import {
  buildArtistCanonicalMap,
  canonicalArtistKey,
  type ArtistNameObservation,
} from '../adapters/shared/artistCanonicalization';
import { normalizeText, slugify } from '../adapters/shared/normalization';
import type {
  Artist,
  Event,
  EventLineupEntry,
  PastFestivalsArchiveFile,
  Venue,
} from '../types';
import { MOCK_VENUES } from './mockVenues';

export interface PastFestivalsArchiveBundle {
  venues: Venue[];
  artists: Artist[];
  events: Event[];
}

const CANONICAL_VENUES_BY_ID = new Map<string, Venue>(
  MOCK_VENUES.map((venue) => [venue.id, venue])
);

/**
 * Pure mapper converting compact `PastFestivalsArchiveFile` JSON into normalized
 * `Event`, `Venue`, and neutral `Artist` records ready to merge into `AppState`.
 */
export function mapPastFestivalsArchiveToBundle(
  archive: PastFestivalsArchiveFile
): PastFestivalsArchiveBundle {
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const events: Event[] = [];
  const archiveArtistTags = archive.artistTags ?? {};

  // Pre-build canonical artist map across all editions so Wikipedia typos & variants
  // (e.g. "Red Hot Chilli Peppers" vs "Red Hot Chili Peppers", "2 Many DJ's" vs "2manydjs")
  // collapse into a single canonical artist record.
  const observations: ArtistNameObservation[] = [];
  for (const series of archive.festivals ?? []) {
    for (const edition of series?.editions ?? []) {
      for (const rawName of edition?.lineup ?? []) {
        const cleaned = rawName.trim();
        if (cleaned) observations.push({ name: cleaned, weight: 1 });
      }
    }
  }
  const canonMap = buildArtistCanonicalMap(observations);

  // Merge archiveArtistTags by canonical cluster key so tags from any variant carry over
  const tagsByCanonicalKey = new Map<string, string[]>();
  for (const [normKey, rawTags] of Object.entries(archiveArtistTags)) {
    if (!Array.isArray(rawTags) || rawTags.length === 0) continue;
    const rawCanon = canonicalArtistKey(normKey);
    const clusterKey = (rawCanon && canonMap.keyToCanonicalKey.get(rawCanon)) || rawCanon || normKey;
    const prev = tagsByCanonicalKey.get(clusterKey) ?? [];
    const seen = new Set(prev.map(normalizeText));
    const merged = [...prev];
    for (const t of rawTags) {
      const k = normalizeText(t);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      merged.push(t);
      if (merged.length >= 5) break;
    }
    tagsByCanonicalKey.set(clusterKey, merged);
  }

  for (const series of archive.festivals ?? []) {
    if (!series?.id || !series?.name || !Array.isArray(series.editions)) {
      continue;
    }

    const canonicalVenue = series.venueId
      ? CANONICAL_VENUES_BY_ID.get(series.venueId)
      : undefined;
    const venue: Venue = canonicalVenue
      ? { ...canonicalVenue }
      : {
          id:
            series.venueId ||
            `v-live-${slugify(series.venueName || series.name)}-${slugify(
              series.city
            )}`,
          name: series.venueName || series.name,
          city: series.city,
          country: series.country,
          lat: series.lat,
          lng: series.lng,
          followed: false,
          sourceUrl: series.officialUrl,
        };
    venuesById.set(venue.id, venue);

    const seriesTags = Array.isArray(series.defaultTags)
      ? series.defaultTags.slice(0, 6)
      : [];

    for (const edition of series.editions) {
      if (!edition || !edition.year || !edition.startDate) continue;
      if (!Array.isArray(edition.lineup) || edition.lineup.length === 0) {
        continue;
      }

      const startsAt = `${edition.startDate}T14:00:00Z`;
      const endsAt =
        edition.endDate && edition.endDate > edition.startDate
          ? `${edition.endDate}T23:59:00Z`
          : undefined;

      const lineup: EventLineupEntry[] = [];
      const seenInEdition = new Set<string>();

      edition.lineup.forEach((rawName, idx) => {
        const trimmedName = rawName.trim();
        if (!trimmedName) return;
        const rawCanon = canonicalArtistKey(trimmedName);
        const clusterKey =
          (rawCanon && canonMap.keyToCanonicalKey.get(rawCanon)) || rawCanon;
        const cleanName =
          (clusterKey && canonMap.canonicalNameByKey.get(clusterKey)) || trimmedName;
        const slug = slugify(cleanName);
        if (!slug) return;
        const artistId = `a-live-${slug}`;
        if (seenInEdition.has(artistId)) return;
        seenInEdition.add(artistId);

        if (!artistsById.has(artistId)) {
          const normKey = normalizeText(cleanName);
          const resolvedTags =
            (clusterKey ? tagsByCanonicalKey.get(clusterKey) : undefined) ??
            (Array.isArray(archiveArtistTags[normKey])
              ? archiveArtistTags[normKey].slice(0, 5)
              : []);
          artistsById.set(artistId, {
            id: artistId,
            name: cleanName,
            status: 'neutral',
            source: 'manual',
            tags: resolvedTags,
          });
        }

        lineup.push({
          artistId,
          artistName: cleanName,
          role: idx < 3 ? 'headliner' : 'artist',
        });
      });

      if (lineup.length === 0) continue;

      events.push({
        id: `past-${series.id}-${edition.year}`,
        title: `${series.name} ${edition.year}`,
        kind: 'festival',
        venueId: venue.id,
        startsAt,
        endsAt,
        lineup,
        url: edition.sourceUrl ?? series.officialUrl,
        source: 'past_archive',
        festivalSeriesId: series.id,
        editionYear: edition.year,
        inferredTags: seriesTags.length > 0 ? seriesTags : undefined,
        venueName: venue.name,
        municipality: venue.city,
        venueLat: venue.lat,
        venueLng: venue.lng,
      });
    }
  }

  return {
    venues: Array.from(venuesById.values()),
    artists: Array.from(artistsById.values()),
    events,
  };
}

let cachedBundle: PastFestivalsArchiveBundle | null = null;

/**
 * Returns the bundled historical festivals archive (`data/past-festivals.json`),
 * parsed once and cached in memory for zero-latency offline search & history.
 */
export function getBundledPastFestivalsArchive(): PastFestivalsArchiveBundle {
  if (!cachedBundle) {
    cachedBundle = mapPastFestivalsArchiveToBundle(
      rawPastFestivals as PastFestivalsArchiveFile
    );
  }
  return cachedBundle;
}
