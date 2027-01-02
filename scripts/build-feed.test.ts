import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  areArtistNamesTypoVariants,
  buildArtistCanonicalMap,
  canonicalArtistKey,
} from '../src/adapters/shared/artistCanonicalization';
import {
  areArtistLabelsEquivalent,
  deduplicateEventsWithStats,
} from '../src/adapters/shared/deduplication';
import {
  inferEventTags,
  resolveVenue,
} from '../src/adapters/shared/normalization';
import {
  mapKulturklikItems,
  type RawKulturklikEvent,
} from '../src/adapters/kulturklik/KulturklikEventsProvider';
import { GeminiTunerProvider } from '../src/adapters/gemini/GeminiTunerProvider';
import { formatPositiveArtistsExport } from '../src/utils/profileBackup';
import {
  createFileBackedFeedCacheStore,
  hydrateFeedPayload,
  REMOTE_FEED_CACHE_STORAGE_KEY,
  REMOTE_FEED_DISK_META_FILENAME,
  REMOTE_FEED_DISK_PAYLOAD_FILENAME,
  RemoteEventsRepository,
  type DiskFileDriver,
  type KeyValueStorage,
} from '../src/adapters/remote/RemoteEventsRepository';
import { parseUltrasonicosAgendaHtml } from '../src/adapters/ultrasonicos/UltrasonicosEventsProvider';
import type { Event, EventsFeedPayload, Venue } from '../src/types';
import {
  applyPreviousFeedFallback,
  assembleEventsFeed,
  collectRecentPastSnapshots,
  compactFeedPayloadForWire,
  filterNonMusicEventsFromPayload,
  mergePastEventsArchive,
} from './lib/catalog';
import {
  enrichFeedArtists,
  extractDeezerArtistMatch,
  extractDeezerRelatedArtists,
  extractDeezerTagsFromAlbums,
  extractItunesTagsForArtist,
} from './lib/enrichment/enrichArtists';
import {
  extractJsonFromText,
  generateGroundedJson,
  generateJsonWithGemini,
  isSearchGroundingCircuitOpen,
  resetSearchGroundingCircuit,
} from './lib/geminiGrounding';
import { fetchWithRetry, RADAR_BOT_USER_AGENT } from './lib/http';
import {
  computeFeedDiff,
  computeFeedQualityMetrics,
  formatFeedDiffMarkdown,
  formatFeedDiffReport,
  formatQualityReport,
  validateEventsFeedPayload,
} from './lib/quality';
import {
  mapLumiereCacheEvents,
  parseDabadabaEventsHtml,
  parseDantzAgendaHtml,
  parseKafeAntzokiaFeedXml,
  parseLastTourAgendaHtml,
  parsePrimaveraToursHtml,
  parseSantana27Html,
  parseStereorocksHtml,
} from './lib/sources/basqueVenues';
import { mapWatchlistFestivalsToEvents } from './lib/sources/festivalsWatchlist';
import {
  buildRaAreaListingQueries,
  DEFAULT_RA_AREAS,
  mapResidentAdvisorListings,
  type RawResidentAdvisorResponse,
} from './lib/sources/residentAdvisor';
import {
  mapBilbaoClubsCacheEvents,
  parseAtabalAgendaHtml,
  parseFeverBilbaoHtml,
  parseJimmyJazzWpPosts,
  parseNoizAgendaHtml,
  parsePlanomatoVenueHtml,
  parseWhanClubEventsJson,
  parseZentralAgendaHtml,
} from './lib/sources/regionalClubs';
import {
  mapSkiddleEvents,
  SkiddleEventsProvider,
  type RawSkiddleResponse,
} from './lib/sources/skiddle';

const NOW = new Date('2027-02-10T10:00:00+01:00');

test('dedupe merges Kulturklik + Ultrasónicos same gig keeping canonical venue, direct URL, image, explicit showtime, soldOut, and merged lineup', () => {
  const kulturklikEvent: Event = {
    id: 'kk-9901',
    title: 'BELAKO (Fin de gira)',
    kind: 'concert',
    venueId: 'v-live-bilbao',
    venueName: 'Bilbao',
    municipality: 'Bilbao',
    venueLat: 43.263,
    venueLng: -2.935,
    startsAt: '2027-02-20T20:00:00+01:00',
    lineup: [{ artistId: 'a-live-belako', artistName: 'BELAKO', role: 'headliner' }],
    url: 'https://www.kafeantzokia.eus/entradas/belako',
    imageUrl: 'https://www.euskadi.eus/images/belako.jpg',
    priceLabel: 'Consultar',
    source: 'kulturklik',
    inferredTags: ['rock'],
  };

  const ultrasonicosEvent: Event = {
    id: 'us-2027-02-20-2130-v-kafe-antzokia-belako',
    title: 'Belako + Ezpalak',
    kind: 'concert',
    venueId: 'v-kafe-antzokia',
    venueName: 'Kafe Antzokia',
    municipality: 'Bilbao',
    venueLat: 43.2646,
    venueLng: -2.9277,
    startsAt: '2027-02-20T21:30:00+01:00',
    lineup: [
      { artistId: 'a-live-belako', artistName: 'Belako', role: 'headliner' },
      { artistId: 'a-live-ezpalak', artistName: 'Ezpalak', role: 'support' },
    ],
    priceLabel: '18€ / 22€',
    soldOut: true,
    source: 'ultrasonicos',
    inferredTags: ['punk'],
  };

  // Run in both input orders to verify deterministic merge output
  const resAB = deduplicateEventsWithStats([kulturklikEvent, ultrasonicosEvent]);
  const resBA = deduplicateEventsWithStats([ultrasonicosEvent, kulturklikEvent]);

  assert.equal(resAB.events.length, 1);
  assert.equal(resBA.events.length, 1);
  assert.equal(resAB.mergedCount, 1);
  assert.equal(resAB.crossSourceMerges, 1);
  assert.equal(resAB.events[0].id, resBA.events[0].id);

  const merged = resAB.events[0];
  assert.equal(merged.venueId, 'v-kafe-antzokia');
  assert.equal(merged.venueName, 'Kafe Antzokia');
  assert.equal(merged.url, 'https://www.kafeantzokia.eus/entradas/belako');
  assert.equal(merged.imageUrl, 'https://www.euskadi.eus/images/belako.jpg');
  assert.equal(merged.startsAt, '2027-02-20T21:30:00+01:00');
  assert.equal(merged.priceLabel, '18€ / 22€');
  assert.equal(merged.soldOut, true);
  assert.equal(merged.lineup.length, 2);
  assert.deepEqual(
    merged.lineup.map((l) => l.artistName),
    ['Belako', 'Ezpalak']
  );
  assert.deepEqual([...(merged.inferredTags ?? [])].sort(), ['punk', 'rock']);

  // Also verify Kulturklik-as-winner still adopts Ultrasónicos explicit showtime over default 20:00
  const kkCanonical: Event = {
    ...kulturklikEvent,
    venueId: 'v-kafe-antzokia',
    venueName: 'Kafe Antzokia',
  };
  const usSolo: Event = {
    ...ultrasonicosEvent,
    lineup: [{ artistId: 'a-live-belako', artistName: 'Belako', role: 'headliner' }],
    soldOut: undefined,
  };
  const kkWins = deduplicateEventsWithStats([kkCanonical, usSolo]);
  assert.equal(kkWins.events.length, 1);
  assert.equal(kkWins.events[0].id, 'kk-9901');
  assert.equal(kkWins.events[0].startsAt, '2027-02-20T21:30:00+01:00');
});

test('dedupe handles reversed multi-artist billing and bilingual venue aliases', () => {
  const eventA: Event = {
    id: 'kk-101',
    title: 'Lukiek + Toc',
    kind: 'concert',
    venueId: 'v-live-arriaga-antzokia-bilbao',
    venueName: 'Arriaga Antzokia',
    municipality: 'Bilbao',
    startsAt: '2027-03-05T20:00:00+01:00',
    lineup: [
      { artistId: 'a-live-lukiek', artistName: 'Lukiek', role: 'headliner' },
      { artistId: 'a-live-toc', artistName: 'Toc', role: 'support' },
    ],
    source: 'kulturklik',
  };

  const eventB: Event = {
    id: 'us-102',
    title: 'Toc + Lukiek',
    kind: 'concert',
    venueId: 'v-live-teatro-arriaga-bilbao',
    venueName: 'Teatro Arriaga',
    municipality: 'Bilbao',
    startsAt: '2027-03-05T20:30:00+01:00',
    lineup: [
      { artistId: 'a-live-toc', artistName: 'Toc', role: 'headliner' },
      { artistId: 'a-live-lukiek', artistName: 'Lukiek', role: 'support' },
    ],
    source: 'ultrasonicos',
  };

  const result = deduplicateEventsWithStats([eventA, eventB]);
  assert.equal(result.events.length, 1);
  assert.equal(result.mergedCount, 1);
  assert.equal(result.events[0].lineup.length, 2);
});

test('dedupe protects same-source double sessions, distinct artists sharing stopwords, and distinct canonical venues', () => {
  const events: Event[] = [
    // Same-source matinée & evening passes (3.5h apart) -> must remain 2 events
    {
      id: 'us-pase-1',
      title: 'Ruper Ordorika',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-03-14T18:00:00+01:00',
      lineup: [{ artistId: 'a-live-ruper', artistName: 'Ruper Ordorika', role: 'headliner' }],
      source: 'ultrasonicos',
    },
    {
      id: 'us-pase-2',
      title: 'Ruper Ordorika',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-03-14T21:30:00+01:00',
      lineup: [{ artistId: 'a-live-ruper', artistName: 'Ruper Ordorika', role: 'headliner' }],
      source: 'ultrasonicos',
    },
    // Different bands sharing stopword "Los" at same venue/date -> must NOT merge
    {
      id: 'us-los-1',
      title: 'Los Zigarros',
      kind: 'concert',
      venueId: 'v-santana-27',
      venueName: 'Santana 27',
      municipality: 'Bilbao',
      startsAt: '2027-03-15T20:00:00+01:00',
      lineup: [{ artistId: 'a-live-los-zigarros', artistName: 'Los Zigarros', role: 'headliner' }],
      source: 'ultrasonicos',
    },
    {
      id: 'kk-los-2',
      title: 'Los Secretos',
      kind: 'concert',
      venueId: 'v-santana-27',
      venueName: 'Santana 27',
      municipality: 'Bilbao',
      startsAt: '2027-03-15T20:00:00+01:00',
      lineup: [{ artistId: 'a-live-los-secretos', artistName: 'Los Secretos', role: 'headliner' }],
      source: 'kulturklik',
    },
    // Same artist on same day at two different canonical venues -> must NOT merge
    {
      id: 'kk-venue-a',
      title: 'Hofe',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-03-20T19:00:00+01:00',
      lineup: [{ artistId: 'a-live-hofe', artistName: 'Hofe', role: 'headliner' }],
      source: 'kulturklik',
    },
    {
      id: 'us-venue-b',
      title: 'Hofe',
      kind: 'concert',
      venueId: 'v-bilborock',
      venueName: 'Bilborock',
      municipality: 'Bilbao',
      startsAt: '2027-03-20T22:00:00+01:00',
      lineup: [{ artistId: 'a-live-hofe', artistName: 'Hofe', role: 'headliner' }],
      source: 'ultrasonicos',
    },
  ];

  assert.equal(areArtistLabelsEquivalent('Los Zigarros', 'Los Secretos'), false);
  const res = deduplicateEventsWithStats(events);
  assert.equal(res.mergedCount, 0);
  assert.equal(res.events.length, 6);
});

test('assembleEventsFeed builds valid neutral EventsFeedPayload from real Kulturklik + Ultrasónicos mappers', () => {
  const kulturklikMapped = mapKulturklikItems(
    [
      {
        id: '5001',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'BELAKO',
        startDate: '2027-02-21T00:00:00Z',
        openingHoursEs: '20:00',
        establishmentEs: 'Kafe Antzokia',
        municipalityEs: 'Bilbao',
        provinceNoraCode: '48',
        priceEs: '18 €',
        purchaseUrlEs: 'https://www.kafeantzokia.eus/sarrerak/belako',
        images: [{ imageUrl: 'https://www.euskadi.eus/img/belako.jpg' }],
      },
      {
        id: '5002',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Concierto Pasado',
        startDate: '2027-01-01T00:00:00Z',
        establishmentEs: 'Sala BBK',
        municipalityEs: 'Bilbao',
        provinceNoraCode: '48',
      },
    ],
    NOW
  );

  const ultrasonicosHtml = `
    <div class="post-body">
      <p>FEBRERO</p>
      <p>DOMINGO 21 DE FEBRERO</p>
      <p>Kafe Antzokia: 21:30h. Belako + Ezpalak. 18€ / 22€ (agotadas)</p>
      <p>Social Antzokia (Basauri): 20:00h. Merina Gris. 12€</p>
    </div>
    <div style="clear: both;"></div>
  `;
  const ultrasonicosMapped = parseUltrasonicosAgendaHtml(ultrasonicosHtml, NOW);

  const assembled = assembleEventsFeed(
    [
      { sourceId: 'kulturklik', ...kulturklikMapped },
      { sourceId: 'ultrasonicos', ...ultrasonicosMapped },
    ],
    { now: NOW }
  );

  const { payload } = assembled;
  assert.equal(payload.schemaVersion, 1);
  assert.equal(payload.events.length, 2);
  assert.equal(assembled.dedupe.mergedCount, 1);
  assert.equal(assembled.dedupe.crossSourceMerges, 1);

  // Known artists canonicalized with curated tags & neutral status
  const belako = payload.artists.find((a) => a.id === 'a-belako');
  const merinaGris = payload.artists.find((a) => a.id === 'a-merina-gris');
  assert.ok(belako, 'Expected Belako to resolve to canonical a-belako');
  assert.equal(belako.status, 'neutral');
  assert.ok(belako.tags.includes('post-punk'));
  assert.ok(merinaGris, 'Expected Merina Gris to resolve to canonical a-merina-gris');

  // Local canonical venues preserved; distant mock venues (e.g. Berghain) excluded
  assert.ok(payload.venues.some((v) => v.id === 'v-kafe-antzokia'));
  assert.ok(payload.venues.some((v) => v.id === 'v-dabadaba'));
  assert.ok(!payload.venues.some((v) => v.id === 'v-berghain'));

  // Validation and quality report pass cleanly
  const validation = validateEventsFeedPayload(payload);
  assert.equal(validation.valid, true, validation.errors.join('; '));
  assert.equal(validation.errors.length, 0);

  const serialized = JSON.stringify(payload);
  const metrics = computeFeedQualityMetrics({
    payload,
    serializedByteLength: Buffer.byteLength(serialized, 'utf8'),
    providers: [
      {
        sourceId: 'kulturklik',
        status: 'ok',
        rawEvents: kulturklikMapped.events.length,
        rawVenues: kulturklikMapped.venues.length,
        durationMs: 120,
      },
      {
        sourceId: 'ultrasonicos',
        status: 'ok',
        rawEvents: ultrasonicosMapped.events.length,
        rawVenues: ultrasonicosMapped.venues.length,
        durationMs: 95,
      },
    ],
    rawEventCount: assembled.rawEventCount,
    droppedPastCount: assembled.droppedPastCount,
    droppedMockCount: assembled.droppedMockCount,
    dedupe: assembled.dedupe,
    validation,
    now: NOW,
  });

  assert.equal(metrics.totals.finalEvents, 2);
  assert.equal(metrics.coverage.soldOut.count, 1);
  const reportText = formatQualityReport(metrics, { verbose: true });
  assert.ok(reportText.includes('Validation: PASS'));
});

test('validateEventsFeedPayload rejects broken schema, leaked mock events, non-neutral artists, and missing references', () => {
  const validVenue: Venue = {
    id: 'v-test',
    name: 'Sala Test',
    city: 'Bilbao',
    country: 'España',
    lat: 43.26,
    lng: -2.93,
    followed: false,
  };

  const brokenPayload = {
    schemaVersion: 1 as const,
    generatedAt: '2027-02-10T10:00:00Z',
    sources: ['mock' as const],
    venues: [
      validVenue,
      { ...validVenue, id: 'v-bad-coords', lat: 0, lng: 0 },
    ],
    artists: [
      {
        id: 'a-love-leak',
        name: 'Leaked Artist',
        status: 'love' as const,
        source: 'manual' as const,
        tags: [],
      },
    ],
    events: [
      {
        id: 'ev-1',
        title: 'Broken Event',
        kind: 'concert' as const,
        venueId: 'v-missing',
        startsAt: '2027-03-01T20:00:00+01:00',
        lineup: [{ artistId: 'a-missing', artistName: 'Missing' }],
        source: 'mock' as const,
        intent: 'interested' as const,
      },
    ],
  } satisfies EventsFeedPayload;

  const report = validateEventsFeedPayload(brokenPayload);
  assert.equal(report.valid, false);
  assert.ok(report.errors.some((e) => e.includes('Invalid coordinates')));
  assert.ok(report.errors.some((e) => e.includes('non-neutral status')));
  assert.ok(report.errors.some((e) => e.includes('Mock event leaked')));
  assert.ok(report.errors.some((e) => e.includes('User state leaked')));
  assert.ok(report.errors.some((e) => e.includes('missing venueId')));
  assert.ok(report.errors.some((e) => e.includes('missing artistId')));
});

test('real-world Kulturklik cleanup: strips Entradas prefixes, filters Banda invitada, keeps numeric band names, dedupes Pantxoa/Pantxo, and caps umbrella spans', () => {
  const mapped = mapKulturklikItems(
    [
      {
        id: '7001',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Entradas Hofe + Naxker',
        startDate: '2027-02-22T00:00:00Z',
        openingHoursEs: '21:00',
        establishmentEs: 'Zentral Cafe Teatro',
        municipalityEs: 'Pamplona/Iruña',
      },
      {
        id: '7002',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Entradas LENDAKARIS MUERTOS + Banda invitada',
        startDate: '2027-02-23T00:00:00Z',
        openingHoursEs: '21:00',
        establishmentEs: 'Santana 27',
        municipalityEs: 'Bilbao',
        provinceNoraCode: '48',
      },
      {
        id: '7003',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Entradas Zilibito Records + 48280',
        startDate: '2027-02-24T00:00:00Z',
        openingHoursEs: '21:00',
        establishmentEs: 'Kafe Antzokia',
        municipalityEs: 'Bilbao',
        provinceNoraCode: '48',
      },
      {
        id: '7004',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Festival SantasPascuas 2026: Entradas RODRIGO CUEVAS',
        startDate: '2027-02-25T00:00:00Z',
        openingHoursEs: '20:00',
        establishmentEs: 'Auditorio Baluarte',
        municipalityEs: 'Pamplona/Iruña',
      },
      {
        id: '7005',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Entradas Pantxoa eta Peio: últimos conciertos',
        startDate: '2027-02-26T00:00:00Z',
        openingHoursEs: '20:00',
        establishmentEs: 'Bizkaia Arena (BEC!)',
        municipalityEs: 'Barakaldo',
        provinceNoraCode: '48',
      },
      {
        id: '7006',
        type: 1,
        typeEs: 'Concierto',
        nameEs: 'Gira larga ya empezada',
        startDate: '2027-01-15T00:00:00Z',
        endDate: '2027-02-20T00:00:00Z',
        establishmentEs: 'Kafe Antzokia',
        municipalityEs: 'Bilbao',
        provinceNoraCode: '48',
      },
    ],
    NOW
  );

  // Stale 36-day umbrella record (started Jan 15) should not remain active on Feb 10
  assert.equal(
    mapped.events.some((e) => e.id === 'kk-7006'),
    false
  );

  const hofeEvent = mapped.events.find((e) => e.id === 'kk-7001')!;
  assert.deepEqual(
    hofeEvent.lineup.map((l) => l.artistName),
    ['Hofe', 'Naxker']
  );
  assert.equal(hofeEvent.venueName, 'Zentral Pamplona');

  const lendakaris = mapped.events.find((e) => e.id === 'kk-7002')!;
  assert.deepEqual(
    lendakaris.lineup.map((l) => l.artistName),
    ['Lendakaris Muertos']
  );

  const zilibito = mapped.events.find((e) => e.id === 'kk-7003')!;
  assert.deepEqual(
    zilibito.lineup.map((l) => l.artistName),
    ['Zilibito Records', '48280']
  );

  const cuevas = mapped.events.find((e) => e.id === 'kk-7004')!;
  assert.equal(cuevas.kind, 'concert');
  assert.deepEqual(
    cuevas.lineup.map((l) => l.artistName),
    ['Rodrigo Cuevas']
  );

  const usPantxo: Event = {
    id: 'us-pantxo',
    title: 'Pantxo eta Peio',
    kind: 'concert',
    venueId: 'v-bec',
    venueName: 'Bizkaia Arena (BEC!)',
    municipality: 'Barakaldo',
    startsAt: '2027-02-26T20:30:00+01:00',
    lineup: [{ artistId: 'a-live-pantxo-eta-peio', artistName: 'Pantxo eta Peio', role: 'headliner' }],
    source: 'ultrasonicos',
  };

  const assembled = assembleEventsFeed(
    [
      { sourceId: 'kulturklik', ...mapped },
      { sourceId: 'ultrasonicos', events: [usPantxo], venues: [] },
    ],
    { now: NOW }
  );

  assert.equal(assembled.dedupe.crossSourceMerges, 1);
  assert.ok(assembled.payload.artists.some((a) => a.id === 'a-hofe'));
  assert.equal(
    assembled.payload.artists.some((a) => /^entradas\b/i.test(a.name)),
    false
  );
});

test('Resident Advisor mapper collapses multi-day listings, cleans artist suffixes, formats prices, and filters 0-artist distant rows using local fixture', () => {
  const fixturePath = path.resolve(process.cwd(), 'scripts/fixtures/ra-sample.json');
  const raw = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as RawResidentAdvisorResponse;
  const rows = raw.data?.eventListings?.data ?? [];
  const londonArea = DEFAULT_RA_AREAS.find((a) => a.areaId === 13)!;

  const mapped = mapResidentAdvisorListings(rows, londonArea, new Date('2026-12-27T10:00:00Z'));

  // GALA '27 appears 3 times in fixture (one per day) -> collapsed into 1 multi-day festival
  const galaEvents = mapped.events.filter((e) => e.id === 'ra-2437470');
  assert.equal(galaEvents.length, 1);
  assert.equal(galaEvents[0].kind, 'festival');
  assert.equal(galaEvents[0].startsAt.slice(0, 10), '2027-05-28');
  assert.equal(galaEvents[0].endsAt?.slice(0, 10), '2027-05-30');
  assert.equal(galaEvents[0].source, 'resident_advisor');
  assert.equal(galaEvents[0].url, 'https://ra.co/events/2437470');
  assert.ok(galaEvents[0].lineup.some((l) => l.artistName === 'Four Tet'));

  // Bloc 20 Year Reunion cleans "DJ Storm (2)" -> "DJ Storm", maps genres, appends £ to bare cost "10"
  const bloc = mapped.events.find((e) => e.id === 'ra-2409209');
  assert.ok(bloc);
  assert.equal(bloc.priceLabel, '10 £');
  assert.equal(bloc.endsAt, undefined, 'Overnight single-night club event must not become multi-day');
  assert.ok(bloc.lineup.some((l) => l.artistName === 'DJ Storm'));
  assert.ok(!bloc.lineup.some((l) => l.artistName === 'DJ Storm (2)'));
  assert.ok(bloc.inferredTags?.includes('techno'));

  // 0-artist listings (Solid Grooves, Maiden Voyage) skipped for distant London hub
  assert.equal(mapped.events.some((e) => e.id === 'ra-2597827'), false);
  assert.equal(mapped.events.some((e) => e.id === 'ra-2507660'), false);

  // Feed assembly links Four Tet to canonical a-four-tet and passes schema validation
  const assembled = assembleEventsFeed(
    [{ sourceId: 'resident_advisor', ...mapped }],
    { now: new Date('2026-12-27T10:00:00Z') }
  );
  assert.ok(assembled.payload.artists.some((a) => a.id === 'a-four-tet'));
  const validation = validateEventsFeedPayload(assembled.payload);
  assert.equal(validation.valid, true, validation.errors.join('; '));
});

test('Skiddle mapper parses local fixture with artists, spotifyIds, genres, pricing, overnight guard, and cancelled filtering', () => {
  const fixturePath = path.resolve(process.cwd(), 'scripts/fixtures/skiddle-sample.json');
  const raw = JSON.parse(fs.readFileSync(fixturePath, 'utf8')) as RawSkiddleResponse;
  const fixtureItems = raw.results ?? [];

  const withCancelled = [
    ...fixtureItems,
    {
      ...fixtureItems[0],
      id: '99999999',
      cancelled: '1',
      eventname: 'Cancelled Show',
    },
  ];

  const mapped = mapSkiddleEvents(withCancelled, new Date('2026-12-27T10:00:00Z'));

  // Cancelled show excluded
  assert.equal(mapped.events.some((e) => e.id === 'sk-99999999'), false);

  // SOTA Wembley LIVE event: exact coords, normalized genres, Spotify ID, preserved link, no fake 2-day endsAt
  const sota = mapped.events.find((e) => e.id === 'sk-42668435');
  assert.ok(sota);
  assert.equal(sota.source, 'skiddle');
  assert.equal(sota.kind, 'concert');
  assert.equal(sota.endsAt, undefined, '19:00 -> 00:00 concert must not become 2-day event');
  assert.equal(sota.priceLabel, '38.05-40.55 £');
  assert.equal(sota.municipality, 'Londres');
  assert.ok(sota.url?.startsWith('https://www.skiddle.com/'));
  assert.ok(sota.inferredTags?.includes('drum-and-bass'));
  assert.ok(sota.inferredTags?.includes('electronic'));

  const sotaArtist = mapped.artists?.find((a) => a.name === 'Sota');
  assert.equal(sotaArtist?.externalIds?.spotifyId, '78UYwUXnotbqcp2NTxjujP');

  // Run Away Festival: EventCode FEST -> kind festival, 15:00 -> 01:00 stays 1-day, rich multi-artist lineup
  const runAway = mapped.events.find((e) => e.id === 'sk-43145503');
  assert.ok(runAway);
  assert.equal(runAway.kind, 'festival');
  assert.equal(runAway.endsAt, undefined);
  assert.ok(runAway.lineup.length >= 10);

  // HTML entities decoded in artist names
  assert.equal(
    mapped.artists?.some((a) => a.name.includes('&#39;')),
    false
  );

  // Feed assembly validates cleanly with 0 errors
  const assembled = assembleEventsFeed(
    [{ sourceId: 'skiddle', ...mapped }],
    { now: new Date('2026-12-27T10:00:00Z') }
  );
  const validation = validateEventsFeedPayload(assembled.payload);
  assert.equal(validation.valid, true, validation.errors.join('; '));
});

test('Skiddle client enforces guidelines: stable User-Agent, strictly sequential calls, no retry on 4xx, retry on 429, and redacts API key', async () => {
  const originalFetch = globalThis.fetch;
  try {
    // 1. Verify fetchWithRetry never retries 400/401/403/404, and retries 429 respecting Retry-After
    let attempts403 = 0;
    globalThis.fetch = (async () => {
      attempts403 += 1;
      return new Response('Forbidden', { status: 403 });
    }) as typeof fetch;

    const res403 = await fetchWithRetry('https://example.test/403', {
      maxRetries: 2,
      baseBackoffMs: 10,
    });
    assert.equal(res403.status, 403);
    assert.equal(attempts403, 1, 'Must never retry HTTP 403');

    let attempts429 = 0;
    globalThis.fetch = (async () => {
      attempts429 += 1;
      if (attempts429 === 1) {
        return new Response('Rate limited', {
          status: 429,
          headers: { 'Retry-After': '0' },
        });
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }) as typeof fetch;

    const res429 = await fetchWithRetry('https://example.test/429', {
      maxRetries: 2,
      baseBackoffMs: 10,
    });
    assert.equal(res429.status, 200);
    assert.equal(attempts429, 2, 'Should retry once on 429');

    // 2. Verify SkiddleEventsProvider executes strictly sequentially (concurrency === 1) with Bot UA
    let inFlight = 0;
    let maxInFlight = 0;
    const seenUserAgents: string[] = [];

    globalThis.fetch = (async (_input, init) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      const headers = init?.headers as Record<string, string> | undefined;
      seenUserAgents.push(headers?.['User-Agent'] ?? '');
      await new Promise((r) => setTimeout(r, 15));
      inFlight -= 1;
      return new Response(
        JSON.stringify({ error: 0, totalcount: '0', pagecount: 0, results: [] }),
        { status: 200 }
      );
    }) as typeof fetch;

    const provider = new SkiddleEventsProvider({
      apiKey: 'SUPER_SECRET_TEST_KEY_123',
      delayBetweenRequestsMs: 5,
      timeoutMs: 5000,
      slices: [
        { label: 'Slice 1', eventcode: 'LIVE', country: 'GB', limit: 5, order: 'date' },
        { label: 'Slice 2', eventcode: 'CLUB', country: 'GB', limit: 5, order: 'date' },
        { label: 'Slice 3', eventcode: 'FEST', country: 'GB', limit: 5, order: 'date' },
      ],
    });
    await provider.fetchUpcomingEvents();
    assert.equal(maxInFlight, 1, 'Skiddle requests must be strictly sequential');
    assert.equal(seenUserAgents.length, 3);
    assert.ok(seenUserAgents.every((ua) => ua === RADAR_BOT_USER_AGENT));

    // 3. Verify API key is redacted from thrown errors
    globalThis.fetch = (async (input) => {
      throw new Error(`Network failure for ${String(input)}`);
    }) as typeof fetch;

    const failingProvider = new SkiddleEventsProvider({
      apiKey: 'SUPER_SECRET_TEST_KEY_123',
      delayBetweenRequestsMs: 0,
      maxRetries: 0,
      slices: [{ label: 'Fail Slice', eventcode: 'LIVE', country: 'GB', limit: 5, order: 'date' }],
    });
    await assert.rejects(
      () => failingProvider.fetchUpcomingEvents(),
      (err: Error) => {
        assert.ok(!err.message.includes('SUPER_SECRET_TEST_KEY_123'));
        assert.ok(err.message.includes('[REDACTED]'));
        return true;
      }
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('Stereorocks, Dantz Agenda, and Lumiere extractors parse real HTML fixtures and cache cleanly', () => {
  const srHtml = fs.readFileSync(
    path.resolve(process.cwd(), 'scripts/fixtures/stereorocks-sample.html'),
    'utf8'
  );
  const kaSnippet = `
    <h2>Enero 2027</h2>
    <table>
      <tr>
        <td class="data"><p><span class="data_handia">15</span><br/>viernes<br/>00:30</p></td>
        <td class="zerrenda_izenburua"><a href="https://www.kafeantzokia.eus/es/agenda/distopia/">Stereorocks - Distopia Club: Adriana Lopez + Traversable Message (En la sala de arriba) (Entradas agotadas)</a></td>
      </tr>
    </table>
  `;
  const sr = parseStereorocksHtml(srHtml, kaSnippet, new Date('2026-12-27T10:00:00Z'));
  assert.equal(sr.events.length, 3);
  assert.ok(sr.events.every((e) => e.venueId === 'v-stereorocks' && e.kind === 'club'));

  const distopia = sr.events.find((e) => e.id === 'vn-stereorocks-2027-01-15');
  assert.ok(distopia);
  assert.equal(distopia.soldOut, true);
  assert.equal(distopia.startsAt.slice(11, 16), '00:30');
  assert.deepEqual(
    distopia.lineup.map((l) => l.artistName),
    ['Adriana Lopez', 'Traversable Message']
  );

  // Dantz Agenda fixture: captures Dantz Point Ciudadela + Dantz Festival (multi-day), skips Dantz Congress
  const dantzHtml = fs.readFileSync(
    path.resolve(process.cwd(), 'scripts/fixtures/dantz-agenda-sample.html'),
    'utf8'
  );
  const dantz = parseDantzAgendaHtml(dantzHtml, new Date('2026-12-27T10:00:00Z'));
  assert.equal(dantz.events.length, 2);
  const point = dantz.events.find((e) => e.id === 'vn-dantz-dantz-point-ciudadela-2027');
  const fest = dantz.events.find((e) => e.id === 'vn-dantz-dantz-festival-2027');
  assert.ok(point);
  assert.equal(point.kind, 'club');
  assert.equal(point.startsAt.slice(0, 16), '2027-06-12T16:00');
  assert.equal(point.municipality, 'Pamplona');
  assert.ok(fest);
  assert.equal(fest.kind, 'festival');
  assert.equal(fest.venueId, 'v-dantz-donostia');
  assert.equal(fest.startsAt.slice(0, 10), '2027-09-03');
  assert.equal(fest.endsAt?.slice(0, 10), '2027-09-04');

  // Lumiere cached events resolve to canonical v-lumiere at Calle Ripa
  const lumiere = mapLumiereCacheEvents(
    [
      {
        date: '2027-02-13',
        time: '18:00',
        title: 'Bilbao United Soul',
        artists: ['Bilbao United Soul'],
        kind: 'club',
        tags: ['soul', 'club'],
      },
      {
        date: '2026-01-01',
        title: 'Past Event',
        artists: ['Old'],
      },
    ],
    new Date('2026-12-27T10:00:00Z')
  );
  assert.equal(lumiere.events.length, 1);
  assert.equal(lumiere.events[0].venueId, 'v-lumiere');
  assert.equal(lumiere.events[0].kind, 'club');
});

test('Kafe Antzokia RSS, Santana 27 HTML, and Last Tour agenda parsers extract clean concerts and filter non-music noise', () => {
  const now = new Date('2026-12-28T10:00:00Z');

  // 1. Kafe Antzokia full RSS feed
  const kaRss = `<?xml version="1.0" encoding="UTF-8" ?>
  <rss version="2.0"><channel>
    <item>
      <title>Peiremans + (Bigarren data - abenduak 28) (Sarrerak agortuta)</title>
      <link>https://www.kafeantzokia.eus/es/agenda/peiremans-28/</link>
      <description><![CDATA[2026/12/28 - 8:30 pm <br/>]]></description>
    </item>
    <item>
      <title>Belako + Ezpalak (En la sala Kutxa Beltza)</title>
      <link>https://www.kafeantzokia.eus/es/agenda/belako-ezpalak/</link>
      <description><![CDATA[2027/02/14 - 9:30 pm]]></description>
    </item>
    <item>
      <title>STEREOROCKS: Extre + Erlo</title>
      <link>https://www.kafeantzokia.eus/es/agenda/stereorocks/</link>
      <description><![CDATA[2027/01/02 - 11:59 pm]]></description>
    </item>
  </channel></rss>`;

  const kaRes = parseKafeAntzokiaFeedXml(kaRss, undefined, now);
  assert.equal(kaRes.events.length, 2); // Stereorocks excluded here (handled separately)
  assert.equal(kaRes.events[0].venueId, 'v-kafe-antzokia');
  assert.equal(kaRes.events[0].soldOut, true);
  assert.equal(kaRes.events[0].startsAt.slice(0, 16), '2026-12-28T20:30');
  assert.equal(kaRes.events[1].lineup.length, 2);
  assert.equal(kaRes.events[1].startsAt.slice(0, 16), '2027-02-14T21:30');

  // 2. Santana 27 HTML (keeps concerts, skips Pro Wrestling)
  const s27Html = `<ul>
    <li class="s27-evento">
      <a class="s27-evento__cartel" href="https://santana27.com/evento/bengo-etxepe/"><img src="https://santana27.com/bengo.jpg" /></a>
      <h4 class="s27-evento__titulo"><a href="https://santana27.com/evento/bengo-etxepe/">BENGO + ETXEPE</a></h4>
      <p class="s27-evento__fecha-texto">Sábado 2 de enero de 2027</p>
      <p class="s27-evento__datos">Sala Gold · Apertura: 20:00 h · Concierto: 20:30 h · Anticipada: 15€ (+ gastos)</p>
    </li>
    <li class="s27-evento">
      <h4 class="s27-evento__titulo"><a href="https://santana27.com/evento/pwe/">PWE: Urtemuga 3 – Pro Wrestling Euskadi</a></h4>
      <p class="s27-evento__fecha-texto">Domingo 3 de enero de 2027</p>
      <p class="s27-evento__datos">Sala Gold · 18:00 h · 12€</p>
    </li>
  </ul>`;

  const s27Res = parseSantana27Html(s27Html, now);
  assert.equal(s27Res.events.length, 1);
  assert.equal(s27Res.events[0].venueId, 'v-santana-27');
  assert.equal(s27Res.events[0].startsAt.slice(0, 16), '2027-01-02T20:30');
  assert.equal(s27Res.events[0].priceLabel, '15 €');
  assert.equal(s27Res.events[0].lineup.length, 2);

  // 3. Last Tour HTML (keeps Bilbao/Madrid music, drops Bogotá and comedy)
  const ltHtml = `
    <article class="list-item-event" data-city="bilbao" data-city-text="Bilbao">
      <img src="https://lasttour.org/barry.jpg" />
      <header><h2 class="name"><a href="https://lasttour.org/es/agenda/barry-b/">BARRY B</a></h2></header>
      <div class="event-info"><span class="date">jueves 28 de enero 2027</span><span class="city">Bilbao</span><span class="venue">Santana 27</span></div>
      <div class="event-actions"><a class="button" href="https://feverup.com/m/796802" class="purchase_url">Tickets</a></div>
    </article>
    <article class="list-item-event" data-city="madrid" data-city-text="Madrid">
      <header><h2 class="name">CAROLINA</h2><h2 class="name">DURANTE</h2></header>
      <div class="event-info"><span class="date">viernes 8 de enero 2027</span><span class="city">Madrid</span><span class="venue">Movistar Arena</span></div>
    </article>
    <article class="list-item-event" data-city="bogota" data-city-text="Bogotá">
      <header><h2 class="name">OTRA BANDA</h2></header>
      <div class="event-info"><span class="date">viernes 15 de enero 2027</span><span class="city">Bogotá</span><span class="venue">Teatro</span></div>
    </article>
    <article class="list-item-event" data-city="bilbao" data-city-text="Bilbao">
      <header><h2 class="name">PABLO IBARBURU &amp; SERGIO BEZOS</h2></header>
      <div class="event-info"><span class="date">viernes 22 de enero 2027</span><span class="city">Bilbao</span><span class="venue">Sala BBK</span></div>
    </article>
  `;

  const ltRes = parseLastTourAgendaHtml(ltHtml, now);
  assert.equal(ltRes.events.length, 2);
  assert.equal(ltRes.events[0].venueId, 'v-santana-27');
  assert.equal(ltRes.events[0].url, 'https://feverup.com/m/796802');
  assert.equal(ltRes.events[1].title, 'Carolina Durante');
  assert.equal(ltRes.events[1].municipality, 'Madrid');

  // 4. Dabadaba Donostia JSON-LD ItemList
  const dabHtml = `<script type="application/ld+json" data-dabadaba-event-schema="1">
    {"@context":"https://schema.org","@type":"ItemList","itemListElement":[
      {"@type":"ListItem","position":1,"item":{
        "@type":"Event",
        "name":"Grezian + Mikel Antero",
        "url":"https://dabadabass.com/event/grezian-5385",
        "startDate":"2027-01-18T20:30:00+01:00",
        "description":"Precio: 12€ anticipada",
        "performer":[{"name":"Grezian"},{"name":"Mikel Antero"}],
        "image":"https://dabadabass.com/img.jpg"
      }}
    ]}
  </script>`;
  const dabRes = parseDabadabaEventsHtml(dabHtml, now);
  assert.equal(dabRes.events.length, 1);
  assert.equal(dabRes.events[0].venueId, 'v-dabadaba');
  assert.equal(dabRes.events[0].lineup.length, 2);
  assert.equal(dabRes.events[0].priceLabel, '12 €');

  // 5. Primavera Tours embedded JSON
  const ptHtml = `window.__STATE__={"toursFeed":{"tours":[
    {"eventPageSlug":"balthvs-2027","artist":{"en":"BALTHVS","es":""},"image":{"en":"https://assets.primaverasound.com/b.jpg"},"genres":["indie","electronic"],"dates":[
      {"date":"2027-01-20","city":"Madrid","venue":"Sala Villanos","state":"onSale","price":24,"currency":"EUR","posLink":"https://notikumi.com/balthvs"},
      {"date":"2027-01-22","city":"Barcelona","venue":"La (2) de Apolo","state":"soldOut","price":24,"currency":"EUR","posLink":null}
    ]}
  ]}}`;
  const ptRes = parsePrimaveraToursHtml(ptHtml, now);
  assert.equal(ptRes.events.length, 2);
  assert.equal(ptRes.events[0].priceLabel, '24 €');
  assert.equal(ptRes.events[0].url, 'https://notikumi.com/balthvs');
  assert.equal(ptRes.events[1].soldOut, true);
  assert.deepEqual(ptRes.events[0].inferredTags, ['indie', 'electronic']);
});

test('Festivals watchlist mapper & dedupe drop placeholder festival title when real lineup exists, and extractJsonFromText handles fenced JSON', () => {
  assert.deepEqual(
    extractJsonFromText('Here is the result:\n```json\n{"confirmed": true, "lineup": ["Four Tet"]}\n```'),
    { confirmed: true, lineup: ['Four Tet'] }
  );

  const wl = mapWatchlistFestivalsToEvents(
    [
      {
        id: 'fest-dekmantel',
        name: 'Dekmantel Festival',
        city: 'Ámsterdam',
        country: 'Países Bajos',
        venueId: 'v-amsterdamse-bos',
        venueName: 'Amsterdamse Bos',
        lat: 52.3136,
        lng: 4.8303,
        officialUrl: 'https://dekmantelfestival.com',
        defaultTags: ['electronic', 'techno', 'house'],
        editionYear: 2027,
        startDate: '2027-07-30',
        endDate: '2027-08-01',
        lineup: ['Four Tet', 'Ben UFO', 'Avalon Emerson'],
        priceLabel: '215 €',
      },
      {
        id: 'fest-sonar-barcelona',
        name: 'Sónar Barcelona',
        city: 'Barcelona',
        country: 'España',
        venueName: 'Fira Montjuïc',
        lat: 41.3728,
        lng: 2.1516,
        officialUrl: 'https://sonar.es',
        defaultTags: ['electronic', 'techno'],
        startDate: '2027-06-17',
        endDate: '2027-06-19',
        lineup: [],
      },
    ],
    new Date('2026-12-27T10:00:00Z')
  );
  assert.equal(wl.events.length, 2);

  // Dedupe: Skiddle "Sonar Festival" + Watchlist "Sónar Barcelona" -> merges into 1 festival keeping real lineup
  const skiddleSonar: Event = {
    id: 'sk-sonar-1',
    title: 'Sonar Festival',
    kind: 'festival',
    venueId: 'v-skiddle-999',
    venueName: 'Fira Gran Via',
    municipality: 'Barcelona',
    startsAt: '2027-06-17T15:00:00Z',
    endsAt: '2027-06-19T23:59:00Z',
    lineup: [
      { artistId: 'a-live-bicep', artistName: 'Bicep', role: 'headliner' },
      { artistId: 'a-live-overmono', artistName: 'Overmono', role: 'artist' },
    ],
    url: 'https://www.skiddle.com/festivals/sonar/',
    source: 'skiddle',
  };
  const deduped = deduplicateEventsWithStats([skiddleSonar, wl.events[1]]);
  assert.equal(deduped.events.length, 1);
  assert.deepEqual(
    deduped.events[0].lineup.map((l) => l.artistName),
    ['Bicep', 'Overmono']
  );
});

test('Artist enrichment combines Skiddle, iTunes, Deezer, and Gemini into persistent cache and never re-queries cached artists', async () => {
  assert.deepEqual(
    extractItunesTagsForArtist('Rufus T. Firefly', {
      results: [
        { artistId: 1, artistName: 'Rufus T. Firefly', primaryGenreName: 'Alternative' },
      ],
    }),
    ['indie']
  );
  assert.deepEqual(
    extractItunesTagsForArtist('Amaia Miranda', {
      results: [
        { artistId: 2, artistName: 'Amaia Miranda', primaryGenreName: 'Singer/Songwriter' },
      ],
    }),
    ['cantautor', 'folk']
  );
  assert.deepEqual(
    extractDeezerArtistMatch('Akauzazte', {
      data: [{ id: 777, name: 'Akauzazte' }],
    }),
    { deezerId: '777' }
  );
  assert.deepEqual(
    extractDeezerTagsFromAlbums({ data: [{ id: 1, genre_id: 106 }, { id: 2, genre_id: 152 }] }),
    ['electronic', 'rock']
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-enrich-test-'));
  const cachePath = path.join(tmpDir, 'artists-cache.json');
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'TEST_KEY_FOR_MOCK';

  let fetchCount = 0;
  try {
    globalThis.fetch = (async (input) => {
      fetchCount += 1;
      const url = String(input);
      if (url.includes('itunes.apple.com')) {
        if (url.includes('Rufus')) {
          return new Response(
            JSON.stringify({
              results: [{ artistId: 10, artistName: 'Rufus T. Firefly', primaryGenreName: 'Alternative' }],
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ results: [] }), { status: 200 });
      }
      if (url.includes('api.deezer.com/search/artist')) {
        if (url.includes('Rufus')) {
          return new Response(
            JSON.stringify({ data: [{ id: 501, name: 'Rufus T. Firefly' }] }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      if (url.includes('api.deezer.com/artist/501/albums')) {
        return new Response(JSON.stringify({ data: [{ id: 1, genre_id: 152 }] }), { status: 200 });
      }
      if (url.includes('generativelanguage.googleapis.com')) {
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        artists: [
                          { name: 'Akauzazte', tags: ['post-punk', 'experimental', 'euskal-scene'] },
                          { name: 'Abborn', tags: ['tributo', 'pop'] },
                        ],
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response('{}', { status: 404 });
    }) as typeof fetch;

    const samplePayload: EventsFeedPayload = {
      schemaVersion: 1,
      generatedAt: '2027-01-01T00:00:00Z',
      sources: ['kulturklik', 'skiddle'],
      venues: [
        {
          id: 'v-kafe-antzokia',
          name: 'Kafe Antzokia',
          city: 'Bilbao',
          country: 'España',
          lat: 43.2646,
          lng: -2.9277,
          followed: true,
        },
      ],
      artists: [
        {
          id: 'a-live-rufus',
          name: 'Rufus T. Firefly',
          status: 'neutral',
          source: 'manual',
          tags: [],
        },
        {
          id: 'a-live-akauzazte',
          name: 'Akauzazte',
          status: 'neutral',
          source: 'manual',
          tags: [],
        },
        {
          id: 'a-live-abborn',
          name: 'Abborn',
          status: 'neutral',
          source: 'manual',
          tags: [],
        },
        {
          id: 'a-live-sota',
          name: 'Sota',
          status: 'neutral',
          source: 'manual',
          tags: ['drum-and-bass', 'electronic'],
          externalIds: { spotifyId: '78UYwUXnotbqcp2NTxjujP' },
        },
      ],
      events: [
        {
          id: 'kk-1',
          title: 'Rufus T. Firefly',
          kind: 'concert',
          venueId: 'v-kafe-antzokia',
          startsAt: '2027-02-01T21:00:00+01:00',
          lineup: [{ artistId: 'a-live-rufus', artistName: 'Rufus T. Firefly' }],
          source: 'kulturklik',
          municipality: 'Bilbao',
        },
        {
          id: 'kk-2',
          title: 'Akauzazte',
          kind: 'concert',
          venueId: 'v-kafe-antzokia',
          startsAt: '2027-02-02T21:00:00+01:00',
          lineup: [{ artistId: 'a-live-akauzazte', artistName: 'Akauzazte' }],
          source: 'kulturklik',
          municipality: 'Bilbao',
        },
        {
          id: 'kk-3',
          title: 'Abborn',
          kind: 'concert',
          venueId: 'v-kafe-antzokia',
          startsAt: '2027-02-03T21:00:00+01:00',
          lineup: [{ artistId: 'a-live-abborn', artistName: 'Abborn' }],
          source: 'kulturklik',
          municipality: 'Bilbao',
        },
        {
          id: 'sk-1',
          title: 'Sota',
          kind: 'concert',
          venueId: 'v-kafe-antzokia',
          startsAt: '2027-02-04T21:00:00+01:00',
          lineup: [{ artistId: 'a-live-sota', artistName: 'Sota' }],
          source: 'skiddle',
          municipality: 'Londres',
        },
      ],
    };

    // First run: enriches from Skiddle + iTunes + Deezer + Gemini and persists cache
    const first = await enrichFeedArtists(samplePayload, {
      cachePath,
      delayBetweenLookupsMs: 0,
    });
    assert.equal(first.stats.artistsWithTagsBefore, 1);
    assert.equal(first.stats.artistsWithTagsAfter, 4);
    assert.equal(first.stats.skiddleHarvested, 1);
    assert.equal(first.stats.itunesMatches, 1);
    assert.equal(first.stats.deezerMatches, 1);
    assert.equal(first.stats.geminiEnriched, 2);

    const akauzazteEvent = first.payload.events.find((e) => e.id === 'kk-2')!;
    assert.ok(akauzazteEvent.inferredTags?.includes('post-punk'));
    const abbornEvent = first.payload.events.find((e) => e.id === 'kk-3')!;
    assert.ok(abbornEvent.inferredTags?.includes('tributo'));

    // Second run against same cache: 0 external HTTP requests!
    const callsBeforeSecond = fetchCount;
    const second = await enrichFeedArtists(samplePayload, {
      cachePath,
      delayBetweenLookupsMs: 0,
    });
    assert.equal(fetchCount, callsBeforeSecond, 'Cached artists must never be re-queried');
    assert.equal(second.stats.artistsWithTagsAfter, 4);
    assert.equal(second.stats.cacheHits, 4);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('RemoteEventsRepository uses real remote feed, caches offline in storage, serves offline cache on error, and uses mock only as emergency fallback', async () => {
  const store = new Map<string, string>();
  const memoryStorage: KeyValueStorage = {
    async getItem(key) {
      return store.get(key) ?? null;
    },
    async setItem(key, value) {
      store.set(key, value);
    },
  };

  const realFeed: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2027-01-15T05:23:00Z',
    sources: ['kulturklik', 'resident_advisor'],
    venues: [
      {
        id: 'v-kafe-antzokia',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: true,
      },
    ],
    artists: [
      {
        id: 'a-live-belako',
        name: 'Belako',
        status: 'neutral',
        source: 'manual',
        tags: ['post-punk', 'euskal-scene'],
      },
    ],
    events: [
      {
        id: 'kk-real-1',
        title: 'Belako',
        kind: 'concert',
        venueId: 'v-kafe-antzokia',
        startsAt: '2027-02-20T21:30:00+01:00',
        lineup: [{ artistId: 'a-live-belako', artistName: 'Belako' }],
        source: 'kulturklik',
      },
    ],
  };

  // 1. Live remote succeeds -> serves 100% real data & populates offline storage cache
  const repoOnline = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    storage: memoryStorage,
    fetcher: async () =>
      new Response(JSON.stringify(realFeed), { status: 200 }),
  });
  const feed1 = await repoOnline.getFeed();
  assert.equal(repoOnline.getLastOrigin(), 'remote');
  assert.equal(feed1.events.length, 1);
  assert.equal(feed1.events[0].id, 'kk-real-1');
  assert.ok(!feed1.sources.includes('mock'));
  // Wait a tick for non-blocking cache write
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(store.size, 1);

  // 2. Network fails on next cold boot -> serves cached real feed (NOT mock!)
  const repoOfflineWithCache = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    storage: memoryStorage,
    fetcher: async () => {
      throw new Error('Offline');
    },
  });
  const feed2 = await repoOfflineWithCache.getFeed();
  assert.equal(repoOfflineWithCache.getLastOrigin(), 'offline_cache');
  assert.equal(feed2.events.length, 1);
  assert.equal(feed2.events[0].id, 'kk-real-1');

  // 3. Invalid remote schema -> falls back cleanly to offline cache
  const repoCorruptRemote = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    storage: memoryStorage,
    fetcher: async () =>
      new Response(JSON.stringify({ schemaVersion: 99, events: [] }), { status: 200 }),
  });
  const feed3 = await repoCorruptRemote.getFeed();
  assert.equal(repoCorruptRemote.getLastOrigin(), 'offline_cache');
  assert.equal(feed3.events[0].id, 'kk-real-1');

  // 4. Both network AND offline cache unavailable -> emergency mock fallback
  const emptyStorage: KeyValueStorage = {
    async getItem() {
      return null;
    },
    async setItem() {},
  };
  const repoEmergency = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    storage: emptyStorage,
    fetcher: async () => {
      throw new Error('Airplane mode');
    },
  });
  const feed4 = await repoEmergency.getFeed();
  assert.equal(repoEmergency.getLastOrigin(), 'emergency_mock');
  assert.ok(feed4.events.length > 0);
});

test('RemoteEventsRepository supports instant getCachedFeed and conditional ETag 304 without rewriting storage', async () => {
  const store = new Map<string, string>();
  let writeCount = 0;
  const storage: KeyValueStorage = {
    async getItem(key) {
      return store.get(key) ?? null;
    },
    async setItem(key, value) {
      writeCount += 1;
      store.set(key, value);
    },
  };

  const realFeed: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2027-01-15T05:23:00Z',
    sources: ['kulturklik'],
    venues: [
      {
        id: 'v-kafe-antzokia',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: true,
      },
    ],
    artists: [
      {
        id: 'a-live-belako',
        name: 'Belako',
        status: 'neutral',
        source: 'manual',
        tags: ['post-punk'],
      },
    ],
    events: [
      {
        id: 'kk-etag-1',
        title: 'Belako',
        kind: 'concert',
        venueId: 'v-kafe-antzokia',
        startsAt: '2027-02-20T21:30:00+01:00',
        lineup: [{ artistId: 'a-live-belako', artistName: 'Belako' }],
        source: 'kulturklik',
      },
    ],
  };

  // First boot stores payload + ETag in single key
  const repo1 = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    storage,
    fetcher: async () =>
      new Response(JSON.stringify(realFeed), {
        status: 200,
        headers: { etag: '"feed-v1"' },
      }),
  });
  await repo1.getFeed();
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(writeCount, 1);

  // Second boot hydrates instantly via getCachedFeed (0 network) and validates via If-None-Match -> 304
  let capturedIfNoneMatch: string | undefined;
  const repo2 = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    storage,
    memoryCacheTtlMs: 0,
    fetcher: async (_url, opts) => {
      capturedIfNoneMatch = opts?.headers?.['If-None-Match'];
      return new Response(null, { status: 304 });
    },
  });

  const cached = await repo2.getCachedFeed();
  assert.ok(cached);
  assert.equal(cached.events[0].id, 'kk-etag-1');

  const revalidated = await repo2.getFeed();
  assert.equal(capturedIfNoneMatch, '"feed-v1"');
  assert.equal(repo2.getLastOrigin(), 'remote');
  assert.equal(revalidated.events[0].id, 'kk-etag-1');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(writeCount, 1); // 304 did NOT rewrite the 2.4MB cache!
});

test('createFileBackedFeedCacheStore persists raw JSON to disk, validates ETag 304, and migrates legacy AsyncStorage', async () => {
  const files = new Map<string, string>();
  const legacyMap = new Map<string, string>();
  let diskWrites = 0;

  const driver: DiskFileDriver = {
    async readText(filename) {
      return files.get(filename) ?? null;
    },
    async writeTextAtomic(filename, contents) {
      diskWrites += 1;
      files.set(filename, contents);
    },
  };
  const legacyStorage: KeyValueStorage = {
    async getItem(key) {
      return legacyMap.get(key) ?? null;
    },
    async setItem(key, value) {
      legacyMap.set(key, value);
    },
    async removeItem(key) {
      legacyMap.delete(key);
    },
  };

  const sampleFeed: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2027-02-01T05:00:00Z',
    sources: ['kulturklik'],
    venues: [
      {
        id: 'v-kafe',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: false,
      },
    ],
    artists: [
      {
        id: 'a-live-belako',
        name: 'Belako',
        status: 'neutral',
        source: 'manual',
        tags: ['post-punk'],
      },
    ],
    events: [
      {
        id: 'kk-disk-1',
        title: 'Belako',
        kind: 'concert',
        venueId: 'v-kafe',
        startsAt: '2027-03-15T21:00:00+01:00',
        lineup: [{ artistId: 'a-live-belako', artistName: 'Belako' }],
        source: 'kulturklik',
      },
    ],
  };

  // 1. Pre-populate legacy AsyncStorage envelope -> first read migrates to disk and removes legacy key
  legacyMap.set(
    REMOTE_FEED_CACHE_STORAGE_KEY,
    JSON.stringify({
      fetchedAt: 1700000000000,
      etag: '"legacy-v1"',
      payload: sampleFeed,
    })
  );

  const cacheStore = createFileBackedFeedCacheStore(driver, { legacyStorage });
  const migrated = await cacheStore.read();
  assert.ok(migrated);
  assert.equal(migrated.etag, '"legacy-v1"');
  assert.equal(migrated.payload.events[0].id, 'kk-disk-1');

  await new Promise((r) => setTimeout(r, 15));
  assert.equal(legacyMap.has(REMOTE_FEED_CACHE_STORAGE_KEY), false);
  assert.ok(files.has(REMOTE_FEED_DISK_PAYLOAD_FILENAME));
  assert.ok(files.has(REMOTE_FEED_DISK_META_FILENAME));
  const writesAfterMigration = diskWrites;

  // 2. Subsequent RemoteEventsRepository boot reads directly from disk and sends If-None-Match
  let receivedEtag: string | undefined;
  const repo = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    cacheStore,
    memoryCacheTtlMs: 0,
    fetcher: async (_url, opts) => {
      receivedEtag = opts?.headers?.['If-None-Match'];
      return new Response(null, { status: 304 });
    },
  });

  const instant = await repo.getCachedFeed();
  assert.ok(instant);
  assert.equal(instant.events[0].id, 'kk-disk-1');

  const validated = await repo.getFeed();
  assert.equal(receivedEtag, '"legacy-v1"');
  assert.equal(validated.events[0].id, 'kk-disk-1');
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(diskWrites, writesAfterMigration);
});

test('multi-day single-artist residencies (e.g. Olaia Inziarte 2 nights) are classified as concert, not festival', () => {
  const fixedNow = new Date('2026-12-27T10:00:00Z');
  const rawItems: RawKulturklikEvent[] = [
    {
      id: '2026052705064847',
      type: 1,
      nameEs: 'Olaia Inziarte',
      startDate: '2026-12-27T00:00:00Z',
      endDate: '2026-12-28T00:00:00Z',
      openingHoursEs: '19:00',
      municipalityEs: 'Donostia',
      establishmentEs: 'Teatro Victoria Eugenia',
    },
    {
      id: '2026061016123447',
      type: 1,
      nameEs: 'Izaro',
      startDate: '2027-02-12T00:00:00Z',
      endDate: '2027-02-13T00:00:00Z',
      openingHoursEs: '19:30',
      municipalityEs: 'Bilbao',
      establishmentEs: 'Teatro Arriaga',
    },
    {
      id: '2026099999999999',
      type: 1,
      nameEs: 'Bilbao Indie Festival 2027',
      startDate: '2027-05-14T00:00:00Z',
      endDate: '2027-05-15T00:00:00Z',
      openingHoursEs: '18:00',
      municipalityEs: 'Bilbao',
      establishmentEs: 'Kobetamendi',
    },
  ];

  const mapped = mapKulturklikItems(rawItems, fixedNow);
  const olaia = mapped.events.find((e) => e.id === 'kk-2026052705064847');
  const izaro = mapped.events.find((e) => e.id === 'kk-2026061016123447');
  const realFest = mapped.events.find((e) => e.id === 'kk-2026099999999999');

  assert.ok(olaia);
  assert.equal(olaia.kind, 'concert');
  assert.ok(olaia.endsAt);

  assert.ok(izaro);
  assert.equal(izaro.kind, 'concert');

  assert.ok(realFest);
  assert.equal(realFest.kind, 'festival');
});

test('inferEventTags does not misclassify Peiremans + (member Txiki / ambiente familiar) as infantil', () => {
  const peiremansTags = inferEventTags({
    title: 'Peiremans +',
    description:
      'Gorka Urbizu, Imanol Ubeda, Txiki y Marino Goñi vuelven con su power pop en un ambiente familiar y formato txiki.',
    venueName: 'Kafe Antzokia',
  });
  assert.ok(!peiremansTags.includes('infantil'));
  assert.ok(peiremansTags.includes('pop'));

  const kidsRockTags = inferEventTags({
    title: 'Rock en familia: Descubriendo a Extremoduro',
    description: 'Concierto infantil para disfrutar con niños.',
  });
  assert.ok(kidsRockTags.includes('infantil'));
  assert.ok(kidsRockTags.includes('rock'));

  const basqueKidsTags = inferEventTags({
    title: 'Ene Kantak',
    description: 'Ikuskizuna haurrentzat eta txikientzat.',
  });
  assert.ok(basqueKidsTags.includes('infantil'));
});

test('dedupe absorbs standalone festival slots (Pixies @ BBK Live, Wilco/Barrrk @ Azkena) while keeping other cities (Sevilla) and regular venues (Sala BBK) separate', () => {
  const bbkFest: Event = {
    id: 'sk-42801453',
    title: 'Bilbao BBK Live',
    kind: 'festival',
    venueId: 'v-kobetamendi',
    venueName: 'Kobetamendi',
    municipality: 'Bilbao',
    venueLat: 43.2591,
    venueLng: -2.9639,
    startsAt: '2027-07-08T11:00:00+00:00',
    endsAt: '2027-07-10T23:59:00Z',
    lineup: [
      { artistId: 'a-live-teddy-swims', artistName: 'Teddy Swims', role: 'headliner' },
      { artistId: 'a-live-pixies', artistName: 'Pixies', role: 'artist' },
    ],
    url: 'https://www.skiddle.com/festivals/bilbao-bbk-live/',
    source: 'skiddle',
  };

  const lastTourBbkPixies: Event = {
    id: 'vn-lasttour-2027-07-08-bilbao-pixies',
    title: 'Pixies',
    kind: 'concert',
    venueId: 'v-live-bilbao-bbk-live-bilbao',
    venueName: 'Bilbao BBK Live',
    municipality: 'Bilbao',
    venueLat: 43.263,
    venueLng: -2.935,
    startsAt: '2027-07-08T21:00:00+02:00',
    lineup: [{ artistId: 'a-live-pixies', artistName: 'Pixies', role: 'headliner' }],
    url: 'https://feverup.com/m/683042',
    source: 'venues_json',
  };

  const lastTourSevillaPixies: Event = {
    id: 'vn-lasttour-2027-07-08-sevilla-pixies',
    title: 'Pixies',
    kind: 'concert',
    venueId: 'v-live-iconica-occident-sevilla-fest-sevilla',
    venueName: 'Icónica Occident Sevilla Fest',
    municipality: 'Sevilla',
    venueLat: 37.3891,
    venueLng: -5.9845,
    startsAt: '2027-07-08T21:00:00+02:00',
    lineup: [{ artistId: 'a-live-pixies', artistName: 'Pixies', role: 'headliner' }],
    url: 'https://iconicafest.com/pixies',
    source: 'venues_json',
  };

  const salaBbkConcert: Event = {
    id: 'kk-sala-bbk-same-day',
    title: 'Local Band',
    kind: 'concert',
    venueId: 'v-sala-bbk',
    venueName: 'Sala BBK',
    municipality: 'Bilbao',
    venueLat: 43.2621,
    venueLng: -2.9317,
    startsAt: '2027-07-08T20:30:00+02:00',
    lineup: [{ artistId: 'a-live-local-band', artistName: 'Local Band', role: 'headliner' }],
    source: 'kulturklik',
  };

  const azkenaFest: Event = {
    id: 'sk-43194364',
    title: 'Azkena Rock Festival',
    kind: 'festival',
    venueId: 'v-live-mendizabala-vitoria-gasteiz',
    venueName: 'Mendizabala',
    municipality: 'Vitoria-Gasteiz',
    venueLat: 42.8384,
    venueLng: -2.6852,
    startsAt: '2027-06-17T14:00:00+00:00',
    endsAt: '2027-06-19T23:59:00Z',
    lineup: [{ artistId: 'a-live-wilco', artistName: 'Wilco', role: 'headliner' }],
    url: 'https://www.skiddle.com/festivals/azkena/',
    source: 'skiddle',
  };

  const lastTourAzkenaWilcoDay2: Event = {
    id: 'vn-lasttour-2027-06-18-vitoria-gasteiz-wilco',
    title: 'Wilco',
    kind: 'concert',
    venueId: 'v-live-azkena-rock-festival-vitoria-gasteiz',
    venueName: 'Azkena Rock Festival',
    municipality: 'Vitoria-Gasteiz',
    venueLat: 42.8467,
    venueLng: -2.6716,
    startsAt: '2027-06-18T21:00:00+02:00',
    lineup: [{ artistId: 'a-live-wilco', artistName: 'Wilco', role: 'headliner' }],
    url: 'https://feverup.com/m/665023',
    source: 'venues_json',
  };

  const lastTourAzkenaBarrrk: Event = {
    id: 'vn-lasttour-2027-06-17-vitoria-gasteiz-barrrk',
    title: 'Barrrk',
    kind: 'concert',
    venueId: 'v-live-azkena-rock-festival-vitoria-gasteiz',
    venueName: 'Azkena Rock Festival',
    municipality: 'Vitoria-Gasteiz',
    venueLat: 42.8467,
    venueLng: -2.6716,
    startsAt: '2027-06-17T21:00:00+02:00',
    lineup: [{ artistId: 'a-live-barrrk', artistName: 'Barrrk', role: 'headliner' }],
    url: 'https://azkenarockfestival.com/tickets/',
    source: 'venues_json',
  };

  const res = deduplicateEventsWithStats([
    lastTourBbkPixies,
    bbkFest,
    lastTourSevillaPixies,
    salaBbkConcert,
    lastTourAzkenaWilcoDay2,
    lastTourAzkenaBarrrk,
    azkenaFest,
  ]);

  assert.equal(res.events.length, 4);
  const keptBbk = res.events.find((e) => e.id === 'sk-42801453');
  assert.ok(keptBbk);
  assert.equal(keptBbk.title, 'Bilbao BBK Live');
  assert.equal(keptBbk.venueId, 'v-kobetamendi');
  assert.equal(keptBbk.url, 'https://www.skiddle.com/festivals/bilbao-bbk-live/');
  assert.equal(
    res.events.some((e) => e.id === 'vn-lasttour-2027-07-08-bilbao-pixies'),
    false
  );
  // Sevilla Pixies concert and Sala BBK unrelated concert must stay intact
  assert.ok(res.events.some((e) => e.id === 'vn-lasttour-2027-07-08-sevilla-pixies'));
  assert.ok(res.events.some((e) => e.id === 'kk-sala-bbk-same-day'));

  // Azkena Rock Festival absorbed both Day 1 Barrrk (enriching lineup!) and Day 2 Wilco
  const keptAzkena = res.events.find((e) => e.id === 'sk-43194364');
  assert.ok(keptAzkena);
  assert.equal(keptAzkena.title, 'Azkena Rock Festival');
  assert.deepEqual(
    keptAzkena.lineup.map((l) => l.artistName),
    ['Wilco', 'Barrrk']
  );
});

test('dedupe handles midnight rollover across sources, multi-pass transitive merges, and filters cancelled Kulturklik events', () => {
  // 1. Midnight rollover: RA 23:59Z on Jan 8 vs Dabadaba 00:34+01:00 on Jan 9
  const raLateNight: Event = {
    id: 'ra-2615721',
    title: 'RAK$ Club: Dn.Aire + Perko + Katana',
    kind: 'club',
    venueId: 'v-dabadaba',
    venueName: 'Dabadaba',
    municipality: 'Donostia',
    startsAt: '2027-01-08T23:59:00Z',
    lineup: [{ artistId: 'a-live-perko', artistName: 'Perko', role: 'headliner' }],
    source: 'resident_advisor',
  };
  const dabadabaAfterMidnight: Event = {
    id: 'vn-dabadaba-2027-01-09-rak-club',
    title: 'RAK$ Club: Dn.Aire + Perko + Katana',
    kind: 'club',
    venueId: 'v-dabadaba',
    venueName: 'Dabadaba',
    municipality: 'Donostia',
    startsAt: '2027-01-09T00:34:00+01:00',
    lineup: [{ artistId: 'a-live-perko', artistName: 'Perko', role: 'headliner' }],
    source: 'venues_json',
  };
  const midnightRes = deduplicateEventsWithStats([raLateNight, dabadabaAfterMidnight]);
  assert.equal(midnightRes.events.length, 1);

  // 2. Transitive 3-way merge: Santana27 ("Acero | Antología...") + Ultrasonicos ("Acero") + Kulturklik ("De Acero")
  const santanaRaw: Event = {
    id: 'vn-santana-acero',
    title: 'Acero | Antología de Robe Extremoduro',
    kind: 'concert',
    venueId: 'v-santana-27',
    venueName: 'Santana 27',
    municipality: 'Bilbao',
    startsAt: '2027-01-16T20:30:00+01:00',
    lineup: [
      {
        artistId: 'a-live-acero-antologia',
        artistName: 'Acero | Antología de Robe Extremoduro',
        role: 'headliner',
      },
    ],
    source: 'venues_json',
  };
  const kkDeAcero: Event = {
    id: 'kk-de-acero',
    title: 'De Acero',
    kind: 'concert',
    venueId: 'v-santana-27',
    venueName: 'Santana 27',
    municipality: 'Bilbao',
    startsAt: '2027-01-16T20:30:00+01:00',
    lineup: [{ artistId: 'a-live-de-acero', artistName: 'De Acero', role: 'headliner' }],
    source: 'kulturklik',
  };
  const usAcero: Event = {
    id: 'us-acero',
    title: 'Acero',
    kind: 'concert',
    venueId: 'v-santana-27',
    venueName: 'Santana 27',
    municipality: 'Bilbao',
    startsAt: '2027-01-16T20:30:00+01:00',
    lineup: [{ artistId: 'a-live-acero', artistName: 'Acero', role: 'headliner' }],
    source: 'ultrasonicos',
  };
  const transitiveRes = deduplicateEventsWithStats([santanaRaw, kkDeAcero, usAcero]);
  assert.equal(transitiveRes.events.length, 1);

  // 3. Cancelled / suspended Kulturklik items are dropped
  const kkMapped = mapKulturklikItems(
    [
      {
        id: '2026092514121209',
        type: 1,
        nameEs: '(suspendido) LA FRONTERA + LOS MISTERIOS',
        startDate: '2027-01-09T00:00:00Z',
        openingHoursEs: '21:30',
        municipalityEs: 'Vitoria-Gasteiz',
        establishmentEs: 'Helldorado',
      },
      {
        id: '2026102609313282',
        type: 1,
        nameEs: 'Sex Museum + Los Misterios',
        startDate: '2027-01-09T00:00:00Z',
        openingHoursEs: '21:30',
        municipalityEs: 'Vitoria-Gasteiz',
        establishmentEs: 'Helldorado',
      },
    ],
    new Date('2026-12-28T10:00:00Z')
  );
  assert.equal(kkMapped.events.length, 1);
  assert.equal(kkMapped.events[0].id, 'kk-2026102609313282');
});

test('artist canonicalization merges spelling typos & formatting variants while protecting distinct artists', () => {
  // Tier 1 deterministic keys
  assert.equal(canonicalArtistKey("2 Many DJ's"), canonicalArtistKey('2manydjs'));
  assert.equal(canonicalArtistKey('Fontaines D.C.'), canonicalArtistKey('Fontaines DC'));
  assert.equal(canonicalArtistKey('Fito & Fitipaldis'), canonicalArtistKey('Fito y Fitipaldis'));
  assert.equal(
    canonicalArtistKey('Florence + The Machine'),
    canonicalArtistKey('Florence and the Machine')
  );
  assert.equal(canonicalArtistKey('Julian Anthony (DJ)'), canonicalArtistKey('Julian Anthony'));
  assert.equal(canonicalArtistKey('Bicep Live'), canonicalArtistKey('Bicep'));
  assert.equal(canonicalArtistKey('Modeselektor live'), canonicalArtistKey('Modeselektor'));
  // Short ambiguous names stay distinct
  assert.notEqual(canonicalArtistKey('KI/KI'), canonicalArtistKey('Kiki'));
  assert.notEqual(canonicalArtistKey('M.o.E'), canonicalArtistKey('moe.'));
  assert.notEqual(canonicalArtistKey('DJ S'), canonicalArtistKey('DJs'));

  // Tier 2 high-precision spelling typos
  assert.equal(areArtistNamesTypoVariants('Red Hot Chili Peppers', 'Red Hot Chilli Peppers'), true);
  assert.equal(areArtistNamesTypoVariants('The Smashing Pumpkins', 'The Smashing Pumkpins'), true);
  assert.equal(areArtistNamesTypoVariants('Dropkick Murphys', 'Dropkick Muphys'), true);
  assert.equal(areArtistNamesTypoVariants('Chris Stussy', 'CHRIS STASSY'), true);
  assert.equal(areArtistNamesTypoVariants('Nina Kraviz', 'Nina Kravitz'), true);
  assert.equal(areArtistNamesTypoVariants('Viva Belgrado', 'Viva Blegrado'), true);
  assert.equal(areArtistNamesTypoVariants('The Black Eyed Peas', 'The Black Eyes Peas'), true);

  // Distinct real artists must NEVER be falsely merged
  assert.equal(areArtistNamesTypoVariants('Moodymanc', 'Moodymann'), false);
  assert.equal(areArtistNamesTypoVariants('Miguel Campbell', 'Miguel Campello'), false);
  assert.equal(areArtistNamesTypoVariants('Patrick Watson', 'Patrick Mason'), false);
  assert.equal(areArtistNamesTypoVariants('Clouds', 'Cloudy'), false);
  assert.equal(areArtistNamesTypoVariants('Stella K', 'Stella Z'), false);
  assert.equal(areArtistNamesTypoVariants('Supergloss', 'Supergrass'), false);

  // Cluster picks canonical display name (frequent spelling / clean mixed case)
  const canon = buildArtistCanonicalMap([
    { name: 'Red Hot Chili Peppers', weight: 4 },
    { name: 'Red Hot Chilli Peppers', weight: 1 },
    { name: 'CHRIS STASSY', weight: 1 },
    { name: 'Chris Stussy', weight: 1 },
    { name: 'Moodymanc', weight: 1 },
    { name: 'Moodymann', weight: 1 },
  ]);
  const chiliKey = canon.keyToCanonicalKey.get(canonicalArtistKey('Red Hot Chilli Peppers'))!;
  assert.equal(canon.canonicalNameByKey.get(chiliKey), 'Red Hot Chili Peppers');
  const stussyKey = canon.keyToCanonicalKey.get(canonicalArtistKey('CHRIS STASSY'))!;
  assert.equal(canon.canonicalNameByKey.get(stussyKey), 'Chris Stussy');
  assert.notEqual(
    canon.keyToCanonicalKey.get(canonicalArtistKey('Moodymanc')),
    canon.keyToCanonicalKey.get(canonicalArtistKey('Moodymann'))
  );
});

test('Skiddle festivals do not pollute individual artists with aggregate festival genres', () => {
  const mapped = mapSkiddleEvents(
    [
      {
        id: '42801453',
        EventCode: 'FEST',
        eventname: 'Bilbao BBK Live',
        startdate: '2027-07-08T11:00:00+00:00',
        enddate: '2027-07-10T23:59:00+00:00',
        link: 'https://www.skiddle.com/festivals/bilbao-bbk-live/',
        venue: {
          id: '100',
          name: 'Kobetamendi',
          town: 'Bilbao',
          country: 'ES',
          latitude: 43.2591,
          longitude: -2.9639,
        },
        genres: [
          { genreid: 1, name: 'House' },
          { genreid: 2, name: 'Rock' },
          { genreid: 3, name: 'Pop' },
          { genreid: 4, name: 'Rap' },
        ],
        artists: [
          { artistid: 1, name: 'Pixies', spotifyartisturl: 'https://open.spotify.com/artist/6zvul52xwTWzilBZl6BUbT' },
          { artistid: 2, name: 'Amelie Lens' },
          { artistid: 3, name: 'The XX' },
        ],
      },
    ],
    new Date('2026-12-28T10:00:00Z')
  );

  const fest = mapped.events[0];
  assert.equal(fest.kind, 'festival');
  assert.ok(fest.inferredTags?.includes('house'));

  const pixies = mapped.artists?.find((a) => a.name === 'Pixies');
  assert.ok(pixies);
  assert.deepEqual(pixies.tags, [], 'Festival aggregate tags must not be stamped onto Pixies');
  assert.equal(pixies.externalIds?.spotifyId, '6zvul52xwTWzilBZl6BUbT');
});

test('applyPreviousFeedFallback preserves upcoming Skiddle and venues_json sub-source events when CI skips or gets WAF-blocked', () => {
  const previousPayload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T08:00:00Z',
    sources: ['skiddle', 'venues_json', 'gemini_search'],
    venues: [
      {
        id: 'v-kobetamendi',
        name: 'Kobetamendi',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2591,
        lng: -2.9639,
        followed: false,
      },
      {
        id: 'v-live-iconica-sevilla',
        name: 'Icónica Occident Sevilla Fest',
        city: 'Sevilla',
        country: 'España',
        lat: 37.3891,
        lng: -5.9845,
        followed: false,
      },
      {
        id: 'v-dabadaba',
        name: 'Dabadaba',
        city: 'Donostia',
        country: 'España',
        lat: 43.3186,
        lng: -1.9756,
        followed: false,
      },
    ],
    artists: [
      { id: 'a-live-pixies', name: 'Pixies', status: 'neutral', source: 'manual', tags: ['rock'] },
      { id: 'a-live-bonobo', name: 'Bonobo', status: 'neutral', source: 'manual', tags: ['electronic'] },
      { id: 'a-live-old-dabadaba', name: 'Old Dabadaba Act', status: 'neutral', source: 'manual', tags: [] },
    ],
    events: [
      {
        id: 'sk-42801453',
        title: 'Bilbao BBK Live',
        kind: 'festival',
        venueId: 'v-kobetamendi',
        venueName: 'Kobetamendi',
        municipality: 'Bilbao',
        startsAt: '2027-07-08T11:00:00+00:00',
        endsAt: '2027-07-10T23:59:00Z',
        lineup: [
          { artistId: 'a-live-bonobo', artistName: 'Bonobo', role: 'headliner' },
          { artistId: 'a-live-pixies', artistName: 'Pixies', role: 'artist' },
        ],
        url: 'https://www.skiddle.com/festivals/bilbao-bbk-live/',
        source: 'skiddle',
      },
      {
        id: 'vn-lasttour-2027-07-08-sevilla-pixies',
        title: 'Pixies',
        kind: 'concert',
        venueId: 'v-live-iconica-sevilla',
        venueName: 'Icónica Occident Sevilla Fest',
        municipality: 'Sevilla',
        startsAt: '2027-07-08T21:00:00+02:00',
        lineup: [{ artistId: 'a-live-pixies', artistName: 'Pixies', role: 'headliner' }],
        url: 'https://iconicafest.com/pixies',
        source: 'venues_json',
      },
      {
        id: 'vn-dabadaba-2027-01-20-old',
        title: 'Old Dabadaba Act',
        kind: 'concert',
        venueId: 'v-dabadaba',
        venueName: 'Dabadaba',
        municipality: 'Donostia',
        startsAt: '2027-01-20T21:00:00+01:00',
        lineup: [{ artistId: 'a-live-old-dabadaba', artistName: 'Old Dabadaba Act', role: 'headliner' }],
        source: 'venues_json',
      },
      {
        id: 'sk-past-999',
        title: 'Past Skiddle Gig',
        kind: 'concert',
        venueId: 'v-kobetamendi',
        startsAt: '2026-12-01T20:00:00Z',
        lineup: [{ artistId: 'a-live-bonobo', artistName: 'Bonobo', role: 'headliner' }],
        source: 'skiddle',
      },
    ],
  };

  // Fresh CI run: Skiddle was skipped (absent), Last Tour returned 0, Dabadaba succeeded, Watchlist has empty-lineup BBK Live
  const freshSnapshots = [
    {
      sourceId: 'venues_json' as const,
      events: [
        {
          id: 'vn-dabadaba-2027-01-25-fresh',
          title: 'Fresh Dabadaba Act',
          kind: 'concert' as const,
          venueId: 'v-dabadaba',
          venueName: 'Dabadaba',
          municipality: 'Donostia',
          startsAt: '2027-01-25T21:00:00+01:00',
          lineup: [{ artistId: 'a-live-fresh', artistName: 'Fresh Dabadaba Act', role: 'headliner' as const }],
          source: 'venues_json' as const,
        },
      ],
      venues: [previousPayload.venues[2]],
      artists: [],
    },
    {
      sourceId: 'gemini_search' as const,
      events: [
        {
          id: 'wl-fest-bilbao-bbk-live-2027',
          title: 'Bilbao BBK Live',
          kind: 'festival' as const,
          venueId: 'v-kobetamendi',
          venueName: 'Kobetamendi',
          municipality: 'Bilbao',
          startsAt: '2027-07-08T14:00:00Z',
          endsAt: '2027-07-10T23:59:00Z',
          lineup: [{ artistId: 'a-live-bilbao-bbk-live', artistName: 'Bilbao BBK Live', role: 'headliner' as const }],
          source: 'gemini_search' as const,
        },
      ],
      venues: [previousPayload.venues[0]],
      artists: [],
    },
  ];

  const now = new Date('2026-12-28T12:00:00Z');
  const fallback = applyPreviousFeedFallback({
    freshSnapshots,
    previousPayload,
    now,
  });

  assert.equal(fallback.preservedByKey['skiddle'], 1);
  assert.equal(fallback.preservedByKey['venues_json:vn-lasttour-'], 1);
  // Dabadaba succeeded fresh, so old Dabadaba event must NOT be carried over
  assert.equal(fallback.preservedByKey['venues_json:vn-dabadaba-'], undefined);

  const assembled = assembleEventsFeed(fallback.snapshots, { now });
  const bbk = assembled.payload.events.find((e) => e.title === 'Bilbao BBK Live');
  assert.ok(bbk);
  assert.deepEqual(
    bbk.lineup.map((l) => l.artistName),
    ['Bonobo', 'Pixies'],
    'BBK Live keeps real Skiddle lineup instead of falling back to placeholder'
  );
  assert.ok(
    assembled.payload.events.some((e) => e.id === 'vn-lasttour-2027-07-08-sevilla-pixies'),
    'Last Tour Sevilla Pixies concert is preserved when Last Tour is WAF-blocked on CI'
  );
  assert.equal(
    assembled.payload.events.some((e) => e.id === 'sk-past-999'),
    false,
    'Past events from previous feed are never preserved'
  );
  assert.equal(
    assembled.payload.events.some((e) => e.id === 'vn-dabadaba-2027-01-20-old'),
    false
  );
});

test('applyPreviousFeedFallback preserves ultrasonicos on 429 and protects against >65% partial outages', () => {
  const mkEvent = (id: string, source: Event['source']): Event => ({
    id,
    title: `Show ${id}`,
    kind: 'concert',
    venueId: 'v-kafe-antzokia',
    venueName: 'Kafe Antzokia',
    municipality: 'Bilbao',
    startsAt: '2027-02-15T21:00:00+01:00',
    lineup: [{ artistId: `a-${id}`, artistName: `Artist ${id}`, role: 'headliner' }],
    source,
  });

  const prevKkEvents = Array.from({ length: 30 }, (_, i) =>
    mkEvent(`kk-${i}`, 'kulturklik')
  );
  const prevUsEvents = [mkEvent('us-1', 'ultrasonicos'), mkEvent('us-2', 'ultrasonicos')];
  const previousPayload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T08:00:00Z',
    sources: ['kulturklik', 'ultrasonicos'],
    venues: [
      {
        id: 'v-kafe-antzokia',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: false,
      },
    ],
    artists: [],
    events: [...prevKkEvents, ...prevUsEvents],
  };

  // Fresh run: ultrasonicos absent (HTTP 429 error), kulturklik severely truncated (5 of 30)
  const fallback = applyPreviousFeedFallback({
    freshSnapshots: [
      {
        sourceId: 'kulturklik',
        events: prevKkEvents.slice(0, 5),
        venues: previousPayload.venues,
        artists: [],
      },
    ],
    previousPayload,
    now: new Date('2026-12-28T12:00:00Z'),
  });

  assert.equal(fallback.preservedByKey['ultrasonicos'], 2);
  assert.equal(fallback.preservedByKey['kulturklik:partial'], 25);
});

test('enrichFeedArtists matches canonical artist variants in cache and upgrades broad-only solo event inferredTags', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-cache-'));
  const cachePath = path.join(tmpDir, 'artists-cache.json');
  fs.writeFileSync(
    cachePath,
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: '2026-12-28T10:00:00.000Z',
      artists: {
        'peiremans +': {
          name: 'Peiremans +',
          tags: ['pop', 'rock', 'euskal-scene'],
          sources: ['catalog'],
          updatedAt: '2026-12-28T10:00:00.000Z',
        },
      },
    }),
    'utf8'
  );

  const payload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T12:00:00.000Z',
    sources: ['kulturklik'],
    venues: [
      {
        id: 'v-kafe-antzokia',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: false,
      },
    ],
    artists: [
      {
        id: 'a-live-peiremans',
        name: 'Peiremans+',
        status: 'neutral',
        source: 'manual',
        tags: ['pop'],
      },
    ],
    events: [
      {
        id: 'kk-peiremans-test',
        title: 'Peiremans+',
        kind: 'concert',
        venueId: 'v-kafe-antzokia',
        startsAt: '2026-12-29T20:30:00+01:00',
        lineup: [
          {
            artistId: 'a-live-peiremans',
            artistName: 'Peiremans+',
            role: 'headliner',
          },
        ],
        source: 'kulturklik',
        inferredTags: ['pop'],
      },
    ],
  };

  try {
    const res = await enrichFeedArtists(payload, {
      cachePath,
      skipExternal: true,
    });
    assert.deepEqual(res.payload.artists[0].tags, [
      'pop',
      'rock',
      'euskal-scene',
    ]);
    assert.deepEqual(res.payload.events[0].inferredTags, [
      'pop',
      'rock',
      'euskal-scene',
    ]);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('single-day 1-2 artist tribute/generic "festival" titles are classified as concert, not festival', () => {
  const assembled = assembleEventsFeed(
    [
      {
        sourceId: 'venues_json',
        venues: [
          {
            id: 'v-kafe-antzokia',
            name: 'Kafe Antzokia',
            city: 'Bilbao',
            country: 'España',
            lat: 43.2646,
            lng: -2.9277,
            followed: false,
          },
        ],
        artists: [
          {
            id: 'a-live-masters',
            name: 'Masters Of Rock XL-Festival de Tributos',
            status: 'neutral',
            source: 'manual',
            tags: ['tributo', 'rock'],
          },
          {
            id: 'a-live-brit',
            name: 'Brit Festival by NEON COLLECTIVE',
            status: 'neutral',
            source: 'manual',
            tags: ['rock'],
          },
        ],
        events: [
          {
            id: 'vn-tribute-fest',
            title: 'Masters Of Rock XL-Festival de Tributos',
            kind: 'festival',
            venueId: 'v-kafe-antzokia',
            startsAt: '2027-04-03T21:30:00+02:00',
            lineup: [
              {
                artistId: 'a-live-masters',
                artistName: 'Masters Of Rock XL-Festival de Tributos',
                role: 'headliner',
              },
            ],
            source: 'venues_json',
          },
          {
            id: 'vn-single-day-generic-fest',
            title: 'Brit Festival by NEON COLLECTIVE',
            kind: 'festival',
            venueId: 'v-kafe-antzokia',
            startsAt: '2027-05-08T21:30:00+02:00',
            lineup: [
              {
                artistId: 'a-live-brit',
                artistName: 'Brit Festival by NEON COLLECTIVE',
                role: 'headliner',
              },
            ],
            source: 'venues_json',
          },
        ],
      },
    ],
    { now: NOW }
  );

  const masters = assembled.payload.events.find((e) => e.id === 'vn-tribute-fest');
  const brit = assembled.payload.events.find(
    (e) => e.id === 'vn-single-day-generic-fest'
  );
  assert.equal(masters?.kind, 'concert');
  assert.equal(brit?.kind, 'concert');
});

test('Deezer similarity helpers pick highest-fan homonym match and deduplicate related neighbors without self-reference', () => {
  const matched = extractDeezerArtistMatch('Fontaines D.C.', {
    data: [
      { id: 101, name: 'Fontaines D.C.', nb_fan: 12 },
      { id: 999, name: 'Fontaines D.C.', nb_fan: 280000 },
      { id: 202, name: 'Fontaines Tribute', nb_fan: 500000 },
    ],
  });
  assert.deepEqual(matched, { deezerId: '999' });

  const related = extractDeezerRelatedArtists('Fontaines D.C.', {
    data: [
      { id: 999, name: 'Fontaines D.C.' },
      { id: 1, name: 'IDLES' },
      { id: 2, name: 'Shame' },
      { id: 3, name: 'Idles' },
      { id: 4, name: 'Yard Act' },
    ],
  });
  assert.deepEqual(related, ['IDLES', 'Shame', 'Yard Act']);
});

test('dedupe merges same-venue same-time showcase title duplicates and drops placeholder festival artist', () => {
  const stageLiveVenue: Venue = {
    id: 'v-stage-live',
    name: 'Stage Live',
    city: 'Bilbao',
    country: 'España',
    lat: 43.2627,
    lng: -2.9349,
    followed: false,
  };

  const assembled = assembleEventsFeed(
    [
      {
        sourceId: 'kulturklik',
        venues: [stageLiveVenue],
        events: [
          {
            id: 'kk-grunge-placeholder',
            title: 'Festival Grunge is Not Dead 2027',
            kind: 'concert',
            venueId: 'v-stage-live',
            venueName: 'Stage Live',
            municipality: 'Bilbao',
            startsAt: '2027-01-29T19:45:00+01:00',
            priceLabel: '15 €',
            url: 'https://jfpromotickets.es/events/festival-grunge',
            lineup: [
              {
                artistId: 'a-live-festival-grunge-is-not-dead-2027',
                artistName: 'Festival Grunge is Not Dead 2027',
                role: 'headliner',
              },
            ],
            source: 'kulturklik',
          },
          {
            id: 'kk-distinct-band',
            title: 'Asier Gutierrez Quartet',
            kind: 'concert',
            venueId: 'v-stage-live',
            venueName: 'Stage Live',
            municipality: 'Bilbao',
            startsAt: '2027-01-29T19:45:00+01:00',
            lineup: [
              {
                artistId: 'a-live-asier-gutierrez-quartet',
                artistName: 'Asier Gutierrez Quartet',
                role: 'headliner',
              },
            ],
            source: 'kulturklik',
          },
        ],
      },
      {
        sourceId: 'ultrasonicos',
        venues: [stageLiveVenue],
        events: [
          {
            id: 'us-grunge-full',
            title:
              'Festival Grunge is Not Dead XXL con Radiobleach (tributo a Nirvana)+ Black Hole Jam + Foo Fakers + The Rooster Project',
            kind: 'concert',
            venueId: 'v-stage-live',
            venueName: 'Stage Live',
            municipality: 'Bilbao',
            startsAt: '2027-01-29T19:45:00+01:00',
            priceLabel: '16/20 €',
            lineup: [
              { artistId: 'a-live-black-hole-jam', artistName: 'Black Hole Jam' },
              { artistId: 'a-live-radiobleach', artistName: 'Radiobleach' },
              {
                artistId: 'a-live-the-rooster-project',
                artistName: 'The Rooster Project',
              },
              { artistId: 'a-live-foo-fakers', artistName: 'Foo Fakers' },
            ],
            source: 'ultrasonicos',
          },
        ],
      },
    ],
    { now: new Date('2027-01-01T10:00:00+01:00') }
  );

  // Grunge duplicates merge into 1 event while the distinct band at the same slot stays separate
  assert.equal(assembled.payload.events.length, 2);
  const grunge = assembled.payload.events.find((e) =>
    e.title.toLowerCase().includes('grunge')
  );
  assert.ok(grunge, 'expected merged Grunge showcase event');
  assert.equal(grunge!.lineup.length, 4);
  const lineupNames = grunge!.lineup.map((l) => l.artistName);
  assert.ok(!lineupNames.some((n) => n?.includes('Festival Grunge')));
  assert.ok(lineupNames.includes('Radiobleach'));
  assert.ok(lineupNames.includes('Black Hole Jam'));
  assert.equal(grunge!.url, 'https://jfpromotickets.es/events/festival-grunge');
});

test('dedupe merges short Basque artist names with trailing Taldea suffix at the same venue and time', () => {
  assert.equal(areArtistLabelsEquivalent('UR', 'UR Taldea'), true);
  assert.equal(areArtistLabelsEquivalent('La', 'La Banda'), false);

  const coliseoVenue: Venue = {
    id: 'v-live-teatro-coliseo-eibar',
    name: 'Teatro Coliseo',
    city: 'Eibar',
    country: 'España',
    lat: 43.184,
    lng: -2.473,
    followed: false,
  };

  const assembled = assembleEventsFeed(
    [
      {
        sourceId: 'kulturklik',
        venues: [coliseoVenue],
        events: [
          {
            id: 'kk-ur-short',
            title: 'UR',
            kind: 'concert',
            venueId: coliseoVenue.id,
            venueName: coliseoVenue.name,
            municipality: coliseoVenue.city,
            startsAt: '2027-02-19T19:00:00+01:00',
            lineup: [{ artistId: 'a-live-ur', artistName: 'UR', role: 'headliner' }],
            source: 'kulturklik',
          },
        ],
      },
      {
        sourceId: 'ultrasonicos',
        venues: [coliseoVenue],
        events: [
          {
            id: 'us-ur-taldea',
            title: 'UR Taldea',
            kind: 'concert',
            venueId: coliseoVenue.id,
            venueName: coliseoVenue.name,
            municipality: coliseoVenue.city,
            startsAt: '2027-02-19T19:00:00+01:00',
            lineup: [
              {
                artistId: 'a-live-ur-taldea',
                artistName: 'UR Taldea',
                role: 'headliner',
              },
            ],
            source: 'ultrasonicos',
          },
        ],
      },
    ],
    { now: new Date('2027-01-01T10:00:00+01:00') }
  );

  assert.equal(assembled.payload.events.length, 1);
  assert.equal(assembled.payload.events[0].lineup.length, 1);
});

test('RA v2 builds 3 time-windowed queries for European hubs and localizes cross-country destination events', () => {
  const london = DEFAULT_RA_AREAS.find((a) => a.areaId === 13)!;
  const bilbao = DEFAULT_RA_AREAS.find((a) => a.areaId === 612)!;
  const now = new Date('2026-12-29T12:00:00Z');

  const londonWindows = buildRaAreaListingQueries(london, now);
  assert.equal(londonWindows.length, 3);
  assert.ok('score' in londonWindows[0].sort);
  assert.ok('attending' in londonWindows[1].sort);
  assert.ok('attending' in londonWindows[2].sort);

  const bilbaoWindows = buildRaAreaListingQueries(bilbao, now);
  assert.equal(bilbaoWindows.length, 1);

  const mapped = mapResidentAdvisorListings(
    [
      {
        id: 'row-bicep',
        listingDate: '2027-08-01T00:00:00.000',
        event: {
          id: '2500001',
          title: 'Bicep Live on the Thames Added Date (1st August)',
          date: '2027-08-01T00:00:00.000',
          startTime: '2027-08-01T14:00:00.000',
          endTime: '2027-08-01T22:30:00.000',
          contentUrl: '/events/2500001',
          attending: 509,
          venue: {
            id: '101',
            name: 'Old Royal Naval College',
            area: { id: '13', name: 'London', country: { name: 'United Kingdom', urlCode: 'GB' } },
          },
          artists: [{ id: '1', name: 'Bicep' }],
          genres: [{ id: '1', name: 'Electronic' }],
        },
      },
      {
        id: 'row-dimensions',
        listingDate: '2027-08-26T00:00:00.000',
        event: {
          id: '2500002',
          title: 'Dimensions Festival 2027',
          date: '2027-08-26T00:00:00.000',
          startTime: '2027-08-26T12:00:00.000',
          endTime: '2027-08-31T06:00:00.000',
          contentUrl: '/events/2500002',
          attending: 2516,
          venue: {
            id: '202',
            name: 'The Garden Tisno',
            area: { id: '99', name: 'Croatia', country: { name: 'Croatia', urlCode: 'HR' } },
          },
          artists: [{ id: '2', name: 'A Guy Called Gerald' }],
          genres: [{ id: '2', name: 'Techno' }],
        },
      },
    ],
    london,
    now
  );

  const bicep = mapped.events.find((e) => e.id === 'ra-2500001');
  assert.ok(bicep);
  assert.equal(bicep.municipality, 'Londres');
  assert.equal(bicep.venueName, 'Old Royal Naval College');
  assert.equal(bicep.lineup[0].artistName, 'Bicep');

  const dimensions = mapped.events.find((e) => e.id === 'ra-2500002');
  assert.ok(dimensions);
  assert.equal(dimensions.municipality, 'Tisno');
  assert.ok(Math.abs((dimensions.venueLat ?? 0) - 43.7972) < 0.05);
});

test('Festivals watchlist includes Boomtown, Best Kept Secret, and Lost Village 2027', () => {
  const wlPath = path.resolve(process.cwd(), 'data/festivals-watchlist.json');
  const wl = JSON.parse(fs.readFileSync(wlPath, 'utf8'));
  const mapped = mapWatchlistFestivalsToEvents(
    wl.festivals,
    new Date('2026-12-29T12:00:00Z')
  );

  for (const id of ['wl-fest-boomtown-2027', 'wl-fest-best-kept-secret-2027', 'wl-fest-lost-village-2027']) {
    const ev = mapped.events.find((e) => e.id === id);
    assert.ok(ev, `Expected festival ${id} in watchlist output`);
    assert.equal(ev.kind, 'festival');
    assert.ok(ev.lineup.length >= 15, `Expected full lineup for ${id}`);
  }
});

test('WHAN Lumiere, Planomato, Fever, Jimmy Jazz WP, Zentral, Atabal, Noiz, and Bilbao clubs parsers extract structured events', () => {
  const now = new Date('2026-12-29T16:00:00+01:00');

  // 1. WHAN Lumiere DJs + concerts
  const whan = parseWhanClubEventsJson(
    {
      included: [
        {
          type: 'club-events',
          id: 'event_dj1',
          attributes: {
            name: 'DJ Mediocre + Deu',
            startDateTime: '2027-01-16T23:00:00+01:00',
            endDateTime: '2027-01-17T05:00:00+01:00',
            slug: 'dj-mediocre-deu-2027-01-16',
            saleSummary: { tickets: { state: 'available', fromPrice: 10.6, isFree: false } },
          },
        },
        {
          type: 'club-events',
          id: 'event_live1',
          attributes: {
            name: 'Gēre',
            startDateTime: '2027-01-21T20:15:00+01:00',
            endDateTime: '2027-01-21T22:00:00+01:00',
            slug: 'gere-2027-01-21',
            saleSummary: { tickets: { state: 'available', fromPrice: 8, isFree: false } },
          },
        },
      ],
    },
    { venueName: 'Lumiere', municipality: 'Bilbao', clubSlug: 'lumiere' },
    now
  );
  assert.equal(whan.events.length, 2);
  assert.equal(whan.events[0].kind, 'club');
  assert.deepEqual(whan.events[0].lineup.map((l) => l.artistName), ['DJ Mediocre', 'Deu']);
  assert.equal(whan.events[0].priceLabel, '10,60 €');
  assert.equal(whan.events[1].kind, 'concert');

  // 2. Planomato Sala Sonora
  const pmHtml = `prefix \\"lastEvents\\":[{\\"id\\":1307229,\\"name\\":\\"Gonçalo M - Sala Sonora\\",\\"event_location\\":\\"Sala Sonora (Erandio)\\",\\"event_date\\":\\"$D2026-12-31T23:00:00.000Z\\",\\"start_time\\":\\"22:00:00\\",\\"summary\\":\\"Noche de techno underground\\",\\"link\\":\\"https://www.bandsintown.com/es/a/704381-goncalo-m\\",\\"activity_type\\":31}] suffix`;
  const pm = parsePlanomatoVenueHtml(
    pmHtml,
    { venueName: 'Sala Sonora', municipality: 'Erandio', defaultClub: true },
    now
  );
  assert.equal(pm.events.length, 1);
  assert.equal(pm.events[0].venueId, 'v-sala-sonora');
  assert.equal(pm.events[0].startsAt.slice(0, 10), '2027-01-01');
  assert.equal(pm.events[0].kind, 'club');

  // 3. Fever Bilbao: Sala Blue gets electronic+techno, while generic/perreo/commercial Fever nights do NOT get electronic/house
  const feverHtml = `
    <article class="wk-content clearfix"><a href="https://site.fourvenues.com/es/guc/events/guc-fever-29-01-2027-3914" target="_top"><img src="/images/guc.png" alt="GUC" /></a><strong style="color: #e60003;">V28 ENERO</strong><br /><strong>GLOBAL UNDERGROUND CONNECTION</strong> <p>Sala Blue</p> <p>Apertura: 23:59</p> <p>- Anticipada desde: 8€ (+ gastos)</p></article>
    <article class="wk-content clearfix"><a href="https://site.fourvenues.com/es/santana-27/events/fever-30-01-2027" target="_top"><img src="/images/fever.png" alt="FEVER" /></a><strong style="color: #e60003;">S30 ENERO</strong><br /><strong>FEVER</strong> <p>Perreo intenso · Sala Gold</p> <p>Apertura: 23:59</p></article>
    <article class="wk-content clearfix"><a href="https://site.fourvenues.com/es/santana-27/events/carnaval-06-02-2027" target="_top"><img src="/images/carnaval.png" alt="CARNAVAL" /></a><strong style="color: #e60003;">S06 FEBRERO</strong><br /><strong>CARNAVAL</strong> <p>Todas las salas</p> <p>Apertura: 23:59</p></article>
  `;
  const fv = parseFeverBilbaoHtml(feverHtml, now);
  assert.equal(fv.events.length, 3);
  assert.equal(fv.events[0].venueId, 'v-santana-27');
  assert.equal(fv.events[0].startsAt.slice(0, 10), '2027-01-29');
  assert.equal(fv.events[0].kind, 'club');
  assert.equal(fv.events[0].priceLabel, '8 €');
  assert.ok(fv.events[0].inferredTags?.includes('electronic'));
  assert.ok(fv.events[0].inferredTags?.includes('techno'));
  assert.ok(
    fv.events[1].inferredTags?.includes('reggaeton') &&
      !fv.events[1].inferredTags?.includes('electronic') &&
      !fv.events[1].inferredTags?.includes('house'),
    `Perreo/Sala Gold at Fever must be tagged reggaeton/club, not electronic/house (got ${JSON.stringify(fv.events[1].inferredTags)})`
  );
  assert.ok(
    !fv.events[2].inferredTags?.includes('electronic') &&
      !fv.events[2].inferredTags?.includes('house'),
    `Generic multi-room Fever Carnaval must not fabricate electronic/house tags (got ${JSON.stringify(fv.events[2].inferredTags)})`
  );

  // 4. Jimmy Jazz WP API (JJ Klub + Concert)
  const jj = parseJimmyJazzWpPosts(
    [
      {
        id: 121255,
        link: 'https://jimmyjazzgasteiz.com/jimmy-jazz-klub/',
        categories: [1336, 5],
        title: { rendered: 'Jimmy Jazz KLUB' },
        excerpt: { rendered: '&gt; MARIO BOSS &gt; MDM &gt; SVNCH Sábado 2 Enero' },
      },
      {
        id: 120361,
        link: 'https://jimmyjazzgasteiz.com/la-txama/',
        categories: [1336, 30],
        title: { rendered: 'La Txama' },
        excerpt: { rendered: '+ Sedientos de Cumbia Sábado 2 Enero' },
        _embedded: {
          'wp:featuredmedia': [
            { source_url: 'https://jimmyjazzgasteiz.com/wp-content/uploads/2026/09/La-Txama-agortuta-2027.jpg' },
          ],
        },
      },
    ],
    now
  );
  assert.equal(jj.events.length, 2);
  assert.equal(jj.events[0].kind, 'club');
  assert.deepEqual(jj.events[0].lineup.map((l) => l.artistName), ['Mario Boss', 'MDM', 'Svnch']);
  assert.equal(jj.events[1].kind, 'concert');
  assert.equal(jj.events[1].soldOut, true);

  // 5. Zentral Pamplona
  const zentralHtml = `<div class="col col-xs-12 col-lg-4"><div class="views-field views-field-field-imagen"><img src="/sites/default/files/club.jpg" /></div><div class="views-field views-field-field-categoria"><ul><li>Club</li></ul></div><div class="views-field views-field-field-tickets"><a href="https://entradas.zentralpamplona.com/1">Entrada gratuita</a></div><div class="views-field views-field-title"><h2><a href="/es/agenda/zentral-club-02-ene">ZENTRAL CLUB 02 ENE</a></h2></div><div class="views-field views-field-field-fecha-evento-1"><div class="field-content">Sábado 02 Ene. 00:30h.</div></div><div class="views-field views-field-edit-node"></div></div>`;
  const z = parseZentralAgendaHtml(zentralHtml, now);
  assert.equal(z.events.length, 1);
  assert.equal(z.events[0].kind, 'club');
  assert.equal(z.events[0].municipality, 'Pamplona');
  assert.equal(z.events[0].priceLabel, 'Gratis');

  // 6. Atabal Biarritz
  const atabalHtml = `<div id=mosaique-item-22701><img src="https://i0.wp.com/www.atabal-biarritz.fr/svinkels.jpg"><h3>SVINKELS</h3><h4>Family &amp; Friends<br>Voizins Vigilants</h4><h5>15.01.27</h5><a class=dih_link href=https://www.atabal-biarritz.fr/agenda/concerts/svinkels/></a></div></article>`;
  const at = parseAtabalAgendaHtml(atabalHtml, now);
  assert.equal(at.events.length, 1);
  assert.equal(at.events[0].venueId, 'v-atabal');
  assert.equal(at.events[0].municipality, 'Biarritz');
  assert.equal(at.events[0].startsAt.slice(0, 10), '2027-01-15');
  assert.equal(at.events[0].lineup.length, 3);

  // 7. Noiz Agenda (Pájaro Peligro canonical venue resolution)
  const noizHtml = `<span itemprop="name" content="Mausoleo + Rata Negra"></span><div class="agenda-item-title"><a itemprop="url" href="https://noizagenda.com/agenda/99001/mausoleo">Mausoleo</a></div><span itemprop="startDate" content="2027-01-18CET20:30:00">20:30h.</span><span itemprop="location" itemscope itemtype="http://schema.org/Place"><span itemprop="name">El Nido del Pájaro Peligro</span></span>`;
  const nz = parseNoizAgendaHtml(noizHtml, now);
  assert.equal(nz.events.length, 1);
  assert.equal(nz.events[0].venueId, 'v-pajaro-peligro');
  assert.equal(nz.events[0].municipality, 'Bilbao');

  // 8. Bilbao clubs cache
  const bc = mapBilbaoClubsCacheEvents(
    [
      {
        venueName: 'Sala Sonora',
        municipality: 'Erandio',
        date: '2027-03-28',
        time: '23:59',
        title: 'Andrés Campo',
        artists: ['Andrés Campo'],
        kind: 'club',
        tags: ['electronic', 'techno', 'club'],
      },
    ],
    now
  );
  assert.equal(bc.events.length, 1);
  assert.equal(bc.events[0].venueId, 'v-sala-sonora');
});

test('computeFeedDiff tracks new, expired, and dropped events per provider and venues_json sub-source without false churn', () => {
  const now = new Date('2026-12-29T16:00:00+01:00');
  const prevPayload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T05:23:00.000Z',
    sources: ['resident_advisor', 'venues_json'],
    venues: [],
    artists: [],
    events: [
      {
        id: 'ra-past',
        title: 'Past Club Night',
        kind: 'club',
        venueId: 'v-ra-1',
        venueName: 'Fabric',
        municipality: 'Londres',
        startsAt: '2026-12-27T23:00:00Z',
        lineup: [{ artistId: 'a-1', artistName: 'DJ Past', role: 'headliner' }],
        source: 'resident_advisor',
      },
      {
        id: 'vn-lumiere-2027-01-14-tu-k',
        title: 'Tu-K',
        kind: 'concert',
        venueId: 'v-lumiere',
        venueName: 'Lumiere',
        municipality: 'Bilbao',
        startsAt: '2027-01-14T20:15:00+01:00',
        lineup: [{ artistId: 'a-tuk', artistName: 'Tu-K', role: 'headliner' }],
        source: 'venues_json',
      },
    ],
  };

  const nextPayload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2026-12-29T05:23:00.000Z',
    sources: ['resident_advisor', 'venues_json'],
    venues: [],
    artists: [],
    events: [
      // Same event as prev Tu-K under a different winning sub-source id -> must NOT count as new/dropped
      {
        id: 'vn-planomato-1335507',
        title: 'Tu-K',
        kind: 'concert',
        venueId: 'v-lumiere',
        venueName: 'Lumiere',
        municipality: 'Bilbao',
        startsAt: '2027-01-14T20:15:00+01:00',
        lineup: [{ artistId: 'a-tuk', artistName: 'Tu-K', role: 'headliner' }],
        source: 'venues_json',
      },
      {
        id: 'ra-bicep-2027',
        title: 'Bicep Live on the Thames',
        kind: 'club',
        venueId: 'v-ra-99',
        venueName: 'Old Royal Naval College',
        municipality: 'Londres',
        startsAt: '2027-08-01T14:00:00Z',
        lineup: [{ artistId: 'a-bicep', artistName: 'Bicep', role: 'headliner' }],
        source: 'resident_advisor',
      },
      {
        id: 'vn-whan-lumiere-dj1',
        title: 'Alva DJ',
        kind: 'club',
        venueId: 'v-lumiere',
        venueName: 'Lumiere',
        municipality: 'Bilbao',
        startsAt: '2027-01-09T23:00:00+01:00',
        lineup: [{ artistId: 'a-alva', artistName: 'Alva DJ', role: 'headliner' }],
        source: 'venues_json',
      },
    ],
  };

  const diff = computeFeedDiff({
    previousPayload: prevPayload,
    nextPayload,
    baselineLabel: 'public/events.json',
    now,
  });

  assert.equal(diff.prevTotal, 2);
  assert.equal(diff.nextTotal, 3);
  assert.equal(diff.addedTotal, 2);
  assert.equal(diff.removedPastTotal, 1);
  assert.equal(diff.removedUpcomingTotal, 0);

  const raBucket = diff.byProvider.find((b) => b.key === 'resident_advisor')!;
  assert.equal(raBucket.addedCount, 1);
  assert.equal(raBucket.removedPastCount, 1);

  const whanBucket = diff.byVenuesSubsource.find((b) => b.key === 'whan-lumiere')!;
  assert.equal(whanBucket.addedCount, 1);

  const textReport = formatFeedDiffReport(diff, { verbose: true });
  assert.ok(textReport.includes('Daily Feed Diff'));
  assert.ok(textReport.includes('Bicep Live on the Thames'));
  const mdReport = formatFeedDiffMarkdown(diff);
  assert.ok(mdReport.includes('| `resident_advisor` |'));
  assert.ok(mdReport.includes('`whan-lumiere`'));
});

test('14-day recent past retention and compact past-events.json archive preserve history accurately', () => {
  const now = new Date('2027-01-20T10:00:00+01:00');
  const prevPayload: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2027-01-19T05:23:00Z',
    sources: ['venues_json'],
    venues: [
      {
        id: 'v-lumiere',
        name: 'Lumiere',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2617,
        lng: -2.9255,
      },
    ],
    artists: [
      { id: 'a-recent', name: 'Alva DJ', status: 'neutral', source: 'manual', tags: ['club'] },
      { id: 'a-old', name: 'Old Show', status: 'neutral', source: 'manual', tags: ['rock'] },
    ],
    events: [
      {
        id: 'vn-recent-past',
        title: 'Alva DJ',
        kind: 'club',
        venueId: 'v-lumiere',
        venueName: 'Lumiere',
        municipality: 'Bilbao',
        startsAt: '2027-01-15T23:00:00+01:00', // 5 days ago -> kept in 14d window AND archived
        lineup: [{ artistId: 'a-recent', artistName: 'Alva DJ', role: 'headliner' }],
        source: 'venues_json',
      },
      {
        id: 'vn-too-old',
        title: 'Old Show',
        kind: 'concert',
        venueId: 'v-lumiere',
        venueName: 'Lumiere',
        municipality: 'Bilbao',
        startsAt: '2027-01-01T20:00:00+01:00', // 19 days ago -> dropped from 14d feed, kept in past archive
        lineup: [{ artistId: 'a-old', artistName: 'Old Show', role: 'headliner' }],
        source: 'venues_json',
      },
    ],
  };

  const carried = collectRecentPastSnapshots({
    previousPayload: prevPayload,
    retainPastDays: 14,
    now,
  });
  assert.equal(carried.carriedCount, 1);

  const assembled = assembleEventsFeed(carried.snapshots, {
    now,
    retainPastDays: 14,
  });
  assert.equal(assembled.payload.events.length, 1);
  assert.equal(assembled.payload.events[0].id, 'vn-recent-past');

  const archived = mergePastEventsArchive({
    existingArchive: null,
    candidatePayload: prevPayload,
    now,
  });
  assert.equal(archived.addedCount, 2);
  assert.equal(archived.archive.events.length, 2);
  assert.equal(archived.archive.events[0].id, 'vn-recent-past');
  assert.equal(archived.archive.events[1].id, 'vn-too-old');

  // Re-merging same payload must deduplicate cleanly with 0 new additions
  const secondMerge = mergePastEventsArchive({
    existingArchive: archived.archive,
    candidatePayload: prevPayload,
    now,
  });
  assert.equal(secondMerge.addedCount, 0);
  assert.equal(secondMerge.archive.events.length, 2);
});

test('P0 regressions: festivalSeriesId/editionYear survive feed assembly & dedupe, Prime Meridian & Hell Dorado resolve cleanly, Fever handles Sundays + HTTPS, and RemoteEventsRepository recovers immediately from emergency_mock', async () => {
  // 1. festivalSeriesId & editionYear preserved across sanitizeEventForFeed + dedupe
  const wlEvent: Event = {
    id: 'wl-bbk-2027',
    title: 'Bilbao BBK Live 2027',
    kind: 'festival',
    venueId: 'v-kobetamendi',
    venueName: 'Kobetamendi',
    municipality: 'Bilbao',
    startsAt: '2027-07-08T16:00:00+02:00',
    endsAt: '2027-07-10T23:59:00+02:00',
    lineup: [{ artistId: 'a-live-bicep', artistName: 'Bicep', role: 'headliner' }],
    source: 'gemini_search',
    festivalSeriesId: 'bbk-live',
    editionYear: 2027,
  };
  const kkDuplicate: Event = {
    id: 'kk-bbk-2027',
    title: 'Bilbao BBK Live 2027',
    kind: 'festival',
    venueId: 'v-kobetamendi',
    venueName: 'Kobetamendi',
    municipality: 'Bilbao',
    startsAt: '2027-07-08T17:00:00+02:00',
    endsAt: '2027-07-10T23:59:00+02:00',
    lineup: [{ artistId: 'a-live-bicep', artistName: 'Bicep', role: 'headliner' }],
    source: 'kulturklik',
  };
  const assembled = assembleEventsFeed(
    [
      {
        sourceId: 'gemini_search',
        events: [wlEvent],
        venues: [],
        artists: [{ id: 'a-live-bicep', name: 'Bicep', status: 'neutral', source: 'manual', tags: ['electronic'] }],
      },
      {
        sourceId: 'kulturklik',
        events: [kkDuplicate],
        venues: [],
      },
    ],
    { now: new Date('2027-02-01T10:00:00Z') }
  );
  assert.equal(assembled.payload.events.length, 1);
  assert.equal(assembled.payload.events[0].festivalSeriesId, 'bbk-live');
  assert.equal(assembled.payload.events[0].editionYear, 2027);

  // 2. Prime Meridian coords (East London / Benicàssim) not overwritten with Bilbao, and "Hell Dorado" -> Vitoria-Gasteiz
  const eastLondon = resolveVenue({
    rawVenueName: 'Fold London',
    municipality: 'London',
    lat: 51.5245,
    lng: 0.0085,
  });
  assert.equal(eastLondon.lat, 51.5245);
  assert.equal(eastLondon.lng, 0.0085);

  const hellDorado = resolveVenue({ rawVenueName: 'Hell Dorado' });
  assert.equal(hellDorado.city, 'Vitoria-Gasteiz');

  // 3. Fever Bilbao parses Sunday ("D") blocks and upgrades image URLs to encoded HTTPS
  const feverHtml = `
    <article>
      <a href="/evento/sunday-club" target="_top"><img src="/images/RadaЯ.jpeg" /></a>
      <strong style="color: #e60003;">D14 MARZO</strong><br />
      <strong>SUNDAY RAVE</strong>
      <span>Entrada 15 €</span>
    </article>
  `;
  const feverParsed = parseFeverBilbaoHtml(feverHtml, new Date('2027-03-01T10:00:00Z'));
  assert.equal(feverParsed.events.length, 1);
  assert.ok(feverParsed.events[0].imageUrl?.startsWith('https://www.fever.es/images/'));
  assert.ok(!feverParsed.events[0].imageUrl?.includes('Я'), 'non-ASCII image path must be URL-encoded');

  // 4. RemoteEventsRepository does NOT cache emergency_mock for 5 minutes when network returns
  let online = false;
  const realFeed: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2027-03-01T06:00:00Z',
    sources: ['kulturklik'],
    venues: [
      {
        id: 'v-kafe',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: false,
      },
    ],
    artists: [{ id: 'a-live-test', name: 'Test Band', status: 'neutral', source: 'manual', tags: ['rock'] }],
    events: [
      {
        id: 'kk-recover-1',
        title: 'Test Band',
        kind: 'concert',
        venueId: 'v-kafe',
        startsAt: '2027-04-01T21:00:00+02:00',
        lineup: [{ artistId: 'a-live-test', artistName: 'Test Band' }],
        source: 'kulturklik',
      },
    ],
  };
  const repo = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    memoryCacheTtlMs: 300_000,
    fetcher: async () => {
      if (!online) throw new Error('offline');
      return new Response(JSON.stringify(realFeed), { status: 200 });
    },
  });
  await repo.getFeed();
  assert.equal(repo.getLastOrigin(), 'emergency_mock');

  online = true;
  const recovered = await repo.getFeed();
  assert.equal(repo.getLastOrigin(), 'remote');
  assert.equal(recovered.events[0].id, 'kk-recover-1');
});

test('compactFeedPayloadForWire strips redundant fields losslessly and hydrateFeedPayload restores them identically', () => {
  const full: EventsFeedPayload = {
    schemaVersion: 1,
    generatedAt: '2027-03-01T06:00:00Z',
    sources: ['kulturklik'],
    venues: [
      {
        id: 'v-kafe',
        name: 'Kafe Antzokia',
        city: 'Bilbao',
        country: 'España',
        lat: 43.2646,
        lng: -2.9277,
        followed: false,
      },
    ],
    artists: [
      {
        id: 'a-live-belako',
        name: 'Belako',
        status: 'neutral',
        source: 'manual',
        tags: ['post-punk'],
      },
      {
        id: 'a-live-opener',
        name: 'Opener Band',
        status: 'neutral',
        source: 'manual',
        tags: ['rock'],
      },
    ],
    events: [
      {
        id: 'kk-compact-1',
        title: 'Belako + Opener Band',
        kind: 'concert',
        venueId: 'v-kafe',
        venueName: 'Kafe Antzokia',
        municipality: 'Bilbao',
        venueLat: 43.2646,
        venueLng: -2.9277,
        startsAt: '2027-04-10T21:00:00+02:00',
        source: 'kulturklik',
        lineup: [
          { artistId: 'a-live-belako', artistName: 'Belako', role: 'headliner' },
          { artistId: 'a-live-opener', artistName: 'Opener Band', role: 'artist' },
        ],
      },
    ],
  };

  const wire = compactFeedPayloadForWire(full);
  assert.equal('venueName' in wire.events[0], false);
  assert.equal('municipality' in wire.events[0], false);
  assert.equal('venueLat' in wire.events[0], false);
  assert.equal('artistName' in wire.events[0].lineup[0], false);
  assert.equal(wire.events[0].lineup[0].role, 'headliner');
  assert.equal('role' in wire.events[0].lineup[1], false);
  assert.equal('followed' in wire.venues[0], false);
  assert.ok(JSON.stringify(wire).length < JSON.stringify(full).length);

  // Validated directly on wire payload too (backwards-compatible schema)
  assert.equal(validateEventsFeedPayload(wire).valid, true);

  // Round-trip hydration restores every single field cleanly
  const hydrated = hydrateFeedPayload(wire);
  assert.equal(hydrated.venues[0].followed, false);
  assert.equal(hydrated.events[0].venueName, 'Kafe Antzokia');
  assert.equal(hydrated.events[0].municipality, 'Bilbao');
  assert.equal(hydrated.events[0].venueLat, 43.2646);
  assert.equal(hydrated.events[0].venueLng, -2.9277);
  assert.equal(hydrated.events[0].lineup[0].artistName, 'Belako');
  assert.equal(hydrated.events[0].lineup[0].role, 'headliner');
  assert.equal(hydrated.events[0].lineup[1].artistName, 'Opener Band');
  assert.equal(hydrated.events[0].lineup[1].role, 'artist');
});

test('GeminiTunerProvider proxy mode posts to /v1/tuner/batch with X-Radar-App-Token and maps response', async () => {
  let calledUrl = '';
  let sentToken = '';
  let sentBody = '';

  const provider = new GeminiTunerProvider({
    proxyUrl: 'https://radar-conciertos-api.example.workers.dev/',
    proxyToken: 'app-secret-token',
    maxRetries: 0,
    fetcher: async (input, init) => {
      calledUrl = String(input);
      const headers = new Headers(init?.headers);
      sentToken = headers.get('X-Radar-App-Token') ?? '';
      sentBody = typeof init?.body === 'string' ? init.body : '';
      return new Response(
        JSON.stringify({
          roundFocus: 'Directos post-punk y electrónica',
          normalizedSeedArtists: [],
          suggestions: [
            {
              name: 'Bicep',
              reason: 'Directo audiovisual afín a Overmono',
              tags: ['electronic', 'breakbeat'],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  const batch = await provider.getBatch({
    roundIndex: 1,
    mode: 'affinity',
    selectedSeeds: ['electronic'],
    ratedArtists: [
      { artistId: 'a-1', name: 'Overmono', status: 'idol', tags: ['uk-garage'] },
    ],
    excludedArtistIds: [],
  });

  assert.equal(
    calledUrl,
    'https://radar-conciertos-api.example.workers.dev/v1/tuner/batch'
  );
  assert.equal(sentToken, 'app-secret-token');
  assert.ok(sentBody.includes('Overmono'));
  assert.equal(batch.provider, 'gemini');
  assert.equal(batch.suggestions.length, 1);
  assert.equal(batch.suggestions[0].artist.name, 'Bicep');
});

test('RemoteEventsRepository records getLastError on failure and clears it on remote recovery', async () => {
  let shouldFail = true;
  const repo = new RemoteEventsRepository({
    feedUrl: 'https://example.test/events.json',
    fetcher: async () => {
      if (shouldFail) {
        throw new Error('Network offline');
      }
      return new Response(
        JSON.stringify({
          schemaVersion: 1,
          generatedAt: '2027-02-10T09:00:00Z',
          sources: ['kulturklik'],
          venues: [
            {
              id: 'v-kafe',
              name: 'Kafe Antzokia',
              city: 'Bilbao',
              country: 'España',
              lat: 43.2646,
              lng: -2.9277,
              followed: false,
            },
          ],
          artists: [
            {
              id: 'a-live-belako',
              name: 'Belako',
              status: 'neutral',
              source: 'manual',
              tags: ['post-punk'],
            },
          ],
          events: [
            {
              id: 'kk-test-1',
              title: 'Belako',
              kind: 'concert',
              venueId: 'v-kafe',
              startsAt: '2027-03-10T21:00:00+01:00',
              source: 'kulturklik',
              lineup: [{ artistId: 'a-live-belako', artistName: 'Belako' }],
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    },
  });

  await repo.getFeed();
  assert.equal(repo.getLastOrigin(), 'emergency_mock');
  assert.equal(repo.getLastError(), 'Network offline');

  shouldFail = false;
  await repo.refresh();
  assert.equal(repo.getLastOrigin(), 'remote');
  assert.equal(repo.getLastError(), null);
});

test('formatPositiveArtistsExport emits clean ordered plain text for idol/love/like only', () => {
  const catalog = {
    a1: { id: 'a1', name: 'Bicep', status: 'like' as const, source: 'manual' as const, tags: [] },
    a2: { id: 'a2', name: 'Overmono', status: 'idol' as const, source: 'manual' as const, tags: [] },
    a3: { id: 'a3', name: 'Fontaines D.C.', status: 'love' as const, source: 'manual' as const, tags: [] },
    a4: { id: 'a4', name: 'Melendi', status: 'muted' as const, source: 'manual' as const, tags: [] },
    a5: { id: 'a5', name: 'Neutral Band', status: 'neutral' as const, source: 'manual' as const, tags: [] },
    a6: { id: 'a6', name: 'overmono', status: 'love' as const, source: 'manual' as const, tags: [] },
  };
  const res = formatPositiveArtistsExport(catalog);

  assert.deepEqual(res.counts, { idol: 1, love: 1, like: 1, total: 3 });
  assert.ok(res.text.includes('# IDOL (1)\nOvermono'));
  assert.ok(res.text.includes('# LOVE (1)\nFontaines D.C.'));
  assert.ok(res.text.includes('# LIKE (1)\nBicep'));
  assert.ok(!res.text.includes('Melendi'));
  assert.ok(!res.text.includes('Neutral Band'));

  // Fast O(1) index-set path returns the exact same output
  const indexed = formatPositiveArtistsExport(catalog, {
    idolArtistIds: new Set(['a2']),
    loveArtistIds: new Set(['a3', 'a6']),
    likeArtistIds: new Set(['a1']),
  });
  assert.equal(indexed.text, res.text);
  assert.deepEqual(indexed.counts, res.counts);
});

test('enrichFeedArtists gates Gemini tags after Stage 1, propagates deezerId, and losslessly upgrades legacy Gemini-only similar entries', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'radar-enrich-gate-'));
  const cachePath = path.join(tmpDir, 'artists-cache.json');
  const originalFetch = globalThis.fetch;
  const originalKey = process.env.GEMINI_API_KEY;

  // Seed 2 legacy Gemini-only similar entries (no deezerId, no deezerSimilarCheckedAt):
  // - "Barker": Deezer HAS a match + related artists -> should upgrade to deezer + deezerId
  // - "Ezezez": Deezer returns 0 -> must preserve Gemini neighbors intact & mark deezerSimilarCheckedAt
  fs.writeFileSync(
    cachePath,
    JSON.stringify({
      schemaVersion: 1,
      updatedAt: '2026-12-01T00:00:00Z',
      artists: {
        barker: {
          name: 'Barker',
          tags: ['electronic', 'ambient'],
          sources: ['gemini'],
          similarArtists: ['Jon Hopkins', 'Four Tet'],
          similarSource: 'gemini',
          similarCheckedAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
        ezezez: {
          name: 'Ezezez',
          tags: ['euskal-scene', 'post-punk'],
          sources: ['gemini'],
          similarArtists: ['Belako', 'Lukiek'],
          similarSource: 'gemini',
          similarCheckedAt: '2026-12-01T00:00:00Z',
          updatedAt: '2026-12-01T00:00:00Z',
        },
      },
    }),
    'utf8'
  );

  const geminiPromptedNames: string[] = [];
  let deezerCalls = 0;

  process.env.GEMINI_API_KEY = 'test-fake-key';
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;

    if (url.includes('generativelanguage.googleapis.com')) {
      const bodyStr = typeof init?.body === 'string' ? init.body : '';
      geminiPromptedNames.push(bodyStr);
      return new Response(
        JSON.stringify({
          candidates: [
            {
              content: {
                parts: [
                  {
                    text: JSON.stringify({
                      artists: [
                        {
                          name: 'Alpha Act',
                          tags: ['euskal-scene', 'indie'],
                          similar: ['Belako'],
                        },
                      ],
                    }),
                  },
                ],
              },
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    if (url.includes('itunes.apple.com')) {
      return new Response(JSON.stringify({ results: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('api.deezer.com/search/artist')) {
      deezerCalls += 1;
      if (url.includes('Barker')) {
        return new Response(
          JSON.stringify({ data: [{ id: 777123, name: 'Barker', nb_fan: 15000 }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (url.includes('api.deezer.com/artist/777123/related')) {
      deezerCalls += 1;
      return new Response(
        JSON.stringify({
          data: [
            { id: 1, name: 'Skee Mask' },
            { id: 2, name: 'Floating Points' },
            { id: 3, name: 'Ben UFO' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify({ data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;

  try {
    const payload: EventsFeedPayload = {
      schemaVersion: 1,
      generatedAt: '2026-12-30T06:00:00Z',
      sources: ['kulturklik'],
      venues: [
        {
          id: 'v-kafe',
          name: 'Kafe Antzokia',
          city: 'Bilbao',
          country: 'España',
          lat: 43.26,
          lng: -2.93,
          followed: false,
        },
      ],
      artists: [
        { id: 'a-alpha', name: 'Alpha Act', status: 'neutral', source: 'manual', tags: [] },
        { id: 'a-beta', name: 'Beta Act', status: 'neutral', source: 'manual', tags: [] },
        { id: 'a-barker', name: 'Barker', status: 'neutral', source: 'manual', tags: [] },
        { id: 'a-ezezez', name: 'Ezezez', status: 'neutral', source: 'manual', tags: [] },
      ],
      events: [
        {
          id: 'ev-1',
          title: 'Night',
          kind: 'concert',
          venueId: 'v-kafe',
          startsAt: '2027-03-01T21:00:00+01:00',
          source: 'kulturklik',
          lineup: [
            { artistId: 'a-alpha' },
            { artistId: 'a-beta' },
            { artistId: 'a-barker' },
            { artistId: 'a-ezezez' },
          ],
        },
      ],
    };

    // Cap Stage 1 to 1 artist so ONLY "Alpha Act" is tried by iTunes/Deezer;
    // "Beta Act" must NOT skip ahead to Gemini for tags!
    const first = await enrichFeedArtists(payload, {
      cachePath,
      maxDeezerItunesLookups: 1,
      maxSimilarLookups: 10,
      delayBetweenLookupsMs: 0,
      similarDelayMs: 0,
      geminiDelayMs: 0,
    });

    const alpha = first.payload.artists.find((a) => a.id === 'a-alpha')!;
    const beta = first.payload.artists.find((a) => a.id === 'a-beta')!;
    const barker = first.payload.artists.find((a) => a.id === 'a-barker')!;
    const ezezez = first.payload.artists.find((a) => a.id === 'a-ezezez')!;

    assert.ok(alpha.tags.includes('euskal-scene'));
    assert.deepEqual(beta.tags, [], 'Beta Act must not be sent to Gemini for tags before Stage 1 tries it');
    assert.equal(barker.externalIds?.deezerId, '777123');
    assert.deepEqual(barker.similarArtists, ['Skee Mask', 'Floating Points', 'Ben UFO']);
    assert.deepEqual(ezezez.similarArtists, ['Belako', 'Lukiek'], 'Gemini neighbors must be preserved when Deezer returns 0');

    // Second run: neither Barker nor Ezezez should trigger Deezer again
    const callsAfterFirst = deezerCalls;
    await enrichFeedArtists(
      {
        ...payload,
        artists: payload.artists.filter((a) => a.id === 'a-barker' || a.id === 'a-ezezez'),
      },
      {
        cachePath,
        maxDeezerItunesLookups: 10,
        maxSimilarLookups: 10,
        delayBetweenLookupsMs: 0,
        similarDelayMs: 0,
        geminiDelayMs: 0,
      }
    );
    assert.equal(deezerCalls, callsAfterFirst, 'Upgraded & checked entries must not re-query Deezer');
    assert.ok(geminiPromptedNames.length >= 1);
  } finally {
    globalThis.fetch = originalFetch;
    if (originalKey === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = originalKey;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Gemini grounding falls back across models on 429, trips run-level circuit breaker only for search grounding, and keeps non-grounded calls working', async () => {
  const originalFetch = globalThis.fetch;
  resetSearchGroundingCircuit();

  try {
    // 1. Model 1 returns 429, Model 2 succeeds -> should fall back and return JSON
    const calledModels: string[] = [];
    globalThis.fetch = (async (input: string | URL | Request) => {
      const url = String(input);
      calledModels.push(url);
      if (url.includes('model-a')) {
        return new Response(
          JSON.stringify({
            error: {
              code: 429,
              status: 'RESOURCE_EXHAUSTED',
              message: 'You exceeded your current quota.',
            },
          }),
          { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' } }
        );
      }
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"ok": true}' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const recovered = await generateGroundedJson<{ ok: boolean }>('test prompt', {
      apiKey: 'test-key-123',
      models: ['model-a', 'model-b'],
    });
    assert.equal(recovered.ok, true);
    assert.equal(isSearchGroundingCircuitOpen(), false);
    assert.ok(calledModels.some((u) => u.includes('model-b')));

    // 2. All models return 429 with grounding -> opens circuit breaker & formats concise error
    let networkCalls = 0;
    globalThis.fetch = (async () => {
      networkCalls += 1;
      return new Response(
        JSON.stringify({
          error: {
            code: 429,
            status: 'RESOURCE_EXHAUSTED',
            message: 'Quota exceeded for search grounding',
          },
        }),
        { status: 429, headers: { 'Content-Type': 'application/json', 'Retry-After': '0' } }
      );
    }) as typeof fetch;

    await assert.rejects(
      () =>
        generateGroundedJson('test prompt 2', {
          apiKey: 'test-key-123',
          models: ['model-a', 'model-b'],
        }),
      /RESOURCE_EXHAUSTED: Quota exceeded/
    );
    assert.equal(isSearchGroundingCircuitOpen(), true);

    // Next grounded call must short-circuit with 0 network calls
    const callsBeforeSkip = networkCalls;
    await assert.rejects(
      () =>
        generateGroundedJson('test prompt 3', {
          apiKey: 'test-key-123',
          models: ['model-a'],
        }),
      /quota already exhausted earlier in this run/
    );
    assert.equal(networkCalls, callsBeforeSkip);

    // Non-grounded calls must NOT be blocked by the grounding circuit breaker
    globalThis.fetch = (async () => {
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: '{"enriched": 1}' }] } }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }) as typeof fetch;

    const nonGrounded = await generateJsonWithGemini<{ enriched: number }>(
      'tag artists',
      {
        apiKey: 'test-key-123',
        models: ['model-a'],
      }
    );
    assert.equal(nonGrounded.enriched, 1);
  } finally {
    resetSearchGroundingCircuit();
    globalThis.fetch = originalFetch;
  }
});

test('Skiddle provider aborts remaining slices immediately on AWS WAF HTTP 202 empty html challenge', async () => {
  const originalFetch = globalThis.fetch;
  let fetchCalls = 0;

  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('', {
      status: 202,
      headers: { 'Content-Type': 'text/html; charset=UTF-8' },
    });
  }) as typeof fetch;

  try {
    const provider = new SkiddleEventsProvider({
      apiKey: 'skiddle-secret-key',
      delayBetweenRequestsMs: 0,
      maxRetries: 0,
      slices: [
        { label: 'London LIVE', eventcode: 'LIVE', country: 'GB', limit: 10, order: 'trending' },
        { label: 'Manchester LIVE', eventcode: 'LIVE', country: 'GB', limit: 10, order: 'trending' },
        { label: 'UK FEST', eventcode: 'FEST', country: 'GB', limit: 10, order: 'trending' },
      ],
    });

    await assert.rejects(
      () => provider.fetchUpcomingEvents(),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /Skiddle WAF challenge \(HTTP 202/);
        assert.ok(!err.message.includes('skiddle-secret-key'));
        return true;
      }
    );
    assert.equal(fetchCalls, 1, 'Must stop after the first WAF challenge instead of hitting all slices');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('formatQualityReport displays non-ok venues_json sub-sources by default and all sub-sources in verbose mode', () => {
  const metrics = computeFeedQualityMetrics({
    payload: {
      schemaVersion: 1,
      generatedAt: '2027-01-01T12:00:00.000Z',
      sources: ['venues_json'],
      venues: [
        { id: 'v-kafe-antzokia', name: 'Kafe Antzokia', city: 'Bilbao', country: 'España', lat: 43.2646, lng: -2.9277 },
      ],
      artists: [
        { id: 'a-live-belako', name: 'Belako', status: 'neutral', source: 'manual', tags: ['post-punk'] },
      ],
      events: [
        {
          id: 'vn-kafe-antzokia-2027-02-01-belako',
          title: 'Belako',
          kind: 'concert',
          venueId: 'v-kafe-antzokia',
          startsAt: '2027-02-01T21:00:00+01:00',
          lineup: [{ artistId: 'a-live-belako', artistName: 'Belako', role: 'headliner' }],
          source: 'venues_json',
        },
      ],
    },
    serializedByteLength: 1024,
    providers: [
      {
        sourceId: 'venues_json',
        status: 'ok',
        rawEvents: 1,
        rawVenues: 1,
        durationMs: 1200,
        subSources: [
          { id: 'kafe_antzokia', label: 'Kafe Antzokia RSS', status: 'ok', events: 1, durationMs: 300, httpStatus: 200 },
          { id: 'last_tour', label: 'Last Tour', status: 'waf_blocked', events: 0, durationMs: 180, httpStatus: 403, detail: 'HTTP 403 Cloudflare challenge' },
        ],
      },
    ],
    rawEventCount: 1,
    droppedPastCount: 0,
    droppedMockCount: 0,
    dedupe: { events: [], mergedCount: 0, crossSourceMerges: 0, intraSourceMerges: 0, merges: [] },
    validation: { valid: true, errors: [], warnings: [], suspectedResidualDuplicates: [] },
    now: new Date('2027-01-01T12:00:00.000Z'),
  });

  const compactReport = formatQualityReport(metrics, { verbose: false });
  assert.match(compactReport, /last_tour.*\[WAF\s*\].*HTTP 403 Cloudflare challenge/);
  assert.doesNotMatch(compactReport, /kafe_antzokia/);

  const verboseReport = formatQualityReport(metrics, { verbose: true });
  assert.match(verboseReport, /kafe_antzokia.*\[OK\s*\]/);
  assert.match(verboseReport, /last_tour.*\[WAF\s*\]/);
});

test('dedupe trims overlapping multi-night residency spans, merges Basque/Spanish co-billed variants & tour prefixes, and filters stand-up comedy without blocking music venues', () => {
  // 1. Multi-night concert residencies (Ezezez Jan 22..23 + Jan 23, Hay Poco Rock'n'Roll Jan 22..23 + Jan 23)
  const res = deduplicateEventsWithStats([
    {
      id: 'vn-dabadaba-2027-01-22-ezezez-higiene',
      title: 'Ezezez',
      kind: 'concert',
      venueId: 'v-dabadaba',
      venueName: 'Dabadaba',
      municipality: 'Donostia',
      startsAt: '2027-01-22T20:30:00+01:00',
      endsAt: '2027-01-23T23:59:00+01:00',
      source: 'venues_json',
      lineup: [
        { artistId: 'a-live-ezezez', artistName: 'Ezezez', role: 'headliner' },
        { artistId: 'a-live-higiene', artistName: 'Higiene', role: 'support' },
      ],
    },
    {
      id: 'vn-dabadaba-2027-01-23-ezezez',
      title: 'Ezezez',
      kind: 'concert',
      venueId: 'v-dabadaba',
      venueName: 'Dabadaba',
      municipality: 'Donostia',
      startsAt: '2027-01-23T20:30:00+01:00',
      source: 'venues_json',
      lineup: [{ artistId: 'a-live-ezezez', artistName: 'Ezezez', role: 'headliner' }],
    },
    {
      id: 'kk-haypoco',
      title: '"Hay poco rock\'n\'roll" - Festival de Tributos 2027',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-01-22T21:30:00+01:00',
      endsAt: '2027-01-23T23:59:00+01:00',
      source: 'kulturklik',
      lineup: [
        { artistId: 'a-live-bribriblibli', artistName: 'Bribribliblí', role: 'headliner' },
        { artistId: 'a-live-los-platero', artistName: 'Los Platero', role: 'support' },
      ],
    },
    {
      id: 'us-haypoco',
      title: 'Hay Poco Rock´n´ roll con Bribribliblí + Los Platero',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-01-23T21:30:00+01:00',
      source: 'ultrasonicos',
      lineup: [
        { artistId: 'a-live-bribriblibli', artistName: 'Bribribliblí', role: 'headliner' },
        { artistId: 'a-live-los-platero', artistName: 'Los Platero', role: 'support' },
      ],
    },
    // 2. Basque/Spanish orthography + extra credit at exact same venue & time (Igor Elortza vs Igor Elorza)
    {
      id: 'kk-igor',
      title: 'Igor Elortza Matxalen Ertzilla Etxegibel, Rafa Rueda',
      kind: 'concert',
      venueId: 'v-live-arriola-antzokia-elorrio',
      venueName: 'Arriola Antzokia',
      municipality: 'Elorrio',
      startsAt: '2027-01-22T20:00:00+01:00',
      source: 'kulturklik',
      lineup: [
        {
          artistId: 'a-live-igor-elortza',
          artistName: 'Igor Elortza Matxalen Ertzilla Etxegibel, Rafa Rueda',
          role: 'headliner',
        },
      ],
    },
    {
      id: 'us-igor',
      title: 'Igor Elorza & Rafa Rueda',
      kind: 'concert',
      venueId: 'v-live-arriola-antzokia-elorrio',
      venueName: 'Arriola Antzokia',
      municipality: 'Elorrio',
      startsAt: '2027-01-22T20:00:00+01:00',
      source: 'ultrasonicos',
      lineup: [
        {
          artistId: 'a-live-igor-elorza-rafa-rueda',
          artistName: 'Igor Elorza & Rafa Rueda',
          role: 'headliner',
        },
      ],
    },
    // 3. Concise artist name prefixing tour title at same venue & minute (TOC / Mda)
    {
      id: 'kk-toc',
      title: 'TOC',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-02-05T22:00:00+01:00',
      source: 'kulturklik',
      lineup: [{ artistId: 'a-toc', artistName: 'Toc', role: 'headliner' }],
    },
    {
      id: 'vn-toc',
      title: 'TOC - "Beste adabu bat" lan berriaren aurkezpena',
      kind: 'concert',
      venueId: 'v-kafe-antzokia',
      venueName: 'Kafe Antzokia',
      municipality: 'Bilbao',
      startsAt: '2027-02-05T22:00:00+01:00',
      source: 'venues_json',
      lineup: [
        {
          artistId: 'a-live-toc-tour',
          artistName: 'TOC - "Beste adabu bat" lan berriaren aurkezpena',
          role: 'headliner',
        },
      ],
    },
  ]);

  const ezezezJan22 = res.events.find((e) => e.id === 'vn-dabadaba-2027-01-22-ezezez-higiene');
  const ezezezJan23 = res.events.find((e) => e.id === 'vn-dabadaba-2027-01-23-ezezez');
  assert.ok(ezezezJan22 && ezezezJan23, 'both nights of Ezezez must remain');
  assert.equal(ezezezJan22.endsAt, undefined, 'Jan 22 Ezezez endsAt must be trimmed so Jan 23 is not duplicated');

  const hayPocoJan22 = res.events.find((e) => e.id === 'kk-haypoco');
  const hayPocoJan23 = res.events.find((e) => e.id === 'us-haypoco');
  assert.ok(hayPocoJan22 && hayPocoJan23, 'both nights of Hay Poco Rock must remain');
  assert.equal(hayPocoJan22.endsAt, undefined, 'Jan 22 Hay Poco endsAt must be trimmed so Jan 23 is not duplicated');

  const igorEvents = res.events.filter((e) => e.venueId === 'v-live-arriola-antzokia-elorrio');
  assert.equal(igorEvents.length, 1, 'Igor Elortza / Igor Elorza must merge into a single event');

  const tocEvents = res.events.filter((e) => e.startsAt.startsWith('2027-02-05'));
  assert.equal(tocEvents.length, 1, 'TOC and TOC - tour title must merge into a single event');

  // 4. Non-music / stand-up comedy filter drops David Guapo & Gemini-tagged comedia while keeping Circo Price music gigs
  const comedyFiltered = filterNonMusicEventsFromPayload({
    schemaVersion: 1,
    generatedAt: '2027-01-02T12:00:00Z',
    sources: ['venues_json'],
    venues: [
      { id: 'v-jimmy-jazz', name: 'Jimmy Jazz Gasteiz', city: 'Vitoria-Gasteiz', country: 'España', lat: 42.84, lng: -2.67, followed: false },
      { id: 'v-circo-price', name: 'Circo Price', city: 'Madrid', country: 'España', lat: 40.40, lng: -3.69, followed: false },
    ],
    artists: [
      { id: 'a-guapo', name: 'David Guapo (Kubik)', status: 'neutral', source: 'manual', tags: [] },
      { id: 'a-comic', name: 'Cómico Desconocido', status: 'neutral', source: 'manual', tags: ['comedia'] },
      { id: 'a-marwan', name: 'Marwán', status: 'neutral', source: 'manual', tags: ['cantautor'] },
    ],
    events: [
      {
        id: 'ev-guapo',
        title: 'David Guapo (Kubik)',
        kind: 'concert',
        venueId: 'v-jimmy-jazz',
        startsAt: '2027-01-30T21:00:00+01:00',
        source: 'venues_json',
        lineup: [{ artistId: 'a-guapo' }],
      },
      {
        id: 'ev-comic',
        title: 'Noche Especial',
        kind: 'concert',
        venueId: 'v-jimmy-jazz',
        startsAt: '2027-02-01T21:00:00+01:00',
        source: 'venues_json',
        lineup: [{ artistId: 'a-comic' }],
      },
      {
        id: 'ev-marwan',
        title: 'Marwán',
        kind: 'concert',
        venueId: 'v-circo-price',
        startsAt: '2027-01-21T21:00:00+01:00',
        source: 'venues_json',
        lineup: [{ artistId: 'a-marwan' }],
      },
    ],
  });

  assert.equal(comedyFiltered.droppedCount, 2);
  assert.deepEqual(
    comedyFiltered.payload.events.map((e) => e.id),
    ['ev-marwan']
  );
  assert.deepEqual(
    comedyFiltered.payload.artists.map((a) => a.id),
    ['a-marwan']
  );
});
