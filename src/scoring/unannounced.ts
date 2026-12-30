import type { Artist, Event } from '../types';

const EXPLICIT_PLACEHOLDER_ARTIST_REGEX =
  /^(?:tba|tbc|to be announced|to be confirmed|por confirmar|sin confirmar|sin confirmaciones|artistas?\s+por\s+confirmar|line-?up\s+tba|cartel\s+por\s+confirmar|various\s+artists|varios\s+artistas)$/i;

function normalizeStrictFestivalLabel(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\b20\d{2}\b/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Returns true if `artistName` is not a real performer but an unannounced-lineup
 * placeholder (explicit "TBA / Por confirmar", or a festival's own title like "Dantz Festival 2027").
 */
export function isPlaceholderArtistName(
  artistName: string,
  event: Pick<Event, 'title' | 'kind'>
): boolean {
  const cleaned = artistName.trim();
  if (!cleaned) return true;
  if (EXPLICIT_PLACEHOLDER_ARTIST_REGEX.test(cleaned)) return true;

  if (event.kind !== 'festival') return false;

  const normArtist = normalizeStrictFestivalLabel(cleaned);
  const normTitle = normalizeStrictFestivalLabel(event.title);
  return Boolean(normArtist && normTitle && normArtist === normTitle);
}

/**
 * Detects events whose lineup has not been announced yet:
 * - empty `lineup` array, OR
 * - single unrated placeholder entry matching the festival title or "TBA / Por confirmar".
 */
export function isUnannouncedLineupEvent(
  event: Pick<Event, 'title' | 'kind' | 'lineup'>,
  artistsById?: Record<string, Artist>
): boolean {
  if (event.lineup.length === 0) return true;
  if (event.lineup.length !== 1) return false;
  const sole = event.lineup[0];
  const resolved = artistsById?.[sole.artistId];
  if (resolved && resolved.status !== 'neutral') {
    return false;
  }
  const soleName = resolved?.name || sole.artistName || '';
  if (!soleName) return false;
  return isPlaceholderArtistName(soleName, event);
}

/**
 * Resolves scene tags for an unannounced event, combining `event.inferredTags`
 * with any genre tags previously attached to its placeholder entry in legacy feeds.
 */
export function getUnannouncedEventTags(
  event: Pick<Event, 'inferredTags' | 'lineup'>,
  artistsById?: Record<string, Artist>
): string[] {
  if (event.inferredTags && event.inferredTags.length > 0) {
    return event.inferredTags;
  }
  const sole = event.lineup[0];
  const placeholderTags = sole ? artistsById?.[sole.artistId]?.tags : undefined;
  return placeholderTags && placeholderTags.length > 0 ? placeholderTags : [];
}
