import {
  areArtistLabelsEquivalent,
  type DeduplicationResult,
} from '../../src/adapters/shared/deduplication';
import {
  isUpcomingOrToday,
  normalizeText,
} from '../../src/adapters/shared/normalization';
import type {
  Event,
  EventKind,
  EventsFeedPayload,
  EventSource,
} from '../../src/types';

export interface SubSourceRunSummary {
  id: string;
  label: string;
  status: 'ok' | 'empty' | 'waf_blocked' | 'error';
  events: number;
  durationMs: number;
  httpStatus?: number;
  detail?: string;
}

export interface ProviderRunSummary {
  sourceId: EventSource;
  status: 'ok' | 'error' | 'skipped';
  rawEvents: number;
  rawVenues: number;
  durationMs: number;
  error?: string;
  subSources?: SubSourceRunSummary[];
}

export interface FeedValidationReport {
  valid: boolean;
  errors: string[];
  warnings: string[];
  suspectedResidualDuplicates: Array<{
    dateKey: string;
    eventA: string;
    eventB: string;
    venue: string;
    titleA: string;
    titleB: string;
  }>;
}

export interface CoverageStat {
  count: number;
  total: number;
  pct: number;
}

export interface FeedQualityMetrics {
  generatedAt: string;
  payloadSizeKb: number;
  providers: ProviderRunSummary[];
  totals: {
    rawEvents: number;
    droppedPastEvents: number;
    droppedMockEvents: number;
    finalEvents: number;
    venues: number;
    canonicalVenues: number;
    liveDiscoveredVenues: number;
    artists: number;
  };
  deduplication: {
    mergedCount: number;
    crossSourceMerges: number;
    intraSourceMerges: number;
    merges: DeduplicationResult['merges'];
  };
  bySource: Record<string, number>;
  byKind: Record<EventKind, number>;
  horizon: {
    earliestDate: string | null;
    latestDate: string | null;
    next7Days: number;
    next30Days: number;
    beyond30Days: number;
  };
  topCities: Array<{ city: string; count: number }>;
  coverage: {
    directUrl: CoverageStat;
    priceLabel: CoverageStat;
    soldOut: CoverageStat;
    imageUrl: CoverageStat;
    inferredTags: CoverageStat;
    multiArtistLineup: CoverageStat;
    canonicalVenue: CoverageStat;
    artistsWithTags: CoverageStat;
  };
  validation: FeedValidationReport;
}

function makeStat(count: number, total: number): CoverageStat {
  return {
    count,
    total,
    pct: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
  };
}

function isValidHttpUrl(url?: string): boolean {
  return Boolean(url && /^https?:\/\/\S+$/i.test(url.trim()));
}

function isDynamicVenueId(venueId: string): boolean {
  return (
    venueId.startsWith('v-live-') ||
    venueId.startsWith('v-ra-') ||
    venueId.startsWith('v-skiddle-')
  );
}

function isValidCoord(lat: number, lng: number): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180 &&
    (Math.abs(lat) > 0.01 || Math.abs(lng) > 0.01)
  );
}

/**
 * Validates strict conformance to `EventsFeedPayload` (schemaVersion: 1),
 * referential integrity, feed neutrality, and potential residual duplicates.
 */
export function validateEventsFeedPayload(
  payload: EventsFeedPayload,
  options?: { allowEmpty?: boolean }
): FeedValidationReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const suspectedResidualDuplicates: FeedValidationReport['suspectedResidualDuplicates'] =
    [];

  if (payload.schemaVersion !== 1) {
    errors.push(`Invalid schemaVersion: expected 1, got ${String(payload.schemaVersion)}`);
  }

  if (!payload.generatedAt || Number.isNaN(Date.parse(payload.generatedAt))) {
    errors.push(`Invalid generatedAt ISO timestamp: ${String(payload.generatedAt)}`);
  }

  if (!options?.allowEmpty && payload.events.length === 0) {
    errors.push('Feed contains 0 events.');
  }

  const venueIds = new Set<string>();
  for (const venue of payload.venues) {
    if (!venue.id || !venue.name) {
      errors.push(`Malformed venue missing id or name: ${JSON.stringify(venue)}`);
      continue;
    }
    if (venueIds.has(venue.id)) {
      errors.push(`Duplicate venue id: ${venue.id}`);
    }
    venueIds.add(venue.id);

    if (!isValidCoord(venue.lat, venue.lng)) {
      errors.push(
        `Invalid coordinates for venue ${venue.id} (${venue.name}): (${venue.lat}, ${venue.lng})`
      );
    }
  }

  const artistIds = new Set<string>();
  for (const artist of payload.artists) {
    if (!artist.id || !artist.name) {
      errors.push(`Malformed artist missing id or name: ${JSON.stringify(artist)}`);
      continue;
    }
    if (artistIds.has(artist.id)) {
      errors.push(`Duplicate artist id: ${artist.id}`);
    }
    artistIds.add(artist.id);

    if (artist.status !== 'neutral') {
      errors.push(
        `Feed artist ${artist.id} (${artist.name}) has non-neutral status "${artist.status}"`
      );
    }
  }

  const eventIds = new Set<string>();
  let genericCityVenueCount = 0;
  let dirtyTitleCount = 0;

  for (const event of payload.events) {
    if (!event.id || !event.title) {
      errors.push(`Malformed event missing id or title: ${JSON.stringify(event)}`);
      continue;
    }
    if (eventIds.has(event.id)) {
      errors.push(`Duplicate event id: ${event.id}`);
    }
    eventIds.add(event.id);

    if (event.source === 'mock') {
      errors.push(`Mock event leaked into production feed: ${event.id}`);
    }
    if (event.intent !== undefined || event.hidden !== undefined) {
      errors.push(`User state leaked onto feed event ${event.id}`);
    }
    if (!event.startsAt || Number.isNaN(Date.parse(event.startsAt))) {
      errors.push(`Invalid startsAt on event ${event.id}: ${event.startsAt}`);
    }
    if (event.endsAt && Number.isNaN(Date.parse(event.endsAt))) {
      errors.push(`Invalid endsAt on event ${event.id}: ${event.endsAt}`);
    }
    if (!venueIds.has(event.venueId)) {
      errors.push(`Event ${event.id} references missing venueId "${event.venueId}"`);
    }
    if (!Array.isArray(event.lineup) || event.lineup.length === 0) {
      errors.push(`Event ${event.id} has empty lineup`);
    } else {
      for (const entry of event.lineup) {
        if (!artistIds.has(entry.artistId)) {
          errors.push(
            `Event ${event.id} lineup references missing artistId "${entry.artistId}"`
          );
        }
      }
    }
    if (event.url && !isValidHttpUrl(event.url)) {
      errors.push(`Event ${event.id} has malformed url "${event.url}"`);
    }
    if (event.imageUrl && !isValidHttpUrl(event.imageUrl)) {
      errors.push(`Event ${event.id} has malformed imageUrl "${event.imageUrl}"`);
    }

    if (
      event.venueId.startsWith('v-live-') &&
      event.venueName &&
      event.municipality &&
      normalizeText(event.venueName) === normalizeText(event.municipality)
    ) {
      genericCityVenueCount += 1;
    }

    if (/(?:\+\s*gastos|\d+\s*€)/i.test(event.title)) {
      dirtyTitleCount += 1;
    }
  }

  if (genericCityVenueCount > 0) {
    warnings.push(
      `${genericCityVenueCount} events use a generic city-level venue fallback (no establishment name).`
    );
  }
  if (dirtyTitleCount > 0) {
    warnings.push(
      `${dirtyTitleCount} event titles still contain price/gastos fragments.`
    );
  }

  // Residual duplicate scan: flag any pair on the same date + same venue with equivalent primary artist
  const byDateAndVenue = new Map<string, Event[]>();
  for (const event of payload.events) {
    const key = `${event.startsAt.slice(0, 10)}::${event.venueId}`;
    const list = byDateAndVenue.get(key) ?? [];
    list.push(event);
    byDateAndVenue.set(key, list);
  }

  for (const [, bucket] of byDateAndVenue) {
    if (bucket.length < 2) continue;
    for (let i = 0; i < bucket.length; i += 1) {
      for (let j = i + 1; j < bucket.length; j += 1) {
        const a = bucket[i];
        const b = bucket[j];
        const labelA = a.lineup[0]?.artistName ?? a.title;
        const labelB = b.lineup[0]?.artistName ?? b.title;
        if (!areArtistLabelsEquivalent(labelA, labelB)) continue;

        // Ignore deliberate same-source double sessions >= 2h apart
        const timeA = Date.parse(a.startsAt);
        const timeB = Date.parse(b.startsAt);
        if (
          a.source === b.source &&
          !Number.isNaN(timeA) &&
          !Number.isNaN(timeB) &&
          Math.abs(timeA - timeB) >= 2 * 60 * 60 * 1000
        ) {
          continue;
        }

        suspectedResidualDuplicates.push({
          dateKey: a.startsAt.slice(0, 10),
          eventA: a.id,
          eventB: b.id,
          venue: a.venueName ?? a.venueId,
          titleA: a.title,
          titleB: b.title,
        });
      }
    }
  }

  if (suspectedResidualDuplicates.length > 0) {
    warnings.push(
      `${suspectedResidualDuplicates.length} potential residual duplicate event pair(s) detected.`
    );
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
    suspectedResidualDuplicates,
  };
}

export function computeFeedQualityMetrics(params: {
  payload: EventsFeedPayload;
  serializedByteLength: number;
  providers: ProviderRunSummary[];
  rawEventCount: number;
  droppedPastCount: number;
  droppedMockCount: number;
  dedupe: DeduplicationResult;
  validation: FeedValidationReport;
  now?: Date;
}): FeedQualityMetrics {
  const { payload, providers, dedupe, validation } = params;
  const now = params.now ?? new Date();
  const startOfTodayMs = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate()
  ).getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const bySource: Record<string, number> = {};
  const byKind: Record<EventKind, number> = {
    concert: 0,
    club: 0,
    festival: 0,
  };
  const cityCounts = new Map<string, number>();

  let directUrl = 0;
  let priceLabel = 0;
  let soldOut = 0;
  let imageUrl = 0;
  let inferredTags = 0;
  let multiArtistLineup = 0;
  let canonicalVenue = 0;

  let earliestDate: string | null = null;
  let latestDate: string | null = null;
  let next7Days = 0;
  let next30Days = 0;
  let beyond30Days = 0;

  const venuesById = new Map(payload.venues.map((v) => [v.id, v]));

  for (const event of payload.events) {
    bySource[event.source] = (bySource[event.source] ?? 0) + 1;
    byKind[event.kind] = (byKind[event.kind] ?? 0) + 1;

    const city =
      venuesById.get(event.venueId)?.city ?? event.municipality ?? 'Desconocida';
    cityCounts.set(city, (cityCounts.get(city) ?? 0) + 1);

    if (event.url) directUrl += 1;
    if (event.priceLabel) priceLabel += 1;
    if (event.soldOut) soldOut += 1;
    if (event.imageUrl) imageUrl += 1;
    if (event.inferredTags && event.inferredTags.length > 0) inferredTags += 1;
    if (event.lineup.length > 1) multiArtistLineup += 1;
    if (!isDynamicVenueId(event.venueId)) canonicalVenue += 1;

    const dateKey = event.startsAt.slice(0, 10);
    if (!earliestDate || dateKey < earliestDate) earliestDate = dateKey;
    const endKey = (event.endsAt ?? event.startsAt).slice(0, 10);
    if (!latestDate || endKey > latestDate) latestDate = endKey;

    const eventMs = Date.parse(event.startsAt);
    if (!Number.isNaN(eventMs)) {
      const diffDays = (eventMs - startOfTodayMs) / dayMs;
      if (diffDays <= 7) next7Days += 1;
      else if (diffDays <= 30) next30Days += 1;
      else beyond30Days += 1;
    }
  }

  const canonicalVenues = payload.venues.filter(
    (v) => !isDynamicVenueId(v.id)
  ).length;
  const artistsWithTags = payload.artists.filter(
    (a) => a.tags.length > 0
  ).length;

  const topCities = Array.from(cityCounts.entries())
    .map(([city, count]) => ({ city, count }))
    .sort((a, b) => b.count - a.count || a.city.localeCompare(b.city))
    .slice(0, 10);

  const totalEvents = payload.events.length;

  return {
    generatedAt: payload.generatedAt,
    payloadSizeKb: Math.round((params.serializedByteLength / 1024) * 10) / 10,
    providers,
    totals: {
      rawEvents: params.rawEventCount,
      droppedPastEvents: params.droppedPastCount,
      droppedMockEvents: params.droppedMockCount,
      finalEvents: totalEvents,
      venues: payload.venues.length,
      canonicalVenues,
      liveDiscoveredVenues: payload.venues.length - canonicalVenues,
      artists: payload.artists.length,
    },
    deduplication: {
      mergedCount: dedupe.mergedCount,
      crossSourceMerges: dedupe.crossSourceMerges,
      intraSourceMerges: dedupe.intraSourceMerges,
      merges: dedupe.merges,
    },
    bySource,
    byKind,
    horizon: {
      earliestDate,
      latestDate,
      next7Days,
      next30Days,
      beyond30Days,
    },
    topCities,
    coverage: {
      directUrl: makeStat(directUrl, totalEvents),
      priceLabel: makeStat(priceLabel, totalEvents),
      soldOut: makeStat(soldOut, totalEvents),
      imageUrl: makeStat(imageUrl, totalEvents),
      inferredTags: makeStat(inferredTags, totalEvents),
      multiArtistLineup: makeStat(multiArtistLineup, totalEvents),
      canonicalVenue: makeStat(canonicalVenue, totalEvents),
      artistsWithTags: makeStat(artistsWithTags, payload.artists.length),
    },
    validation,
  };
}

export function formatQualityReport(
  metrics: FeedQualityMetrics,
  options?: { verbose?: boolean }
): string {
  const lines: string[] = [];
  const fmtStat = (s: CoverageStat) => `${s.count}/${s.total} (${s.pct}%)`;

  lines.push('');
  lines.push('=== Radar Conciertos · Feed Quality Report ===');
  lines.push(`Generated at : ${metrics.generatedAt}`);
  lines.push(`Payload size : ${metrics.payloadSizeKb} KB`);
  lines.push('');

  lines.push('Providers:');
  for (const p of metrics.providers) {
    const detail =
      p.status === 'ok'
        ? `${p.rawEvents} events, ${p.rawVenues} venues (${p.durationMs}ms)`
        : p.status === 'skipped'
        ? 'skipped'
        : `ERROR: ${p.error ?? 'unknown'} (${p.durationMs}ms)`;
    lines.push(`  - ${p.sourceId.padEnd(14)} [${p.status.toUpperCase()}] ${detail}`);
    if (p.subSources && p.subSources.length > 0) {
      for (const sub of p.subSources) {
        if (!options?.verbose && sub.status === 'ok') continue;
        const badge =
          sub.status === 'waf_blocked'
            ? 'WAF'
            : sub.status.toUpperCase();
        const extra = sub.detail ? ` — ${sub.detail}` : '';
        lines.push(
          `      · ${sub.id.padEnd(18)} [${badge.padEnd(5)}] ${String(sub.events).padStart(3)} events (${sub.durationMs}ms)${extra}`
        );
      }
    }
  }

  lines.push('');
  lines.push('Catalog Totals:');
  lines.push(
    `  - Events       : ${metrics.totals.finalEvents} final (from ${metrics.totals.rawEvents} raw, -${metrics.totals.droppedPastEvents} past, -${metrics.deduplication.mergedCount} merged duplicates)`
  );
  lines.push(
    `  - Dedupe       : ${metrics.deduplication.mergedCount} merged (${metrics.deduplication.crossSourceMerges} cross-source, ${metrics.deduplication.intraSourceMerges} intra-source)`
  );
  lines.push(
    `  - Venues       : ${metrics.totals.venues} (${metrics.totals.canonicalVenues} canonical, ${metrics.totals.liveDiscoveredVenues} live-discovered)`
  );
  lines.push(`  - Artists      : ${metrics.totals.artists}`);
  lines.push(
    `  - Kinds        : concert=${metrics.byKind.concert}, club=${metrics.byKind.club}, festival=${metrics.byKind.festival}`
  );
  lines.push(
    `  - By source    : ${Object.entries(metrics.bySource)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ') || 'none'}`
  );

  lines.push('');
  lines.push('Date Horizon:');
  lines.push(
    `  - Range        : ${metrics.horizon.earliestDate ?? 'n/a'} -> ${metrics.horizon.latestDate ?? 'n/a'}`
  );
  lines.push(
    `  - Distribution : <=7d=${metrics.horizon.next7Days}, 8-30d=${metrics.horizon.next30Days}, >30d=${metrics.horizon.beyond30Days}`
  );

  lines.push('');
  lines.push('Field Coverage:');
  lines.push(`  - Direct URL        : ${fmtStat(metrics.coverage.directUrl)}`);
  lines.push(`  - Price label       : ${fmtStat(metrics.coverage.priceLabel)}`);
  lines.push(`  - Sold out flagged  : ${fmtStat(metrics.coverage.soldOut)}`);
  lines.push(`  - Image URL         : ${fmtStat(metrics.coverage.imageUrl)}`);
  lines.push(`  - Event tags        : ${fmtStat(metrics.coverage.inferredTags)}`);
  lines.push(`  - Multi-artist bill : ${fmtStat(metrics.coverage.multiArtistLineup)}`);
  lines.push(`  - Canonical venue   : ${fmtStat(metrics.coverage.canonicalVenue)}`);
  lines.push(`  - Artists w/ tags   : ${fmtStat(metrics.coverage.artistsWithTags)}`);

  if (metrics.topCities.length > 0) {
    lines.push('');
    lines.push(
      `Top Cities: ${metrics.topCities.map((c) => `${c.city} (${c.count})`).join(', ')}`
    );
  }

  if (options?.verbose && metrics.deduplication.merges.length > 0) {
    lines.push('');
    lines.push(
      `Sample Dedupe Merges (showing ${Math.min(15, metrics.deduplication.merges.length)} of ${metrics.deduplication.merges.length}):`
    );
    for (const m of metrics.deduplication.merges.slice(0, 15)) {
      lines.push(
        `  - [${m.dateKey}] "${m.title}" @ ${m.venueName ?? '?'} (${m.keptSource} kept ${m.keptId} <- ${m.droppedSource} ${m.droppedId}) [${m.reason}]`
      );
    }
  }

  lines.push('');
  lines.push(
    `Validation: ${metrics.validation.valid ? 'PASS' : 'FAIL'} (${metrics.validation.errors.length} errors, ${metrics.validation.warnings.length} warnings)`
  );
  for (const err of metrics.validation.errors) {
    lines.push(`  [ERROR] ${err}`);
  }
  for (const warn of metrics.validation.warnings) {
    lines.push(`  [WARN]  ${warn}`);
  }

  if (
    options?.verbose &&
    metrics.validation.suspectedResidualDuplicates.length > 0
  ) {
    for (const dup of metrics.validation.suspectedResidualDuplicates.slice(0, 10)) {
      lines.push(
        `  [DUP?]  [${dup.dateKey}] @ ${dup.venue}: "${dup.titleA}" (${dup.eventA}) vs "${dup.titleB}" (${dup.eventB})`
      );
    }
  }

  lines.push('==============================================');
  lines.push('');
  return lines.join('\n');
}

export interface FeedDiffSampleEvent {
  id: string;
  dateKey: string;
  title: string;
  venueName: string;
  municipality: string;
  kind: EventKind;
}

export interface FeedDiffBucket {
  key: string;
  prevCount: number;
  nextCount: number;
  addedCount: number;
  removedPastCount: number;
  removedUpcomingCount: number;
  sampleAdded: FeedDiffSampleEvent[];
}

export interface FeedDiffSummary {
  baselineLabel: string;
  baselineGeneratedAt: string | null;
  nextGeneratedAt: string;
  prevTotal: number;
  nextTotal: number;
  addedTotal: number;
  removedPastTotal: number;
  removedUpcomingTotal: number;
  byProvider: FeedDiffBucket[];
  byVenuesSubsource: FeedDiffBucket[];
}

const VENUE_SUBSOURCE_LABELS: Array<{ prefix: string; label: string }> = [
  { prefix: 'vn-kafe-antzokia-', label: 'kafe-antzokia' },
  { prefix: 'vn-stereorocks-', label: 'stereorocks' },
  { prefix: 'vn-santana27-', label: 'santana27' },
  { prefix: 'vn-fever-', label: 'fever' },
  { prefix: 'vn-dabadaba-', label: 'dabadaba' },
  { prefix: 'vn-jimmyjazz-', label: 'jimmyjazz' },
  { prefix: 'vn-zentral-', label: 'zentral' },
  { prefix: 'vn-atabal-', label: 'atabal' },
  { prefix: 'vn-whan-', label: 'whan-lumiere' },
  { prefix: 'vn-planomato-', label: 'planomato' },
  { prefix: 'vn-noiz-', label: 'noiz-agenda' },
  { prefix: 'vn-club-', label: 'bilbao-clubs' },
  { prefix: 'vn-lumiere-', label: 'lumiere-cache' },
  { prefix: 'vn-dantz-', label: 'dantz' },
  { prefix: 'vn-lasttour-', label: 'lasttour' },
  { prefix: 'vn-primaveratours-', label: 'primaveratours' },
];

function getVenuesSubsourceKey(event: Event): string | null {
  if (event.source !== 'venues_json') return null;
  for (const item of VENUE_SUBSOURCE_LABELS) {
    if (event.id.startsWith(item.prefix)) return item.label;
  }
  return 'other-venues';
}

function eventSemanticKey(event: Event): string {
  const dateKey = event.startsAt.slice(0, 10);
  const primary = normalizeText(event.lineup[0]?.artistName ?? event.title);
  return `${dateKey}::${event.venueId}::${primary}`;
}

function toSampleEvent(event: Event): FeedDiffSampleEvent {
  return {
    id: event.id,
    dateKey: event.startsAt.slice(0, 10),
    title: event.title,
    venueName: event.venueName ?? event.venueId,
    municipality: event.municipality ?? '',
    kind: event.kind,
  };
}

/**
 * Computes a daily per-provider (and per-`venues_json` sub-source) diff between
 * the previous feed and the newly generated feed, matching events by ID or
 * semantic identity (`date + venueId + primaryArtist`) to avoid false churn.
 */
export function computeFeedDiff(params: {
  previousPayload: EventsFeedPayload;
  nextPayload: EventsFeedPayload;
  baselineLabel: string;
  now?: Date;
}): FeedDiffSummary {
  const { previousPayload, nextPayload, baselineLabel } = params;
  const now = params.now ?? new Date();
  const prevEvents = previousPayload.events ?? [];
  const nextEvents = nextPayload.events ?? [];

  const prevIds = new Set(prevEvents.map((e) => e.id));
  const prevSemanticKeys = new Set(prevEvents.map(eventSemanticKey));
  const nextIds = new Set(nextEvents.map((e) => e.id));
  const nextSemanticKeys = new Set(nextEvents.map(eventSemanticKey));

  const providerMap = new Map<string, FeedDiffBucket>();
  const subsourceMap = new Map<string, FeedDiffBucket>();

  const getBucket = (map: Map<string, FeedDiffBucket>, key: string): FeedDiffBucket => {
    let bucket = map.get(key);
    if (!bucket) {
      bucket = {
        key,
        prevCount: 0,
        nextCount: 0,
        addedCount: 0,
        removedPastCount: 0,
        removedUpcomingCount: 0,
        sampleAdded: [],
      };
      map.set(key, bucket);
    }
    return bucket;
  };

  let removedPastTotal = 0;
  let removedUpcomingTotal = 0;

  for (const prev of prevEvents) {
    const pBucket = getBucket(providerMap, prev.source);
    pBucket.prevCount += 1;
    const subKey = getVenuesSubsourceKey(prev);
    const sBucket = subKey ? getBucket(subsourceMap, subKey) : null;
    if (sBucket) sBucket.prevCount += 1;

    const stillPresent =
      nextIds.has(prev.id) || nextSemanticKeys.has(eventSemanticKey(prev));
    if (!stillPresent) {
      const isPast = !isUpcomingOrToday(prev.endsAt ?? prev.startsAt, now);
      if (isPast) {
        removedPastTotal += 1;
        pBucket.removedPastCount += 1;
        if (sBucket) sBucket.removedPastCount += 1;
      } else {
        removedUpcomingTotal += 1;
        pBucket.removedUpcomingCount += 1;
        if (sBucket) sBucket.removedUpcomingCount += 1;
      }
    }
  }

  let addedTotal = 0;
  for (const next of nextEvents) {
    const pBucket = getBucket(providerMap, next.source);
    pBucket.nextCount += 1;
    const subKey = getVenuesSubsourceKey(next);
    const sBucket = subKey ? getBucket(subsourceMap, subKey) : null;
    if (sBucket) sBucket.nextCount += 1;

    const wasPresent =
      prevIds.has(next.id) || prevSemanticKeys.has(eventSemanticKey(next));
    if (!wasPresent) {
      addedTotal += 1;
      pBucket.addedCount += 1;
      if (pBucket.sampleAdded.length < 5) {
        pBucket.sampleAdded.push(toSampleEvent(next));
      }
      if (sBucket) {
        sBucket.addedCount += 1;
        if (sBucket.sampleAdded.length < 3) {
          sBucket.sampleAdded.push(toSampleEvent(next));
        }
      }
    }
  }

  const sortBuckets = (a: FeedDiffBucket, b: FeedDiffBucket) =>
    b.addedCount - a.addedCount || b.nextCount - a.nextCount || a.key.localeCompare(b.key);

  return {
    baselineLabel,
    baselineGeneratedAt: previousPayload.generatedAt ?? null,
    nextGeneratedAt: nextPayload.generatedAt,
    prevTotal: prevEvents.length,
    nextTotal: nextEvents.length,
    addedTotal,
    removedPastTotal,
    removedUpcomingTotal,
    byProvider: Array.from(providerMap.values()).sort(sortBuckets),
    byVenuesSubsource: Array.from(subsourceMap.values()).sort(sortBuckets),
  };
}

export function formatFeedDiffReport(
  diff: FeedDiffSummary,
  options?: { verbose?: boolean }
): string {
  const lines: string[] = [];
  const netDelta = diff.nextTotal - diff.prevTotal;
  const netStr = netDelta >= 0 ? `+${netDelta}` : String(netDelta);
  const baselineDate = diff.baselineGeneratedAt
    ? diff.baselineGeneratedAt.slice(0, 16).replace('T', ' ') + 'Z'
    : 'unknown';

  lines.push('=== Daily Feed Diff ===');
  lines.push(`Baseline : ${diff.baselineLabel} (${baselineDate})`);
  lines.push(
    `Total    : ${diff.prevTotal} -> ${diff.nextTotal} (${netStr}) | +${diff.addedTotal} nuevos, -${diff.removedPastTotal} pasados, -${diff.removedUpcomingTotal} retirados`
  );
  lines.push('');
  lines.push('Por provider:');
  for (const b of diff.byProvider) {
    lines.push(
      `  - ${b.key.padEnd(16)} ${String(b.prevCount).padStart(4)} -> ${String(b.nextCount).padStart(4)} | +${String(b.addedCount).padStart(3)} nuevos | -${b.removedPastCount} pasados, -${b.removedUpcomingCount} retirados`
    );
  }

  const activeSubs = diff.byVenuesSubsource.filter(
    (s) => s.addedCount > 0 || s.removedUpcomingCount > 0 || s.nextCount > 0
  );
  if (activeSubs.length > 0) {
    lines.push('');
    lines.push('Desglose venues_json:');
    for (const s of activeSubs) {
      lines.push(
        `  - ${s.key.padEnd(16)} ${String(s.prevCount).padStart(4)} -> ${String(s.nextCount).padStart(4)} | +${String(s.addedCount).padStart(3)} nuevos`
      );
    }
  }

  if (options?.verbose && diff.addedTotal > 0) {
    lines.push('');
    lines.push('Muestra de novedades:');
    for (const b of diff.byProvider) {
      if (b.sampleAdded.length === 0) continue;
      lines.push(`  [${b.key}] (+${b.addedCount})`);
      for (const s of b.sampleAdded.slice(0, 4)) {
        const place = s.municipality ? `${s.venueName} (${s.municipality})` : s.venueName;
        lines.push(`    + ${s.dateKey} · ${s.title} @ ${place}`);
      }
    }
  }

  lines.push('=======================');
  lines.push('');
  return lines.join('\n');
}

export function formatFeedDiffMarkdown(diff: FeedDiffSummary): string {
  const netDelta = diff.nextTotal - diff.prevTotal;
  const netStr = netDelta >= 0 ? `+${netDelta}` : String(netDelta);
  const lines: string[] = [];

  lines.push('## Radar Conciertos · Daily Feed Diff');
  lines.push('');
  lines.push(
    `**Total:** ${diff.prevTotal} → **${diff.nextTotal}** (${netStr}) · **+${diff.addedTotal}** nuevos · -${diff.removedPastTotal} pasados · -${diff.removedUpcomingTotal} retirados`
  );
  lines.push(
    `_Baseline: ${diff.baselineLabel}${diff.baselineGeneratedAt ? ` (${diff.baselineGeneratedAt.slice(0, 16).replace('T', ' ')}Z)` : ''}_`
  );
  lines.push('');
  lines.push('| Provider | Antes | Ahora | +Nuevos | -Pasados | -Retirados |');
  lines.push('| --- | ---: | ---: | ---: | ---: | ---: |');
  for (const b of diff.byProvider) {
    lines.push(
      `| \`${b.key}\` | ${b.prevCount} | ${b.nextCount} | **+${b.addedCount}** | ${b.removedPastCount} | ${b.removedUpcomingCount} |`
    );
  }

  const changedSubs = diff.byVenuesSubsource.filter((s) => s.addedCount > 0 || s.nextCount > 0);
  if (changedSubs.length > 0) {
    lines.push('');
    lines.push('### Desglose `venues_json`');
    lines.push('| Fuente | Antes | Ahora | +Nuevos |');
    lines.push('| --- | ---: | ---: | ---: |');
    for (const s of changedSubs) {
      lines.push(`| \`${s.key}\` | ${s.prevCount} | ${s.nextCount} | **+${s.addedCount}** |`);
    }
  }

  const withSamples = diff.byProvider.filter((b) => b.sampleAdded.length > 0);
  if (withSamples.length > 0) {
    lines.push('');
    lines.push('### Muestra de novedades');
    for (const b of withSamples) {
      lines.push(`- **${b.key}** (+${b.addedCount}):`);
      for (const s of b.sampleAdded.slice(0, 4)) {
        const place = s.municipality ? `${s.venueName} (${s.municipality})` : s.venueName;
        lines.push(`  - \`${s.dateKey}\` **${s.title}** @ ${place}`);
      }
    }
  }

  lines.push('');
  return lines.join('\n');
}
