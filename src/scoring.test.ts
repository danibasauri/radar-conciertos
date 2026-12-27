import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILBAO_HOME_LOCATION,
  buildMonthlyHeatmap,
  computeDistancePenalty,
  DEFAULT_SCORING_WEIGHTS,
  getEventDateKeys,
  groupEventsByDay,
  haversineDistanceKm,
  heatIntensityToColor,
  rankEvents,
  scoreEvent,
  type ScoringContext,
} from './scoring.ts';
import type { Artist, Event, Venue } from './types.ts';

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

const venuesById: Record<string, Venue> = {
  'v-bilborock': bilbaoFollowedVenue,
  'v-dabadaba': donostiaVenue,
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
    otherTribute: {
      id: 'otherTribute',
      name: 'Tributo Héroes',
      status: 'neutral',
      source: 'manual',
      tags: ['tributo', 'rock'],
    },
  };
}

test('distance penalty curve is continuous (0 local, gentle regional, meaningful flight penalty)', () => {
  assert.equal(computeDistancePenalty(2), 0);
  assert.equal(computeDistancePenalty(15), 0);

  const donostiaKm = haversineDistanceKm(BILBAO_HOME_LOCATION, donostiaVenue);
  const donostiaPen = computeDistancePenalty(donostiaKm);
  assert.ok(donostiaPen < -10 && donostiaPen > -25, `expected -10..-25, got ${donostiaPen}`);

  const londonKm = haversineDistanceKm(BILBAO_HOME_LOCATION, londonVenue);
  const londonPen = computeDistancePenalty(londonKm);
  assert.ok(londonPen <= -60 && londonPen >= -75, `expected -60..-75, got ${londonPen}`);

  const extremePen = computeDistancePenalty(5000);
  assert.equal(extremePen, -DEFAULT_SCORING_WEIGHTS.distanceAbsoluteMaxPenalty);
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

  // Exact relative order matches intuition
  assert.deepEqual(ids, [
    'ev-fp-bilbao',
    'ev-dekmantel',
    'ev-eyoe-mcr',
    'ev-bilborock-3',
    'ev-bilborock-unknown',
    'ev-other-tribute',
  ]);

  // Verify specific score properties
  const fpBilbao = ranked[0];
  assert.equal(fpBilbao.score, 125); // 100 love + 25 followed venue

  const dekmantel = ranked[1];
  assert.ok(dekmantel.score >= 100, `Dekmantel should be >= 100, got ${dekmantel.score}`);

  const eyoe = ranked[2];
  assert.ok(eyoe.score >= 60 && eyoe.score <= 85, `EYOE Manchester should be 60..85, got ${eyoe.score}`);

  const bilborockTagMatch = ranked[3];
  assert.ok(
    bilborockTagMatch.breakdown.positiveTagPoints > 0,
    'Unknown local artist with matching tags should get positive tag lift'
  );
  assert.ok(bilborockTagMatch.score > ranked[4].score);

  const otherTribute = ranked[5];
  // Matches both muted strong category 'tributo' (-60) and muted genre 'rock' (-18) -> capped at -70
  assert.equal(
    otherTribute.breakdown.negativeTagPoints,
    -DEFAULT_SCORING_WEIGHTS.maxNegativeTagPenalty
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

  const day8 = julyHeatmap.days[7]; // July 8
  const day9 = julyHeatmap.days[8]; // July 9
  const day10 = julyHeatmap.days[9]; // July 10
  const day15 = julyHeatmap.days[14]; // July 15 (empty)

  assert.equal(day8.dateKey, '2027-07-08');
  assert.equal(day8.heatIntensity, 1);
  assert.equal(day8.heatColor, '#ef4444'); // vivid red
  assert.ok(day9.heatIntensity > 0.4 && day9.heatIntensity < 0.9);
  assert.ok(day10.heatIntensity > 0 && day10.heatIntensity < 0.3);
  assert.equal(day15.eventCount, 0);
  assert.equal(day15.heatColor, heatIntensityToColor(0, false));
});
