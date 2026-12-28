import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  ArtistPreviewButton,
  ArtistPreviewInlineBar,
} from '../components/ArtistPreviewControls';
import { ArtistStatusBar } from '../components/ArtistStatusBar';
import { MicroSparkBurst, PopScale } from '../components/GamificationEffects';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  getEventDateKeys,
  haversineDistanceKm,
  heatIntensityToColor,
  normalizeHeatIntensity,
} from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { selectScoredEventById } from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  ArtistStatus,
  EventLineupEntry,
  EventSource,
} from '../types';
import { openExternalUrl } from '../utils/deepLinks';
import {
  formatDistanceKm,
  formatEventDate,
  formatFestivalDates,
  formatShortDateKey,
  getTodayDateKey,
  isDirectTicketUrl,
  parseTicketInfo,
} from '../utils/format';

type DetailRoute = RouteProp<RootStackParamList, 'EventDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;

interface ResolvedLineupRow {
  artist: Artist;
  role?: EventLineupEntry['role'];
  days: string[];
  contributionPoints?: number;
  positiveTagPoints?: number;
}

function getSourceLabel(source: EventSource): string | null {
  if (source === 'kulturklik') return 'Kulturklik';
  if (source === 'ultrasonicos') return 'Ultrasónicos';
  if (source === 'resident_advisor') return 'Resident Advisor';
  if (source === 'skiddle') return 'Skiddle';
  if (source === 'venues_json') return 'Sala oficial';
  if (source === 'past_archive') return 'Hemeroteca';
  if (source === 'gemini_search') return 'Festivales';
  if (source === 'jambase') return 'JamBase';
  if (source === 'ticketmaster') return 'Ticketmaster';
  if (source === 'mock') return 'Demo';
  return null;
}

function statusSortRank(artist: Artist): number {
  if (artist.status === 'love') return 0;
  if (artist.status === 'like') return 1;
  if (artist.status === 'neutral' && artist.source === 'suggested') return 2;
  if (artist.status === 'neutral') return 3;
  return 4; // muted last so user can still review & unmute
}

interface LineupArtistCardProps {
  row: ResolvedLineupRow;
  showDays: boolean;
  onPressArtist: (artistId: string) => void;
  onChangeStatus: (artistId: string, status: ArtistStatus) => void;
}

const LineupArtistCard = React.memo<LineupArtistCardProps>(
  ({ row, showDays, onPressArtist, onChangeStatus }) => {
    const { artist, role, days, contributionPoints } = row;
    const isMuted = artist.status === 'muted';
    return (
      <View style={[styles.artistCard, isMuted && styles.artistCardMuted]}>
        <Pressable
          onPress={() => onPressArtist(artist.id)}
          style={({ pressed }) => [styles.artistCardTop, pressed && styles.pressed]}
        >
          <View style={styles.artistInfo}>
            <View style={styles.artistNameRow}>
              <Text style={styles.artistName}>{artist.name}</Text>
              {role === 'headliner' && (
                <View style={styles.rolePill}>
                  <Text style={styles.rolePillText}>Headliner</Text>
                </View>
              )}
              {showDays && days.length > 0 && (
                <View style={styles.daySmallPill}>
                  <Text style={styles.daySmallPillText}>
                    {days.map(formatShortDateKey).join(' · ')}
                  </Text>
                </View>
              )}
            </View>

            {artist.tags.length > 0 && (
              <Text style={styles.artistTags} numberOfLines={1}>
                {artist.tags.slice(0, 4).join(' · ')}
              </Text>
            )}
          </View>

          <View style={styles.artistRight}>
            {typeof contributionPoints === 'number' &&
              contributionPoints !== 0 &&
              !isMuted && (
                <Text
                  style={[
                    styles.contribText,
                    contributionPoints < 0 && styles.contribTextNeg,
                  ]}
                >
                  {contributionPoints > 0
                    ? `+${contributionPoints}`
                    : contributionPoints}
                </Text>
              )}
            <ArtistPreviewButton artistName={artist.name} size="sm" />
            <Ionicons
              name="chevron-forward"
              size={16}
              color={COLORS.textSubtle}
            />
          </View>
        </Pressable>

        <ArtistPreviewInlineBar artistNames={artist.name} />

        <ArtistStatusBar
          compact
          status={artist.status}
          onChange={(nextStatus) => onChangeStatus(artist.id, nextStatus)}
        />
      </View>
    );
  }
);

export const EventDetailScreen: React.FC = () => {
  const route = useRoute<DetailRoute>();
  const navigation = useNavigation<NavProp>();
  const { state, setArtistStatus, toggleEventIntent } = useAppState();

  const event = state.eventsById[route.params.eventId];
  const venue = event ? state.venuesById[event.venueId] : undefined;

  const dayTabs = useMemo(() => {
    if (!event) return [];
    const distinctEntryDays = Array.from(
      new Set(
        event.lineup
          .map((e) => e.day)
          .filter((d): d is string => Boolean(d))
      )
    ).sort((a, b) => a.localeCompare(b));
    if (distinctEntryDays.length <= 1) return [];
    const eventDateKeys = getEventDateKeys(event);
    const merged = Array.from(new Set([...eventDateKeys, ...distinctEntryDays])).sort(
      (a, b) => a.localeCompare(b)
    );
    return merged.filter((d) => distinctEntryDays.includes(d));
  }, [event]);

  const [selectedDay, setSelectedDay] = useState<string | null>(() => {
    if (route.params.forDay && dayTabs.includes(route.params.forDay)) {
      return route.params.forDay;
    }
    return null;
  });

  const activeDayFilter =
    selectedDay && dayTabs.includes(selectedDay) ? selectedDay : null;

  const scored = useMemo(
    () =>
      event
        ? selectScoredEventById(
            {
              artistsById: state.artistsById,
              venuesById: state.venuesById,
              eventsById: state.eventsById,
              homeLocation: state.homeLocation,
              scoringWeights: state.scoringWeights,
              dislikedStyles: state.onboardingProfile.dislikedStyles,
            },
            event.id,
            {
              forDay: activeDayFilter ?? undefined,
            }
          )
        : null,
    [
      state.artistsById,
      state.venuesById,
      state.eventsById,
      state.homeLocation,
      state.scoringWeights,
      state.onboardingProfile.dislikedStyles,
      event,
      activeDayFilter,
    ]
  );

  const [imageError, setImageError] = useState(false);
  const [cuadraBurstKey, setCuadraBurstKey] = useState(0);
  const prevIntentRef = useRef(event?.intent);

  useEffect(() => {
    const intent = event?.intent;
    if (
      (intent === 'interested' || intent === 'attended') &&
      prevIntentRef.current !== intent
    ) {
      setCuadraBurstKey((k) => k + 1);
    }
    prevIntentRef.current = intent;
  }, [event?.intent]);
  const frozenLineupOrderRef = useRef<{ key: string; ids: string[] } | null>(
    null
  );

  const lineupOrderKey = `${event?.id ?? ''}::${activeDayFilter ?? '__all__'}`;

  const lineupRows = useMemo<ResolvedLineupRow[]>(() => {
    if (!event) return [];
    const entries = activeDayFilter
      ? event.lineup.filter((e) => e.day === activeDayFilter)
      : event.lineup;

    const contribByArtist = new Map(
      (scored?.breakdown.artistContributions ?? []).map((c) => [c.artist.id, c])
    );

    const byArtistId = new Map<string, ResolvedLineupRow>();

    for (const entry of entries) {
      const artist = state.artistsById[entry.artistId];
      if (!artist) continue;

      const existing = byArtistId.get(artist.id);
      if (existing) {
        if (entry.day && !existing.days.includes(entry.day)) {
          existing.days.push(entry.day);
        }
        if (entry.role === 'headliner') {
          existing.role = 'headliner';
        }
        continue;
      }

      const contrib = contribByArtist.get(artist.id);
      byArtistId.set(artist.id, {
        artist,
        role: entry.role,
        days: entry.day ? [entry.day] : [],
        contributionPoints: contrib?.rawScore,
        positiveTagPoints: contrib?.positiveTagPoints,
      });
    }

    const sortedRows = Array.from(byArtistId.values()).sort((a, b) => {
      const rankDiff = statusSortRank(a.artist) - statusSortRank(b.artist);
      if (rankDiff !== 0) return rankDiff;
      const scoreA = a.contributionPoints ?? -999;
      const scoreB = b.contributionPoints ?? -999;
      if (scoreB !== scoreA) return scoreB - scoreA;
      const headA = a.role === 'headliner' ? 0 : 1;
      const headB = b.role === 'headliner' ? 0 : 1;
      if (headA !== headB) return headA - headB;
      return a.artist.name.localeCompare(b.artist.name);
    });

    // Freeze visual order while on this event/day view so voting like/love/muted
    // updates the row in place instead of jumping it up or down the list.
    if (
      !frozenLineupOrderRef.current ||
      frozenLineupOrderRef.current.key !== lineupOrderKey
    ) {
      frozenLineupOrderRef.current = {
        key: lineupOrderKey,
        ids: sortedRows.map((row) => row.artist.id),
      };
      return sortedRows;
    }

    const orderIndex = new Map(
      frozenLineupOrderRef.current.ids.map((id, idx) => [id, idx])
    );
    const orderedRows = [...sortedRows].sort((a, b) => {
      const idxA = orderIndex.get(a.artist.id);
      const idxB = orderIndex.get(b.artist.id);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA !== undefined) return -1;
      if (idxB !== undefined) return 1;
      return 0;
    });

    for (const row of orderedRows) {
      if (!orderIndex.has(row.artist.id)) {
        frozenLineupOrderRef.current.ids.push(row.artist.id);
      }
    }

    return orderedRows;
  }, [event, activeDayFilter, lineupOrderKey, state.artistsById, scored]);

  const counts = useMemo(() => {
    let love = 0;
    let like = 0;
    let neutral = 0;
    let muted = 0;
    for (const row of lineupRows) {
      if (row.artist.status === 'love') love += 1;
      else if (row.artist.status === 'like') like += 1;
      else if (row.artist.status === 'muted') muted += 1;
      else neutral += 1;
    }
    return { love, like, neutral, muted };
  }, [lineupRows]);

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation]
  );

  const keyExtractor = useCallback(
    (row: ResolvedLineupRow) => row.artist.id,
    []
  );

  const showRowDays = !activeDayFilter;
  const renderLineupRow = useCallback(
    ({ item }: { item: ResolvedLineupRow }) => (
      <LineupArtistCard
        row={item}
        showDays={showRowDays}
        onPressArtist={handleOpenArtist}
        onChangeStatus={setArtistStatus}
      />
    ),
    [showRowDays, handleOpenArtist, setArtistStatus]
  );

  if (!event || !venue) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Evento no encontrado.</Text>
      </View>
    );
  }

  const distanceKm =
    scored?.distanceKm ?? haversineDistanceKm(state.homeLocation, venue);
  const score = scored?.score;
  const breakdown = scored?.breakdown;
  const scoreColor =
    typeof score === 'number'
      ? heatIntensityToColor(normalizeHeatIntensity(score), score > 0)
      : COLORS.border;
  const sourceLabel = getSourceLabel(event.source);
  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const todayKey = getTodayDateKey();
  const isPast = Boolean(endDateKey && endDateKey < todayKey);
  const eventYear = event.editionYear ?? Number.parseInt(startDateKey.slice(0, 4), 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);
  const dateLabel = isMultiDay
    ? formatFestivalDates(startDateKey, endDateKey)
    : isPast
    ? formatFestivalDates(startDateKey, startDateKey)
    : formatEventDate(event.startsAt);
  const showImage = Boolean(event.imageUrl && !imageError);
  const ticketInfo = parseTicketInfo(event.priceLabel, event.soldOut);

  const listHeader = (
    <View style={styles.headerStack}>
      {/* Hero Card del evento */}
      <View style={styles.heroCard}>
        {showImage && event.imageUrl && (
          <Image
            source={{ uri: event.imageUrl }}
            style={styles.heroImage}
            contentFit="cover"
            cachePolicy="memory-disk"
            transition={120}
            onError={() => setImageError(true)}
          />
        )}

        <View style={styles.heroTopRow}>
          <View style={styles.heroTitleCol}>
            <View style={styles.badgeRow}>
              <View style={styles.kindPill}>
                <Text style={styles.kindPillText}>
                  {event.kind === 'festival'
                    ? 'FESTIVAL'
                    : event.kind === 'club'
                    ? 'CLUB'
                    : 'CONCIERTO'}
                </Text>
              </View>
              {isPast && (
                <View style={styles.pastYearPill}>
                  <Text style={styles.pastYearPillText}>
                    PASADO · {Number.isNaN(eventYear) ? '' : eventYear}
                  </Text>
                </View>
              )}
              {sourceLabel && (
                <View style={styles.sourcePill}>
                  <Text style={styles.sourcePillText}>{sourceLabel}</Text>
                </View>
              )}
            </View>

            <Text style={styles.title}>{event.title}</Text>
          </View>

          {typeof score === 'number' && (
            <View style={[styles.scoreBox, { borderColor: scoreColor }]}>
              <Text style={styles.scoreValue}>{score}</Text>
              <Text style={styles.scoreLabel}>pts</Text>
            </View>
          )}
        </View>

        {/* Sala y fecha */}
        <Pressable
          onPress={() => navigation.navigate('VenueDetail', { venueId: venue.id })}
          style={({ pressed }) => [styles.venueBox, pressed && styles.pressed]}
        >
          <View style={styles.venueRow}>
            <Ionicons
              name="location-outline"
              size={15}
              color={COLORS.textMuted}
            />
            <Text style={styles.venueName} numberOfLines={1}>
              {venue.name} · {venue.city}, {venue.country}
            </Text>
            <Text style={styles.distanceText}>{formatDistanceKm(distanceKm)}</Text>
            <Ionicons
              name="chevron-forward"
              size={14}
              color={COLORS.textSubtle}
            />
          </View>

          <View style={styles.datePriceRow}>
            <View style={styles.dateRow}>
              <Ionicons
                name="calendar-outline"
                size={14}
                color={COLORS.textMuted}
              />
              <Text style={styles.dateText}>{dateLabel}</Text>
            </View>
            {(ticketInfo.label || ticketInfo.soldOut) && (
              <View style={styles.priceWrap}>
                <Text
                  style={[
                    styles.priceText,
                    ticketInfo.soldOut && styles.priceTextSoldOut,
                  ]}
                >
                  {ticketInfo.label || 'Agotadas'}
                </Text>
                {ticketInfo.soldOut &&
                  ticketInfo.label &&
                  ticketInfo.label !== 'Agotadas' && (
                    <Text style={styles.soldOutBadgeText}>Agotadas</Text>
                  )}
              </View>
            )}
          </View>
        </Pressable>

        {/* Desglose de afinidad */}
        {breakdown && (
          <View style={styles.breakdownRow}>
            <View style={styles.breakdownChip}>
              <Text style={styles.breakdownText}>
                Música {breakdown.musicScore >= 0 ? `+${breakdown.musicScore}` : breakdown.musicScore}
              </Text>
            </View>
            {(breakdown.attendedFestivalPoints ?? 0) > 0 && (
              <View style={[styles.breakdownChip, styles.breakdownChipGold]}>
                <Text style={styles.breakdownTextGold}>
                  {breakdown.attendedFestivalYears &&
                  breakdown.attendedFestivalYears.length > 0
                    ? `Fuiste en ${breakdown.attendedFestivalYears
                        .slice(0, 3)
                        .join(', ')} +${breakdown.attendedFestivalPoints}`
                    : `Festival asistido +${breakdown.attendedFestivalPoints}`}
                </Text>
              </View>
            )}
            {breakdown.distancePenaltyPoints < 0 && (
              <View style={styles.breakdownChip}>
                <Text style={styles.breakdownText}>
                  Distancia {breakdown.distancePenaltyPoints}
                </Text>
              </View>
            )}
            {breakdown.weekdayDistancePenaltyPoints < 0 && (
              <View style={styles.breakdownChip}>
                <Text style={styles.breakdownText}>
                  Laborable {breakdown.weekdayDistancePenaltyPoints}
                </Text>
              </View>
            )}
            {breakdown.positiveTagPoints > 0 && (
              <View style={[styles.breakdownChip, styles.breakdownChipAccent]}>
                <Text style={styles.breakdownTextAccent}>
                  {typeof breakdown.ambientDistanceFactor === 'number' &&
                  breakdown.ambientDistanceFactor < 1
                    ? `Tags +${breakdown.positiveTagPoints} (${Math.round(
                        breakdown.ambientDistanceFactor * 100
                      )}% dist.)`
                    : `Tags +${breakdown.positiveTagPoints}`}
                </Text>
              </View>
            )}
            {breakdown.positiveTagPoints === 0 &&
              breakdown.ambientDistanceFactor === 0 &&
              (breakdown.matchedTags?.length ?? 0) > 0 && (
                <View style={styles.breakdownChip}>
                  <Text style={styles.breakdownText}>Tags 0 (lejos)</Text>
                </View>
              )}
            {(breakdown.coBillingPoints ?? 0) > 0 && (
              <View style={[styles.breakdownChip, styles.breakdownChipAccent]}>
                <Text style={styles.breakdownTextAccent}>
                  {breakdown.coBillingRelatedArtists &&
                  breakdown.coBillingRelatedArtists.length > 0
                    ? `Afín a ${breakdown.coBillingRelatedArtists[0]} +${breakdown.coBillingPoints}`
                    : `Escena cercana +${breakdown.coBillingPoints}`}
                </Text>
              </View>
            )}
            {breakdown.intentBonusPoints > 0 && (
              <View style={[styles.breakdownChip, styles.breakdownChipAccent]}>
                <Text style={styles.breakdownTextAccent}>
                  Directo +{breakdown.intentBonusPoints}
                </Text>
              </View>
            )}
          </View>
        )}

        {/* Feedback del evento (Fui para pasados; Me cuadra / Paso para próximos) + web oficial */}
        <View style={styles.eventActionsBlock}>
          {isPast ? (
            <>
              <Text style={styles.blockLabel}>Tu historial</Text>
              <View style={styles.intentRow}>
                <Pressable
                  onPress={() => toggleEventIntent(event.id, 'attended')}
                  style={({ pressed }) => [
                    styles.intentBtn,
                    event.intent === 'attended' && {
                      backgroundColor: COLORS.wouldGoSoft,
                      borderColor: COLORS.wouldGo,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name={
                      event.intent === 'attended'
                        ? 'checkmark-circle'
                        : 'checkmark-circle-outline'
                    }
                    size={17}
                    color={
                      event.intent === 'attended'
                        ? COLORS.wouldGo
                        : COLORS.textMuted
                    }
                  />
                  <Text
                    style={[
                      styles.intentText,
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
            </>
          ) : (
            <>
              <Text style={styles.blockLabel}>Tu plan para este evento</Text>
              <View style={styles.intentRow}>
                <Pressable
                  onPress={() => toggleEventIntent(event.id, 'interested')}
                  style={({ pressed }) => [
                    styles.intentBtn,
                    event.intent === 'interested' && {
                      backgroundColor: COLORS.goingSoft,
                      borderColor: COLORS.going,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <PopScale active={event.intent === 'interested'}>
                    <MaterialCommunityIcons
                      name="horse-variant"
                      size={17}
                      color={
                        event.intent === 'interested'
                          ? COLORS.going
                          : COLORS.textMuted
                      }
                    />
                  </PopScale>
                  <MicroSparkBurst
                    burstKey={cuadraBurstKey}
                    color={COLORS.going}
                  />
                  <Text
                    style={[
                      styles.intentText,
                      event.intent === 'interested' && {
                        color: COLORS.going,
                        fontWeight: '700',
                      },
                    ]}
                  >
                    Me cuadra
                  </Text>
                </Pressable>

                <Pressable
                  onPress={() => toggleEventIntent(event.id, 'passed')}
                  style={({ pressed }) => [
                    styles.intentBtn,
                    event.intent === 'passed' && {
                      backgroundColor: COLORS.passedSoft,
                      borderColor: COLORS.passed,
                    },
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="close-circle-outline"
                    size={16}
                    color={
                      event.intent === 'passed' ? COLORS.passed : COLORS.textMuted
                    }
                  />
                  <Text
                    style={[
                      styles.intentText,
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

              {isDirectTicketUrl(event.url) && event.url && (
                <Pressable
                  onPress={() => {
                    void openExternalUrl(event.url!);
                  }}
                  style={({ pressed }) => [
                    styles.webBtn,
                    ticketInfo.soldOut && styles.webBtnSoldOut,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="open-outline"
                    size={15}
                    color={ticketInfo.soldOut ? COLORS.muted : '#D8CEFF'}
                  />
                  <Text
                    style={[
                      styles.webBtnText,
                      ticketInfo.soldOut && styles.webBtnTextSoldOut,
                    ]}
                  >
                    {ticketInfo.soldOut
                      ? 'Agotadas · Ver enlace / lista'
                      : 'Entradas / Web oficial'}
                  </Text>
                </Pressable>
              )}
            </>
          )}
        </View>
      </View>

      {/* Selector por días para festivales con cartel dividido */}
      {dayTabs.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.dayTabsRow}
        >
          <Pressable
            onPress={() => setSelectedDay(null)}
            style={[
              styles.dayTabChip,
              activeDayFilter === null && styles.dayTabChipActive,
            ]}
          >
            <Text
              style={[
                styles.dayTabText,
                activeDayFilter === null && styles.dayTabTextActive,
              ]}
            >
              Todo el cartel
            </Text>
          </Pressable>
          {dayTabs.map((dayKey, index) => {
            const active = activeDayFilter === dayKey;
            return (
              <Pressable
                key={dayKey}
                onPress={() => setSelectedDay(dayKey)}
                style={[
                  styles.dayTabChip,
                  active && styles.dayTabChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.dayTabText,
                    active && styles.dayTabTextActive,
                  ]}
                >
                  Día {index + 1} · {formatShortDateKey(dayKey)}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {/* Resumen de votos del cartel */}
      <View style={styles.lineupSectionHeader}>
        <Text style={styles.sectionTitle}>
          Cartel completo ({lineupRows.length})
        </Text>
        <View style={styles.statsRow}>
          {counts.love > 0 && (
            <View style={[styles.statPill, { backgroundColor: COLORS.loveSoft }]}>
              <Text style={[styles.statPillText, { color: COLORS.love }]}>
                {counts.love} love
              </Text>
            </View>
          )}
          {counts.like > 0 && (
            <View style={[styles.statPill, { backgroundColor: COLORS.likeSoft }]}>
              <Text style={[styles.statPillText, { color: COLORS.like }]}>
                {counts.like} like
              </Text>
            </View>
          )}
          {counts.muted > 0 && (
            <View style={[styles.statPill, { backgroundColor: COLORS.mutedSoft }]}>
              <Text style={[styles.statPillText, { color: COLORS.muted }]}>
                {counts.muted} silenciados
              </Text>
            </View>
          )}
        </View>
      </View>

      <Text style={styles.sectionHint}>
        {isPast
          ? 'Marca ❤️ 👍 🚫 en los artistas que viste o descubriste aquí para afinar tu Radar y recordar el cartel.'
          : 'Vota cada artista para recalibrar al instante este cartel y tu radar. Pulsa de nuevo una opción marcada para dejarla neutral.'}
      </Text>
    </View>
  );

  return (
    <FlatList
      style={styles.container}
      contentContainerStyle={styles.content}
      data={lineupRows}
      keyExtractor={keyExtractor}
      renderItem={renderLineupRow}
      ListHeaderComponent={listHeader}
      initialNumToRender={10}
      maxToRenderPerBatch={8}
      windowSize={7}
      removeClippedSubviews
    />
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xl * 2,
  },
  headerStack: {
    gap: SPACING.md,
    marginBottom: SPACING.md,
  },
  missing: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.bg,
  },
  missingText: {
    color: COLORS.textMuted,
    fontSize: 15,
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  heroImage: {
    width: '100%',
    height: 160,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
  },
  heroTopRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  heroTitleCol: {
    flex: 1,
    gap: 6,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kindPill: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  kindPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#D8CEFF',
    letterSpacing: 0.5,
  },
  pastYearPill: {
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.45)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  pastYearPillText: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.wouldGo,
    letterSpacing: 0.4,
  },
  sourcePill: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  sourcePillText: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  title: {
    fontSize: 23,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 28,
  },
  scoreBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1.5,
    minWidth: 54,
  },
  scoreValue: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
  },
  scoreLabel: {
    fontSize: 10,
    color: COLORS.textSubtle,
    marginTop: -2,
  },
  venueBox: {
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
  venueName: {
    flex: 1,
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  distanceText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  datePriceRow: {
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
  priceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  priceText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  priceTextSoldOut: {
    color: COLORS.muted,
    textDecorationLine: 'line-through',
  },
  soldOutBadgeText: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.muted,
    backgroundColor: COLORS.mutedSoft,
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.pill,
    overflow: 'hidden',
  },
  breakdownRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  breakdownChip: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 3,
  },
  breakdownChipAccent: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  breakdownChipGold: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: 'rgba(245, 185, 66, 0.55)',
  },
  breakdownText: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  breakdownTextAccent: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  breakdownTextGold: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  eventActionsBlock: {
    gap: 8,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  blockLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  intentRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  intentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  intentText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  webBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  webBtnText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  webBtnSoldOut: {
    borderColor: COLORS.muted,
    backgroundColor: COLORS.mutedSoft,
  },
  webBtnTextSoldOut: {
    color: COLORS.muted,
  },
  dayTabsRow: {
    gap: SPACING.xs,
    paddingVertical: 2,
  },
  dayTabChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  dayTabChipActive: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  dayTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  dayTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  lineupSectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    gap: SPACING.xs,
    marginTop: 4,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  statPill: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  statPillText: {
    fontSize: 11,
    fontWeight: '700',
  },
  sectionHint: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 17,
    marginTop: -6,
  },
  artistCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
    marginBottom: SPACING.md,
  },
  artistCardMuted: {
    opacity: 0.65,
  },
  artistCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  artistInfo: {
    flex: 1,
    gap: 3,
  },
  artistNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  artistName: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
  },
  rolePill: {
    backgroundColor: COLORS.wouldGoSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  rolePillText: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  daySmallPill: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  daySmallPillText: {
    fontSize: 10,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  artistTags: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  artistRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  contribText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.like,
  },
  contribTextNeg: {
    color: COLORS.muted,
  },
  pressed: {
    opacity: 0.78,
  },
});
