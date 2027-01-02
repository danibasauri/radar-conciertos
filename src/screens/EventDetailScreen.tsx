import { Ionicons } from '@expo/vector-icons';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArtistPreviewButton } from '../components/ArtistPreviewControls';
import {
  DetailFloatingTopBar,
  DetailImmersiveHeader,
} from '../components/DetailImmersiveHeader';
import {
  BalatroVoteCard,
  FloatingScoreChip,
  ThermalBarFoil,
} from '../components/GamificationEffects';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../components/RatingControls';
import { useSignalFaderDragging } from '../components/SignalFaderOverlay';
import { UnderlineTabs, type UnderlineTabItem } from '../components/UnderlineTabs';
import type { RootStackParamList } from '../navigation/navigationService';
import {
  getEventDateKeys,
  getUnannouncedEventTags,
  haversineDistanceKm,
  isUnannouncedLineupEvent,
} from '../scoring';
import {
  useAppActions,
  useArtistById,
  useEventById,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import { useAffinityPalette } from '../state/paletteState';
import { selectScoredEventById } from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  TYPOGRAPHY,
  type ThermalLevel,
  type ThermalTierSpec,
} from '../theme';
import type {
  Artist,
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
  isDirectTicketUrl,
  parseTicketInfo,
} from '../utils/format';
import { getCachedArtistImageUrl } from '../utils/musicPreview';
import { shareEvent } from '../utils/shareEvent';
import { useTodayDateKey } from '../utils/useTodayDateKey';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const ALL_DAYS_KEY = '__all__';

type DetailRoute = RouteProp<RootStackParamList, 'EventDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;

interface ResolvedLineupRow {
  artist: Artist;
  role?: EventLineupEntry['role'];
  days: string[];
  contributionPoints?: number;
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
  if (artist.status === 'idol') return 0;
  if (artist.status === 'love') return 1;
  if (artist.status === 'like') return 2;
  if (artist.status === 'neutral' && artist.source === 'suggested') return 3;
  if (artist.status === 'neutral') return 4;
  return 5;
}

function getArtistThermalBarColor(
  status: Artist['status'],
  thermal: Record<ThermalLevel, ThermalTierSpec>
): string {
  if (status === 'idol') return thermal.peak.solid;
  if (status === 'love') return thermal.hot.solid;
  if (status === 'like') return thermal.warm.solid;
  if (status === 'muted') return thermal.discard.solid;
  return COLORS.border;
}

interface LineupArtistRowProps {
  row: ResolvedLineupRow;
  showDays: boolean;
  onPressArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
}

function areLineupRowPropsEqual(
  prev: Readonly<LineupArtistRowProps>,
  next: Readonly<LineupArtistRowProps>
): boolean {
  if (
    prev.showDays !== next.showDays ||
    prev.onPressArtist !== next.onPressArtist ||
    prev.onToggleArtistStatus !== next.onToggleArtistStatus
  ) {
    return false;
  }
  const a = prev.row;
  const b = next.row;
  if (a === b) return true;
  if (
    a.artist.id !== b.artist.id ||
    a.artist.status !== b.artist.status ||
    a.artist.name !== b.artist.name ||
    a.artist.tags !== b.artist.tags ||
    a.days.length !== b.days.length
  ) {
    return false;
  }
  for (let i = 0; i < a.days.length; i += 1) {
    if (a.days[i] !== b.days[i]) return false;
  }
  return true;
}

const LineupArtistRow = React.memo<LineupArtistRowProps>(
  ({ row, showDays, onPressArtist, onToggleArtistStatus }) => {
    const liveArtist = useArtistById(row.artist.id) ?? row.artist;
    const { thermal } = useAffinityPalette();
    const { days } = row;
    const isMuted = liveArtist.status === 'muted';
    const barColor = getArtistThermalBarColor(liveArtist.status, thermal);
    const [foilKey, setFoilKey] = useState(0);
    const prevStatusRef = useRef(liveArtist.status);

    useEffect(() => {
      if (liveArtist.status === 'idol' && prevStatusRef.current !== 'idol') {
        setFoilKey((k) => k + 1);
      }
      prevStatusRef.current = liveArtist.status;
    }, [liveArtist.status]);

    return (
      <BalatroVoteCard
        entityId={liveArtist.id}
        status={liveArtist.status}
        style={[styles.lineupRowCard, isMuted && styles.lineupRowMuted]}
      >
        <View style={[styles.rowThermalBar, { backgroundColor: barColor }]}>
          <ThermalBarFoil
            triggerKey={foilKey}
            playOnMount={liveArtist.status === 'idol'}
          />
        </View>

        <View style={styles.lineupRowInner}>
          <ArtistPreviewButton artistName={liveArtist.name} size="sm" />

          <Pressable
            onPress={() => onPressArtist(liveArtist.id)}
            style={({ pressed }) => [
              styles.artistCardPressArea,
              pressed && styles.pressed,
            ]}
          >
            <Text style={styles.lineupArtistName} numberOfLines={1}>
              {liveArtist.name}
            </Text>

            {(showDays && days.length > 0) || liveArtist.tags.length > 0 ? (
              <View style={styles.artistMetaRow}>
                {showDays && days.length > 0 && (
                  <Text style={styles.dayInlineTag} numberOfLines={1}>
                    {days.map(formatShortDateKey).join(' · ').toUpperCase()}
                  </Text>
                )}
                {showDays && days.length > 0 && liveArtist.tags.length > 0 && (
                  <Text style={styles.metaSep}>·</Text>
                )}
                {liveArtist.tags.length > 0 && (
                  <Text style={styles.artistTags} numberOfLines={1}>
                    {liveArtist.tags.slice(0, 3).join(' · ')}
                  </Text>
                )}
              </View>
            ) : null}
          </Pressable>

          <RatingControls
            status={liveArtist.status}
            onToggle={(target) => onToggleArtistStatus(liveArtist.id, target)}
            artistName={liveArtist.name}
            variant="icons"
          />
        </View>
      </BalatroVoteCard>
    );
  },
  areLineupRowPropsEqual
);

interface ScoreBreakdownModalProps {
  visible: boolean;
  onClose: () => void;
  eventTitle: string;
  score: number;
  affinityLabel: string;
  affinityColor: string;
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
  affinityLabel,
  affinityColor,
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
                DESGLOSE DE AFINIDAD
              </Text>
              <Text style={styles.modalSubtitle} numberOfLines={2}>
                {eventTitle}
                {activeDayFilter ? ` · ${formatShortDateKey(activeDayFilter)}` : ''}
                {` · ${formatDistanceKm(distanceKm)}`}
                {sourceLabel ? ` · ${sourceLabel}` : ''}
              </Text>
            </View>

            <View
              style={[
                styles.modalScoreBadge,
                { borderColor: affinityColor },
              ]}
            >
              <Text
                style={[styles.modalScoreTier, { color: affinityColor }]}
                numberOfLines={1}
              >
                {affinityLabel}
              </Text>
              <Text style={styles.modalScoreValue} numberOfLines={1}>
                {formatSignedPoints(score)} pts
              </Text>
            </View>

            <Pressable
              onPress={onClose}
              hitSlop={8}
              style={({ pressed }) => [
                styles.modalCloseBtn,
                pressed && styles.pressed,
              ]}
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
                    ? 'Aporte directo de tus votos Obsesión / Me flipa / Me va en el cartel'
                    : 'Sin artistas marcados en Obsesión, Me flipa o Me va'}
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

            {/* 1.5. Artistas similares */}
            {(breakdown.similarPoints ?? 0) > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Artistas similares</Text>
                  <Text style={styles.bkRowDetail}>
                    {breakdown.similarMatchedArtists &&
                    breakdown.similarMatchedArtists.length > 0
                      ? `${
                          breakdown.similarDegree === 2
                            ? 'Escena afín con '
                            : 'Similar a '
                        }${breakdown.similarMatchedArtists
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Coincidencia con artistas similares a tus favoritos'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsPositive]}>
                  {formatSignedPoints(breakdown.similarPoints ?? 0)}
                </Text>
              </View>
            )}

            {(breakdown.similarNegativePoints ?? 0) < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Similitud con descartes</Text>
                  <Text style={styles.bkRowDetailNeg}>
                    {breakdown.similarMutedArtists &&
                    breakdown.similarMutedArtists.length > 0
                      ? `Muy similar a ${breakdown.similarMutedArtists
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Coincidencia con varios artistas descartados'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(breakdown.similarNegativePoints ?? 0)}
                </Text>
              </View>
            )}

            {/* 2. Afinidad por géneros */}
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
                        : ` (${Math.round(
                            breakdown.ambientDistanceFactor * 100
                          )}% por distancia)`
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

            {/* 3. Escena cercana */}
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

            {/* 4. Historial en directo */}
            {breakdown.intentBonusPoints > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Historial en directo</Text>
                  <Text style={styles.bkRowDetail}>
                    Bonus por conciertos marcados como VOY / FUI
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
                      ? `Fuiste en ${breakdown.attendedFestivalYears
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Ya fuiste a una edición anterior'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsWarm]}>
                  {formatSignedPoints(breakdown.attendedFestivalPoints ?? 0)}
                </Text>
              </View>
            )}

            {/* 5.5. Afinidad por sala */}
            {(breakdown.venueAffinityPoints ?? 0) > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>
                    {breakdown.venueAffinitySource === 'favorite'
                      ? 'Sala favorita'
                      : 'Sala habitual'}
                  </Text>
                  <Text style={styles.bkRowDetail}>
                    {breakdown.venueAffinitySource === 'favorite'
                      ? 'Has marcado esta sala como favorita'
                      : breakdown.venueAffinityCount &&
                        breakdown.venueAffinityCount > 1
                      ? `Has guardado varios planes aquí (${breakdown.venueAffinityCount} eventos)`
                      : 'Ya guardaste otro evento en esta sala'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsPositive]}>
                  {formatSignedPoints(breakdown.venueAffinityPoints ?? 0)}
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

            {/* 7. Esfuerzo de viaje */}
            {breakdown.distancePenaltyPoints < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>
                    {breakdown.travelEffortTier === 1
                      ? 'Escapada cercana'
                      : breakdown.travelEffortTier === 2
                      ? 'Finde fuera'
                      : breakdown.travelEffortTier === 3
                      ? 'Europa (vuelo directo)'
                      : breakdown.travelEffortTier === 4
                      ? 'Viaje complejo / escala'
                      : 'Esfuerzo de viaje'}
                  </Text>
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
                    {breakdown.travelEffortTier === 0
                      ? 'Desplazamiento metropolitano entre semana'
                      : 'Desplazamiento entre semana'}
                  </Text>
                </View>
                <Text style={[styles.bkRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(breakdown.weekdayDistancePenaltyPoints)}
                </Text>
              </View>
            )}

            {/* 9. Viaje descartado */}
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

            {/* 9.5. Preferencia de formato */}
            {(breakdown.formatDelta ?? 0) !== 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Preferencia de formato</Text>
                  <Text style={styles.bkRowDetail}>
                    {(breakdown.formatDelta ?? 0) > 0
                      ? 'Ajuste positivo para sesiones de club'
                      : 'Ajuste por priorizar conciertos y festivales'}
                  </Text>
                </View>
                <Text
                  style={[
                    styles.bkRowPts,
                    (breakdown.formatDelta ?? 0) > 0
                      ? styles.ptsPositive
                      : styles.ptsNegative,
                  ]}
                >
                  {formatSignedPoints(breakdown.formatDelta ?? 0)}
                </Text>
              </View>
            )}

            {/* 10. Aporte por artista */}
            {isMultiArtist && contributingArtists.length > 0 && (
              <View style={styles.bkArtistsBlock}>
                <Text style={styles.bkSectionLabel}>
                  APORTE DEL CARTEL ({contributingArtists.length})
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
                        {c.artist.status === 'idol'
                          ? 'Obsesión'
                          : c.artist.status === 'love'
                          ? 'Me flipa'
                          : c.artist.status === 'like'
                          ? 'Me va'
                          : c.artist.status === 'muted'
                          ? 'OFF'
                          : c.positiveTagPoints > 0
                          ? 'Géneros afines'
                          : (c.coBillingPoints ?? 0) > 0
                          ? 'Escena cercana'
                          : c.negativeTagPoints < 0
                          ? 'Estilo penalizado'
                          : 'Neutro'}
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
              <Text style={styles.bkTotalLabel}>TOTAL DEL EVENTO</Text>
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
  const { toggleArtistStatus, toggleEventIntent } = useAppActions();
  const audioPlayerActive = useIsAudioPreviewActive();
  const isFaderDragging = useSignalFaderDragging();
  const selectorInput = useScoringSelectorInput();
  const deferredSelectorInput = useDeferredValue(selectorInput);
  const todayKey = useTodayDateKey();

  const event =
    useEventById(route.params.eventId) ??
    selectorInput.eventsById[route.params.eventId];
  const venue = event
    ? deferredSelectorInput.venuesById[event.venueId]
    : undefined;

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
    const merged = Array.from(
      new Set([...eventDateKeys, ...distinctEntryDays])
    ).sort((a, b) => a.localeCompare(b));
    return merged.filter((d) => distinctEntryDays.includes(d));
  }, [event]);

  const [selectedDay, setSelectedDay] = useState<string | null>(() => {
    if (route.params.forDay && dayTabs.includes(route.params.forDay)) {
      return route.params.forDay;
    }
    return null;
  });
  const [scoreModalVisible, setScoreModalVisible] = useState(false);
  const scrollY = useRef(new Animated.Value(0)).current;
  const handleScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollY } } }],
        { useNativeDriver: USE_NATIVE_DRIVER }
      ),
    [scrollY]
  );

  useEffect(() => {
    setSelectedDay(
      route.params.forDay && dayTabs.includes(route.params.forDay)
        ? route.params.forDay
        : null
    );
    setScoreModalVisible(false);
    scrollY.setValue(0);
  }, [route.params.eventId, route.params.forDay, dayTabs, scrollY]);

  const activeDayFilter =
    selectedDay && dayTabs.includes(selectedDay) ? selectedDay : null;

  const handleShareEvent = useCallback(() => {
    if (!event || !venue) return;
    const detailArtists = event.lineup
      .map((entry) => selectorInput.artistsById[entry.artistId])
      .filter((a): a is Artist => Boolean(a));
    void shareEvent({
      event,
      venue,
      primaryArtist: detailArtists[0],
      lineupArtists: detailArtists,
      forDay: activeDayFilter ?? undefined,
    });
  }, [event, venue, selectorInput.artistsById, activeDayFilter]);

  const scored = useMemo(
    () =>
      event
        ? selectScoredEventById(deferredSelectorInput, event.id, {
            forDay: activeDayFilter ?? undefined,
          })
        : null,
    [deferredSelectorInput, event?.id, activeDayFilter]
  );

  const [imageError, setImageError] = useState(false);
  const palette = useAffinityPalette();
  const [fallbackImageError, setFallbackImageError] = useState(false);
  const [barFoilKey, setBarFoilKey] = useState(0);
  const [voyChipKey, setVoyChipKey] = useState(0);
  const [scoreDeltaChip, setScoreDeltaChip] = useState<{
    key: number;
    label: string;
    color: string;
  }>({ key: 0, label: '', color: palette.thermal.warm.solid });
  const scoreBadgeScale = useRef(new Animated.Value(1)).current;
  const prevIntentRef = useRef(event?.intent);
  const prevScoreRef = useRef<{ eventId?: string; score?: number }>({
    eventId: event?.id,
    score: scored?.score,
  });

  useEffect(() => {
    setImageError(false);
    setFallbackImageError(false);
  }, [event?.id, event?.imageUrl]);

  useEffect(() => {
    const intent = event?.intent;
    if (
      (intent === 'interested' || intent === 'attended') &&
      prevIntentRef.current !== intent
    ) {
      setVoyChipKey((k) => k + 1);
    }
    prevIntentRef.current = intent;
  }, [event?.intent]);

  // Tactile pulse on affinity label badge when rating artists changes event affinity
  useEffect(() => {
    const nextScore = scored?.score;
    const prev = prevScoreRef.current;
    prevScoreRef.current = { eventId: event?.id, score: nextScore };

    if (
      prev.eventId !== event?.id ||
      typeof prev.score !== 'number' ||
      typeof nextScore !== 'number' ||
      nextScore === prev.score
    ) {
      return;
    }

    const delta = nextScore - prev.score;
    const isIncrease = delta > 0;
    const nextAffinity = palette.getEventAffinityMeta(nextScore);

    if (isIncrease) {
      setScoreDeltaChip((c) => ({
        key: c.key + 1,
        label: `+${delta}`,
        color: nextAffinity.textColor,
      }));
      if (nextAffinity.level === 'peak') {
        setBarFoilKey((k) => k + 1);
      }
    }

    scoreBadgeScale.stopAnimation();
    Animated.sequence([
      Animated.timing(scoreBadgeScale, {
        toValue: isIncrease ? 1.09 : 0.94,
        duration: 75,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.spring(scoreBadgeScale, {
        toValue: 1,
        friction: 5,
        tension: 270,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]).start();
  }, [event?.id, scored?.score, scoreBadgeScale]);

  const frozenLineupOrderRef = useRef<{ key: string; ids: string[] } | null>(
    null
  );
  const lineupOrderKey = `${event?.id ?? ''}::${activeDayFilter ?? ALL_DAYS_KEY}`;

  const isUnannounced = Boolean(
    scored?.lineupUnannounced ||
      (event &&
        isUnannouncedLineupEvent(event, deferredSelectorInput.artistsById))
  );

  const lineupRows = useMemo<ResolvedLineupRow[]>(() => {
    if (!event || isUnannounced) return [];
    const entries = activeDayFilter
      ? event.lineup.filter((e) => e.day === activeDayFilter)
      : event.lineup;

    const contribByArtist = new Map(
      (scored?.breakdown.artistContributions ?? []).map((c) => [c.artist.id, c])
    );

    const byArtistId = new Map<string, ResolvedLineupRow>();

    for (const entry of entries) {
      const artist = deferredSelectorInput.artistsById[entry.artistId];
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
  }, [
    event,
    isUnannounced,
    activeDayFilter,
    lineupOrderKey,
    deferredSelectorInput.artistsById,
    scored,
  ]);

  const soloArtistCandidate =
    !isUnannounced && lineupRows.length === 1 ? lineupRows[0].artist : null;
  const liveSoloArtist = useArtistById(soloArtistCandidate?.id ?? '');
  const soloArtist = liveSoloArtist ?? soloArtistCandidate;
  const isSoloArtist = Boolean(soloArtist && event?.kind !== 'festival');
  const isMultiArtist = !isSoloArtist && !isUnannounced && lineupRows.length > 0;

  const prevSoloStatusRef = useRef(soloArtist?.status);
  useEffect(() => {
    if (
      soloArtist &&
      soloArtist.status === 'idol' &&
      prevSoloStatusRef.current !== 'idol'
    ) {
      setBarFoilKey((k) => k + 1);
    }
    prevSoloStatusRef.current = soloArtist?.status;
  }, [soloArtist]);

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

  const showRowDays = !activeDayFilter && dayTabs.length > 0;
  const renderLineupRow = useCallback(
    ({ item }: { item: ResolvedLineupRow }) => (
      <View style={styles.lineupItemWrap}>
        <LineupArtistRow
          row={item}
          showDays={showRowDays}
          onPressArtist={handleOpenArtist}
          onToggleArtistStatus={toggleArtistStatus}
        />
      </View>
    ),
    [showRowDays, handleOpenArtist, toggleArtistStatus]
  );

  const dayUnderlineTabs = useMemo<UnderlineTabItem<string>[]>(() => {
    if (dayTabs.length === 0) return [];
    return [
      { key: ALL_DAYS_KEY, label: 'TODOS' },
      ...dayTabs.map((dayKey, index) => ({
        key: dayKey,
        label: `DÍA ${index + 1} · ${formatShortDateKey(dayKey)}`,
      })),
    ];
  }, [dayTabs]);

  const handleChangeDayTab = useCallback((key: string) => {
    setSelectedDay(key === ALL_DAYS_KEY ? null : key);
  }, []);

  if (!event || !venue) {
    return (
      <View style={styles.container}>
        <DetailImmersiveHeader
          variant="photo"
          onBack={() => navigation.goBack()}
          fallbackTag="EVENTO"
        />
        <View style={styles.missing}>
          <Text style={styles.missingText}>Evento no encontrado.</Text>
        </View>
      </View>
    );
  }

  const distanceKm =
    scored?.distanceKm ?? haversineDistanceKm(selectorInput.homeLocation, venue);
  const score = scored?.score;
  const breakdown = scored?.breakdown;
  const sourceLabel = getSourceLabel(event.source);
  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const isPast = Boolean(endDateKey && endDateKey < todayKey);
  const eventYear =
    event.editionYear ?? Number.parseInt(startDateKey.slice(0, 4), 10);
  const isMultiDay = Boolean(event.endsAt && endDateKey > startDateKey);
  const dateLabel = isMultiDay
    ? formatFestivalDates(startDateKey, endDateKey)
    : isPast
    ? formatFestivalDates(startDateKey, startDateKey)
    : formatEventDate(event.startsAt);

  const ticketInfo = parseTicketInfo(event.priceLabel, event.soldOut);
  const hasTicketUrl = Boolean(isDirectTicketUrl(event.url) && event.url);

  const baseAffinity =
    typeof score === 'number'
      ? palette.getEventAffinityMeta(score)
      : palette.affinityTiers.neutral;
  const isSoloIdol = Boolean(isSoloArtist && soloArtist?.status === 'idol');
  const affinity =
    !isPast && isSoloIdol ? palette.affinityTiers.peak : baseAffinity;
  const thermalBarColor = isPast
    ? palette.thermal.neutral.solid
    : isSoloArtist && soloArtist?.status === 'muted'
    ? palette.thermal.discard.solid
    : affinity.barColor;

  const cachedSoloPhoto =
    isSoloArtist && soloArtist && !fallbackImageError
      ? getCachedArtistImageUrl(soloArtist.name)
      : null;
  const heroImageUrl =
    event.imageUrl && !imageError ? event.imageUrl : cachedSoloPhoto;

  const isInterested = event.intent === 'interested';
  const isAttended = event.intent === 'attended';

  // At most 1 white-filled CTA button at any time
  const ticketsIsPrimary =
    !isPast && hasTicketUrl && !ticketInfo.soldOut && !isInterested;
  const voyIsPrimary = !isPast && isInterested;

  const soloTags =
    soloArtist && soloArtist.tags.length > 0
      ? soloArtist.tags
      : event.inferredTags ?? [];
  const showEventSubtitleOnSolo = Boolean(
    isSoloArtist &&
      soloArtist &&
      event.title.trim().toLowerCase() !== soloArtist.name.trim().toLowerCase()
  );

  const renderTopBarRight = () => (
    <View style={styles.topBarRight}>
      <Pressable
        onPress={handleShareEvent}
        hitSlop={8}
        style={({ pressed }) => [
          styles.headerShareBtn,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel="Compartir evento"
      >
        <Ionicons name="share-outline" size={17} color={COLORS.textPrimary} />
      </Pressable>

      {typeof score === 'number' && (
        <Animated.View style={{ transform: [{ scale: scoreBadgeScale }] }}>
          <Pressable
            onPress={breakdown ? () => setScoreModalVisible(true) : undefined}
            disabled={!breakdown}
            style={({ pressed }) => [
              styles.affinityBadge,
              { borderColor: affinity.barColor },
              pressed && breakdown && styles.pressed,
            ]}
            accessibilityRole={breakdown ? 'button' : undefined}
            accessibilityLabel={
              breakdown
                ? `Afinidad ${affinity.label}. Ver desglose numérico`
                : `Afinidad ${affinity.label}`
            }
          >
            <Text
              style={[styles.affinityBadgeText, { color: affinity.textColor }]}
              numberOfLines={1}
            >
              {affinity.label}
            </Text>
            {breakdown && (
              <Ionicons
                name="information-circle-outline"
                size={14}
                color={affinity.textColor}
              />
            )}
          </Pressable>

          <FloatingScoreChip
            triggerKey={scoreDeltaChip.key}
            label={scoreDeltaChip.label}
            color={scoreDeltaChip.color}
            tiltDeg={4}
            style={styles.scoreDeltaChip}
          />
        </Animated.View>
      )}
    </View>
  );

  const eventKindLabel =
    event.kind === 'festival'
      ? 'FESTIVAL'
      : event.kind === 'club'
      ? 'SESIÓN CLUB'
      : 'CONCIERTO';
  const kickerDatePart =
    isPast && !Number.isNaN(eventYear) && !dateLabel.includes(String(eventYear))
      ? `${dateLabel.toUpperCase()} · ${eventYear}`
      : dateLabel.toUpperCase();
  const inlineKickerPrice =
    !isPast && !hasTicketUrl && (ticketInfo.label || ticketInfo.soldOut)
      ? ticketInfo.soldOut
        ? 'AGOTADAS'
        : ticketInfo.label!.toUpperCase()
      : null;
  const eventKicker = [
    isPast ? 'EVENTO PASADO' : eventKindLabel,
    kickerDatePart,
    inlineKickerPrice,
  ]
    .filter(Boolean)
    .join(' · ');

  const ticketBtnLabel = ticketInfo.soldOut
    ? 'AGOTADAS'
    : ticketInfo.label
    ? `ENTRADAS · ${ticketInfo.label.toUpperCase()}`
    : 'ENTRADAS';

  const listBottomPadding =
    SPACING.xl +
    (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  const scrolledHeaderTitle =
    isSoloArtist && soloArtist ? soloArtist.name : event.title;
  const hasBottomListSection = isMultiArtist || isUnannounced || dayUnderlineTabs.length > 0;

  const detailHeader = (
    <View>
      {/* Hero superior unificado 252px (scrollea con el contenido bajo la barra flotante) */}
      <DetailImmersiveHeader
        variant="photo"
        hideTopControls
        imageUrl={heroImageUrl}
        imagePosition={
          event.imageUrl && !imageError ? 'center' : 'top'
        }
        imageAspectHint={
          event.imageUrl && !imageError ? 'landscape' : 'square'
        }
        onImageError={() => {
          if (event.imageUrl && !imageError) {
            setImageError(true);
          } else {
            setFallbackImageError(true);
          }
        }}
        fallbackVariant="event"
        fallbackSeed={event.id}
        fallbackTag={`${venue.city} · ${formatShortDateKey(startDateKey)}`}
      />

      {/* Bloque principal (info + acciones + tabs de días en festivales) */}
      <View
        style={[
          styles.fixedHeader,
          hasBottomListSection && styles.fixedHeaderWithList,
        ]}
      >
        <View style={styles.mainInfoRow}>
          <View
            style={[styles.mainThermalBar, { backgroundColor: thermalBarColor }]}
          >
            <ThermalBarFoil
              triggerKey={barFoilKey}
              playOnMount={!isPast && affinity.level === 'peak'}
            />
          </View>

          <View style={styles.mainInfoContent}>
            <Text style={styles.entityKicker} numberOfLines={1}>
              {eventKicker}
            </Text>

            {isSoloArtist && soloArtist ? (
              /* Mono-artista: Play + Nombre + RatingControls integrados sin duplicar tarjeta debajo */
              <BalatroVoteCard
                entityId={soloArtist.id}
                status={soloArtist.status}
                style={styles.soloHeaderBlock}
              >
                <View style={styles.soloIdentityRow}>
                  <ArtistPreviewButton artistName={soloArtist.name} size="md" />

                  <Pressable
                    onPress={() => handleOpenArtist(soloArtist.id)}
                    style={({ pressed }) => [
                      styles.soloTitlePress,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityLabel={`Abrir ficha de ${soloArtist.name}`}
                  >
                    <View style={styles.soloTitleNameRow}>
                      <Text style={styles.heroTitle} numberOfLines={2}>
                        {soloArtist.name}
                      </Text>
                      <Ionicons
                        name="chevron-forward"
                        size={16}
                        color={COLORS.textMuted}
                        style={styles.soloChevron}
                      />
                    </View>
                  </Pressable>

                  <RatingControls
                    status={soloArtist.status}
                    onToggle={(target) =>
                      toggleArtistStatus(soloArtist.id, target)
                    }
                    artistName={soloArtist.name}
                    variant="icons"
                  />
                </View>

                {showEventSubtitleOnSolo && (
                  <Text style={styles.soloEventSubtitle} numberOfLines={1}>
                    {event.title}
                  </Text>
                )}

                {soloTags.length > 0 && (
                  <Text style={styles.soloTagsLine} numberOfLines={1}>
                    {soloTags.slice(0, 4).join(' · ')}
                  </Text>
                )}

                {soloArtist.similarArtists &&
                  soloArtist.similarArtists.length > 0 && (
                    <Text style={styles.soloSimilarLine} numberOfLines={1}>
                      ≈ {soloArtist.similarArtists.slice(0, 4).join(' · ')}
                    </Text>
                  )}
              </BalatroVoteCard>
            ) : (
              /* Festival / multi-artista / sin confirmar */
              <Text style={styles.heroTitle} numberOfLines={2}>
                {event.title}
              </Text>
            )}

            {/* Fila única clicable a la sala: Sala · Ciudad · Distancia > */}
            <Pressable
              onPress={() =>
                navigation.navigate('VenueDetail', { venueId: venue.id })
              }
              style={({ pressed }) => [
                styles.venueMetaBlock,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Abrir sala ${venue.name}`}
            >
              <View style={styles.metaLine}>
                <Ionicons
                  name="location-outline"
                  size={14}
                  color={COLORS.textMuted}
                />
                <Text style={styles.metaVenueText} numberOfLines={1}>
                  {venue.name} · {venue.city}
                  {venue.country && venue.country !== 'España'
                    ? `, ${venue.country}`
                    : ''}
                </Text>
                <Text style={styles.metaDistance}>
                  {formatDistanceKm(distanceKm)}
                </Text>
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={COLORS.textMuted}
                />
              </View>
            </Pressable>

            {/* Botones de acción en monocromo industrial (máximo 1 botón relleno blanco) */}
            {isPast ? (
              <View style={styles.actionsRow}>
                <Pressable
                  onPress={() => toggleEventIntent(event.id, 'attended')}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    isAttended ? styles.actionBtnFilled : styles.actionBtnOutline,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isAttended }}
                >
                  <FloatingScoreChip
                    triggerKey={voyChipKey}
                    label="FUI"
                    color={COLORS.accent}
                    tiltDeg={4}
                    style={styles.detailFloatingChip}
                  />
                  {isAttended && (
                    <Ionicons
                      name="checkmark"
                      size={15}
                      color={COLORS.onAccent}
                    />
                  )}
                  <Text
                    style={[
                      styles.actionBtnText,
                      isAttended
                        ? styles.actionBtnTextFilled
                        : styles.actionBtnTextOutline,
                    ]}
                    numberOfLines={1}
                  >
                    {isAttended ? 'FUI' : 'MARCAR FUI'}
                  </Text>
                </Pressable>
              </View>
            ) : (
              <View style={styles.actionsRow}>
                <Pressable
                  onPress={() => toggleEventIntent(event.id, 'interested')}
                  style={({ pressed }) => [
                    styles.actionBtn,
                    voyIsPrimary
                      ? styles.actionBtnFilled
                      : styles.actionBtnOutline,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isInterested }}
                >
                  <FloatingScoreChip
                    triggerKey={voyChipKey}
                    label="VOY"
                    color={COLORS.accent}
                    tiltDeg={-4}
                    style={styles.detailFloatingChip}
                  />
                  {isInterested && (
                    <Ionicons
                      name="checkmark"
                      size={15}
                      color={COLORS.onAccent}
                    />
                  )}
                  <Text
                    style={[
                      styles.actionBtnText,
                      voyIsPrimary
                        ? styles.actionBtnTextFilled
                        : styles.actionBtnTextOutline,
                    ]}
                    numberOfLines={1}
                  >
                    VOY
                  </Text>
                </Pressable>

                {hasTicketUrl && (
                  <Pressable
                    onPress={() => {
                      void openExternalUrl(event.url!);
                    }}
                    style={({ pressed }) => [
                      styles.actionBtn,
                      ticketsIsPrimary
                        ? styles.actionBtnFilled
                        : styles.actionBtnOutline,
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="link"
                    accessibilityLabel={
                      ticketInfo.soldOut
                        ? 'Entradas agotadas, ver información'
                        : 'Abrir entradas oficiales'
                    }
                  >
                    <Ionicons
                      name="open-outline"
                      size={14}
                      color={
                        ticketsIsPrimary ? COLORS.onAccent : COLORS.textPrimary
                      }
                    />
                    <Text
                      style={[
                        styles.actionBtnText,
                        ticketsIsPrimary
                          ? styles.actionBtnTextFilled
                          : styles.actionBtnTextOutline,
                      ]}
                      numberOfLines={1}
                    >
                      {ticketBtnLabel}
                    </Text>
                  </Pressable>
                )}
              </View>
            )}
          </View>
        </View>

        {/* UnderlineTabs de días (en festivales multi-día con cartel por día) */}
        {dayUnderlineTabs.length > 0 && (
          <UnderlineTabs
            tabs={dayUnderlineTabs}
            activeKey={activeDayFilter ?? ALL_DAYS_KEY}
            onChange={handleChangeDayTab}
            scrollable={dayUnderlineTabs.length >= 3}
          />
        )}

        {isMultiArtist && (
          <View style={styles.sectionHeaderBar}>
            <Text style={styles.sectionHeaderText}>
              CARTEL · {lineupRows.length}{' '}
              {lineupRows.length === 1 ? 'ARTISTA' : 'ARTISTAS'}
            </Text>
          </View>
        )}
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <DetailFloatingTopBar
        onBack={() => navigation.goBack()}
        rightSlot={renderTopBarRight()}
        scrollY={scrollY}
        scrolledTitle={scrolledHeaderTitle}
      />

      {isSoloArtist && soloArtist ? (
        <Animated.ScrollView
          style={styles.bodyScroll}
          contentContainerStyle={{ paddingBottom: listBottomPadding }}
          showsVerticalScrollIndicator={false}
          scrollEnabled={!isFaderDragging}
          onScroll={handleScroll}
          scrollEventThrottle={16}
        >
          {detailHeader}
        </Animated.ScrollView>
      ) : (
        <Animated.FlatList
          style={styles.bodyScroll}
          contentContainerStyle={[
            styles.lineupContent,
            { paddingBottom: listBottomPadding },
          ]}
          ListHeaderComponent={detailHeader}
          data={lineupRows}
          keyExtractor={keyExtractor}
          renderItem={renderLineupRow}
          scrollEnabled={!isFaderDragging}
          onScroll={handleScroll}
          scrollEventThrottle={16}
          ListEmptyComponent={
            isUnannounced ? (
              <View style={styles.lineupItemWrap}>
                <View style={styles.unannouncedCard}>
                  <Ionicons
                    name="time-outline"
                    size={22}
                    color={COLORS.textSecondary}
                  />
                  <Text style={styles.unannouncedTitle}>
                    CARTEL TODAVÍA SIN CONFIRMAR
                  </Text>
                  <Text style={styles.unannouncedBody}>
                    Aún no hay artistas anunciados para esta edición. Marca VOY
                    para seguirlo; en cuanto salgan confirmaciones aparecerán
                    aquí.
                  </Text>
                  {(() => {
                    const sceneTags = getUnannouncedEventTags(
                      event,
                      deferredSelectorInput.artistsById
                    );
                    if (sceneTags.length === 0) return null;
                    return (
                      <Text style={styles.unannouncedTagsText}>
                        {sceneTags.slice(0, 5).join(' · ')}
                      </Text>
                    );
                  })()}
                </View>
              </View>
            ) : undefined
          }
          initialNumToRender={10}
          maxToRenderPerBatch={8}
          windowSize={5}
          removeClippedSubviews
        />
      )}

      {typeof score === 'number' && breakdown && (
        <ScoreBreakdownModal
          visible={scoreModalVisible}
          onClose={() => setScoreModalVisible(false)}
          eventTitle={event.title}
          score={score}
          affinityLabel={affinity.label}
          affinityColor={affinity.textColor}
          breakdown={breakdown}
          distanceKm={distanceKm}
          sourceLabel={sourceLabel}
          activeDayFilter={activeDayFilter}
          isMultiArtist={isMultiArtist}
          bottomInset={insets.bottom}
          onPressArtist={handleOpenArtist}
        />
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  missing: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.background,
  },
  missingText: {
    color: COLORS.textMuted,
    fontSize: 14,
  },
  topBarRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  headerShareBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(6, 6, 8, 0.78)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  affinityBadge: {
    height: 34,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(6, 6, 8, 0.86)',
    borderWidth: 1,
  },
  affinityBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14,
    lineHeight: 17,
    letterSpacing: 0.9,
  },
  scoreDeltaChip: {
    top: 34,
    right: 0,
  },
  fixedHeader: {
    backgroundColor: COLORS.background,
  },
  fixedHeaderWithList: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    marginBottom: 14,
  },
  mainInfoRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  mainThermalBar: {
    width: LAYOUT.thermalBarWidth,
    overflow: 'hidden',
  },
  mainInfoContent: {
    flex: 1,
    paddingHorizontal: SPACING.md,
    paddingTop: 2,
    paddingBottom: SPACING.md,
    gap: 10,
  },
  entityKicker: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12.5,
    lineHeight: 15,
    letterSpacing: 1.3,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  heroTitle: {
    ...TYPOGRAPHY.heroTitle,
    fontSize: 29,
    lineHeight: 32,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  soloHeaderBlock: {
    gap: 5,
  },
  soloIdentityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  soloTitlePress: {
    flex: 1,
    minWidth: 0,
  },
  soloTitleNameRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  soloChevron: {
    marginTop: 2,
    flexShrink: 0,
  },
  soloEventSubtitle: {
    fontSize: 14,
    color: COLORS.textSecondary,
  },
  soloTagsLine: {
    fontSize: 13.5,
    color: COLORS.textMuted,
  },
  soloSimilarLine: {
    fontSize: 13.5,
    color: COLORS.textMuted,
  },
  venueMetaBlock: {
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 12,
    paddingVertical: 11,
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  metaVenueText: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  metaDistance: {
    fontSize: 13,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  actionsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  actionBtn: {
    flex: 1,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
  },
  actionBtnFilled: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  actionBtnOutline: {
    backgroundColor: COLORS.surface,
    borderColor: COLORS.borderStrong,
  },
  actionBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14.5,
    lineHeight: 18,
    letterSpacing: 1.0,
  },
  actionBtnTextFilled: {
    color: COLORS.onAccent,
  },
  actionBtnTextOutline: {
    color: COLORS.textPrimary,
  },
  detailFloatingChip: {
    top: -10,
    right: 12,
  },
  sectionHeaderBar: {
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  sectionHeaderText: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12,
    letterSpacing: 1.0,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  bodyScroll: {
    flex: 1,
  },
  lineupContent: {
    gap: 11,
  },
  lineupItemWrap: {
    paddingHorizontal: SPACING.md,
  },
  lineupRowCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  lineupRowMuted: {
    opacity: 0.45,
  },
  rowThermalBar: {
    width: LAYOUT.thermalBarWidth,
    overflow: 'hidden',
  },
  lineupRowInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 12,
    gap: 11,
  },
  artistCardPressArea: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  lineupArtistName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 20,
    lineHeight: 23,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  artistMetaRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  dayInlineTag: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 12,
    letterSpacing: 0.5,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  metaSep: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  artistTags: {
    flex: 1,
    fontSize: 13,
    color: COLORS.textMuted,
  },
  unannouncedCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    alignItems: 'center',
    gap: 8,
    marginTop: SPACING.xs,
  },
  unannouncedTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
    textAlign: 'center',
  },
  unannouncedBody: {
    fontSize: 13,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 19,
  },
  unannouncedTagsText: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  // Score breakdown modal
  modalBackdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0, 0, 0, 0.76)',
  },
  modalScrim: {
    flex: 1,
  },
  modalSheet: {
    backgroundColor: COLORS.surfaceElevated,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderStrong,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    maxHeight: '80%',
  },
  modalHandle: {
    width: 34,
    height: 3,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.borderStrong,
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
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  modalSubtitle: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  modalScoreBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    backgroundColor: COLORS.background,
    alignItems: 'flex-end',
  },
  modalScoreTier: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11,
    letterSpacing: 0.8,
  },
  modalScoreValue: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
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
    color: COLORS.textPrimary,
  },
  bkRowDetail: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
    lineHeight: 16,
  },
  bkRowDetailNeg: {
    fontSize: 11.5,
    color: COLORS.discardFeedback,
    lineHeight: 16,
  },
  bkRowPts: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  ptsPositive: {
    color: COLORS.textPrimary,
  },
  ptsWarm: {
    color: COLORS.textPrimary,
  },
  ptsNegative: {
    color: COLORS.discardFeedback,
  },
  bkArtistsBlock: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    gap: 6,
  },
  bkSectionLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 11.5,
    letterSpacing: 0.9,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  bkArtistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.surface,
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
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15,
    color: COLORS.textPrimary,
  },
  bkArtistMeta: {
    fontSize: 11,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  bkTotalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: COLORS.borderStrong,
    paddingTop: 10,
    marginTop: 2,
  },
  bkTotalLabel: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.9,
    color: COLORS.textSecondary,
  },
  bkTotalValue: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  pressed: {
    opacity: 0.72,
  },
});
