import { getBundledPastFestivalSeries } from '../data/pastFestivals';
import {
  BROAD_UMBRELLA_TAGS,
  haversineDistanceKm,
  normalizeArtistGraphKey,
  normalizeTag,
  parseExplicitDislikedTags,
} from '../scoring';
import type { Artist, Event, UserLocation, Venue } from '../types';

export interface RadarPortraitTrait {
  level: number;
  id: string;
  title: string;
  icon: string;
  unlocked: boolean;
  summary: string;
  unlockHint: string;
  progress: number;
}

export interface RadarLevelInfo {
  level: number;
  maxLevel: number;
  title: string;
  /** Progress (0..1) toward unlocking the next trait */
  progress: number;
  /** Short hint explaining what unlocks the next trait */
  nextUnlockHint: string | null;
  nextTraitTitle: string | null;
  latestUnlockedTrait: RadarPortraitTrait | null;
  traits: RadarPortraitTrait[];
  unlockedCount: number;
  /** Cohesive multi-sentence profile description assembled from all unlocked traits */
  fullDescription: string;
  stats: {
    idolCount: number;
    loveCount: number;
    likeCount: number;
    mutedCount: number;
    ratedArtists: number;
    interestedEvents: number;
    attendedEvents: number;
  };
}

function formatTagLabel(tag: string): string {
  return tag.replace(/-/g, ' ');
}

function joinSpanishList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0];
  if (items.length === 2) return `${items[0]} y ${items[1]}`;
  return `${items.slice(0, -1).join(', ')} y ${items[items.length - 1]}`;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function ratioProgress(current: number, target: number): number {
  if (target <= 0) return 1;
  return clamp01(current / target);
}

function formatRemainingHint(parts: Array<{ left: number; label: string }>): string {
  const pending = parts.filter((p) => p.left > 0);
  if (pending.length === 0) return 'Listo para desbloquear';
  return `Te falta: ${pending.map((p) => `${p.left} ${p.label}`).join(' y ')}`;
}

// Precomputed once on first call so `computeRadarLevel` never re-normalizes 10,000+ archive names per tap
let cachedFestivalArtistKeySets: Array<{ name: string; keys: Set<string> }> | null =
  null;

function getFestivalArtistKeySets(): Array<{ name: string; keys: Set<string> }> {
  if (!cachedFestivalArtistKeySets) {
    cachedFestivalArtistKeySets = getBundledPastFestivalSeries().map((series) => {
      const keys = new Set<string>();
      for (const ed of series.editions) {
        for (const rawName of ed.lineup) {
          const k = normalizeArtistGraphKey(rawName);
          if (k) keys.add(k);
        }
      }
      return { name: series.name, keys };
    });
  }
  return cachedFestivalArtistKeySets;
}

// Cached catalog tag IDF stats (only rebuilt when catalog size changes, never on status taps)
let cachedDocFreqCount = -1;
let cachedDocFreqMap: Map<string, number> = new Map();
let cachedTotalTaggedArtists = 0;

function getCatalogDocFreq(
  artistsById: Record<string, Artist>,
  knownArtistCount?: number
): {
  docFreq: Map<string, number>;
  totalTaggedArtists: number;
} {
  if (
    knownArtistCount !== undefined &&
    cachedDocFreqCount === knownArtistCount
  ) {
    return {
      docFreq: cachedDocFreqMap,
      totalTaggedArtists: cachedTotalTaggedArtists,
    };
  }
  const artists = Object.values(artistsById);
  if (cachedDocFreqCount === artists.length) {
    return {
      docFreq: cachedDocFreqMap,
      totalTaggedArtists: cachedTotalTaggedArtists,
    };
  }
  const docFreq = new Map<string, number>();
  let totalTagged = 0;
  for (const artist of artists) {
    if (artist.tags.length === 0) continue;
    totalTagged += 1;
    const seenDoc = new Set<string>();
    for (const raw of artist.tags) {
      const k = normalizeTag(raw);
      if (!k || seenDoc.has(k)) continue;
      seenDoc.add(k);
      docFreq.set(k, (docFreq.get(k) ?? 0) + 1);
    }
  }
  cachedDocFreqCount = artists.length;
  cachedDocFreqMap = docFreq;
  cachedTotalTaggedArtists = totalTagged;
  return { docFreq, totalTaggedArtists: totalTagged };
}

/**
 * Computes the user's progressive Radar level (0..12) and unlocked musical portrait traits.
 * Each level unlocks a real, data-derived trait of the user's live-music identity
 * (1-2 levels typically unlock during the initial festival onboarding; ceiling scales to 620+ ratings).
 */
export function computeRadarLevel(input: {
  artistsById: Record<string, Artist>;
  eventsById: Record<string, Event>;
  venuesById?: Record<string, Venue>;
  homeLocation?: UserLocation;
  dislikedStyles?: string;
  ratedArtistIds?: ReadonlySet<string>;
  interestedEventIds?: ReadonlySet<string>;
  attendedEventIds?: ReadonlySet<string>;
  catalogArtistCount?: number;
}): RadarLevelInfo {
  const loveArtists: Artist[] = [];
  const likeArtists: Artist[] = [];
  const mutedArtists: Artist[] = [];

  const { docFreq, totalTaggedArtists } = getCatalogDocFreq(
    input.artistsById,
    input.catalogArtistCount
  );
  const positiveTagWeights = new Map<string, number>();
  const mutedTagCounts = new Map<string, number>();

  const artistsToScan: Iterable<Artist> = input.ratedArtistIds
    ? (function* () {
        for (const id of input.ratedArtistIds!) {
          const artist = input.artistsById[id];
          if (artist) yield artist;
        }
      })()
    : Object.values(input.artistsById);

  for (const artist of artistsToScan) {
    if (artist.status === 'neutral') continue;

    if (artist.status === 'idol' || artist.status === 'love') {
      loveArtists.push(artist);
      const w = artist.status === 'idol' ? 3 : 2;
      for (const raw of artist.tags) {
        const k = normalizeTag(raw);
        if (k) positiveTagWeights.set(k, (positiveTagWeights.get(k) ?? 0) + w);
      }
    } else if (artist.status === 'like') {
      likeArtists.push(artist);
      for (const raw of artist.tags) {
        const k = normalizeTag(raw);
        if (k) positiveTagWeights.set(k, (positiveTagWeights.get(k) ?? 0) + 1);
      }
    } else if (artist.status === 'muted') {
      mutedArtists.push(artist);
      for (const raw of artist.tags) {
        const k = normalizeTag(raw);
        if (k) mutedTagCounts.set(k, (mutedTagCounts.get(k) ?? 0) + 1);
      }
    }
  }

  const idolCount = loveArtists.filter((a) => a.status === 'idol').length;
  const loveCount = loveArtists.length;
  const likeCount = likeArtists.length;
  const mutedCount = mutedArtists.length;
  const positiveCount = loveCount + likeCount;
  const ratedArtists = positiveCount + mutedCount;

  let interestedEvents = 0;
  let attendedEvents = 0;
  let travelPlans = 0;
  let clubPlans = 0;
  let festivalPlans = 0;

  const eventsToScan: Iterable<Event> =
    input.interestedEventIds && input.attendedEventIds
      ? (function* () {
          for (const id of input.interestedEventIds!) {
            const ev = input.eventsById[id];
            if (ev) yield ev;
          }
          for (const id of input.attendedEventIds!) {
            const ev = input.eventsById[id];
            if (ev) yield ev;
          }
        })()
      : Object.values(input.eventsById);

  for (const ev of eventsToScan) {
    if (ev.intent === 'interested' || ev.intent === 'attended') {
      if (ev.intent === 'interested') interestedEvents += 1;
      if (ev.intent === 'attended') attendedEvents += 1;
      if (ev.kind === 'club') clubPlans += 1;
      if (ev.kind === 'festival') festivalPlans += 1;
      if (input.venuesById && input.homeLocation) {
        const venue = input.venuesById[ev.venueId];
        if (venue) {
          const km = haversineDistanceKm(input.homeLocation, venue);
          if (km >= 140) travelPlans += 1;
        }
      }
    }
  }
  const totalPlans = interestedEvents + attendedEvents;

  // Ranked positive tags (core) and high-IDF niche tags
  const rankedPositiveTags = Array.from(positiveTagWeights.entries()).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0])
  );
  const topCoreTags = rankedPositiveTags
    .slice(0, 3)
    .map(([t]) => formatTagLabel(t));

  const rankedNicheTags = rankedPositiveTags
    .filter(([t, w]) => !BROAD_UMBRELLA_TAGS.has(t) && w >= 2)
    .map(([t, w]) => {
      const df = docFreq.get(t) ?? 1;
      const idf =
        totalTaggedArtists >= 30
          ? Math.log((totalTaggedArtists + 1) / (df + 1))
          : 1.5;
      return { tag: t, score: w * Math.max(0.5, idf) };
    })
    .sort((a, b) => b.score - a.score || a.tag.localeCompare(b.tag));

  const topNicheTags = rankedNicheTags
    .slice(0, 3)
    .map((item) => `#${item.tag}`);

  // Clear negative / avoided tags (explicit + organic muted tags not strong in positive)
  const explicitDisliked = Array.from(
    parseExplicitDislikedTags(input.dislikedStyles)
  );
  const organicDisliked = Array.from(mutedTagCounts.entries())
    .filter(([t, count]) => {
      if (BROAD_UMBRELLA_TAGS.has(t)) return false;
      const posW = positiveTagWeights.get(t) ?? 0;
      return count >= 2 && count > posW;
    })
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([t]) => t);
  const avoidedTags = Array.from(
    new Set([...explicitDisliked, ...organicDisliked])
  ).slice(0, 3);

  // Two contrasting positive poles (e.g. electronic vs guitars) + anchor artists (idols prioritized first)
  const poleAnchors = [...loveArtists, ...likeArtists];
  const sortedAnchorsByGraph = [...loveArtists].sort((a, b) => {
    const idolDiff = (b.status === 'idol' ? 1 : 0) - (a.status === 'idol' ? 1 : 0);
    if (idolDiff !== 0) return idolDiff;
    const simDiff = (b.similarArtists?.length ?? 0) - (a.similarArtists?.length ?? 0);
    if (simDiff !== 0) return simDiff;
    return a.name.localeCompare(b.name);
  });
  const topGravitationalNames = (
    sortedAnchorsByGraph.length >= 3
      ? sortedAnchorsByGraph
      : [...sortedAnchorsByGraph, ...likeArtists]
  )
    .slice(0, 4)
    .map((a) => a.name);

  // Find two distinct scenes within the user's positive artists for "Doble vertiente"
  const distinctSceneTags = rankedPositiveTags
    .filter(([t]) => t !== 'euskal-scene' && t !== 'alternative' && t !== 'alternativo')
    .map(([t]) => t);
  const primaryScene = distinctSceneTags[0];
  let secondaryScene: string | undefined;
  if (primaryScene) {
    // Prefer a tag that co-occurs less frequently with primaryScene among positive artists
    let bestScore = -1;
    for (const cand of distinctSceneTags.slice(1, 8)) {
      const candW = positiveTagWeights.get(cand) ?? 0;
      let coOccur = 0;
      for (const a of poleAnchors) {
        const set = new Set(a.tags.map(normalizeTag));
        if (set.has(primaryScene) && set.has(cand)) coOccur += 1;
      }
      const separation = candW / (1 + coOccur * 1.5);
      if (separation > bestScore) {
        bestScore = separation;
        secondaryScene = cand;
      }
    }
  }

  // Festival DNA: match positive artists against cached historical festival key sets (O(F * P))
  const topFestivalMatches: Array<{ name: string; score: number; hits: number }> = [];
  if (positiveCount >= 8) {
    const positiveKeySet = new Set<string>(
      poleAnchors.map((a) => normalizeArtistGraphKey(a.name)).filter(Boolean)
    );
    const mutedKeySet = new Set<string>(
      mutedArtists.map((a) => normalizeArtistGraphKey(a.name)).filter(Boolean)
    );
    for (const fest of getFestivalArtistKeySets()) {
      let hits = 0;
      let misses = 0;
      for (const pk of positiveKeySet) {
        if (fest.keys.has(pk)) hits += 1;
      }
      for (const mk of mutedKeySet) {
        if (fest.keys.has(mk)) misses += 1;
      }
      if (hits >= 3) {
        topFestivalMatches.push({
          name: fest.name,
          hits,
          score: hits * 2 - misses * 0.8,
        });
      }
    }
    topFestivalMatches.sort(
      (a, b) => b.score - a.score || b.hits - a.hits || a.name.localeCompare(b.name)
    );
  }

  // Local/euskal vs international balance
  const localTags = new Set(['euskal-scene', 'euskal', 'basque', 'indie-espanol', 'rock-estatal', 'spanish']);
  let localPositiveCount = 0;
  for (const a of poleAnchors) {
    if (a.tags.some((t) => localTags.has(normalizeTag(t)))) {
      localPositiveCount += 1;
    }
  }
  const localRatio = positiveCount > 0 ? localPositiveCount / positiveCount : 0;
  const mutedRatioPct =
    ratedArtists > 0 ? Math.round((mutedCount / ratedArtists) * 100) : 0;

  // Build the 12 progressive traits
  const definitions: Array<{
    level: number;
    id: string;
    title: string;
    icon: string;
    unlocked: boolean;
    progress: number;
    unlockHint: string;
    summary: string;
  }> = [
    {
      level: 1,
      id: 'sonic_core',
      title: 'Núcleo sonoro',
      icon: 'pulse',
      unlocked: positiveCount >= 6,
      progress: ratioProgress(positiveCount, 6),
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 6 - positiveCount), label: 'señales positivas' },
      ]),
      summary:
        topCoreTags.length > 0
          ? `Tu núcleo musical gravita alrededor de ${joinSpanishList(topCoreTags)}.`
          : `Ya tienes ${positiveCount} artistas ancla marcando el rumbo inicial de tu radar.`,
    },
    {
      level: 2,
      id: 'anti_noise',
      title: 'Frontera anti-ruido',
      icon: 'shield-checkmark',
      unlocked: ratedArtists >= 10 && mutedCount >= 4,
      progress:
        (ratioProgress(ratedArtists, 10) + ratioProgress(mutedCount, 4)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 10 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 4 - mutedCount), label: 'artistas en OFF' },
      ]),
      summary:
        avoidedTags.length > 0
          ? `Sabes bien lo que NO quieres en tu agenda: apartas ${joinSpanishList(
              avoidedTags.map(formatTagLabel)
            )}.`
          : `Con ${mutedCount} descartes iniciales ya empiezas a limpiar el ruido de tu radar.`,
    },
    {
      level: 3,
      id: 'dual_poles',
      title: 'Doble vertiente',
      icon: 'git-branch',
      unlocked: ratedArtists >= 22 && positiveCount >= 14,
      progress:
        (ratioProgress(ratedArtists, 22) + ratioProgress(positiveCount, 14)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 22 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 14 - positiveCount), label: 'señales positivas' },
      ]),
      summary:
        primaryScene && secondaryScene
          ? `En tu gusto conviven dos vertientes claras: ${formatTagLabel(
              primaryScene
            )} por un lado y ${formatTagLabel(secondaryScene)} por el otro.`
          : `Tu perfil mantiene un foco coherente y muy definido alrededor de ${
              primaryScene ? formatTagLabel(primaryScene) : 'tu escena principal'
            }.`,
    },
    {
      level: 4,
      id: 'niche_signature',
      title: 'Firma de nicho',
      icon: 'diamond',
      unlocked: ratedArtists >= 40 && positiveCount >= 24,
      progress:
        (ratioProgress(ratedArtists, 40) + ratioProgress(positiveCount, 24)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 40 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 24 - positiveCount), label: 'señales positivas' },
      ]),
      summary:
        topNicheTags.length > 0
          ? `Más allá de los grandes géneros, te definen microescenas concretas como ${joinSpanishList(
              topNicheTags
            )}.`
          : `Tu colección empieza a perfilar subgéneros propios fuera del mainstream.`,
    },
    {
      level: 5,
      id: 'live_territory',
      title: 'Territorio de directo',
      icon: 'compass',
      unlocked: ratedArtists >= 65 || (ratedArtists >= 38 && totalPlans >= 3),
      progress: Math.max(
        ratioProgress(ratedArtists, 65),
        (ratioProgress(ratedArtists, 38) + ratioProgress(totalPlans, 3)) / 2
      ),
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 65 - ratedArtists), label: 'valoraciones (o 3 planes)' },
      ]),
      summary:
        travelPlans >= 2
          ? `No te limitas a tu ciudad: marcas planes de viaje (${travelPlans}) cuando el cartel merece la escapada.`
          : festivalPlans >= 2
          ? `Tienes alma de festivalero: acumulas ${festivalPlans} festivales en tu radar personal.`
          : clubPlans >= 2
          ? `Te mueves cómodo entre sesiones de club (${clubPlans}) y directos de sala.`
          : totalPlans > 0
          ? `Ya sigues ${totalPlans} ${
              totalPlans === 1 ? 'plan real' : 'planes reales'
            } en agenda, calibrando tu radar con conciertos concretos.`
          : `Tu radar ya tiene base sólida (${ratedArtists} artistas); marca planes "VOY" para afinar tu radio de viaje.`,
    },
    {
      level: 6,
      id: 'fine_compass',
      title: 'Brújula de matices',
      icon: 'options',
      unlocked: ratedArtists >= 95 && mutedCount >= 15,
      progress:
        (ratioProgress(ratedArtists, 95) + ratioProgress(mutedCount, 15)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 95 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 15 - mutedCount), label: 'artistas en OFF' },
      ]),
      summary:
        mutedRatioPct >= 30
          ? `Criterio muy exigente (${mutedRatioPct}% de descartes): prefieres un radar quirúrgico sin concesiones.`
          : `Criterio abierto pero con filtro (${mutedRatioPct}% de descartes): dejas espacio al descubrimiento sin perder el norte.`,
    },
    {
      level: 7,
      id: 'anchor_constellation',
      title: 'Constelación ancla',
      icon: 'planet',
      unlocked: ratedArtists >= 135 && loveCount >= 15,
      progress:
        (ratioProgress(ratedArtists, 135) + ratioProgress(loveCount, 15)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 135 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 15 - loveCount), label: 'artistas en Me flipa / Obsesión' },
      ]),
      summary:
        topGravitationalNames.length > 0
          ? `Tus pilares gravitacionales son ${joinSpanishList(
              topGravitationalNames
            )}: tiran del grafo de similares para detectar joyas nuevas.`
          : `Tus ${loveCount} artistas top ya forman una red sólida de recomendaciones.`,
    },
    {
      level: 8,
      id: 'festival_dna',
      title: 'ADN de festival',
      icon: 'musical-notes',
      unlocked: ratedArtists >= 190 && loveCount >= 24,
      progress:
        (ratioProgress(ratedArtists, 190) + ratioProgress(loveCount, 24)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 190 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 24 - loveCount), label: 'artistas en Me flipa / Obsesión' },
      ]),
      summary:
        topFestivalMatches.length > 0
          ? `Tus gustos conectan de lleno con el archivo histórico de ${joinSpanishList(
              topFestivalMatches.slice(0, 3).map((f) => f.name)
            )}.`
          : `Tu perfil ya permite comparar carteles enteros de festivales europeos y estatales.`,
    },
    {
      level: 9,
      id: 'scene_balance',
      title: 'Escena local y global',
      icon: 'globe',
      unlocked: ratedArtists >= 260 && mutedCount >= 38,
      progress:
        (ratioProgress(ratedArtists, 260) + ratioProgress(mutedCount, 38)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 260 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 38 - mutedCount), label: 'artistas en OFF' },
      ]),
      summary:
        localRatio >= 0.25
          ? `Equilibras giras internacionales con un vínculo fuerte a la escena local y estatal.`
          : `Tu oído mira sobre todo al circuito internacional y a giras europeas seleccionadas.`,
    },
    {
      level: 10,
      id: 'curator_range',
      title: 'Amplitud de curador',
      icon: 'layers',
      unlocked: ratedArtists >= 350 && loveCount >= 45,
      progress:
        (ratioProgress(ratedArtists, 350) + ratioProgress(loveCount, 45)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 350 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 45 - loveCount), label: 'artistas en Me flipa / Obsesión' },
      ]),
      summary:
        rankedNicheTags.length >= 10
          ? `Perfil transversal de alto espectro: manejas más de ${rankedNicheTags.length} microescenas distintas con criterio propio.`
          : `Perfil especialista de gran profundidad: profundizas mucho en tus escenas clave sin dispersarte.`,
    },
    {
      level: 11,
      id: 'long_range_radar',
      title: 'Radar de largo alcance',
      icon: 'radio',
      unlocked: ratedArtists >= 460 && mutedCount >= 68,
      progress:
        (ratioProgress(ratedArtists, 460) + ratioProgress(mutedCount, 68)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 460 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 68 - mutedCount), label: 'artistas en OFF' },
      ]),
      summary: `Con ${ratedArtists} artistas calibrados, tu radar distingue matices sutiles incluso en giras emergentes y carteles pequeños.`,
    },
    {
      level: 12,
      id: 'live_oracle',
      title: 'Oráculo del directo',
      icon: 'sparkles',
      unlocked: ratedArtists >= 600 && loveCount >= 70,
      progress:
        (ratioProgress(ratedArtists, 600) + ratioProgress(loveCount, 70)) / 2,
      unlockHint: formatRemainingHint([
        { left: Math.max(0, 600 - ratedArtists), label: 'valoraciones' },
        { left: Math.max(0, 70 - loveCount), label: 'artistas en Me flipa / Obsesión' },
      ]),
      summary:
        idolCount > 0
          ? `Retrato musical maestro completado: ${idolCount} en Obsesión, ${loveCount - idolCount} en Me flipa, ${likeCount} en Me va y ${mutedCount} en OFF trazan tu identidad de directo al milímetro.`
          : `Retrato musical maestro completado: ${loveCount} en Me flipa, ${likeCount} en Me va y ${mutedCount} en OFF trazan tu identidad de directo al milímetro.`,
    },
  ];

  // Enforce sequential progression: level N requires all previous levels unlocked
  let highestSequentialLevel = 0;
  const traits: RadarPortraitTrait[] = [];
  for (const def of definitions) {
    const canUnlock = def.unlocked && highestSequentialLevel === def.level - 1;
    if (canUnlock) {
      highestSequentialLevel = def.level;
    }
    traits.push({
      level: def.level,
      id: def.id,
      title: def.title,
      icon: def.icon,
      unlocked: canUnlock,
      summary: def.summary,
      unlockHint: def.unlockHint,
      progress: canUnlock ? 1 : def.progress,
    });
  }

  const latestUnlockedTrait =
    highestSequentialLevel > 0 ? traits[highestSequentialLevel - 1] : null;
  const nextTrait =
    highestSequentialLevel < traits.length
      ? traits[highestSequentialLevel]
      : null;

  const unlockedTraits = traits.filter((t) => t.unlocked);
  const fullDescription =
    unlockedTraits.length > 0
      ? unlockedTraits.map((t) => t.summary).join(' ')
      : 'Empieza marcando tus festivales y artistas favoritos para ir revelando tu retrato musical paso a paso.';

  return {
    level: highestSequentialLevel,
    maxLevel: traits.length,
    title: latestUnlockedTrait?.title ?? 'Oído en calma',
    progress: nextTrait ? nextTrait.progress : 1,
    nextUnlockHint: nextTrait ? nextTrait.unlockHint : null,
    nextTraitTitle: nextTrait ? nextTrait.title : null,
    latestUnlockedTrait,
    traits,
    unlockedCount: unlockedTraits.length,
    fullDescription,
    stats: {
      idolCount,
      loveCount,
      likeCount,
      mutedCount,
      ratedArtists,
      interestedEvents,
      attendedEvents,
    },
  };
}
