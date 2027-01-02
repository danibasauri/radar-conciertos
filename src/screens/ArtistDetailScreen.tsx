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
import { EventCard } from '../components/EventCard';
import {
  BalatroVoteCard,
  ThermalBarFoil,
} from '../components/GamificationEffects';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../components/RatingControls';
import { useSignalFaderDragging } from '../components/SignalFaderOverlay';
import { UnderlineTabs, type UnderlineTabItem } from '../components/UnderlineTabs';
import type { RootStackParamList } from '../navigation/navigationService';
import { isWorkdayEvent } from '../scoring';
import {
  useAppActions,
  useArtistById,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import { useAffinityPalette } from '../state/paletteState';
import { isEventPast } from '../state/search';
import {
  selectArtistScoreExplanation,
  selectEventsForArtist,
  type ArtistScoreExplanation,
} from '../state/selectors';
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
import type { Artist, ScoredEvent } from '../types';
import {
  buildSpotifySearchUrl,
  buildYouTubeLiveSearchUrl,
  openExternalUrl,
} from '../utils/deepLinks';
import { formatDistanceKm, formatShortDateKey } from '../utils/format';
import {
  fetchArtistImageUrl,
  getCachedArtistImageUrl,
} from '../utils/musicPreview';
import { useTodayDateKey } from '../utils/useTodayDateKey';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
type DetailRoute = RouteProp<RootStackParamList, 'ArtistDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;
type EventsTab = 'upcoming' | 'past';

function formatSignedPoints(pts: number): string {
  if (pts > 0) return `+${pts}`;
  return String(pts);
}

function getArtistThermalColor(
  status: Artist['status'],
  thermal: Record<ThermalLevel, ThermalTierSpec>
): string {
  if (status === 'idol') return thermal.peak.solid;
  if (status === 'love') return thermal.hot.solid;
  if (status === 'like') return thermal.warm.solid;
  if (status === 'muted') return thermal.discard.solid;
  return COLORS.border;
}

interface ArtistScoreBreakdownModalProps {
  visible: boolean;
  onClose: () => void;
  artist: Artist;
  scoreExplanation: ArtistScoreExplanation;
  upcomingEvents: ScoredEvent[];
  bottomInset: number;
  onPressEvent: (eventId: string) => void;
}

const ArtistScoreBreakdownModal: React.FC<ArtistScoreBreakdownModalProps> = ({
  visible,
  onClose,
  artist,
  scoreExplanation,
  upcomingEvents,
  bottomInset,
  onPressEvent,
}) => {
  const { thermal } = useAffinityPalette();
  const statusAccent = getArtistThermalColor(artist.status, thermal);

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
                DESGLOSE DEL ARTISTA
              </Text>
              <Text style={styles.modalSubtitle} numberOfLines={1}>
                {artist.name} ·{' '}
                {artist.status === 'muted'
                  ? 'Descartado en el Radar'
                  : 'Afinidad base local (≤ 15 km)'}
              </Text>
            </View>

            <View
              style={[
                styles.modalScoreBadge,
                { borderColor: statusAccent },
              ]}
            >
              <Text style={styles.modalScoreValue}>
                {artist.status === 'muted'
                  ? 'OFF'
                  : `${formatSignedPoints(scoreExplanation.localBaseScore)} pts`}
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

            {/* 1.5. Artistas similares */}
            {artist.status !== 'muted' && scoreExplanation.similarPoints > 0 && (
              <View style={styles.scoreRow}>
                <View style={styles.scoreRowLeft}>
                  <Text style={styles.scoreRowTitle}>Artistas similares</Text>
                  <Text style={styles.scoreRowDetail}>
                    {scoreExplanation.similarMatchedArtists.length > 0
                      ? `${
                          scoreExplanation.similarDegree === 2
                            ? 'Escena afín con '
                            : 'Similar a '
                        }${scoreExplanation.similarMatchedArtists
                          .slice(0, 3)
                          .join(', ')}`
                      : 'Coincidencia con artistas similares a tus favoritos'}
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

            {/* 2. Géneros positivos */}
            {artist.status !== 'muted' && (
              <View style={styles.scoreRow}>
                <View style={styles.scoreRowLeft}>
                  <Text style={styles.scoreRowTitle}>Afinidad por géneros</Text>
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
                          Tope por géneros: máx +
                          {scoreExplanation.caps.maxPositiveTagAffinity} (sin
                          tope: +{scoreExplanation.positiveTagUncapped})
                        </Text>
                      )}
                      {scoreExplanation.ambientCombinedCapped && (
                        <Text style={styles.scoreRowNote}>
                          Ajustado por tope combinado géneros + escena (máx +
                          {scoreExplanation.caps.maxCombinedAmbientAffinity})
                        </Text>
                      )}
                      {scoreExplanation.neutralCapApplied && (
                        <Text style={styles.scoreRowNote}>
                          Acotado por debajo de un ME VA explícito
                        </Text>
                      )}
                    </View>
                  ) : (
                    <Text style={styles.scoreRowDetail}>
                      {scoreExplanation.tagDetails.length === 0
                        ? 'Sin géneros cargados todavía'
                        : 'Ningún género coincide con tus artistas valorados'}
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

            {/* 3. Penalización por estilo */}
            {scoreExplanation.negativeTagPoints < 0 && (
              <View style={styles.scoreRow}>
                <View style={styles.scoreRowLeft}>
                  <Text style={styles.scoreRowTitle}>
                    Penalización por estilo
                  </Text>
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
                            : `${t.mutedArtistCount} artistas descartados`}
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

            {/* 4. Escena cercana */}
            {artist.status !== 'muted' &&
              scoreExplanation.coBillingPoints > 0 && (
                <View style={styles.scoreRow}>
                  <View style={styles.scoreRowLeft}>
                    <Text style={styles.scoreRowTitle}>Escena cercana</Text>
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
                        {scoreExplanation.travelPassPenaltyPoints} en eventos
                        ≥150 km
                      </Text>
                    )}
                  </View>
                  <Text
                    style={[
                      styles.scoreRowPts,
                      scoreExplanation.localIntentPoints > 0 &&
                        styles.ptsPositive,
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
                  PUNTUACIÓN EN PRÓXIMAS FECHAS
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
};

export const ArtistDetailScreen: React.FC = () => {
  const route = useRoute<DetailRoute>();
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const { toggleArtistStatus, rateTunerArtist, toggleEventIntent } =
    useAppActions();
  const selectorInput = useScoringSelectorInput();
  const deferredSelectorInput = useDeferredValue(selectorInput);
  const audioPlayerActive = useIsAudioPreviewActive();
  const isFaderDragging = useSignalFaderDragging();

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
  const { thermal } = useAffinityPalette();

  const [scoreModalVisible, setScoreModalVisible] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);
  const scrollY = useRef(new Animated.Value(0)).current;
  const handleScroll = useMemo(
    () =>
      Animated.event(
        [{ nativeEvent: { contentOffset: { y: scrollY } } }],
        { useNativeDriver: USE_NATIVE_DRIVER }
      ),
    [scrollY]
  );
  const [deezerPhotoUrl, setDeezerPhotoUrl] = useState<string | null>(() =>
    artist ? getCachedArtistImageUrl(artist.name) : null
  );
  const [deezerPhotoError, setDeezerPhotoError] = useState(false);
  const [fallbackPhotoError, setFallbackPhotoError] = useState(false);
  const [barFoilKey, setBarFoilKey] = useState(0);
  const prevStatusRef = useRef<{ artistId?: string; status?: Artist['status'] }>(
    {
      artistId: artist?.id,
      status: artist?.status,
    }
  );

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

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = { artistId: artist?.id, status: artist?.status };
    if (
      artist &&
      prev.artistId === artist.id &&
      artist.status === 'idol' &&
      prev.status !== 'idol'
    ) {
      setBarFoilKey((k) => k + 1);
    }
  }, [artist]);

  const allArtistEvents = useMemo(
    () => selectEventsForArtist(deferredSelectorInput, route.params.artistId),
    [deferredSelectorInput, route.params.artistId]
  );

  const scoreExplanation = useMemo(
    () =>
      selectArtistScoreExplanation(
        deferredSelectorInput,
        route.params.artistId
      ),
    [deferredSelectorInput, route.params.artistId]
  );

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

  useEffect(() => {
    setActiveTab(
      upcomingEvents.length === 0 && pastEvents.length > 0 ? 'past' : 'upcoming'
    );
    setBioExpanded(false);
    setScoreModalVisible(false);
    scrollY.setValue(0);
  }, [route.params.artistId, scrollY]);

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

  // `hideRating={true}` prevents repeating the artist's own rating buttons on every gig card
  const renderEventItem = useCallback(
    ({ item }: { item: ScoredEvent }) => (
      <View style={styles.eventItemWrap}>
        <EventCard
          scored={item}
          homeCity={deferredSelectorInput.homeLocation.city}
          focusedArtistId={route.params.artistId}
          hideRating
          onPressEvent={handleOpenEvent}
          onPressArtist={handleOpenArtist}
          onToggleArtistStatus={toggleArtistStatus}
          onToggleIntent={toggleEventIntent}
        />
      </View>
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

  const handleToggleMainArtistStatus = useCallback(
    (targetStatus: ToggleableArtistStatus) => {
      if (!artist) return;
      if (isEphemeralArtist) {
        const nextStatus =
          artist.status === targetStatus ? 'neutral' : targetStatus;
        rateTunerArtist(artist, nextStatus);
      } else {
        toggleArtistStatus(artist.id, targetStatus);
      }
    },
    [isEphemeralArtist, artist, rateTunerArtist, toggleArtistStatus]
  );

  const eventTabs = useMemo<UnderlineTabItem<EventsTab>[]>(
    () => [
      { key: 'upcoming', label: 'PRÓXIMOS', count: upcomingEvents.length },
      { key: 'past', label: 'PASADOS', count: pastEvents.length },
    ],
    [upcomingEvents.length, pastEvents.length]
  );

  if (!artist) {
    return (
      <View style={styles.container}>
        <DetailImmersiveHeader
          variant="photo"
          onBack={() => navigation.goBack()}
          fallbackTag="ARTISTA"
        />
        <View style={styles.missing}>
          <Text style={styles.missingText}>Artista no encontrado.</Text>
        </View>
      </View>
    );
  }

  const showingDeezerPhoto = Boolean(deezerPhotoUrl && !deezerPhotoError);
  const artistPhotoUrl = showingDeezerPhoto
    ? deezerPhotoUrl
    : !fallbackPhotoError
    ? fallbackEventPhotoUrl
    : null;

  const displayedEvents =
    activeTab === 'upcoming' ? upcomingEvents : pastEvents;
  const thermalBarColor = getArtistThermalColor(artist.status, thermal);

  const listHeader = (
    <View>
      {/* Hero fotográfico full-bleed unificado 252px (scrollea con el contenido) */}
      <DetailImmersiveHeader
        variant="photo"
        hideTopControls
        imageUrl={artistPhotoUrl}
        imagePosition="top"
        imageAspectHint="square"
        onImageError={() => {
          if (showingDeezerPhoto) {
            setDeezerPhotoError(true);
          } else {
            setFallbackPhotoError(true);
          }
        }}
        fallbackVariant="artist"
        fallbackSeed={artist.name}
        fallbackTag={artist.tags[0] ?? 'ARTISTA'}
      />

      {/* Bloque superior (identidad + géneros + similares + Play/Rating + Spotify/YouTube + UnderlineTabs) */}
      <View style={styles.fixedHeader}>
        <View style={styles.mainInfoRow}>
          <View
            style={[styles.mainThermalBar, { backgroundColor: thermalBarColor }]}
          >
            <ThermalBarFoil
              triggerKey={barFoilKey}
              playOnMount={artist.status === 'idol'}
            />
          </View>

          <View style={styles.mainInfoContent}>
            <Text style={styles.entityKicker}>ARTISTA</Text>

            <BalatroVoteCard
              entityId={artist.id}
              status={artist.status}
              style={styles.identityBlock}
            >
              <View style={styles.identityRow}>
                <ArtistPreviewButton artistName={artist.name} size="md" />
                <Text style={styles.artistName} numberOfLines={2}>
                  {artist.name}
                </Text>
                <RatingControls
                  status={artist.status}
                  onToggle={handleToggleMainArtistStatus}
                  artistName={artist.name}
                  variant="icons"
                />
              </View>

              {artist.tags.length > 0 && (
                <Text style={styles.tagsLine} numberOfLines={1}>
                  {artist.tags.slice(0, 4).join(' · ')}
                </Text>
              )}

              {artist.similarArtists && artist.similarArtists.length > 0 && (
                <Text style={styles.similarLine} numberOfLines={1}>
                  ≈ {artist.similarArtists.slice(0, 4).join(' · ')}
                </Text>
              )}

              {artist.bio ? (
                <Pressable onPress={() => setBioExpanded((prev) => !prev)}>
                  <Text
                    style={styles.bio}
                    numberOfLines={bioExpanded ? undefined : 2}
                  >
                    {artist.bio}
                  </Text>
                </Pressable>
              ) : null}
            </BalatroVoteCard>

            {/* Accesos compactos a Spotify / YouTube estrictamente monocromos */}
            <View style={styles.externalRow}>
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
                  styles.externalBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Buscar ${artist.name} en Spotify`}
              >
                <Ionicons
                  name="musical-notes"
                  size={13}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.externalBtnText} numberOfLines={1}>
                  SPOTIFY
                </Text>
              </Pressable>

              <Pressable
                onPress={() =>
                  void openExternalUrl(buildYouTubeLiveSearchUrl(artist.name))
                }
                style={({ pressed }) => [
                  styles.externalBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Directos de ${artist.name} en YouTube`}
              >
                <Ionicons
                  name="logo-youtube"
                  size={13}
                  color={COLORS.textPrimary}
                />
                <Text style={styles.externalBtnText} numberOfLines={1}>
                  YOUTUBE
                </Text>
              </Pressable>
            </View>
          </View>
        </View>

        <UnderlineTabs
          tabs={eventTabs}
          activeKey={activeTab}
          onChange={setActiveTab}
        />
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <DetailFloatingTopBar
        onBack={() => navigation.goBack()}
        scrollY={scrollY}
        scrolledTitle={artist.name}
        rightSlot={
          scoreExplanation ? (
            <Pressable
              onPress={() => setScoreModalVisible(true)}
              hitSlop={8}
              style={({ pressed }) => [
                styles.headerInfoBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Ver desglose de afinidad de ${artist.name}`}
            >
              <Ionicons
                name="information-circle-outline"
                size={18}
                color={COLORS.textSecondary}
              />
            </Pressable>
          ) : undefined
        }
      />

      {/* Vista scrollable completa: Hero 252px + info + tabs + conciertos */}
      <Animated.FlatList
        style={styles.eventsList}
        contentContainerStyle={[
          styles.eventsListContent,
          {
            paddingBottom:
              SPACING.xl +
              (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
          },
        ]}
        ListHeaderComponent={listHeader}
        data={displayedEvents}
        keyExtractor={keyExtractor}
        renderItem={renderEventItem}
        scrollEnabled={!isFaderDragging}
        onScroll={handleScroll}
        scrollEventThrottle={16}
        ListEmptyComponent={
          <View style={styles.eventItemWrap}>
            <View style={styles.emptyBox}>
              <Text style={styles.emptyText}>
                {activeTab === 'upcoming'
                  ? `No hay fechas próximas activas para ${artist.name}.`
                  : `No hay conciertos pasados registrados para ${artist.name}.`}
              </Text>
            </View>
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
  headerInfoBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(6, 6, 8, 0.76)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  fixedHeader: {
    backgroundColor: COLORS.background,
    marginBottom: 14,
  },
  mainInfoRow: {
    flexDirection: 'row',
    alignItems: 'stretch',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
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
  },
  identityBlock: {
    gap: 4,
  },
  identityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  artistName: {
    ...TYPOGRAPHY.heroTitle,
    fontSize: 29,
    lineHeight: 32,
    color: COLORS.textPrimary,
    flex: 1,
  },
  tagsLine: {
    fontSize: 13.5,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  similarLine: {
    fontSize: 13.5,
    color: COLORS.textMuted,
  },
  bio: {
    fontSize: 14,
    color: COLORS.textSecondary,
    lineHeight: 20,
    marginTop: 2,
  },
  externalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  externalBtn: {
    flex: 1,
    height: 42,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    paddingHorizontal: 14,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  externalBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14.5,
    lineHeight: 18,
    letterSpacing: 1.0,
    color: COLORS.textPrimary,
  },
  eventsList: {
    flex: 1,
  },
  eventsListContent: {},
  eventItemWrap: {
    paddingHorizontal: 16,
  },
  emptyBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.sm,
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
  // Industrial monochrome breakdown modal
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
    maxHeight: '78%',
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
  },
  modalScoreBadge: {
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    backgroundColor: COLORS.background,
  },
  modalScoreValue: {
    fontSize: 12,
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
    color: COLORS.textPrimary,
  },
  scoreRowDetail: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
    lineHeight: 16,
  },
  scoreRowDetailNeg: {
    fontSize: 11.5,
    color: COLORS.discardFeedback,
    lineHeight: 16,
  },
  scoreRowNote: {
    fontSize: 11,
    color: COLORS.textMuted,
    marginTop: 1,
  },
  tagBreakdownList: {
    gap: 2,
  },
  scoreRowPts: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  ptsPositive: {
    color: COLORS.textPrimary,
  },
  ptsNegative: {
    color: COLORS.discardFeedback,
  },
  upcomingScoreBlock: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingTop: 10,
    gap: 6,
  },
  upcomingScoreTitle: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 11.5,
    letterSpacing: 0.9,
    color: COLORS.textMuted,
  },
  upcomingScoreRow: {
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
  upcomingScoreInfo: {
    flex: 1,
    gap: 1,
  },
  upcomingScoreCity: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  upcomingScoreFormula: {
    fontSize: 11,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  upcomingScoreTotal: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  pressed: {
    opacity: 0.72,
  },
});
