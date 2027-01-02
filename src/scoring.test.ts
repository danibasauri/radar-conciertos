import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyRadarPreferencesToWeights,
  BILBAO_HOME_LOCATION,
  buildMonthlyHeatmap,
  classifyTravelEffortTier,
  computeAmbientDistanceFactor,
  computeDistancePenalty,
  computeWeekdayDistancePenalty,
  DEFAULT_RADAR_PREFERENCES,
  DEFAULT_SCORING_WEIGHTS,
  evaluateTravelEffort,
  explainArtistScore,
  filterDaySectionsByDistance,
  filterDaySectionsByEffort,
  findCalibrationCandidates,
  getEventDateKeys,
  groupEventsByDay,
  haversineDistanceKm,
  HEAT_FLAME_MIN_INTENSITY,
  heatIntensityToColor,
  isFlameHeatIntensity,
  isUnannouncedLineupEvent,
  isWeekdayDateKey,
  isWorkdayEvent,
  normalizeArtistGraphKey,
  normalizeHeatIntensity,
  prepareScoringData,
  rankEvents,
  scoreEvent,
  type ScoringContext,
} from './scoring';
import { areArtistLabelsEquivalent } from './adapters/shared/artistEquivalence';
import type { Artist, Event, Venue } from './types';

const bilbaoFollowedVenue: Venue = {
  id: 'v-bilborock',
  name: 'Bilborock',
  city: 'Bilbao',
  country: 'España',
  lat: 43.2577,
  lng: -2.9254,
  followed: true,
};

const donostiaVenue: Venue = {
  id: 'v-dabadaba',
  name: 'Dabadaba',
  city: 'Donostia',
  country: 'España',
  lat: 43.3186,
  lng: -1.9756,
  followed: false,
};

const londonVenue: Venue = {
  id: 'v-roundhouse',
  name: 'Roundhouse',
  city: 'Londres',
  country: 'Reino Unido',
  lat: 51.5432,
  lng: -0.1518,
  followed: false,
};

const manchesterVenue: Venue = {
  id: 'v-manchester',
  name: 'New Century Hall',
  city: 'Mánchester',
  country: 'Reino Unido',
  lat: 53.4871,
  lng: -2.2403,
  followed: false,
};

const amsterdamVenue: Venue = {
  id: 'v-amsterdamse-bos',
  name: 'Amsterdamse Bos',
  city: 'Ámsterdam',
  country: 'Países Bajos',
  lat: 52.3136,
  lng: 4.8303,
  followed: false,
};

const berlinVenue: Venue = {
  id: 'v-berghain',
  name: 'Berghain',
  city: 'Berlín',
  country: 'Alemania',
  lat: 52.5111,
  lng: 13.443,
  followed: false,
};

const vitoriaVenue: Venue = {
  id: 'v-jimmy-jazz',
  name: 'Jimmy Jazz Gasteiz',
  city: 'Vitoria-Gasteiz',
  country: 'España',
  lat: 42.8475,
  lng: -2.6716,
  followed: false,
};

const venuesById: Record<string, Venue> = {
  'v-bilborock': bilbaoFollowedVenue,
  'v-dabadaba': donostiaVenue,
  'v-jimmy-jazz': vitoriaVenue,
  'v-roundhouse': londonVenue,
  'v-manchester': manchesterVenue,
  'v-amsterdamse-bos': amsterdamVenue,
  'v-berghain': berlinVenue,
};

function makeArtists(): Record<string, Artist> {
  return {
    floatingPoints: {
      id: 'floatingPoints',
      name: 'Floating Points',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'modular', 'uk-electronic'],
    },
    benUfo: {
      id: 'benUfo',
      name: 'Ben UFO',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'uk-garage', 'club'],
    },
    fourTet: {
      id: 'fourTet',
      name: 'Four Tet',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'house', 'uk-electronic'],
    },
    bicep: {
      id: 'bicep',
      name: 'Bicep',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'breakbeat', 'uk-electronic'],
    },
    shantiCeleste: {
      id: 'shantiCeleste',
      name: 'Shanti Celeste',
      status: 'like',
      source: 'manual',
      tags: ['electronic', 'house', 'club'],
    },
    callSuper: {
      id: 'callSuper',
      name: 'Call Super',
      status: 'like',
      source: 'manual',
      tags: ['electronic', 'club', 'uk-electronic'],
    },
    caribou: {
      id: 'caribou',
      name: 'Caribou',
      status: 'like',
      source: 'manual',
      tags: ['electronic', 'house'],
    },
    localElectronicNew: {
      id: 'localElectronicNew',
      name: 'Nuevo Proyecto Electrónico Bilbao',
      status: 'neutral',
      source: 'manual',
      tags: ['electronic', 'uk-garage'],
    },
    localUnknown: {
      id: 'localUnknown',
      name: 'Banda Desconocida',
      status: 'neutral',
      source: 'manual',
      tags: [],
    },
    localSuggested: {
      id: 'localSuggested',
      name: 'Rival Consoles',
      status: 'neutral',
      source: 'suggested',
      tags: ['electronic', 'modular'],
    },
    mutedTribute: {
      id: 'mutedTribute',
      name: 'Fito Tributo',
      status: 'muted',
      source: 'manual',
      tags: ['tributo', 'rock'],
    },
    mutedTribute2: {
      id: 'mutedTribute2',
      name: 'Queen Tributo',
      status: 'muted',
      source: 'manual',
      tags: ['tributo', 'rock'],
    },
    mutedTribute3: {
      id: 'mutedTribute3',
      name: 'Extremoduro Tributo',
      status: 'muted',
      source: 'manual',
      tags: ['tributo', 'rock'],
    },
    otherTribute: {
      id: 'otherTribute',
      name: 'Tributo Héroes',
      status: 'neutral',
      source: 'manual',
      tags: ['tributo', 'rock'],
    },
  };
}

test('distance penalty curve is continuous (0 local <=15km, steeper regional, extra weekday surcharge Mon-Thu)', () => {
  assert.equal(computeDistancePenalty(2), 0);
  assert.equal(computeDistancePenalty(15), 0);

  const vitoriaKm = haversineDistanceKm(BILBAO_HOME_LOCATION, vitoriaVenue);
  const vitoriaPen = computeDistancePenalty(vitoriaKm);
  assert.ok(vitoriaPen <= -18 && vitoriaPen >= -25, `expected -18..-25 for Vitoria, got ${vitoriaPen}`);

  const donostiaKm = haversineDistanceKm(BILBAO_HOME_LOCATION, donostiaVenue);
  const donostiaPen = computeDistancePenalty(donostiaKm);
  assert.ok(donostiaPen <= -29 && donostiaPen >= -36, `expected -29..-36 for Donostia, got ${donostiaPen}`);

  const londonKm = haversineDistanceKm(BILBAO_HOME_LOCATION, londonVenue);
  const londonPen = computeDistancePenalty(londonKm);
  assert.ok(londonPen <= -60 && londonPen >= -76, `expected -60..-76 for London, got ${londonPen}`);

  const extremePen = computeDistancePenalty(5000);
  assert.equal(extremePen, -DEFAULT_SCORING_WEIGHTS.distanceAbsoluteMaxPenalty);

  // Workday window: Sun >= 17:00 through Wed (Thu, Fri, Sat, and Sun < 17:00 are NOT workdays)
  assert.equal(isWeekdayDateKey('2027-03-08'), true);  // Mon
  assert.equal(isWeekdayDateKey('2027-03-09'), true);  // Tue
  assert.equal(isWeekdayDateKey('2027-03-10'), true);  // Wed
  assert.equal(isWeekdayDateKey('2027-03-11'), false); // Thu (willing to sacrifice sleep)
  assert.equal(isWeekdayDateKey('2027-03-12'), false); // Fri
  assert.equal(isWeekdayDateKey('2027-03-13'), false); // Sat
  assert.equal(isWeekdayDateKey('2027-03-14'), false); // Sun (date-only; depends on hour)

  const tueGig = { kind: 'concert' as const, startsAt: '2027-03-09T21:00:00+01:00' };
  const wedGig = { kind: 'concert' as const, startsAt: '2027-03-10T20:00:00+01:00' };
  const thuGig = { kind: 'concert' as const, startsAt: '2027-03-11T21:00:00+01:00' };
  const satGig = { kind: 'concert' as const, startsAt: '2027-03-13T21:00:00+01:00' };
  const sunAfterClub = { kind: 'club' as const, startsAt: '2027-03-14T00:30:00+01:00' };
  const sunVermouth = { kind: 'concert' as const, startsAt: '2027-03-14T12:30:00+01:00' };
  const sunEvening = { kind: 'concert' as const, startsAt: '2027-03-14T18:30:00+01:00' };

  assert.equal(isWorkdayEvent('2027-03-09', tueGig), true);
  assert.equal(isWorkdayEvent('2027-03-10', wedGig), true);
  assert.equal(isWorkdayEvent('2027-03-11', thuGig), false);
  assert.equal(isWorkdayEvent('2027-03-13', satGig), false);
  assert.equal(isWorkdayEvent('2027-03-14', sunAfterClub), false);
  assert.equal(isWorkdayEvent('2027-03-14', sunVermouth), false);
  assert.equal(isWorkdayEvent('2027-03-14', sunEvening), true);

  assert.equal(computeWeekdayDistancePenalty(5, '2027-03-09', tueGig), 0);
  assert.equal(computeWeekdayDistancePenalty(donostiaKm, '2027-03-09', tueGig), -22);
  assert.equal(computeWeekdayDistancePenalty(vitoriaKm, '2027-03-10', wedGig), -22);
  assert.equal(computeWeekdayDistancePenalty(donostiaKm, '2027-03-11', thuGig), 0);
  assert.equal(computeWeekdayDistancePenalty(donostiaKm, '2027-03-13', satGig), 0);
  assert.equal(computeWeekdayDistancePenalty(donostiaKm, '2027-03-14', sunVermouth), 0);
  assert.equal(computeWeekdayDistancePenalty(donostiaKm, '2027-03-14', sunEvening), -22);

  // Ambient distance retention: 100% locally (<= 15 km), decays to 0 by 30 km on workday nights
  // (Sun >= 17:00 .. Wed) and by 75 km on Thu..Sat & Sun < 17:00
  assert.equal(computeAmbientDistanceFactor(10, '2027-03-09', tueGig), 1);
  assert.equal(computeAmbientDistanceFactor(38, '2027-03-09', tueGig), 0);
  assert.equal(computeAmbientDistanceFactor(38, '2027-03-14', sunEvening), 0);
  const thuAretxabaletaFactor = computeAmbientDistanceFactor(38, '2027-03-11', thuGig);
  assert.ok(thuAretxabaletaFactor > 0.5 && thuAretxabaletaFactor < 0.7);
  const sunVermouthFactor = computeAmbientDistanceFactor(38, '2027-03-14', sunVermouth);
  assert.ok(sunVermouthFactor > 0.5 && sunVermouthFactor < 0.7);
  assert.equal(computeAmbientDistanceFactor(78, '2027-03-13', satGig), 0);

  // Multi-day festival running Fri..Sun is exempt even on Sunday evening
  const weekendFest = {
    kind: 'festival' as const,
    startsAt: '2027-07-09T16:00:00+02:00', // Fri
    endsAt: '2027-07-11T23:59:00+02:00', // Sun
  };
  assert.equal(computeWeekdayDistancePenalty(donostiaKm, '2027-07-11', weekendFest), 0);
});

test('unified scoring matches key product scenarios: Bilbao idol, Dekmantel, Eat Your Own Ears, Bilborock 3-band, London like filtered', () => {
  const artistsById = makeArtists();

  const events: Event[] = [
    // 1. Floating Points (love) in Bilbao followed venue -> top red score (~125)
    {
      id: 'ev-fp-bilbao',
      title: 'Floating Points',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-03-10T21:00:00+01:00',
      source: 'mock',
      lineup: [{ artistId: 'floatingPoints', role: 'headliner' }],
    },
    // 2. Dekmantel in Amsterdam (~1150 km) with 3 love + 2 like -> high red score (~110+)
    {
      id: 'ev-dekmantel',
      title: 'Dekmantel Festival',
      kind: 'festival',
      venueId: 'v-amsterdamse-bos',
      startsAt: '2027-07-30T13:00:00+02:00',
      endsAt: '2027-08-01T23:59:00+02:00',
      source: 'mock',
      lineup: [
        { artistId: 'floatingPoints' },
        { artistId: 'fourTet' },
        { artistId: 'bicep' },
        { artistId: 'shantiCeleste' },
        { artistId: 'callSuper' },
      ],
    },
    // 3. Eat Your Own Ears Manchester (~1140 km): Ben UFO (love) + Shanti Celeste (like) + Call Super (like) -> strong travel score (~65-75)
    {
      id: 'ev-eyoe-mcr',
      title: 'Eat Your Own Ears: Ben UFO + Shanti Celeste + Call Super',
      kind: 'club',
      venueId: 'v-manchester',
      startsAt: '2027-02-20T22:00:00Z',
      source: 'mock',
      lineup: [
        { artistId: 'benUfo' },
        { artistId: 'shantiCeleste' },
        { artistId: 'callSuper' },
      ],
    },
    // 4. Local Bilborock 3-band night with 1 tag-matched neutral electronic artist + 2 unknowns -> warm local score (~50-60)
    {
      id: 'ev-bilborock-3',
      title: 'Bilborock Electrónica Local',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-02-20T20:30:00+01:00',
      source: 'ultrasonicos',
      lineup: [
        { artistId: 'localElectronicNew' },
        { artistId: 'localUnknown' },
      ],
    },
    // 5. Unknown band in followed venue -> modest local score (25)
    {
      id: 'ev-bilborock-unknown',
      title: 'Banda Desconocida',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-02-20T22:30:00+01:00',
      source: 'ultrasonicos',
      lineup: [{ artistId: 'localUnknown' }],
    },
    // 6. Solo `like` artist (Caribou, 55) in London (~950 km) -> negative net score, filtered out as distant noise
    {
      id: 'ev-caribou-london',
      title: 'Caribou',
      kind: 'concert',
      venueId: 'v-roundhouse',
      startsAt: '2027-04-12T20:00:00+01:00',
      source: 'mock',
      lineup: [{ artistId: 'caribou' }],
    },
    // 7. Muted artist solo event -> excluded completely
    {
      id: 'ev-muted-direct',
      title: 'Fito Tributo',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-02-20T21:00:00+01:00',
      source: 'ultrasonicos',
      lineup: [{ artistId: 'mutedTribute' }],
    },
    // 8. Another tribute event -> penalized heavily by muted `tributo` category even at followed venue
    {
      id: 'ev-other-tribute',
      title: 'Tributo Héroes',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-02-20T21:30:00+01:00',
      source: 'ultrasonicos',
      lineup: [{ artistId: 'otherTribute' }],
      inferredTags: ['tributo'],
    },
  ];

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: events,
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const ranked = rankEvents(events, ctx, DEFAULT_SCORING_WEIGHTS);
  const ids = ranked.map((r) => r.event.id);

  // Direct muted and distant solo-like noise are excluded
  assert.ok(!ids.includes('ev-muted-direct'));
  assert.ok(!ids.includes('ev-caribou-london'));

  // Exact relative order matches intuition (Dekmantel 3 love + 2 like in Amsterdam > single local love in Bilbao now that followedVenueBonus is removed)
  assert.deepEqual(ids, [
    'ev-dekmantel',
    'ev-fp-bilbao',
    'ev-eyoe-mcr',
    'ev-bilborock-3',
    'ev-bilborock-unknown',
    'ev-other-tribute',
  ]);

  // Verify specific score properties
  const dekmantel = ranked[0];
  assert.ok(dekmantel.score >= 220, `Dekmantel (3 love + 2 like) should reach flame tier (>= 220), got ${dekmantel.score}`);

  const fpBilbao = ranked[1];
  assert.equal(fpBilbao.score, 100); // 100 love, no followedVenueBonus

  const eyoe = ranked[2];
  assert.ok(eyoe.score >= 25 && eyoe.score < fpBilbao.score, `EYOE Manchester (1 love + 2 like, Tier 3 -130) should stay visible below Bilbao solo love, got ${eyoe.score}`);

  const bilborockTagMatch = ranked[3];
  assert.ok(
    bilborockTagMatch.breakdown.positiveTagPoints > 0,
    'Unknown local artist with matching tags should get positive tag lift'
  );
  assert.ok(bilborockTagMatch.score > ranked[4].score);
  assert.equal(ranked[4].score, 0); // unknown local band without venue bonus

  const otherTribute = ranked[5];
  // Matches organically learned muted subgenre 'tributo' (3 muted tributes -> -18), while broad 'rock' is NOT auto-penalized
  assert.equal(
    otherTribute.breakdown.negativeTagPoints,
    -DEFAULT_SCORING_WEIGHTS.mutedGenrePenalty
  );
  assert.equal(otherTribute.breakdown.positiveTagPoints, 0);
  assert.ok(otherTribute.score < 0);
});

test('local vs travel calibration: local `interested` never inflates into Europe, distant `passed` dampens far events without hurting Bilbao', () => {
  const artistsById = makeArtists();

  const localInterest1: Event = {
    id: 'ev-caribou-bilbao-1',
    title: 'Caribou',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-01-10T21:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'caribou' }],
    intent: 'interested',
  };
  const localInterest2: Event = {
    id: 'ev-caribou-bilbao-2',
    title: 'Caribou',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-01-18T21:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'caribou' }],
    intent: 'interested',
  };
  const localFuture: Event = {
    id: 'ev-caribou-bilbao-3',
    title: 'Caribou',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-02-01T21:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'caribou' }],
  };
  const londonCaribou: Event = {
    id: 'ev-caribou-london',
    title: 'Caribou',
    kind: 'concert',
    venueId: 'v-roundhouse',
    startsAt: '2027-03-01T20:00:00Z',
    source: 'mock',
    lineup: [{ artistId: 'caribou' }],
  };

  const ctxLocalHeavy: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [localInterest1, localInterest2, localFuture, londonCaribou],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  // Caribou gets capped local boost in Bilbao
  const bilbaoScored = scoreEvent(localFuture, ctxLocalHeavy);
  assert.ok(bilbaoScored);
  assert.equal(
    bilbaoScored.breakdown.intentBonusPoints,
    DEFAULT_SCORING_WEIGHTS.localInterestedArtistCap
  );

  // Even after multiple local `interested` clicks, Caribou in London gets 0 travel boost and stays filtered out!
  const londonFiltered = scoreEvent(londonCaribou, ctxLocalHeavy);
  assert.equal(londonFiltered, null);

  // Now test distant `passed` on a `love` artist (Four Tet passed in London):
  const fourTetPassedLondon: Event = {
    id: 'ev-ft-london-passed',
    title: 'Four Tet',
    kind: 'concert',
    venueId: 'v-roundhouse',
    startsAt: '2027-03-20T20:00:00Z',
    source: 'mock',
    lineup: [{ artistId: 'fourTet' }],
    intent: 'passed',
  };
  const fourTetBerlin: Event = {
    id: 'ev-ft-berlin',
    title: 'Four Tet',
    kind: 'concert',
    venueId: 'v-berghain',
    startsAt: '2027-04-10T23:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'fourTet' }],
  };
  const fourTetBilbao: Event = {
    id: 'ev-ft-bilbao',
    title: 'Four Tet',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-04-15T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'fourTet' }],
  };

  const ctxWithoutPass: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [fourTetBerlin, fourTetBilbao],
    homeLocation: BILBAO_HOME_LOCATION,
  };
  const ctxWithDistantPass: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [fourTetPassedLondon, fourTetBerlin, fourTetBilbao],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const bilbaoBefore = scoreEvent(fourTetBilbao, ctxWithoutPass)!;
  const bilbaoAfter = scoreEvent(fourTetBilbao, ctxWithDistantPass)!;
  assert.equal(
    bilbaoAfter.score,
    bilbaoBefore.score,
    'Passing a distant London concert must NEVER lower the artist score in Bilbao'
  );

  const berlinBefore = scoreEvent(fourTetBerlin, ctxWithoutPass, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  const berlinAfter = scoreEvent(fourTetBerlin, ctxWithDistantPass, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  assert.equal(
    berlinAfter.breakdown.travelPassPenaltyPoints,
    -DEFAULT_SCORING_WEIGHTS.travelPassedDistanceExtraPenalty
  );
  assert.ok(berlinAfter.score < berlinBefore.score);
});

test('distant `interested` boosts travel score for the same artist and shared scene', () => {
  const artistsById = makeArtists();

  const benUfoManchesterInterested: Event = {
    id: 'ev-ben-mcr',
    title: 'Ben UFO',
    kind: 'club',
    venueId: 'v-manchester',
    startsAt: '2027-02-20T22:00:00Z',
    source: 'mock',
    lineup: [{ artistId: 'benUfo' }],
    intent: 'interested',
  };
  const benUfoBerlin: Event = {
    id: 'ev-ben-berlin',
    title: 'Ben UFO',
    kind: 'club',
    venueId: 'v-berghain',
    startsAt: '2027-04-02T23:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'benUfo' }],
  };

  const before = scoreEvent(benUfoBerlin, {
    artistsById,
    venuesById,
    allEvents: [benUfoBerlin],
    homeLocation: BILBAO_HOME_LOCATION,
  }, DEFAULT_SCORING_WEIGHTS, { includeDistantNoise: true })!;

  const after = scoreEvent(benUfoBerlin, {
    artistsById,
    venuesById,
    allEvents: [benUfoManchesterInterested, benUfoBerlin],
    homeLocation: BILBAO_HOME_LOCATION,
  }, DEFAULT_SCORING_WEIGHTS, { includeDistantNoise: true })!;

  assert.equal(
    after.breakdown.intentBonusPoints,
    DEFAULT_SCORING_WEIGHTS.travelInterestedArtistBonus
  );
  assert.ok(after.score > before.score);
});

test('multi-day festivals expand across every day, support day-by-day lineup scoring, and power the blue->red monthly heatmap', () => {
  const artistsById = makeArtists();

  const festivalWithDailySplit: Event = {
    id: 'fest-split',
    title: 'Festival Split Test',
    kind: 'festival',
    venueId: 'v-bilborock',
    startsAt: '2027-07-08T17:00:00+02:00',
    endsAt: '2027-07-10T23:59:00+02:00',
    source: 'mock',
    lineup: [
      // Day 1: Floating Points (love) + Four Tet (love) -> blazing red
      { artistId: 'floatingPoints', day: '2027-07-08' },
      { artistId: 'fourTet', day: '2027-07-08' },
      // Day 2: Caribou (like) -> medium-warm
      { artistId: 'caribou', day: '2027-07-09' },
      // Day 3: Unknown local -> cool/mild
      { artistId: 'localUnknown', day: '2027-07-10' },
    ],
  };

  assert.deepEqual(getEventDateKeys(festivalWithDailySplit), [
    '2027-07-08',
    '2027-07-09',
    '2027-07-10',
  ]);

  const sections = groupEventsByDay(
    [festivalWithDailySplit],
    {
      artistsById,
      venuesById,
      allEvents: [festivalWithDailySplit],
      homeLocation: BILBAO_HOME_LOCATION,
    },
    DEFAULT_SCORING_WEIGHTS
  );

  assert.equal(sections.length, 3);
  assert.equal(sections[0].events[0].dayIndex, 1);
  assert.equal(sections[0].events[0].totalDays, 3);

  // Day 1 (2 love artists) > Day 2 (1 like artist) > Day 3 (unknown)
  assert.ok(sections[0].maxScore > sections[1].maxScore);
  assert.ok(sections[1].maxScore > sections[2].maxScore);
  assert.ok(sections[0].heatIntensity > sections[1].heatIntensity);
  assert.ok(sections[1].heatIntensity > sections[2].heatIntensity);

  // Monthly heatmap for July 2027 (31 days, starts Thursday -> 3 leading empty cells Mon..Wed)
  const julyHeatmap = buildMonthlyHeatmap(sections, 2027, 7, DEFAULT_SCORING_WEIGHTS);
  assert.equal(julyHeatmap.days.length, 31);
  assert.equal(julyHeatmap.leadingEmptyCells, 3);

  const day8 = julyHeatmap.days[7]; // July 8 (2 love artists = 200 pts -> intense red tier)
  const day9 = julyHeatmap.days[8]; // July 9 (1 like artist = 55 pts -> violet tier)
  const day10 = julyHeatmap.days[9]; // July 10
  const day15 = julyHeatmap.days[14]; // July 15 (empty)

  assert.equal(day8.dateKey, '2027-07-08');
  assert.ok(
    day8.heatIntensity >= 0.8 && day8.heatIntensity < HEAT_FLAME_MIN_INTENSITY,
    `2 local loves (200 pts) should sit in red tier below flame, got ${day8.heatIntensity}`
  );
  assert.ok(
    day9.heatIntensity >= 0.2 && day9.heatIntensity <= 0.35,
    `1 local like (55 pts) should sit in violet tier, got ${day9.heatIntensity}`
  );
  assert.equal(day10.heatIntensity, 0); // unknown local artist (0 pts) -> cool blue
  assert.equal(day15.eventCount, 0);
  assert.equal(day15.heatColor, heatIntensityToColor(0, false));
});

test('filterDaySectionsByDistance matches groupEventsByDay distance filtering identically', () => {
  const artistsById = makeArtists();
  const events: Event[] = [
    {
      id: 'ev-local',
      title: 'Floating Points',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-05-10T21:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'floatingPoints' }],
    },
    {
      id: 'ev-donostia',
      title: 'Ben UFO',
      kind: 'club',
      venueId: 'v-dabadaba',
      startsAt: '2027-05-10T23:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'benUfo' }],
    },
    {
      id: 'ev-dekmantel-day',
      title: 'Dekmantel',
      kind: 'festival',
      venueId: 'v-amsterdamse-bos',
      startsAt: '2027-05-10T14:00:00+02:00',
      endsAt: '2027-05-12T23:00:00+02:00',
      source: 'mock',
      lineup: [
        { artistId: 'floatingPoints' },
        { artistId: 'fourTet' },
        { artistId: 'bicep' },
      ],
    },
  ];

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: events,
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const unfiltered = groupEventsByDay(events, ctx, DEFAULT_SCORING_WEIGHTS);

  for (const maxKm of [20, 60, 120, null] as const) {
    const viaFastFilter = filterDaySectionsByDistance(
      unfiltered,
      maxKm,
      DEFAULT_SCORING_WEIGHTS
    );
    const viaFullGroup = groupEventsByDay(events, ctx, DEFAULT_SCORING_WEIGHTS, {
      filterItem:
        maxKm === null ? undefined : (item) => item.distanceKm <= maxKm,
    });
    assert.deepEqual(viaFastFilter, viaFullGroup);
  }
});

test('huge distant festival with 0 love/like artists cannot inflate via neutral tag stacking', () => {
  const artistsById = makeArtists();
  const festivalLineup: Event['lineup'] = [];
  for (let i = 0; i < 80; i += 1) {
    const id = `neutral-elec-${i}`;
    artistsById[id] = {
      id,
      name: `DJ Desconocido ${i}`,
      status: 'neutral',
      source: 'manual',
      tags: ['electronic', 'house', 'club', 'uk-electronic'],
    };
    festivalLineup.push({ artistId: id });
  }

  const distantUnknownFestival: Event = {
    id: 'fest-london-unknown-80',
    title: 'Mega Festival Genérico Londres',
    kind: 'festival',
    venueId: 'v-roundhouse',
    startsAt: '2027-06-15T14:00:00Z',
    source: 'mock',
    lineup: festivalLineup,
  };

  const localUnknownFestival: Event = {
    id: 'fest-bilbao-unknown-80',
    title: 'Festival Local Escena Afín',
    kind: 'festival',
    venueId: 'v-bilborock',
    startsAt: '2027-06-16T18:00:00+02:00',
    source: 'mock',
    lineup: festivalLineup,
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [distantUnknownFestival, localUnknownFestival],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  // Distant festival with 0 loved/liked acts gets 0 ambient tag lift beyond 75 km -> negative & filtered out!
  assert.equal(scoreEvent(distantUnknownFestival, ctx, DEFAULT_SCORING_WEIGHTS), null);

  // Even when forcing includeDistantNoise, ambient tag lift is attenuated to 0 at London distance
  const distantForced = scoreEvent(distantUnknownFestival, ctx, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  assert.equal(distantForced.breakdown.positiveTagPoints, 0);
  assert.equal(distantForced.breakdown.ambientDistanceFactor, 0);
  assert.ok(distantForced.score < -50);

  // Local festival gets capped tag affinity (14), well below a Bilbao idol (100) or similarity graph match
  const localScored = scoreEvent(localUnknownFestival, ctx, DEFAULT_SCORING_WEIGHTS)!;
  assert.equal(
    localScored.breakdown.positiveTagPoints,
    DEFAULT_SCORING_WEIGHTS.maxPositiveTagAffinity
  );
  assert.equal(localScored.score, DEFAULT_SCORING_WEIGHTS.maxPositiveTagAffinity);
});

test('muting broad-genre artists (Fito / La Oreja) never penalizes Geese or Magdalena Bay; subgenres require consensus or explicit dislikedStyles', () => {
  const artistsById: Record<string, Artist> = {
    fito: {
      id: 'fito',
      name: 'Fito & Fitipaldis',
      status: 'muted',
      source: 'manual',
      tags: ['rock', 'blues', 'euskal-scene'],
    },
    laOreja: {
      id: 'laOreja',
      name: 'La Oreja de Van Gogh',
      status: 'muted',
      source: 'manual',
      tags: ['pop', 'folk'],
    },
    geese: {
      id: 'geese',
      name: 'Geese',
      status: 'neutral',
      source: 'manual',
      tags: ['rock', 'indie', 'post-punk'],
    },
    magdalenaBay: {
      id: 'magdalenaBay',
      name: 'Magdalena Bay',
      status: 'neutral',
      source: 'manual',
      tags: ['pop', 'indie-pop', 'electronic'],
    },
    hard1: { id: 'hard1', name: 'Hard DJ 1', status: 'muted', source: 'manual', tags: ['hardcore-hardstyle'] },
    hard2: { id: 'hard2', name: 'Hard DJ 2', status: 'muted', source: 'manual', tags: ['hardcore-hardstyle'] },
    hard3: { id: 'hard3', name: 'Hard DJ 3', status: 'muted', source: 'manual', tags: ['hardcore-hardstyle'] },
    hardOther: { id: 'hardOther', name: 'Hard DJ 4', status: 'neutral', source: 'manual', tags: ['hardcore-hardstyle'] },
    reggaetonAct: { id: 'reggaetonAct', name: 'Reggaeton Star', status: 'neutral', source: 'manual', tags: ['reggaeton'] },
  };

  const geeseGig: Event = {
    id: 'ev-geese',
    title: 'Geese',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-06-01T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'geese' }],
  };
  const magBayGig: Event = {
    id: 'ev-magbay',
    title: 'Magdalena Bay',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-06-02T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'magdalenaBay' }],
  };
  const hardGig: Event = {
    id: 'ev-hard',
    title: 'Hard DJ 4',
    kind: 'club',
    venueId: 'v-bilborock',
    startsAt: '2027-06-03T23:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'hardOther' }],
  };
  const reggaetonGig: Event = {
    id: 'ev-reggaeton',
    title: 'Reggaeton Star',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-06-04T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'reggaetonAct' }],
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [geeseGig, magBayGig, hardGig, reggaetonGig],
    homeLocation: BILBAO_HOME_LOCATION,
    dislikedStyles: 'Reggaeton comercial, Pop comercial',
  };

  // Geese & Magdalena Bay receive ZERO negative penalty despite muted Fito/La Oreja and "Pop comercial"
  const geeseScored = scoreEvent(geeseGig, ctx)!;
  assert.equal(geeseScored.breakdown.negativeTagPoints, 0);

  const magBayScored = scoreEvent(magBayGig, ctx)!;
  assert.equal(magBayScored.breakdown.negativeTagPoints, 0);

  // Specific subgenre with >= 3 muted artists & 0 positive gets penalized
  const hardScored = scoreEvent(hardGig, ctx)!;
  assert.ok(hardScored.breakdown.negativeTagPoints < 0);

  // Explicit dislikedStyles "Reggaeton comercial" penalizes reggaeton
  const reggaetonScored = scoreEvent(reggaetonGig, ctx)!;
  assert.ok(reggaetonScored.breakdown.negativeTagPoints < 0);
});

test('gospel and classical work organically like any other genre: liking them boosts similar gigs instead of auto-penalizing', () => {
  const artistsById: Record<string, Artist> = {
    likedGospel: {
      id: 'likedGospel',
      name: 'Harlem Gospel Choir',
      status: 'love',
      source: 'manual',
      tags: ['gospel', 'soul'],
    },
    neutralGospel: {
      id: 'neutralGospel',
      name: 'Bilbao Gospel Ensemble',
      status: 'neutral',
      source: 'manual',
      tags: ['gospel'],
    },
    likedClassical: {
      id: 'likedClassical',
      name: 'Max Richter Orchestra',
      status: 'like',
      source: 'manual',
      tags: ['clásica'],
    },
    neutralClassical: {
      id: 'neutralClassical',
      name: 'Orquesta Sinfónica Local',
      status: 'neutral',
      source: 'manual',
      tags: ['clásica'],
    },
  };

  const gospelGig: Event = {
    id: 'ev-gospel',
    title: 'Bilbao Gospel Ensemble',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-06-12T20:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'neutralGospel' }],
  };
  const classicalGig: Event = {
    id: 'ev-classical',
    title: 'Orquesta Sinfónica Local',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-06-13T19:30:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'neutralClassical' }],
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [gospelGig, classicalGig],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const scoredGospel = scoreEvent(gospelGig, ctx)!;
  assert.ok(scoredGospel.breakdown.positiveTagPoints > 0);
  assert.equal(scoredGospel.breakdown.negativeTagPoints, 0);

  const scoredClassical = scoreEvent(classicalGig, ctx)!;
  assert.ok(scoredClassical.breakdown.positiveTagPoints > 0);
  assert.equal(scoredClassical.breakdown.negativeTagPoints, 0);
});

test('focused co-billing graph boosts neutral scene neighbors of loved artists on other dates while ignoring huge eclectic festivals', () => {
  const artistsById: Record<string, Artist> = {
    benUfo: {
      id: 'benUfo',
      name: 'Ben UFO',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'uk-garage'],
    },
    skeeMask: {
      id: 'skeeMask',
      name: 'Skee Mask',
      status: 'neutral',
      source: 'manual',
      tags: [],
    },
    livwutang: {
      id: 'livwutang',
      name: 'livwutang',
      status: 'neutral',
      source: 'manual',
      tags: [],
    },
    unrelatedPop: {
      id: 'unrelatedPop',
      name: 'Random Festival Act',
      status: 'neutral',
      source: 'manual',
      tags: [],
    },
  };

  // Add 18 extra artists to make a 20-artist eclectic festival
  const giantLineup: Event['lineup'] = [
    { artistId: 'benUfo' },
    { artistId: 'unrelatedPop' },
  ];
  for (let i = 0; i < 18; i += 1) {
    const id = `fest-extra-${i}`;
    artistsById[id] = { id, name: `Fest Extra ${i}`, status: 'neutral', source: 'manual', tags: [] };
    giantLineup.push({ artistId: id });
  }

  const focusedClubNight: Event = {
    id: 'ev-club-shared',
    title: 'Hessle Audio Night',
    kind: 'club',
    venueId: 'v-roundhouse',
    startsAt: '2027-04-01T23:00:00Z',
    source: 'mock',
    lineup: [
      { artistId: 'benUfo' },
      { artistId: 'skeeMask' },
      { artistId: 'livwutang' },
    ],
  };

  const giantFestival: Event = {
    id: 'ev-giant-fest',
    title: 'Giant Eclectic Fest',
    kind: 'festival',
    venueId: 'v-amsterdamse-bos',
    startsAt: '2027-07-01T14:00:00+02:00',
    source: 'mock',
    lineup: giantLineup,
  };

  const skeeMaskBilbao: Event = {
    id: 'ev-skee-bilbao',
    title: 'Skee Mask',
    kind: 'club',
    venueId: 'v-bilborock',
    startsAt: '2027-05-12T23:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'skeeMask' }],
  };

  const unrelatedBilbao: Event = {
    id: 'ev-unrelated-bilbao',
    title: 'Random Festival Act',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-05-13T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'unrelatedPop' }],
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [focusedClubNight, giantFestival, skeeMaskBilbao, unrelatedBilbao],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const skeeScored = scoreEvent(skeeMaskBilbao, ctx)!;
  const unrelatedScored = scoreEvent(unrelatedBilbao, ctx)!;

  // Skee Mask gets a strong co-billing boost from Ben UFO on their separate Bilbao date
  assert.ok((skeeScored.breakdown.coBillingPoints ?? 0) >= 20);
  assert.deepEqual(skeeScored.breakdown.coBillingRelatedArtists, ['Ben UFO']);
  assert.ok(skeeScored.score > unrelatedScored.score);

  // Unrelated act from the 20-artist giant festival gets 0 co-billing points
  assert.equal(unrelatedScored.breakdown.coBillingPoints ?? 0, 0);

  // On the shared club night itself, Skee Mask does NOT double-count Ben UFO from the same event
  const sharedScored = scoreEvent(focusedClubNight, ctx, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  assert.equal(sharedScored.breakdown.coBillingPoints ?? 0, 0);
});

test('findCalibrationCandidates identifies mixed-signal boundary acts and local noise candidates without suggesting broad umbrella blocks', () => {
  const artistsById: Record<string, Artist> = {
    bicep: {
      id: 'bicep',
      name: 'Bicep',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'breakbeat', 'uk-electronic'],
    },
    mutedHardTechno: {
      id: 'mutedHardTechno',
      name: 'Muted Rave DJ',
      status: 'muted',
      source: 'manual',
      tags: ['electronic', 'hard-techno'],
    },
    mixedBoundaryAct: {
      id: 'mixedBoundaryAct',
      name: 'Crossover Club Act',
      status: 'neutral',
      source: 'manual',
      tags: ['breakbeat', 'hard-techno'],
    },
    coBilledUnfamiliarAct: {
      id: 'coBilledUnfamiliarAct',
      name: 'Support Folk Metal',
      status: 'neutral',
      source: 'manual',
      tags: ['folk-metal'],
    },
    tributeAct: {
      id: 'tributeAct',
      name: 'Queen Tribute Band',
      status: 'neutral',
      source: 'manual',
      tags: ['rock', 'tributo'],
    },
    localNoiseAct: {
      id: 'localNoiseAct',
      name: 'Orquesta Verbena Bilbao',
      status: 'neutral',
      source: 'manual',
      tags: ['verbena', 'pop'],
    },
    pureAffinityAct: {
      id: 'pureAffinityAct',
      name: 'Overmono',
      status: 'neutral',
      source: 'manual',
      tags: ['breakbeat', 'uk-electronic'],
    },
  };

  const events: Event[] = [
    {
      id: 'ev-mixed-1',
      title: 'Crossover Club Act',
      kind: 'club',
      venueId: 'v-bilborock',
      startsAt: '2027-06-01T23:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'mixedBoundaryAct' }],
    },
    {
      id: 'ev-cobill-1',
      title: 'Bicep + Support Folk Metal',
      kind: 'club',
      venueId: 'v-dabadaba',
      startsAt: '2027-06-02T23:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'bicep' }, { artistId: 'coBilledUnfamiliarAct' }],
    },
    {
      id: 'ev-tribute-1',
      title: 'Queen Tribute Band',
      kind: 'concert',
      venueId: 'v-dabadaba',
      startsAt: '2027-06-03T21:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'tributeAct' }],
    },
    {
      id: 'ev-verbena-1',
      title: 'Orquesta Verbena Bilbao',
      kind: 'concert',
      venueId: 'v-dabadaba',
      startsAt: '2027-06-04T21:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'localNoiseAct' }],
    },
    {
      id: 'ev-pure-1',
      title: 'Overmono',
      kind: 'club',
      venueId: 'v-bilborock',
      startsAt: '2027-06-05T23:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'pureAffinityAct' }],
    },
  ];

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: events,
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const mixed = findCalibrationCandidates(ctx, { mode: 'mixed', limit: 6 });
  const mixedIds = mixed.map((item) => item.artist.id);
  assert.ok(mixedIds.includes('mixedBoundaryAct'));
  assert.ok(mixedIds.includes('coBilledUnfamiliarAct'));
  assert.ok(!mixedIds.includes('pureAffinityAct'));
  assert.ok(!mixedIds.includes('bicep'));

  const crossoverItem = mixed.find((item) => item.artist.id === 'mixedBoundaryAct')!;
  assert.ok(crossoverItem.positiveSignal && crossoverItem.positiveSignal.length > 0);
  assert.ok(crossoverItem.negativeSignal && crossoverItem.negativeSignal.length > 0);
  assert.equal(crossoverItem.suggestedBlockTag, 'hard-techno');
  assert.equal(crossoverItem.origin, 'catalog');

  const noise = findCalibrationCandidates(ctx, { mode: 'noise', limit: 6 });
  const noiseIds = noise.map((item) => item.artist.id);
  assert.ok(noiseIds.includes('tributeAct'));
  assert.ok(noiseIds.includes('localNoiseAct'));
  assert.ok(!noiseIds.includes('pureAffinityAct'));

  // Broad umbrella tags like `rock` or `pop` must NEVER be suggested for 1-tap blocking
  for (const item of noise) {
    assert.notEqual(item.suggestedBlockTag, 'rock');
    assert.notEqual(item.suggestedBlockTag, 'pop');
    assert.notEqual(item.suggestedBlockTag, 'electronic');
  }
  const tributeItem = noise.find((item) => item.artist.id === 'tributeAct')!;
  assert.equal(tributeItem.suggestedBlockTag, 'tributo');
});

test('regional weekday penalty demotes neutral Donostia/Vitoria concerts below local acts while keeping love acts positive', () => {
  const artistsById = makeArtists();

  // Tuesday 2027-03-09 (weekday)
  const donostiaNeutralTue: Event = {
    id: 'ev-donostia-neutral-tue',
    title: 'Nuevo Proyecto Electrónico Donostia',
    kind: 'concert',
    venueId: 'v-dabadaba',
    startsAt: '2027-03-09T21:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'localElectronicNew' }],
  };
  const donostiaLoveTue: Event = {
    id: 'ev-donostia-love-tue',
    title: 'Ben UFO en Donostia',
    kind: 'club',
    venueId: 'v-dabadaba',
    startsAt: '2027-03-09T23:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'benUfo' }],
  };
  // Saturday 2027-03-13 (weekend)
  const donostiaNeutralSat: Event = {
    ...donostiaNeutralTue,
    id: 'ev-donostia-neutral-sat',
    startsAt: '2027-03-13T21:00:00+01:00',
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [donostiaNeutralTue, donostiaLoveTue, donostiaNeutralSat],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const neutralTue = scoreEvent(donostiaNeutralTue, ctx)!;
  const loveTue = scoreEvent(donostiaLoveTue, ctx)!;
  const neutralSat = scoreEvent(donostiaNeutralSat, ctx)!;

  assert.equal(neutralTue.breakdown.weekdayDistancePenaltyPoints, -22);
  assert.equal(neutralSat.breakdown.weekdayDistancePenaltyPoints, 0);
  assert.equal(neutralTue.breakdown.positiveTagPoints, 0); // ambient tags decayed to 0 at Donostia distance
  assert.ok(
    neutralTue.score < -40,
    `Neutral tag-matched Donostia gig on Tuesday should be strongly negative, got ${neutralTue.score}`
  );
  assert.ok(
    loveTue.score >= 40,
    `Love artist in Donostia on Tuesday should remain clearly positive, got ${loveTue.score}`
  );
  assert.equal(neutralSat.score - neutralTue.score, 22);
});

test('weekday ambient decay ensures an unknown tag-matched concert at ~38 km (Aretxabaleta) never beats Bilbao unless actively liked/loved', () => {
  const basauriHome = { city: 'Basauri', lat: 43.2367, lng: -2.8856 };
  const aretxabaletaVenue: Venue = {
    id: 'v-aretxabaleta',
    name: 'Zaraia Aretoa',
    city: 'Aretxabaleta',
    country: 'España',
    lat: 43.0345,
    lng: -2.5026,
    followed: false,
  };

  const gospelArtists: Record<string, Artist> = {
    lovedGospel: {
      id: 'lovedGospel',
      name: 'Soweto Gospel Choir',
      status: 'love',
      source: 'manual',
      tags: ['gospel', 'soul', 'jazz'],
    },
    blueVelvetNeutral: {
      id: 'blueVelvetNeutral',
      name: 'Blue Velvet Gospel Singers',
      status: 'neutral',
      source: 'manual',
      tags: ['gospel', 'jazz', 'soul'],
    },
    blueVelvetLiked: {
      id: 'blueVelvetLiked',
      name: 'Blue Velvet Gospel Singers',
      status: 'like',
      source: 'manual',
      tags: ['gospel', 'jazz', 'soul'],
    },
  };

  // Tuesday 2026-12-29
  const blueVelvetTue: Event = {
    id: 'ev-bv-tue',
    title: 'Ciclo Gospel: Blue Velvet Gospel Singers',
    kind: 'concert',
    venueId: 'v-aretxabaleta',
    startsAt: '2026-12-29T19:30:00+01:00',
    source: 'kulturklik',
    lineup: [{ artistId: 'blueVelvetNeutral' }],
  };
  const bilbaoSameArtistTue: Event = {
    ...blueVelvetTue,
    id: 'ev-bv-bilbao-tue',
    venueId: 'v-bilborock',
  };
  const blueVelvetLikedTue: Event = {
    ...blueVelvetTue,
    id: 'ev-bv-liked-tue',
    lineup: [{ artistId: 'blueVelvetLiked' }],
  };

  const localVenues = { ...venuesById, 'v-aretxabaleta': aretxabaletaVenue };
  const ctx: ScoringContext = {
    artistsById: gospelArtists,
    venuesById: localVenues,
    allEvents: [blueVelvetTue, bilbaoSameArtistTue, blueVelvetLikedTue],
    homeLocation: basauriHome,
  };

  const farNeutral = scoreEvent(blueVelvetTue, ctx)!;
  const localNeutral = scoreEvent(bilbaoSameArtistTue, ctx)!;
  const farLiked = scoreEvent(blueVelvetLikedTue, ctx)!;

  // At 38 km on a Tuesday, passive tag affinity decays completely to 0 -> clearly negative
  assert.equal(farNeutral.breakdown.ambientDistanceFactor, 0);
  assert.equal(farNeutral.breakdown.positiveTagPoints, 0);
  assert.ok(farNeutral.score <= -30, `expected <= -30, got ${farNeutral.score}`);

  // In Bilbao (<= 15 km), the exact same neutral artist keeps 100% of tag affinity
  assert.equal(localNeutral.breakdown.ambientDistanceFactor, undefined);
  assert.equal(
    localNeutral.breakdown.positiveTagPoints,
    DEFAULT_SCORING_WEIGHTS.maxPositiveTagAffinity
  );
  assert.ok(localNeutral.score > 10);

  // Actively liking the artist overrides weekday distance and stays positive
  assert.ok(farLiked.score >= 10, `expected liked artist at 38 km to stay positive, got ${farLiked.score}`);
});

test('explainArtistScore mirrors scoreEvent breakdown transparently for rated, neutral, and muted artists', () => {
  const artistsById = makeArtists();
  const localGig: Event = {
    id: 'ev-local-elec',
    title: 'Nuevo Proyecto Electrónico Bilbao',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-03-13T21:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'localElectronicNew' }],
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [localGig],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const scored = scoreEvent(localGig, ctx)!;
  const explanation = explainArtistScore('localElectronicNew', ctx)!;

  assert.equal(explanation.localBaseScore, scored.score);
  assert.equal(
    explanation.effectivePositiveTagPoints,
    scored.breakdown.positiveTagPoints
  );
  assert.ok(explanation.tagDetails.some((t) => t.normalizedKey === 'uk-garage'));

  const loveExplanation = explainArtistScore('floatingPoints', ctx)!;
  assert.equal(loveExplanation.explicitPoints, DEFAULT_SCORING_WEIGHTS.artistLove);
  assert.equal(loveExplanation.localBaseScore, DEFAULT_SCORING_WEIGHTS.artistLove);

  const mutedExplanation = explainArtistScore('mutedTribute', ctx)!;
  assert.equal(mutedExplanation.localBaseScore, 0);
});

test('artist similarity graph drives discovery bidirectionally, supports 2nd-degree bridges (>=2), and handles muted doubts conservatively', () => {
  const artistsById: Record<string, Artist> = {
    radiohead: {
      id: 'radiohead',
      name: 'Radiohead',
      status: 'love',
      source: 'manual',
      tags: ['alternative-rock', 'art-rock'],
      similarArtists: ['The Smile', 'Thom Yorke', 'Atoms for Peace', 'Portishead'],
    },
    fontaines: {
      id: 'fontaines',
      name: 'Fontaines D.C.',
      status: 'love',
      source: 'manual',
      tags: ['post-punk'],
      similarArtists: ['Idles', 'Shame', 'Yard Act'],
    },
    mutedA: {
      id: 'mutedA',
      name: 'Orquesta Panorama',
      status: 'muted',
      source: 'manual',
      tags: ['verbena'],
    },
    mutedB: {
      id: 'mutedB',
      name: 'Orquesta París de Noia',
      status: 'muted',
      source: 'manual',
      tags: ['verbena'],
    },
    // Direction A: candidate lists user's loved artist
    directForward: {
      id: 'directForward',
      name: 'Wunderhorse',
      status: 'neutral',
      source: 'manual',
      tags: ['rock'],
      similarArtists: ['Fontaines D.C.', 'Idles', 'Shame'],
    },
    // Direction B: user's loved artist (not touring) lists this candidate
    directReverse: {
      id: 'directReverse',
      name: 'The Smile',
      status: 'neutral',
      source: 'manual',
      tags: ['rock'],
    },
    // 2nd-degree: shares >=2 bridge artists (Idles, Shame) with Fontaines D.C.
    secondDegreeGood: {
      id: 'secondDegreeGood',
      name: 'Gilla Band',
      status: 'neutral',
      source: 'manual',
      tags: ['noise-rock'],
      similarArtists: ['Idles', 'Shame', 'Metz'],
    },
    // 2nd-degree noise guard: only 1 bridge shared -> should NOT score
    secondDegreeSingleBridge: {
      id: 'secondDegreeSingleBridge',
      name: 'Random Rock Act',
      status: 'neutral',
      source: 'manual',
      tags: ['rock'],
      similarArtists: ['Idles', 'Coldplay', 'Muse'],
    },
    // Conservative negative consensus: matches >=2 muted and 0 loved -> penalized
    doubleMutedMatch: {
      id: 'doubleMutedMatch',
      name: 'Orquesta Olympus',
      status: 'neutral',
      source: 'manual',
      tags: ['pop'],
      similarArtists: ['Orquesta Panorama', 'Orquesta París de Noia'],
    },
    // Mixed / single-muted doubt: 0 penalty, surfaced in Resolver dudas
    singleMutedDoubt: {
      id: 'singleMutedDoubt',
      name: 'Banda Frontera',
      status: 'neutral',
      source: 'manual',
      tags: ['post-punk'],
      similarArtists: ['Fontaines D.C.', 'Orquesta Panorama'],
    },
  };

  const makeBilbaoGig = (id: string, artistId: string): Event => ({
    id,
    title: artistsById[artistId].name,
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-04-10T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId }],
  });

  const evForward = makeBilbaoGig('ev-fwd', 'directForward');
  const evReverse = makeBilbaoGig('ev-rev', 'directReverse');
  const evSecondGood = makeBilbaoGig('ev-2nd', 'secondDegreeGood');
  const evSecondSingle = makeBilbaoGig('ev-2nd-1', 'secondDegreeSingleBridge');
  const evDoubleMuted = makeBilbaoGig('ev-muted2', 'doubleMutedMatch');
  const evDoubt = makeBilbaoGig('ev-doubt', 'singleMutedDoubt');

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [
      evForward,
      evReverse,
      evSecondGood,
      evSecondSingle,
      evDoubleMuted,
      evDoubt,
    ],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const fwd = scoreEvent(evForward, ctx)!;
  const rev = scoreEvent(evReverse, ctx)!;
  const second = scoreEvent(evSecondGood, ctx)!;
  const singleBridge = scoreEvent(evSecondSingle, ctx)!;
  const muted2 = scoreEvent(evDoubleMuted, ctx)!;
  const doubt = scoreEvent(evDoubt, ctx)!;

  // 1st-degree forward & reverse both strongly outscore generic tag cap (14)
  assert.ok((fwd.breakdown.similarPoints ?? 0) >= 34);
  assert.equal(fwd.breakdown.similarDegree, 1);
  assert.ok(fwd.breakdown.similarMatchedArtists?.includes('Fontaines D.C.'));

  assert.ok((rev.breakdown.similarPoints ?? 0) >= 34);
  assert.equal(rev.breakdown.similarDegree, 1);
  assert.ok(rev.breakdown.similarMatchedArtists?.includes('Radiohead'));

  // 2nd-degree requires >=2 shared bridges
  assert.ok((second.breakdown.similarPoints ?? 0) > 0);
  assert.equal(second.breakdown.similarDegree, 2);
  assert.equal(singleBridge.breakdown.similarPoints ?? 0, 0);

  // >=2 muted neighbors with 0 positive -> penalized; mixed doubt -> 0 negative penalty + surfaces in mixed calibration
  assert.ok((muted2.breakdown.similarNegativePoints ?? 0) <= -18);
  assert.equal(doubt.breakdown.similarNegativePoints ?? 0, 0);

  const mixedDoubts = findCalibrationCandidates(ctx, {
    mode: 'mixed',
    fromDateKey: '2027-01-01',
    limit: 6,
  });
  const foundDoubt = mixedDoubts.find((s) => s.artist.id === 'singleMutedDoubt');
  assert.ok(foundDoubt, 'expected graph conflict artist to surface in mixed doubts');
  assert.ok(foundDoubt.negativeSignal?.includes('Orquesta Panorama'));
});

test('applyRadarPreferencesToWeights preserves defaults and tunes mobility, weekdays, discovery, and format', () => {
  const defaultOut = applyRadarPreferencesToWeights(
    DEFAULT_SCORING_WEIGHTS,
    DEFAULT_RADAR_PREFERENCES
  );
  assert.equal(defaultOut.effortTier3Penalty, DEFAULT_SCORING_WEIGHTS.effortTier3Penalty);
  assert.equal(defaultOut.weekdayExtraDistancePenalty, DEFAULT_SCORING_WEIGHTS.weekdayExtraDistancePenalty);
  assert.equal(defaultOut.maxCombinedAmbientAffinity, DEFAULT_SCORING_WEIGHTS.maxCombinedAmbientAffinity);
  assert.equal(defaultOut.clubScoreDelta, 0);

  const localSafe = applyRadarPreferencesToWeights(DEFAULT_SCORING_WEIGHTS, {
    mobility: 'local_only',
    weekdays: 'weekend_only',
    discovery: 'safe',
    format: 'concerts_festivals',
  });
  assert.ok((localSafe.effortTier1MaxPenalty ?? 0) > (DEFAULT_SCORING_WEIGHTS.effortTier1MaxPenalty ?? 0));
  assert.ok((localSafe.effortTier3Penalty ?? 0) > (DEFAULT_SCORING_WEIGHTS.effortTier3Penalty ?? 0));
  assert.ok(localSafe.weekdayExtraDistancePenalty > DEFAULT_SCORING_WEIGHTS.weekdayExtraDistancePenalty);
  assert.ok(localSafe.maxCombinedAmbientAffinity < DEFAULT_SCORING_WEIGHTS.maxCombinedAmbientAffinity);
  assert.equal(localSafe.clubScoreDelta, -10);

  const travelerExplorer = applyRadarPreferencesToWeights(DEFAULT_SCORING_WEIGHTS, {
    mobility: 'traveler',
    weekdays: 'any_day',
    discovery: 'explorer',
    format: 'club_friendly',
  });
  assert.ok((travelerExplorer.effortTier2Penalty ?? 999) < (DEFAULT_SCORING_WEIGHTS.effortTier2Penalty ?? 999));
  assert.ok((travelerExplorer.effortTier3Penalty ?? 999) < (DEFAULT_SCORING_WEIGHTS.effortTier3Penalty ?? 999));
  assert.ok((travelerExplorer.effortTier3Penalty ?? 999) < DEFAULT_SCORING_WEIGHTS.artistLove);
  assert.equal(travelerExplorer.weekdayExtraDistancePenalty, 0);
  assert.ok(travelerExplorer.maxCombinedAmbientAffinity > DEFAULT_SCORING_WEIGHTS.maxCombinedAmbientAffinity);
  assert.equal(travelerExplorer.clubScoreDelta, 8);
  assert.ok(
    (travelerExplorer.effortTier1LateNightExtraPenalty ?? 99) <
      (DEFAULT_SCORING_WEIGHTS.effortTier1LateNightExtraPenalty ?? 99)
  );
});

test('scoring is strictly monotonic (neutral < like < love) even when a neutral artist maxes out similarity, co-billing, and tags', () => {
  const buildScenario = (ezezezStatus: Artist['status']) => {
    const artistsById: Record<string, Artist> = {
      belako: {
        id: 'belako',
        name: 'Belako',
        status: 'love',
        source: 'manual',
        tags: ['post-punk', 'euskal-scene', 'garage-rock'],
        similarArtists: ['Ezezez', 'Vulk', 'Lukiek'],
      },
      vulk: {
        id: 'vulk',
        name: 'Vulk',
        status: 'love',
        source: 'manual',
        tags: ['post-punk', 'euskal-scene'],
        similarArtists: ['Ezezez', 'Belako'],
      },
      lukiek: {
        id: 'lukiek',
        name: 'Lukiek',
        status: 'love',
        source: 'manual',
        tags: ['post-punk', 'garage-rock', 'euskal-scene'],
        similarArtists: ['Ezezez', 'Belako'],
      },
      ezezez: {
        id: 'ezezez',
        name: 'Ezezez',
        status: ezezezStatus,
        source: 'manual',
        tags: ['post-punk', 'garage-rock', 'euskal-scene'],
        similarArtists: ['Belako', 'Vulk', 'Lukiek'],
      },
    };

    const sharedBill: Event = {
      id: 'ev-shared-bill',
      title: 'Belako + Ezezez',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-05-01T21:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'belako' }, { artistId: 'ezezez' }],
    };
    const ezezezSolo: Event = {
      id: 'ev-ezezez-solo',
      title: 'Ezezez',
      kind: 'concert',
      venueId: 'v-bilborock',
      startsAt: '2027-05-15T21:00:00+02:00',
      source: 'mock',
      lineup: [{ artistId: 'ezezez' }],
    };
    const ctx: ScoringContext = {
      artistsById,
      venuesById,
      allEvents: [sharedBill, ezezezSolo],
      homeLocation: BILBAO_HOME_LOCATION,
    };
    return {
      artistScore: explainArtistScore('ezezez', ctx)!.localBaseScore,
      eventScore: scoreEvent(ezezezSolo, ctx)!.score,
    };
  };

  const neutral = buildScenario('neutral');
  const liked = buildScenario('like');
  const loved = buildScenario('love');

  assert.ok(
    neutral.artistScore < liked.artistScore,
    `Expected neutral artist (${neutral.artistScore}) < like (${liked.artistScore})`
  );
  assert.ok(
    liked.artistScore < loved.artistScore,
    `Expected like artist (${liked.artistScore}) < love (${loved.artistScore})`
  );
  assert.ok(
    neutral.eventScore < liked.eventScore,
    `Expected neutral event (${neutral.eventScore}) < like (${liked.eventScore})`
  );
  assert.ok(
    liked.eventScore < loved.eventScore,
    `Expected like event (${liked.eventScore}) < love (${loved.eventScore})`
  );
});

test('explicit love artists stack linearly, likes taper gently with a floor, and 5-tier heat scale culminates in love pink + flame', () => {
  const artistsById: Record<string, Artist> = {};
  for (let i = 1; i <= 12; i += 1) {
    artistsById[`love-${i}`] = {
      id: `love-${i}`,
      name: `Love Act ${i}`,
      status: 'love',
      source: 'manual',
      tags: ['electronic'],
    };
  }
  for (let i = 1; i <= 8; i += 1) {
    artistsById[`like-${i}`] = {
      id: `like-${i}`,
      name: `Like Act ${i}`,
      status: 'like',
      source: 'manual',
      tags: ['indie'],
    };
  }

  const barcelonaVenue: Venue = {
    id: 'v-bcn',
    name: 'Parc del Fòrum',
    city: 'Barcelona',
    country: 'España',
    lat: 41.4106,
    lng: 2.2244,
    followed: false,
  };
  const localVenues: Record<string, Venue> = {
    ...venuesById,
    [barcelonaVenue.id]: barcelonaVenue,
  };

  const primavera5Loves: Event = {
    id: 'ev-primavera-5',
    title: 'Primavera Sound (5 Love + 3 Like)',
    kind: 'festival',
    venueId: barcelonaVenue.id,
    startsAt: '2027-06-04T16:00:00+02:00',
    endsAt: '2027-06-06T23:59:00+02:00',
    source: 'mock',
    lineup: [
      { artistId: 'love-1' },
      { artistId: 'love-2' },
      { artistId: 'love-3' },
      { artistId: 'love-4' },
      { artistId: 'love-5' },
      { artistId: 'like-1' },
      { artistId: 'like-2' },
      { artistId: 'like-3' },
    ],
  };

  const primavera12Loves: Event = {
    ...primavera5Loves,
    id: 'ev-primavera-12',
    title: 'Primavera Sound (12 Love)',
    lineup: Array.from({ length: 12 }, (_, idx) => ({
      artistId: `love-${idx + 1}`,
    })),
  };

  const generic8LikesDistant: Event = {
    id: 'ev-generic-8-likes',
    title: 'Macrofestival 8 Likes',
    kind: 'festival',
    venueId: barcelonaVenue.id,
    startsAt: '2027-07-10T16:00:00+02:00',
    endsAt: '2027-07-12T23:59:00+02:00',
    source: 'mock',
    lineup: Array.from({ length: 8 }, (_, idx) => ({
      artistId: `like-${idx + 1}`,
    })),
  };

  const localSoloLove: Event = {
    id: 'ev-local-love',
    title: 'Ezezez',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-05-15T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'love-1' }],
  };

  const bbkLocal: Event = {
    id: 'ev-bbk',
    title: 'Bilbao BBK Live',
    kind: 'festival',
    venueId: 'v-bilborock',
    startsAt: '2027-07-09T17:00:00+02:00',
    endsAt: '2027-07-11T23:59:00+02:00',
    source: 'mock',
    lineup: [
      { artistId: 'love-1' },
      { artistId: 'love-2' },
      { artistId: 'like-1' },
      { artistId: 'like-2' },
      { artistId: 'like-3' },
    ],
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById: localVenues,
    allEvents: [primavera5Loves, primavera12Loves, generic8LikesDistant, localSoloLove, bbkLocal],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const p5 = scoreEvent(primavera5Loves, ctx)!;
  const p12 = scoreEvent(primavera12Loves, ctx)!;
  const g8 = scoreEvent(generic8LikesDistant, ctx)!;
  const solo = scoreEvent(localSoloLove, ctx)!;
  const bbk = scoreEvent(bbkLocal, ctx)!;

  // Every `love` contributes full 100 pts (no cliff at artist #5 or #11)
  assert.equal(p12.breakdown.explicitArtistPoints, 1200);
  for (const contrib of p12.breakdown.artistContributions) {
    assert.equal(contrib.weightedContribution, 100);
  }
  assert.ok(p5.score > 450, `Primavera 5L+3K should be > 450, got ${p5.score}`);
  assert.ok(bbk.score > 260, `BBK Live 2L+3K local should be > 260, got ${bbk.score}`);
  assert.equal(solo.score, 100);

  // 0-love 8-like distant festival stays well below 2-love BBK Live & 5-love Primavera
  assert.ok(g8.score < bbk.score && g8.score < 200, `8-like distant fest should taper < 200, got ${g8.score}`);

  // 5-tier piecewise "Cobre" heat scale: slate -> warm acid-lime -> hot copper-orange -> deep coral -> peak rose (#f43f7a)
  assert.equal(heatIntensityToColor(normalizeHeatIntensity(15), true), '#64748b');
  assert.equal(heatIntensityToColor(normalizeHeatIntensity(55), true), '#c8d44a');
  assert.equal(heatIntensityToColor(normalizeHeatIntensity(105), true), '#f57c1f');
  assert.equal(heatIntensityToColor(normalizeHeatIntensity(180), true), '#f55d4c');
  assert.equal(heatIntensityToColor(normalizeHeatIntensity(260), true), '#f43f7a');
  assert.equal(heatIntensityToColor(normalizeHeatIntensity(1200), true), '#f43f7a');

  // Flame belongs strictly to the top tier (Evento del año), NOT a single local love
  assert.equal(isFlameHeatIntensity(normalizeHeatIntensity(solo.score)), false);
  assert.equal(isFlameHeatIntensity(normalizeHeatIntensity(180)), false);
  assert.equal(isFlameHeatIntensity(normalizeHeatIntensity(bbk.score)), true);
  assert.equal(isFlameHeatIntensity(normalizeHeatIntensity(p5.score)), true);
});

test('idol status (+215) makes European solo trips viable while keeping local loves strong, and giant festival attendance does not inflate solo like travel', () => {
  const idolArtist: Artist = {
    id: 'a-fp',
    name: 'Floating Points',
    status: 'idol',
    source: 'manual',
    tags: ['uk-electronic', 'house'],
  };
  const idolArtist2: Artist = {
    id: 'a-fourtet',
    name: 'Four Tet',
    status: 'idol',
    source: 'manual',
    tags: ['uk-electronic'],
  };
  const localLoveArtist: Artist = {
    id: 'a-ezezez',
    name: 'Ezezez',
    status: 'love',
    source: 'manual',
    tags: ['post-punk'],
  };
  const festLikeArtist: Artist = {
    id: 'a-metronomy',
    name: 'Metronomy',
    status: 'like',
    source: 'manual',
    tags: ['indie-pop'],
  };
  const fillerActs: Record<string, Artist> = {};
  for (let i = 1; i <= 4; i += 1) {
    fillerActs[`a-filler-${i}`] = {
      id: `a-filler-${i}`,
      name: `Filler ${i}`,
      status: 'neutral',
      source: 'manual',
      tags: ['rock'],
    };
  }

  const artistsById: Record<string, Artist> = {
    [idolArtist.id]: idolArtist,
    [idolArtist2.id]: idolArtist2,
    [localLoveArtist.id]: localLoveArtist,
    [festLikeArtist.id]: festLikeArtist,
    ...fillerActs,
  };

  const fpManchester: Event = {
    id: 'ev-fp-mcr',
    title: 'Floating Points',
    kind: 'concert',
    venueId: 'v-manchester',
    startsAt: '2027-05-22T20:00:00Z',
    source: 'mock',
    lineup: [{ artistId: idolArtist.id }],
  };
  const ezezezBilbao: Event = {
    id: 'ev-ez-bio',
    title: 'Ezezez',
    kind: 'concert',
    venueId: 'v-bilborock',
    startsAt: '2027-05-22T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: localLoveArtist.id }],
  };
  const ezezezManchester: Event = {
    id: 'ev-ez-mcr',
    title: 'Ezezez Manchester',
    kind: 'concert',
    venueId: 'v-manchester',
    startsAt: '2027-05-29T20:00:00Z',
    source: 'mock',
    lineup: [{ artistId: localLoveArtist.id }],
  };
  const eyoeTwoIdols: Event = {
    id: 'ev-eyoe-idols',
    title: 'EYOE Manchester',
    kind: 'club',
    venueId: 'v-manchester',
    startsAt: '2027-06-12T22:00:00Z',
    source: 'mock',
    lineup: [
      { artistId: idolArtist.id },
      { artistId: idolArtist2.id },
      { artistId: festLikeArtist.id },
    ],
  };
  const giantAttendedFestival: Event = {
    id: 'ev-giant-fest',
    title: 'Giant Distant Festival 2026',
    kind: 'festival',
    venueId: 'v-manchester',
    startsAt: '2026-06-05T14:00:00Z',
    endsAt: '2026-06-07T23:59:00Z',
    source: 'past_archive',
    intent: 'attended',
    lineup: [
      { artistId: festLikeArtist.id },
      { artistId: 'a-filler-1' },
      { artistId: 'a-filler-2' },
      { artistId: 'a-filler-3' },
      { artistId: 'a-filler-4' },
    ],
  };
  const metronomySoloLondon: Event = {
    id: 'ev-metronomy-london',
    title: 'Metronomy',
    kind: 'concert',
    venueId: 'v-roundhouse',
    startsAt: '2027-07-03T20:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: festLikeArtist.id }],
  };

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [
      fpManchester,
      ezezezBilbao,
      ezezezManchester,
      eyoeTwoIdols,
      giantAttendedFestival,
      metronomySoloLondon,
    ],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const sFpMcr = scoreEvent(fpManchester, ctx)!;
  const sEzBio = scoreEvent(ezezezBilbao, ctx)!;
  const sEzMcrFiltered = scoreEvent(ezezezManchester, ctx);
  const sEzMcr = scoreEvent(ezezezManchester, ctx, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  const sEyoe = scoreEvent(eyoeTwoIdols, ctx)!;
  const sMetronomyLondon = scoreEvent(metronomySoloLondon, ctx, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;

  // Idol solo in Europe (215 - 130 = 85) sits cleanly below local Love (100), while solo Love in Europe is filtered out!
  assert.equal(sEzMcrFiltered, null, 'Solo local-level Love in Manchester should be filtered out as distant noise');
  assert.ok(
    sFpMcr.score >= 75 && sFpMcr.score < sEzBio.score,
    `Expected European solo idol (${sFpMcr.score}) in 75..99 below local love (${sEzBio.score})`
  );
  assert.ok(
    sFpMcr.score > sEzMcr.score + 90,
    `Expected European solo idol (${sFpMcr.score}) >> European solo love (${sEzMcr.score})`
  );
  // Two idols + like in Manchester hits the top flame tier
  assert.equal(isFlameHeatIntensity(normalizeHeatIntensity(sEyoe.score)), true);
  // Giant attended distant festival must NOT grant the +25 solo-travel artist intent bonus
  // to a `like` act (so solo Metronomy in London stays filtered out as distant noise)
  assert.equal(scoreEvent(metronomySoloLondon, ctx), null);
  assert.ok(
    sMetronomyLondon.breakdown.intentBonusPoints <= 10,
    `Expected no +25 solo artist travel bonus from giant festival, got ${sMetronomyLondon.breakdown.intentBonusPoints}`
  );
  // Explain mirrors +215 explicitly
  assert.equal(explainArtistScore(idolArtist.id, ctx)!.explicitPoints, 215);
});

test('dynamic 5-tier travel effort model classifies Durango (0), Donostia (1), Barcelona (2), Amsterdam (3), and rural UK stopover (4) + marks idol days on heatmap', () => {
  const basauri = { city: 'Basauri', lat: 43.2369, lng: -2.8858 };
  const durango: Venue = {
    id: 'v-durango',
    name: 'Plateruena',
    city: 'Durango',
    country: 'España',
    lat: 43.1712,
    lng: -2.6337,
    followed: false,
  };
  const barcelona: Venue = {
    id: 'v-bcn',
    name: 'Parc del Fòrum',
    city: 'Barcelona',
    country: 'España',
    lat: 41.4106,
    lng: 2.2244,
    followed: false,
  };
  const lincolnshireRural: Venue = {
    id: 'v-lost-village',
    name: 'Lost Village Forest',
    city: 'Lincoln',
    country: 'Reino Unido',
    lat: 53.153,
    lng: -0.688,
    followed: false,
  };

  assert.equal(
    classifyTravelEffortTier(haversineDistanceKm(basauri, durango), basauri, durango),
    0
  );
  assert.equal(
    classifyTravelEffortTier(
      haversineDistanceKm(basauri, venuesById['v-dabadaba']),
      basauri,
      venuesById['v-dabadaba']
    ),
    1
  );
  assert.equal(
    classifyTravelEffortTier(haversineDistanceKm(basauri, barcelona), basauri, barcelona),
    2
  );
  assert.equal(
    classifyTravelEffortTier(
      haversineDistanceKm(basauri, venuesById['v-amsterdamse-bos']),
      basauri,
      venuesById['v-amsterdamse-bos']
    ),
    3
  );
  assert.equal(
    classifyTravelEffortTier(
      haversineDistanceKm(basauri, lincolnshireRural),
      basauri,
      lincolnshireRural
    ),
    4
  );

  // Durango weekend is 0 penalty; Tuesday is tiny workday inertia (-8 max)
  const durangoDist = haversineDistanceKm(basauri, durango);
  const durangoSat = evaluateTravelEffort(
    durangoDist,
    basauri,
    durango,
    '2027-05-15',
    { kind: 'concert', startsAt: '2027-05-15T21:00:00+02:00' }
  );
  const durangoTue = evaluateTravelEffort(
    durangoDist,
    basauri,
    durango,
    '2027-05-18',
    { kind: 'concert', startsAt: '2027-05-18T21:00:00+02:00' }
  );
  assert.equal(durangoSat.basePenaltyPoints, 0);
  assert.equal(durangoSat.weekdayPenaltyPoints, 0);
  assert.ok(durangoTue.weekdayPenaltyPoints < 0 && durangoTue.weekdayPenaltyPoints >= -8);

  // Cooking with Palms Trax in Amsterdam: 2 Loves = 200 - 130 = 70 (violet, NOT orange!)
  const palmsTrax: Artist = {
    id: 'a-palms',
    name: 'Palms Trax',
    status: 'love',
    source: 'manual',
    tags: ['house'],
  };
  const skeeMask: Artist = {
    id: 'a-skee',
    name: 'Skee Mask',
    status: 'love',
    source: 'manual',
    tags: ['uk-electronic'],
  };
  const fpIdol: Artist = {
    id: 'a-fp-idol',
    name: 'Floating Points',
    status: 'idol',
    source: 'manual',
    tags: ['uk-electronic'],
  };
  const cookingEvent: Event = {
    id: 'ev-cooking-ams',
    title: 'Cooking with Palms Trax',
    kind: 'club',
    venueId: 'v-amsterdamse-bos',
    startsAt: '2027-08-14T14:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'a-palms' }, { artistId: 'a-skee' }],
  };
  const fpRuralEvent: Event = {
    id: 'ev-fp-rural',
    title: 'Floating Points at Lost Village',
    kind: 'festival',
    venueId: 'v-lost-village',
    startsAt: '2027-08-21T16:00:00+01:00',
    source: 'mock',
    lineup: [{ artistId: 'a-fp-idol' }],
  };
  const localGig: Event = {
    id: 'ev-durango-gig',
    title: 'Palms Trax Durango',
    kind: 'concert',
    venueId: 'v-durango',
    startsAt: '2027-08-14T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'a-palms' }],
  };

  const ctx: ScoringContext = {
    artistsById: {
      'a-palms': palmsTrax,
      'a-skee': skeeMask,
      'a-fp-idol': fpIdol,
    },
    venuesById: {
      ...venuesById,
      'v-durango': durango,
      'v-lost-village': lincolnshireRural,
    },
    allEvents: [cookingEvent, fpRuralEvent, localGig],
    homeLocation: basauri,
  };

  const scoredCooking = scoreEvent(cookingEvent, ctx)!;
  assert.equal(scoredCooking.travelEffortTier, 3);
  assert.equal(scoredCooking.score, 70); // 200 - 130 = 70 (violet, below orange 105!)

  // Solo idol even in Tier-4 rural UK (-165) stays visible (215 - 165 = 50) and marks calendar day with `hasIdolArtist`
  const scoredRuralIdol = scoreEvent(fpRuralEvent, ctx)!;
  assert.equal(scoredRuralIdol.travelEffortTier, 4);
  assert.equal(scoredRuralIdol.score, 50);

  const daySections = groupEventsByDay([cookingEvent, fpRuralEvent, localGig], ctx);
  const augHeatmap = buildMonthlyHeatmap(daySections, 2027, 8);
  const aug14 = augHeatmap.days[13];
  const aug21 = augHeatmap.days[20];
  assert.equal(aug14.hasIdolArtist, false);
  assert.equal(aug21.hasIdolArtist, true);

  // Effort filter ring 0 (Local) keeps Durango gig and excludes Amsterdam/rural UK
  const localOnly = filterDaySectionsByEffort(daySections, 0);
  assert.equal(localOnly.length, 1);
  assert.equal(localOnly[0].events.length, 1);
  assert.equal(localOnly[0].events[0].event.id, 'ev-durango-gig');
});

test('P0 scoring regressions: any_day clears Tier-0 weekday penalty, formatDelta in breakdown, sea-crossing IE/Balearics, graph key keeps The Smile distinct from Smile, and explainArtistScore surfaces distant European passes', () => {
  // 1. Default preferences preserve reference equality with base weights
  const defaultWeights = applyRadarPreferencesToWeights(
    DEFAULT_SCORING_WEIGHTS,
    DEFAULT_RADAR_PREFERENCES
  );
  assert.equal(defaultWeights, DEFAULT_SCORING_WEIGHTS);

  // 2. weekdays: 'any_day' sets effortTier0WeekdayPenalty to 0 (Durango Tuesday = 0)
  const anyDayWeights = applyRadarPreferencesToWeights(DEFAULT_SCORING_WEIGHTS, {
    weekdays: 'any_day',
  });
  assert.equal(anyDayWeights.effortTier0WeekdayPenalty, 0);
  const durango = { lat: 43.1712, lng: -2.6331, country: 'España' };
  const basauri = { city: 'Basauri', lat: 43.2369, lng: -2.8858 };
  const durangoTue = evaluateTravelEffort(
    haversineDistanceKm(basauri, durango),
    basauri,
    durango,
    '2027-05-18',
    { kind: 'concert', startsAt: '2027-05-18T21:00:00+02:00' },
    anyDayWeights
  );
  assert.equal(durangoTue.weekdayPenaltyPoints, 0);

  // 3. Sea crossing: Dublin -> London (463 km) is NOT Tier 2 overland, and Barcelona -> Mallorca is NOT Tier 2 overland
  const dublinHome = { city: 'Dublin', lat: 53.3498, lng: -6.2603 };
  const londonVenue = { lat: 51.5074, lng: -0.1278, country: 'Reino Unido' };
  assert.equal(
    classifyTravelEffortTier(
      haversineDistanceKm(dublinHome, londonVenue),
      dublinHome,
      londonVenue
    ),
    3
  );
  const barcelonaHome = { city: 'Barcelona', lat: 41.3874, lng: 2.1686 };
  const mallorcaVenue = { lat: 39.5696, lng: 2.6502, country: 'España' };
  assert.notEqual(
    classifyTravelEffortTier(
      haversineDistanceKm(barcelonaHome, mallorcaVenue),
      barcelonaHome,
      mallorcaVenue
    ),
    2
  );

  // 4. normalizeArtistGraphKey keeps "The Smile" distinct from "Smile" while collapsing multi-word "The Chemical Brothers"
  assert.notEqual(
    normalizeArtistGraphKey('The Smile'),
    normalizeArtistGraphKey('Smile')
  );
  assert.equal(
    normalizeArtistGraphKey('The Chemical Brothers'),
    normalizeArtistGraphKey('Chemical Brothers')
  );

  // 5. formatDelta exposed in ScoreBreakdown + explainArtistScore probes >550km European travel passes
  const clubWeights = applyRadarPreferencesToWeights(DEFAULT_SCORING_WEIGHTS, {
    format: 'club_friendly',
  });
  const clubArtist: Artist = {
    id: 'a-club-test',
    name: 'Test DJ',
    status: 'love',
    source: 'manual',
    tags: ['house'],
  };
  const bilbaoVenue: Venue = {
    id: 'v-bilbao-club',
    name: 'Club Bilbao',
    city: 'Bilbao',
    country: 'España',
    lat: 43.263,
    lng: -2.935,
    followed: false,
  };
  const berlinVenue: Venue = {
    id: 'v-berlin-club',
    name: 'Berlin Club',
    city: 'Berlin',
    country: 'Alemania',
    lat: 52.52,
    lng: 13.405,
    followed: false,
  };
  const localClub: Event = {
    id: 'ev-local-club',
    title: 'Test DJ',
    kind: 'club',
    venueId: 'v-bilbao-club',
    startsAt: '2027-06-12T23:30:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'a-club-test' }],
  };
  const passedBerlin: Event = {
    id: 'ev-berlin-pass',
    title: 'Test DJ Berlin',
    kind: 'club',
    venueId: 'v-berlin-club',
    startsAt: '2027-06-20T23:00:00+02:00',
    source: 'mock',
    intent: 'passed',
    lineup: [{ artistId: 'a-club-test' }],
  };
  const ctx: ScoringContext = {
    artistsById: { 'a-club-test': clubArtist },
    venuesById: { 'v-bilbao-club': bilbaoVenue, 'v-berlin-club': berlinVenue },
    allEvents: [localClub, passedBerlin],
    homeLocation: basauri,
  };
  const scoredClub = scoreEvent(localClub, ctx, clubWeights)!;
  assert.equal(scoredClub.breakdown.formatDelta, 8);
  assert.equal(scoredClub.score, 108);

  const explanation = explainArtistScore('a-club-test', ctx)!;
  assert.ok(
    explanation.travelPassPenaltyPoints < 0,
    'explainArtistScore must surface passed European gigs >550km away'
  );
});

test('scoreEvent caches venueEffortTierById on prepared context and invalidates when tier thresholds change', () => {
  const artist: Artist = {
    id: 'a-cache-test',
    name: 'Cache Test Band',
    status: 'idol',
    source: 'manual',
    tags: ['electronic'],
  };
  const berlinVenue: Venue = {
    id: 'v-berlin-cache',
    name: 'Berghain',
    city: 'Berlin',
    country: 'Alemania',
    lat: 52.511,
    lng: 13.443,
    followed: false,
  };
  const event1: Event = {
    id: 'ev-cache-1',
    title: 'Cache Test Band',
    kind: 'concert',
    venueId: 'v-berlin-cache',
    startsAt: '2027-07-01T21:00:00+02:00',
    source: 'mock',
    lineup: [{ artistId: 'a-cache-test' }],
  };
  const ctx: ScoringContext = {
    artistsById: { 'a-cache-test': artist },
    venuesById: { 'v-berlin-cache': berlinVenue },
    allEvents: [event1],
    homeLocation: BILBAO_HOME_LOCATION,
  };
  const prepared = prepareScoringData(ctx);
  const preparedCtx: ScoringContext = { ...ctx, prepared };

  const scoredDefault = scoreEvent(event1, preparedCtx, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  assert.equal(scoredDefault.travelEffortTier, 3);
  assert.equal(prepared.venueEffortTierById?.get('v-berlin-cache'), 3);

  const customWeights = {
    ...DEFAULT_SCORING_WEIGHTS,
    effortTier2MaxKm: 2000,
  };
  const scoredCustom = scoreEvent(event1, preparedCtx, customWeights, {
    includeDistantNoise: true,
  })!;
  assert.equal(scoredCustom.travelEffortTier, 2);
  assert.equal(prepared.venueEffortTierById?.get('v-berlin-cache'), 2);
});

test('areArtistLabelsEquivalent matches punctuation, diacritics, and stage-name variants without pulling deduplication module', () => {
  assert.equal(areArtistLabelsEquivalent('Sigur Rós', 'Sigur Ros'), true);
  assert.equal(areArtistLabelsEquivalent('Jamie xx', 'Jamie XX (DJ Set)'), true);
  assert.equal(areArtistLabelsEquivalent('Four Tet', 'Floating Points'), false);
});

test('unannounced festival lineups (empty or self-titled placeholder like Dantz Festival 2027) stay alive without fake artists', () => {
  const donostiaVenue: Venue = {
    id: 'v-dantz-test',
    name: 'Illunbe',
    city: 'Donostia',
    country: 'España',
    lat: 43.3016,
    lng: -1.9704,
    followed: false,
  };
  const fakePlaceholderArtist: Artist = {
    id: 'a-live-dantz-festival-2027',
    name: 'Dantz Festival 2027',
    status: 'neutral',
    source: 'manual',
    tags: [],
  };
  const realElectronicArtist: Artist = {
    id: 'a-four-tet-seed',
    name: 'Four Tet',
    status: 'love',
    source: 'manual',
    tags: ['electronic', 'techno'],
  };
  const dantzPlaceholderEvent: Event = {
    id: 'ra-dantz-2027',
    title: 'Dantz Festival 2027',
    kind: 'festival',
    venueId: donostiaVenue.id,
    startsAt: '2027-09-03T18:00:00+02:00',
    endsAt: '2027-09-04T23:59:00+02:00',
    lineup: [{ artistId: fakePlaceholderArtist.id, artistName: 'Dantz Festival 2027' }],
    inferredTags: ['electronic', 'techno'],
    source: 'resident_advisor',
  };
  const emptyLineupEvent: Event = {
    ...dantzPlaceholderEvent,
    id: 'wl-dantz-2027',
    lineup: [],
  };
  const realLineupEvent: Event = {
    ...dantzPlaceholderEvent,
    id: 'ra-dantz-real',
    lineup: [{ artistId: realElectronicArtist.id, artistName: 'Four Tet' }],
  };

  const artistsById = {
    [fakePlaceholderArtist.id]: fakePlaceholderArtist,
    [realElectronicArtist.id]: realElectronicArtist,
  };

  assert.equal(isUnannouncedLineupEvent(dantzPlaceholderEvent, artistsById), true);
  assert.equal(isUnannouncedLineupEvent(emptyLineupEvent, artistsById), true);
  assert.equal(isUnannouncedLineupEvent(realLineupEvent, artistsById), false);

  const ctx: ScoringContext = {
    artistsById,
    venuesById: { [donostiaVenue.id]: donostiaVenue },
    allEvents: [dantzPlaceholderEvent, emptyLineupEvent],
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const scoredPlaceholder = scoreEvent(dantzPlaceholderEvent, ctx)!;
  assert.ok(scoredPlaceholder);
  assert.equal(scoredPlaceholder.lineupUnannounced, true);
  assert.equal(scoredPlaceholder.lineupArtists.length, 0);
  assert.equal(scoredPlaceholder.breakdown.artistContributions.length, 0);

  const scoredEmpty = scoreEvent(emptyLineupEvent, ctx)!;
  assert.ok(scoredEmpty);
  assert.equal(scoredEmpty.lineupUnannounced, true);
  assert.equal(scoredEmpty.lineupArtists.length, 0);
  assert.equal(scoredEmpty.score, scoredPlaceholder.score);
});

test('venue affinity boosts unknown-DJ club nights via favorite venues and organic venue history without overriding disliked styles', () => {
  const stereorocks: Venue = {
    id: 'v-stereorocks-test',
    name: 'Stereorocks',
    city: 'Bilbao',
    country: 'España',
    lat: 43.2614,
    lng: -2.9277,
  };
  const unknownDj1: Artist = {
    id: 'a-dj-1',
    name: 'Adriana Lopez',
    status: 'neutral',
    source: 'manual',
    tags: ['techno', 'electronic'],
  };
  const unknownDj2: Artist = {
    id: 'a-dj-2',
    name: 'Traversable Message',
    status: 'neutral',
    source: 'manual',
    tags: ['techno', 'electronic'],
  };
  const reggaetonDj: Artist = {
    id: 'a-dj-reggaeton',
    name: 'DJ Perreo',
    status: 'neutral',
    source: 'manual',
    tags: ['reggaeton'],
  };
  const seedTechno: Artist = {
    id: 'a-seed-techno',
    name: 'Jeff Mills',
    status: 'love',
    source: 'manual',
    tags: ['techno', 'electronic'],
  };

  const pastNight1: Event = {
    id: 'ev-sr-1',
    title: 'Stereorocks Night 1',
    kind: 'club',
    venueId: stereorocks.id,
    startsAt: '2027-02-05T23:59:00+01:00',
    lineup: [{ artistId: unknownDj2.id }],
    source: 'venues_json',
    intent: 'interested',
  };
  const pastNight2: Event = {
    id: 'ev-sr-2',
    title: 'Stereorocks Night 2',
    kind: 'club',
    venueId: stereorocks.id,
    startsAt: '2027-02-12T23:59:00+01:00',
    lineup: [{ artistId: unknownDj2.id }],
    source: 'venues_json',
    intent: 'attended',
  };
  const upcomingNight: Event = {
    id: 'ev-sr-upcoming',
    title: 'Stereorocks: Adriana Lopez',
    kind: 'club',
    venueId: stereorocks.id,
    startsAt: '2027-02-19T23:59:00+01:00',
    lineup: [{ artistId: unknownDj1.id }],
    source: 'venues_json',
  };
  const reggaetonNight: Event = {
    id: 'ev-sr-reggaeton',
    title: 'Stereorocks Special',
    kind: 'club',
    venueId: stereorocks.id,
    startsAt: '2027-02-26T23:59:00+01:00',
    lineup: [{ artistId: reggaetonDj.id }],
    source: 'venues_json',
  };

  const artistsById = {
    [unknownDj1.id]: unknownDj1,
    [unknownDj2.id]: unknownDj2,
    [reggaetonDj.id]: reggaetonDj,
    [seedTechno.id]: seedTechno,
  };
  const venuesById = { [stereorocks.id]: stereorocks };

  // 1) Baseline without favorite or prior venue history
  const baseCtx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [upcomingNight],
    homeLocation: BILBAO_HOME_LOCATION,
  };
  const baseScored = scoreEvent(upcomingNight, baseCtx)!;
  assert.equal(baseScored.breakdown.venueAffinityPoints, undefined);

  // 2) Organic history: 2 prior interested/attended nights at Stereorocks -> +20 venue history bonus
  const historyCtx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [pastNight1, pastNight2, upcomingNight],
    homeLocation: BILBAO_HOME_LOCATION,
  };
  const historyScored = scoreEvent(upcomingNight, historyCtx)!;
  assert.equal(historyScored.breakdown.venueAffinityPoints, 20);
  assert.equal(historyScored.breakdown.venueAffinitySource, 'history');
  assert.equal(historyScored.breakdown.venueAffinityCount, 2);
  assert.ok(historyScored.score >= baseScored.score + 20);

  // 3) Explicit favorite venue: +32 (takes max over history, never double-counts)
  const favCtx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: [pastNight1, pastNight2, upcomingNight, reggaetonNight],
    homeLocation: BILBAO_HOME_LOCATION,
    favoriteVenueIds: [stereorocks.id],
    dislikedStyles: 'reggaeton',
  };
  const favScored = scoreEvent(upcomingNight, favCtx)!;
  assert.equal(favScored.breakdown.venueAffinityPoints, 32);
  assert.equal(favScored.breakdown.venueAffinitySource, 'favorite');
  assert.equal(favScored.score, historyScored.score + 12);

  // 4) Disliked style guard: favorite venue must NOT boost an event with negativeTagPoints < 0
  const rejectedScored = scoreEvent(reggaetonNight, favCtx)!;
  assert.ok(rejectedScored.breakdown.negativeTagPoints < 0);
  assert.equal(rejectedScored.breakdown.venueAffinityPoints, undefined);
});
