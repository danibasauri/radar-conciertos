import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS } from '../../theme';
import type { Artist } from '../../types';
import type { ArtistEventsSummary } from '../../utils/festivalOnboarding';
import { normalizeName } from './tunerShared';

export type ContextPillKind = 'events' | 'similar';

export interface ExpandedArtistContext {
  artistId: string;
  kind: ContextPillKind;
}

/**
 * Returns additional graph-similar artist names that are NOT the artist itself
 * and NOT already mentioned in the card's personalized `+` / `-` reason lines.
 */
export function getDistinctSimilarArtists(
  artistName: string,
  similarArtists: string[] | undefined,
  alreadyMentionedText?: string
): string[] {
  if (!similarArtists || similarArtists.length === 0) return [];
  const normSelf = normalizeName(artistName);
  const normMentioned = alreadyMentionedText
    ? normalizeName(alreadyMentionedText)
    : '';
  const out: string[] = [];
  const seen = new Set<string>();

  for (const raw of similarArtists) {
    const clean = raw.trim();
    const norm = normalizeName(clean);
    if (!norm || norm === normSelf || seen.has(norm)) continue;
    if (normMentioned && normMentioned.includes(norm)) continue;
    seen.add(norm);
    out.push(clean);
    if (out.length >= 6) break;
  }
  return out;
}

export function formatSimilarArtistWithStatus(
  name: string,
  artistsById?: Record<string, Artist>,
  artistIdByNormName?: ReadonlyMap<string, string>
): string {
  if (!artistsById || !artistIdByNormName) return name;
  const id = artistIdByNormName.get(normalizeName(name));
  const status = id ? artistsById[id]?.status : undefined;
  if (status === 'idol') return `⭐ ${name}`;
  if (status === 'love') return `❤️ ${name}`;
  if (status === 'like') return `👍 ${name}`;
  if (status === 'muted') return `👎 ${name}`;
  return name;
}

export interface ArtistEventsPillProps {
  artistId: string;
  eventsSummary: ArtistEventsSummary;
  expandedContext: ExpandedArtistContext | null;
  onToggleContext: (next: ExpandedArtistContext | null) => void;
}

/**
 * Single, secondary collapsible pill exclusively for concerts & past festivals ("dónde toca").
 */
export const ArtistEventsPill: React.FC<ArtistEventsPillProps> = ({
  artistId,
  eventsSummary,
  expandedContext,
  onToggleContext,
}) => {
  const hasEvents =
    eventsSummary.upcoming.length > 0 || eventsSummary.pastFestivals.length > 0;
  const label = eventsSummary.pillLabel;
  if (!hasEvents || !label) return null;

  const isExpanded =
    expandedContext?.artistId === artistId && expandedContext.kind === 'events';
  const isUpcoming = eventsSummary.hasUpcoming;

  return (
    <Pressable
      onPress={() =>
        onToggleContext(isExpanded ? null : { artistId, kind: 'events' })
      }
      hitSlop={4}
      accessibilityRole="button"
      accessibilityState={{ expanded: isExpanded }}
      style={({ pressed }) => [
        styles.pill,
        isUpcoming ? styles.pillUpcoming : styles.pillArchive,
        isExpanded && styles.pillExpanded,
        pressed && styles.pressed,
      ]}
    >
      <Ionicons
        name={isUpcoming ? 'calendar-outline' : 'albums-outline'}
        size={10}
        color={isUpcoming ? COLORS.going : COLORS.textMuted}
      />
      <Text
        style={[styles.pillText, isUpcoming && styles.pillTextUpcoming]}
        numberOfLines={1}
      >
        {label}
      </Text>
      <Ionicons
        name={isExpanded ? 'chevron-up' : 'chevron-down'}
        size={10}
        color={isUpcoming ? COLORS.going : COLORS.textMuted}
      />
    </Pressable>
  );
};

export interface ArtistEventsDrawerProps {
  artistId: string;
  eventsSummary: ArtistEventsSummary;
  expandedContext: ExpandedArtistContext | null;
}

export const ArtistEventsDrawer: React.FC<ArtistEventsDrawerProps> = ({
  artistId,
  eventsSummary,
  expandedContext,
}) => {
  const isExpanded =
    expandedContext?.artistId === artistId && expandedContext.kind === 'events';
  if (!isExpanded) return null;

  if (
    eventsSummary.upcoming.length === 0 &&
    eventsSummary.pastFestivals.length === 0
  ) {
    return null;
  }

  return (
    <View style={styles.drawer}>
      {eventsSummary.upcoming.length > 0 && (
        <View style={styles.group}>
          <Text style={styles.groupTitleUpcoming}>Próximas fechas</Text>
          {eventsSummary.upcoming.map((u) => (
            <Text key={u.eventId} style={styles.line} numberOfLines={1}>
              • {u.dateLabel} · {u.venueLabel || u.title}
            </Text>
          ))}
        </View>
      )}

      {eventsSummary.pastFestivals.length > 0 && (
        <View style={styles.group}>
          <Text style={styles.groupTitle}>Festivales en archivo</Text>
          {eventsSummary.pastFestivals.map((pf) => (
            <Text key={pf.festivalName} style={styles.line} numberOfLines={1}>
              • {pf.festivalName} ({pf.years.slice(0, 4).join(', ')})
            </Text>
          ))}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3.5,
    paddingHorizontal: 7.5,
    paddingVertical: 2.5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    maxWidth: '52%',
    flexShrink: 0,
  },
  pillUpcoming: {
    backgroundColor: COLORS.goingSoft,
    borderColor: 'rgba(45, 212, 191, 0.35)',
  },
  pillArchive: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
  },
  pillExpanded: {
    borderColor: COLORS.accent,
  },
  pillText: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textMuted,
    flexShrink: 1,
  },
  pillTextUpcoming: {
    color: COLORS.going,
  },
  pressed: {
    opacity: 0.72,
  },
  drawer: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 6,
  },
  group: {
    gap: 2,
  },
  groupTitle: {
    fontSize: 10.5,
    fontWeight: '800',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  groupTitleUpcoming: {
    fontSize: 10.5,
    fontWeight: '800',
    color: COLORS.going,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
  },
  line: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    lineHeight: 16.5,
  },
});
