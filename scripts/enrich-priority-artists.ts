import fs from 'node:fs';
import path from 'node:path';
import { hydrateFeedPayload } from '../src/adapters/remote/RemoteEventsRepository';
import { normalizeText } from '../src/adapters/shared/normalization';
import type { ArtistStatus, EventsFeedPayload } from '../src/types';
import { parseProfileBackupJson } from '../src/utils/profileBackup';
import {
  DEFAULT_ARTISTS_CACHE_PATH,
  enrichArtistNamesIntoCache,
  readArtistsCache,
} from './lib/enrichment/enrichArtists';
import { loadLocalEnv } from './lib/env';

interface PriorityCliOptions {
  artists: string[];
  filePath: string | null;
  backupPath: string | null;
  maxRelated: number;
  skipGemini: boolean;
  dryRun: boolean;
}

function parseArgs(argv: string[]): PriorityCliOptions {
  const options: PriorityCliOptions = {
    artists: [],
    filePath: null,
    backupPath: null,
    maxRelated: 300,
    skipGemini: false,
    dryRun: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--artists' && argv[i + 1]) {
      options.artists.push(
        ...argv[i + 1]
          .split(/[,;\n]+/)
          .map((s) => s.trim())
          .filter(Boolean)
      );
      i += 1;
    } else if (arg === '--file' && argv[i + 1]) {
      options.filePath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === '--from-backup' && argv[i + 1]) {
      options.backupPath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === '--max-related' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        options.maxRelated = parsed;
      }
      i += 1;
    } else if (arg === '--skip-gemini') {
      options.skipGemini = true;
    } else if (arg === '--dry-run') {
      options.dryRun = true;
    }
  }

  return options;
}

function loadFeedArtistLookup(): {
  nameById: Map<string, string>;
  feedNormNames: Set<string>;
} {
  const nameById = new Map<string, string>();
  const feedNormNames = new Set<string>();

  const feedPath = path.resolve(process.cwd(), 'public/events.json');
  if (fs.existsSync(feedPath)) {
    try {
      const feed = hydrateFeedPayload(
        JSON.parse(fs.readFileSync(feedPath, 'utf8')) as EventsFeedPayload
      );
      for (const artist of feed.artists) {
        nameById.set(artist.id, artist.name);
        const norm = normalizeText(artist.name);
        if (norm) feedNormNames.add(norm);
      }
    } catch {
      // Non-fatal if local events.json is absent or unreadable
    }
  }

  const pastFestivalsPath = path.resolve(
    process.cwd(),
    'data/past-festivals.json'
  );
  if (fs.existsSync(pastFestivalsPath)) {
    try {
      const raw = JSON.parse(fs.readFileSync(pastFestivalsPath, 'utf8')) as {
        festivals?: Array<{
          editions?: Array<{ lineup?: string[] }>;
        }>;
      };
      for (const fest of raw.festivals ?? []) {
        for (const edition of fest.editions ?? []) {
          for (const name of edition.lineup ?? []) {
            const slug = normalizeText(name)
              .replace(/[^a-z0-9]+/g, '-')
              .replace(/^-+|-+$/g, '');
            if (slug) {
              const liveId = `a-live-${slug}`;
              if (!nameById.has(liveId)) {
                nameById.set(liveId, name);
              }
            }
          }
        }
      }
    } catch {
      // Non-fatal
    }
  }

  return { nameById, feedNormNames };
}

function extractPriorityArtistsFromBackup(
  backupPath: string,
  nameById: Map<string, string>
): string[] {
  const rawText = fs.readFileSync(backupPath, 'utf8');
  const parsed = parseProfileBackupJson(rawText);
  if (!parsed.ok) {
    throw new Error(`Invalid backup JSON: ${parsed.error}`);
  }

  const priorityOrder: Record<ArtistStatus, number> = {
    idol: 0,
    love: 1,
    like: 2,
    neutral: 99,
    muted: 99,
  };

  const candidates: Array<{ rank: number; name: string }> = [];
  const addedArtists = parsed.overrides.addedArtists ?? {};
  const savedEventNamesById = new Map<string, string>();
  for (const ev of Object.values(parsed.overrides.savedEvents ?? {})) {
    for (const entry of ev.lineup ?? []) {
      if (entry.artistId && entry.artistName) {
        savedEventNamesById.set(entry.artistId, entry.artistName);
      }
    }
  }

  for (const [artistId, status] of Object.entries(
    parsed.overrides.artistStatuses ?? {}
  )) {
    const rank = priorityOrder[status];
    if (rank === undefined || rank >= 99) continue;
    const resolvedName =
      addedArtists[artistId]?.name ??
      savedEventNamesById.get(artistId) ??
      nameById.get(artistId) ??
      artistId
        .replace(/^a-(?:live|gemini|mock)-/, '')
        .replace(/-/g, ' ')
        .trim();
    if (resolvedName) {
      candidates.push({ rank, name: resolvedName });
    }
  }

  candidates.sort((a, b) => a.rank - b.rank || a.name.localeCompare(b.name));
  return candidates.map((c) => c.name);
}

function dedupePreserveOrder(names: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const clean = raw.replace(/\s+/g, ' ').trim();
    const norm = normalizeText(clean);
    if (!clean || !norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(clean);
  }
  return out;
}

async function main(): Promise<void> {
  loadLocalEnv();
  const options = parseArgs(process.argv.slice(2));
  const { nameById, feedNormNames } = loadFeedArtistLookup();

  const rawNames: string[] = [...options.artists];
  if (options.filePath) {
    const content = fs.readFileSync(options.filePath, 'utf8');
    rawNames.push(
      ...content
        .split(/[\r\n,;]+/)
        .map((s) => s.trim())
        .filter((s) => Boolean(s) && !s.startsWith('#'))
    );
  }
  if (options.backupPath) {
    rawNames.push(
      ...extractPriorityArtistsFromBackup(options.backupPath, nameById)
    );
  }

  const priorityNames = dedupePreserveOrder(rawNames);
  if (priorityNames.length === 0) {
    console.error(
      [
        '[enrich-priority] No artists provided. Usage examples:',
        '  npm run enrich:priority -- --artists "Fontaines D.C., Overmono, Radiohead"',
        '  npm run enrich:priority -- --file my-artists.txt --max-related 300',
        '  npm run enrich:priority -- --from-backup radar-backup.json --max-related 300',
      ].join('\n')
    );
    process.exitCode = 1;
    return;
  }

  console.log(
    `[enrich-priority] Hop 1: ${priorityNames.length} priority artist(s) (maxRelated=${options.maxRelated}, skipGemini=${options.skipGemini})`
  );
  if (options.dryRun) {
    console.log('[enrich-priority] Dry run sample:', priorityNames.slice(0, 20));
    return;
  }

  // Hop 1: Enrich every priority artist (tags + Deezer /related + optional Gemini fallback)
  const hop1 = await enrichArtistNamesIntoCache(priorityNames, {
    cachePath: DEFAULT_ARTISTS_CACHE_PATH,
    maxSimilarLookups: Number.POSITIVE_INFINITY,
    maxGeminiBatches: options.skipGemini ? 0 : 20,
    skipGemini: options.skipGemini,
    similarDelayMs: 220,
    onProgress: (msg) => console.log(`[hop1] ${msg}`),
  });

  console.log(
    `[enrich-priority] Hop 1 done: tagged=${hop1.taggedCount}/${hop1.totalUnique}, ` +
      `withSimilar=${hop1.similarCount}/${hop1.totalUnique}, ` +
      `newDeezer=${hop1.similarDeezerEnriched}, newGemini=${hop1.geminiEnriched}`
  );

  if (options.maxRelated <= 0) {
    return;
  }

  // Hop 2: Collect unique related neighbors from Hop 1 (prioritizing those active in events.json)
  const hop1NormSet = new Set(priorityNames.map((n) => normalizeText(n)));
  const cache = readArtistsCache(DEFAULT_ARTISTS_CACHE_PATH);
  const relatedCounts = new Map<string, { name: string; freq: number; inFeed: boolean }>();

  for (const name of priorityNames) {
    const norm = normalizeText(name);
    const similarList =
      hop1.artistSimilar[norm] ?? cache.artists[norm]?.similarArtists ?? [];
    for (const relName of similarList) {
      const relNorm = normalizeText(relName);
      if (!relNorm || hop1NormSet.has(relNorm)) continue;
      const existing = relatedCounts.get(relNorm);
      if (existing) {
        existing.freq += 1;
      } else {
        relatedCounts.set(relNorm, {
          name: relName,
          freq: 1,
          inFeed: feedNormNames.has(relNorm),
        });
      }
    }
  }

  const hop2Queue = Array.from(relatedCounts.values())
    .sort((a, b) => {
      // Prioritize related artists that already have upcoming concerts in events.json,
      // then those connected to multiple priority favorites (strongest 2nd-degree bridges).
      if (a.inFeed !== b.inFeed) return a.inFeed ? -1 : 1;
      if (b.freq !== a.freq) return b.freq - a.freq;
      return a.name.localeCompare(b.name);
    })
    .slice(0, options.maxRelated)
    .map((item) => item.name);

  const inFeedCount = Array.from(relatedCounts.values()).filter(
    (x) => x.inFeed
  ).length;
  console.log(
    `[enrich-priority] Hop 2: ${hop2Queue.length}/${relatedCounts.size} related artists queued (${inFeedCount} currently in public/events.json)...`
  );

  if (hop2Queue.length === 0) return;

  const hop2 = await enrichArtistNamesIntoCache(hop2Queue, {
    cachePath: DEFAULT_ARTISTS_CACHE_PATH,
    maxSimilarLookups: hop2Queue.length,
    maxGeminiBatches: options.skipGemini ? 0 : 8,
    skipGemini: options.skipGemini,
    similarDelayMs: 220,
    onProgress: (msg) => console.log(`[hop2] ${msg}`),
  });

  console.log(
    `[enrich-priority] Hop 2 done: tagged=${hop2.taggedCount}/${hop2.totalUnique}, ` +
      `withSimilar=${hop2.similarCount}/${hop2.totalUnique}, ` +
      `newDeezer=${hop2.similarDeezerEnriched}, newGemini=${hop2.geminiEnriched}`
  );
  console.log(
    `[enrich-priority] Saved into data/artists-cache.json. Commit it or run build:feed to propagate to events.json.`
  );
}

main().catch((err) => {
  console.error('[enrich-priority] Fatal error:', err);
  process.exitCode = 1;
});
