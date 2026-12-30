import { Platform, Share } from 'react-native';
import type { Artist, Event, Venue } from '../types';
import {
  formatEventDate,
  formatFestivalDates,
  formatShortDateKey,
  isDirectTicketUrl,
  parseTicketInfo,
} from './format';

export interface ShareEventPayload {
  event: Event;
  venue: Venue;
  primaryArtist?: Artist;
  lineupArtists?: Artist[];
  /** Optional YYYY-MM-DD when sharing a specific day of a multi-day festival */
  forDay?: string;
}

function getKindEmoji(kind: Event['kind']): string {
  if (kind === 'festival') return '🎪';
  if (kind === 'club') return '🎧';
  return '🎸';
}

function formatVenueLine(venue: Venue): string {
  const name = venue.name.trim();
  const city = venue.city.trim();
  if (!city) return name;
  if (name.toLowerCase().includes(city.toLowerCase())) {
    return name;
  }
  return `${name}, ${city}`;
}

export function buildEventShareText({
  event,
  venue,
  primaryArtist,
  lineupArtists = [],
  forDay,
}: ShareEventPayload): string {
  const isFestival = event.kind === 'festival';
  const isMultiArtist =
    isFestival || event.lineup.length > 1 || lineupArtists.length > 1;
  const displayTitle =
    isMultiArtist || !primaryArtist ? event.title : primaryArtist.name;

  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);

  let dateLine: string;
  if (isMultiDay) {
    const range = formatFestivalDates(startDateKey, endDateKey);
    dateLine = forDay ? `${formatShortDateKey(forDay)} (${range})` : range;
  } else {
    dateLine = formatEventDate(event.startsAt);
  }

  const lines: string[] = [
    `${getKindEmoji(event.kind)} ${displayTitle}`,
    `📅 ${dateLine}`,
    `📍 ${formatVenueLine(venue)}`,
  ];

  // For festivals (or multi-artist events whose title doesn't already list the artists),
  // include a compact lineup preview so friends immediately know who plays.
  if (isFestival && lineupArtists.length > 0) {
    const names = lineupArtists.map((a) => a.name).filter(Boolean);
    const preview = names.slice(0, 4);
    const remaining = Math.max(0, names.length - preview.length);
    if (preview.length > 0) {
      const lineupSummary =
        remaining > 0
          ? `${preview.join(', ')} (+${remaining} más)`
          : preview.join(', ');
      lines.push(`🎤 ${lineupSummary}`);
    }
  }

  const ticketInfo = parseTicketInfo(event.priceLabel, event.soldOut);
  if (ticketInfo.soldOut) {
    lines.push('🎟️ Agotado');
  } else if (ticketInfo.label) {
    lines.push(`🎟️ ${ticketInfo.label}`);
  }

  if (isDirectTicketUrl(event.url)) {
    lines.push(event.url!.trim());
  }

  return lines.join('\n');
}

export async function shareEvent(payload: ShareEventPayload): Promise<void> {
  const message = buildEventShareText(payload);
  const title = payload.event.title;

  if (Platform.OS === 'web') {
    const nav = globalThis.navigator as
      | (Navigator & {
          share?: (data: { title?: string; text?: string }) => Promise<void>;
        })
      | undefined;
    if (nav?.share) {
      try {
        await nav.share({ title, text: message });
        return;
      } catch (err) {
        // Respect explicit user cancellation without overwriting their clipboard
        if (err && typeof err === 'object' && (err as { name?: string }).name === 'AbortError') {
          return;
        }
        // Otherwise fall back to clipboard copy
      }
    }
    if (nav?.clipboard?.writeText) {
      try {
        await nav.clipboard.writeText(message);
      } catch {
        // Ignore clipboard denial
      }
    }
    return;
  }

  try {
    await Share.share({
      title,
      message,
    });
  } catch {
    // Ignore cancellation / OS sheet errors
  }
}
