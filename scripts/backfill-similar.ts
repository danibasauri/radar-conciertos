import fs from 'node:fs';
import path from 'node:path';
import type { EventsFeedPayload } from '../src/types';
import { enrichFeedArtists } from './lib/enrichment/enrichArtists';
import { loadLocalEnv } from './lib/env';

async function main(): Promise<void> {
  loadLocalEnv();
  const feedPath = path.resolve(process.cwd(), 'public/events.json');
  if (!fs.existsSync(feedPath)) {
    console.error(`[backfill-similar] Missing ${feedPath}. Run npm run build:feed first.`);
    process.exitCode = 1;
    return;
  }

  const raw = JSON.parse(fs.readFileSync(feedPath, 'utf8')) as EventsFeedPayload;
  console.log(
    `[backfill-similar] Loaded ${raw.artists.length} artists from public/events.json. Starting full rate-limited Deezer + Gemini similarity pass...`
  );

  const { payload, stats } = await enrichFeedArtists(raw, {
    maxDeezerItunesLookups: 0,
    maxSimilarLookups: Number.POSITIVE_INFINITY,
    maxGeminiBatches: 60,
    similarDelayMs: 220,
    onProgress: (msg) => console.log(msg),
  });

  fs.writeFileSync(feedPath, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
  console.log(
    `[backfill-similar] Done: ${stats.artistsWithSimilarAfter}/${stats.totalArtists} artists now have similar graph ` +
      `(new Deezer=${stats.similarDeezerEnriched}, new Gemini=${stats.similarGeminiEnriched}, ${Math.round(stats.durationMs / 1000)}s).`
  );
}

main().catch((err) => {
  console.error('[backfill-similar] Fatal error:', err);
  process.exitCode = 1;
});
