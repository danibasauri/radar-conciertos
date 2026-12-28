import type { Artist, Event, Venue } from '../types';

export interface RadarLevelInfo {
  level: number;
  title: string;
  xp: number;
  currentLevelMinXp: number;
  nextLevelXp: number | null;
  progress: number;
  xpToNext: number;
  stats: {
    ratedArtists: number;
    interestedEvents: number;
    followedVenues: number;
  };
}

interface LevelTier {
  level: number;
  title: string;
  minXp: number;
}

const LEVEL_TIERS: LevelTier[] = [
  { level: 1, title: 'Oído curioso', minXp: 0 },
  { level: 2, title: 'Habitual de sala', minXp: 15 },
  { level: 3, title: 'Radar fino', minXp: 40 },
  { level: 4, title: 'Promotor infiltrado', minXp: 90 },
  { level: 5, title: 'Cazador de giras', minXp: 180 },
  { level: 6, title: 'Oráculo del directo', minXp: 320 },
];

export function computeRadarLevel(input: {
  artistsById: Record<string, Artist>;
  eventsById: Record<string, Event>;
  venuesById: Record<string, Venue>;
}): RadarLevelInfo {
  let xp = 0;
  let ratedArtists = 0;
  for (const artist of Object.values(input.artistsById)) {
    if (artist.status === 'love') {
      xp += 3;
      ratedArtists += 1;
    } else if (artist.status === 'like') {
      xp += 2;
      ratedArtists += 1;
    } else if (artist.status === 'muted') {
      xp += 1;
      ratedArtists += 1;
    }
  }

  let interestedEvents = 0;
  for (const event of Object.values(input.eventsById)) {
    if (event.intent === 'interested' || event.intent === 'attended') {
      xp += 3;
      interestedEvents += 1;
    }
  }

  let followedVenues = 0;
  for (const venue of Object.values(input.venuesById)) {
    if (venue.followed) {
      xp += 2;
      followedVenues += 1;
    }
  }

  let tierIdx = 0;
  for (let i = LEVEL_TIERS.length - 1; i >= 0; i -= 1) {
    if (xp >= LEVEL_TIERS[i].minXp) {
      tierIdx = i;
      break;
    }
  }

  const current = LEVEL_TIERS[tierIdx];
  const next = LEVEL_TIERS[tierIdx + 1] ?? null;
  const progress = next
    ? Math.max(
        0,
        Math.min(
          1,
          (xp - current.minXp) / Math.max(1, next.minXp - current.minXp)
        )
      )
    : 1;

  return {
    level: current.level,
    title: current.title,
    xp,
    currentLevelMinXp: current.minXp,
    nextLevelXp: next ? next.minXp : null,
    progress,
    xpToNext: next ? Math.max(0, next.minXp - xp) : 0,
    stats: {
      ratedArtists,
      interestedEvents,
      followedVenues,
    },
  };
}
