import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { Image } from 'expo-image';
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
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  FlatList,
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
import { ArtistStatusBar } from '../components/ArtistStatusBar';
import {
  CardFoilSheen,
  FlickerFlame,
  FloatingScoreChip,
  MicroSparkBurst,
  PopScale,
} from '../components/GamificationEffects';
import type { RootStackParamList } from '../navigation/navigationService';
import {
  getEventDateKeys,
  haversineDistanceKm,
  heatIntensityToColor,
  isFlameHeatIntensity,
  normalizeHeatIntensity,
} from '../scoring';
import {
  useAppActions,
  useArtistById,
  useEventById,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import { selectScoredEventById } from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  RADIUS,
  SPACING,
} from '../theme';
import type {
  Artist,
  ArtistStatus,
  EventLineupEntry,
  EventSource,
  ScoreBreakdown,
} from '../types';
import { openExternalUrl } from '../utils/deepLinks';
import { shareEvent } from '../utils/shareEvent';
import {
  formatDistanceKm,
  formatEventDate,
  formatFestivalDates,
  formatShortDateKey,
  isDirectTicketUrl,
  parseTicketInfo,
} from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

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
  return 5; // muted last so user can still review & unmute
}

interface LineupArtistCardProps {
  row: ResolvedLineupRow;
  showDays: boolean;
  showRoleBadge: boolean;
  onPressArtist: (artistId: string) => void;
  onChangeStatus: (artistId: string, status: ArtistStatus) => void;
}

function areLineupCardPropsEqual(
  prev: Readonly<LineupArtistCardProps>,
  next: Readonly<LineupArtistCardProps>
): boolean {
  if (
    prev.showDays !== next.showDays ||
    prev.showRoleBadge !== next.showRoleBadge ||
    prev.onPressArtist !== next.onPressArtist ||
    prev.onChangeStatus !== next.onChangeStatus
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
    a.role !== b.role ||
    a.contributionPoints !== b.contributionPoints ||
    a.days.length !== b.days.length
  ) {
    return false;
  }
  for (let i = 0; i < a.days.length; i += 1) {
    if (a.days[i] !== b.days[i]) return false;
  }
  return true;
}

const LineupArtistCard = React.memo<LineupArtistCardProps>(
  ({ row, showDays, showRoleBadge, onPressArtist, onChangeStatus }) => {
    const liveArtist = useArtistById(row.artist.id) ?? row.artist;
    const { role, days, contributionPoints } = row;
    const isMuted = liveArtist.status === 'muted';

    const cardScale = useRef(new Animated.Value(1)).current;
    const cardTilt = useRef(new Animated.Value(0)).current;
    const [sheenState, setSheenState] = useState<{ key: number; color: string }>({
      key: 0,
      color: COLORS.like,
    });
    const [chipPopup, setChipPopup] = useState<{
      key: number;
      label: string;
      color: string;
      tiltDeg: number;
    }>({ key: 0, label: '', color: COLORS.like, tiltDeg: -4 });
    const prevStatusRef = useRef<{ artistId: string; status: ArtistStatus }>({
      artistId: liveArtist.id,
      status: liveArtist.status,
    });

    useEffect(() => {
      const prev = prevStatusRef.current;
      prevStatusRef.current = {
        artistId: liveArtist.id,
        status: liveArtist.status,
      };
      if (prev.artistId !== liveArtist.id) {
        cardScale.stopAnimation();
        cardTilt.stopAnimation();
        cardScale.setValue(1);
        cardTilt.setValue(0);
        return;
      }

      let popup: { label: string; color: string; tiltDeg: number; boost: number } | null =
        null;
      if (liveArtist.status === 'idol' && prev.status !== 'idol') {
        popup = { label: '⭐ +215', color: COLORS.idol, tiltDeg: 6, boost: 1.04 };
      } else if (liveArtist.status === 'love' && prev.status !== 'love') {
        popup = { label: '❤️ +100', color: COLORS.love, tiltDeg: 6, boost: 1.032 };
      } else if (liveArtist.status === 'like' && prev.status !== 'like') {
        popup = { label: '👍 +55', color: COLORS.like, tiltDeg: -4, boost: 1.022 };
      }

      if (!popup) return;

      const tiltDir = popup.tiltDeg >= 0 ? 1 : -1;
      setSheenState((s) => ({ key: s.key + 1, color: popup!.color }));
      setChipPopup((c) => ({
        key: c.key + 1,
        label: popup!.label,
        color: popup!.color,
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
    }, [liveArtist.id, liveArtist.status, cardScale, cardTilt]);

    const cardRotate = cardTilt.interpolate({
      inputRange: [-1, 1],
      outputRange: ['-1.4deg', '1.4deg'],
    });

    const activeAccentColor =
      liveArtist.status === 'idol'
        ? COLORS.idol
        : liveArtist.status === 'love'
        ? COLORS.love
        : liveArtist.status === 'like'
        ? COLORS.like
        : null;

    return (
      <Animated.View
        style={[
          styles.artistCard,
          activeAccentColor && {
            borderColor: hexToRgba(activeAccentColor, 0.48),
            backgroundColor: hexToRgba(activeAccentColor, 0.06),
          },
          isMuted && styles.artistCardMuted,
          { transform: [{ scale: cardScale }, { rotate: cardRotate }] },
        ]}
      >
        <CardFoilSheen
          enabled={sheenState.key > 0}
          replayKey={sheenState.key}
          tintColor={sheenState.color}
        />
        <FloatingScoreChip
          triggerKey={chipPopup.key}
          label={chipPopup.label}
          color={chipPopup.color}
          tiltDeg={chipPopup.tiltDeg}
        />
        <View style={styles.artistCardTop}>
          <ArtistPreviewButton artistName={liveArtist.name} size="sm" />
          <Pressable
            onPress={() => onPressArtist(liveArtist.id)}
            style={({ pressed }) => [
              styles.artistCardPressArea,
              pressed && styles.pressed,
            ]}
          >
            <View style={styles.artistInfo}>
              <View style={styles.artistNameRow}>
                <Text style={styles.artistName}>{liveArtist.name}</Text>
                {showRoleBadge && role === 'headliner' && (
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

              {liveArtist.tags.length > 0 && (
                <Text style={styles.artistTags} numberOfLines={1}>
                  {liveArtist.tags.slice(0, 4).join(' · ')}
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
              <Ionicons
                name="chevron-forward"
                size={15}
                color={COLORS.textSubtle}
              />
            </View>
          </Pressable>
        </View>

        <ArtistStatusBar
          compact
          status={liveArtist.status}
          onChange={(nextStatus) => onChangeStatus(liveArtist.id, nextStatus)}
        />
      </Animated.View>
    );
  },
  areLineupCardPropsEqual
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
              <Text style={styles.modalSubtitle} numberOfLines={2}>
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
                    ? 'Aporte directo de tus votos ídolo / love / like en el cartel'
                    : 'Sin artistas marcados como ídolo, love o like'}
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

            {/* 1.5. Grafo de artistas similares */}
            {(breakdown.similarPoints ?? 0) > 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>Artistas similares</Text>
                  <Text style={styles.bkRowDetail}>
                    {breakdown.similarMatchedArtists &&
                    breakdown.similarMatchedArtists.length > 0
                      ? `${
                          breakdown.similarDegree === 2
                            ? 'Escena afín (2º grado) con '
                            : 'Similar a '
                        }${breakdown.similarMatchedArtists
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Coincidencia en el grafo de artistas similares'}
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

            {/* 7. Esfuerzo de viaje / Distancia */}
            {breakdown.distancePenaltyPoints < 0 && (
              <View style={styles.bkRow}>
                <View style={styles.bkRowLeft}>
                  <Text style={styles.bkRowTitle}>
                    {breakdown.travelEffortTier === 1
                      ? '🚗 Escapada cercana'
                      : breakdown.travelEffortTier === 2
                      ? '🚆 Finde fuera'
                      : breakdown.travelEffortTier === 3
                      ? '✈️ Europa (vuelo fácil)'
                      : breakdown.travelEffortTier === 4
                      ? '🛫 Viaje complejo / escala'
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

            {/* 9.5. Preferencia de formato (club / conciertos) */}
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
                        {c.artist.status === 'idol'
                          ? 'Ídolo'
                          : c.artist.status === 'love'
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
  const { setArtistStatus, toggleEventIntent } = useAppActions();
  const audioPlayerActive = useIsAudioPreviewActive();
  const selectorInput = useScoringSelectorInput();
  // Defer heavy scoring/lineup breakdown updates while live artist/event hooks paint button taps on frame 0
  const deferredSelectorInput = useDeferredValue(selectorInput);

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

  useEffect(() => {
    setSelectedDay(
      route.params.forDay && dayTabs.includes(route.params.forDay)
        ? route.params.forDay
        : null
    );
    setScoreModalVisible(false);
  }, [route.params.eventId, route.params.forDay, dayTabs]);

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

  useLayoutEffect(() => {
    navigation.setOptions({
      title: event?.title ?? 'Evento',
      headerRight:
        event && venue
          ? () => (
              <Pressable
                onPress={handleShareEvent}
                hitSlop={10}
                style={({ pressed }) => [
                  styles.headerShareBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Compartir evento"
              >
                <Ionicons
                  name="share-outline"
                  size={20}
                  color={COLORS.text}
                />
              </Pressable>
            )
          : undefined,
    });
  }, [navigation, event, venue, handleShareEvent]);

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
  const [scoreModalVisible, setScoreModalVisible] = useState(false);
  const [cuadraBurstKey, setCuadraBurstKey] = useState(0);
  const [heroSheenState, setHeroSheenState] = useState<{
    key: number;
    color: string;
  }>({ key: 0, color: COLORS.going });
  const [scoreDeltaChip, setScoreDeltaChip] = useState<{
    key: number;
    label: string;
    color: string;
  }>({ key: 0, label: '', color: COLORS.like });
  const [flameIgniteKey, setFlameIgniteKey] = useState(0);
  const heroScale = useRef(new Animated.Value(1)).current;
  const heroTilt = useRef(new Animated.Value(0)).current;
  const scoreBoxScale = useRef(new Animated.Value(1)).current;
  const scoreBoxTilt = useRef(new Animated.Value(0)).current;
  const prevIntentRef = useRef(event?.intent);
  const prevScoreRef = useRef<{ eventId?: string; score?: number }>({
    eventId: event?.id,
    score: scored?.score,
  });

  useEffect(() => {
    setImageError(false);
  }, [event?.id, event?.imageUrl]);

  useEffect(() => {
    const intent = event?.intent;
    if (
      (intent === 'interested' || intent === 'attended') &&
      prevIntentRef.current !== intent
    ) {
      setCuadraBurstKey((k) => k + 1);
      setHeroSheenState((s) => ({
        key: s.key + 1,
        color: intent === 'attended' ? COLORS.wouldGo : COLORS.going,
      }));
      setFlameIgniteKey((k) => k + 1);
      heroScale.stopAnimation();
      heroTilt.stopAnimation();
      Animated.sequence([
        Animated.parallel([
          Animated.timing(heroScale, {
            toValue: 1.02,
            duration: 75,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(heroTilt, {
            toValue: -1,
            duration: 75,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
        Animated.parallel([
          Animated.spring(heroScale, {
            toValue: 1,
            friction: 5.5,
            tension: 250,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.spring(heroTilt, {
            toValue: 0,
            friction: 5.5,
            tension: 240,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
      ]).start();
    }
    prevIntentRef.current = intent;
  }, [event?.intent, heroScale, heroTilt]);

  // Balatro punch on scoreBox & heroCard whenever the event score changes (e.g. rating an artist inside the lineup)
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
    const nextHeatColor =
      nextScore > 0
        ? heatIntensityToColor(
            normalizeHeatIntensity(nextScore, selectorInput.scoringWeights),
            true
          )
        : COLORS.muted;

    if (isIncrease) {
      setScoreDeltaChip((c) => ({
        key: c.key + 1,
        label: `+${delta}`,
        color: nextScore >= 85 ? nextHeatColor : COLORS.like,
      }));
      setHeroSheenState((s) => ({ key: s.key + 1, color: nextHeatColor }));
      setFlameIgniteKey((k) => k + 1);
    }

    scoreBoxScale.stopAnimation();
    scoreBoxTilt.stopAnimation();
    Animated.sequence([
      Animated.parallel([
        Animated.timing(scoreBoxScale, {
          toValue: isIncrease ? 1.16 : 0.92,
          duration: 80,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(scoreBoxTilt, {
          toValue: isIncrease ? 1 : -1,
          duration: 80,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
      Animated.parallel([
        Animated.spring(scoreBoxScale, {
          toValue: 1,
          friction: 4.8,
          tension: 280,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(scoreBoxTilt, {
          toValue: 0,
          friction: 5,
          tension: 250,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    ]).start();
  }, [event?.id, scored?.score, scoreBoxScale, scoreBoxTilt]);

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
  }, [event, activeDayFilter, lineupOrderKey, deferredSelectorInput.artistsById, scored]);

  const counts = useMemo(() => {
    let idol = 0;
    let love = 0;
    let like = 0;
    let muted = 0;
    for (const row of lineupRows) {
      if (row.artist.status === 'idol') idol += 1;
      else if (row.artist.status === 'love') love += 1;
      else if (row.artist.status === 'like') like += 1;
      else if (row.artist.status === 'muted') muted += 1;
    }
    return { idol, love, like, muted };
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

  const isMultiArtist = lineupRows.length > 1;
  const showRowDays = !activeDayFilter && dayTabs.length > 0;
  const renderLineupRow = useCallback(
    ({ item }: { item: ResolvedLineupRow }) => (
      <LineupArtistCard
        row={item}
        showDays={showRowDays}
        showRoleBadge={isMultiArtist}
        onPressArtist={handleOpenArtist}
        onChangeStatus={setArtistStatus}
      />
    ),
    [showRowDays, isMultiArtist, handleOpenArtist, setArtistStatus]
  );

  if (!event || !venue) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Evento no encontrado.</Text>
      </View>
    );
  }

  const distanceKm =
    scored?.distanceKm ?? haversineDistanceKm(selectorInput.homeLocation, venue);
  const score = scored?.score;
  const breakdown = scored?.breakdown;
  const hasPositiveScore = typeof score === 'number' && score > 0;
  const heatIntensity =
    typeof score === 'number'
      ? normalizeHeatIntensity(score, selectorInput.scoringWeights)
      : 0;
  const scoreColor = hasPositiveScore
    ? heatIntensityToColor(heatIntensity, true)
    : COLORS.border;
  const sourceLabel = getSourceLabel(event.source);
  const startDateKey = event.startsAt.slice(0, 10);
  const endDateKey = (event.endsAt ?? event.startsAt).slice(0, 10);
  const todayKey = useTodayDateKey();
  const isPast = Boolean(endDateKey && endDateKey < todayKey);
  const isHighAffinity = Boolean(
    !isPast && typeof score === 'number' && isFlameHeatIntensity(heatIntensity)
  );
  const isWarmTier = Boolean(
    !isPast && typeof score === 'number' && heatIntensity >= 0.5
  );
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

  const heroRotate = heroTilt.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-1.1deg', '1.1deg'],
  });
  const scoreBoxRotate = scoreBoxTilt.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-4.5deg', '4.5deg'],
  });

  const headerAmbientBg = COLORS.bg;
  const heroCardTintBg =
    hasPositiveScore && !isPast
      ? hexToRgba(scoreColor, 0.03 + heatIntensity * 0.045)
      : COLORS.surface;
  const heroCardBorderColor =
    hasPositiveScore && !isPast
      ? hexToRgba(
          scoreColor,
          isHighAffinity ? 0.54 : isWarmTier ? 0.36 : 0.22
        )
      : COLORS.border;
  const scoreBoxTintBg =
    hasPositiveScore && !isPast
      ? hexToRgba(scoreColor, 0.14 + heatIntensity * 0.12)
      : COLORS.surfaceElevated;

  const renderScoreButton = (tall = false) => {
    if (typeof score !== 'number') return null;
    const canInspect = Boolean(breakdown);
    return (
      <Animated.View
        style={{
          transform: [{ scale: scoreBoxScale }, { rotate: scoreBoxRotate }],
        }}
      >
        <Pressable
          onPress={canInspect ? () => setScoreModalVisible(true) : undefined}
          disabled={!canInspect}
          style={({ pressed }) => [
            styles.scoreBox,
            tall && styles.scoreBoxTall,
            { borderColor: scoreColor, backgroundColor: scoreBoxTintBg },
            pressed && canInspect && styles.pressed,
          ]}
          accessibilityRole={canInspect ? 'button' : undefined}
          accessibilityLabel={
            canInspect ? `${score} puntos. Ver desglose` : `${score} puntos`
          }
        >
          {isHighAffinity && (
            <FlickerFlame
              size={12}
              color={scoreColor}
              igniteKey={flameIgniteKey}
              style={styles.scoreBoxFlame}
            />
          )}
          <Text style={[styles.scoreValue, tall && styles.scoreValueTall]}>
            {score}
          </Text>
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
        <FloatingScoreChip
          triggerKey={scoreDeltaChip.key}
          label={scoreDeltaChip.label}
          color={scoreDeltaChip.color}
          tiltDeg={5}
          style={styles.scoreDeltaChip}
        />
      </Animated.View>
    );
  };

  const renderVenueBox = (fillFlex = false) => (
    <Pressable
      onPress={() => navigation.navigate('VenueDetail', { venueId: venue.id })}
      style={({ pressed }) => [
        styles.venueBox,
        fillFlex && styles.venueBoxFlex,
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
          {isPast && (
            <View style={styles.pastYearPill}>
              <Text style={styles.pastYearPillText}>
                PASADO · {Number.isNaN(eventYear) ? '' : eventYear}
              </Text>
            </View>
          )}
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

  // Layout unificado para eventos de 1 o N artistas:
  // Cabecera fija compacta: [Foto 4/5 + Pts 1/5] -> [Lugar y fecha] -> [Me cuadra / Paso / Entradas]
  // Abajo: sección con scroll independiente para el 1..N artistas
  return (
    <View style={styles.container}>
      <View
        style={[
          styles.fixedHeader,
          { backgroundColor: headerAmbientBg },
          hasPositiveScore &&
            !isPast && { borderBottomColor: hexToRgba(scoreColor, 0.28) },
        ]}
      >
        <Animated.View
          style={[
            styles.heroCard,
            {
              backgroundColor: heroCardTintBg,
              borderColor: heroCardBorderColor,
              borderLeftColor:
                hasPositiveScore && !isPast ? scoreColor : COLORS.border,
              transform: [{ scale: heroScale }, { rotate: heroRotate }],
            },
          ]}
        >
          <CardFoilSheen
            enabled={isHighAffinity || heroSheenState.key > 0}
            replayKey={heroSheenState.key}
            tintColor={heroSheenState.key > 0 ? heroSheenState.color : scoreColor}
          />
          {showImage && event.imageUrl ? (
            <>
              {/* Fila 1: Foto (~4/5) + Puntuación clicable (~1/5) */}
              <View style={styles.photoScoreRow}>
                <Image
                  source={{ uri: event.imageUrl }}
                  style={styles.heroImage}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={120}
                  onError={() => setImageError(true)}
                />
                {renderScoreButton(true)}
              </View>

              {/* Fila 2: Lugar y día (clicable -> VenueDetail) */}
              {renderVenueBox(false)}
            </>
          ) : (
            /* Sin foto: lugar/fecha a la izquierda + puntuación a la derecha sin huecos */
            <View style={styles.venueScoreRow}>
              {renderVenueBox(true)}
              {renderScoreButton(false)}
            </View>
          )}

          {/* Fila 3: Acciones del evento */}
          {isPast ? (
            <View style={styles.actionsRow}>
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
          ) : (
            <View style={styles.actionsRow}>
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
                    size={16}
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
                <FloatingScoreChip
                  triggerKey={cuadraBurstKey}
                  label="¡ME CUADRA!"
                  color={COLORS.going}
                  tiltDeg={-4}
                  style={styles.detailFloatingChip}
                />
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

              {hasTicketUrl && (
                <Pressable
                  onPress={() => {
                    void openExternalUrl(event.url!);
                  }}
                  style={({ pressed }) => [
                    styles.webInlineBtn,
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
                    color={ticketInfo.soldOut ? COLORS.textMuted : '#D8CEFF'}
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
          )}
        </Animated.View>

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

        {/* Mini-barra de conteo solo en eventos con varios artistas */}
        {isMultiArtist && (
          <View style={styles.lineupMiniBar}>
            <Text style={styles.lineupMiniCount}>
              {lineupRows.length} artistas
            </Text>
            <View style={styles.statsRow}>
              {counts.idol > 0 && (
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.idolSoft }]}
                >
                  <Text style={[styles.statPillText, { color: COLORS.idol }]}>
                    {counts.idol} ⭐
                  </Text>
                </View>
              )}
              {counts.love > 0 && (
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.loveSoft }]}
                >
                  <Text style={[styles.statPillText, { color: COLORS.love }]}>
                    {counts.love} ❤️
                  </Text>
                </View>
              )}
              {counts.like > 0 && (
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.likeSoft }]}
                >
                  <Text style={[styles.statPillText, { color: COLORS.like }]}>
                    {counts.like} 👍
                  </Text>
                </View>
              )}
              {counts.muted > 0 && (
                <View
                  style={[styles.statPill, { backgroundColor: COLORS.mutedSoft }]}
                >
                  <Text style={[styles.statPillText, { color: COLORS.muted }]}>
                    {counts.muted} 🚫
                  </Text>
                </View>
              )}
            </View>
          </View>
        )}
      </View>

      <FlatList
        style={styles.lineupList}
        contentContainerStyle={[
          styles.lineupContent,
          {
            paddingBottom:
              Math.max(insets.bottom, SPACING.lg) +
              (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
          },
        ]}
        data={lineupRows}
        keyExtractor={keyExtractor}
        renderItem={renderLineupRow}
        initialNumToRender={8}
        maxToRenderPerBatch={6}
        windowSize={5}
        removeClippedSubviews
      />

      {typeof score === 'number' && breakdown && (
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
    backgroundColor: COLORS.bg,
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
  fixedHeader: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xs,
    gap: SPACING.xs,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  heroCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderLeftWidth: 4,
    padding: 10,
    gap: 8,
  },
  photoScoreRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    gap: 8,
  },
  heroImage: {
    flex: 1,
    height: 92,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
  },
  venueScoreRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scoreBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1.5,
    minWidth: 56,
    flexShrink: 0,
  },
  scoreBoxTall: {
    width: 66,
    height: 92,
  },
  scoreBoxFlame: {
    marginBottom: 1,
  },
  scoreDeltaChip: {
    top: -14,
    right: -4,
  },
  scoreValue: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
    fontVariant: ['tabular-nums'],
  },
  scoreValueTall: {
    fontSize: 22,
  },
  scoreSubRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
    marginTop: -1,
  },
  scoreLabel: {
    fontSize: 10,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  venueBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 4,
  },
  venueBoxFlex: {
    flex: 1,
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
  pastYearPill: {
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.45)',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: RADIUS.pill,
  },
  pastYearPillText: {
    fontSize: 9,
    fontWeight: '800',
    color: COLORS.wouldGo,
    letterSpacing: 0.3,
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
    paddingVertical: 8,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  detailFloatingChip: {
    top: -16,
    right: 8,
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
    paddingVertical: 8,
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
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
  },
  webBtnTextSoldOut: {
    color: COLORS.textMuted,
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
  lineupList: {
    flex: 1,
  },
  lineupContent: {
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
    gap: SPACING.sm,
  },
  artistCardPressArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    minWidth: 0,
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
  headerShareBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.pill,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.78,
  },
});
