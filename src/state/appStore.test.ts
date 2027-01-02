import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRadarPreferencesToWeights,
  DEFAULT_RADAR_PREFERENCES,
  DEFAULT_SCORING_WEIGHTS,
} from '../scoring';
import type { Artist, Event, Venue } from '../types';
import { computeRadarLevel } from '../utils/radarLevel';
import {
  expandCompactPastEvents,
  resolvePastArchiveUrl,
} from '../utils/pastEventsArchive';
import {
  parseProfileBackupJson,
  serializeProfileBackup,
} from '../utils/profileBackup';
import { createEmptyOverrides } from './appCatalogMerge';
import { createAppStore } from './appStore';
import type { RawSeedBundle } from './appStoreTypes';
import {
  buildScoringContext,
  filterDaySectionsByEffort,
  resetScoringContextCache,
  selectAttendedEvents,
  selectInterestedEvents,
  selectLearnedTagsProfile,
  selectPassedEvents,
  selectRadarByDay,
} from './selectors';
import {
  AFFINITY_PALETTE_LIST,
  getEventAffinityMetaForTiers,
  parseAffinityPaletteId,
} from '../themePalettes';
import {
  findTightestScopeForEffort,
  getMaxEffortTierForScope,
} from './radarScopes';

function createFixtureBundle(): RawSeedBundle {
  const venueBilbao: Venue = {
    id: 'v-kafe',
    name: 'Kafe Antzokia',
    city: 'Bilbao',
    country: 'España',
    lat: 43.2646,
    lng: -2.9277,
    followed: false,
  };
  const artistA: Artist = {
    id: 'a-belako',
    name: 'Belako',
    status: 'neutral',
    source: 'manual',
    tags: ['post-punk', 'euskal-scene'],
  };
  const artistB: Artist = {
    id: 'a-bicep',
    name: 'Bicep',
    status: 'neutral',
    source: 'manual',
    tags: ['electronic', 'uk-garage'],
  };
  const artistC: Artist = {
    id: 'a-noise',
    name: 'Orquesta Genérica',
    status: 'neutral',
    source: 'manual',
    tags: ['verbena'],
  };
  const upcomingEvent: Event = {
    id: 'ev-upcoming-1',
    title: 'Belako en Kafe Antzokia',
    kind: 'concert',
    venueId: venueBilbao.id,
    startsAt: '2027-06-15T21:00:00+02:00',
    lineup: [{ artistId: artistA.id, artistName: artistA.name }],
    source: 'kulturklik',
  };
  const pastEvent: Event = {
    id: 'ev-past-1',
    title: 'Bicep Live 2024',
    kind: 'concert',
    venueId: venueBilbao.id,
    startsAt: '2024-05-10T21:00:00+02:00',
    lineup: [{ artistId: artistB.id, artistName: artistB.name }],
    source: 'kulturklik',
  };

  return {
    seedArtists: [artistA, artistB, artistC],
    seedOptions: [],
    feed: {
      schemaVersion: 1,
      generatedAt: '2027-01-01T00:00:00Z',
      sources: ['kulturklik'],
      venues: [venueBilbao],
      artists: [artistA, artistB, artistC],
      events: [upcomingEvent, pastEvent],
    },
  };
}

test('appStore routes notifications strictly to changed domain channels', () => {
  const store = createAppStore();
  const bundle = createFixtureBundle();

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    overrides: createEmptyOverrides(),
    slot: 'main',
    todayKey: '2027-01-10',
  });

  const counts = { ui: 0, catalog: 0, user: 0, scoring: 0, all: 0 };
  store.subscribeUi(() => {
    counts.ui += 1;
  });
  store.subscribeCatalog(() => {
    counts.catalog += 1;
  });
  store.subscribeUser(() => {
    counts.user += 1;
  });
  store.subscribeScoring(() => {
    counts.scoring += 1;
  });
  store.subscribeAll(() => {
    counts.all += 1;
  });

  // 1. Ephemeral UI toggle (modal open/close) notifies ONLY ui + all
  store.dispatch({ type: 'SET_TUNER_VISIBLE', visible: false });
  assert.deepEqual(counts, { ui: 1, catalog: 0, user: 0, scoring: 0, all: 1 });

  // 2. Location loading notifies ONLY ui + all
  store.dispatch({ type: 'SET_LOCATION_LOADING', loading: true });
  assert.deepEqual(counts, { ui: 2, catalog: 0, user: 0, scoring: 0, all: 2 });

  // 3. Tuner round & radarTourSeen notify ONLY user + all (not ui, catalog, or scoring)
  store.dispatch({ type: 'SET_TUNER_ROUND', roundIndex: 2 });
  store.dispatch({ type: 'MARK_RADAR_TOUR_SEEN' });
  assert.deepEqual(counts, { ui: 2, catalog: 0, user: 2, scoring: 0, all: 4 });

  // 4. Radar preferences notify user + scoring + all (not ui or catalog)
  store.dispatch({
    type: 'SET_RADAR_PREFERENCES',
    patch: { mobility: 'local_only' },
  });
  assert.deepEqual(counts, { ui: 2, catalog: 0, user: 3, scoring: 1, all: 5 });

  // 5. Artist status toggle notifies catalog + user + scoring + all (NEVER ui)
  const prevCatalogVersion = store.getCatalogSnapshot().indices.catalogVersion;
  const prevUpcomingRef = store.getCatalogSnapshot().indices.upcomingArtistIds;
  store.dispatch({
    type: 'TOGGLE_ARTIST_STATUS',
    artistId: 'a-belako',
    targetStatus: 'love',
  });
  assert.deepEqual(counts, { ui: 2, catalog: 1, user: 4, scoring: 2, all: 6 });

  const indicesAfterLove = store.getCatalogSnapshot().indices;
  assert.equal(indicesAfterLove.catalogVersion, prevCatalogVersion);
  assert.equal(indicesAfterLove.upcomingArtistIds, prevUpcomingRef);
  assert.equal(indicesAfterLove.ratedArtistIds.has('a-belako'), true);
  assert.equal(indicesAfterLove.loveArtistIds.has('a-belako'), true);
  assert.equal(indicesAfterLove.upcomingArtistIds.has('a-belako'), true);
  assert.equal(indicesAfterLove.upcomingArtistIds.has('a-bicep'), false);
  assert.deepEqual(indicesAfterLove.ratedCounts, {
    idol: 0,
    love: 1,
    like: 0,
    muted: 0,
    total: 1,
  });

  // 5b. Upgrading directly to `idol` moves artist from loveArtistIds to idolArtistIds in O(1)
  store.dispatch({
    type: 'TOGGLE_ARTIST_STATUS',
    artistId: 'a-belako',
    targetStatus: 'idol',
  });
  const indicesAfterIdol = store.getCatalogSnapshot().indices;
  assert.equal(indicesAfterIdol.idolArtistIds.has('a-belako'), true);
  assert.equal(indicesAfterIdol.loveArtistIds.has('a-belako'), false);
  assert.deepEqual(indicesAfterIdol.ratedCounts, {
    idol: 1,
    love: 0,
    like: 0,
    muted: 0,
    total: 1,
  });

  // 6. Toggling back to neutral cleans all rated sets in O(1)
  store.dispatch({
    type: 'TOGGLE_ARTIST_STATUS',
    artistId: 'a-belako',
    targetStatus: 'idol',
  });
  assert.equal(store.getCatalogSnapshot().indices.ratedArtistIds.size, 0);
  assert.equal(store.getCatalogSnapshot().indices.idolArtistIds.size, 0);
  assert.equal(store.getCatalogSnapshot().indices.loveArtistIds.size, 0);
});

test('appStore keeps main and sandbox profile slots completely isolated and maintains intent indices', () => {
  const store = createAppStore();
  const bundle = createFixtureBundle();

  const mainOverrides = createEmptyOverrides();
  mainOverrides.onboardingCompleted = true;
  mainOverrides.artistStatuses['a-belako'] = 'love';
  mainOverrides.eventIntents['ev-upcoming-1'] = 'interested';
  mainOverrides.eventIntents['ev-past-1'] = 'attended';

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    overrides: mainOverrides,
    slot: 'main',
    todayKey: '2027-01-10',
  });

  assert.equal(store.getUserSnapshot().activeProfileSlot, 'main');
  assert.equal(store.getCatalogSnapshot().artistsById['a-belako']?.status, 'love');
  assert.equal(store.getCatalogSnapshot().indices.interestedEventIds.has('ev-upcoming-1'), true);
  assert.equal(store.getCatalogSnapshot().indices.attendedEventIds.has('ev-past-1'), true);
  assert.equal(store.getUiSnapshot().tunerModalVisible, false);

  // Switch to clean sandbox slot -> main data does not leak, onboarding opens if empty
  const sandboxOverrides = createEmptyOverrides();
  store.dispatch({
    type: 'SWITCH_PROFILE_SLOT',
    bundle,
    overrides: sandboxOverrides,
    slot: 'sandbox',
    openOnboardingIfEmpty: true,
    todayKey: '2027-01-10',
  });

  assert.equal(store.getUserSnapshot().activeProfileSlot, 'sandbox');
  assert.equal(store.getCatalogSnapshot().artistsById['a-belako']?.status, 'neutral');
  assert.equal(store.getCatalogSnapshot().indices.ratedArtistIds.size, 0);
  assert.equal(store.getCatalogSnapshot().indices.interestedEventIds.size, 0);
  assert.equal(store.getUiSnapshot().tunerModalVisible, true);
  assert.equal(store.getScoringInputSnapshot().activeProfileSlot, 'sandbox');
});

test('buildScoringContext invalidates cachedPreparedEntry on scoringWeights or activeProfileSlot changes', () => {
  resetScoringContextCache();
  const store = createAppStore();
  const bundle = createFixtureBundle();

  const overrides = createEmptyOverrides();
  overrides.onboardingCompleted = true;
  overrides.artistStatuses['a-belako'] = 'love';
  overrides.artistStatuses['a-noise'] = 'muted';
  overrides.eventIntents['ev-upcoming-1'] = 'interested';
  overrides.eventIntents['ev-past-1'] = 'attended';

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    overrides,
    slot: 'main',
    todayKey: '2027-01-10',
  });

  const baseInput = store.getScoringInputSnapshot();
  const ctx1 = buildScoringContext(baseInput);
  const ctx2 = buildScoringContext(baseInput);
  assert.equal(ctx1.prepared, ctx2.prepared, 'identical inputs must hit cache');

  // Changing scoringWeights MUST invalidate cachedPreparedEntry even when entities match
  const updatedWeights = applyRadarPreferencesToWeights(DEFAULT_SCORING_WEIGHTS, {
    ...DEFAULT_RADAR_PREFERENCES,
    mobility: 'local_only',
  });
  const ctxAfterWeights = buildScoringContext({
    ...baseInput,
    scoringWeights: updatedWeights,
  });
  assert.notEqual(
    ctxAfterWeights.prepared,
    ctx2.prepared,
    'scoringWeights change must invalidate cachedPreparedEntry'
  );

  // Changing activeProfileSlot MUST invalidate cachedPreparedEntry even with same entity refs
  const ctxAfterSlot = buildScoringContext({
    ...baseInput,
    scoringWeights: updatedWeights,
    activeProfileSlot: 'sandbox',
  });
  assert.notEqual(
    ctxAfterSlot.prepared,
    ctxAfterWeights.prepared,
    'activeProfileSlot change must invalidate cachedPreparedEntry'
  );

  // Indexed selectors and computeRadarLevel match non-indexed scan identically
  const plainInput = {
    artistsById: baseInput.artistsById,
    venuesById: baseInput.venuesById,
    eventsById: baseInput.eventsById,
    homeLocation: baseInput.homeLocation,
    scoringWeights: baseInput.scoringWeights,
    dislikedStyles: baseInput.dislikedStyles,
  };
  assert.deepEqual(
    selectLearnedTagsProfile(baseInput),
    selectLearnedTagsProfile(plainInput)
  );
  assert.deepEqual(
    selectInterestedEvents(baseInput, '2027-01-10').map((e) => e.event.id),
    selectInterestedEvents(plainInput, '2027-01-10').map((e) => e.event.id)
  );
  assert.deepEqual(
    selectAttendedEvents(baseInput).map((e) => e.event.id),
    selectAttendedEvents(plainInput).map((e) => e.event.id)
  );
  assert.deepEqual(
    selectPassedEvents(baseInput).map((e) => e.event.id),
    selectPassedEvents(plainInput).map((e) => e.event.id)
  );

  const levelIndexed = computeRadarLevel({
    artistsById: baseInput.artistsById,
    eventsById: baseInput.eventsById,
    venuesById: baseInput.venuesById,
    homeLocation: baseInput.homeLocation,
    dislikedStyles: baseInput.dislikedStyles,
    ratedArtistIds: baseInput.ratedArtistIds,
    interestedEventIds: baseInput.interestedEventIds,
    attendedEventIds: baseInput.attendedEventIds,
    catalogArtistCount: store.getCatalogSnapshot().indices.catalogArtistCount,
  });
  const levelPlain = computeRadarLevel({
    artistsById: baseInput.artistsById,
    eventsById: baseInput.eventsById,
    venuesById: baseInput.venuesById,
    homeLocation: baseInput.homeLocation,
    dislikedStyles: baseInput.dislikedStyles,
  });
  assert.deepEqual(levelIndexed, levelPlain);
});

test('SET_TAG_OVERRIDE neutralizes/mutes/restores learned tags without altering artist votes, and clean catalog tags supersede stale addedArtists tags', () => {
  resetScoringContextCache();
  const store = createAppStore();
  const bundle = createFixtureBundle();

  // Simulate an existing user profile whose persisted `addedArtists` snapshot still carries a polluted `rap` tag
  const staleOverrides = createEmptyOverrides();
  staleOverrides.artistStatuses['a-belako'] = 'love';
  staleOverrides.addedArtists['a-belako'] = {
    id: 'a-belako',
    name: 'Belako',
    status: 'love',
    source: 'manual',
    tags: ['post-punk', 'euskal-scene', 'rap'],
  };

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    overrides: staleOverrides,
    slot: 'main',
    todayKey: '2027-01-10',
  });

  // 1. Clean catalog tags win over stale persisted `addedArtists.tags` (no stale `rap` leaks back)
  const belakoTags = store.getCatalogSnapshot().artistsById['a-belako'].tags;
  assert.ok(belakoTags.includes('post-punk'));
  assert.ok(!belakoTags.includes('rap'));

  let profile = selectLearnedTagsProfile(store.getScoringInputSnapshot());
  assert.ok(profile.positive.some((t) => t.key === 'post-punk'));
  assert.ok(!profile.positive.some((t) => t.key === 'rap'));

  // 2. Neutralizing `post-punk` moves it to `ignored` and removes it from `positiveWeights` without changing Belako's `love` vote
  const ctxBefore = buildScoringContext(store.getScoringInputSnapshot());
  assert.equal(ctxBefore.prepared?.tagProfile.positiveWeights.get('post-punk'), 2);

  store.dispatch({
    type: 'SET_TAG_OVERRIDE',
    tag: 'post-punk',
    override: 'neutral',
  });

  assert.equal(store.getCatalogSnapshot().artistsById['a-belako'].status, 'love');
  profile = selectLearnedTagsProfile(store.getScoringInputSnapshot());
  assert.ok(!profile.positive.some((t) => t.key === 'post-punk'));
  assert.ok(profile.ignored.some((t) => t.key === 'post-punk'));
  const ctxNeutral = buildScoringContext(store.getScoringInputSnapshot());
  assert.notEqual(ctxNeutral.prepared, ctxBefore.prepared);
  assert.equal(ctxNeutral.prepared?.tagProfile.positiveWeights.has('post-punk'), false);

  // 3. Muting `post-punk` moves it to `muted` and adds it to `explicitDislikedTags`
  store.dispatch({
    type: 'SET_TAG_OVERRIDE',
    tag: 'post-punk',
    override: 'muted',
  });
  profile = selectLearnedTagsProfile(store.getScoringInputSnapshot());
  assert.ok(profile.muted.some((t) => t.key === 'post-punk' && t.overridden));
  const ctxMuted = buildScoringContext(store.getScoringInputSnapshot());
  assert.equal(ctxMuted.prepared?.tagProfile.explicitDislikedTags.has('post-punk'), true);

  // 4. Restoring (`null`) brings `post-punk` right back to `positive`
  store.dispatch({
    type: 'SET_TAG_OVERRIDE',
    tag: 'post-punk',
    override: null,
  });
  profile = selectLearnedTagsProfile(store.getScoringInputSnapshot());
  assert.ok(profile.positive.some((t) => t.key === 'post-punk'));
  assert.equal(profile.ignored.length, 0);
  assert.equal(profile.muted.length, 0);
});

test('savedEvents snapshots preserve attended/interested history after event ages out of feed, and backup export/import + past archive merge work cleanly', () => {
  resetScoringContextCache();
  const store = createAppStore();
  const bundle = createFixtureBundle();

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    overrides: createEmptyOverrides(),
    slot: 'main',
    todayKey: '2027-01-10',
  });

  // Mark event as `attended` ("Fui") -> snapshot must be stored in overrides.savedEvents
  store.dispatch({
    type: 'TOGGLE_EVENT_INTENT',
    eventId: 'ev-upcoming-1',
    intent: 'attended',
  });
  const savedAfterMark = store.getUserSnapshot().overrides.savedEvents ?? {};
  assert.ok(savedAfterMark['ev-upcoming-1'], 'attended event must be snapshotted locally');

  // Export profile backup JSON and validate roundtrip parsing
  const backupJson = serializeProfileBackup(store.getUserSnapshot().overrides, 'main');
  const parsedBackup = parseProfileBackupJson(backupJson);
  assert.equal(parsedBackup.ok, true);
  if (!parsedBackup.ok) return;
  assert.equal(parsedBackup.summary.attendedEvents, 1);
  assert.equal(parsedBackup.summary.savedEventSnapshots, 1);

  // Simulate future feed refresh where `ev-upcoming-1` has expired and been removed from `events.json`
  const futureBundle: RawSeedBundle = {
    ...bundle,
    feed: {
      ...bundle.feed,
      generatedAt: '2027-03-01T05:23:00Z',
      events: bundle.feed.events.filter((e) => e.id !== 'ev-upcoming-1'),
    },
  };

  store.dispatch({
    type: 'IMPORT_OVERRIDES',
    bundle: futureBundle,
    overrides: parsedBackup.overrides,
    todayKey: '2027-03-01',
  });

  // Even though `ev-upcoming-1` is gone from `events.json`, personal history still contains it!
  const restoredEvent = store.getCatalogSnapshot().eventsById['ev-upcoming-1'];
  assert.ok(restoredEvent, 'snapshotted attended event must survive feed expiration');
  assert.equal(restoredEvent.intent, 'attended');
  assert.ok(
    selectAttendedEvents(store.getScoringInputSnapshot()).some(
      (s) => s.event.id === 'ev-upcoming-1'
    )
  );

  // Past archive URL resolution & expansion + MERGE_PAST_ARCHIVE
  assert.equal(
    resolvePastArchiveUrl('https://danibasauri.github.io/radar-conciertos/events.json'),
    'https://danibasauri.github.io/radar-conciertos/past-events.json'
  );
  const expanded = expandCompactPastEvents({
    schemaVersion: 1,
    updatedAt: '2027-03-01T05:23:00Z',
    events: [
      {
        id: 'past-lumiere-1',
        t: 'Alva DJ',
        k: 'club',
        s: '2027-01-09T23:00:00+01:00',
        v: 'v-lumiere',
        vn: 'Lumiere',
        c: 'Bilbao',
        lat: 43.2617,
        lng: -2.9255,
        l: ['Alva DJ'],
        src: 'venues_json',
      },
    ],
  });
  store.dispatch({
    type: 'MERGE_PAST_ARCHIVE',
    events: expanded.events,
    venues: expanded.venues,
  });
  const archived = store.getCatalogSnapshot().eventsById['past-lumiere-1'];
  assert.ok(archived);
  assert.equal(archived.source, 'past_archive');
  assert.equal(archived.venueName, 'Lumiere');
});

test('stale persisted addedArtists typos and Live suffixes (Red Hot Chilli Peppers, Bicep Live) collapse into canonical catalog artists without zombie duplicates', () => {
  const store = createAppStore();
  const baseBundle = createFixtureBundle();
  const rhcpCanonical: Artist = {
    id: 'a-rhcp',
    name: 'Red Hot Chili Peppers',
    status: 'neutral',
    source: 'manual',
    tags: ['rock', 'funk-rock'],
  };
  const bundle: RawSeedBundle = {
    ...baseBundle,
    feed: {
      ...baseBundle.feed,
      artists: [...baseBundle.feed.artists, rhcpCanonical],
    },
  };

  const overrides = createEmptyOverrides();
  overrides.addedArtists['a-live-red-hot-chilli-peppers'] = {
    id: 'a-live-red-hot-chilli-peppers',
    name: 'Red Hot Chilli Peppers',
    status: 'like',
    source: 'manual',
    tags: ['rock'],
  };
  overrides.artistStatuses['a-live-red-hot-chilli-peppers'] = 'like';

  overrides.addedArtists['a-live-bicep-live'] = {
    id: 'a-live-bicep-live',
    name: 'Bicep Live',
    status: 'like',
    source: 'manual',
    tags: ['electronic'],
  };
  overrides.artistStatuses['a-live-bicep-live'] = 'like';
  overrides.artistStatuses['a-bicep'] = 'idol';

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    slot: 'main',
    overrides,
    todayKey: '2027-02-01',
  });

  const artistsById = store.getCatalogSnapshot().artistsById;
  // Neither zombie duplicate should exist as a separate artist in the catalog
  assert.equal(artistsById['a-live-red-hot-chilli-peppers'], undefined);
  assert.equal(artistsById['a-live-bicep-live'], undefined);
  // Canonical artists keep the highest-precedence merged vote
  assert.equal(artistsById['a-rhcp']?.status, 'like');
  assert.equal(artistsById['a-bicep']?.status, 'idol');
  assert.equal(store.getCatalogSnapshot().indices.ratedCounts.like, 1);
  assert.equal(store.getCatalogSnapshot().indices.ratedCounts.idol, 1);
});

test('P0 store regressions: MERGE_PAST_ARCHIVE updates derived indices, UPSERT_ARTIST snapshots a-live-* ratings, MERGE_SIMILAR_ARTISTS preserves catalogVersion, and backup validation rejects malformed JSON safely', () => {
  const store = createAppStore();
  const baseBundle = createFixtureBundle();
  const liveArtist: Artist = {
    id: 'a-live-ephemeral-band',
    name: 'Ephemeral Band',
    status: 'neutral',
    source: 'manual',
    tags: ['shoegaze'],
  };
  const noSimArtist: Artist = {
    id: 'a-live-no-sim-yet',
    name: 'No Sim Yet',
    status: 'neutral',
    source: 'manual',
    tags: ['electronic'],
  };
  const bundle: RawSeedBundle = {
    ...baseBundle,
    feed: {
      ...baseBundle.feed,
      artists: [...baseBundle.feed.artists, liveArtist, noSimArtist],
    },
  };
  const overrides = createEmptyOverrides();
  overrides.eventIntents['ev-past-remote-1'] = 'attended';

  store.dispatch({
    type: 'HYDRATE',
    bundle,
    slot: 'main',
    overrides,
    todayKey: '2027-02-01',
  });

  // 1. UPSERT_ARTIST on an existing a-live-* artist must persist snapshot in addedArtists
  store.dispatch({
    type: 'UPSERT_ARTIST',
    artist: {
      ...liveArtist,
      status: 'love',
      similarArtists: ['Slowdive'],
    },
  });
  assert.equal(
    store.getUserSnapshot().overrides.addedArtists['a-live-ephemeral-band']?.status,
    'love'
  );
  assert.deepEqual(
    store.getCatalogSnapshot().artistsById['a-live-ephemeral-band']?.similarArtists,
    ['Slowdive']
  );

  // 2. MERGE_SIMILAR_ARTISTS must NOT bump catalogVersion
  const versionBeforeSim = store.getCatalogSnapshot().indices.catalogVersion;
  store.dispatch({
    type: 'MERGE_SIMILAR_ARTISTS',
    byKey: { 'no sim yet': ['Four Tet', 'Overmono'] },
  });
  assert.equal(
    store.getCatalogSnapshot().indices.catalogVersion,
    versionBeforeSim
  );
  assert.deepEqual(
    store.getCatalogSnapshot().artistsById['a-live-no-sim-yet']?.similarArtists,
    ['Four Tet', 'Overmono']
  );

  // 3. MERGE_PAST_ARCHIVE updates artistIdByNormName, catalogArtistCount, and attendedEventIds
  const countBeforeArchive = store.getCatalogSnapshot().indices.catalogArtistCount;
  store.dispatch({
    type: 'MERGE_PAST_ARCHIVE',
    venues: [
      {
        id: 'v-past-venue',
        name: 'Sala Pasada',
        city: 'Bilbao',
        country: 'España',
        lat: 43.26,
        lng: -2.93,
        followed: false,
      },
    ],
    events: [
      {
        id: 'ev-past-remote-1',
        title: 'Archived Band',
        kind: 'concert',
        venueId: 'v-past-venue',
        startsAt: '2026-05-10T21:00:00+02:00',
        source: 'past_archive',
        lineup: [
          {
            artistId: 'a-live-archived-band',
            artistName: 'Archived Band',
            role: 'headliner',
          },
        ],
      },
    ],
  });
  const afterArchive = store.getCatalogSnapshot();
  assert.equal(
    afterArchive.indices.artistIdByNormName.get('archived band'),
    'a-live-archived-band'
  );
  assert.equal(afterArchive.indices.catalogArtistCount, countBeforeArchive + 1);
  assert.equal(
    afterArchive.indices.attendedEventIds.has('ev-past-remote-1'),
    true
  );

  // 4. parseProfileBackupJson rejects array overrides and sanitizes broken addedArtists
  const badArrayRes = parseProfileBackupJson('{"schemaVersion":1,"overrides":[]}');
  assert.equal(badArrayRes.ok, false);

  const corruptRes = parseProfileBackupJson(
    JSON.stringify({
      schemaVersion: 1,
      overrides: {
        artistStatuses: { 'a-ok': 'idol', 'a-bad': 'hacked_status' },
        addedArtists: {
          'a-broken': { id: 'a-broken' }, // missing name/tags -> dropped safely
          'a-valid': {
            id: 'a-valid',
            name: 'Valid Artist',
            status: 'love',
            tags: ['indie', 42],
          },
        },
      },
    })
  );
  assert.equal(corruptRes.ok, true);
  if (corruptRes.ok) {
    assert.equal(corruptRes.overrides.artistStatuses['a-ok'], 'idol');
    assert.equal(corruptRes.overrides.artistStatuses['a-bad'], undefined);
    assert.equal(corruptRes.overrides.addedArtists['a-broken'], undefined);
    assert.deepEqual(corruptRes.overrides.addedArtists['a-valid']?.tags, ['indie']);
  }
});

test('Radar scope effort filter is strictly cumulative from LOCAL to EUROPA and selectRadarByDay caches identical queries', () => {
  resetScoringContextCache();

  // Regression guard: EUROPA (scopeIndex 3) must return `null` (unlimited), never coalesce to `0` (LOCAL)
  assert.equal(getMaxEffortTierForScope(0), 0);
  assert.equal(getMaxEffortTierForScope(1), 1);
  assert.equal(getMaxEffortTierForScope(2), 2);
  assert.equal(getMaxEffortTierForScope(3), null);
  assert.equal(findTightestScopeForEffort(0), 0);
  assert.equal(findTightestScopeForEffort(2), 2);
  assert.equal(findTightestScopeForEffort(3), 3);
  assert.equal(findTightestScopeForEffort(4), 3);

  const venuesById: Record<string, Venue> = {
    'v-bilbao': {
      id: 'v-bilbao',
      name: 'Kafe Antzokia',
      city: 'Bilbao',
      country: 'España',
      lat: 43.2646,
      lng: -2.9277,
      followed: false,
    },
    'v-donostia': {
      id: 'v-donostia',
      name: 'Dabadaba',
      city: 'Donostia',
      country: 'España',
      lat: 43.3215,
      lng: -1.9765,
      followed: false,
    },
    'v-madrid': {
      id: 'v-madrid',
      name: 'La Riviera',
      city: 'Madrid',
      country: 'España',
      lat: 40.4167,
      lng: -3.722,
      followed: false,
    },
    'v-london': {
      id: 'v-london',
      name: 'Brixton Academy',
      city: 'London',
      country: 'UK',
      lat: 51.4651,
      lng: -0.1149,
      followed: false,
    },
  };
  const artist: Artist = {
    id: 'a-headliner',
    name: 'Headliner',
    status: 'idol',
    source: 'manual',
    tags: ['electronic'],
  };
  const eventsById: Record<string, Event> = {
    'ev-local': {
      id: 'ev-local',
      title: 'Local Gig',
      kind: 'concert',
      venueId: 'v-bilbao',
      startsAt: '2027-06-20T21:00:00+02:00',
      lineup: [{ artistId: artist.id }],
      source: 'kulturklik',
    },
    'ev-near': {
      id: 'ev-near',
      title: 'Near Gig',
      kind: 'concert',
      venueId: 'v-donostia',
      startsAt: '2027-06-20T21:00:00+02:00',
      lineup: [{ artistId: artist.id }],
      source: 'kulturklik',
    },
    'ev-weekend': {
      id: 'ev-weekend',
      title: 'Weekend Gig',
      kind: 'concert',
      venueId: 'v-madrid',
      startsAt: '2027-06-20T21:00:00+02:00',
      lineup: [{ artistId: artist.id }],
      source: 'kulturklik',
    },
    'ev-europe': {
      id: 'ev-europe',
      title: 'Europe Gig',
      kind: 'concert',
      venueId: 'v-london',
      startsAt: '2027-06-20T21:00:00+02:00',
      lineup: [{ artistId: artist.id }],
      source: 'skiddle',
    },
  };

  const input = {
    artistsById: { [artist.id]: artist },
    venuesById,
    eventsById,
    homeLocation: { city: 'Bilbao', lat: 43.263, lng: -2.935 },
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
  };

  const opts = {
    filter: 'all' as const,
    maxDistanceKm: null,
    fromDateKey: '2027-06-01',
    includeDistantNoise: true,
  };
  const first = selectRadarByDay(input, opts);
  const second = selectRadarByDay(input, opts);
  assert.equal(first, second, 'Identical selectRadarByDay call should hit O(1) cache');

  const countForScope = (idx: 0 | 1 | 2 | 3) =>
    filterDaySectionsByEffort(
      first,
      getMaxEffortTierForScope(idx),
      DEFAULT_SCORING_WEIGHTS
    )[0]?.events.length ?? 0;

  assert.equal(countForScope(0), 1); // LOCAL
  assert.equal(countForScope(1), 2); // LOCAL + CERCA
  assert.equal(countForScope(2), 3); // LOCAL + CERCA + ESCAPADA
  assert.equal(countForScope(3), 4); // LOCAL + CERCA + ESCAPADA + EUROPA
});

test('all 5 affinity palettes define calibrated tiers and map scores cleanly', () => {
  assert.equal(AFFINITY_PALETTE_LIST.length, 5);
  assert.equal(parseAffinityPaletteId('pulso'), 'pulso');
  assert.equal(parseAffinityPaletteId('espectro'), 'espectro');
  assert.equal(parseAffinityPaletteId('sonar'), 'sonar');
  assert.equal(parseAffinityPaletteId('minimal'), 'minimal');
  assert.equal(parseAffinityPaletteId('brasa'), 'brasa');
  assert.equal(parseAffinityPaletteId('unknown'), null);

  for (const palette of AFFINITY_PALETTE_LIST) {
    assert.equal(
      getEventAffinityMetaForTiers(0, palette.affinityTiers).label,
      'SIN SEÑAL'
    );
    assert.equal(
      getEventAffinityMetaForTiers(25, palette.affinityTiers).label,
      'EN RADAR'
    );
    assert.equal(
      getEventAffinityMetaForTiers(60, palette.affinityTiers).label,
      'PINTA BIEN'
    );
    assert.equal(
      getEventAffinityMetaForTiers(120, palette.affinityTiers).label,
      'PLANAZO'
    );
    const peak = getEventAffinityMetaForTiers(250, palette.affinityTiers);
    assert.equal(peak.label, 'IMPERDIBLE');
    assert.equal(peak.barColor, palette.thermal.peak.solid);
    assert.ok(peak.cellBg.startsWith('#'));
    assert.ok(peak.cellBorder.startsWith('#'));
  }
});
