import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRadarPreferencesToWeights,
  DEFAULT_RADAR_PREFERENCES,
  DEFAULT_SCORING_WEIGHTS,
} from '../scoring';
import type { Artist, Event, Venue } from '../types';
import { computeRadarLevel } from '../utils/radarLevel';
import { createEmptyOverrides } from './appCatalogMerge';
import { createAppStore } from './appStore';
import type { RawSeedBundle } from './appStoreTypes';
import {
  buildScoringContext,
  resetScoringContextCache,
  selectAttendedEvents,
  selectInterestedEvents,
  selectLearnedTagsProfile,
  selectPassedEvents,
} from './selectors';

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
    love: 1,
    like: 0,
    muted: 0,
    total: 1,
  });

  // 6. Toggling back to neutral cleans all rated sets in O(1)
  store.dispatch({
    type: 'TOGGLE_ARTIST_STATUS',
    artistId: 'a-belako',
    targetStatus: 'love',
  });
  assert.equal(store.getCatalogSnapshot().indices.ratedArtistIds.size, 0);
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
