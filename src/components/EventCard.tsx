import { Ionicons } from '@expo/vector-icons';
import React, { useState } from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { heatIntensityToColor, normalizeHeatIntensity } from '../scoring';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  EventIntent,
  RadarDayEventItem,
  ScoredEvent,
} from '../types';
import { openExternalUrl } from '../utils/deepLinks';
import {
  formatEventDate,
  formatEventTime,
  formatFestivalDates,
  isDirectTicketUrl,
  parseTicketInfo,
} from '../utils/format';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from './ArtistQuickActions';

const MAX_INLINE_LINEUP_ARTISTS = 3;

interface EventCardProps {
  scored: ScoredEvent | RadarDayEventItem;
  homeCity?: string;
  onPressEvent?: (eventId: string, forDay?: string) => void;
  onPressArtist: (artistId: string) => void;
  onPressVenue?: (venueId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
  onToggleIntent: (eventId: string, intent: EventIntent) => void;
}

function isRadarDayItem(
  scored: ScoredEvent | RadarDayEventItem
): scored is RadarDayEventItem {
  return 'dateKey' in scored && 'dayIndex' in scored && 'totalDays' in scored;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '');
  if (clean.length !== 6) return COLORS.surface;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) {
    return COLORS.surface;
  }
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function getStatusDotColor(artist: Artist): string | null {
  if (artist.status === 'love') return COLORS.love;
  if (artist.status === 'like') return COLORS.like;
  if (artist.source === 'suggested') return COLORS.accent;
  return null;
}

const EventCardInner: React.FC<EventCardProps> = ({
  scored,
  homeCity = 'Bilbao',
  onPressEvent,
  onPressArtist,
  onPressVenue,
  onToggleArtistStatus,
  onToggleIntent,
}) => {
  const [imageError, setImageError] = useState(false);

  const {
    event,
    venue,
    primaryArtist,
    lineupArtists,
    score,
    distanceKm,
    breakdown,
  } = scored;

  const dayItem = isRadarDayItem(scored) ? scored : null;
  const isFestival = event.kind === 'festival';
  const isMultiArtist =
    isFestival || event.lineup.length > 1 || lineupArtists.length > 1;
  const showImage = Boolean(event.imageUrl && !imageError);
  const isDemoted = (breakdown?.negativeTagPoints ?? 0) < 0;

  const heatIntensity = normalizeHeatIntensity(score);
  const hasPositiveScore = score > 0;
  const heatColor = hasPositiveScore
    ? heatIntensityToColor(heatIntensity, true)
    : COLORS.border;
  // Subtle tint scaled gently with intensity so red/orange stands out without shouting
  const cardTintBg = isDemoted
    ? COLORS.surface
    : hasPositiveScore
    ? hexToRgba(heatColor, 0.06 + heatIntensity * 0.08)
    : COLORS.surface;

  const visibleLineup = lineupArtists.slice(0, MAX_INLINE_LINEUP_ARTISTS);
  const totalUniqueLineupIds = new Set(event.lineup.map((e) => e.artistId)).size;
  const remainingActs = Math.max(
    0,
    Math.max(lineupArtists.length, totalUniqueLineupIds) - visibleLineup.length
  );

  const displayTags =
    primaryArtist.tags.length > 0
      ? primaryArtist.tags
      : (event.inferredTags ?? []);

  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);

  const isLocalCity =
    venue.city.trim().toLowerCase() === homeCity.trim().toLowerCase() ||
    distanceKm <= 20;

  const locationLabel = isLocalCity
    ? venue.name
    : `${venue.name} · ${venue.city}`;

  const timeLabel = (() => {
    if (isMultiDay) {
      const range = formatFestivalDates(startDateKey, endDateKey);
      if (dayItem && dayItem.totalDays > 1) {
        return `Día ${dayItem.dayIndex}/${dayItem.totalDays} · ${range}`;
      }
      return range;
    }
    if (dayItem) {
      return formatEventTime(event.startsAt);
    }
    return formatEventDate(event.startsAt);
  })();

  const handleOpenEventDetail = () => {
    if (!onPressEvent) {
      onPressArtist(primaryArtist.id);
      return;
    }
    onPressEvent(
      event.id,
      dayItem && dayItem.totalDays > 1 ? dayItem.dateKey : undefined
    );
  };

  const ticketInfo = parseTicketInfo(event.priceLabel, event.soldOut);
  const hasUrl = isDirectTicketUrl(event.url);
  const hasTicketInfo = Boolean(ticketInfo.label || ticketInfo.soldOut || hasUrl);
  const ticketText = ticketInfo.label ?? (hasUrl ? 'Info' : '');

  const renderTicketControl = () => {
    if (!hasTicketInfo || !ticketText) return null;
    const isSoldOut = ticketInfo.soldOut;
    const isClickable = hasUrl && !isSoldOut;

    const inner = (
      <View
        style={[
          styles.ticketPill,
          !isSoldOut && hasUrl && styles.ticketPillLink,
          isSoldOut && styles.ticketPillSoldOut,
        ]}
      >
        <Text
          style={[
            styles.ticketText,
            isSoldOut && styles.ticketTextSoldOut,
          ]}
          numberOfLines={1}
        >
          {ticketText}
        </Text>
        {isClickable && (
          <Ionicons
            name="open-outline"
            size={10}
            color={COLORS.textMuted}
          />
        )}
      </View>
    );

    if (!isClickable) {
      return inner;
    }

    return (
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          void openExternalUrl(event.url!);
        }}
        hitSlop={6}
        style={({ pressed }) => [pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel={`${ticketText}. Abrir entradas`}
      >
        {inner}
      </Pressable>
    );
  };

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: cardTintBg,
          borderLeftColor: isDemoted ? COLORS.passed : heatColor,
        },
        isDemoted && styles.cardDemoted,
      ]}
    >
      {/* Cabecera tocable -> EventDetailScreen */}
      <Pressable
        onPress={handleOpenEventDetail}
        style={({ pressed }) => [styles.mainArea, pressed && styles.pressed]}
      >
        <View style={styles.topRow}>
          {showImage && event.imageUrl && (
            <Image
              source={{ uri: event.imageUrl }}
              style={styles.thumbnail}
              resizeMode="cover"
              onError={() => setImageError(true)}
            />
          )}

          <View style={styles.titleCol}>
            <View style={styles.titleRow}>
              {!isMultiArtist && getStatusDotColor(primaryArtist) && (
                <View
                  style={[
                    styles.statusDot,
                    { backgroundColor: getStatusDotColor(primaryArtist)! },
                  ]}
                />
              )}
              <Text style={styles.title} numberOfLines={2}>
                {isMultiArtist ? event.title : primaryArtist.name}
              </Text>
            </View>

            {!isMultiArtist && displayTags.length > 0 && (
              <Text style={styles.tags} numberOfLines={1}>
                {displayTags.slice(0, 4).join(' · ')}
              </Text>
            )}
          </View>

          {renderTicketControl()}
        </View>

        {/* Sala y hora en 1 sola línea limpia (sin caja ni distancia) */}
        <Pressable
          onPress={
            onPressVenue
              ? (e) => {
                  e.stopPropagation();
                  onPressVenue(venue.id);
                }
              : undefined
          }
          disabled={!onPressVenue}
          hitSlop={4}
          style={styles.venueLine}
        >
          <Ionicons
            name={venue.followed ? 'star' : 'location-outline'}
            size={12}
            color={venue.followed ? COLORS.wouldGo : COLORS.textSubtle}
          />
          <Text style={styles.venueText} numberOfLines={1}>
            {locationLabel}
            {timeLabel ? ` · ${timeLabel}` : ''}
          </Text>
          {isFestival && (
            <Text style={styles.kindInlineTag}>FEST</Text>
          )}
        </Pressable>
      </Pressable>

      {/* Bloque multi-artista compacto */}
      {isMultiArtist && (
        <View style={styles.lineupBox}>
          {visibleLineup.map((artist) => {
            const dotColor = getStatusDotColor(artist);
            return (
              <View key={artist.id} style={styles.lineupRow}>
                <Pressable
                  onPress={() => onPressArtist(artist.id)}
                  style={({ pressed }) => [
                    styles.lineupArtistBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  {dotColor && (
                    <View
                      style={[styles.miniDot, { backgroundColor: dotColor }]}
                    />
                  )}
                  <Text style={styles.lineupArtistName} numberOfLines={1}>
                    {artist.name}
                  </Text>
                </Pressable>

                <ArtistQuickActions
                  status={artist.status}
                  onToggle={(target) => onToggleArtistStatus(artist.id, target)}
                  variant="icons"
                />
              </View>
            );
          })}

          {onPressEvent && remainingActs > 0 && (
            <Pressable
              onPress={handleOpenEventDetail}
              style={({ pressed }) => [
                styles.moreLineupInline,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.moreLineupText}>
                +{remainingActs} {remainingActs === 1 ? 'artista' : 'artistas'} más
              </Text>
              <Ionicons name="chevron-forward" size={12} color={COLORS.accent} />
            </Pressable>
          )}
        </View>
      )}

      {/* Votación compacta */}
      {isMultiArtist ? (
        <View style={styles.multiIntentRow}>
          <Pressable
            onPress={() => onToggleIntent(event.id, 'interested')}
            style={({ pressed }) => [
              styles.intentBtnWide,
              event.intent === 'interested' && {
                backgroundColor: COLORS.goingSoft,
                borderColor: COLORS.going,
              },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: event.intent === 'interested' }}
          >
            <Ionicons
              name="checkmark-circle"
              size={14}
              color={
                event.intent === 'interested' ? COLORS.going : COLORS.textMuted
              }
            />
            <Text
              style={[
                styles.intentLabel,
                event.intent === 'interested' && {
                  color: COLORS.going,
                  fontWeight: '700',
                },
              ]}
            >
              Me encaja
            </Text>
          </Pressable>

          <Pressable
            onPress={() => onToggleIntent(event.id, 'passed')}
            style={({ pressed }) => [
              styles.intentBtnWide,
              event.intent === 'passed' && {
                backgroundColor: COLORS.passedSoft,
                borderColor: COLORS.passed,
              },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: event.intent === 'passed' }}
          >
            <Ionicons
              name="close-circle-outline"
              size={14}
              color={
                event.intent === 'passed' ? COLORS.passed : COLORS.textMuted
              }
            />
            <Text
              style={[
                styles.intentLabel,
                event.intent === 'passed' && {
                  color: COLORS.passed,
                  fontWeight: '700',
                },
              ]}
            >
              Paso
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.compactFeedbackRow}>
          <ArtistQuickActions
            status={primaryArtist.status}
            onToggle={(target) => onToggleArtistStatus(primaryArtist.id, target)}
            variant="icons"
          />

          <View style={styles.verticalDivider} />

          <Pressable
            onPress={() => onToggleIntent(event.id, 'interested')}
            style={({ pressed }) => [
              styles.intentBtnCompact,
              event.intent === 'interested' && {
                backgroundColor: COLORS.goingSoft,
                borderColor: COLORS.going,
              },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: event.intent === 'interested' }}
            accessibilityLabel="Me encaja"
          >
            <Ionicons
              name="checkmark"
              size={14}
              color={
                event.intent === 'interested' ? COLORS.going : COLORS.textMuted
              }
            />
            <Text
              style={[
                styles.intentLabel,
                event.intent === 'interested' && {
                  color: COLORS.going,
                  fontWeight: '700',
                },
              ]}
              numberOfLines={1}
            >
              Me encaja
            </Text>
          </Pressable>

          <Pressable
            onPress={() => onToggleIntent(event.id, 'passed')}
            style={({ pressed }) => [
              styles.passIconBtn,
              event.intent === 'passed' && {
                backgroundColor: COLORS.passedSoft,
                borderColor: COLORS.passed,
              },
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityState={{ selected: event.intent === 'passed' }}
            accessibilityLabel="Paso de este concierto"
          >
            <Ionicons
              name="close"
              size={15}
              color={
                event.intent === 'passed' ? COLORS.text : COLORS.textMuted
              }
            />
          </Pressable>
        </View>
      )}
    </View>
  );
};

export const EventCard = React.memo(EventCardInner);

const styles = StyleSheet.create({
  card: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    marginBottom: SPACING.sm,
    gap: 8,
  },
  cardDemoted: {
    opacity: 0.68,
  },
  mainArea: {
    gap: 5,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  thumbnail: {
    width: 40,
    height: 40,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  titleCol: {
    flex: 1,
    gap: 2,
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  statusDot: {
    width: 7,
    height: 7,
    borderRadius: 4,
    flexShrink: 0,
  },
  title: {
    flex: 1,
    fontSize: 15,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 19,
  },
  tags: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  ticketPill: {
    width: 78,
    height: 24,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.1)',
    flexShrink: 0,
  },
  ticketPillLink: {
    borderColor: 'rgba(255, 255, 255, 0.18)',
  },
  ticketPillSoldOut: {
    backgroundColor: 'rgba(100, 116, 139, 0.12)',
    borderColor: 'rgba(100, 116, 139, 0.25)',
    opacity: 0.52,
  },
  ticketText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.text,
  },
  ticketTextSoldOut: {
    color: COLORS.textSubtle,
    textDecorationLine: 'line-through',
  },
  venueLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  venueText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  kindInlineTag: {
    fontSize: 9,
    fontWeight: '800',
    color: '#D8CEFF',
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    letterSpacing: 0.4,
    overflow: 'hidden',
  },
  lineupBox: {
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
    paddingTop: 6,
    gap: 5,
  },
  lineupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  lineupArtistBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  miniDot: {
    width: 6,
    height: 6,
    borderRadius: 3,
    flexShrink: 0,
  },
  lineupArtistName: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.text,
    flexShrink: 1,
  },
  moreLineupInline: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 3,
    paddingTop: 1,
  },
  moreLineupText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.accent,
  },
  compactFeedbackRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
  },
  verticalDivider: {
    width: 1,
    height: 18,
    backgroundColor: COLORS.border,
    marginHorizontal: 2,
  },
  intentBtnCompact: {
    flex: 1,
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: 'rgba(13, 15, 20, 0.6)',
    paddingHorizontal: 6,
  },
  passIconBtn: {
    width: 32,
    height: 28,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: 'rgba(13, 15, 20, 0.6)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  multiIntentRow: {
    flexDirection: 'row',
    gap: 6,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
  },
  intentBtnWide: {
    flex: 1,
    height: 28,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: 'rgba(13, 15, 20, 0.6)',
  },
  intentLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  pressed: {
    opacity: 0.72,
  },
});
