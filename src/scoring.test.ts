import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILBAO_HOME_LOCATION,
  buildMonthlyHeatmap,
  computeDistancePenalty,
  DEFAULT_SCORING_WEIGHTS,
  filterDaySectionsByDistance,
  findCalibrationCandidates,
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
  // Matches muted strong format category 'tributo' (-60), while broad 'rock' is NOT auto-penalized
  assert.equal(
    otherTribute.breakdown.negativeTagPoints,
    -DEFAULT_SCORING_WEIGHTS.mutedCategoryPenalty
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

  // Distant festival with 0 loved/liked acts is capped at maxPositiveTagAffinity (35) - London (-65) < 20 -> filtered out!
  assert.equal(scoreEvent(distantUnknownFestival, ctx, DEFAULT_SCORING_WEIGHTS), null);

  // Even when forcing includeDistantNoise, positiveTagPoints must be capped at maxPositiveTagAffinity (35)
  const distantForced = scoreEvent(distantUnknownFestival, ctx, DEFAULT_SCORING_WEIGHTS, {
    includeDistantNoise: true,
  })!;
  assert.equal(
    distantForced.breakdown.positiveTagPoints,
    DEFAULT_SCORING_WEIGHTS.maxPositiveTagAffinity
  );
  assert.ok(distantForced.score < 0);

  // Local festival gets capped tag affinity (35) + followed venue (25) = 60, well below a Bilbao idol (125)
  const localScored = scoreEvent(localUnknownFestival, ctx, DEFAULT_SCORING_WEIGHTS)!;
  assert.equal(
    localScored.breakdown.positiveTagPoints,
    DEFAULT_SCORING_WEIGHTS.maxPositiveTagAffinity
  );
  assert.equal(localScored.score, 60);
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
