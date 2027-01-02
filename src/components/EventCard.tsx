import { Ionicons } from '@expo/vector-icons';
import { NavigationContext } from '@react-navigation/native';
import React, { useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { isUnannouncedLineupEvent } from '../scoring';
import { useArtistById, useEventById } from '../state/AppStateContext';
import { useAffinityPalette } from '../state/paletteState';
import {
  COLORS,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  TABULAR_NUMS,
  TYPOGRAPHY,
} from '../theme';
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
import { useTodayDateKey } from '../utils/useTodayDateKey';
import { ArtistPreviewButton } from './ArtistPreviewControls';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from './RatingControls';
import {
  BalatroVoteCard,
  FloatingScoreChip,
  ThermalBarFoil,
  type FloatingChipIconSpec,
} from './GamificationEffects';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const ROW_ACTION_HIT_SLOP = { top: 4, bottom: 4, left: 4, right: 4 } as const;
const MAX_INLINE_LINEUP_ARTISTS = 3;

export interface EventCardProps {
  scored: ScoredEvent | RadarDayEventItem;
  homeCity?: string;
  /** When rendered inside ArtistDetailScreen, omits duplicate controls for this artist while keeping co-billed acts. */
  focusedArtistId?: string;
  /** Hides artist rating controls on the card (used in ArtistDetailScreen). */
  hideRating?: boolean;
  /** Hides venue name in the meta row (used in VenueDetailScreen). */
  hideVenue?: boolean;
  onPressEvent?: (eventId: string, forDay?: string) => void;
  onPressArtist: (artistId: string) => void;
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

interface EventCardLineupRowProps {
  artist: Artist;
  hideRating?: boolean;
  onOpenEventDetail: () => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
  onIdolActivated: () => void;
}

const EventCardLineupRow = React.memo<EventCardLineupRowProps>(
  ({
    artist,
    hideRating = false,
    onOpenEventDetail,
    onToggleArtistStatus,
    onIdolActivated,
  }) => {
    const liveArtist = useArtistById(artist.id) ?? artist;
    const prevStatusRef = useRef(liveArtist.status);

    useEffect(() => {
      if (liveArtist.status === 'idol' && prevStatusRef.current !== 'idol') {
        onIdolActivated();
      }
      prevStatusRef.current = liveArtist.status;
    }, [liveArtist.status, onIdolActivated]);

    return (
      <BalatroVoteCard
        entityId={liveArtist.id}
        status={liveArtist.status}
        style={[
          styles.lineupRow,
          liveArtist.status === 'muted' && styles.lineupRowMuted,
        ]}
      >
        <ArtistPreviewButton artistName={liveArtist.name} size="xs" />

        <Pressable
          onPress={onOpenEventDetail}
          style={({ pressed }) => [
            styles.lineupArtistBtn,
            pressed && styles.pressed,
          ]}
        >
          <Text style={styles.lineupArtistName} numberOfLines={1}>
            {liveArtist.name}
          </Text>
        </Pressable>

        {!hideRating && (
          <RatingControls
            status={liveArtist.status}
            onToggle={(target) => onToggleArtistStatus(liveArtist.id, target)}
            artistName={liveArtist.name}
            variant="icons"
          />
        )}
      </BalatroVoteCard>
    );
  }
);

const EventCardInner: React.FC<EventCardProps> = ({
  scored,
  homeCity = 'Bilbao',
  focusedArtistId,
  hideRating = false,
  hideVenue = false,
  onPressEvent,
  onPressArtist,
  onToggleArtistStatus,
  onToggleIntent,
}) => {
  const {
    event: scoredEvent,
    venue,
    primaryArtist: scoredPrimaryArtist,
    lineupArtists,
    score,
    distanceKm,
    breakdown,
  } = scored;

  // Granular live subscriptions ensure button taps update on frame 0 even when parent scoring is deferred
  const event = useEventById(scoredEvent.id) ?? scoredEvent;
  const primaryArtist =
    useArtistById(scoredPrimaryArtist.id) ?? scoredPrimaryArtist;

  const dayItem = isRadarDayItem(scored) ? scored : null;
  const isFestival = event.kind === 'festival';
  const isUnannounced = Boolean(
    scored.lineupUnannounced ||
      isUnannouncedLineupEvent(event) ||
      (isFestival && lineupArtists.length === 0)
  );
  const isMultiArtist =
    !isUnannounced &&
    (isFestival || event.lineup.length > 1 || lineupArtists.length > 1);
  const isFocusedSolo = Boolean(
    !isMultiArtist &&
      !isUnannounced &&
      focusedArtistId &&
      primaryArtist.id === focusedArtistId
  );

  const isSoloMuted =
    !isMultiArtist && !isUnannounced && primaryArtist.status === 'muted';

  const { thermal, getEventAffinityMeta } = useAffinityPalette();
  const affinity = getEventAffinityMeta(score);
  const barColor = isSoloMuted
    ? thermal.discard.solid
    : !isMultiArtist && primaryArtist.status === 'idol'
    ? thermal.peak.solid
    : affinity.barColor;
  const isPeak = !isSoloMuted && affinity.level === 'peak';

  // Tactile Balatro physics (scale + micro-tilt + 150ms dry discard shake) + 4px thermal bar foil
  const cardScale = useRef(new Animated.Value(1)).current;
  const cardTilt = useRef(new Animated.Value(0)).current;
  const cardShakeX = useRef(new Animated.Value(0)).current;
  const navigation = useContext(NavigationContext);
  const [barFoilKey, setBarFoilKey] = useState(0);
  const [chipPopup, setChipPopup] = useState<{
    key: number;
    label?: string;
    icon?: FloatingChipIconSpec;
    color: string;
    tiltDeg: number;
  }>({ key: 0, color: COLORS.accent, tiltDeg: -4 });

  const prevIntentRef = useRef<{
    eventId: string;
    intent: EventIntent | undefined;
  }>({
    eventId: event.id,
    intent: event.intent,
  });
  const prevPrimaryStatusRef = useRef<{
    artistId: string;
    status: Artist['status'];
  }>({
    artistId: primaryArtist.id,
    status: primaryArtist.status,
  });

  const handleLineupIdolActivated = useMemo(
    () => () => setBarFoilKey((k) => k + 1),
    []
  );

  useEffect(() => {
    const prevIntent = prevIntentRef.current;
    const prevStatus = prevPrimaryStatusRef.current;
    prevIntentRef.current = { eventId: event.id, intent: event.intent };
    prevPrimaryStatusRef.current = {
      artistId: primaryArtist.id,
      status: primaryArtist.status,
    };

    const sameEvent = prevIntent.eventId === event.id;
    const sameArtist = prevStatus.artistId === primaryArtist.id;
    if (!sameEvent && !sameArtist) {
      cardScale.stopAnimation();
      cardTilt.stopAnimation();
      cardShakeX.stopAnimation();
      cardScale.setValue(1);
      cardTilt.setValue(0);
      cardShakeX.setValue(0);
      return;
    }
    if (navigation && !navigation.isFocused()) {
      return;
    }

    const activatedVoy =
      sameEvent &&
      event.intent === 'interested' &&
      prevIntent.intent !== 'interested';
    const activatedFui =
      sameEvent &&
      event.intent === 'attended' &&
      prevIntent.intent !== 'attended';
    const trackPrimaryArtist =
      !isMultiArtist && !isFocusedSolo && !isUnannounced && !hideRating;
    const activatedIdol =
      trackPrimaryArtist &&
      sameArtist &&
      primaryArtist.status === 'idol' &&
      prevStatus.status !== 'idol';
    const activatedLove =
      trackPrimaryArtist &&
      sameArtist &&
      primaryArtist.status === 'love' &&
      prevStatus.status !== 'love';
    const activatedLike =
      trackPrimaryArtist &&
      sameArtist &&
      primaryArtist.status === 'like' &&
      prevStatus.status !== 'like';
    const activatedMuted =
      trackPrimaryArtist &&
      sameArtist &&
      primaryArtist.status === 'muted' &&
      prevStatus.status !== 'muted';

    if (activatedMuted) {
      cardScale.stopAnimation();
      cardShakeX.stopAnimation();
      // Dry 140ms horizontal micro-shake (no legacy flying chip)
      Animated.sequence([
        Animated.timing(cardShakeX, {
          toValue: -4.5,
          duration: 36,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(cardShakeX, {
          toValue: 4,
          duration: 36,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(cardShakeX, {
          toValue: -2,
          duration: 34,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(cardShakeX, {
          toValue: 0,
          duration: 34,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();
      return;
    }

    let popup: {
      label?: string;
      icon?: FloatingChipIconSpec;
      color: string;
      tiltDeg: number;
      boost: number;
      flashBar?: boolean;
      showFloatingChip?: boolean;
    } | null = null;

    if (activatedVoy) {
      popup = {
        label: 'VOY',
        color: COLORS.accent,
        tiltDeg: -4,
        boost: 1.02,
        showFloatingChip: true,
      };
    } else if (activatedFui) {
      popup = {
        label: 'FUI',
        color: COLORS.accent,
        tiltDeg: 4,
        boost: 1.02,
        showFloatingChip: true,
      };
    } else if (activatedIdol) {
      popup = {
        color: thermal.peak.solid,
        tiltDeg: 4,
        boost: 1.026,
        flashBar: true,
      };
    } else if (activatedLove) {
      popup = {
        color: thermal.hot.solid,
        tiltDeg: 3,
        boost: 1.018,
      };
    } else if (activatedLike) {
      popup = {
        color: thermal.warm.solid,
        tiltDeg: -3,
        boost: 1.012,
      };
    }

    if (popup) {
      if (popup.flashBar) {
        setBarFoilKey((k) => k + 1);
      }
      const tiltDir = popup.tiltDeg >= 0 ? 1 : -1;
      if (popup.showFloatingChip) {
        setChipPopup((c) => ({
          key: c.key + 1,
          label: popup!.label,
          icon: popup!.icon,
          color: popup!.color,
          tiltDeg: popup!.tiltDeg,
        }));
      }
      cardScale.stopAnimation();
      cardTilt.stopAnimation();
      Animated.sequence([
        Animated.parallel([
          Animated.timing(cardScale, {
            toValue: popup.boost,
            duration: 55,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(cardTilt, {
            toValue: tiltDir,
            duration: 55,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
        Animated.parallel([
          Animated.timing(cardScale, {
            toValue: 1,
            duration: 135,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(cardTilt, {
            toValue: 0,
            duration: 135,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
      ]).start();
    }
  }, [
    event.id,
    event.intent,
    isMultiArtist,
    isFocusedSolo,
    isUnannounced,
    hideRating,
    primaryArtist.id,
    primaryArtist.status,
    cardScale,
    cardTilt,
    cardShakeX,
    navigation,
    thermal,
  ]);

  const cardRotate = cardTilt.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-1.2deg', '1.2deg'],
  });

  const displayLineupSource = useMemo(
    () =>
      focusedArtistId
        ? lineupArtists.filter((a) => a.id !== focusedArtistId)
        : lineupArtists,
    [lineupArtists, focusedArtistId]
  );

  const frozenLineupOrderRef = useRef<{ key: string; artists: Artist[] } | null>(
    null
  );
  const lineupOrderKey = `${event.id}::${dayItem?.dateKey ?? '__all__'}::${
    focusedArtistId ?? ''
  }`;
  const visibleLineup = useMemo(() => {
    const initial = displayLineupSource.slice(0, MAX_INLINE_LINEUP_ARTISTS);
    if (
      !frozenLineupOrderRef.current ||
      frozenLineupOrderRef.current.key !== lineupOrderKey
    ) {
      frozenLineupOrderRef.current = {
        key: lineupOrderKey,
        artists: initial,
      };
      return initial;
    }

    // Keep previously displayed lineup artists pinned in their exact slots even when
    // the user marks one OFF (muted artists are filtered out of `scored.lineupArtists`).
    // `EventCardLineupRow` reads live artist status via `useArtistById`, so the muted
    // row dims and updates its signal icon in place without jumping.
    const byId = new Map(displayLineupSource.map((a) => [a.id, a]));
    const ordered: Artist[] = [];
    const seen = new Set<string>();
    for (const frozenArtist of frozenLineupOrderRef.current.artists) {
      if (seen.has(frozenArtist.id)) continue;
      const liveArtist = byId.get(frozenArtist.id) ?? frozenArtist;
      ordered.push(liveArtist);
      seen.add(frozenArtist.id);
    }
    for (const artist of displayLineupSource) {
      if (ordered.length >= MAX_INLINE_LINEUP_ARTISTS) break;
      if (seen.has(artist.id)) continue;
      ordered.push(artist);
      seen.add(artist.id);
    }
    frozenLineupOrderRef.current.artists = ordered;
    return ordered;
  }, [displayLineupSource, lineupOrderKey]);

  const totalUniqueLineupIds = useMemo(() => {
    const ids = new Set<string>();
    for (const entry of event.lineup) {
      if (focusedArtistId && entry.artistId === focusedArtistId) continue;
      ids.add(entry.artistId);
    }
    return ids.size;
  }, [event.lineup, focusedArtistId]);
  const remainingActs = Math.max(
    0,
    Math.max(displayLineupSource.length, totalUniqueLineupIds) -
      visibleLineup.length
  );

  const displayTags =
    primaryArtist.tags.length > 0
      ? primaryArtist.tags
      : (event.inferredTags ?? []);
  const similarSubtitleArtists =
    !isMultiArtist &&
    primaryArtist.status === 'neutral' &&
    (breakdown?.similarPoints ?? 0) > 0 &&
    breakdown?.similarMatchedArtists &&
    breakdown.similarMatchedArtists.length > 0
      ? breakdown.similarMatchedArtists.slice(0, 2)
      : null;

  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);
  const todayKey = useTodayDateKey();
  const isPast = Boolean(!dayItem && endDateKey && endDateKey < todayKey);

  const trimmedCity = venue.city.trim();
  const trimmedVenue = venue.name.trim();
  const venueDiffersFromCity =
    Boolean(trimmedVenue) &&
    trimmedVenue.toLowerCase() !== trimmedCity.toLowerCase();

  const dayCounterLabel =
    dayItem && dayItem.totalDays > 1
      ? `${dayItem.dayIndex}/${dayItem.totalDays}`
      : null;

  const timeLabel = useMemo(() => {
    if (isMultiDay) {
      return formatFestivalDates(startDateKey, endDateKey);
    }
    if (dayItem) {
      return formatEventTime(event.startsAt);
    }
    return formatEventDate(event.startsAt);
  }, [
    isMultiDay,
    startDateKey,
    endDateKey,
    Boolean(dayItem),
    event.startsAt,
  ]);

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

  const ticketInfo = useMemo(
    () => parseTicketInfo(event.priceLabel, event.soldOut),
    [event.priceLabel, event.soldOut]
  );
  const hasUrl = isDirectTicketUrl(event.url);
  const hasTicketInfo = Boolean(ticketInfo.label || ticketInfo.soldOut || hasUrl);
  const ticketText = ticketInfo.label ?? (hasUrl ? 'Info' : '');

  const showSoloPlay = !isMultiArtist && !isUnannounced;
  const showSoloRating =
    !isMultiArtist && !isFocusedSolo && !isUnannounced && !hideRating;
  const showEventTitle = isMultiArtist || isUnannounced;
  const isInterested = event.intent === 'interested';
  const isAttended = event.intent === 'attended';

  const renderSaveButton = () => {
    const active = isPast ? isAttended : isInterested;
    const label = isPast ? 'FUI' : 'VOY';
    const targetIntent: EventIntent = isPast ? 'attended' : 'interested';

    return (
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          onToggleIntent(event.id, targetIntent);
        }}
        hitSlop={ROW_ACTION_HIT_SLOP}
        style={({ pressed }) => [
          styles.voyBtn,
          active && styles.voyBtnActive,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityState={{ selected: active }}
        accessibilityLabel={
          isPast
            ? active
              ? 'Quitar Fui'
              : 'Marcar Fui'
            : active
            ? 'Quitar Voy'
            : 'Marcar Voy'
        }
      >
        {active && (
          <Ionicons name="checkmark" size={12.5} color={COLORS.textPrimary} />
        )}
        <Text style={[styles.voyText, active && styles.voyTextActive]}>
          {label}
        </Text>
      </Pressable>
    );
  };

  const renderPriceInline = () => {
    if (isPast || !hasTicketInfo || !ticketText) return null;
    const isSoldOut = ticketInfo.soldOut;
    const isClickable = hasUrl && !isSoldOut;

    const content = (
      <Text
        style={[styles.metaPrice, isSoldOut && styles.metaPriceSoldOut]}
        numberOfLines={1}
      >
        {ticketText}
      </Text>
    );

    if (!isClickable) return content;

    return (
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          void openExternalUrl(event.url!);
        }}
        hitSlop={ROW_ACTION_HIT_SLOP}
        style={({ pressed }) => [pressed && styles.pressed]}
        accessibilityRole="link"
        accessibilityLabel={`${ticketText}. Abrir entradas`}
      >
        {content}
      </Pressable>
    );
  };

  return (
    <Animated.View
      style={{
        transform: [
          { translateX: cardShakeX },
          { scale: cardScale },
          { rotate: cardRotate },
        ],
      }}
    >
      <View style={[styles.card, isSoloMuted && styles.cardDemoted]}>
        {/* First child: 4px flush vertical thermal bar (with foil flash on +3 Ídolo / peak) */}
        <View style={[styles.thermalBar, { backgroundColor: barColor }]}>
          <ThermalBarFoil
            triggerKey={barFoilKey}
            playOnMount={!isPast && isPeak}
          />
        </View>

        <FloatingScoreChip
          triggerKey={chipPopup.key}
          label={chipPopup.label}
          icon={chipPopup.icon}
          color={chipPopup.color}
          tiltDeg={chipPopup.tiltDeg}
        />

        <Pressable
          onPress={handleOpenEventDetail}
          style={({ pressed }) => [
            styles.cardBody,
            pressed && styles.cardPressed,
          ]}
        >
          {/* Header row: compact inline square Play + Title + ghost RatingControls */}
          <View style={styles.headerBlock}>
            <View style={styles.titleLine}>
              <View style={styles.titleLeft}>
                {showSoloPlay && (
                  <ArtistPreviewButton artistName={primaryArtist.name} size="sm" />
                )}
                <Text style={styles.title} numberOfLines={1} ellipsizeMode="tail">
                  {showEventTitle ? event.title : primaryArtist.name}
                </Text>
                {dayCounterLabel && (
                  <Text style={styles.dayCounter}>{dayCounterLabel}</Text>
                )}
              </View>

              {showSoloRating && (
                <View style={styles.ratingWrap}>
                  <RatingControls
                    status={primaryArtist.status}
                    onToggle={(target) =>
                      onToggleArtistStatus(primaryArtist.id, target)
                    }
                    artistName={primaryArtist.name}
                    variant="icons"
                  />
                </View>
              )}
            </View>

            {/* Subtitle: unannounced / similar / genre tags (aligned flush left, zero empty left column) */}
            {isUnannounced ? (
              <Text style={styles.unannouncedText} numberOfLines={1}>
                Sin confirmaciones
                {displayTags.length > 0
                  ? ` · ${displayTags.slice(0, 3).join(' · ')}`
                  : ''}
              </Text>
            ) : !isMultiArtist &&
              (similarSubtitleArtists ? (
                <Text style={styles.similarSubtitle} numberOfLines={1}>
                  Similar a {similarSubtitleArtists.join(' · ')}
                </Text>
              ) : displayTags.length > 0 ? (
                <Text style={styles.tags} numberOfLines={1}>
                  {displayTags.slice(0, 3).join(' · ')}
                </Text>
              ) : null)}
          </View>

          {/* Dedicated location + meta/VOY block: Ciudad · Sala always unambiguous above Hora · Precio | VOY */}
          <View style={styles.metaStack}>
            {!hideVenue && (trimmedCity || trimmedVenue) && (
              <View style={styles.locationRow}>
                {trimmedCity ? (
                  <Text style={styles.locationCity} numberOfLines={1}>
                    {trimmedCity}
                  </Text>
                ) : null}
                {trimmedCity && venueDiffersFromCity && (
                  <Text style={styles.metaSep}>·</Text>
                )}
                {venueDiffersFromCity ? (
                  <Text style={styles.locationVenue} numberOfLines={1}>
                    {trimmedVenue}
                  </Text>
                ) : null}
              </View>
            )}

            <View style={styles.metaRow}>
              <View style={styles.metaLeft}>
                <Text style={styles.metaTime} numberOfLines={1}>
                  {timeLabel || 'Hora TBA'}
                </Text>
                {!isPast && hasTicketInfo && ticketText ? (
                  <>
                    <Text style={styles.metaSep}>·</Text>
                    {renderPriceInline()}
                  </>
                ) : null}
              </View>

              {renderSaveButton()}
            </View>
          </View>

          {/* Compact multi-artist lineup */}
          {isMultiArtist && (visibleLineup.length > 0 || remainingActs > 0) && (
            <View style={styles.lineupBox}>
              {focusedArtistId && visibleLineup.length > 0 && (
                <Text style={styles.coBilledHeader}>
                  {visibleLineup.length === 1 && remainingActs === 0
                    ? 'TAMBIÉN TOCA'
                    : 'TAMBIÉN EN EL CARTEL'}
                </Text>
              )}
              {visibleLineup.map((artist) => (
                <EventCardLineupRow
                  key={artist.id}
                  artist={artist}
                  hideRating={hideRating}
                  onOpenEventDetail={handleOpenEventDetail}
                  onToggleArtistStatus={onToggleArtistStatus}
                  onIdolActivated={handleLineupIdolActivated}
                />
              ))}

              {onPressEvent && remainingActs > 0 && (
                <View style={styles.moreLineupInline}>
                  <Text style={styles.moreLineupText}>
                    +{remainingActs} {remainingActs === 1 ? 'artista' : 'artistas'} más
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={14}
                    color={COLORS.textMuted}
                  />
                </View>
              )}
            </View>
          )}
        </Pressable>
      </View>
    </Animated.View>
  );
};

function areStringArraysEqual(
  a?: readonly string[],
  b?: readonly string[]
): boolean {
  if (a === b) return true;
  const lenA = a?.length ?? 0;
  const lenB = b?.length ?? 0;
  if (lenA !== lenB) return false;
  for (let i = 0; i < lenA; i += 1) {
    if (a![i] !== b![i]) return false;
  }
  return true;
}

function areEventCardPropsEqual(
  prev: Readonly<EventCardProps>,
  next: Readonly<EventCardProps>
): boolean {
  if (
    prev.homeCity !== next.homeCity ||
    prev.focusedArtistId !== next.focusedArtistId ||
    prev.hideRating !== next.hideRating ||
    prev.hideVenue !== next.hideVenue ||
    prev.onPressEvent !== next.onPressEvent ||
    prev.onPressArtist !== next.onPressArtist ||
    prev.onToggleArtistStatus !== next.onToggleArtistStatus ||
    prev.onToggleIntent !== next.onToggleIntent
  ) {
    return false;
  }

  const a = prev.scored;
  const b = next.scored;
  if (a === b) return true;

  if (
    a.event.id !== b.event.id ||
    a.event.intent !== b.event.intent ||
    a.event.title !== b.event.title ||
    a.event.priceLabel !== b.event.priceLabel ||
    a.event.soldOut !== b.event.soldOut ||
    Boolean(a.lineupUnannounced) !== Boolean(b.lineupUnannounced) ||
    a.score !== b.score ||
    (a.idolArtists?.length ?? 0) !== (b.idolArtists?.length ?? 0) ||
    a.loveArtists.length !== b.loveArtists.length ||
    a.distanceKm !== b.distanceKm ||
    (a.breakdown?.similarPoints ?? 0) !== (b.breakdown?.similarPoints ?? 0) ||
    !areStringArraysEqual(
      a.breakdown?.similarMatchedArtists,
      b.breakdown?.similarMatchedArtists
    ) ||
    a.venue.id !== b.venue.id ||
    a.venue.name !== b.venue.name ||
    a.venue.city !== b.venue.city ||
    a.primaryArtist.id !== b.primaryArtist.id ||
    a.primaryArtist.status !== b.primaryArtist.status ||
    a.primaryArtist.source !== b.primaryArtist.source ||
    a.primaryArtist.name !== b.primaryArtist.name ||
    !areStringArraysEqual(a.primaryArtist.tags, b.primaryArtist.tags) ||
    !areStringArraysEqual(a.event.inferredTags, b.event.inferredTags) ||
    a.lineupArtists.length !== b.lineupArtists.length
  ) {
    return false;
  }

  const aDay = isRadarDayItem(a) ? a : null;
  const bDay = isRadarDayItem(b) ? b : null;
  if (
    aDay?.dateKey !== bDay?.dateKey ||
    aDay?.dayIndex !== bDay?.dayIndex ||
    aDay?.totalDays !== bDay?.totalDays
  ) {
    return false;
  }

  const checkCount = Math.min(
    MAX_INLINE_LINEUP_ARTISTS,
    a.lineupArtists.length
  );
  for (let i = 0; i < checkCount; i += 1) {
    const artA = a.lineupArtists[i];
    const artB = b.lineupArtists[i];
    if (
      artA.id !== artB.id ||
      artA.status !== artB.status ||
      artA.source !== artB.source ||
      artA.name !== artB.name
    ) {
      return false;
    }
  }

  return true;
}

export const EventCard = React.memo(EventCardInner, areEventCardPropsEqual);

const styles = StyleSheet.create({
  card: {
    flexDirection: 'row',
    overflow: 'hidden',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    marginBottom: 14,
  },
  cardDemoted: {
    opacity: 0.52,
  },
  thermalBar: {
    width: LAYOUT.thermalBarWidth,
    alignSelf: 'stretch',
    overflow: 'hidden',
  },
  cardBody: {
    flex: 1,
    paddingHorizontal: 15,
    paddingVertical: 14,
    gap: 10,
  },
  cardPressed: {
    opacity: 0.85,
  },
  headerBlock: {
    gap: 4,
  },
  titleLine: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  titleLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  title: {
    ...TYPOGRAPHY.cardTitle,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  dayCounter: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 14.5,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
    flexShrink: 0,
  },
  ratingWrap: {
    flexShrink: 0,
  },
  tags: {
    fontSize: 12,
    lineHeight: 16,
    color: COLORS.textMuted,
  },
  similarSubtitle: {
    fontSize: 12,
    lineHeight: 16,
    color: COLORS.textMuted,
    fontStyle: 'italic',
  },
  unannouncedText: {
    fontSize: 12,
    lineHeight: 16,
    color: COLORS.textMuted,
    fontStyle: 'italic',
  },
  metaStack: {
    gap: 4,
  },
  locationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  locationCity: {
    flexShrink: 0,
    fontSize: 13.5,
    lineHeight: 18,
    color: COLORS.textPrimary,
    fontWeight: '600',
  },
  locationVenue: {
    flex: 1,
    minWidth: 0,
    fontSize: 13.5,
    lineHeight: 18,
    color: COLORS.textSecondary,
    fontWeight: '500',
  },
  metaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    minHeight: 28,
  },
  metaLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    minWidth: 0,
  },
  metaSep: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    flexShrink: 0,
  },
  metaTime: {
    flexShrink: 1,
    fontSize: 13.5,
    lineHeight: 18,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  metaPrice: {
    flexShrink: 0,
    fontSize: 13.5,
    lineHeight: 18,
    color: COLORS.textPrimary,
    fontWeight: '600',
    ...TABULAR_NUMS,
  },
  metaPriceSoldOut: {
    color: COLORS.textMuted,
    textDecorationLine: 'line-through',
  },
  voyBtn: {
    height: 28,
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: 'transparent',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    flexShrink: 0,
  },
  voyBtnActive: {
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  voyText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.9,
    color: COLORS.textMuted,
    includeFontPadding: false,
  },
  voyTextActive: {
    color: COLORS.textPrimary,
  },
  lineupBox: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    gap: 7,
  },
  coBilledHeader: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12.5,
    letterSpacing: 0.85,
    color: COLORS.textMuted,
    marginBottom: 2,
  },
  lineupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingVertical: 3,
  },
  lineupRowMuted: {
    opacity: 0.45,
  },
  lineupArtistBtn: {
    flex: 1,
    minWidth: 0,
  },
  lineupArtistName: {
    fontSize: 15,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  moreLineupInline: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 3,
    paddingTop: 4,
  },
  moreLineupText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textSecondary,
  },
  pressed: {
    opacity: 0.68,
  },
});
