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
  PastFestivalSeries,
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
  archive: PastFestivalsArchiveFile,
  options?: { skipCanonicalization?: boolean }
): PastFestivalsArchiveBundle {
  const venuesById = new Map<string, Venue>();
  const artistsById = new Map<string, Artist>();
  const events: Event[] = [];
  const archiveArtistTags = archive.artistTags ?? {};
  const archiveArtistSimilar = archive.artistSimilar ?? {};

  // Pre-build canonical artist map across all editions unless the archive was already
  // canonicalized offline at build time (`scripts/build-past-festivals.ts`).
  let canonMap: ReturnType<typeof buildArtistCanonicalMap> | null = null;
  if (!options?.skipCanonicalization) {
    const observations: ArtistNameObservation[] = [];
    for (const series of archive.festivals ?? []) {
      for (const edition of series?.editions ?? []) {
        for (const rawName of edition?.lineup ?? []) {
          const cleaned = rawName.trim();
          if (cleaned) observations.push({ name: cleaned, weight: 1 });
        }
      }
    }
    canonMap = buildArtistCanonicalMap(observations);
  }

  // Merge archiveArtistTags by canonical cluster key so tags from any variant carry over
  const tagsByCanonicalKey = new Map<string, string[]>();
  if (canonMap) {
    for (const [normKey, rawTags] of Object.entries(archiveArtistTags)) {
      if (!Array.isArray(rawTags) || rawTags.length === 0) continue;
      const rawCanon = canonicalArtistKey(normKey);
      const clusterKey =
        (rawCanon && canonMap.keyToCanonicalKey.get(rawCanon)) ||
        rawCanon ||
        normKey;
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
  }

  // Merge archiveArtistSimilar by canonical cluster key so graph neighbors carry over
  const similarByCanonicalKey = new Map<string, string[]>();
  if (canonMap) {
    for (const [normKey, rawSimilar] of Object.entries(archiveArtistSimilar)) {
      if (!Array.isArray(rawSimilar) || rawSimilar.length === 0) continue;
      const rawCanon = canonicalArtistKey(normKey);
      const clusterKey =
        (rawCanon && canonMap.keyToCanonicalKey.get(rawCanon)) ||
        rawCanon ||
        normKey;
      const prev = similarByCanonicalKey.get(clusterKey) ?? [];
      const seen = new Set(prev.map(normalizeText));
      const merged = [...prev];
      for (const s of rawSimilar) {
        const clean = typeof s === 'string' ? s.trim() : '';
        const k = normalizeText(clean);
        if (!k || seen.has(k)) continue;
        seen.add(k);
        merged.push(clean);
        if (merged.length >= 10) break;
      }
      if (merged.length > 0) {
        similarByCanonicalKey.set(clusterKey, merged);
      }
    }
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
        let clusterKey = '';
        let cleanName = trimmedName;
        if (canonMap) {
          const rawCanon = canonicalArtistKey(trimmedName);
          clusterKey =
            (rawCanon && canonMap.keyToCanonicalKey.get(rawCanon)) || rawCanon;
          cleanName =
            (clusterKey && canonMap.canonicalNameByKey.get(clusterKey)) ||
            trimmedName;
        }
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
          const resolvedSimilar =
            (clusterKey ? similarByCanonicalKey.get(clusterKey) : undefined) ??
            (Array.isArray(archiveArtistSimilar[normKey])
              ? archiveArtistSimilar[normKey].slice(0, 10)
              : undefined);
          artistsById.set(artistId, {
            id: artistId,
            name: cleanName,
            status: 'neutral',
            source: 'manual',
            tags: resolvedTags,
            ...(resolvedSimilar && resolvedSimilar.length > 0
              ? { similarArtists: resolvedSimilar }
              : {}),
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
      rawPastFestivals as PastFestivalsArchiveFile,
      { skipCanonicalization: true }
    );
  }
  return cachedBundle;
}

/**
 * Returns the raw historical festival series list (metadata + yearly lineups)
 * for the festival-driven onboarding flow and festival archive browser.
 */
export function getBundledPastFestivalSeries(): PastFestivalSeries[] {
  const file = rawPastFestivals as PastFestivalsArchiveFile;
  return Array.isArray(file.festivals) ? file.festivals : [];
}
