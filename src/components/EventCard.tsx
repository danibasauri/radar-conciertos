import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  heatIntensityToColor,
  isFlameHeatIntensity,
  normalizeHeatIntensity,
} from '../scoring';
import { useArtistById, useEventById } from '../state/AppStateContext';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  EventIntent,
  RadarDayEventItem,
  ScoredEvent,
} from '../types';
import { openExternalUrl } from '../utils/deepLinks';
import { shareEvent } from '../utils/shareEvent';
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
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from './ArtistQuickActions';
import {
  CardFoilSheen,
  FlickerFlame,
  FloatingScoreChip,
  MicroSparkBurst,
  PopScale,
} from './GamificationEffects';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const MAX_INLINE_LINEUP_ARTISTS = 3;

interface EventCardProps {
  scored: ScoredEvent | RadarDayEventItem;
  homeCity?: string;
  /** When rendered inside ArtistDetailScreen, omits duplicate controls for this artist while keeping them for co-billed acts. */
  focusedArtistId?: string;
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
  if (artist.status === 'idol') return COLORS.idol;
  if (artist.status === 'love') return COLORS.love;
  if (artist.status === 'like') return COLORS.like;
  if (artist.source === 'suggested') return COLORS.accent;
  return null;
}

interface EventCardLineupRowProps {
  artist: Artist;
  onOpenEventDetail: () => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
}

const EventCardLineupRow = React.memo<EventCardLineupRowProps>(
  ({ artist, onOpenEventDetail, onToggleArtistStatus }) => {
    const liveArtist = useArtistById(artist.id) ?? artist;
    const dotColor = getStatusDotColor(liveArtist);
    return (
      <View style={styles.lineupRow}>
        <ArtistPreviewButton artistName={liveArtist.name} size="xs" />

        <Pressable
          onPress={onOpenEventDetail}
          style={({ pressed }) => [
            styles.lineupArtistBtn,
            pressed && styles.pressed,
          ]}
        >
          {dotColor && (
            <View style={[styles.miniDot, { backgroundColor: dotColor }]} />
          )}
          <Text style={styles.lineupArtistName} numberOfLines={1}>
            {liveArtist.name}
          </Text>
        </Pressable>

        <ArtistQuickActions
          status={liveArtist.status}
          onToggle={(target) => onToggleArtistStatus(liveArtist.id, target)}
          variant="icons"
        />
      </View>
    );
  }
);

const EventCardInner: React.FC<EventCardProps> = ({
  scored,
  homeCity = 'Bilbao',
  focusedArtistId,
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
  const isMultiArtist =
    isFestival || event.lineup.length > 1 || lineupArtists.length > 1;
  const isFocusedSolo = Boolean(
    !isMultiArtist && focusedArtistId && primaryArtist.id === focusedArtistId
  );
  const isDemoted = (breakdown?.negativeTagPoints ?? 0) < 0 && score <= 0;

  const heatIntensity = normalizeHeatIntensity(score);
  const hasPositiveScore = score > 0;
  const heatColor = hasPositiveScore
    ? heatIntensityToColor(heatIntensity, true)
    : COLORS.border;
  const isHighAffinity = !isDemoted && isFlameHeatIntensity(heatIntensity);
  const isWarmTier = !isDemoted && heatIntensity >= 0.5;
  const hasIdol =
    !isDemoted &&
    (primaryArtist.status === 'idol' || (scored.idolArtists?.length ?? 0) > 0);

  // Balatro-style tactile card kick (scale + micro-tilt), floating score chip, and single-shot foil sheen (0% idle GPU)
  const cardScale = useRef(new Animated.Value(isHighAffinity ? 0.985 : 1)).current;
  const cardTilt = useRef(new Animated.Value(isHighAffinity ? -0.45 : 0)).current;
  const [cuadraBurstKey, setCuadraBurstKey] = useState(0);
  const [sheenState, setSheenState] = useState<{ key: number; color: string }>({
    key: 0,
    color: heatColor,
  });
  const [chipPopup, setChipPopup] = useState<{
    key: number;
    label: string;
    color: string;
    tiltDeg: number;
  }>({ key: 0, label: '', color: COLORS.going, tiltDeg: -5 });
  const [flameIgniteKey, setFlameIgniteKey] = useState(0);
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
  const prevScoreRef = useRef<{ eventId: string; score: number }>({
    eventId: event.id,
    score,
  });
  const hasPlayedHotDealRef = useRef(false);

  // One-shot crisp Balatro deal-in settle on high-affinity cards (0% idle GPU once settled)
  useEffect(() => {
    if (!isHighAffinity || hasPlayedHotDealRef.current) return;
    hasPlayedHotDealRef.current = true;
    const anim = Animated.parallel([
      Animated.spring(cardScale, {
        toValue: 1,
        friction: 6,
        tension: 240,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.spring(cardTilt, {
        toValue: 0,
        friction: 6,
        tension: 240,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    anim.start();
    return () => {
      anim.stop();
    };
  }, [isHighAffinity, cardScale, cardTilt]);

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
      cardScale.setValue(1);
      cardTilt.setValue(0);
      return;
    }

    const activatedCuadra =
      sameEvent &&
      event.intent === 'interested' &&
      prevIntent.intent !== 'interested';
    const activatedAttended =
      sameEvent &&
      event.intent === 'attended' &&
      prevIntent.intent !== 'attended';
    const activatedIdol =
      sameArtist &&
      primaryArtist.status === 'idol' &&
      prevStatus.status !== 'idol';
    const activatedLove =
      sameArtist &&
      primaryArtist.status === 'love' &&
      prevStatus.status !== 'love';
    const activatedLike =
      sameArtist &&
      primaryArtist.status === 'like' &&
      prevStatus.status !== 'like';

    if (activatedCuadra || activatedAttended) {
      setCuadraBurstKey((k) => k + 1);
    }

    let popup: { label: string; color: string; tiltDeg: number; boost: number } | null =
      null;
    if (activatedCuadra) {
      popup = { label: '¡ME CUADRA!', color: COLORS.going, tiltDeg: -5, boost: 1.032 };
    } else if (activatedAttended) {
      popup = { label: '★ FUI', color: COLORS.wouldGo, tiltDeg: 4, boost: 1.028 };
    } else if (activatedIdol) {
      popup = { label: '⭐ +215', color: COLORS.idol, tiltDeg: 6, boost: 1.042 };
    } else if (activatedLove) {
      popup = { label: '❤️ +100', color: COLORS.love, tiltDeg: 6, boost: 1.034 };
    } else if (activatedLike) {
      popup = { label: '👍 +55', color: COLORS.like, tiltDeg: -4, boost: 1.022 };
    }

    if (popup) {
      const nextColor = popup.color;
      const tiltDir = popup.tiltDeg >= 0 ? 1 : -1;
      setSheenState((s) => ({ key: s.key + 1, color: nextColor }));
      setFlameIgniteKey((k) => k + 1);
      setChipPopup((c) => ({
        key: c.key + 1,
        label: popup!.label,
        color: nextColor,
        tiltDeg: popup!.tiltDeg,
      }));
      cardScale.stopAnimation();
      cardTilt.stopAnimation();
      Animated.sequence([
        Animated.parallel([
          Animated.timing(cardScale, {
            toValue: popup.boost,
            duration: 75,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(cardTilt, {
            toValue: tiltDir,
            duration: 75,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
        Animated.parallel([
          Animated.spring(cardScale, {
            toValue: 1,
            friction: 5.2,
            tension: 260,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.spring(cardTilt, {
            toValue: 0,
            friction: 5.2,
            tension: 240,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
      ]).start();
    }
  }, [event.id, event.intent, primaryArtist.id, primaryArtist.status, cardScale, cardTilt]);

  // Also kick multi-artist cards when voting on any co-billed lineup artist lifts the event score
  useEffect(() => {
    const prev = prevScoreRef.current;
    prevScoreRef.current = { eventId: event.id, score };
    if (prev.eventId !== event.id || score <= prev.score || !isMultiArtist) {
      return;
    }
    const delta = score - prev.score;
    const nextColor = score >= 85 ? heatColor : COLORS.like;
    setSheenState((s) => ({ key: s.key + 1, color: nextColor }));
    setFlameIgniteKey((k) => k + 1);
    setChipPopup((c) => ({
      key: c.key + 1,
      label: `+${delta}`,
      color: nextColor,
      tiltDeg: 5,
    }));
    cardScale.stopAnimation();
    cardTilt.stopAnimation();
    Animated.sequence([
      Animated.parallel([
        Animated.timing(cardScale, {
          toValue: 1.024,
          duration: 75,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(cardTilt, {
          toValue: 1,
          duration: 75,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
      Animated.parallel([
        Animated.spring(cardScale, {
          toValue: 1,
          friction: 5.2,
          tension: 260,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(cardTilt, {
          toValue: 0,
          friction: 5.2,
          tension: 240,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    ]).start();
  }, [event.id, score, isMultiArtist, heatColor, cardScale, cardTilt]);

  const cardRotate = cardTilt.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-1.5deg', '1.5deg'],
  });

  // Subtle tint scaled gently with intensity so red/orange stands out without shouting
  const cardTintBg = isDemoted
    ? COLORS.surface
    : hasPositiveScore
    ? hexToRgba(heatColor, 0.06 + heatIntensity * 0.08)
    : COLORS.surface;
  const cardBorderColor = isHighAffinity
    ? hexToRgba(heatColor, 0.6)
    : hasIdol
    ? hexToRgba(COLORS.idol, 0.55)
    : isWarmTier
    ? hexToRgba(heatColor, 0.34)
    : COLORS.border;

  const displayLineupSource = useMemo(
    () =>
      focusedArtistId
        ? lineupArtists.filter((a) => a.id !== focusedArtistId)
        : lineupArtists,
    [lineupArtists, focusedArtistId]
  );

  const frozenLineupOrderRef = useRef<{ key: string; ids: string[] } | null>(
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
        ids: initial.map((a) => a.id),
      };
      return initial;
    }

    const byId = new Map(displayLineupSource.map((a) => [a.id, a]));
    const ordered: Artist[] = [];
    const seen = new Set<string>();
    for (const id of frozenLineupOrderRef.current.ids) {
      const artist = byId.get(id);
      if (!artist || seen.has(id)) continue;
      ordered.push(artist);
      seen.add(id);
    }
    for (const artist of displayLineupSource) {
      if (ordered.length >= MAX_INLINE_LINEUP_ARTISTS) break;
      if (seen.has(artist.id)) continue;
      ordered.push(artist);
      seen.add(artist.id);
      frozenLineupOrderRef.current.ids.push(artist.id);
    }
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
      ? breakdown.similarMatchedArtists.slice(0, 3)
      : null;

  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);
  const todayKey = useTodayDateKey();
  const isPast = Boolean(!dayItem && endDateKey && endDateKey < todayKey);

  const isLocalCity =
    venue.city.trim().toLowerCase() === homeCity.trim().toLowerCase() ||
    distanceKm <= 20;

  const locationLabel = isLocalCity
    ? venue.name
    : `${venue.name} · ${venue.city}`;

  const dayCounterLabel =
    dayItem && dayItem.totalDays > 1
      ? `(${dayItem.dayIndex}/${dayItem.totalDays})`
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
    <Animated.View
      style={[
        styles.card,
        {
          backgroundColor: cardTintBg,
          borderColor: cardBorderColor,
          borderLeftColor: isDemoted ? COLORS.passed : heatColor,
          transform: [{ scale: cardScale }, { rotate: cardRotate }],
        },
        isDemoted && styles.cardDemoted,
      ]}
    >
      {/* Destello foil de 1 sola pasada para eventos próximos muy afines o al votar (0% GPU en reposo) */}
      <CardFoilSheen
        enabled={(!isPast && isHighAffinity) || sheenState.key > 0}
        replayKey={sheenState.key}
        tintColor={sheenState.key > 0 ? sheenState.color : heatColor}
      />

      {/* Chip flotante estilo Balatro al dar Me cuadra / 👍 / ❤️ (se desmonta al terminar) */}
      <FloatingScoreChip
        triggerKey={chipPopup.key}
        label={chipPopup.label}
        color={chipPopup.color}
        tiltDeg={chipPopup.tiltDeg}
      />

      {/* Cabecera tocable -> EventDetailScreen */}
      <Pressable
        onPress={handleOpenEventDetail}
        style={({ pressed }) => [styles.mainArea, pressed && styles.pressed]}
      >
        <View style={styles.topRow}>
          {!isMultiArtist && !isFocusedSolo && (
            <View style={styles.soloPlayWrap}>
              <ArtistPreviewButton artistName={primaryArtist.name} size="sm" />
            </View>
          )}
          <View style={styles.titleCol}>
            <View style={styles.titleRow}>
              {!isPast && isHighAffinity && (
                <FlickerFlame
                  size={13}
                  color={heatColor}
                  igniteKey={flameIgniteKey}
                  style={styles.highAffinityFlame}
                />
              )}
              {!isPast && hasIdol && (
                <Ionicons
                  name="star"
                  size={12.5}
                  color={COLORS.idol}
                  style={styles.highAffinityFlame}
                />
              )}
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
                {dayCounterLabel ? (
                  <Text style={styles.dayCounterInline}>
                    {' '}
                    {dayCounterLabel}
                  </Text>
                ) : null}
              </Text>
            </View>

            {!isMultiArtist &&
              (similarSubtitleArtists ? (
                <Text style={styles.similarSubtitle} numberOfLines={1}>
                  ≈ {similarSubtitleArtists.join(' · ')}
                </Text>
              ) : displayTags.length > 0 ? (
                <Text style={styles.tags} numberOfLines={1}>
                  {displayTags.slice(0, 4).join(' · ')}
                </Text>
              ) : null)}
          </View>

          {!isPast && hasTicketInfo && ticketText ? (
            <View style={styles.topRightCol}>{renderTicketControl()}</View>
          ) : null}
        </View>

        {/* Sala y hora en 1 sola línea limpia + botón discreto de compartir a la derecha */}
        <View style={styles.venueLine}>
          <View style={styles.venueLineLeft}>
            <Ionicons
              name="location-outline"
              size={12}
              color={COLORS.textSubtle}
            />
            <Text style={styles.venueText} numberOfLines={1}>
              {locationLabel}
              {timeLabel ? ` · ${timeLabel}` : ''}
            </Text>
            {isFestival && (
              <Text style={styles.kindInlineTag}>FEST</Text>
            )}
          </View>

          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              void shareEvent({
                event,
                venue,
                primaryArtist,
                lineupArtists,
                forDay:
                  dayItem && dayItem.totalDays > 1
                    ? dayItem.dateKey
                    : undefined,
              });
            }}
            hitSlop={10}
            style={({ pressed }) => [
              styles.shareInlineBtn,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Compartir ${
              isMultiArtist ? event.title : primaryArtist.name
            }`}
          >
            <Ionicons
              name="share-outline"
              size={14}
              color={COLORS.textSubtle}
            />
          </Pressable>
        </View>
      </Pressable>

      {/* Bloque multi-artista compacto (en ArtistDetail muestra solo los demás artistas del cartel) */}
      {isMultiArtist && (visibleLineup.length > 0 || remainingActs > 0) && (
        <View style={styles.lineupBox}>
          {focusedArtistId && visibleLineup.length > 0 && (
            <Text style={styles.coBilledHeader}>
              {visibleLineup.length === 1 && remainingActs === 0
                ? 'También toca'
                : 'También en el cartel'}
            </Text>
          )}
          {visibleLineup.map((artist) => (
            <EventCardLineupRow
              key={artist.id}
              artist={artist}
              onOpenEventDetail={handleOpenEventDetail}
              onToggleArtistStatus={onToggleArtistStatus}
            />
          ))}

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
      {isPast ? (
        isMultiArtist || isFocusedSolo ? (
          <View style={styles.multiIntentRow}>
            <Pressable
              onPress={() => onToggleIntent(event.id, 'attended')}
              style={({ pressed }) => [
                styles.intentBtnCompact,
                event.intent === 'attended' && {
                  backgroundColor: COLORS.wouldGoSoft,
                  borderColor: COLORS.wouldGo,
                },
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: event.intent === 'attended' }}
            >
              <Ionicons
                name={
                  event.intent === 'attended'
                    ? 'checkmark-circle'
                    : 'checkmark-circle-outline'
                }
                size={15}
                color={
                  event.intent === 'attended'
                    ? COLORS.wouldGo
                    : COLORS.textMuted
                }
              />
              <Text
                style={[
                  styles.intentLabel,
                  event.intent === 'attended' && {
                    color: COLORS.wouldGo,
                    fontWeight: '700',
                  },
                ]}
              >
                {event.intent === 'attended'
                  ? 'Fui a este evento'
                  : 'Marcar que fui'}
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.compactFeedbackRow}>
            <Pressable
              onPress={() => onToggleIntent(event.id, 'attended')}
              style={({ pressed }) => [
                styles.intentBtnCompact,
                event.intent === 'attended' && {
                  backgroundColor: COLORS.wouldGoSoft,
                  borderColor: COLORS.wouldGo,
                },
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{ selected: event.intent === 'attended' }}
              accessibilityLabel="Fui a este concierto"
            >
              <Ionicons
                name={
                  event.intent === 'attended'
                    ? 'checkmark-circle'
                    : 'checkmark-circle-outline'
                }
                size={15}
                color={
                  event.intent === 'attended'
                    ? COLORS.wouldGo
                    : COLORS.textMuted
                }
              />
              <Text
                style={[
                  styles.intentLabel,
                  event.intent === 'attended' && {
                    color: COLORS.wouldGo,
                    fontWeight: '700',
                  },
                ]}
                numberOfLines={1}
              >
                {event.intent === 'attended' ? 'Fui' : 'Estuve allí'}
              </Text>
            </Pressable>

            <ArtistQuickActions
              status={primaryArtist.status}
              onToggle={(target) => onToggleArtistStatus(primaryArtist.id, target)}
              variant="icons"
            />
          </View>
        )
      ) : isMultiArtist || isFocusedSolo ? (
        <View style={styles.multiIntentRow}>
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
          >
            <PopScale active={event.intent === 'interested'}>
              <MaterialCommunityIcons
                name="horse-variant"
                size={15}
                color={
                  event.intent === 'interested' ? COLORS.going : COLORS.textMuted
                }
              />
            </PopScale>
            <MicroSparkBurst burstKey={cuadraBurstKey} color={COLORS.going} />
            <Text
              style={[
                styles.intentLabel,
                event.intent === 'interested' && {
                  color: COLORS.going,
                  fontWeight: '700',
                },
              ]}
            >
              Me cuadra
            </Text>
          </Pressable>
        </View>
      ) : (
        <View style={styles.compactFeedbackRow}>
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
            accessibilityLabel="Me cuadra"
          >
            <PopScale active={event.intent === 'interested'}>
              <MaterialCommunityIcons
                name="horse-variant"
                size={15}
                color={
                  event.intent === 'interested' ? COLORS.going : COLORS.textMuted
                }
              />
            </PopScale>
            <MicroSparkBurst burstKey={cuadraBurstKey} color={COLORS.going} />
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
              Me cuadra
            </Text>
          </Pressable>

          <ArtistQuickActions
            status={primaryArtist.status}
            onToggle={(target) => onToggleArtistStatus(primaryArtist.id, target)}
            variant="icons"
          />
        </View>
      )}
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
    a.score !== b.score ||
    (a.idolArtists?.length ?? 0) !== (b.idolArtists?.length ?? 0) ||
    a.loveArtists.length !== b.loveArtists.length ||
    a.distanceKm !== b.distanceKm ||
    (a.breakdown?.negativeTagPoints ?? 0) < 0 !==
      ((b.breakdown?.negativeTagPoints ?? 0) < 0) ||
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
  soloPlayWrap: {
    paddingTop: 2,
    flexShrink: 0,
  },
  highAffinityFlame: {
    flexShrink: 0,
  },
  titleCol: {
    flex: 1,
    gap: 2,
  },
  topRightCol: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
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
  dayCounterInline: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  tags: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  similarSubtitle: {
    fontSize: 11.5,
    color: '#B8A8FF',
    fontWeight: '600',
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
    justifyContent: 'space-between',
    gap: 8,
  },
  venueLineLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    minWidth: 0,
  },
  venueText: {
    flexShrink: 1,
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  shareInlineBtn: {
    paddingHorizontal: 4,
    paddingVertical: 2,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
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
  coBilledHeader: {
    fontSize: 10.5,
    fontWeight: '700',
    color: COLORS.textSubtle,
    letterSpacing: 0.2,
    marginBottom: 1,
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
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
  },
  intentBtnCompact: {
    width: '48%',
    height: 30,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: 'rgba(13, 15, 20, 0.6)',
    paddingHorizontal: 8,
  },
  multiIntentRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.06)',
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
