import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILBAO_HOME_LOCATION,
  buildMonthlyHeatmap,
  DEFAULT_SCORING_WEIGHTS,
  groupEventsByDay,
  resolveFestivalSeriesId,
  scoreEvent,
} from '../scoring';
import type { Artist, Event, PastFestivalsArchiveFile, Venue } from '../types';
import {
  getBundledPastFestivalsArchive,
  mapPastFestivalsArchiveToBundle,
} from '../data/pastFestivals';
import {
  buildFinalVerificationRound,
  getAvailableOnboardingFestivals,
  pickRelevantArtistsForFestival,
  suggestOppositeFestivals,
} from '../utils/festivalOnboarding';
import { computeRadarLevel } from '../utils/radarLevel';
import { parseTicketInfo } from '../utils/format';
import {
  buildSearchIndex,
  executeGlobalSearch,
  isEventPast,
  normalizeSearchText,
} from './search';
import { selectAttendedEvents, type SelectorInput } from './selectors';

const TODAY_KEY = '2026-12-28';

const venues: Record<string, Venue> = {
  'v-kafe': {
    id: 'v-kafe',
    name: 'Kafe Antzokia',
    city: 'Bilbao',
    neighborhood: 'Abando',
    country: 'España',
    lat: 43.2613,
    lng: -2.9277,
    followed: true,
  },
  'v-santana': {
    id: 'v-santana',
    name: 'Santana 27',
    city: 'Bilbao',
    neighborhood: 'Bolueta',
    country: 'España',
    lat: 43.2463,
    lng: -2.9056,
    followed: false,
  },
  'v-dabadaba': {
    id: 'v-dabadaba',
    name: 'Dabadaba',
    city: 'Donostia',
    neighborhood: 'Egia',
    country: 'España',
    lat: 43.3186,
    lng: -1.9756,
    followed: false,
  },
  'v-kobeta': {
    id: 'v-kobeta',
    name: 'Kobetamendi',
    city: 'Bilbao',
    country: 'España',
    lat: 43.2591,
    lng: -2.9639,
    followed: false,
  },
  'v-mendizabala': {
    id: 'v-mendizabala',
    name: 'Mendizabala',
    city: 'Vitoria-Gasteiz',
    country: 'España',
    lat: 42.8384,
    lng: -2.6852,
    followed: false,
  },
  'v-forum': {
    id: 'v-forum',
    name: 'Parc del Fòrum',
    city: 'Barcelona',
    country: 'España',
    lat: 41.4106,
    lng: 2.2248,
    followed: false,
  },
};

const artists: Record<string, Artist> = {
  'a-belako': {
    id: 'a-belako',
    name: 'Belako',
    status: 'love',
    source: 'manual',
    tags: ['post-punk', 'indie-rock'],
  },
  'a-fred': {
    id: 'a-fred',
    name: 'Fred again..',
    status: 'like',
    source: 'manual',
    tags: ['electronic', 'uk-garage'],
  },
  'a-mulero': {
    id: 'a-mulero',
    name: 'Oscar Mulero',
    status: 'neutral',
    source: 'manual',
    tags: ['techno', 'club'],
  },
  'a-muted': {
    id: 'a-muted',
    name: 'Tributo Mecano',
    status: 'muted',
    source: 'manual',
    tags: ['tributo', 'pop'],
  },
  'a-radiohead': {
    id: 'a-radiohead',
    name: 'Radiohead',
    status: 'love',
    source: 'manual',
    tags: ['art-rock', 'indie'],
  },
};

const events: Record<string, Event> = {
  'e-belako-kafe': {
    id: 'e-belako-kafe',
    title: 'Belako en Kafe Antzokia',
    kind: 'concert',
    venueId: 'v-kafe',
    startsAt: '2027-01-15T21:00:00Z',
    lineup: [{ artistId: 'a-belako', role: 'headliner' }],
    source: 'venues_json',
    inferredTags: ['post-punk'],
  },
  'e-mulero-dabadaba': {
    id: 'e-mulero-dabadaba',
    title: 'Noche Club Dabadaba',
    kind: 'club',
    venueId: 'v-dabadaba',
    startsAt: '2027-01-22T23:30:00Z',
    lineup: [{ artistId: 'a-mulero', role: 'headliner' }],
    source: 'resident_advisor',
    inferredTags: ['techno', 'club'],
  },
  'e-bbk-2027': {
    id: 'e-bbk-2027',
    title: 'Bilbao BBK Live',
    kind: 'festival',
    venueId: 'v-kobeta',
    startsAt: '2027-07-08T16:00:00Z',
    endsAt: '2027-07-10T23:59:00Z',
    lineup: [
      { artistId: 'a-fred', role: 'headliner' },
      { artistId: 'a-belako', role: 'artist' },
    ],
    source: 'gemini_search',
    inferredTags: ['indie', 'electronic'],
  },
  'e-sonar-past': {
    id: 'e-sonar-past',
    title: 'Sónar Barcelona 2025',
    kind: 'festival',
    venueId: 'v-forum',
    startsAt: '2025-06-12T14:00:00Z',
    endsAt: '2025-06-14T23:59:00Z',
    lineup: [{ artistId: 'a-mulero', role: 'headliner' }],
    source: 'gemini_search',
    inferredTags: ['electronic', 'techno'],
  },
  'e-passed-local': {
    id: 'e-passed-local',
    title: 'Oscar Mulero en Santana 27',
    kind: 'club',
    venueId: 'v-santana',
    startsAt: '2027-02-05T23:00:00Z',
    lineup: [{ artistId: 'a-mulero', role: 'headliner' }],
    source: 'resident_advisor',
    intent: 'passed',
    inferredTags: ['techno'],
  },
  'e-muted-only': {
    id: 'e-muted-only',
    title: 'Tributo Mecano Sinfónico',
    kind: 'concert',
    venueId: 'v-mendizabala',
    startsAt: '2027-03-10T20:00:00Z',
    lineup: [{ artistId: 'a-muted', role: 'headliner' }],
    source: 'kulturklik',
    inferredTags: ['tributo'],
  },
};

function createInput(): SelectorInput {
  return {
    artistsById: artists,
    venuesById: venues,
    eventsById: events,
    homeLocation: BILBAO_HOME_LOCATION,
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
  };
}

test('normalizeSearchText removes diacritics and punctuation cleanly', () => {
  assert.equal(normalizeSearchText('Sónar Barcelona!'), 'sonar barcelona');
  assert.equal(normalizeSearchText('Fred again..'), 'fred again');
  assert.equal(normalizeSearchText('Post-Punk / Indie'), 'post punk indie');
});

test('local city aliases match Donostia/San Sebastián, Bilbo/Bilbao and Gasteiz', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  const sanSeb = executeGlobalSearch(index, input, 'san sebastian');
  assert.ok(sanSeb.venues.some((v) => v.venue.id === 'v-dabadaba'));
  assert.ok(sanSeb.events.some((e) => e.scored.event.id === 'e-mulero-dabadaba'));

  const bilboTechno = executeGlobalSearch(index, input, 'techno bilbo');
  assert.ok(
    bilboTechno.events.some((e) => e.scored.event.id === 'e-passed-local')
  );

  const gasteiz = executeGlobalSearch(index, input, 'gasteiz');
  assert.ok(gasteiz.venues.some((v) => v.venue.id === 'v-mendizabala'));
});

test('multi-token queries combine genre/kind + month/city', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  const res = executeGlobalSearch(index, input, 'festivales julio');
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].scored.event.id, 'e-bbk-2027');

  const clubEnero = executeGlobalSearch(index, input, 'techno donosti enero');
  assert.equal(clubEnero.events.length, 1);
  assert.equal(clubEnero.events[0].scored.event.id, 'e-mulero-dabadaba');
});

test('searching an artist surfaces both the artist and festivals where they appear', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  const res = executeGlobalSearch(index, input, 'fred again');
  assert.equal(res.sectionOrder[0], 'artists');
  assert.equal(res.artists[0].artist.id, 'a-fred');
  assert.ok(res.events.some((e) => e.scored.event.id === 'e-bbk-2027'));
});

test('dynamic section ordering puts venues first on exact venue search', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  const res = executeGlobalSearch(index, input, 'Kafe Antzokia');
  assert.equal(res.sectionOrder[0], 'venues');
  assert.equal(res.venues[0].venue.id, 'v-kafe');
  assert.ok(res.events.some((e) => e.scored.event.id === 'e-belako-kafe'));
});

test('typo tolerance fallback finds close matches when strict matches are scarce', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  const artistTypo = executeGlobalSearch(index, input, 'rediohead');
  assert.ok(artistTypo.artists.some((a) => a.artist.id === 'a-radiohead'));

  const venueTypo = executeGlobalSearch(index, input, 'santna');
  assert.ok(venueTypo.venues.some((v) => v.venue.id === 'v-santana'));
});

test('past events stay hidden by default, report hiddenPastEventCount, and show when includePast=true', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  assert.equal(isEventPast(events['e-sonar-past'], TODAY_KEY), true);
  assert.equal(isEventPast(events['e-bbk-2027'], TODAY_KEY), false);

  const withoutPast = executeGlobalSearch(index, input, 'sonar 2025', {
    includePast: false,
  });
  assert.equal(withoutPast.events.length, 0);
  assert.equal(withoutPast.hiddenPastEventCount, 1);
  assert.equal(withoutPast.hiddenPastFestivalCount, 1);
  assert.equal(withoutPast.mentionsYear, true);

  const withPast = executeGlobalSearch(index, input, 'sonar 2025', {
    includePast: true,
  });
  assert.equal(withPast.events.length, 1);
  assert.equal(withPast.events[0].scored.event.id, 'e-sonar-past');
  assert.equal(withPast.events[0].isPast, true);
});

test('explicitly passed events and muted-artist events remain searchable so user can recover them', () => {
  const input = createInput();
  const index = buildSearchIndex(input, TODAY_KEY);

  const passedRes = executeGlobalSearch(index, input, 'Santana 27');
  const passedEvent = passedRes.events.find(
    (e) => e.scored.event.id === 'e-passed-local'
  );
  assert.ok(passedEvent);
  assert.equal(passedEvent.scored.event.intent, 'passed');

  const mutedRes = executeGlobalSearch(index, input, 'Tributo Mecano');
  assert.ok(mutedRes.artists.some((a) => a.artist.id === 'a-muted'));
  const mutedEvent = mutedRes.events.find(
    (e) => e.scored.event.id === 'e-muted-only'
  );
  assert.ok(mutedEvent);
  assert.equal(mutedEvent.allMuted, true);
});

test('Radar calendar with fromDateKey excludes past days from monthly heatmap', () => {
  const pastDecEvent: Event = {
    id: 'e-past-dec',
    title: 'Concierto pasado de diciembre',
    kind: 'concert',
    venueId: 'v-kafe',
    startsAt: '2026-12-20T21:00:00Z',
    lineup: [{ artistId: 'a-belako', role: 'headliner' }],
    source: 'venues_json',
  };
  const futureDecEvent: Event = {
    id: 'e-future-dec',
    title: 'Concierto futuro de diciembre',
    kind: 'concert',
    venueId: 'v-kafe',
    startsAt: '2026-12-30T21:00:00Z',
    lineup: [{ artistId: 'a-belako', role: 'headliner' }],
    source: 'venues_json',
  };

  const sections = groupEventsByDay(
    [pastDecEvent, futureDecEvent],
    {
      artistsById: artists,
      venuesById: venues,
      allEvents: [pastDecEvent, futureDecEvent],
      homeLocation: BILBAO_HOME_LOCATION,
    },
    DEFAULT_SCORING_WEIGHTS,
    { fromDateKey: TODAY_KEY, includeDistantNoise: true }
  );

  assert.equal(sections.length, 1);
  assert.equal(sections[0].dateKey, '2026-12-30');

  const heatmap = buildMonthlyHeatmap(sections, 2026, 12, DEFAULT_SCORING_WEIGHTS);
  const dec20 = heatmap.days.find((d) => d.dateKey === '2026-12-20');
  const dec30 = heatmap.days.find((d) => d.dateKey === '2026-12-30');
  assert.equal(dec20?.eventCount, 0);
  assert.equal(dec30?.eventCount, 1);
});

test('attended past festival boosts future edition of same series without inflating neutral acts on the poster', () => {
  const neutralOtherAct: Artist = {
    id: 'a-neutral-other',
    name: 'Random Festival Act',
    status: 'neutral',
    source: 'manual',
    tags: ['reggae'],
  };
  const neutralSoloRemote: Event = {
    id: 'e-neutral-remote',
    title: 'Random Festival Act en Madrid',
    kind: 'concert',
    venueId: 'v-forum',
    startsAt: '2027-09-10T21:00:00Z',
    lineup: [{ artistId: 'a-neutral-other', role: 'headliner' }],
    source: 'manual',
  };
  const pastPrimavera2022: Event = {
    id: 'past-fest-primavera-sound-bcn-2022',
    title: 'Primavera Sound Barcelona 2022',
    kind: 'festival',
    venueId: 'v-forum',
    startsAt: '2022-06-02T14:00:00Z',
    endsAt: '2022-06-04T23:59:00Z',
    lineup: [
      { artistId: 'a-radiohead', role: 'headliner' },
      { artistId: 'a-belako', role: 'artist' },
      { artistId: 'a-mulero', role: 'artist' },
      { artistId: 'a-fred', role: 'artist' },
      { artistId: 'a-neutral-other', role: 'artist' },
    ],
    source: 'past_archive',
    festivalSeriesId: 'fest-primavera-sound-bcn',
    editionYear: 2022,
    intent: 'attended',
    inferredTags: ['indie', 'post-punk', 'electronic'],
  };
  const pastPrimavera2024: Event = {
    ...pastPrimavera2022,
    id: 'past-fest-primavera-sound-bcn-2024',
    title: 'Primavera Sound Barcelona 2024',
    startsAt: '2024-05-30T14:00:00Z',
    endsAt: '2024-06-01T23:59:00Z',
    editionYear: 2024,
  };
  const futurePrimavera2027: Event = {
    id: 'wl-fest-primavera-sound-bcn-2027',
    title: 'Primavera Sound Barcelona',
    kind: 'festival',
    venueId: 'v-forum',
    startsAt: '2027-06-03T14:00:00Z',
    endsAt: '2027-06-05T23:59:00Z',
    lineup: [{ artistId: 'a-mulero', role: 'headliner' }],
    source: 'gemini_search',
    inferredTags: ['indie', 'electronic'],
  };

  assert.equal(
    resolveFestivalSeriesId(futurePrimavera2027),
    'fest-primavera-sound-bcn'
  );

  const testArtists = { ...artists, 'a-neutral-other': neutralOtherAct };
  const allEvents = [
    pastPrimavera2022,
    pastPrimavera2024,
    futurePrimavera2027,
    neutralSoloRemote,
  ];
  const ctx = {
    artistsById: testArtists,
    venuesById: venues,
    allEvents,
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const scoredFuture = scoreEvent(
    futurePrimavera2027,
    ctx,
    DEFAULT_SCORING_WEIGHTS,
    { includeDistantNoise: true }
  );
  assert.ok(scoredFuture);
  assert.equal(scoredFuture.breakdown.attendedFestivalPoints, 36);
  assert.deepEqual(scoredFuture.breakdown.attendedFestivalYears, [2024, 2022]);

  // Neutral artist who merely shared a giant festival poster should NOT get travel artist intent bonus
  const scoredNeutral = scoreEvent(
    neutralSoloRemote,
    ctx,
    DEFAULT_SCORING_WEIGHTS,
    { includeDistantNoise: true }
  );
  assert.ok(scoredNeutral);
  assert.equal(scoredNeutral.breakdown.intentBonusPoints, 0);

  // Attended selector returns newest-first attended events
  const attendedList = selectAttendedEvents({
    artistsById: testArtists,
    venuesById: venues,
    eventsById: Object.fromEntries(allEvents.map((e) => [e.id, e])),
    homeLocation: BILBAO_HOME_LOCATION,
    scoringWeights: DEFAULT_SCORING_WEIGHTS,
  });
  assert.deepEqual(
    attendedList.map((e) => e.event.id),
    [pastPrimavera2024.id, pastPrimavera2022.id]
  );
});

test('mapPastFestivalsArchiveToBundle converts compact archive JSON into normalized entities', () => {
  const sample: PastFestivalsArchiveFile = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T00:00:00Z',
    festivals: [
      {
        id: 'fest-bilbao-bbk-live',
        name: 'Bilbao BBK Live',
        city: 'Bilbao',
        country: 'España',
        venueId: 'v-kobetamendi',
        venueName: 'Kobetamendi',
        lat: 43.2591,
        lng: -2.9639,
        officialUrl: 'https://bilbaobbklive.com',
        defaultTags: ['indie', 'electronic'],
        editions: [
          {
            year: 2018,
            startDate: '2018-07-12',
            endDate: '2018-07-14',
            lineup: ['Gorillaz', 'The xx', 'Florence + The Machine', 'Gorillaz'],
          },
        ],
      },
    ],
    artistTags: {
      gorillaz: ['alternative', 'electronic', 'hip-hop'],
      'the xx': ['indie-pop', 'electronic'],
    },
  };

  const bundle = mapPastFestivalsArchiveToBundle(sample);
  assert.equal(bundle.venues.length, 1);
  assert.equal(bundle.venues[0].id, 'v-kobetamendi');
  assert.equal(bundle.events.length, 1);
  assert.equal(bundle.events[0].id, 'past-fest-bilbao-bbk-live-2018');
  assert.equal(bundle.events[0].festivalSeriesId, 'fest-bilbao-bbk-live');
  assert.equal(bundle.events[0].editionYear, 2018);
  assert.equal(bundle.events[0].lineup.length, 3);
  assert.equal(bundle.artists.length, 3);

  const gorillaz = bundle.artists.find((a) => a.name === 'Gorillaz');
  assert.deepEqual(gorillaz?.tags, ['alternative', 'electronic', 'hip-hop']);
  const florence = bundle.artists.find((a) => a.name === 'Florence + The Machine');
  assert.deepEqual(florence?.tags, []);
});

test('mapPastFestivalsArchiveToBundle consolidates artist spelling typos and formatting variants', () => {
  const sample: PastFestivalsArchiveFile = {
    schemaVersion: 1,
    generatedAt: '2026-12-28T00:00:00Z',
    festivals: [
      {
        id: 'fest-mad-cool',
        name: 'Mad Cool Festival',
        city: 'Madrid',
        country: 'España',
        venueName: 'Iberdrola Music',
        lat: 40.3413,
        lng: -3.7117,
        officialUrl: 'https://madcoolfestival.es',
        defaultTags: ['rock', 'indie'],
        editions: [
          {
            year: 2023,
            startDate: '2023-07-06',
            endDate: '2023-07-08',
            lineup: [
              'Red Hot Chili Peppers',
              'Red Hot Chilli Peppers',
              "2 Many DJ's",
              'Fontaines DC',
            ],
          },
          {
            year: 2024,
            startDate: '2024-07-10',
            endDate: '2024-07-13',
            lineup: ['Red Hot Chili Peppers', '2manydjs', 'Fontaines D.C.'],
          },
        ],
      },
    ],
    artistTags: {
      'red hot chili peppers': ['rock', 'funk'],
      'fontaines dc': ['post-punk', 'indie-rock'],
    },
  };

  const bundle = mapPastFestivalsArchiveToBundle(sample);
  assert.equal(bundle.artists.length, 3);
  const chili = bundle.artists.find((a) => a.name === 'Red Hot Chili Peppers');
  assert.ok(chili);
  assert.deepEqual(chili.tags, ['rock', 'funk']);

  const fontaines = bundle.artists.find((a) => /fontaines/i.test(a.name));
  assert.ok(fontaines);
  assert.deepEqual(fontaines.tags, ['post-punk', 'indie-rock']);

  // 2023 edition should not list Red Hot Chili Peppers twice
  const ed2023 = bundle.events.find((e) => e.editionYear === 2023);
  assert.equal(ed2023?.lineup.length, 3);
});

test('festival onboarding catalog excludes Primavera Porto, ranks relevant festival acts, and suggests opposite contrasts', () => {
  const archiveBundle = getBundledPastFestivalsArchive();
  const artistsMap: Record<string, Artist> = {};
  for (const a of archiveBundle.artists) artistsMap[a.id] = a;
  const eventsMap: Record<string, Event> = {};
  for (const e of archiveBundle.events) eventsMap[e.id] = e;

  const festivals = getAvailableOnboardingFestivals(eventsMap);
  const festIds = new Set(festivals.map((f) => f.id));
  assert.ok(festivals.length >= 20, `expected >= 20 festivals, got ${festivals.length}`);
  assert.ok(!festIds.has('fest-primavera-porto'), 'Primavera Porto must not clutter festival onboarding');
  assert.ok(festIds.has('fest-azkena-rock'));
  assert.ok(festIds.has('fest-sonar-barcelona'));
  assert.ok(festIds.has('fest-kappa-futur'));
  assert.ok(festIds.has('fest-dekmantel'));
  assert.ok(festIds.has('fest-sonorama-ribera'));

  // Relevant acts for Sónar should return 16 distinct acts with bundled similarArtists
  const sonarActs = pickRelevantArtistsForFestival('fest-sonar-barcelona', {
    artistsById: artistsMap,
    eventsById: eventsMap,
    limit: 16,
  });
  assert.equal(sonarActs.length, 16);
  const withSimilar = sonarActs.filter(
    (c) => (c.artist.similarArtists?.length ?? 0) > 0
  );
  assert.ok(
    withSimilar.length >= 8,
    `expected >= 8 top Sónar acts to carry bundled similarArtists, got ${withSimilar.length}`
  );

  // Opposite festival suggestions for electronic + post-punk profile should surface contrasting Spanish festivals
  const opposites = suggestOppositeFestivals({
    likedFestivalIds: ['fest-sonar-barcelona', 'fest-dekmantel', 'fest-kappa-futur'],
    artistsById: artistsMap,
    allFestivals: festivals,
    limit: 4,
  });
  assert.equal(opposites.length, 4);
  const oppIds = opposites.map((o) => o.festival.id);
  assert.ok(
    oppIds.some((id) =>
      ['fest-sonorama-ribera', 'fest-arenal-sound', 'fest-vina-rock', 'fest-resurrection-fest'].includes(
        id
      )
    ),
    `expected contrasting Spanish festival in opposites, got ${oppIds.join(', ')}`
  );

  // Marking a few artists from Sónar as love should immediately produce local graph affinities in final check
  const ratedArtistsMap: Record<string, Artist> = { ...artistsMap };
  for (const cand of sonarActs.slice(0, 4)) {
    ratedArtistsMap[cand.artist.id] = { ...cand.artist, status: 'love' };
  }
  const finalCheck = buildFinalVerificationRound({
    artistsById: ratedArtistsMap,
    venuesById: {},
    allEvents: [],
    homeLocation: BILBAO_HOME_LOCATION,
  });
  assert.ok(
    finalCheck.affinities.length >= 3,
    `expected >= 3 instant graph affinities in final check, got ${finalCheck.affinities.length}`
  );
});

test('trait-based radar levels unlock 1-2 levels in tutorial and keep ample ceiling for 178-artist power users', () => {
  // Tutorial profile: 12 positive + 6 muted = 18 rated -> Level 2 ("Frontera anti-ruido")
  const tutorialArtists: Record<string, Artist> = {};
  for (let i = 0; i < 6; i += 1) {
    tutorialArtists[`love-${i}`] = {
      id: `love-${i}`,
      name: `Electronic Act ${i}`,
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'uk-garage'],
    };
  }
  for (let i = 0; i < 6; i += 1) {
    tutorialArtists[`like-${i}`] = {
      id: `like-${i}`,
      name: `Post Punk Act ${i}`,
      status: 'like',
      source: 'manual',
      tags: ['post-punk', 'indie-rock'],
    };
  }
  for (let i = 0; i < 6; i += 1) {
    tutorialArtists[`muted-${i}`] = {
      id: `muted-${i}`,
      name: `Pop Comercial Act ${i}`,
      status: 'muted',
      source: 'manual',
      tags: ['pop-comercial', 'reggaeton'],
    };
  }

  const tutLevel = computeRadarLevel({
    artistsById: tutorialArtists,
    eventsById: {},
  });
  assert.equal(tutLevel.level, 2);
  assert.equal(tutLevel.maxLevel, 12);
  assert.equal(tutLevel.unlockedCount, 2);
  assert.ok(tutLevel.fullDescription.length > 40);
  assert.ok(tutLevel.nextTraitTitle && tutLevel.nextUnlockHint);

  // Power-user profile: 37 love + 85 like + 56 muted = 178 rated -> Level 7/12 (room to grow!)
  const powerArtists: Record<string, Artist> = {};
  for (let i = 0; i < 37; i += 1) {
    powerArtists[`p-love-${i}`] = {
      id: `p-love-${i}`,
      name: `Power Love ${i}`,
      status: 'love',
      source: 'manual',
      tags: i % 2 === 0 ? ['electronic', 'uk-garage'] : ['post-punk', 'shoegaze'],
      similarArtists: ['Four Tet', 'Bicep', 'Overmono'],
    };
  }
  for (let i = 0; i < 85; i += 1) {
    powerArtists[`p-like-${i}`] = {
      id: `p-like-${i}`,
      name: `Power Like ${i}`,
      status: 'like',
      source: 'manual',
      tags: ['indie-rock', 'experimental'],
    };
  }
  for (let i = 0; i < 56; i += 1) {
    powerArtists[`p-muted-${i}`] = {
      id: `p-muted-${i}`,
      name: `Power Muted ${i}`,
      status: 'muted',
      source: 'manual',
      tags: ['indie-espanol', 'pop-comercial'],
    };
  }

  const powerLevel = computeRadarLevel({
    artistsById: powerArtists,
    eventsById: {},
  });
  assert.equal(powerLevel.level, 7);
  assert.ok(powerLevel.level < powerLevel.maxLevel, 'power user must still have headroom');
  assert.equal(powerLevel.unlockedCount, 7);
});

test('buildSearchIndex caches by catalogVersion while executeGlobalSearch resolves live artist/event changes', () => {
  const fixture = createInput();
  const input1: SelectorInput = {
    ...fixture,
    catalogVersion: 42,
  };
  const index1 = buildSearchIndex(input1, TODAY_KEY);

  // Vote on an artist without changing catalogVersion (simulates rating from ArtistDetail and pressing back)
  const target = fixture.artistsById['a-ezezez'] ?? Object.values(fixture.artistsById)[0];
  const updatedArtist: Artist = { ...target, status: 'love' };
  const input2: SelectorInput = {
    ...input1,
    artistsById: {
      ...input1.artistsById,
      [target.id]: updatedArtist,
    },
  };
  const index2 = buildSearchIndex(input2, TODAY_KEY);
  assert.equal(index1, index2, 'cached SearchIndex must be reused across status votes');

  const res = executeGlobalSearch(index2, input2, target.name, { scope: 'artists' });
  const hit = res.artists.find((r) => r.artist.id === target.id);
  assert.ok(hit, 'expected target artist in search results');
  assert.equal(hit!.artist.status, 'love', 'executeGlobalSearch must reflect live artist status');

  // Structural catalog change increments catalogVersion and rebuilds index
  const index3 = buildSearchIndex({ ...input2, catalogVersion: 43 }, TODAY_KEY);
  assert.notEqual(index2, index3, 'SearchIndex must rebuild when catalogVersion increments');
});

test('parseTicketInfo avoids misclassifying mixed free notes and parses prefix currencies', () => {
  const kidsFree = parseTicketInfo('15 € (niños gratis)');
  assert.equal(kidsFree?.isFree, false);
  assert.equal(kidsFree?.label, '15 €');

  const ukPound = parseTicketInfo('£28');
  assert.equal(ukPound?.isFree, false);
  assert.equal(ukPound?.label, '28 £');

  const euroPrefix = parseTicketInfo('€20,00');
  assert.equal(euroPrefix?.isFree, false);
  assert.equal(euroPrefix?.label, '20 €');

  const actuallyFree = parseTicketInfo('Entrada libre / Gratis');
  assert.equal(actuallyFree?.isFree, true);
  assert.equal(actuallyFree?.label, 'Gratis');
});
