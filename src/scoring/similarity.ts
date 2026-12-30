import type { Artist, Event, ScoringWeights } from '../types';
import { normalizeTag } from './tags';
import type {
  ArtistSimilarAffinityResult,
  CoBillingLink,
  PreparedScoringData,
  PreparedSimilarGraph,
  ScoringContext,
  SimilarBridgeEdge,
  SimilarRatedEdge,
} from './types';

const MAX_FOCUSED_COBILLING_LINEUP = 15;
const SIMILAR_DIMINISHING_WEIGHTS = [1.0, 0.45, 0.25, 0.15];

const FESTIVAL_SERIES_TITLE_MATCHERS: Array<{
  seriesId: string;
  test: (normTitle: string) => boolean;
}> = [
  {
    seriesId: 'fest-primavera-porto',
    test: (t) => t.includes('primavera') && (t.includes('porto') || t.includes('oporto')),
  },
  {
    seriesId: 'fest-primavera-sound-bcn',
    test: (t) => t.includes('primavera sound') && !t.includes('madrid'),
  },
  {
    seriesId: 'fest-bilbao-bbk-live',
    test: (t) => t.includes('bbk live') || t.includes('bilbao live festival'),
  },
  {
    seriesId: 'fest-azkena-rock',
    test: (t) => t.includes('azkena rock'),
  },
  {
    seriesId: 'fest-sonar-barcelona',
    test: (t) =>
      /\bsonar\b/.test(t) &&
      !t.includes('lisboa') &&
      !t.includes('istanbul') &&
      !t.includes('reykjavik'),
  },
  {
    seriesId: 'fest-fib-benicassim',
    test: (t) => t.includes('benicassim') || /\bfib\b/.test(t),
  },
  {
    seriesId: 'fest-mad-cool',
    test: (t) => t.includes('mad cool'),
  },
  {
    seriesId: 'fest-nos-alive',
    test: (t) => t.includes('nos alive') || t.includes('optimus alive'),
  },
  {
    seriesId: 'fest-paredes-de-coura',
    test: (t) => t.includes('paredes de coura'),
  },
  {
    seriesId: 'fest-resurrection-fest',
    test: (t) => t.includes('resurrection fest'),
  },
  {
    seriesId: 'fest-sonorama-ribera',
    test: (t) => t.includes('sonorama'),
  },
  {
    seriesId: 'fest-cruilla',
    test: (t) => t.includes('cruilla'),
  },
  {
    seriesId: 'fest-bime-live',
    test: (t) => /\bbime\b/.test(t),
  },
  {
    seriesId: 'fest-dekmantel',
    test: (t) => t.includes('dekmantel'),
  },
  {
    seriesId: 'fest-dantz-festival',
    test: (t) => t.includes('dantz festival'),
  },
  {
    seriesId: 'fest-kappa-futur',
    test: (t) => t.includes('kappa futur'),
  },
  {
    seriesId: 'fest-glastonbury',
    test: (t) => t.includes('glastonbury'),
  },
  {
    seriesId: 'fest-monegros',
    test: (t) => t.includes('monegros'),
  },
  {
    seriesId: 'fest-canelaparty',
    test: (t) => t.includes('canelaparty') || t.includes('canela party'),
  },
  {
    seriesId: 'fest-tomavistas',
    test: (t) => t.includes('tomavistas'),
  },
  {
    seriesId: 'fest-vina-rock',
    test: (t) => t.includes('vina rock'),
  },
  {
    seriesId: 'fest-arenal-sound',
    test: (t) => t.includes('arenal sound'),
  },
  {
    seriesId: 'fest-ehz',
    test: (t) => t.includes('euskal herria zuzenean') || /\behz\b/.test(t),
  },
];

/**
 * Resolves a canonical recurring festival series ID (e.g. `fest-bilbao-bbk-live`)
 * from explicit metadata, watchlist/archive ID conventions, or title normalization.
 */
export function resolveFestivalSeriesId(event: Event): string | null {
  if (event.festivalSeriesId) return event.festivalSeriesId;

  const idMatch = event.id.match(/^(?:wl|past)-(fest-[a-z0-9-]+)-\d{4}$/);
  if (idMatch?.[1]) return idMatch[1];

  if (event.kind !== 'festival') return null;

  const normTitle = event.title
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

  for (const matcher of FESTIVAL_SERIES_TITLE_MATCHERS) {
    if (matcher.test(normTitle)) return matcher.seriesId;
  }

  return null;
}

const NORMALIZE_GRAPH_KEY_CACHE_MAX = 20000;
const normalizeGraphKeyCache = new Map<string, string>();

export function normalizeArtistGraphKey(name: string): string {
  const cached = normalizeGraphKeyCache.get(name);
  if (cached !== undefined) return cached;
  const base = normalizeTag(name)
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  // Only strip leading "the " for multi-word names ("The Chemical Brothers" -> "chemical brothers")
  // so single-word acts like "The Smile" never collide with distinct bands like "Smile".
  const result =
    !base
      ? ''
      : base.startsWith('the ') && base.slice(4).includes(' ')
      ? base.slice(4)
      : base;
  if (normalizeGraphKeyCache.size >= NORMALIZE_GRAPH_KEY_CACHE_MAX) {
    normalizeGraphKeyCache.clear();
  }
  normalizeGraphKeyCache.set(name, result);
  return result;
}

function getSimilarRankWeight(rankIndex: number): number {
  if (rankIndex < 3) return 1.0;
  if (rankIndex < 7) return 0.78;
  if (rankIndex < 12) return 0.58;
  return 0.42;
}

export function buildPreparedSimilarGraph(
  artistsById: Record<string, Artist>,
  ratedArtistIds?: ReadonlySet<string>
): PreparedSimilarGraph {
  const ratedByKey = new Map<
    string,
    { artist: Artist; status: 'idol' | 'love' | 'like' | 'muted' }
  >();
  const reverseFromRated = new Map<string, SimilarRatedEdge[]>();
  const secondDegreeBridges = new Map<string, SimilarBridgeEdge[]>();

  const statusPriority: Record<'idol' | 'love' | 'like' | 'muted', number> = {
    idol: 4,
    love: 3,
    like: 2,
    muted: 1,
  };

  const candidates: Iterable<Artist> = ratedArtistIds
    ? (function* () {
        for (const id of ratedArtistIds) {
          const artist = artistsById[id];
          if (artist) yield artist;
        }
      })()
    : Object.values(artistsById);

  for (const artist of candidates) {
    if (
      artist.status !== 'idol' &&
      artist.status !== 'love' &&
      artist.status !== 'like' &&
      artist.status !== 'muted'
    ) {
      continue;
    }
    const key = normalizeArtistGraphKey(artist.name);
    if (!key) continue;

    const prev = ratedByKey.get(key);
    if (!prev || statusPriority[artist.status] > statusPriority[prev.status]) {
      ratedByKey.set(key, { artist, status: artist.status });
    }
  }

  for (const { artist: ratedArtist, status } of ratedByKey.values()) {
    const neighbors = ratedArtist.similarArtists;
    if (!neighbors || neighbors.length === 0) continue;

    for (let i = 0; i < neighbors.length; i += 1) {
      const neighborName = neighbors[i];
      const neighborKey = normalizeArtistGraphKey(neighborName);
      if (!neighborKey) continue;
      const rankWeight = getSimilarRankWeight(i);

      const revList = reverseFromRated.get(neighborKey);
      const revEdge: SimilarRatedEdge = { ratedArtist, status, rankWeight };
      if (revList) revList.push(revEdge);
      else reverseFromRated.set(neighborKey, [revEdge]);

      if (status === 'idol' || status === 'love' || status === 'like') {
        const bridgeList = secondDegreeBridges.get(neighborKey);
        const bridgeEdge: SimilarBridgeEdge = {
          ratedArtist,
          status,
          rankWeight,
          bridgeName: neighborName.trim(),
        };
        if (bridgeList) bridgeList.push(bridgeEdge);
        else secondDegreeBridges.set(neighborKey, [bridgeEdge]);
      }
    }
  }

  return {
    ratedByKey,
    reverseFromRated,
    secondDegreeBridges,
  };
}

export function computeArtistSimilarAffinity(
  artist: Artist,
  prepared: PreparedScoringData,
  weights: ScoringWeights
): ArtistSimilarAffinityResult {
  if (artist.status !== 'neutral') {
    return {
      similarPoints: 0,
      similarNegativePoints: 0,
      directPoints: 0,
      secondDegreePoints: 0,
      matchedArtists: [],
      mutedArtists: [],
      hasMutedConflict: false,
    };
  }

  const graph = prepared.similarGraph;
  if (graph.ratedByKey.size === 0) {
    return {
      similarPoints: 0,
      similarNegativePoints: 0,
      directPoints: 0,
      secondDegreePoints: 0,
      matchedArtists: [],
      mutedArtists: [],
      hasMutedConflict: false,
    };
  }

  // Reuse per-scoring-pass artist result when the same artist appears across multiple events/days
  if (prepared.similarAffinityCacheWeights !== weights) {
    prepared.similarAffinityCache = new Map();
    prepared.similarAffinityCacheWeights = weights;
  }
  const cachedSimilar = prepared.similarAffinityCache?.get(artist.id);
  if (cachedSimilar) {
    return cachedSimilar;
  }

  const artistKey = normalizeArtistGraphKey(artist.name);
  const directPositive = new Map<
    string,
    { name: string; basePoints: number; weight: number; mutual: boolean }
  >();
  const directMuted = new Map<string, { name: string; weight: number }>();

  // Direction A: candidate's own similarArtists -> user's rated artists
  const ownNeighbors = artist.similarArtists ?? [];
  for (let i = 0; i < ownNeighbors.length; i += 1) {
    const neighborKey = normalizeArtistGraphKey(ownNeighbors[i]);
    if (!neighborKey || neighborKey === artistKey) continue;
    const rated = graph.ratedByKey.get(neighborKey);
    if (!rated) continue;

    const rw = getSimilarRankWeight(i);
    if (
      rated.status === 'idol' ||
      rated.status === 'love' ||
      rated.status === 'like'
    ) {
      const basePoints =
        rated.status === 'idol' ? 42 : rated.status === 'love' ? 36 : 20;
      const existing = directPositive.get(neighborKey);
      if (!existing || rw > existing.weight) {
        directPositive.set(neighborKey, {
          name: rated.artist.name,
          basePoints,
          weight: rw,
          mutual: existing?.mutual ?? false,
        });
      }
    } else if (rated.status === 'muted') {
      const existing = directMuted.get(neighborKey);
      if (!existing || rw > existing.weight) {
        directMuted.set(neighborKey, { name: rated.artist.name, weight: rw });
      }
    }
  }

  // Direction B: user's rated artists' similarArtists -> candidate artist
  if (artistKey) {
    const revEdges = graph.reverseFromRated.get(artistKey) ?? [];
    for (const edge of revEdges) {
      const ratedKey = normalizeArtistGraphKey(edge.ratedArtist.name);
      if (!ratedKey || ratedKey === artistKey) continue;
      if (
        edge.status === 'idol' ||
        edge.status === 'love' ||
        edge.status === 'like'
      ) {
        const basePoints =
          edge.status === 'idol' ? 42 : edge.status === 'love' ? 36 : 20;
        const existing = directPositive.get(ratedKey);
        if (existing) {
          existing.weight = Math.max(existing.weight, edge.rankWeight);
          existing.mutual = true;
        } else {
          directPositive.set(ratedKey, {
            name: edge.ratedArtist.name,
            basePoints,
            weight: edge.rankWeight,
            mutual: false,
          });
        }
      } else if (edge.status === 'muted') {
        const existing = directMuted.get(ratedKey);
        if (!existing || edge.rankWeight > existing.weight) {
          directMuted.set(ratedKey, {
            name: edge.ratedArtist.name,
            weight: edge.rankWeight,
          });
        }
      }
    }
  }

  const rankedDirect = Array.from(directPositive.values())
    .map((m) => ({
      name: m.name,
      score: m.basePoints * m.weight * (m.mutual ? 1.15 : 1.0),
    }))
    .sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));

  let directRaw = 0;
  for (
    let i = 0;
    i < rankedDirect.length && i < SIMILAR_DIMINISHING_WEIGHTS.length;
    i += 1
  ) {
    directRaw += rankedDirect[i].score * SIMILAR_DIMINISHING_WEIGHTS[i];
  }
  const directPoints = Math.min(
    weights.maxSimilarDirectAffinity,
    Math.round(directRaw)
  );

  // 2nd-degree bridge affinity: requires >= 2 distinct bridge artists shared with user's love/like
  let secondDegreePoints = 0;
  const secondDegreeMatches: Array<{ name: string; score: number }> = [];

  if (ownNeighbors.length > 0 && graph.secondDegreeBridges.size > 0) {
    const sharedBridgeKeys = new Set<string>();
    const ratedViaBridges = new Map<
      string,
      { name: string; score: number; bridges: Set<string> }
    >();

    for (let i = 0; i < ownNeighbors.length; i += 1) {
      const bridgeKey = normalizeArtistGraphKey(ownNeighbors[i]);
      if (!bridgeKey || bridgeKey === artistKey) continue;
      const edges = graph.secondDegreeBridges.get(bridgeKey);
      if (!edges || edges.length === 0) continue;

      const candWeight = getSimilarRankWeight(i);
      for (const edge of edges) {
        const ratedKey = normalizeArtistGraphKey(edge.ratedArtist.name);
        if (!ratedKey || ratedKey === artistKey || directPositive.has(ratedKey)) {
          continue;
        }
        sharedBridgeKeys.add(bridgeKey);
        const stepScore =
          (edge.status === 'idol' ? 11 : edge.status === 'love' ? 9 : 5) *
          candWeight *
          edge.rankWeight;
        const prev = ratedViaBridges.get(ratedKey);
        if (prev) {
          prev.bridges.add(bridgeKey);
          prev.score += stepScore;
        } else {
          ratedViaBridges.set(ratedKey, {
            name: edge.ratedArtist.name,
            score: stepScore,
            bridges: new Set([bridgeKey]),
          });
        }
      }
    }

    if (sharedBridgeKeys.size >= 2 && ratedViaBridges.size > 0) {
      const ranked2nd = Array.from(ratedViaBridges.values()).sort(
        (a, b) =>
          b.bridges.size - a.bridges.size ||
          b.score - a.score ||
          a.name.localeCompare(b.name)
      );
      let raw2nd = 0;
      for (let i = 0; i < ranked2nd.length && i < 3; i += 1) {
        raw2nd += ranked2nd[i].score * (i === 0 ? 1.0 : i === 1 ? 0.5 : 0.25);
        secondDegreeMatches.push({
          name: ranked2nd[i].name,
          score: ranked2nd[i].score,
        });
      }
      secondDegreePoints = Math.min(
        weights.maxSimilarSecondDegreeAffinity,
        Math.round(raw2nd)
      );
    }
  }

  const similarPoints = Math.min(
    weights.maxSimilarCombinedAffinity,
    directPoints + secondDegreePoints
  );

  const matchedArtists = [
    ...rankedDirect.map((m) => m.name),
    ...secondDegreeMatches.map((m) => m.name),
  ].slice(0, 3);

  const degree: 1 | 2 | undefined =
    directPoints > 0 ? 1 : secondDegreePoints > 0 ? 2 : undefined;

  // Conservative negative consensus: ONLY penalize when >= 2 muted artists match AND
  // there is ZERO positive similarity match. Single-muted or mixed matches incur 0 penalty
  // and feed "Resolver dudas" for manual calibration.
  const mutedList = Array.from(directMuted.values())
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
    .map((m) => m.name);

  let similarNegativePoints = 0;
  if (mutedList.length >= 2 && directPositive.size === 0) {
    const basePen = weights.similarMutedConsensusPenalty;
    similarNegativePoints = -Math.min(
      basePen + 8,
      basePen + (mutedList.length - 2) * 5
    );
  }

  const hasMutedConflict =
    mutedList.length > 0 &&
    (directPositive.size > 0 || mutedList.length === 1);

  const result: ArtistSimilarAffinityResult = {
    similarPoints,
    similarNegativePoints,
    directPoints,
    secondDegreePoints,
    matchedArtists,
    degree,
    mutedArtists: mutedList.slice(0, 3),
    hasMutedConflict,
  };
  prepared.similarAffinityCache?.set(artist.id, result);
  return result;
}

interface FocusedBillGroup {
  eventId: string;
  artistIds: string[];
  tightness: number;
}

let cachedCoBillingCatalogVersion = -1;
let cachedFocusedBillsByArtist = new Map<string, FocusedBillGroup[]>();

function getOrBuildFocusedBillsByArtist(
  context: ScoringContext
): Map<string, FocusedBillGroup[]> {
  if (
    context.catalogVersion !== undefined &&
    context.catalogVersion > 0 &&
    cachedCoBillingCatalogVersion === context.catalogVersion
  ) {
    return cachedFocusedBillsByArtist;
  }

  const byArtist = new Map<string, FocusedBillGroup[]>();
  const registerGroup = (eventId: string, artistIds: string[]) => {
    const k = artistIds.length;
    if (k < 2 || k > MAX_FOCUSED_COBILLING_LINEUP) return;
    const group: FocusedBillGroup = {
      eventId,
      artistIds,
      tightness: 1 / Math.sqrt(k - 1),
    };
    for (const id of artistIds) {
      const list = byArtist.get(id);
      if (list) list.push(group);
      else byArtist.set(id, [group]);
    }
  };

  for (const event of context.allEvents) {
    if (event.hidden || event.lineup.length < 2) continue;

    let hasDaySplits = false;
    for (const entry of event.lineup) {
      if (entry.day) {
        hasDaySplits = true;
        break;
      }
    }

    if (hasDaySplits) {
      const byDay = new Map<string, Set<string>>();
      for (const entry of event.lineup) {
        const key = entry.day ?? '__all__';
        let set = byDay.get(key);
        if (!set) {
          set = new Set<string>();
          byDay.set(key, set);
        }
        set.add(entry.artistId);
      }
      for (const idSet of byDay.values()) {
        registerGroup(event.id, Array.from(idSet));
      }
    } else {
      const uniqueIds = new Set<string>();
      for (const entry of event.lineup) {
        uniqueIds.add(entry.artistId);
      }
      registerGroup(event.id, Array.from(uniqueIds));
    }
  }

  if (context.catalogVersion !== undefined && context.catalogVersion > 0) {
    cachedCoBillingCatalogVersion = context.catalogVersion;
    cachedFocusedBillsByArtist = byArtist;
  }
  return byArtist;
}

/**
 * Builds a 1-hop artist-to-artist co-billing graph from focused bills (2..15 artists)
 * so neutral artists who share club nights / showcases / support bills with the user's
 * `love` or `like` artists receive a micro-scene proximity boost on their other dates.
 * Huge eclectic festivals (> 15 acts) are intentionally excluded to avoid cross-genre noise.
 */
export function buildCoBillingIndex(
  context: ScoringContext
): Map<string, CoBillingLink[]> {
  const linksByArtist = new Map<string, CoBillingLink[]>();

  // Quick exit & seed list (O(R) when ratedArtistIds is provided)
  const seedIds: string[] = [];
  if (context.ratedArtistIds) {
    for (const id of context.ratedArtistIds) {
      const artist = context.artistsById[id];
      if (
        artist &&
        (artist.status === 'idol' ||
          artist.status === 'love' ||
          artist.status === 'like')
      ) {
        seedIds.push(id);
      }
    }
  } else {
    for (const artist of Object.values(context.artistsById)) {
      if (
        artist.status === 'idol' ||
        artist.status === 'love' ||
        artist.status === 'like'
      ) {
        seedIds.push(artist.id);
      }
    }
  }
  if (seedIds.length === 0) return linksByArtist;

  const processGroup = (
    eventId: string,
    artistIds: string[],
    billTightness: number
  ) => {
    const seeds: Array<{ artist: Artist; weight: number }> = [];
    const targets: Artist[] = [];

    for (const id of artistIds) {
      const artist = context.artistsById[id];
      if (!artist || artist.status === 'muted') continue;
      if (artist.status === 'idol') {
        seeds.push({ artist, weight: 1.2 });
      } else if (artist.status === 'love') {
        seeds.push({ artist, weight: 1.0 });
      } else if (artist.status === 'like') {
        seeds.push({ artist, weight: 0.6 });
      } else {
        targets.push(artist);
      }
    }

    if (seeds.length === 0 || targets.length === 0) return;

    for (const target of targets) {
      let list = linksByArtist.get(target.id);
      if (!list) {
        list = [];
        linksByArtist.set(target.id, list);
      }
      for (const seed of seeds) {
        list.push({
          seedArtistId: seed.artist.id,
          seedArtistName: seed.artist.name,
          weight: seed.weight * billTightness,
          eventId,
        });
      }
    }
  };

  // Fast O(R * billsPerSeed) path using catalog-version-cached focused bill index
  if (context.catalogVersion !== undefined && context.catalogVersion > 0) {
    const focusedBillsByArtist = getOrBuildFocusedBillsByArtist(context);
    const visitedGroups = new Set<FocusedBillGroup>();
    for (const seedId of seedIds) {
      const groups = focusedBillsByArtist.get(seedId);
      if (!groups) continue;
      for (const group of groups) {
        if (visitedGroups.has(group)) continue;
        visitedGroups.add(group);
        processGroup(group.eventId, group.artistIds, group.tightness);
      }
    }
    return linksByArtist;
  }

  for (const event of context.allEvents) {
    if (event.hidden || event.lineup.length < 2) continue;

    let hasDaySplits = false;
    for (const entry of event.lineup) {
      if (entry.day) {
        hasDaySplits = true;
        break;
      }
    }

    if (hasDaySplits) {
      const byDay = new Map<string, Set<string>>();
      for (const entry of event.lineup) {
        const key = entry.day ?? '__all__';
        let set = byDay.get(key);
        if (!set) {
          set = new Set<string>();
          byDay.set(key, set);
        }
        set.add(entry.artistId);
      }
      for (const idSet of byDay.values()) {
        const ids = Array.from(idSet);
        if (ids.length >= 2 && ids.length <= MAX_FOCUSED_COBILLING_LINEUP) {
          processGroup(event.id, ids, 1 / Math.sqrt(ids.length - 1));
        }
      }
    } else {
      const uniqueIds = new Set<string>();
      for (const entry of event.lineup) {
        uniqueIds.add(entry.artistId);
      }
      const ids = Array.from(uniqueIds);
      if (ids.length >= 2 && ids.length <= MAX_FOCUSED_COBILLING_LINEUP) {
        processGroup(event.id, ids, 1 / Math.sqrt(ids.length - 1));
      }
    }
  }

  return linksByArtist;
}

export function computeArtistCoBillingAffinity(
  artist: Artist,
  currentEventId: string,
  prepared: PreparedScoringData,
  weights: ScoringWeights
): { coBillingPoints: number; relatedArtists: string[] } {
  if (
    artist.status === 'idol' ||
    artist.status === 'love' ||
    artist.status === 'like'
  ) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  const links = prepared.coBillingLinksByArtist.get(artist.id);
  if (!links || links.length === 0) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  // Exclude links originating from the current event so an opening act doesn't
  // gain artificial co-billing points on the seed artist's own gig.
  const weightBySeed = new Map<string, { name: string; weight: number }>();
  const seenSeedEvent = new Set<string>();
  let totalWeight = 0;

  for (const link of links) {
    if (link.eventId === currentEventId) continue;
    const dedupKey = `${link.seedArtistId}::${link.eventId}`;
    if (seenSeedEvent.has(dedupKey)) continue;
    seenSeedEvent.add(dedupKey);

    totalWeight += link.weight;
    const prev = weightBySeed.get(link.seedArtistId);
    if (prev) {
      prev.weight += link.weight;
    } else {
      weightBySeed.set(link.seedArtistId, {
        name: link.seedArtistName,
        weight: link.weight,
      });
    }
  }

  if (totalWeight <= 0) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  const coBillingPoints = Math.min(
    weights.maxCoBillingAffinity,
    Math.round(totalWeight * 42)
  );
  if (coBillingPoints <= 0) {
    return { coBillingPoints: 0, relatedArtists: [] };
  }

  const relatedArtists = Array.from(weightBySeed.values())
    .sort((a, b) => b.weight - a.weight || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((entry) => entry.name);

  return { coBillingPoints, relatedArtists };
}
