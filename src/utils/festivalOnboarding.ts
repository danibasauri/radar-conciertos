import { getBundledPastFestivalSeries } from '../data/pastFestivals';
import {
  BROAD_UMBRELLA_TAGS,
  DEFAULT_SCORING_WEIGHTS,
  evaluateNeutralArtistFast,
  findCalibrationCandidates,
  isUnannouncedLineupEvent,
  normalizeArtistGraphKey,
  normalizeTag,
  prepareScoringData,
  resolveFestivalSeriesId,
  type ScoringContext,
} from '../scoring';
import type {
  Artist,
  Event,
  PastFestivalSeries,
  ScoringWeights,
  TunerSuggestion,
  Venue,
} from '../types';
import { formatEventDate, getTodayDateKey } from './format';

export interface OnboardingFestivalSummary {
  id: string;
  name: string;
  city: string;
  country: string;
  defaultTags: string[];
  sceneLabel: string;
  editionsCount: number;
  minYear: number;
  maxYear: number;
  uniqueArtistCount: number;
}

export interface OppositeFestivalSuggestion {
  festival: OnboardingFestivalSummary;
  contrastReason: string;
  contrastScore: number;
}

export interface FestivalArtistCandidate {
  artist: Artist;
  years: number[];
  isHeadliner: boolean;
  relevanceScore: number;
}

export interface FinalVerificationRoundResult {
  affinities: TunerSuggestion[];
  antiAffinities: TunerSuggestion[];
}

export interface ArtistEventsSummary {
  upcoming: Array<{
    eventId: string;
    title: string;
    dateLabel: string;
    venueLabel: string;
  }>;
  pastFestivals: Array<{
    festivalName: string;
    years: number[];
  }>;
  pillLabel: string | null;
  hasUpcoming: boolean;
}

// Precomputed map: normalized artist graph key -> past festival appearances
let cachedArchiveAppearances: Map<
  string,
  Array<{ festivalName: string; years: number[] }>
> | null = null;

function getArchiveAppearancesMap(): Map<
  string,
  Array<{ festivalName: string; years: number[] }>
> {
  if (!cachedArchiveAppearances) {
    const temp = new Map<string, Map<string, Set<number>>>();
    for (const series of getBundledPastFestivalSeries()) {
      for (const ed of series.editions) {
        for (const rawName of ed.lineup) {
          const k = normalizeArtistGraphKey(rawName);
          if (!k) continue;
          let byFest = temp.get(k);
          if (!byFest) {
            byFest = new Map();
            temp.set(k, byFest);
          }
          let years = byFest.get(series.name);
          if (!years) {
            years = new Set();
            byFest.set(series.name, years);
          }
          years.add(ed.year);
        }
      }
    }
    const out = new Map<string, Array<{ festivalName: string; years: number[] }>>();
    for (const [k, byFest] of temp.entries()) {
      const list = Array.from(byFest.entries())
        .map(([festivalName, ys]) => ({
          festivalName,
          years: Array.from(ys).sort((a, b) => b - a),
        }))
        .sort((a, b) => (b.years[0] ?? 0) - (a.years[0] ?? 0));
      out.set(k, list);
    }
    cachedArchiveAppearances = out;
  }
  return cachedArchiveAppearances;
}

export type UpcomingEventsByArtistKey = Map<
  string,
  Array<{
    eventId: string;
    title: string;
    dateLabel: string;
    venueLabel: string;
  }>
>;

/**
 * Builds an O(1) lookup of upcoming concerts per normalized artist key once per feed load.
 */
export function buildUpcomingEventsByArtistKey(
  eventsById: Record<string, Event>,
  venuesById: Record<string, Venue>,
  todayKey = getTodayDateKey()
): UpcomingEventsByArtistKey {
  const map: UpcomingEventsByArtistKey = new Map();
  for (const ev of Object.values(eventsById)) {
    if (ev.hidden || ev.source === 'past_archive') continue;
    const endKey = ev.endsAt ? ev.endsAt.slice(0, 10) : ev.startsAt.slice(0, 10);
    if (endKey < todayKey) continue;
    const venue = venuesById[ev.venueId];
    const city = venue?.city ?? ev.municipality ?? '';
    const venueName = venue?.name ?? ev.venueName ?? '';
    const entryObj = {
      eventId: ev.id,
      title: ev.title,
      dateLabel: formatEventDate(ev.startsAt),
      venueLabel: [venueName, city].filter(Boolean).join(' · '),
    };
    const seenInEvent = new Set<string>();
    for (const line of ev.lineup) {
      const k = line.artistName
        ? normalizeArtistGraphKey(line.artistName)
        : line.artistId;
      if (!k || seenInEvent.has(k)) continue;
      seenInEvent.add(k);
      let list = map.get(k);
      if (!list) {
        list = [];
        map.set(k, list);
      }
      list.push(entryObj);
    }
  }
  return map;
}

/**
 * Returns a unified clickable pill summary (upcoming concerts + past archive festivals)
 * for an artist shown in the onboarding or tuner cards in O(1) when `upcomingIndex` is passed.
 */
export function getArtistEventsSummary(
  artist: Artist,
  eventsById: Record<string, Event>,
  venuesById: Record<string, Venue>,
  todayKey = getTodayDateKey(),
  upcomingIndex?: UpcomingEventsByArtistKey
): ArtistEventsSummary {
  const artistKey = normalizeArtistGraphKey(artist.name);
  let upcoming: ArtistEventsSummary['upcoming'] = [];

  if (upcomingIndex) {
    upcoming = (artistKey ? upcomingIndex.get(artistKey) : undefined) ?? [];
  } else {
    for (const ev of Object.values(eventsById)) {
      if (ev.hidden || ev.source === 'past_archive') continue;
      const endKey = ev.endsAt ? ev.endsAt.slice(0, 10) : ev.startsAt.slice(0, 10);
      if (endKey < todayKey) continue;
      const matches = ev.lineup.some(
        (entry) =>
          entry.artistId === artist.id ||
          (entry.artistName &&
            normalizeArtistGraphKey(entry.artistName) === artistKey)
      );
      if (!matches) continue;
      const venue = venuesById[ev.venueId];
      const city = venue?.city ?? ev.municipality ?? '';
      const venueName = venue?.name ?? ev.venueName ?? '';
      upcoming.push({
        eventId: ev.id,
        title: ev.title,
        dateLabel: formatEventDate(ev.startsAt),
        venueLabel: [venueName, city].filter(Boolean).join(' · '),
      });
    }
  }

  const pastFestivals = artistKey
    ? getArchiveAppearancesMap().get(artistKey) ?? []
    : [];

  let pillLabel: string | null = null;
  if (upcoming.length > 0) {
    const firstCity = upcoming[0].venueLabel.split(' · ').pop() || '';
    pillLabel =
      upcoming.length === 1
        ? firstCity
          ? `1 fecha · ${firstCity}`
          : '1 próxima fecha'
        : firstCity
        ? `${upcoming.length} fechas · ${firstCity}`
        : `${upcoming.length} próximas fechas`;
  } else if (pastFestivals.length > 0) {
    pillLabel =
      pastFestivals.length === 1
        ? `${pastFestivals[0].festivalName}`
        : `${pastFestivals.length} festivales`;
  }

  return {
    upcoming: upcoming.slice(0, 5),
    pastFestivals: pastFestivals.slice(0, 5),
    pillLabel,
    hasUpcoming: upcoming.length > 0,
  };
}

const FESTIVAL_SCENE_LABELS: Record<string, string> = {
  'fest-bilbao-bbk-live': 'Indie · Electrónica · Euskadi',
  'fest-azkena-rock': 'Rock · Punk · Garage',
  'fest-primavera-sound-bcn': 'Indie · Post-punk · Electrónica',
  'fest-sonar-barcelona': 'Electrónica · Club · Vanguardia',
  'fest-kappa-futur': 'Techno · House · Club',
  'fest-dekmantel': 'Club · Techno · UK Garage',
  'fest-dantz-festival': 'Electrónica · Club · Donostia',
  'fest-monegros': 'Techno · Hard-techno · Rave',
  'fest-fib-benicassim': 'Indie-rock · Britpop · Electrónica',
  'fest-mad-cool': 'Rock · Indie · Mainstream',
  'fest-nos-alive': 'Indie · Rock · Alternativo',
  'fest-paredes-de-coura': 'Indie-rock · Post-punk · Culto',
  'fest-canelaparty': 'Post-punk · Garage · Indie culto',
  'fest-tomavistas': 'Indie alternativo · Post-punk',
  'fest-resurrection-fest': 'Metal · Hardcore · Punk',
  'fest-vina-rock': 'Rock estatal · Punk · Rap',
  'fest-ehz': 'Euskal scene · Rock · Alternativo',
  'fest-sonorama-ribera': 'Indie-pop estatal · Rock español',
  'fest-arenal-sound': 'Urbano · Reggaeton · Pop comercial',
  'fest-cruilla': 'Pop · Indie · Mestizaje',
  'fest-bime-live': 'Indie · Electrónica · Bilbao',
  'fest-glastonbury': 'Ecléctico · Rock · Electrónica',
};

const OPPOSITE_CONTRAST_REASONS: Record<string, string> = {
  'fest-sonorama-ribera': 'Indie-pop y rock estatal mainstream — ideal para filtrar radiofórmula',
  'fest-arenal-sound': 'Urbano, reggaeton, EDM y pop comercial',
  'fest-vina-rock': 'Rock estatal, punk, ska y rap clásico',
  'fest-resurrection-fest': 'Metal extremo, hardcore y nu-metal',
  'fest-monegros': 'Hard-techno, rave masivo y club intenso',
  'fest-azkena-rock': 'Rock clásico, garage y punk de guitarras',
  'fest-sonar-barcelona': 'Electrónica de club, techno y vanguardia',
  'fest-kappa-futur': 'Techno y house de festival masivo',
  'fest-dekmantel': 'Electrónica underground, club y UK garage',
  'fest-cruilla': 'Pop ecléctico, mestizaje y radiofórmula',
  'fest-mad-cool': 'Estadio, rock mainstream y pop masivo',
  'fest-canelaparty': 'Post-punk, garage ruidoso e indie de culto',
  'fest-ehz': 'Escena vasca alternativa, punk y folk',
};

/** Local/Spanish festivals that users in Spain/Euskadi easily recognize when filtering noise */
const HIGH_RECOGNIZABILITY_CONTRAST_IDS = new Set([
  'fest-sonorama-ribera',
  'fest-arenal-sound',
  'fest-vina-rock',
  'fest-resurrection-fest',
  'fest-monegros',
  'fest-azkena-rock',
  'fest-sonar-barcelona',
  'fest-mad-cool',
  'fest-cruilla',
]);

function normalizeTextSimple(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function buildArtistLookupByNorm(
  artistsById: Record<string, Artist>
): Map<string, Artist> {
  const byNorm = new Map<string, Artist>();
  for (const artist of Object.values(artistsById)) {
    const key = normalizeArtistGraphKey(artist.name);
    if (!key) continue;
    const prev = byNorm.get(key);
    if (
      !prev ||
      (artist.status !== 'neutral' && prev.status === 'neutral') ||
      ((artist.similarArtists?.length ?? 0) > (prev.similarArtists?.length ?? 0))
    ) {
      byNorm.set(key, artist);
    }
  }
  return byNorm;
}

/**
 * Returns the catalog of festivals available for the festival-first onboarding
 * and "Por festival" calibration mode, combining historical editions + upcoming editions.
 */
export function getAvailableOnboardingFestivals(
  eventsById: Record<string, Event>,
  seriesOverride?: PastFestivalSeries[]
): OnboardingFestivalSummary[] {
  const seriesList = seriesOverride ?? getBundledPastFestivalSeries();
  const upcomingYearsBySeries = new Map<string, { years: Set<number>; artists: Set<string> }>();

  for (const ev of Object.values(eventsById)) {
    if (ev.kind !== 'festival' || ev.source === 'past_archive') continue;
    const seriesId = resolveFestivalSeriesId(ev);
    if (!seriesId) continue;
    let bucket = upcomingYearsBySeries.get(seriesId);
    if (!bucket) {
      bucket = { years: new Set(), artists: new Set() };
      upcomingYearsBySeries.set(seriesId, bucket);
    }
    const year = ev.editionYear ?? Number.parseInt(ev.startsAt.slice(0, 4), 10);
    if (!Number.isNaN(year)) bucket.years.add(year);
    for (const entry of ev.lineup) {
      const n = entry.artistName ? normalizeArtistGraphKey(entry.artistName) : entry.artistId;
      if (n) bucket.artists.add(n);
    }
  }

  return seriesList
    .filter((s) => s.editions.length > 0)
    .map((series) => {
      const years = new Set<number>(series.editions.map((e) => e.year));
      const uniqueArtists = new Set<string>();
      for (const ed of series.editions) {
        for (const name of ed.lineup) {
          const k = normalizeArtistGraphKey(name);
          if (k) uniqueArtists.add(k);
        }
      }
      const upcoming = upcomingYearsBySeries.get(series.id);
      if (upcoming) {
        for (const y of upcoming.years) years.add(y);
        for (const a of upcoming.artists) uniqueArtists.add(a);
      }

      const sortedYears = Array.from(years).sort((a, b) => a - b);
      return {
        id: series.id,
        name: series.name,
        city: series.city,
        country: series.country,
        defaultTags: series.defaultTags,
        sceneLabel:
          FESTIVAL_SCENE_LABELS[series.id] ??
          series.defaultTags.slice(0, 3).join(' · '),
        editionsCount: sortedYears.length,
        minYear: sortedYears[0] ?? 2022,
        maxYear: sortedYears[sortedYears.length - 1] ?? 2026,
        uniqueArtistCount: uniqueArtists.size,
      };
    });
}

/**
 * Picks the most representative & diverse artists for a festival across its editions
 * (including any upcoming lineup in `eventsById`), balancing recency, billing position,
 * similarity-graph richness, and subgenre variety within the festival.
 */
export function pickRelevantArtistsForFestival(
  festivalId: string,
  input: {
    artistsById: Record<string, Artist>;
    eventsById: Record<string, Event>;
    excludeArtistKeys?: Set<string>;
    hideAlreadyRated?: boolean;
    limit?: number;
    seriesOverride?: PastFestivalSeries[];
  }
): FestivalArtistCandidate[] {
  const {
    artistsById,
    eventsById,
    excludeArtistKeys,
    hideAlreadyRated = false,
    limit = 16,
    seriesOverride,
  } = input;

  const seriesList = seriesOverride ?? getBundledPastFestivalSeries();
  const series = seriesList.find((s) => s.id === festivalId);
  const byNorm = buildArtistLookupByNorm(artistsById);
  const todayKey = getTodayDateKey();

  // Identify artists with upcoming concerts so marking them has immediate Radar impact
  const upcomingArtistKeys = new Set<string>();
  const upcomingFestivalEditions: Array<{ year: number; lineup: string[] }> = [];

  for (const ev of Object.values(eventsById)) {
    if (ev.hidden || ev.source === 'past_archive') continue;
    const isUpcoming = ev.startsAt.slice(0, 10) >= todayKey;
    if (isUpcoming) {
      for (const entry of ev.lineup) {
        const artist = artistsById[entry.artistId];
        const k = artist ? normalizeArtistGraphKey(artist.name) : '';
        if (k) upcomingArtistKeys.add(k);
      }
    }
    if (ev.kind === 'festival' && resolveFestivalSeriesId(ev) === festivalId) {
      const year = ev.editionYear ?? Number.parseInt(ev.startsAt.slice(0, 4), 10);
      const names = ev.lineup
        .map((entry) => artistsById[entry.artistId]?.name ?? entry.artistName ?? '')
        .filter(Boolean);
      if (!Number.isNaN(year) && names.length > 0) {
        upcomingFestivalEditions.push({ year, lineup: names });
      }
    }
  }

  interface AggregatedAct {
    key: string;
    name: string;
    artist: Artist;
    years: Set<number>;
    bestSlotIdx: number;
    score: number;
  }

  const aggMap = new Map<string, AggregatedAct>();

  const processEdition = (year: number, lineup: string[]) => {
    const recencyWeight =
      year >= 2025 ? 3.2 : year >= 2022 ? 2.5 : year >= 2016 ? 1.6 : 0.85;

    lineup.forEach((rawName, idx) => {
      const key = normalizeArtistGraphKey(rawName);
      if (!key) return;
      if (excludeArtistKeys?.has(key)) return;

      const resolved: Artist = byNorm.get(key) ?? {
        id: `a-fest-${key.replace(/[^a-z0-9]+/g, '-')}`,
        name: rawName,
        status: 'neutral',
        source: 'manual',
        tags: series?.defaultTags.slice(0, 2) ?? [],
      };

      if (hideAlreadyRated && resolved.status !== 'neutral') return;

      const slotWeight =
        idx < 4 ? 2.6 : idx < 10 ? 1.7 : idx < 20 ? 1.0 : 0.45;
      const editionPoints = recencyWeight + slotWeight;

      const existing = aggMap.get(key);
      if (!existing) {
        let baseScore = editionPoints;
        if (resolved.similarArtists && resolved.similarArtists.length >= 3) {
          baseScore += 1.4;
        }
        if (resolved.tags.length > 0) {
          baseScore += 0.5;
        }
        if (upcomingArtistKeys.has(key)) {
          baseScore += 0.7;
        }
        aggMap.set(key, {
          key,
          name: resolved.name,
          artist: resolved,
          years: new Set([year]),
          bestSlotIdx: idx,
          score: baseScore,
        });
      } else {
        existing.years.add(year);
        existing.bestSlotIdx = Math.min(existing.bestSlotIdx, idx);
        // Diminishing multi-edition bonus so recurring emblems rise cleanly
        existing.score =
          Math.max(existing.score, editionPoints) +
          Math.min(2.4, (existing.years.size - 1) * 0.75);
      }
    });
  };

  for (const ed of upcomingFestivalEditions) {
    processEdition(ed.year, ed.lineup);
  }
  for (const ed of series?.editions ?? []) {
    processEdition(ed.year, ed.lineup);
  }

  const pool = Array.from(aggMap.values()).sort(
    (a, b) => b.score - a.score || a.name.localeCompare(b.name)
  );

  // Greedy subgenre-diversity selection after preserving top 3 headliners
  const selected: AggregatedAct[] = [];
  const usedKeys = new Set<string>();
  const tagCounts = new Map<string, number>();

  const pickItem = (item: AggregatedAct) => {
    selected.push(item);
    usedKeys.add(item.key);
    for (const rawTag of item.artist.tags.slice(0, 2)) {
      const tk = normalizeTag(rawTag);
      if (tk) tagCounts.set(tk, (tagCounts.get(tk) ?? 0) + 1);
    }
  };

  // Top 3 highest-signal acts always go first
  for (const item of pool.slice(0, Math.min(3, limit))) {
    pickItem(item);
  }

  const remaining = pool.slice(selected.length, Math.min(pool.length, limit * 5));
  while (selected.length < limit && remaining.length > 0) {
    let bestIdx = 0;
    let bestAdjusted = -Infinity;
    for (let i = 0; i < remaining.length; i += 1) {
      const cand = remaining[i];
      if (usedKeys.has(cand.key)) continue;
      const primaryTag = cand.artist.tags[0] ? normalizeTag(cand.artist.tags[0]) : '';
      const alreadyCount = primaryTag ? tagCounts.get(primaryTag) ?? 0 : 0;
      const diversityAdjust = alreadyCount === 0 ? 0.85 : -alreadyCount * 0.45;
      const adjusted = cand.score + diversityAdjust;
      if (adjusted > bestAdjusted) {
        bestAdjusted = adjusted;
        bestIdx = i;
      }
    }
    const [chosen] = remaining.splice(bestIdx, 1);
    if (!chosen || usedKeys.has(chosen.key)) break;
    pickItem(chosen);
  }

  return selected.map((item) => ({
    artist: item.artist,
    years: Array.from(item.years).sort((a, b) => b - a),
    isHeadliner: item.bestSlotIdx < 4,
    relevanceScore: Math.round(item.score * 10) / 10,
  }));
}

/**
 * Combines & interleaves representative artists across multiple user-selected festivals,
 * boosting acts shared by 2+ chosen festivals while preserving balance across all of them.
 */
export function pickRelevantArtistsForFestivals(
  festivalIds: string[],
  input: {
    artistsById: Record<string, Artist>;
    eventsById: Record<string, Event>;
    excludeArtistKeys?: Set<string>;
    hideAlreadyRated?: boolean;
    limit?: number;
    seriesOverride?: PastFestivalSeries[];
  }
): FestivalArtistCandidate[] {
  const uniqueIds = Array.from(new Set(festivalIds)).filter(Boolean);
  if (uniqueIds.length === 0) return [];
  if (uniqueIds.length === 1) {
    return pickRelevantArtistsForFestival(uniqueIds[0], input);
  }

  const limit = input.limit ?? 16;
  const perFestivalLimit = Math.max(
    10,
    Math.ceil((limit * 2) / uniqueIds.length) + 4
  );

  // Pull candidate pools per festival
  const perFestivalLists = uniqueIds.map((festId) =>
    pickRelevantArtistsForFestival(festId, {
      ...input,
      limit: perFestivalLimit,
    })
  );

  // Track how many selected festivals each artist appears in (shared acts are highest signal)
  const overlapByKey = new Map<
    string,
    {
      cand: FestivalArtistCandidate;
      festCount: number;
      years: Set<number>;
      bestScore: number;
    }
  >();

  for (const list of perFestivalLists) {
    const seenInList = new Set<string>();
    for (const cand of list) {
      const key = normalizeArtistGraphKey(cand.artist.name);
      if (!key || seenInList.has(key)) continue;
      seenInList.add(key);
      const prev = overlapByKey.get(key);
      if (!prev) {
        overlapByKey.set(key, {
          cand,
          festCount: 1,
          years: new Set(cand.years),
          bestScore: cand.relevanceScore,
        });
      } else {
        prev.festCount += 1;
        for (const y of cand.years) prev.years.add(y);
        prev.bestScore = Math.max(prev.bestScore, cand.relevanceScore);
        if (cand.isHeadliner) {
          prev.cand = { ...prev.cand, isHeadliner: true };
        }
      }
    }
  }

  const selected: FestivalArtistCandidate[] = [];
  const usedKeys = new Set<string>();

  const pushKey = (key: string) => {
    const entry = overlapByKey.get(key);
    if (!entry || usedKeys.has(key)) return;
    usedKeys.add(key);
    selected.push({
      artist: entry.cand.artist,
      years: Array.from(entry.years).sort((a, b) => b - a),
      isHeadliner: entry.cand.isHeadliner,
      relevanceScore:
        Math.round((entry.bestScore + (entry.festCount - 1) * 2.2) * 10) / 10,
    });
  };

  // 1. Surface up to 4 artists shared across 2+ chosen festivals first (strongest taste intersection)
  const sharedKeys = Array.from(overlapByKey.entries())
    .filter(([, v]) => v.festCount >= 2)
    .sort(
      (a, b) =>
        b[1].festCount - a[1].festCount ||
        b[1].bestScore - a[1].bestScore ||
        a[1].cand.artist.name.localeCompare(b[1].cand.artist.name)
    )
    .slice(0, Math.min(4, Math.floor(limit / 3)))
    .map(([k]) => k);

  for (const k of sharedKeys) {
    if (selected.length >= limit) break;
    pushKey(k);
  }

  // 2. Round-robin interleave across every chosen festival so all picked festivals feel present
  const cursors = perFestivalLists.map(() => 0);
  let progressed = true;
  while (selected.length < limit && progressed) {
    progressed = false;
    for (let f = 0; f < perFestivalLists.length; f += 1) {
      if (selected.length >= limit) break;
      const list = perFestivalLists[f];
      while (cursors[f] < list.length) {
        const cand = list[cursors[f]];
        cursors[f] += 1;
        const key = normalizeArtistGraphKey(cand.artist.name);
        if (!key || usedKeys.has(key)) continue;
        pushKey(key);
        progressed = true;
        break;
      }
    }
  }

  return selected;
}

/**
 * Deduces "opposite" festivals whose scene contrasts sharply with the user's liked
 * festivals & artists, prioritizing locally recognizable festivals (e.g. Sonorama,
 * Arenal Sound, Viña Rock, Resurrection, Monegros) so the user recognizes acts to mute.
 */
export function suggestOppositeFestivals(input: {
  likedFestivalIds: string[];
  artistsById: Record<string, Artist>;
  allFestivals: OnboardingFestivalSummary[];
  limit?: number;
}): OppositeFestivalSuggestion[] {
  const { likedFestivalIds, artistsById, allFestivals, limit = 4 } = input;
  const likedIdSet = new Set(likedFestivalIds);

  const positiveTagWeights = new Map<string, number>();
  const mutedTagWeights = new Map<string, number>();

  for (const fest of allFestivals) {
    if (!likedIdSet.has(fest.id)) continue;
    for (const tag of fest.defaultTags) {
      const k = normalizeTag(tag);
      if (k) positiveTagWeights.set(k, (positiveTagWeights.get(k) ?? 0) + 2);
    }
  }

  for (const artist of Object.values(artistsById)) {
    if (
      artist.status === 'idol' ||
      artist.status === 'love' ||
      artist.status === 'like'
    ) {
      const w =
        artist.status === 'idol' ? 3 : artist.status === 'love' ? 2 : 1;
      for (const tag of artist.tags) {
        const k = normalizeTag(tag);
        if (k) positiveTagWeights.set(k, (positiveTagWeights.get(k) ?? 0) + w);
      }
    } else if (artist.status === 'muted') {
      for (const tag of artist.tags) {
        const k = normalizeTag(tag);
        if (k) mutedTagWeights.set(k, (mutedTagWeights.get(k) ?? 0) + 1.5);
      }
    }
  }

  const maxPosWeight = Math.max(1, ...Array.from(positiveTagWeights.values()));
  const scored: OppositeFestivalSuggestion[] = [];

  for (const fest of allFestivals) {
    if (likedIdSet.has(fest.id)) continue;
    if (fest.uniqueArtistCount < 15) continue;

    let overlapPenalty = 0;
    let noveltyBonus = 0;
    let mutedResonanceBonus = 0;

    for (const rawTag of fest.defaultTags) {
      const k = normalizeTag(rawTag);
      if (!k) continue;
      const posW = positiveTagWeights.get(k) ?? 0;
      if (posW > 0) {
        overlapPenalty += (posW / maxPosWeight) * 2.2;
      } else {
        noveltyBonus += 1.4;
      }
      const mutW = mutedTagWeights.get(k) ?? 0;
      if (mutW > 0) {
        mutedResonanceBonus += Math.min(2.0, mutW * 0.6);
      }
    }

    const recognizabilityBonus = HIGH_RECOGNIZABILITY_CONTRAST_IDS.has(fest.id)
      ? 2.4
      : 0;

    const contrastScore =
      noveltyBonus + mutedResonanceBonus + recognizabilityBonus - overlapPenalty;

    scored.push({
      festival: fest,
      contrastReason:
        OPPOSITE_CONTRAST_REASONS[fest.id] ??
        `Escena distinta (${fest.sceneLabel})`,
      contrastScore: Math.round(contrastScore * 10) / 10,
    });
  }

  scored.sort(
    (a, b) =>
      b.contrastScore - a.contrastScore ||
      a.festival.name.localeCompare(b.festival.name)
  );

  return scored.slice(0, limit);
}

/**
 * Mines instant local high-affinity artist candidates from the `similarArtists` graph,
 * co-billing links, and tag specificity — prioritizing artists with upcoming gigs.
 * Used both in the final onboarding verification round and in Profile -> `Afinidad`.
 */
export function findLocalAffinityCandidates(
  context: ScoringContext,
  options?: {
    fromDateKey?: string;
    excludedNames?: Set<string>;
    limit?: number;
    weights?: ScoringWeights;
  }
): TunerSuggestion[] {
  const weights = options?.weights ?? DEFAULT_SCORING_WEIGHTS;
  const fromDateKey = options?.fromDateKey ?? getTodayDateKey();
  const limit = options?.limit ?? 6;
  const excludedNames = options?.excludedNames ?? new Set<string>();

  const prepared = context.prepared ?? prepareScoringData(context);

  // Check if user has at least one love/like anchor
  let hasPositiveAnchor = false;
  for (const artist of Object.values(context.artistsById)) {
    if (
      artist.status === 'idol' ||
      artist.status === 'love' ||
      artist.status === 'like'
    ) {
      hasPositiveAnchor = true;
      break;
    }
  }
  if (!hasPositiveAnchor) return [];

  // Map upcoming concert info per artist
  const upcomingMetaByArtistId = new Map<
    string,
    { count: number; nearestKm: number; nearestCity: string }
  >();
  for (const ev of context.allEvents) {
    if (ev.hidden || ev.source === 'past_archive' || ev.intent === 'passed') {
      continue;
    }
    if (isUnannouncedLineupEvent(ev, context.artistsById)) {
      continue;
    }
    const endKey = ev.endsAt ? ev.endsAt.slice(0, 10) : ev.startsAt.slice(0, 10);
    if (endKey < fromDateKey) continue;
    const venue = context.venuesById[ev.venueId];
    if (!venue) continue;
    const km = prepared.venueDistanceById.get(venue.id) ?? 9999;

    for (const entry of ev.lineup) {
      const prev = upcomingMetaByArtistId.get(entry.artistId);
      if (!prev) {
        upcomingMetaByArtistId.set(entry.artistId, {
          count: 1,
          nearestKm: km,
          nearestCity: venue.city,
        });
      } else {
        prev.count += 1;
        if (km < prev.nearestKm) {
          prev.nearestKm = km;
          prev.nearestCity = venue.city;
        }
      }
    }
  }

  interface CandidateRow {
    artist: Artist;
    score: number;
    reason: string;
    contextBadge?: string;
    origin: 'catalog';
  }

  const rows: CandidateRow[] = [];
  const seenKeys = new Set<string>();

  for (const artist of Object.values(context.artistsById)) {
    if (artist.status !== 'neutral') continue;
    const normName = normalizeTextSimple(artist.name);
    const graphKey = normalizeArtistGraphKey(artist.name);
    if (!normName || excludedNames.has(normName) || (graphKey && seenKeys.has(graphKey))) {
      continue;
    }

    const explanation = evaluateNeutralArtistFast(artist, prepared, weights);
    if (explanation.negativeTagPoints < 0 || explanation.similarNegativePoints < 0) {
      continue;
    }

    const strongSignal =
      explanation.similarPoints +
      explanation.coBillingPoints +
      explanation.positiveTagPoints;
    if (strongSignal < 14) continue;

    // Require at least direct/2nd-degree similar match, co-billing, or strong tag match
    if (
      explanation.similarPoints <= 0 &&
      explanation.coBillingPoints <= 0 &&
      explanation.positiveTagPoints < 10
    ) {
      continue;
    }

    const upcoming = upcomingMetaByArtistId.get(artist.id);
    const upcomingBoost = upcoming
      ? upcoming.nearestKm <= 120
        ? 18
        : upcoming.nearestKm <= 600
        ? 10
        : 6
      : 0;

    let reason = '';
    if (explanation.similarMatchedArtists.length > 0) {
      const refs = explanation.similarMatchedArtists.slice(0, 2).join(' y ');
      reason =
        explanation.similarDegree === 2
          ? `Puente musical muy cercano a ${refs}`
          : `Muy similar a ${refs}`;
    } else if (explanation.coBillingRelatedArtists.length > 0) {
      reason = `Comparte cartel con ${explanation.coBillingRelatedArtists
        .slice(0, 2)
        .join(' y ')}`;
    } else if (explanation.matchedTags.length > 0) {
      reason = `Encaja de lleno con tus escenas #${explanation.matchedTags
        .slice(0, 2)
        .join(' #')}`;
    } else {
      reason = 'Alta afinidad con tu grafo musical';
    }

    const contextBadge = upcoming
      ? upcoming.count > 1
        ? `${upcoming.nearestCity} · ${upcoming.count} fechas`
        : `Próximo en ${upcoming.nearestCity}`
      : explanation.similarMatchedArtists.length > 0
      ? 'Grafo similar'
      : undefined;

    if (graphKey) seenKeys.add(graphKey);
    rows.push({
      artist,
      score:
        explanation.similarPoints * 1.35 +
        explanation.coBillingPoints * 1.1 +
        explanation.positiveTagPoints +
        upcomingBoost,
      reason,
      contextBadge,
      origin: 'catalog',
    });
  }

  rows.sort((a, b) => b.score - a.score || a.artist.name.localeCompare(b.artist.name));

  return rows.slice(0, limit).map((row) => ({
    artist: row.artist,
    reason: row.reason,
    positiveSignal: row.reason,
    contextBadge: row.contextBadge,
    origin: row.origin,
  }));
}

/**
 * Builds the closing verification round of the festival onboarding:
 * - `affinities`: clearest positive matches inferred from the newly rated artists
 * - `antiAffinities`: clearest noise/anti-affinity acts to confirm negative boundaries
 */
export function buildFinalVerificationRound(
  context: ScoringContext,
  options?: {
    fromDateKey?: string;
    excludedNames?: Set<string>;
    oppositeFestivalIds?: string[];
    affinityLimit?: number;
    antiAffinityLimit?: number;
    weights?: ScoringWeights;
  }
): FinalVerificationRoundResult {
  const fromDateKey = options?.fromDateKey ?? getTodayDateKey();
  const excluded = new Set(options?.excludedNames ?? []);
  const weights = options?.weights ?? DEFAULT_SCORING_WEIGHTS;
  const affinityLimit = options?.affinityLimit ?? 5;
  const antiAffinityLimit = options?.antiAffinityLimit ?? 5;

  const prepared = context.prepared ?? prepareScoringData(context);
  const ctxWithPrepared: ScoringContext = { ...context, prepared };

  const affinities = findLocalAffinityCandidates(ctxWithPrepared, {
    fromDateKey,
    excludedNames: excluded,
    limit: affinityLimit,
    weights,
  });

  for (const item of affinities) {
    excluded.add(normalizeTextSimple(item.artist.name));
  }

  const antiAffinities: TunerSuggestion[] = [];

  // 1. Collect direct negative-signal matches from the user's 👎 dislikes FIRST
  // (upcoming gigs matching muted graph/tags + catalog neighbors of muted artists),
  // BEFORE falling back to generic "Fuera de tus escenas" local agenda concerts
  // (bandas municipales, corales, tributos, etc.).
  const upcomingNoise = findCalibrationCandidates(ctxWithPrepared, {
    mode: 'noise',
    fromDateKey,
    excludedNames: excluded,
    limit: antiAffinityLimit * 2,
    weights,
  });

  const directUpcomingNoise: TunerSuggestion[] = [];
  const genericUpcomingNoise: TunerSuggestion[] = [];
  for (const item of upcomingNoise) {
    const sig = item.negativeSignal ?? '';
    if (sig.startsWith('Fuera de tus escenas')) {
      genericUpcomingNoise.push(item);
    } else {
      directUpcomingNoise.push(item);
    }
  }

  for (const item of directUpcomingNoise) {
    if (antiAffinities.length >= antiAffinityLimit) break;
    excluded.add(normalizeTextSimple(item.artist.name));
    antiAffinities.push(item);
  }

  // 2. Supplement with catalog artists directly linked to the user's 👎 dislikes
  // (muted similarity consensus, penalized tags, single muted similar, soft-muted subgenres)
  if (antiAffinities.length < antiAffinityLimit) {
    const fallbackRows: Array<{ artist: Artist; penalty: number; reason: string }> = [];
    const mutedCounts = prepared.tagProfile.mutedCounts;
    const positiveWeights = prepared.tagProfile.positiveWeights;

    for (const artist of Object.values(context.artistsById)) {
      if (artist.status !== 'neutral') continue;
      const norm = normalizeTextSimple(artist.name);
      if (!norm || excluded.has(norm)) continue;
      const exp = evaluateNeutralArtistFast(artist, prepared, weights);
      if (exp.similarPoints > 0 || exp.positiveTagPoints > 4) continue;

      const consensusStrength =
        Math.abs(exp.similarNegativePoints) + Math.abs(exp.negativeTagPoints);

      if (consensusStrength >= 10) {
        const reason =
          exp.similarMutedArtists.length > 0
            ? `Cercano a tus descartes (${exp.similarMutedArtists
                .slice(0, 2)
                .join(', ')})`
            : exp.penalizedTags.length > 0
            ? `Escena evitada (#${exp.penalizedTags[0]})`
            : 'Escena opuesta a tu perfil';
        fallbackRows.push({ artist, penalty: 100 + consensusStrength, reason });
        continue;
      }

      if (exp.similarMutedArtists.length > 0) {
        fallbackRows.push({
          artist,
          penalty: 60 + exp.similarMutedArtists.length * 10,
          reason: `Similar a ${exp.similarMutedArtists
            .slice(0, 2)
            .join(' y ')}`,
        });
        continue;
      }

      let bestSoftTag: { label: string; count: number } | null = null;
      for (const rawTag of artist.tags) {
        const k = normalizeTag(rawTag);
        if (!k || BROAD_UMBRELLA_TAGS.has(k)) continue;
        if ((positiveWeights.get(k) ?? 0) > 0) continue;
        const mc = mutedCounts.get(k) ?? 0;
        if (mc >= 1 && (!bestSoftTag || mc > bestSoftTag.count)) {
          bestSoftTag = { label: rawTag.trim(), count: mc };
        }
      }
      if (bestSoftTag) {
        fallbackRows.push({
          artist,
          penalty: 20 + bestSoftTag.count * 12,
          reason: `Comparte escena con tus descartes (#${bestSoftTag.label})`,
        });
      }
    }

    fallbackRows.sort(
      (a, b) => b.penalty - a.penalty || a.artist.name.localeCompare(b.artist.name)
    );
    for (const row of fallbackRows) {
      if (antiAffinities.length >= antiAffinityLimit) break;
      excluded.add(normalizeTextSimple(row.artist.name));
      antiAffinities.push({
        artist: row.artist,
        reason: row.reason,
        negativeSignal: row.reason,
        contextBadge: 'Anti-afinidad',
        origin: 'catalog',
      });
    }
  }

  // 3. Only if direct dislike-based signals are exhausted, top up with generic local agenda noise
  if (antiAffinities.length < antiAffinityLimit) {
    for (const item of genericUpcomingNoise) {
      if (antiAffinities.length >= antiAffinityLimit) break;
      const norm = normalizeTextSimple(item.artist.name);
      if (!norm || excluded.has(norm)) continue;
      excluded.add(norm);
      antiAffinities.push(item);
    }
  }

  return {
    affinities,
    antiAffinities,
  };
}
