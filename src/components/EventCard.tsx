import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  Event,
  EventIntent,
  LocalScoreBreakdown,
  Venue,
} from '../types';
import { formatDistanceKm, formatEventDate } from '../utils/format';

interface EventCardProps {
  event: Event;
  artist: Artist;
  venue: Venue;
  distanceKm: number;
  score?: number;
  breakdown?: LocalScoreBreakdown;
  travelBonusPoints?: number;
  onPressArtist: (artistId: string) => void;
  onPressVenue: (venueId: string) => void;
  onToggleIntent: (eventId: string, intent: EventIntent) => void;
}

function getStatusBadge(artist: Artist): {
  label: string;
  color: string;
  bg: string;
} | null {
  if (artist.status === 'love') {
    return { label: 'LOVE', color: COLORS.love, bg: COLORS.loveSoft };
  }
  if (artist.status === 'like') {
    return { label: 'LIKE', color: COLORS.like, bg: COLORS.likeSoft };
  }
  if (artist.source === 'suggested') {
    return { label: 'SUGERIDO', color: COLORS.accent, bg: COLORS.accentSoft };
  }
  return null;
}

export const EventCard: React.FC<EventCardProps> = ({
  event,
  artist,
  venue,
  distanceKm,
  score,
  breakdown,
  travelBonusPoints,
  onPressArtist,
  onPressVenue,
  onToggleIntent,
}) => {
  const badge = getStatusBadge(artist);

  return (
    <View style={styles.card}>
      {/* Cabecera: Artista + Score */}
      <View style={styles.topRow}>
        <Pressable
          onPress={() => onPressArtist(artist.id)}
          style={({ pressed }) => [styles.artistHeader, pressed && styles.pressed]}
        >
          <View style={styles.artistNameRow}>
            <Text style={styles.artistName} numberOfLines={1}>
              {artist.name}
            </Text>
            {badge && (
              <View style={[styles.badge, { backgroundColor: badge.bg }]}>
                <Text style={[styles.badgeText, { color: badge.color }]}>
                  {badge.label}
                </Text>
              </View>
            )}
          </View>
          {artist.tags.length > 0 && (
            <Text style={styles.tags} numberOfLines={1}>
              {artist.tags.slice(0, 3).join(' · ')}
            </Text>
          )}
        </Pressable>

        {typeof score === 'number' && (
          <View style={styles.scoreBox}>
            <Text style={styles.scoreValue}>{score}</Text>
            <Text style={styles.scoreLabel}>pts</Text>
          </View>
        )}
      </View>

      {/* Sala, ciudad, fecha y distancia */}
      <Pressable
        onPress={() => onPressVenue(venue.id)}
        style={({ pressed }) => [styles.venueBlock, pressed && styles.pressed]}
      >
        <View style={styles.venueRow}>
          <Ionicons
            name={venue.followed ? 'star' : 'location-outline'}
            size={14}
            color={venue.followed ? COLORS.wouldGo : COLORS.textMuted}
          />
          <Text style={styles.venueText} numberOfLines={1}>
            {venue.name} · {venue.city}
          </Text>
          <Text style={styles.distanceText}>{formatDistanceKm(distanceKm)}</Text>
        </View>

        <View style={styles.metaRow}>
          <View style={styles.dateRow}>
            <Ionicons name="calendar-outline" size={13} color={COLORS.textMuted} />
            <Text style={styles.dateText}>{formatEventDate(event.startsAt)}</Text>
          </View>
          {event.priceLabel && (
            <Text style={styles.priceText}>{event.priceLabel}</Text>
          )}
        </View>
      </Pressable>

      {/* Señales de scoring (sala seguida / bonus de intención o viaje) */}
      {(venue.followed ||
        (breakdown && breakdown.intentBonusPoints > 0) ||
        (travelBonusPoints && travelBonusPoints > 0)) && (
        <View style={styles.reasonsRow}>
          {venue.followed && (
            <View style={styles.reasonChip}>
              <Text style={styles.reasonText}>Sala seguida</Text>
            </View>
          )}
          {breakdown && breakdown.intentBonusPoints > 0 && (
            <View style={[styles.reasonChip, styles.reasonChipHighlight]}>
              <Text style={[styles.reasonText, styles.reasonTextHighlight]}>
                +{breakdown.intentBonusPoints} afinidad directo
              </Text>
            </View>
          )}
          {travelBonusPoints && travelBonusPoints > 0 && !breakdown && (
            <View style={[styles.reasonChip, styles.reasonChipHighlight]}>
              <Text style={[styles.reasonText, styles.reasonTextHighlight]}>
                +{travelBonusPoints} bonus viaje
              </Text>
            </View>
          )}
        </View>
      )}

      {/* Botones rápidos de EventIntent */}
      <View style={styles.intentRow}>
        <IntentButton
          label="Voy"
          icon="checkmark-circle"
          active={event.intent === 'going'}
          activeColor={COLORS.going}
          activeBg={COLORS.goingSoft}
          onPress={() => onToggleIntent(event.id, 'going')}
        />
        <IntentButton
          label="Iría"
          icon="sparkles"
          active={event.intent === 'would_go'}
          activeColor={COLORS.wouldGo}
          activeBg={COLORS.wouldGoSoft}
          onPress={() => onToggleIntent(event.id, 'would_go')}
        />
        <IntentButton
          label="Paso"
          icon="close-circle-outline"
          active={event.intent === 'passed'}
          activeColor={COLORS.passed}
          activeBg={COLORS.passedSoft}
          onPress={() => onToggleIntent(event.id, 'passed')}
        />
      </View>
    </View>
  );
};

interface IntentButtonProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  active: boolean;
  activeColor: string;
  activeBg: string;
  onPress: () => void;
}

const IntentButton: React.FC<IntentButtonProps> = ({
  label,
  icon,
  active,
  activeColor,
  activeBg,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [
      styles.intentBtn,
      active && { backgroundColor: activeBg, borderColor: activeColor },
      pressed && styles.pressed,
    ]}
    accessibilityRole="button"
    accessibilityState={{ selected: active }}
  >
    <Ionicons
      name={icon}
      size={15}
      color={active ? activeColor : COLORS.textMuted}
    />
    <Text
      style={[
        styles.intentLabel,
        active && { color: activeColor, fontWeight: '700' },
      ]}
    >
      {label}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    marginBottom: SPACING.md,
    gap: SPACING.sm,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  artistHeader: {
    flex: 1,
    gap: 3,
  },
  artistNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    flexWrap: 'wrap',
  },
  artistName: {
    fontSize: 18,
    fontWeight: '700',
    color: COLORS.text,
  },
  badge: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  badgeText: {
    fontSize: 10,
    fontWeight: '800',
    letterSpacing: 0.5,
  },
  tags: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  scoreBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: COLORS.border,
    minWidth: 52,
  },
  scoreValue: {
    fontSize: 15,
    fontWeight: '800',
    color: COLORS.text,
  },
  scoreLabel: {
    fontSize: 10,
    color: COLORS.textSubtle,
    marginTop: -2,
  },
  venueBlock: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    padding: SPACING.md,
    gap: 6,
  },
  venueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  venueText: {
    flex: 1,
    fontSize: 14,
    fontWeight: '600',
    color: COLORS.text,
  },
  distanceText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  dateRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  dateText: {
    fontSize: 13,
    color: COLORS.textMuted,
  },
  priceText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  reasonsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  reasonChip: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  reasonChipHighlight: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  reasonText: {
    fontSize: 11,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  reasonTextHighlight: {
    color: '#C7B8FF',
  },
  intentRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 2,
  },
  intentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 8,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  intentLabel: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  pressed: {
    opacity: 0.75,
  },
});
