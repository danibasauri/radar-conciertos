import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BILBAO_HOME_LOCATION,
  DEFAULT_SCORING_WEIGHTS,
  rankArtistTourEvents,
  rankFestivals,
  rankLocalEvents,
  scoreLocalEvent,
  type ScoringContext,
} from './scoring.ts';
import type { Artist, Event, Festival, Venue } from './types.ts';

const bilbaoVenue: Venue = {
  id: 'v-bilbao',
  name: 'Kafe Antzokia',
  city: 'Bilbao',
  country: 'España',
  lat: 43.2646,
  lng: -2.9277,
  followed: true,
};

const donostiaVenue: Venue = {
  id: 'v-donostia',
  name: 'Dabadaba',
  city: 'Donostia',
  country: 'España',
  lat: 43.3186,
  lng: -1.9756,
  followed: false,
};

const berlinVenue: Venue = {
  id: 'v-berlin',
  name: 'Berghain',
  city: 'Berlín',
  country: 'Alemania',
  lat: 52.5111,
  lng: 13.443,
  followed: false,
};

function makeArtists(): Record<string, Artist> {
  return {
    loveArtist: {
      id: 'loveArtist',
      name: 'Four Tet',
      status: 'love',
      source: 'manual',
      tags: ['electronic', 'uk-electronic'],
    },
    likeArtist: {
      id: 'likeArtist',
      name: 'Caribou',
      status: 'like',
      source: 'manual',
      tags: ['electronic', 'house'],
    },
    suggestedArtist: {
      id: 'suggestedArtist',
      name: 'Rival Consoles',
      status: 'neutral',
      source: 'suggested',
      tags: ['electronic', 'modular'],
    },
    mutedArtist: {
      id: 'mutedArtist',
      name: 'Silenciado',
      status: 'muted',
      source: 'manual',
      tags: ['pop'],
    },
  };
}

const venuesById: Record<string, Venue> = {
  'v-bilbao': bilbaoVenue,
  'v-donostia': donostiaVenue,
  'v-berlin': berlinVenue,
};

test('local scoring orders love > like > suggested, adds followed venue bonus, and excludes muted & passed', () => {
  const artistsById = makeArtists();
  const events: Event[] = [
    { id: 'e-love', artistId: 'loveArtist', venueId: 'v-bilbao', startsAt: '2027-02-01T21:00:00Z', source: 'mock' },
    { id: 'e-like', artistId: 'likeArtist', venueId: 'v-bilbao', startsAt: '2027-02-02T21:00:00Z', source: 'mock' },
    { id: 'e-sugg', artistId: 'suggestedArtist', venueId: 'v-bilbao', startsAt: '2027-02-03T21:00:00Z', source: 'mock' },
    { id: 'e-muted', artistId: 'mutedArtist', venueId: 'v-bilbao', startsAt: '2027-02-04T21:00:00Z', source: 'mock' },
    { id: 'e-passed', artistId: 'loveArtist', venueId: 'v-donostia', startsAt: '2027-02-05T21:00:00Z', source: 'mock', intent: 'passed' },
  ];

  const ctx: ScoringContext = {
    artistsById,
    venuesById,
    allEvents: events,
    homeLocation: BILBAO_HOME_LOCATION,
  };

  const ranked = rankLocalEvents(events, ctx, DEFAULT_SCORING_WEIGHTS);
  assert.deepEqual(
    ranked.map((r) => r.event.id),
    ['e-love', 'e-like', 'e-sugg']
  );

  // Passing one concert of loveArtist must not penalize their other concert
  assert.equal(ranked[0].breakdown.artistStatusPoints, DEFAULT_SCORING_WEIGHTS.localLove);
  assert.equal(ranked[0].breakdown.followedVenuePoints, DEFAULT_SCORING_WEIGHTS.followedVenue);
  assert.equal(ranked[0].breakdown.intentBonusPoints, 0);
});

test('going / would_go signals away from home boost artist and shared-scene scores', () => {
  const artistsById = makeArtists();
  const localEvent: Event = {
    id: 'e-local-sugg',
    artistId: 'suggestedArtist',
    venueId: 'v-bilbao',
    startsAt: '2027-03-01T21:00:00Z',
    source: 'mock',
  };
  const awayEvent: Event = {
    id: 'e-away-love',
    artistId: 'loveArtist',
    venueId: 'v-berlin',
    startsAt: '2027-04-01T21:00:00Z',
    source: 'mock',
    intent: 'would_go',
  };

  const withoutIntent = scoreLocalEvent(localEvent, {
    artistsById,
    venuesById,
    allEvents: [localEvent],
    homeLocation: BILBAO_HOME_LOCATION,
  });
  const withAwayIntent = scoreLocalEvent(localEvent, {
    artistsById,
    venuesById,
    allEvents: [localEvent, awayEvent],
    homeLocation: BILBAO_HOME_LOCATION,
  });

  assert.ok(withoutIntent && withAwayIntent);
  assert.ok(withAwayIntent.breakdown.intentBonusPoints > 0);
  assert.ok(withAwayIntent.score > withoutIntent.score);

  const tour = rankArtistTourEvents(
    [awayEvent],
    {
      artistsById,
      venuesById,
      allEvents: [localEvent, awayEvent],
      homeLocation: BILBAO_HOME_LOCATION,
    },
    { onlyLove: true }
  );
  assert.equal(tour.length, 1);
  assert.ok(tour[0].travelBonusPoints > 0);
});

test('festivals score love (+10), like (+2), suggested (+1) and exclude muted', () => {
  const artistsById = makeArtists();
  const festivals: Festival[] = [
    {
      id: 'f-small',
      name: 'Small Fest',
      city: 'Bilbao',
      country: 'España',
      startDate: '2027-07-01',
      endDate: '2027-07-02',
      lineupArtistIds: ['likeArtist', 'mutedArtist'],
    },
    {
      id: 'f-big',
      name: 'Big Fest',
      city: 'Barcelona',
      country: 'España',
      startDate: '2027-06-01',
      endDate: '2027-06-03',
      lineupArtistIds: ['loveArtist', 'likeArtist', 'suggestedArtist', 'mutedArtist'],
    },
  ];

  const ranked = rankFestivals(festivals, artistsById, DEFAULT_SCORING_WEIGHTS);
  assert.equal(ranked[0].festival.id, 'f-big');
  assert.equal(ranked[0].score, 13); // 10 + 2 + 1
  assert.equal(ranked[0].loveArtists.length, 1);
  assert.equal(ranked[0].likeArtists.length, 1);
  assert.equal(ranked[0].suggestedArtists.length, 1);
  assert.equal(ranked[1].score, 2);
});
