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
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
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
  ScoreBreakdown,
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

function formatSignedPoints(pts: number): string {
  if (pts > 0) return `+${pts}`;
  return String(pts);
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
                  {formatSignedPoints(contributionPoints)}
                </Text>
              )}
            <ArtistPreviewButton artistName={artist.name} size="sm" />
            <Ionicons
              name="chevron-forward"
              size={15}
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

interface ScoreBreakdownModalProps {
  visible: boolean;
  onClose: () => void;
  eventTitle: string;
  score: number;
  scoreColor: string;
  breakdown: ScoreBreakdown;
  distanceKm: number;
  sourceLabel: string | null;
  activeDayFilter: string | null;
  isMultiArtist: boolean;
  bottomInset: number;
  onPressArtist: (artistId: string) => void;
}

const ScoreBreakdownModal: React.FC<ScoreBreakdownModalProps> = ({
  visible,
  onClose,
  eventTitle,
  score,
  scoreColor,
  breakdown,
  distanceKm,
  sourceLabel,
  activeDayFilter,
  isMultiArtist,
  bottomInset,
  onPressArtist,
}) => {
  const contributingArtists = useMemo(
    () =>
      breakdown.artistContributions
        .filter((c) => c.weightedContribution !== 0 || c.rawScore !== 0)
        .slice(0, 8),
    [breakdown.artistContributions]
  );

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <View style={styles.modalBackdrop}>
        <Pressable style={styles.modalScrim} onPress={onClose} />
        <View
          style={[
            styles.modalSheet,
            { paddingBottom: Math.max(bottomInset, SPACING.lg) },
          ]}
        >
          <View style={styles.modalHandle} />

          <View style={styles.modalHeader}>
            <View style={styles.modalHeaderLeft}>
              <Text style={styles.modalTitle} numberOfLines={1}>
                Desglose de puntuación
              </Text>
              <Text style={styles.modalSubtitle} numberOfLines={1}>
                {eventTitle}
                {activeDayFilter ? ` · ${formatShortDateKey(activeDayFilter)}` : ''}
                {` · ${formatDistanceKm(distanceKm)}`}
                {sourceLabel ? ` · ${sourceLabel}` : ''}
              </Text>
            </View>

            <View style={[styles.modalScoreBadge, { borderColor: scoreColor }]}>
              <Text style={styles.modalScoreValue}>
                {formatSignedPoints(score)} pts
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={({ pressed }) => [styles.modalCloseBtn, pressed && styles.pressed]}
              accessibilityLabel="Cerrar desglose"
            >
              <Ionicons name="close" size={18} color={COLORS.textMuted} />
            </Pressable>
          </View>

          <ScrollView
            style={styles.modalScroll}
            contentContainerStyle={styles.modalBody}
            showsVerticalScrollIndicator={false}
          >
            {/* 1. Valoración directa de artistas */}
            <View style={styles.bkRow}>
              <View style={styles.bkRowLeft}>
                <Text style={styles.bkRowTitle}>Artistas valorados</Text>
                <Text style={styles.bkRowDetail}>
                  {breakdown.explicitArtistPoints > 0
                    ? 'Aporte directo de tus votos love / like en el cartel'
                    : 'Sin artistas marcados como love o like'}
                </Text>
              </View>
              <Text
                style={[
                  styles.bkRowPts,
                  breakdown.explicitArtistPoints > 0 && styles.ptsPositive,
                ]}
              >
                {formatSignedPoints(breakdown.explicitArtistPoints)}
              </Text>
            </View>

            {/* 2. Afinidad por tags */}
            {(breakdown.positiveTagPoints > 0 ||
              (breakdown.matchedTags?.length ?? 0) > 0) && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Afinidad por géneros</Text>
                  <Text style={styles.bkRowDetail}>
                    {breakdown.matchedTags && breakdown.matchedTags.length > 0
                      ? breakdown.matchedTags.map((t) => `#${t}`).join(' · ')
                      : 'Coincidencia con tus escenas aprendidas'}
                    {typeof breakdown.ambientDistanceFactor === 'number' &&
                    breakdown.ambientDistanceFactor < 1
                      ? breakdown.ambientDistanceFactor === 0
                        ? ' (atenuado a 0% por distancia)'
                        : ` (${Math.round(breakdown.ambientDistanceFactor * 100)}% por distancia)`
                      : ''}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.bkRowPts,
                    breakdown.positiveTagPoints > 0 && styles.ptsPositive,
                  ]}
                >
                  {formatSignedPoints(breakdown.positiveTagPoints)}
                </Text>
              </View>
            )}

            {/* 3. Co-billing / Escena cercana */}
            {(breakdown.coBillingPoints ?? 0) > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Escena cercana</Text>
                  <Text style={styles.bkRowDetail}>
                    {breakdown.coBillingRelatedArtists &&
                    breakdown.coBillingRelatedArtists.length > 0
                      ? `Comparte circuito con ${breakdown.coBillingRelatedArtists
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Co-billing habitual con tus artistas favoritos'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsPositive]}>
                  {formatSignedPoints(breakdown.coBillingPoints ?? 0)}
                </Text>
              </View>
            )}

            {/* 4. Historial / directo */}
            {breakdown.intentBonusPoints > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Historial en directo</Text>
                  <Text style={styles.bkRowDetail}>
                    Bonus por conciertos marcados como Me cuadra / Fui
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsPositive]}>
                  {formatSignedPoints(breakdown.intentBonusPoints)}
                </Text>
              </View>
            )}

            {/* 5. Festival asistido */}
            {(breakdown.attendedFestivalPoints ?? 0) > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Festival asistido</Text>
                  <Text style={styles.bkRowDetail}>
                    {breakdown.attendedFestivalYears &&
                    breakdown.attendedFestivalYears.length > 0
                      ? `Fuiste en ${breakdown.attendedFestivalYears.slice(0, 3).join(', ')}`
                      : 'Ya fuiste a una edición anterior'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsGold]}>
                  {formatSignedPoints(breakdown.attendedFestivalPoints ?? 0)}
                </Text>
              </View>
            )}

            {/* 6. Penalización por estilo */}
            {breakdown.negativeTagPoints < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Penalización por estilo</Text>
                  <Text style={styles.bkRowDetailNeg}>
                    {breakdown.penalizedTags && breakdown.penalizedTags.length > 0
                      ? breakdown.penalizedTags.map((t) => `#${t}`).join(' · ')
                      : 'Estilos evitados o silenciados'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(breakdown.negativeTagPoints)}
                </Text>
              </View>
            )}

            {/* 7. Distancia */}
            {breakdown.distancePenaltyPoints < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Distancia</Text>
                  <Text style={styles.bkRowDetail}>
                    A {formatDistanceKm(distanceKm)} de tu ubicación
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(breakdown.distancePenaltyPoints)}
                </Text>
              </View>
            )}

            {/* 8. Día laborable */}
            {breakdown.weekdayDistancePenaltyPoints < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Día laborable</Text>
                  <Text style={styles.bkRowDetail}>
                    Desplazamiento regional entre semana
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(breakdown.weekdayDistancePenaltyPoints)}
                </Text>
              </View>
            )}

            {/* 9. Paso en viaje */}
            {breakdown.travelPassPenaltyPoints < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Viaje descartado</Text>
                  <Text style={styles.bkRowDetailNeg}>
                    Pasaste de una fecha lejana de este artista
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(breakdown.travelPassPenaltyPoints)}
                </Text>
              </View>
            )}

            {/* 10. Aporte por artista (especialmente útil en eventos multi-artista) */}
            {isMultiArtist && contributingArtists.length > 0 && (
              <View style={styles.bkArtistsBlock}>
                <Text style={styles.bkSectionLabel}>
                  Aporte del cartel ({contributingArtists.length})
                </Text>
                {contributingArtists.map((c) => (
                  <Pressable
                    key={c.artist.id}
                    onPress={() => {
                      onClose();
                      onPressArtist(c.artist.id);
                    }}
                    style={({ pressed }) => [
                      styles.bkArtistRow,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.bkArtistLeft}>
                      <Text style={styles.bkArtistName} numberOfLines={1}>
                        {c.artist.name}
                      </Text>
                      <Text style={styles.bkArtistMeta} numberOfLines={1}>
                        {c.artist.status === 'love'
                          ? 'Love'
                          : c.artist.status === 'like'
                          ? 'Like'
                          : c.positiveTagPoints > 0
                          ? 'Tags afines'
                          : (c.coBillingPoints ?? 0) > 0
                          ? 'Escena cercana'
                          : c.negativeTagPoints < 0
                          ? 'Estilo penalizado'
                          : 'Neutral'}
                        {c.weightedContribution !== c.rawScore
                          ? ` · base ${formatSignedPoints(c.rawScore)}`
                          : ''}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.bkRowPts,
                        c.weightedContribution > 0
                          ? styles.ptsPositive
                          : c.weightedContribution < 0
                          ? styles.ptsNegative
                          : undefined,
                      ]}
                    >
                      {formatSignedPoints(c.weightedContribution)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            )}

            {/* Resumen total */}
            <View style={styles.bkTotalRow}>
              <Text style={styles.bkTotalLabel}>Total del evento</Text>
              <Text style={styles.bkTotalValue}>
                {formatSignedPoints(breakdown.total)} pts
              </Text>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
};

export const EventDetailScreen: React.FC = () => {
  const route = useRoute<DetailRoute>();
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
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
  const [scoreModalVisible, setScoreModalVisible] = useState(false);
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
    let muted = 0;
    for (const row of lineupRows) {
      if (row.artist.status === 'love') love += 1;
      else if (row.artist.status === 'like') like += 1;
      else if (row.artist.status === 'muted') muted += 1;
    }
    return { love, like, muted };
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
  const eventYear =
    event.editionYear ?? Number.parseInt(startDateKey.slice(0, 4), 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);
  const dateLabel = isMultiDay
    ? formatFestivalDates(startDateKey, endDateKey)
    : isPast
    ? formatFestivalDates(startDateKey, startDateKey)
    : formatEventDate(event.startsAt);
  const showImage = Boolean(event.imageUrl && !imageError);
  const ticketInfo = parseTicketInfo(event.priceLabel, event.soldOut);
  const hasTicketUrl = Boolean(isDirectTicketUrl(event.url) && event.url);

  const isSoloArtist = lineupRows.length === 1 && dayTabs.length === 0;
  const soloRow = isSoloArtist ? lineupRows[0] : null;
  const soloTags = soloRow
    ? soloRow.artist.tags.length > 0
      ? soloRow.artist.tags
      : (event.inferredTags ?? [])
    : [];

  const renderScoreButton = () => {
    if (typeof score !== 'number') return null;
    const canInspect = Boolean(breakdown);
    return (
      <Pressable
        onPress={canInspect ? () => setScoreModalVisible(true) : undefined}
        disabled={!canInspect}
        style={({ pressed }) => [
          styles.scoreBox,
          { borderColor: scoreColor },
          pressed && canInspect && styles.pressed,
        ]}
        accessibilityRole={canInspect ? 'button' : undefined}
        accessibilityLabel={
          canInspect ? `${score} puntos. Ver desglose` : `${score} puntos`
        }
      >
        <Text style={styles.scoreValue}>{score}</Text>
        <View style={styles.scoreSubRow}>
          <Text style={styles.scoreLabel}>pts</Text>
          {canInspect && (
            <Ionicons
              name="information-circle-outline"
              size={11}
              color={COLORS.textMuted}
            />
          )}
        </View>
      </Pressable>
    );
  };

  const renderVenueBox = (compact = false) => (
    <Pressable
      onPress={() => navigation.navigate('VenueDetail', { venueId: venue.id })}
      style={({ pressed }) => [
        styles.venueBox,
        compact && styles.venueBoxCompact,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.venueRow}>
        <Ionicons
          name="location-outline"
          size={14}
          color={COLORS.textMuted}
        />
        <Text style={styles.venueName} numberOfLines={1}>
          {venue.name} · {venue.city}
          {venue.country && venue.country !== 'España' ? `, ${venue.country}` : ''}
        </Text>
        <Text style={styles.distanceText}>{formatDistanceKm(distanceKm)}</Text>
        <Ionicons
          name="chevron-forward"
          size={13}
          color={COLORS.textSubtle}
        />
      </View>

      <View style={styles.datePriceRow}>
        <View style={styles.dateRow}>
          <Ionicons
            name="calendar-outline"
            size={13}
            color={COLORS.textMuted}
          />
          <Text style={styles.dateText} numberOfLines={1}>
            {dateLabel}
          </Text>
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
  );

  const renderEventActions = (compact = false) => {
    if (isPast) {
      return (
        <View style={styles.actionsRow}>
          <Pressable
            onPress={() => toggleEventIntent(event.id, 'attended')}
            style={({ pressed }) => [
              styles.intentBtn,
              compact && styles.intentBtnCompact,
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
              size={16}
              color={
                event.intent === 'attended' ? COLORS.wouldGo : COLORS.textMuted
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
      );
    }

    return (
      <View style={styles.actionsRow}>
        <Pressable
          onPress={() => toggleEventIntent(event.id, 'interested')}
          style={({ pressed }) => [
            styles.intentBtn,
            compact && styles.intentBtnCompact,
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
              size={16}
              color={
                event.intent === 'interested' ? COLORS.going : COLORS.textMuted
              }
            />
          </PopScale>
          <MicroSparkBurst burstKey={cuadraBurstKey} color={COLORS.going} />
          <Text
            style={[
              styles.intentText,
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

        <Pressable
          onPress={() => toggleEventIntent(event.id, 'passed')}
          style={({ pressed }) => [
            styles.intentBtn,
            styles.intentBtnPass,
            compact && styles.intentBtnCompact,
            event.intent === 'passed' && {
              backgroundColor: COLORS.passedSoft,
              borderColor: COLORS.passed,
            },
            pressed && styles.pressed,
          ]}
        >
          <Ionicons
            name="close-circle-outline"
            size={15}
            color={event.intent === 'passed' ? COLORS.passed : COLORS.textMuted}
          />
          <Text
            style={[
              styles.intentText,
              event.intent === 'passed' && {
                color: COLORS.passed,
                fontWeight: '700',
              },
            ]}
            numberOfLines={1}
          >
            Paso
          </Text>
        </Pressable>

        {hasTicketUrl && (
          <Pressable
            onPress={() => {
              void openExternalUrl(event.url!);
            }}
            style={({ pressed }) => [
              styles.webInlineBtn,
              compact && styles.intentBtnCompact,
              ticketInfo.soldOut && styles.webBtnSoldOut,
              pressed && styles.pressed,
            ]}
            accessibilityRole="link"
            accessibilityLabel={
              ticketInfo.soldOut
                ? 'Entradas agotadas, ver enlace'
                : 'Entradas y web oficial'
            }
          >
            <Ionicons
              name="open-outline"
              size={14}
              color={ticketInfo.soldOut ? COLORS.muted : '#D8CEFF'}
            />
            <Text
              style={[
                styles.webBtnText,
                ticketInfo.soldOut && styles.webBtnTextSoldOut,
              ]}
              numberOfLines={1}
            >
              {ticketInfo.soldOut ? 'Info' : 'Entradas'}
            </Text>
          </Pressable>
        )}
      </View>
    );
  };

  const scoreModal =
    typeof score === 'number' && breakdown ? (
      <ScoreBreakdownModal
        visible={scoreModalVisible}
        onClose={() => setScoreModalVisible(false)}
        eventTitle={event.title}
        score={score}
        scoreColor={scoreColor}
        breakdown={breakdown}
        distanceKm={distanceKm}
        sourceLabel={sourceLabel}
        activeDayFilter={activeDayFilter}
        isMultiArtist={!isSoloArtist}
        bottomInset={insets.bottom}
        onPressArtist={handleOpenArtist}
      />
    ) : null;

  // FORMATO 1: Concierto de un solo artista (todo integrado, sin "Cartel completo (1)" ni tarjeta duplicada)
  if (isSoloArtist && soloRow) {
    const soloArtist = soloRow.artist;
    const titleMatchesArtist =
      event.title.trim().toLowerCase() === soloArtist.name.trim().toLowerCase();

    return (
      <View style={styles.container}>
        <ScrollView
          contentContainerStyle={[
            styles.soloContent,
            { paddingBottom: Math.max(insets.bottom, SPACING.lg) },
          ]}
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.heroCard}>
            {showImage && event.imageUrl && (
              <Image
                source={{ uri: event.imageUrl }}
                style={styles.soloHeroImage}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={120}
                onError={() => setImageError(true)}
              />
            )}

            <View style={styles.heroTopRow}>
              <View style={styles.heroTitleCol}>
                {isPast && (
                  <View style={styles.badgeRow}>
                    <View style={styles.pastYearPill}>
                      <Text style={styles.pastYearPillText}>
                        PASADO · {Number.isNaN(eventYear) ? '' : eventYear}
                      </Text>
                    </View>
                  </View>
                )}

                <Text style={styles.soloTitle}>{event.title}</Text>

                {!titleMatchesArtist && (
                  <Text style={styles.soloArtistSubtitle} numberOfLines={1}>
                    {soloArtist.name}
                  </Text>
                )}

                {soloTags.length > 0 && (
                  <Text style={styles.soloTags} numberOfLines={2}>
                    {soloTags.slice(0, 5).join(' · ')}
                  </Text>
                )}
              </View>

              {renderScoreButton()}
            </View>

            {renderVenueBox(false)}

            {/* Controles del artista integrados directamente en la ficha */}
            <View style={styles.soloArtistSection}>
              <View style={styles.soloArtistActionsRow}>
                <ArtistPreviewButton artistName={soloArtist.name} size="md" />

                <Pressable
                  onPress={() => handleOpenArtist(soloArtist.id)}
                  style={({ pressed }) => [
                    styles.artistProfileLink,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.artistProfileLinkText} numberOfLines={1}>
                    Ver ficha de {soloArtist.name}
                  </Text>
                  <Ionicons
                    name="chevron-forward"
                    size={14}
                    color={COLORS.accent}
                  />
                </Pressable>
              </View>

              <ArtistPreviewInlineBar artistNames={soloArtist.name} />

              <ArtistStatusBar
                status={soloArtist.status}
                onChange={(nextStatus) =>
                  setArtistStatus(soloArtist.id, nextStatus)
                }
              />
            </View>

            <View style={styles.actionsDivider} />

            {renderEventActions(false)}
          </View>
        </ScrollView>

        {scoreModal}
      </View>
    );
  }

  // FORMATO 2: Evento multi-artista / festival (cabecera compacta fija arriba + scroll independiente de artistas abajo)
  return (
    <View style={styles.container}>
      <View style={styles.multiFixedHeader}>
        <View style={styles.multiHeroCard}>
          <View style={styles.multiTopRow}>
            {showImage && event.imageUrl && (
              <Image
                source={{ uri: event.imageUrl }}
                style={styles.multiThumb}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={120}
                onError={() => setImageError(true)}
              />
            )}

            <View style={styles.heroTitleCol}>
              {(event.kind === 'festival' || isPast) && (
                <View style={styles.badgeRow}>
                  {event.kind === 'festival' && (
                    <View style={styles.kindPill}>
                      <Text style={styles.kindPillText}>FESTIVAL</Text>
                    </View>
                  )}
                  {isPast && (
                    <View style={styles.pastYearPill}>
                      <Text style={styles.pastYearPillText}>
                        PASADO · {Number.isNaN(eventYear) ? '' : eventYear}
                      </Text>
                    </View>
                  )}
                </View>
              )}

              <Text style={styles.multiTitle} numberOfLines={2}>
                {event.title}
              </Text>
            </View>

            {renderScoreButton()}
          </View>

          {renderVenueBox(true)}

          {renderEventActions(true)}
        </View>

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
                Todos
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

        {/* Barrita minimalista encima del scroll de artistas */}
        <View style={styles.lineupMiniBar}>
          <Text style={styles.lineupMiniCount}>
            {lineupRows.length}{' '}
            {lineupRows.length === 1 ? 'artista' : 'artistas'}
          </Text>
          <View style={styles.statsRow}>
            {counts.love > 0 && (
              <View style={[styles.statPill, { backgroundColor: COLORS.loveSoft }]}>
                <Text style={[styles.statPillText, { color: COLORS.love }]}>
                  {counts.love} ❤️
                </Text>
              </View>
            )}
            {counts.like > 0 && (
              <View style={[styles.statPill, { backgroundColor: COLORS.likeSoft }]}>
                <Text style={[styles.statPillText, { color: COLORS.like }]}>
                  {counts.like} 👍
                </Text>
              </View>
            )}
            {counts.muted > 0 && (
              <View style={[styles.statPill, { backgroundColor: COLORS.mutedSoft }]}>
                <Text style={[styles.statPillText, { color: COLORS.muted }]}>
                  {counts.muted} 🚫
                </Text>
              </View>
            )}
          </View>
        </View>
      </View>

      <FlatList
        style={styles.multiLineupList}
        contentContainerStyle={[
          styles.multiLineupContent,
          { paddingBottom: Math.max(insets.bottom, SPACING.lg) },
        ]}
        data={lineupRows}
        keyExtractor={keyExtractor}
        renderItem={renderLineupRow}
        initialNumToRender={10}
        maxToRenderPerBatch={8}
        windowSize={7}
        removeClippedSubviews
      />

      {scoreModal}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  soloContent: {
    padding: SPACING.md,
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
    padding: SPACING.md,
    gap: SPACING.md,
  },
  soloHeroImage: {
    width: '100%',
    height: 114,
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
    gap: 4,
  },
  badgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  kindPill: {
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  kindPillText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#D8CEFF',
    letterSpacing: 0.4,
  },
  pastYearPill: {
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.45)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  pastYearPillText: {
    fontSize: 9.5,
    fontWeight: '800',
    color: COLORS.wouldGo,
    letterSpacing: 0.4,
  },
  soloTitle: {
    fontSize: 22,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 26,
  },
  soloArtistSubtitle: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  soloTags: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 16,
  },
  scoreBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1.5,
    minWidth: 52,
  },
  scoreValue: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
    fontVariant: ['tabular-nums'],
  },
  scoreSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: -2,
  },
  scoreLabel: {
    fontSize: 9.5,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  venueBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    gap: 5,
  },
  venueBoxCompact: {
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  venueRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  venueName: {
    flex: 1,
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  distanceText: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  datePriceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  dateRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dateText: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    flexShrink: 1,
  },
  priceWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    flexShrink: 0,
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
  soloArtistSection: {
    gap: SPACING.sm,
  },
  soloArtistActionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  artistProfileLink: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
    gap: 6,
  },
  artistProfileLinkText: {
    flex: 1,
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  actionsDivider: {
    height: 1,
    backgroundColor: COLORS.border,
  },
  actionsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  intentBtn: {
    flex: 1.25,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  intentBtnPass: {
    flex: 0.85,
  },
  intentBtnCompact: {
    paddingVertical: 7.5,
  },
  intentText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  webInlineBtn: {
    flex: 0.95,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  webBtnText: {
    fontSize: 12.5,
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
  // Multi-artist fixed top section + scrollable bottom list
  multiFixedHeader: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  multiHeroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 11,
    gap: 8,
  },
  multiTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  multiThumb: {
    width: 56,
    height: 56,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    flexShrink: 0,
  },
  multiTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 22,
  },
  dayTabsRow: {
    gap: 6,
    paddingVertical: 2,
  },
  dayTabChip: {
    paddingHorizontal: 11,
    paddingVertical: 5,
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
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  dayTabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  lineupMiniBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 2,
    paddingTop: 2,
  },
  lineupMiniCount: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  statsRow: {
    flexDirection: 'row',
    gap: 5,
  },
  statPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.pill,
  },
  statPillText: {
    fontSize: 10.5,
    fontWeight: '700',
  },
  multiLineupList: {
    flex: 1,
  },
  multiLineupContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
  },
  artistCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 11,
    gap: 7,
    marginBottom: 8,
  },
  artistCardMuted: {
    opacity: 0.62,
  },
  artistCardTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  artistInfo: {
    flex: 1,
    gap: 2,
  },
  artistNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  artistName: {
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.text,
  },
  rolePill: {
    backgroundColor: COLORS.wouldGoSoft,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  rolePillText: {
    fontSize: 9.5,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  daySmallPill: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 6,
    paddingVertical: 1.5,
    borderRadius: RADIUS.pill,
  },
  daySmallPillText: {
    fontSize: 9.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  artistTags: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  artistRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  contribText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.like,
    fontVariant: ['tabular-nums'],
  },
  contribTextNeg: {
    color: COLORS.muted,
  },
  // Score breakdown modal
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
  },
  modalScrim: {
    flex: 1,
  },
  modalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    maxHeight: '78%',
  },
  modalHandle: {
    width: 36,
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.border,
    alignSelf: 'center',
    marginBottom: SPACING.sm,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
    paddingBottom: SPACING.sm,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  modalHeaderLeft: {
    flex: 1,
    gap: 2,
  },
  modalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
  },
  modalSubtitle: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  modalScoreBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    backgroundColor: COLORS.bg,
  },
  modalScoreValue: {
    fontSize: 12.5,
    fontWeight: '800',
    color: COLORS.text,
    fontVariant: ['tabular-nums'],
  },
  modalCloseBtn: {
    padding: 4,
  },
  modalScroll: {
    marginTop: SPACING.xs,
  },
  modalBody: {
    paddingVertical: SPACING.sm,
    gap: 11,
  },
  bkRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  bkRowLeft: {
    flex: 1,
    gap: 2,
  },
  bkRowTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  bkRowDetail: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    lineHeight: 16,
  },
  bkRowDetailNeg: {
    fontSize: 11.5,
    color: COLORS.muted,
    lineHeight: 16,
  },
  bkRowPts: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  ptsPositive: {
    color: COLORS.going,
  },
  ptsNegative: {
    color: COLORS.muted,
  },
  ptsGold: {
    color: COLORS.wouldGo,
  },
  bkArtistsBlock: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    gap: 6,
  },
  bkSectionLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  bkArtistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  bkArtistLeft: {
    flex: 1,
    gap: 1,
  },
  bkArtistName: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  bkArtistMeta: {
    fontSize: 11,
    color: COLORS.textSubtle,
  },
  bkTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    marginTop: 2,
  },
  bkTotalLabel: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  bkTotalValue: {
    fontSize: 15,
    fontWeight: '800',
    color: COLORS.text,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.78,
  },
});
