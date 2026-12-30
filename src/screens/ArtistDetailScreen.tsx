import { Ionicons } from '@expo/vector-icons';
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
  ActivityIndicator,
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
import { ArtistStatusBar } from '../components/ArtistStatusBar';
import { EventCard } from '../components/EventCard';
import {
  CardFoilSheen,
  FlickerFlame,
  FloatingScoreChip,
} from '../components/GamificationEffects';
import type { RootStackParamList } from '../navigation/navigationService';
import {
  heatIntensityToColor,
  isWorkdayEvent,
  normalizeHeatIntensity,
} from '../scoring';
import {
  useAppActions,
  useArtistById,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import {
  useArtistPreviewButtonStatus,
  useAudioPreviewActions,
  useIsAudioPreviewActive,
} from '../state/AudioPreviewContext';
import { isEventPast } from '../state/search';
import {
  selectArtistScoreExplanation,
  selectEventsForArtist,
  type ArtistScoreExplanation,
} from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  RADIUS,
  SPACING,
} from '../theme';
import type { Artist, ScoredEvent } from '../types';
import {
  buildSpotifySearchUrl,
  buildYouTubeLiveSearchUrl,
  openExternalUrl,
} from '../utils/deepLinks';
import { formatDistanceKm, formatShortDateKey } from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';
import {
  fetchArtistImageUrl,
  getCachedArtistImageUrl,
  normalizeArtistPreviewKey,
} from '../utils/musicPreview';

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

type DetailRoute = RouteProp<RootStackParamList, 'ArtistDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;
type EventsTab = 'upcoming' | 'past';

function formatSignedPoints(pts: number): string {
  if (pts > 0) return `+${pts}`;
  return String(pts);
}

interface ArtistScoreBreakdownModalProps {
  visible: boolean;
  onClose: () => void;
  artist: Artist;
  scoreExplanation: ArtistScoreExplanation;
  baseScoreColor: string;
  upcomingEvents: ScoredEvent[];
  bottomInset: number;
  onPressEvent: (eventId: string) => void;
}

const ArtistScoreBreakdownModal: React.FC<ArtistScoreBreakdownModalProps> = ({
  visible,
  onClose,
  artist,
  scoreExplanation,
  baseScoreColor,
  upcomingEvents,
  bottomInset,
  onPressEvent,
}) => (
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
              Cálculo de puntuación
            </Text>
            <Text style={styles.modalSubtitle} numberOfLines={1}>
              {artist.name} ·{' '}
              {artist.status === 'muted'
                ? 'Silenciado · oculto en el Radar'
                : 'Afinidad base local (≤ 15 km)'}
            </Text>
          </View>

          <View style={[styles.modalScoreBadge, { borderColor: baseScoreColor }]}>
            <Text style={styles.modalScoreValue}>
              {artist.status === 'muted'
                ? 'OFF'
                : `${formatSignedPoints(scoreExplanation.localBaseScore)} pts`}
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
          {/* 1. Estado explícito */}
          <View style={styles.scoreRow}>
            <View style={styles.scoreRowLeft}>
              <Text style={styles.scoreRowTitle}>Valoración</Text>
              <Text style={styles.scoreRowDetail}>
                {scoreExplanation.explicitReason}
              </Text>
            </View>
            <Text
              style={[
                styles.scoreRowPts,
                scoreExplanation.explicitPoints > 0 && styles.ptsPositive,
              ]}
            >
              {formatSignedPoints(scoreExplanation.explicitPoints)}
            </Text>
          </View>

          {/* 1.5. Grafo de artistas similares */}
          {artist.status !== 'muted' && scoreExplanation.similarPoints > 0 && (
            <View style={styles.scoreRow}>
              <View style={styles.scoreRowLeft}>
                <Text style={styles.scoreRowTitle}>Artistas similares</Text>
                <Text style={styles.scoreRowDetail}>
                  {scoreExplanation.similarMatchedArtists.length > 0
                    ? `${
                        scoreExplanation.similarDegree === 2
                          ? 'Escena afín (2º grado) con '
                          : 'Similar a '
                      }${scoreExplanation.similarMatchedArtists
                        .slice(0, 3)
                        .join(', ')}`
                    : 'Coincidencia en el grafo de artistas similares'}
                </Text>
              </View>
              <Text style={[styles.scoreRowPts, styles.ptsPositive]}>
                {formatSignedPoints(scoreExplanation.similarPoints)}
              </Text>
            </View>
          )}

          {artist.status !== 'muted' &&
            scoreExplanation.similarNegativePoints < 0 && (
              <View style={styles.scoreRow}>
                <View style={styles.scoreRowLeft}>
                  <Text style={styles.scoreRowTitle}>
                    Similitud con descartes
                  </Text>
                  <Text style={styles.scoreRowDetailNeg}>
                    {scoreExplanation.similarMutedArtists.length > 0
                      ? `Muy similar a ${scoreExplanation.similarMutedArtists
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Coincidencia con varios artistas descartados'}
                  </Text>
                </View>
                <Text style={[styles.scoreRowPts, styles.ptsNegative]}>
                  {formatSignedPoints(scoreExplanation.similarNegativePoints)}
                </Text>
              </View>
            )}

          {/* 2. Tags positivos */}
          {artist.status !== 'muted' && (
            <View style={styles.scoreRow}>
              <View style={styles.scoreRowLeft}>
                <Text style={styles.scoreRowTitle}>Afinidad por tags</Text>
                {artist.status === 'idol' ||
                artist.status === 'love' ||
                artist.status === 'like' ? (
                  <Text style={styles.scoreRowDetail}>
                    No se suma: ya tiene puntuación directa por tu voto
                  </Text>
                ) : scoreExplanation.tagDetails.some(
                    (t) => t.rawPositivePoints > 0
                  ) ? (
                  <View style={styles.tagBreakdownList}>
                    {scoreExplanation.tagDetails
                      .filter((t) => t.rawPositivePoints > 0)
                      .map((t) => (
                        <Text
                          key={t.normalizedKey}
                          style={styles.scoreRowDetail}
                        >
                          #{t.tag}: +{t.rawPositivePoints} (fuerza{' '}
                          {t.positiveStrength} · especificidad{' '}
                          {Math.round(t.specificity * 100)}%)
                        </Text>
                      ))}
                    {scoreExplanation.positiveTagUncapped >
                      scoreExplanation.positiveTagPoints && (
                      <Text style={styles.scoreRowNote}>
                        Tope por tags: máx +
                        {scoreExplanation.caps.maxPositiveTagAffinity} (sin tope:
                        +{scoreExplanation.positiveTagUncapped})
                      </Text>
                    )}
                    {scoreExplanation.ambientCombinedCapped && (
                      <Text style={styles.scoreRowNote}>
                        Ajustado por tope combinado tags + escena (máx +
                        {scoreExplanation.caps.maxCombinedAmbientAffinity})
                      </Text>
                    )}
                    {scoreExplanation.neutralCapApplied && (
                      <Text style={styles.scoreRowNote}>
                        Acotado por debajo de un 👍 Me gusta explícito
                      </Text>
                    )}
                  </View>
                ) : (
                  <Text style={styles.scoreRowDetail}>
                    {scoreExplanation.tagDetails.length === 0
                      ? 'Sin tags cargados todavía'
                      : 'Ningún tag coincide con tus artistas ídolo/love/like'}
                  </Text>
                )}
              </View>
              <Text
                style={[
                  styles.scoreRowPts,
                  scoreExplanation.effectivePositiveTagPoints > 0 &&
                    styles.ptsPositive,
                ]}
              >
                {formatSignedPoints(
                  scoreExplanation.effectivePositiveTagPoints
                )}
              </Text>
            </View>
          )}

          {/* 3. Penalización por tags/categorías */}
          {scoreExplanation.negativeTagPoints < 0 && (
            <View style={styles.scoreRow}>
              <View style={styles.scoreRowLeft}>
                <Text style={styles.scoreRowTitle}>Penalización por estilo</Text>
                <View style={styles.tagBreakdownList}>
                  {scoreExplanation.tagDetails
                    .filter((t) => t.penalized)
                    .map((t) => (
                      <Text
                        key={`pen-${t.normalizedKey}`}
                        style={styles.scoreRowDetailNeg}
                      >
                        #{t.tag}: -{t.rawPenaltyPoints} (
                        {t.penaltyReason === 'explicit_disliked'
                          ? 'estilo evitado en perfil'
                          : `${t.mutedArtistCount} artistas silenciados`}
                        )
                      </Text>
                    ))}
                </View>
              </View>
              <Text style={[styles.scoreRowPts, styles.ptsNegative]}>
                {formatSignedPoints(scoreExplanation.negativeTagPoints)}
              </Text>
            </View>
          )}

          {/* 4. Co-billing / Escena cercana */}
          {artist.status !== 'muted' &&
            scoreExplanation.coBillingPoints > 0 && (
              <View style={styles.scoreRow}>
                <View style={styles.scoreRowLeft}>
                  <Text style={styles.scoreRowTitle}>Escena / Co-billing</Text>
                  <Text style={styles.scoreRowDetail}>
                    Comparte cartel con{' '}
                    {scoreExplanation.coBillingRelatedArtists
                      .map((a) => a.name)
                      .join(', ')}
                  </Text>
                </View>
                <Text style={[styles.scoreRowPts, styles.ptsPositive]}>
                  {formatSignedPoints(scoreExplanation.coBillingPoints)}
                </Text>
              </View>
            )}

          {/* 5. Historial en directo */}
          {artist.status !== 'muted' &&
            (scoreExplanation.localIntentPoints !== 0 ||
              scoreExplanation.travelIntentPoints !== 0 ||
              scoreExplanation.travelPassPenaltyPoints !== 0) && (
              <View style={styles.scoreRow}>
                <View style={styles.scoreRowLeft}>
                  <Text style={styles.scoreRowTitle}>
                    Historial de conciertos
                  </Text>
                  {scoreExplanation.localIntentPoints > 0 && (
                    <Text style={styles.scoreRowDetail}>
                      Local: artista +
                      {scoreExplanation.localArtistIntentPoints} · escena +
                      {scoreExplanation.localSceneIntentPoints}
                    </Text>
                  )}
                  {scoreExplanation.travelIntentPoints > 0 && (
                    <Text style={styles.scoreRowDetail}>
                      Viaje (≥150 km): artista +
                      {scoreExplanation.travelArtistIntentPoints} · escena +
                      {scoreExplanation.travelSceneIntentPoints}
                    </Text>
                  )}
                  {scoreExplanation.travelPassPenaltyPoints < 0 && (
                    <Text style={styles.scoreRowDetailNeg}>
                      Pasaste de una fecha lejana:{' '}
                      {scoreExplanation.travelPassPenaltyPoints} en eventos ≥150
                      km
                    </Text>
                  )}
                </View>
                <Text
                  style={[
                    styles.scoreRowPts,
                    scoreExplanation.localIntentPoints > 0 && styles.ptsPositive,
                  ]}
                >
                  {formatSignedPoints(scoreExplanation.localIntentPoints)}
                </Text>
              </View>
            )}

          {/* 6. Resultado en próximas fechas */}
          {upcomingEvents.length > 0 && artist.status !== 'muted' && (
            <View style={styles.upcomingScoreBlock}>
              <Text style={styles.upcomingScoreTitle}>
                Puntuación final en próximas fechas
              </Text>
              {upcomingEvents.slice(0, 4).map((item) => {
                const dateKey = item.event.startsAt.slice(0, 10);
                const b = item.breakdown;
                const parts: string[] = [
                  `Música ${formatSignedPoints(b.musicScore)}`,
                ];
                if ((b.attendedFestivalPoints ?? 0) > 0) {
                  parts.push(`Festi +${b.attendedFestivalPoints}`);
                }
                if (b.distancePenaltyPoints < 0) {
                  parts.push(`Dist ${b.distancePenaltyPoints}`);
                }
                if (b.weekdayDistancePenaltyPoints < 0) {
                  parts.push(`Lab ${b.weekdayDistancePenaltyPoints}`);
                }
                return (
                  <Pressable
                    key={`exp-${item.event.id}`}
                    onPress={() => {
                      onClose();
                      onPressEvent(item.event.id);
                    }}
                    style={({ pressed }) => [
                      styles.upcomingScoreRow,
                      pressed && styles.pressed,
                    ]}
                  >
                    <View style={styles.upcomingScoreInfo}>
                      <Text
                        style={styles.upcomingScoreCity}
                        numberOfLines={1}
                      >
                        {formatShortDateKey(dateKey)} · {item.venue.city} (
                        {formatDistanceKm(item.distanceKm)}
                        {isWorkdayEvent(dateKey, item.event) ? ' · lab' : ''})
                      </Text>
                      <Text
                        style={styles.upcomingScoreFormula}
                        numberOfLines={1}
                      >
                        {parts.join(' · ')}
                      </Text>
                    </View>
                    <Text
                      style={[
                        styles.upcomingScoreTotal,
                        item.score > 0
                          ? styles.ptsPositive
                          : item.score < 0
                          ? styles.ptsNegative
                          : undefined,
                      ]}
                    >
                      {formatSignedPoints(item.score)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </ScrollView>
      </View>
    </View>
  </Modal>
);

export const ArtistDetailScreen: React.FC = () => {
  const route = useRoute<DetailRoute>();
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const {
    setArtistStatus,
    toggleArtistStatus,
    rateTunerArtist,
    toggleEventIntent,
  } = useAppActions();
  const selectorInput = useScoringSelectorInput();
  const deferredSelectorInput = useDeferredValue(selectorInput);
  const { toggleArtistPreview } = useAudioPreviewActions();
  const audioPlayerActive = useIsAudioPreviewActive();

  const catalogArtist =
    useArtistById(route.params.artistId) ??
    selectorInput.artistsById[route.params.artistId];
  const fallbackName = route.params.fallbackName?.trim();
  const artist = useMemo<Artist | undefined>(() => {
    if (catalogArtist) return catalogArtist;
    if (!fallbackName) return undefined;
    return {
      id: route.params.artistId,
      name: fallbackName,
      status: 'neutral',
      source: 'manual',
      tags: [],
    };
  }, [catalogArtist, fallbackName, route.params.artistId]);
  const isEphemeralArtist = !catalogArtist && Boolean(artist);
  const todayKey = useTodayDateKey();
  const [scoreModalVisible, setScoreModalVisible] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [deezerPhotoUrl, setDeezerPhotoUrl] = useState<string | null>(() =>
    artist ? getCachedArtistImageUrl(artist.name) : null
  );
  const [deezerPhotoError, setDeezerPhotoError] = useState(false);
  const [fallbackPhotoError, setFallbackPhotoError] = useState(false);
  const [heroSheenState, setHeroSheenState] = useState<{
    key: number;
    color: string;
  }>({ key: 0, color: COLORS.love });
  const [chipPopup, setChipPopup] = useState<{
    key: number;
    label: string;
    color: string;
    tiltDeg: number;
  }>({ key: 0, label: '', color: COLORS.love, tiltDeg: 5 });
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
  const prevStatusRef = useRef<{ artistId?: string; status?: Artist['status'] }>({
    artistId: artist?.id,
    status: artist?.status,
  });

  const artistPreviewKey = useMemo(
    () => (artist?.name ? normalizeArtistPreviewKey(artist.name) : ''),
    [artist?.name]
  );
  const previewStatus = useArtistPreviewButtonStatus(artistPreviewKey);

  useEffect(() => {
    setDeezerPhotoError(false);
    setFallbackPhotoError(false);
    if (!artist?.name) {
      setDeezerPhotoUrl(null);
      return;
    }
    const cached = getCachedArtistImageUrl(artist.name);
    setDeezerPhotoUrl(cached);
    if (cached) return;

    const controller = new AbortController();
    void fetchArtistImageUrl(artist.name, controller.signal, {
      deezerId: artist.externalIds?.deezerId,
    }).then((url) => {
      if (!controller.signal.aborted && url) {
        setDeezerPhotoUrl(url);
      }
    });
    return () => {
      controller.abort();
    };
  }, [artist?.id, artist?.name, artist?.externalIds?.deezerId]);

  useLayoutEffect(() => {
    if (artist?.name) {
      navigation.setOptions({ title: artist.name });
    }
  }, [navigation, artist?.name]);

  const allArtistEvents = useMemo(
    () => selectEventsForArtist(deferredSelectorInput, route.params.artistId),
    [deferredSelectorInput, route.params.artistId]
  );

  const scoreExplanation = useMemo(
    () =>
      selectArtistScoreExplanation(deferredSelectorInput, route.params.artistId),
    [deferredSelectorInput, route.params.artistId]
  );

  const prevScoreRef = useRef<{ artistId?: string; score?: number }>({
    artistId: artist?.id,
    score: scoreExplanation?.localBaseScore,
  });

  // Balatro kick & floating chip when rating the artist in ArtistDetail
  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = { artistId: artist?.id, status: artist?.status };
    if (!artist || prev.artistId !== artist.id || prev.status === artist.status) {
      return;
    }

    let popup: { label: string; color: string; tiltDeg: number; boost: number } | null =
      null;
    if (artist.status === 'idol') {
      popup = { label: '⭐ +215', color: COLORS.idol, tiltDeg: 6, boost: 1.036 };
    } else if (artist.status === 'love') {
      popup = { label: '❤️ +100', color: COLORS.love, tiltDeg: 6, boost: 1.028 };
    } else if (artist.status === 'like') {
      popup = { label: '👍 +55', color: COLORS.like, tiltDeg: -4, boost: 1.02 };
    }
    if (!popup) return;

    const tiltDir = popup.tiltDeg >= 0 ? 1 : -1;
    setHeroSheenState((s) => ({ key: s.key + 1, color: popup!.color }));
    setChipPopup((c) => ({
      key: c.key + 1,
      label: popup!.label,
      color: popup!.color,
      tiltDeg: popup!.tiltDeg,
    }));
    setFlameIgniteKey((k) => k + 1);
    heroScale.stopAnimation();
    heroTilt.stopAnimation();
    Animated.sequence([
      Animated.parallel([
        Animated.timing(heroScale, {
          toValue: popup.boost,
          duration: 75,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(heroTilt, {
          toValue: tiltDir,
          duration: 75,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
      Animated.parallel([
        Animated.spring(heroScale, {
          toValue: 1,
          friction: 5.2,
          tension: 260,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(heroTilt, {
          toValue: 0,
          friction: 5.2,
          tension: 240,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]),
    ]).start();
  }, [artist?.id, artist?.status, heroScale, heroTilt]);

  useEffect(() => {
    const nextScore = scoreExplanation?.localBaseScore;
    const prev = prevScoreRef.current;
    prevScoreRef.current = { artistId: artist?.id, score: nextScore };
    if (
      prev.artistId !== artist?.id ||
      typeof prev.score !== 'number' ||
      typeof nextScore !== 'number' ||
      nextScore === prev.score
    ) {
      return;
    }

    const delta = nextScore - prev.score;
    const isIncrease = delta > 0;
    if (isIncrease) {
      setScoreDeltaChip((c) => ({
        key: c.key + 1,
        label: `+${delta}`,
        color: nextScore >= 85 ? COLORS.love : COLORS.like,
      }));
    }
    scoreBoxScale.stopAnimation();
    scoreBoxTilt.stopAnimation();
    Animated.sequence([
      Animated.parallel([
        Animated.timing(scoreBoxScale, {
          toValue: isIncrease ? 1.15 : 0.92,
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
  }, [artist?.id, scoreExplanation?.localBaseScore, scoreBoxScale, scoreBoxTilt]);

  const { upcomingEvents, pastEvents } = useMemo(() => {
    const upcoming: ScoredEvent[] = [];
    const past: ScoredEvent[] = [];
    for (const item of allArtistEvents) {
      if (isEventPast(item.event, todayKey)) {
        past.push(item);
      } else {
        upcoming.push(item);
      }
    }
    past.sort((a, b) => b.event.startsAt.localeCompare(a.event.startsAt));
    return { upcomingEvents: upcoming, pastEvents: past };
  }, [allArtistEvents, todayKey]);

  const [activeTab, setActiveTab] = useState<EventsTab>(() =>
    upcomingEvents.length === 0 && pastEvents.length > 0 ? 'past' : 'upcoming'
  );

  // Reset smart default tab & bio collapse if navigating to a different artist
  useEffect(() => {
    setActiveTab(
      upcomingEvents.length === 0 && pastEvents.length > 0 ? 'past' : 'upcoming'
    );
    setBioExpanded(false);
    setScoreModalVisible(false);
  }, [route.params.artistId]);

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      if (artistId !== route.params.artistId) {
        navigation.navigate('ArtistDetail', { artistId });
      }
    },
    [navigation, route.params.artistId]
  );

  const keyExtractor = useCallback((item: ScoredEvent) => item.event.id, []);

  const renderEventItem = useCallback(
    ({ item }: { item: ScoredEvent }) => (
      <EventCard
        scored={item}
        homeCity={deferredSelectorInput.homeLocation.city}
        focusedArtistId={route.params.artistId}
        onPressEvent={handleOpenEvent}
        onPressArtist={handleOpenArtist}
        onToggleArtistStatus={toggleArtistStatus}
        onToggleIntent={toggleEventIntent}
      />
    ),
    [
      deferredSelectorInput.homeLocation.city,
      route.params.artistId,
      handleOpenEvent,
      handleOpenArtist,
      toggleArtistStatus,
      toggleEventIntent,
    ]
  );

  const fallbackEventPhotoUrl = useMemo(() => {
    for (const item of [...upcomingEvents, ...pastEvents]) {
      if (item.event.lineup.length === 1 && item.event.imageUrl) {
        return item.event.imageUrl;
      }
    }
    return null;
  }, [upcomingEvents, pastEvents]);

  if (!artist) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Artista no encontrado.</Text>
      </View>
    );
  }

  const hasPositiveScore =
    artist.status !== 'muted' &&
    Boolean(scoreExplanation && scoreExplanation.localBaseScore > 0);
  const heatIntensity =
    artist.status === 'idol' || artist.status === 'love'
      ? 1
      : hasPositiveScore
      ? normalizeHeatIntensity(
          scoreExplanation!.localBaseScore,
          selectorInput.scoringWeights
        )
      : 0;
  const baseScoreColor =
    artist.status === 'muted'
      ? COLORS.muted
      : artist.status === 'idol'
      ? COLORS.idol
      : artist.status === 'love'
      ? COLORS.love
      : hasPositiveScore
      ? heatIntensityToColor(heatIntensity, true)
      : COLORS.border;
  const isHotArtist = artist.status === 'idol' || artist.status === 'love';

  const heroRotate = heroTilt.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-1.2deg', '1.2deg'],
  });
  const scoreBoxRotate = scoreBoxTilt.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-4.5deg', '4.5deg'],
  });

  const headerAmbientBg = COLORS.bg;
  const heroCardTintBg = hasPositiveScore
    ? hexToRgba(baseScoreColor, 0.03 + heatIntensity * 0.045)
    : COLORS.surface;
  const heroCardBorderColor = hasPositiveScore
    ? hexToRgba(baseScoreColor, isHotArtist ? 0.45 : 0.22)
    : COLORS.border;
  const scoreBoxTintBg = hasPositiveScore
    ? hexToRgba(baseScoreColor, 0.14 + heatIntensity * 0.12)
    : COLORS.surfaceElevated;

  const isPreviewLoading = previewStatus === 'loading';
  const isPreviewPlaying = previewStatus === 'playing';
  const isPreviewEmpty = previewStatus === 'empty';
  const isPreviewError = previewStatus === 'error';

  const previewPillLabel = isPreviewLoading
    ? 'Cargando…'
    : isPreviewPlaying
    ? 'Pausar preview'
    : isPreviewError
    ? 'Reintentar audio'
    : isPreviewEmpty
    ? 'Sin preview'
    : 'Escuchar preview';

  const showingDeezerPhoto = Boolean(deezerPhotoUrl && !deezerPhotoError);
  const artistPhotoUrl = showingDeezerPhoto
    ? deezerPhotoUrl
    : !fallbackPhotoError
    ? fallbackEventPhotoUrl
    : null;
  const hasPastEvents = pastEvents.length > 0;
  const effectiveTab: EventsTab = hasPastEvents ? activeTab : 'upcoming';
  const displayedEvents =
    effectiveTab === 'upcoming' ? upcomingEvents : pastEvents;

  return (
    <View style={styles.container}>
      {/* Cabecera fija compacta (el nombre del artista ya está en el header nativo) */}
      <View
        style={[
          styles.fixedHeader,
          { backgroundColor: headerAmbientBg },
          hasPositiveScore && {
            borderBottomColor: hexToRgba(baseScoreColor, 0.28),
          },
        ]}
      >
        <Animated.View
          style={[
            styles.heroCard,
            {
              backgroundColor: heroCardTintBg,
              borderColor: heroCardBorderColor,
              borderLeftColor: hasPositiveScore ? baseScoreColor : COLORS.border,
              transform: [{ scale: heroScale }, { rotate: heroRotate }],
            },
          ]}
        >
          <CardFoilSheen
            enabled={isHotArtist || heroSheenState.key > 0}
            replayKey={heroSheenState.key}
            tintColor={
              heroSheenState.key > 0 ? heroSheenState.color : baseScoreColor
            }
          />
          <FloatingScoreChip
            triggerKey={chipPopup.key}
            label={chipPopup.label}
            color={chipPopup.color}
            tiltDeg={chipPopup.tiltDeg}
          />
          {/* Fila 1: foto cuadrada + géneros/bio en el centro + puntuación clicable a la derecha */}
          <View style={styles.topRow}>
            {artistPhotoUrl && (
              <Image
                source={{ uri: artistPhotoUrl }}
                style={styles.artistPhoto}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
                onError={() => {
                  if (showingDeezerPhoto) {
                    setDeezerPhotoError(true);
                  } else {
                    setFallbackPhotoError(true);
                  }
                }}
              />
            )}

            <View style={styles.metaCol}>
              {artist.bio && (
                <Pressable onPress={() => setBioExpanded((prev) => !prev)}>
                  <Text
                    style={styles.bio}
                    numberOfLines={bioExpanded ? undefined : 2}
                  >
                    {artist.bio}
                  </Text>
                </Pressable>
              )}

              <Text
                style={
                  artist.tags.length > 0 ? styles.tagsLine : styles.tagsEmpty
                }
                numberOfLines={2}
              >
                {artist.tags.length > 0
                  ? artist.tags.join(' · ')
                  : 'Sin géneros etiquetados'}
              </Text>
            </View>

            {scoreExplanation && (
              <Animated.View
                style={{
                  transform: [
                    { scale: scoreBoxScale },
                    { rotate: scoreBoxRotate },
                  ],
                }}
              >
                <Pressable
                  onPress={() => setScoreModalVisible(true)}
                  style={({ pressed }) => [
                    styles.scoreBox,
                    artistPhotoUrl && styles.scoreBoxTall,
                    {
                      borderColor: baseScoreColor,
                      backgroundColor: scoreBoxTintBg,
                    },
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    artist.status === 'muted'
                      ? 'Artista silenciado. Ver desglose'
                      : `${scoreExplanation.localBaseScore} puntos. Ver desglose`
                  }
                >
                  {isHotArtist && (
                    <FlickerFlame
                      size={11}
                      color={baseScoreColor}
                      igniteKey={flameIgniteKey}
                      style={styles.scoreBoxFlame}
                    />
                  )}
                  <Text style={styles.scoreValue}>
                    {artist.status === 'muted'
                      ? 'OFF'
                      : scoreExplanation.localBaseScore}
                  </Text>
                  <View style={styles.scoreSubRow}>
                    <Text style={styles.scoreLabel}>
                      {artist.status === 'muted' ? 'info' : 'pts'}
                    </Text>
                    <Ionicons
                      name="information-circle-outline"
                      size={11}
                      color={COLORS.textMuted}
                    />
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
            )}
          </View>

          {/* Fila 2: pill principal de preview + enlaces discretos a Spotify y YouTube */}
          <View style={styles.listenLinksRow}>
            <Pressable
              onPress={() => {
                void toggleArtistPreview(artist.name);
              }}
              style={({ pressed }) => [
                styles.previewPrimaryPill,
                isPreviewPlaying && styles.previewPrimaryPillPlaying,
                isPreviewEmpty && styles.previewPrimaryPillEmpty,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityState={{
                busy: isPreviewLoading,
                selected: isPreviewPlaying,
              }}
              accessibilityLabel={`${previewPillLabel} de ${artist.name}`}
            >
              {isPreviewLoading ? (
                <ActivityIndicator size="small" color="#E2DAFF" />
              ) : (
                <Ionicons
                  name={
                    isPreviewPlaying
                      ? 'pause'
                      : isPreviewError
                      ? 'refresh'
                      : isPreviewEmpty
                      ? 'volume-mute-outline'
                      : 'play'
                  }
                  size={13}
                  color={
                    isPreviewPlaying
                      ? '#FFFFFF'
                      : isPreviewEmpty
                      ? COLORS.textSubtle
                      : '#E2DAFF'
                  }
                />
              )}
              <Text
                style={[
                  styles.previewPrimaryText,
                  isPreviewPlaying && styles.previewPrimaryTextPlaying,
                  isPreviewEmpty && styles.previewPrimaryTextEmpty,
                ]}
                numberOfLines={1}
              >
                {previewPillLabel}
              </Text>
            </Pressable>

            <View style={styles.externalLinksGroup}>
              <Pressable
                onPress={() =>
                  void openExternalUrl(
                    buildSpotifySearchUrl(
                      artist.name,
                      artist.externalIds?.spotifyId
                    )
                  )
                }
                style={({ pressed }) => [
                  styles.ghostLinkPill,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Buscar ${artist.name} en Spotify`}
              >
                <Ionicons
                  name="musical-notes"
                  size={13}
                  color={COLORS.spotify}
                />
                <Text style={styles.ghostLinkText}>Spotify</Text>
              </Pressable>

              <Pressable
                onPress={() =>
                  void openExternalUrl(buildYouTubeLiveSearchUrl(artist.name))
                }
                style={({ pressed }) => [
                  styles.ghostLinkPill,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Directos de ${artist.name} en YouTube`}
              >
                <Ionicons
                  name="logo-youtube"
                  size={13}
                  color="#FF5C5C"
                />
                <Text style={styles.ghostLinkText}>YouTube</Text>
              </Pressable>
            </View>
          </View>

          {/* Fila 3: valoración directa sin label redundante */}
          <ArtistStatusBar
            compact
            status={artist.status}
            onChange={(nextStatus) => {
              if (isEphemeralArtist) {
                rateTunerArtist(artist, nextStatus);
              } else {
                setArtistStatus(artist.id, nextStatus);
              }
            }}
          />
        </Animated.View>

        {/* Selector de 2 pestañas solo si hay conciertos pasados; si no, encabezado fino */}
        {hasPastEvents ? (
          <View style={styles.tabsRow}>
            <Pressable
              onPress={() => setActiveTab('upcoming')}
              style={[
                styles.tabBtn,
                effectiveTab === 'upcoming' && styles.tabBtnActive,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected: effectiveTab === 'upcoming' }}
            >
              <Text
                style={[
                  styles.tabText,
                  effectiveTab === 'upcoming' && styles.tabTextActive,
                ]}
                numberOfLines={1}
              >
                Próximos ({upcomingEvents.length})
              </Text>
            </Pressable>

            <Pressable
              onPress={() => setActiveTab('past')}
              style={[
                styles.tabBtn,
                effectiveTab === 'past' && styles.tabBtnActive,
              ]}
              accessibilityRole="tab"
              accessibilityState={{ selected: effectiveTab === 'past' }}
            >
              <Text
                style={[
                  styles.tabText,
                  effectiveTab === 'past' && styles.tabTextActive,
                ]}
                numberOfLines={1}
              >
                Pasados ({pastEvents.length})
              </Text>
            </Pressable>
          </View>
        ) : (
          <View style={styles.singleTabHeader}>
            <Text style={styles.singleTabHeaderText}>
              Próximos conciertos ({upcomingEvents.length})
            </Text>
          </View>
        )}
      </View>

      {/* Lista inferior fija con scroll independiente */}
      <FlatList
        style={styles.eventsList}
        contentContainerStyle={[
          styles.eventsListContent,
          {
            paddingBottom:
              Math.max(insets.bottom, SPACING.lg) +
              (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
          },
        ]}
        data={displayedEvents}
        keyExtractor={keyExtractor}
        renderItem={renderEventItem}
        ListEmptyComponent={
          <View style={styles.emptyBox}>
            <Text style={styles.emptyText}>
              {effectiveTab === 'upcoming'
                ? `No hay fechas próximas activas para ${artist.name}.`
                : `No hay conciertos pasados registrados para ${artist.name}.`}
            </Text>
          </View>
        }
        initialNumToRender={8}
        maxToRenderPerBatch={8}
        windowSize={7}
        removeClippedSubviews
      />

      {scoreExplanation && (
        <ArtistScoreBreakdownModal
          visible={scoreModalVisible}
          onClose={() => setScoreModalVisible(false)}
          artist={artist}
          scoreExplanation={scoreExplanation}
          baseScoreColor={baseScoreColor}
          upcomingEvents={upcomingEvents}
          bottomInset={insets.bottom}
          onPressEvent={handleOpenEvent}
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
    padding: 12,
    gap: 10,
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  artistPhoto: {
    width: 72,
    height: 72,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    flexShrink: 0,
  },
  metaCol: {
    flex: 1,
    gap: 4,
  },
  tagsLine: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  tagsEmpty: {
    fontSize: 12.5,
    color: COLORS.textSubtle,
    fontStyle: 'italic',
  },
  bio: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 17,
  },
  scoreBox: {
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderWidth: 1.5,
    minWidth: 54,
    flexShrink: 0,
  },
  scoreBoxTall: {
    height: 72,
    minWidth: 58,
  },
  scoreBoxFlame: {
    marginBottom: 1,
  },
  scoreDeltaChip: {
    top: -14,
    right: -4,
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
  listenLinksRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  previewPrimaryPill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 7.5,
    paddingHorizontal: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.45)',
  },
  previewPrimaryPillPlaying: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  previewPrimaryPillEmpty: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.border,
  },
  previewPrimaryText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#E6DFFF',
  },
  previewPrimaryTextPlaying: {
    color: '#FFFFFF',
  },
  previewPrimaryTextEmpty: {
    color: COLORS.textSubtle,
  },
  externalLinksGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  ghostLinkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4.5,
    paddingVertical: 7.5,
    paddingHorizontal: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  ghostLinkText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tabsRow: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: 3,
    gap: 4,
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
  },
  tabBtnActive: {
    backgroundColor: COLORS.accent,
  },
  tabText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tabTextActive: {
    color: '#FFFFFF',
    fontWeight: '700',
  },
  singleTabHeader: {
    paddingHorizontal: 2,
    paddingTop: 2,
  },
  singleTabHeaderText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  eventsList: {
    flex: 1,
  },
  eventsListContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
  },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.lg,
    alignItems: 'center',
  },
  emptyText: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
  },
  // Score breakdown modal (consistente con EventDetailScreen)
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
  scoreRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  scoreRowLeft: {
    flex: 1,
    gap: 2,
  },
  scoreRowTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  scoreRowDetail: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    lineHeight: 16,
  },
  scoreRowDetailNeg: {
    fontSize: 11.5,
    color: COLORS.muted,
    lineHeight: 16,
  },
  scoreRowNote: {
    fontSize: 11,
    color: COLORS.textSubtle,
    fontStyle: 'italic',
    marginTop: 1,
  },
  tagBreakdownList: {
    gap: 2,
  },
  scoreRowPts: {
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
  upcomingScoreBlock: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    gap: 6,
  },
  upcomingScoreTitle: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
  },
  upcomingScoreRow: {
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
  upcomingScoreInfo: {
    flex: 1,
    gap: 1,
  },
  upcomingScoreCity: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  upcomingScoreFormula: {
    fontSize: 11,
    color: COLORS.textSubtle,
    fontVariant: ['tabular-nums'],
  },
  upcomingScoreTotal: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.text,
    fontVariant: ['tabular-nums'],
  },
  pressed: {
    opacity: 0.78,
  },
});
