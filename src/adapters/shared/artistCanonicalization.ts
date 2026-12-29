import { normalizeText } from './normalization';

const PERFORMANCE_PAREN_SUFFIX_REGEX =
  /\s*\((?:dj(?:\s+set)?|live(?:\s+set|\s+a\/?v)?|a\/?v\s+live|hybrid\s+live|band|acoustic|acustico|uk|us|es|fr|de|nl|al\s+mediodia)\)\s*$/i;

const PERFORMANCE_TRAILING_SUFFIX_REGEX =
  /\s+(?:dj\s*set|live\s*set|live\s+a\/?v|a\/?v\s+live|hybrid\s+live|live)\s*$/i;

const ARTIST_TYPO_STOPWORDS = new Set([
  'the',
  'los',
  'las',
  'el',
  'la',
  'de',
  'del',
  'and',
  'of',
  'in',
  'a',
  'le',
  'les',
  'dj',
]);

/**
 * Strips trailing performance/format suffixes (`(DJ)`, `(Live)`, `DJ Set`, `(UK)`)
 * while preserving the core artist name.
 */
export function stripArtistFormatSuffixes(raw: string): string {
  let current = normalizeText(raw);
  let prev = '';
  while (current !== prev) {
    prev = current;
    current = current
      .replace(PERFORMANCE_PAREN_SUFFIX_REGEX, '')
      .replace(PERFORMANCE_TRAILING_SUFFIX_REGEX, '')
      .trim();
  }
  return current;
}

/**
 * Extracts canonicalized lowercase tokens from an artist name:
 * - Removes accents/diacritics and trailing format suffixes
 * - Normalizes conjunctions (`&`, `+`, `and`, `y`, `eta`) between tokens to `and`
 * - Drops apostrophes/periods inside abbreviations (`D.C.` -> `dc`, `Jane's` -> `janes`)
 */
export function canonicalArtistWords(raw: string): string[] {
  const base = stripArtistFormatSuffixes(raw);
  if (!base) return [];

  const normalized = base
    .replace(/(?<=\S)\s*(?:&|\+)\s*(?=\S)/g, ' and ')
    .replace(/\s+(?:and|y|eta)\s+/g, ' and ')
    .replace(/['’`´]/g, '')
    .replace(/[^a-z0-9\s]+/g, ' ');

  return normalized.split(/\s+/).filter(Boolean);
}

/**
 * Tier-1 deterministic canonical key for an artist name.
 * Collapses case, accents, punctuation, conjunctions (`&`/`and`/`y`/`+`),
 * trailing `(DJ)`/`DJ Set` suffixes, and spaces for names of compact length >= 5
 * (preserving word boundaries for short names < 5 chars so `KI/KI` != `Kiki` and `DJ S` != `DJs`).
 */
export function canonicalArtistKey(raw: string): string {
  const words = canonicalArtistWords(raw);
  if (words.length === 0) return '';
  const compact = words.join('');
  return compact.length >= 5 ? compact : words.join(' ');
}

function squeezeRepeatedChars(value: string): string {
  return value.replace(/(.)\1+/g, '$1');
}

function boundedDamerauLevenshtein(
  a: string,
  b: string,
  maxDistance: number
): number {
  const lenA = a.length;
  const lenB = b.length;
  if (Math.abs(lenA - lenB) > maxDistance) return maxDistance + 1;
  if (a === b) return 0;
  if (lenA === 0) return lenB;
  if (lenB === 0) return lenA;

  const d: number[][] = Array.from({ length: lenA + 1 }, () =>
    new Array<number>(lenB + 1).fill(0)
  );
  for (let i = 0; i <= lenA; i += 1) d[i][0] = i;
  for (let j = 0; j <= lenB; j += 1) d[0][j] = j;

  for (let i = 1; i <= lenA; i += 1) {
    let rowMin = maxDistance + 1;
    for (let j = 1; j <= lenB; j += 1) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let val = Math.min(
        d[i - 1][j] + 1,
        d[i][j - 1] + 1,
        d[i - 1][j - 1] + cost
      );
      if (
        i > 1 &&
        j > 1 &&
        a.charCodeAt(i - 1) === b.charCodeAt(j - 2) &&
        a.charCodeAt(i - 2) === b.charCodeAt(j - 1)
      ) {
        val = Math.min(val, d[i - 2][j - 2] + 1);
      }
      d[i][j] = val;
      if (val < rowMin) rowMin = val;
    }
    if (rowMin > maxDistance) return maxDistance + 1;
  }

  return d[lenA][lenB];
}

interface ArtistSignature {
  key: string;
  compact: string;
  words: string[];
  squeezed: string;
}

function buildSignature(raw: string): ArtistSignature | null {
  const words = canonicalArtistWords(raw);
  if (words.length === 0) return null;
  const compact = words.join('');
  const key = compact.length >= 5 ? compact : words.join(' ');
  return {
    key,
    compact,
    words,
    squeezed: squeezeRepeatedChars(compact),
  };
}

function isTrailingDigitSeriesDifference(a: string, b: string): boolean {
  const strippedA = a.replace(/\d+$/, '');
  const strippedB = b.replace(/\d+$/, '');
  if (strippedA !== strippedB) return false;
  const lastA = a[a.length - 1] ?? '';
  const lastB = b[b.length - 1] ?? '';
  return /\d/.test(lastA) || /\d/.test(lastB);
}

/**
 * Tier-2 high-precision spelling-typo matcher between two artist signatures.
 * Catches genuine spelling errors (`Red Hot Chili Peppers` vs `Red Hot Chilli Peppers`,
 * `The Smashing Pumpkins` vs `The Smashing Pumkpins`, `Dropkick Murphys` vs `Dropkick Muphys`,
 * `Chris Stussy` vs `CHRIS STASSY`, `Nina Kraviz` vs `Nina Kravitz`, `Viva Belgrado` vs `Viva Blegrado`)
 * while protecting distinct artists (`Moodymanc` vs `Moodymann`, `Miguel Campbell` vs `Miguel Campello`,
 * `Clouds` vs `Cloudy`, `Patrick Watson` vs `Patrick Mason`, `Stella K` vs `Stella Z`).
 */
export function areArtistSignaturesTypoVariants(
  sigA: ArtistSignature,
  sigB: ArtistSignature
): boolean {
  if (sigA.key === sigB.key) return true;

  const k1 = sigA.compact;
  const k2 = sigB.compact;
  if (!k1 || !k2) return false;
  if (isTrailingDigitSeriesDifference(k1, k2)) return false;

  const minLen = Math.min(k1.length, k2.length);

  // Rule 2a: Double-letter gemination typo (e.g. "Chili" vs "Chilli", "Allien" vs "Alien", "Morissette" vs "Morrisette")
  if (
    sigA.squeezed === sigB.squeezed &&
    minLen >= 7 &&
    (sigA.words.length >= 2 || minLen >= 8)
  ) {
    return true;
  }

  // Rule 2b: Single adjacent character transposition on names of length >= 8
  // (e.g. "Smashing Pumkpins", "Skunk Ananise", "Viva Blegrado", "Jhon Acquaviva", "Kokoscha")
  if (k1.length === k2.length && k1.length >= 8) {
    const diffs: number[] = [];
    for (let i = 0; i < k1.length; i += 1) {
      if (k1.charCodeAt(i) !== k2.charCodeAt(i)) {
        diffs.push(i);
        if (diffs.length > 2) break;
      }
    }
    if (
      diffs.length === 2 &&
      diffs[1] === diffs[0] + 1 &&
      k1.charCodeAt(diffs[0]) === k2.charCodeAt(diffs[1]) &&
      k1.charCodeAt(diffs[1]) === k2.charCodeAt(diffs[0])
    ) {
      return true;
    }
  }

  // Rule 2c: Multi-word single-character typo on a long word when >= 1 meaningful word matches exactly
  // (e.g. "Dropkick Muphys", "CHRIS STASSY", "Nina Kravitz", "The Black Eyes Peas", "Maya Janes Coles")
  if (
    sigA.words.length === sigB.words.length &&
    sigA.words.length >= 2 &&
    minLen >= 10
  ) {
    const diffIdxs: number[] = [];
    for (let i = 0; i < sigA.words.length; i += 1) {
      if (sigA.words[i] !== sigB.words[i]) {
        diffIdxs.push(i);
        if (diffIdxs.length > 1) break;
      }
    }
    if (diffIdxs.length === 1) {
      const idx = diffIdxs[0];
      let hasSharedMeaningfulWord = false;
      for (let i = 0; i < sigA.words.length; i += 1) {
        if (i === idx) continue;
        const w = sigA.words[i];
        if (w.length >= 3 && !ARTIST_TYPO_STOPWORDS.has(w)) {
          hasSharedMeaningfulWord = true;
          break;
        }
      }
      const minWordLen = sigA.words.length >= 3 ? 4 : 5;
      if (
        hasSharedMeaningfulWord &&
        Math.min(sigA.words[idx].length, sigB.words[idx].length) >= minWordLen &&
        boundedDamerauLevenshtein(sigA.words[idx], sigB.words[idx], 1) === 1
      ) {
        return true;
      }
    }
  }

  return false;
}

export function areArtistNamesTypoVariants(rawA: string, rawB: string): boolean {
  const sigA = buildSignature(rawA);
  const sigB = buildSignature(rawB);
  if (!sigA || !sigB) return false;
  return areArtistSignaturesTypoVariants(sigA, sigB);
}

function isAllCapsName(name: string): boolean {
  const letters = name.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  return letters.length > 4 && letters === letters.toUpperCase();
}

function isAllLowerName(name: string): boolean {
  const letters = name.replace(/[^A-Za-zÁÉÍÓÚÜÑáéíóúüñ]/g, '');
  return letters.length > 3 && letters === letters.toLowerCase();
}

function hasFormatSuffix(name: string): boolean {
  return (
    PERFORMANCE_PAREN_SUFFIX_REGEX.test(name.trim()) ||
    PERFORMANCE_TRAILING_SUFFIX_REGEX.test(name.trim())
  );
}

function hasDiacritics(name: string): boolean {
  return name.normalize('NFD') !== name.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Scores a candidate artist display name for readability/authenticity when choosing
 * the canonical spelling among equivalent variants.
 */
export function preferCanonicalArtistDisplayName(
  candidates: Array<{ name: string; weight?: number; preferred?: boolean }>
): string {
  if (candidates.length === 0) return '';
  const sorted = [...candidates].sort((a, b) => {
    // 1. Explicitly curated / preferred entries win when weights are close
    const prefDiff = Number(Boolean(b.preferred)) - Number(Boolean(a.preferred));
    if (prefDiff !== 0) return prefDiff;

    // 2. Higher occurrence weight across catalog/editions wins (kills 1x typos vs 4x real spelling)
    const weightDiff = (b.weight ?? 1) - (a.weight ?? 1);
    if (weightDiff !== 0) return weightDiff;

    // 3. Avoid trailing "(DJ)" / "DJ Set" suffixes when a clean base name exists
    const suffixDiff =
      Number(hasFormatSuffix(a.name)) - Number(hasFormatSuffix(b.name));
    if (suffixDiff !== 0) return suffixDiff;

    // 4. Avoid ALL-CAPS shouting
    const capsDiff = Number(isAllCapsName(a.name)) - Number(isAllCapsName(b.name));
    if (capsDiff !== 0) return capsDiff;

    // 5. Prefer mixed-case over all-lowercase
    const lowerDiff =
      Number(isAllLowerName(a.name)) - Number(isAllLowerName(b.name));
    if (lowerDiff !== 0) return lowerDiff;

    // 6. Prefer properly accented spellings (e.g. "Antònia Font", "Eskean Kristö")
    const accentDiff = Number(hasDiacritics(b.name)) - Number(hasDiacritics(a.name));
    if (accentDiff !== 0) return accentDiff;

    // 7. Prefer cleaner concise form, then deterministic alphabetical order
    if (a.name.length !== b.name.length) return a.name.length - b.name.length;
    return a.name.localeCompare(b.name);
  });

  return sorted[0].name;
}

export interface ArtistCanonicalCluster {
  canonicalKey: string;
  canonicalName: string;
  memberKeys: string[];
  memberNames: string[];
}

export interface ArtistCanonicalMapResult {
  /** Maps any raw variant's `canonicalArtistKey(name)` -> canonical cluster key */
  keyToCanonicalKey: Map<string, string>;
  /** Maps any canonical cluster key -> chosen canonical display name */
  canonicalNameByKey: Map<string, string>;
  /** All clusters that consolidated 2+ distinct raw spellings */
  mergedClusters: ArtistCanonicalCluster[];
}

export interface ArtistNameObservation {
  name: string;
  weight?: number;
  preferred?: boolean;
}

/**
 * Builds a deterministic canonical mapping across a collection of artist names using:
 * - Tier 1: `canonicalArtistKey` (case, accents, punctuation, conjunctions, format suffixes)
 * - Tier 2: High-precision spelling-typo clustering (double-letters, transpositions, 1-char multi-word typos)
 *
 * Uses bucketed indexing so clustering ~8,000 artists finishes in a few milliseconds.
 */
export function buildArtistCanonicalMap(
  observations: ArtistNameObservation[]
): ArtistCanonicalMapResult {
  // Step 1: Group exact Tier-1 canonical keys and accumulate weights per raw spelling
  const tier1Groups = new Map<
    string,
    {
      sig: ArtistSignature;
      totalWeight: number;
      preferred: boolean;
      spellings: Map<string, { name: string; weight: number; preferred: boolean }>;
    }
  >();

  for (const obs of observations) {
    const cleanName = obs.name.replace(/\s+/g, ' ').trim();
    if (!cleanName) continue;
    const sig = buildSignature(cleanName);
    if (!sig) continue;

    const weight = obs.weight ?? 1;
    const preferred = Boolean(obs.preferred);

    let group = tier1Groups.get(sig.key);
    if (!group) {
      group = {
        sig,
        totalWeight: 0,
        preferred: false,
        spellings: new Map(),
      };
      tier1Groups.set(sig.key, group);
    }
    group.totalWeight += weight;
    if (preferred) group.preferred = true;

    const prevSpelling = group.spellings.get(cleanName);
    if (prevSpelling) {
      prevSpelling.weight += weight;
      if (preferred) prevSpelling.preferred = true;
    } else {
      group.spellings.set(cleanName, { name: cleanName, weight, preferred });
    }
  }

  const groupList = Array.from(tier1Groups.values());
  const n = groupList.length;

  // Union-Find for Tier-2 typo consolidation
  const parent = new Int32Array(n);
  for (let i = 0; i < n; i += 1) parent[i] = i;

  const find = (x: number): number => {
    let root = x;
    while (parent[root] !== root) root = parent[root];
    let curr = x;
    while (parent[curr] !== root) {
      const next = parent[curr];
      parent[curr] = root;
      curr = next;
    }
    return root;
  };

  const unite = (a: number, b: number): void => {
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) {
      parent[rb] = ra;
    }
  };

  // Bucket candidates for O(N) Tier-2 comparison
  const buckets = new Map<string, number[]>();
  const addBucket = (bucketKey: string, idx: number) => {
    const list = buckets.get(bucketKey);
    if (list) list.push(idx);
    else buckets.set(bucketKey, [idx]);
  };

  for (let i = 0; i < n; i += 1) {
    const { sig } = groupList[i];
    if (sig.compact.length >= 7) {
      addBucket(`sq:${sig.squeezed}`, i);
      addBucket(`p3:${sig.compact.slice(0, 3)}`, i);
      // Also bucket by last 3 chars in case the typo is in the first 3 chars (e.g. "Jhon" vs "John")
      addBucket(`s3:${sig.compact.slice(-3)}`, i);
    }
    if (sig.words.length >= 2) {
      for (const word of sig.words) {
        if (word.length >= 3 && !ARTIST_TYPO_STOPWORDS.has(word)) {
          addBucket(`w:${word}`, i);
        }
      }
    }
  }

  const checkedPairs = new Set<string>();
  for (const idxs of buckets.values()) {
    if (idxs.length < 2 || idxs.length > 90) continue;
    for (let a = 0; a < idxs.length; a += 1) {
      for (let b = a + 1; b < idxs.length; b += 1) {
        const i = idxs[a];
        const j = idxs[b];
        if (find(i) === find(j)) continue;
        const pairKey = i < j ? `${i}:${j}` : `${j}:${i}`;
        if (checkedPairs.has(pairKey)) continue;
        checkedPairs.add(pairKey);

        if (areArtistSignaturesTypoVariants(groupList[i].sig, groupList[j].sig)) {
          unite(i, j);
        }
      }
    }
  }

  // Step 3: Assemble clusters and pick canonical display name + canonical key
  const clustersByRoot = new Map<number, number[]>();
  for (let i = 0; i < n; i += 1) {
    const root = find(i);
    const list = clustersByRoot.get(root);
    if (list) list.push(i);
    else clustersByRoot.set(root, [i]);
  }

  const keyToCanonicalKey = new Map<string, string>();
  const canonicalNameByKey = new Map<string, string>();
  const mergedClusters: ArtistCanonicalCluster[] = [];

  for (const memberIndices of clustersByRoot.values()) {
    const allSpellings: Array<{ name: string; weight: number; preferred: boolean }> =
      [];
    const memberKeys: string[] = [];

    for (const idx of memberIndices) {
      const grp = groupList[idx];
      memberKeys.push(grp.sig.key);
      for (const sp of grp.spellings.values()) {
        allSpellings.push(sp);
      }
    }

    const canonicalName = preferCanonicalArtistDisplayName(allSpellings);
    const canonicalKey = canonicalArtistKey(canonicalName) || memberKeys[0];

    canonicalNameByKey.set(canonicalKey, canonicalName);
    for (const mk of memberKeys) {
      keyToCanonicalKey.set(mk, canonicalKey);
    }

    if (allSpellings.length > 1) {
      mergedClusters.push({
        canonicalKey,
        canonicalName,
        memberKeys: memberKeys.sort(),
        memberNames: allSpellings.map((s) => s.name).sort(),
      });
    }
  }

  return {
    keyToCanonicalKey,
    canonicalNameByKey,
    mergedClusters,
  };
}
