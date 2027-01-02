import fs from 'node:fs';
import path from 'node:path';
import type { EventsProvider } from '../src/adapters/contracts';
import { KulturklikEventsProvider } from '../src/adapters/kulturklik/KulturklikEventsProvider';
import { hydrateFeedPayload } from '../src/adapters/remote/RemoteEventsRepository';
import { UltrasonicosEventsProvider } from '../src/adapters/ultrasonicos/UltrasonicosEventsProvider';
import type {
  EventsFeedPayload,
  EventSource,
  PastEventsArchivePayload,
} from '../src/types';
import {
  applyPreviousFeedFallback,
  assembleEventsFeed,
  collectRecentPastSnapshots,
  compactFeedPayloadForWire,
  filterNonMusicEventsFromPayload,
  mergePastEventsArchive,
  type FeedSourceSnapshot,
} from './lib/catalog';
import {
  enrichFeedArtists,
  type ArtistEnrichmentStats,
} from './lib/enrichment/enrichArtists';
import { loadLocalEnv } from './lib/env';
import { fetchWithRetry, RADAR_BOT_USER_AGENT } from './lib/http';
import {
  computeFeedDiff,
  computeFeedQualityMetrics,
  formatFeedDiffMarkdown,
  formatFeedDiffReport,
  formatQualityReport,
  validateEventsFeedPayload,
  type ProviderRunSummary,
} from './lib/quality';
import { BasqueKeyVenuesProvider } from './lib/sources/basqueVenues';
import { FestivalsWatchlistProvider } from './lib/sources/festivalsWatchlist';
import { ResidentAdvisorEventsProvider } from './lib/sources/residentAdvisor';
import { SkiddleEventsProvider } from './lib/sources/skiddle';

interface CliOptions {
  outputPath: string;
  dryRun: boolean;
  verbose: boolean;
  minify: boolean;
  allowEmpty: boolean;
  skipGrounding: boolean;
  skipEnrichment: boolean;
  skipSimilar: boolean;
  fullSimilar: boolean;
  maxSimilar: number | null;
  maxGeminiBatches: number | null;
  sourceFilter: Set<string> | null;
  reportPath: string | null;
  compareUrl: string | null;
  retainPastDays: number;
  pastArchiveOutputPath: string | null;
  pastArchiveUrl: string | null;
}

function parseCliArgs(argv: string[]): CliOptions {
  const options: CliOptions = {
    outputPath: path.resolve(process.cwd(), 'public/events.json'),
    dryRun: false,
    verbose: false,
    minify: false,
    allowEmpty: false,
    skipGrounding: false,
    skipEnrichment: false,
    skipSimilar: false,
    fullSimilar: false,
    maxSimilar: null,
    maxGeminiBatches: null,
    sourceFilter: null,
    reportPath: null,
    compareUrl: null,
    retainPastDays: 14,
    pastArchiveOutputPath: path.resolve(process.cwd(), 'public/past-events.json'),
    pastArchiveUrl: null,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === '--dry-run') {
      options.dryRun = true;
    } else if (arg === '--verbose' || arg === '-v') {
      options.verbose = true;
    } else if (arg === '--minify') {
      options.minify = true;
    } else if (arg === '--allow-empty') {
      options.allowEmpty = true;
    } else if (arg === '--skip-grounding') {
      options.skipGrounding = true;
    } else if (arg === '--skip-enrichment') {
      options.skipEnrichment = true;
    } else if (arg === '--skip-similar') {
      options.skipSimilar = true;
    } else if (arg === '--full-similar') {
      options.fullSimilar = true;
    } else if (arg === '--max-similar' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        options.maxSimilar = parsed;
      }
      i += 1;
    } else if (arg === '--max-gemini-batches' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        options.maxGeminiBatches = parsed;
      }
      i += 1;
    } else if (arg === '--output' && argv[i + 1]) {
      options.outputPath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === '--report' && argv[i + 1]) {
      options.reportPath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === '--compare-url' && argv[i + 1]) {
      options.compareUrl = argv[i + 1].trim();
      i += 1;
    } else if (arg === '--retain-past-days' && argv[i + 1]) {
      const parsed = Number.parseInt(argv[i + 1], 10);
      if (Number.isFinite(parsed) && parsed >= 0) {
        options.retainPastDays = parsed;
      }
      i += 1;
    } else if (arg === '--past-archive-output' && argv[i + 1]) {
      options.pastArchiveOutputPath = path.resolve(process.cwd(), argv[i + 1]);
      i += 1;
    } else if (arg === '--past-archive-url' && argv[i + 1]) {
      options.pastArchiveUrl = argv[i + 1].trim();
      i += 1;
    } else if (arg === '--sources' && argv[i + 1]) {
      options.sourceFilter = new Set(
        argv[i + 1]
          .split(',')
          .map((s) => s.trim().toLowerCase())
          .filter(Boolean)
      );
      i += 1;
    }
  }

  return options;
}

function createConfiguredProviders(options: CliOptions): EventsProvider[] {
  // Phase 4.1: Local Euskadi (Kulturklik API + Conciertos Ultrasónicos).
  // Phase 4.2: European & Euskadi clubs/concerts/festivals (Resident Advisor GraphQL + Skiddle API v1).
  // Phase 4.3: Gipuzkoa/Araba Kulturklik expansion + Stereorocks, Dantz (Point + Festival),
  //            Lumiere Bilbao, and curated European/local festivals watchlist (Gemini Search Grounding).
  // Note: api.euskadi.eus WAF returns HTTP 404 for User-Agent headers containing "Bot",
  // so Kulturklik uses the default runtime User-Agent.
  return [
    new KulturklikEventsProvider({
      timeoutMs: 15_000,
      elementsPerPage: 50,
      bizkaiaPages: 10,
      gipuzkoaPages: 6,
      arabaPages: 4,
      euskadiPages: 4,
      includeRestOfEuskadi: true,
      pageDelayMs: 200,
    }),
    new UltrasonicosEventsProvider({
      timeoutMs: 15_000,
      userAgent: RADAR_BOT_USER_AGENT,
    }),
    new BasqueKeyVenuesProvider({
      timeoutMs: 12_000,
      skipGrounding: options.skipGrounding,
    }),
    new ResidentAdvisorEventsProvider({
      timeoutMs: 10_000,
      delayBetweenAreasMs: 350,
    }),
    new SkiddleEventsProvider({
      timeoutMs: 5_000,
      delayBetweenRequestsMs: 650,
      userAgent: RADAR_BOT_USER_AGENT,
    }),
    new FestivalsWatchlistProvider({
      refreshTtlDays: 14,
      maxRefreshesPerRun: 4,
      delayBetweenRequestsMs: 3_000,
      skipGrounding: options.skipGrounding,
    }),
  ];
}

async function runProviders(
  providers: EventsProvider[],
  sourceFilter: Set<string> | null
): Promise<{
  snapshots: FeedSourceSnapshot[];
  summaries: ProviderRunSummary[];
}> {
  const snapshots: FeedSourceSnapshot[] = [];
  const summaries: ProviderRunSummary[] = [];

  for (const provider of providers) {
    const sourceId: EventSource = provider.sourceId;
    if (sourceFilter && !sourceFilter.has(sourceId.toLowerCase())) {
      summaries.push({
        sourceId,
        status: 'skipped',
        rawEvents: 0,
        rawVenues: 0,
        durationMs: 0,
      });
      continue;
    }

    if (provider instanceof SkiddleEventsProvider && !provider.isConfigured()) {
      summaries.push({
        sourceId,
        status: 'skipped',
        rawEvents: 0,
        rawVenues: 0,
        durationMs: 0,
        error: 'SKIDDLE_API_KEY not configured',
      });
      continue;
    }

    const startedAt = Date.now();
    try {
      const result = await provider.fetchUpcomingEvents();
      const durationMs = Date.now() - startedAt;
      snapshots.push({
        sourceId,
        events: result.events,
        venues: result.venues,
        artists: result.artists,
      });
      summaries.push({
        sourceId,
        status: 'ok',
        rawEvents: result.events.length,
        rawVenues: result.venues.length,
        durationMs,
        subSources:
          provider instanceof BasqueKeyVenuesProvider
            ? provider.getLastSubSourceSummaries()
            : undefined,
      });
    } catch (error) {
      const durationMs = Date.now() - startedAt;
      summaries.push({
        sourceId,
        status: 'error',
        rawEvents: 0,
        rawVenues: 0,
        durationMs,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  return { snapshots, summaries };
}

async function loadBaselineFeed(options: CliOptions): Promise<{
  payload: EventsFeedPayload;
  label: string;
} | null> {
  if (options.compareUrl && /^https?:\/\//i.test(options.compareUrl)) {
    try {
      const response = await fetchWithRetry(options.compareUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        userAgent: RADAR_BOT_USER_AGENT,
        timeoutMs: 12_000,
        maxRetries: 2,
      });
      if (response.ok) {
        const remote = (await response.json()) as EventsFeedPayload;
        if (remote && Array.isArray(remote.events) && remote.events.length > 0) {
          return { payload: hydrateFeedPayload(remote), label: options.compareUrl };
        }
      } else if (response.status !== 404) {
        console.warn(
          `[build-feed] Warning: baseline --compare-url returned HTTP ${response.status}; falling back to local file.`
        );
      }
    } catch (error) {
      console.warn(
        `[build-feed] Warning: baseline --compare-url fetch failed (${
          error instanceof Error ? error.message : String(error)
        }); falling back to local file.`
      );
    }
  }

  if (fs.existsSync(options.outputPath)) {
    try {
      const local = JSON.parse(
        fs.readFileSync(options.outputPath, 'utf8')
      ) as EventsFeedPayload;
      if (local && Array.isArray(local.events)) {
        return {
          payload: hydrateFeedPayload(local),
          label: path.relative(process.cwd(), options.outputPath) || options.outputPath,
        };
      }
    } catch {
      // Ignore unreadable previous feed file
    }
  }

  return null;
}

interface ExistingPastArchiveLoadResult {
  archive: PastEventsArchivePayload | null;
  remoteFailed: boolean;
  remoteError?: string;
}

async function loadExistingPastArchive(
  options: CliOptions
): Promise<ExistingPastArchiveLoadResult> {
  if (options.pastArchiveUrl && /^https?:\/\//i.test(options.pastArchiveUrl)) {
    try {
      const response = await fetchWithRetry(options.pastArchiveUrl, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        userAgent: RADAR_BOT_USER_AGENT,
        timeoutMs: 12_000,
        maxRetries: 2,
      });
      if (response.ok) {
        const remote = (await response.json()) as PastEventsArchivePayload;
        if (remote && remote.schemaVersion === 1 && Array.isArray(remote.events)) {
          return { archive: remote, remoteFailed: false };
        }
        return {
          archive: null,
          remoteFailed: true,
          remoteError: 'Remote past-events.json has invalid schema',
        };
      }
      if (response.status !== 404) {
        return {
          archive: null,
          remoteFailed: true,
          remoteError: `HTTP ${response.status} from ${options.pastArchiveUrl}`,
        };
      }
    } catch (error) {
      return {
        archive: null,
        remoteFailed: true,
        remoteError:
          error instanceof Error ? error.message : String(error),
      };
    }
  }

  if (options.pastArchiveOutputPath && fs.existsSync(options.pastArchiveOutputPath)) {
    try {
      const local = JSON.parse(
        fs.readFileSync(options.pastArchiveOutputPath, 'utf8')
      ) as PastEventsArchivePayload;
      if (local && local.schemaVersion === 1 && Array.isArray(local.events)) {
        return { archive: local, remoteFailed: false };
      }
    } catch {
      // Ignore unreadable archive file
    }
  }

  return { archive: null, remoteFailed: false };
}

async function main(): Promise<void> {
  loadLocalEnv();
  const options = parseCliArgs(process.argv.slice(2));
  const now = new Date();

  const [baseline, existingPastArchiveResult] = await Promise.all([
    loadBaselineFeed(options),
    loadExistingPastArchive(options),
  ]);
  const existingPastArchive = existingPastArchiveResult.archive;

  const providers = createConfiguredProviders(options);
  const { snapshots, summaries } = await runProviders(
    providers,
    options.sourceFilter
  );

  const okProviders = summaries.filter((s) => s.status === 'ok').length;
  if (okProviders === 0) {
    console.error('[build-feed] All configured providers failed.');
    for (const s of summaries) {
      if (s.status === 'error') {
        console.error(`  - ${s.sourceId}: ${s.error}`);
      }
    }
    process.exitCode = 1;
    return;
  }

  // Preserve still-upcoming events from the previous feed for any provider or venues_json
  // sub-source that failed, was skipped (e.g. missing CI secret), or got WAF-blocked.
  let effectiveSnapshots = snapshots;
  if (!options.sourceFilter && baseline) {
    const fallback = applyPreviousFeedFallback({
      freshSnapshots: snapshots,
      previousPayload: baseline.payload,
      now,
    });
    effectiveSnapshots = fallback.snapshots;
    for (const [key, count] of Object.entries(fallback.preservedByKey)) {
      console.warn(
        `[build-feed] [fallback] Preserved ${count} upcoming event(s) from previous feed for "${key}" (returned 0 in this run).`
      );
    }
  }

  // Carry over recently ended events (default 14 days) from previous feed so users can
  // still check last weekend's shows or mark "Fui" retroactively before they age out.
  if (!options.sourceFilter && baseline && options.retainPastDays > 0) {
    const carried = collectRecentPastSnapshots({
      previousPayload: baseline.payload,
      retainPastDays: options.retainPastDays,
      now,
    });
    if (carried.carriedCount > 0) {
      effectiveSnapshots = [...effectiveSnapshots, ...carried.snapshots];
      console.log(
        `[build-feed] Retained ${carried.carriedCount} recent past event(s) within last ${options.retainPastDays}d from baseline.`
      );
    }
  }

  const assembled = assembleEventsFeed(effectiveSnapshots, {
    now,
    includeCanonicalLocalVenues: true,
    retainPastDays: options.sourceFilter ? 0 : options.retainPastDays,
  });

  let finalPayload = assembled.payload;
  let enrichmentStats: ArtistEnrichmentStats | null = null;
  if (!options.skipEnrichment) {
    const enriched = await enrichFeedArtists(assembled.payload, {
      now,
      skipSimilar: options.skipSimilar,
      maxSimilarLookups:
        options.maxSimilar ??
        (options.fullSimilar ? Number.POSITIVE_INFINITY : 250),
      maxGeminiBatches:
        options.maxGeminiBatches ?? (options.fullSimilar ? 45 : 15),
      onProgress: (msg) => console.log(msg),
    });
    finalPayload = enriched.payload;
    enrichmentStats = enriched.stats;
  }

  const nonMusicPruned = filterNonMusicEventsFromPayload(finalPayload);
  if (nonMusicPruned.droppedCount > 0) {
    console.log(
      `[build-feed] Filtered ${nonMusicPruned.droppedCount} non-music/comedy event(s) after enrichment.`
    );
    finalPayload = nonMusicPruned.payload;
  }

  const validation = validateEventsFeedPayload(finalPayload, {
    allowEmpty: options.allowEmpty,
  });

  const wirePayload = compactFeedPayloadForWire(finalPayload);
  const serialized = options.minify
    ? JSON.stringify(wirePayload)
    : `${JSON.stringify(wirePayload, null, 2)}\n`;

  const metrics = computeFeedQualityMetrics({
    payload: finalPayload,
    serializedByteLength: Buffer.byteLength(serialized, 'utf8'),
    providers: summaries,
    rawEventCount: assembled.rawEventCount,
    droppedPastCount: assembled.droppedPastCount,
    droppedMockCount: assembled.droppedMockCount,
    dedupe: assembled.dedupe,
    validation,
    now,
  });

  console.log(formatQualityReport(metrics, { verbose: options.verbose }));
  if (enrichmentStats) {
    console.log(
      `[enrich-artists] ${enrichmentStats.artistsWithTagsBefore}/${enrichmentStats.totalArtists} -> ${enrichmentStats.artistsWithTagsAfter}/${enrichmentStats.totalArtists} tagged, ` +
        `${enrichmentStats.artistsWithSimilarAfter}/${enrichmentStats.totalArtists} with similar graph ` +
        `(cache hits=${enrichmentStats.cacheHits}, skiddle=${enrichmentStats.skiddleHarvested}, itunes=${enrichmentStats.itunesMatches}, deezer=${enrichmentStats.deezerMatches}, gemini=${enrichmentStats.geminiEnriched}, similarDeezer=${enrichmentStats.similarDeezerEnriched}, similarGemini=${enrichmentStats.similarGeminiEnriched}, cache size=${enrichmentStats.cacheTotalEntries}, ${enrichmentStats.durationMs}ms)`
    );
  }

  if (baseline) {
    const diff = computeFeedDiff({
      previousPayload: baseline.payload,
      nextPayload: finalPayload,
      baselineLabel: baseline.label,
      now,
    });
    console.log(formatFeedDiffReport(diff, { verbose: options.verbose }));
    const summaryFile = process.env.GITHUB_STEP_SUMMARY?.trim();
    if (summaryFile) {
      try {
        fs.appendFileSync(summaryFile, `${formatFeedDiffMarkdown(diff)}\n`, 'utf8');
      } catch {
        // Non-fatal if CI summary path is not writable
      }
    }
  }

  if (!validation.valid) {
    console.error(
      `[build-feed] Refusing to write ${options.outputPath} due to ${validation.errors.length} validation error(s).`
    );
    process.exitCode = 1;
    return;
  }

  if (options.reportPath) {
    fs.mkdirSync(path.dirname(options.reportPath), { recursive: true });
    fs.writeFileSync(
      options.reportPath,
      `${JSON.stringify(metrics, null, 2)}\n`,
      'utf8'
    );
  }

  if (options.dryRun) {
    console.log('[build-feed] Dry run enabled; skipped writing output file.');
    return;
  }

  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
  fs.writeFileSync(options.outputPath, serialized, 'utf8');
  console.log(
    `[build-feed] Wrote ${finalPayload.events.length} events to ${path.relative(process.cwd(), options.outputPath)} (${metrics.payloadSizeKb} KB).`
  );

  // Archive any ended events from the baseline into compact `public/past-events.json`.
  // Guard: if `--past-archive-url` was explicitly requested and failed with a transient
  // network/5xx error (not 404), abort with non-zero exit so CI never deploys an empty
  // `past-events.json` over the accumulated GitHub Pages archive.
  if (!options.sourceFilter && options.pastArchiveOutputPath) {
    if (existingPastArchiveResult.remoteFailed) {
      console.error(
        `[build-feed] Refusing to overwrite ${options.pastArchiveOutputPath} because fetching --past-archive-url failed (${existingPastArchiveResult.remoteError ?? 'unknown error'}).`
      );
      process.exitCode = 1;
      return;
    }
    const mergedArchive = mergePastEventsArchive({
      existingArchive: existingPastArchive,
      candidatePayload: baseline?.payload ?? null,
      now,
    });
    const archiveSerialized = options.minify
      ? JSON.stringify(mergedArchive.archive)
      : `${JSON.stringify(mergedArchive.archive, null, 2)}\n`;
    fs.mkdirSync(path.dirname(options.pastArchiveOutputPath), { recursive: true });
    fs.writeFileSync(options.pastArchiveOutputPath, archiveSerialized, 'utf8');
    const archiveKb = Math.round((Buffer.byteLength(archiveSerialized, 'utf8') / 1024) * 10) / 10;
    console.log(
      `[build-feed] Updated past archive ${path.relative(process.cwd(), options.pastArchiveOutputPath)}: ${mergedArchive.archive.events.length} events (+${mergedArchive.addedCount} newly archived, ${archiveKb} KB).`
    );
  }
}

main().catch((error) => {
  console.error('[build-feed] Fatal error:', error);
  process.exitCode = 1;
});
