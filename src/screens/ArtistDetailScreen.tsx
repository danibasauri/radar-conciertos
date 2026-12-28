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
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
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
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  heatIntensityToColor,
  isWorkdayEvent,
  normalizeHeatIntensity,
} from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { useAudioPreviewActions } from '../state/AudioPreviewContext';
import { isEventPast } from '../state/search';
import {
  selectArtistScoreExplanation,
  selectEventsForArtist,
  type ArtistScoreExplanation,
} from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type { Artist, ScoredEvent } from '../types';
import {
  buildSpotifySearchUrl,
  buildYouTubeLiveSearchUrl,
  openExternalUrl,
} from '../utils/deepLinks';
import {
  formatDistanceKm,
  formatShortDateKey,
  getTodayDateKey,
} from '../utils/format';
import {
  fetchArtistImageUrl,
  getCachedArtistImageUrl,
} from '../utils/musicPreview';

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
                          .join(', ')} (👎)`
                      : 'Coincidencia con varios artistas marcados como 👎'}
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
                {artist.status === 'love' || artist.status === 'like' ? (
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
                  </View>
                ) : (
                  <Text style={styles.scoreRowDetail}>
                    {scoreExplanation.tagDetails.length === 0
                      ? 'Sin tags cargados todavía'
                      : 'Ningún tag coincide con tus artistas love/like'}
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
  const { state, setArtistStatus, toggleArtistStatus, toggleEventIntent } =
    useAppState();
  const { toggleArtistPreview } = useAudioPreviewActions();

  const artist = state.artistsById[route.params.artistId];
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const [scoreModalVisible, setScoreModalVisible] = useState(false);
  const [bioExpanded, setBioExpanded] = useState(false);
  const [deezerPhotoUrl, setDeezerPhotoUrl] = useState<string | null>(() =>
    artist ? getCachedArtistImageUrl(artist.name) : null
  );
  const [photoError, setPhotoError] = useState(false);

  useEffect(() => {
    setPhotoError(false);
    if (!artist?.name) {
      setDeezerPhotoUrl(null);
      return;
    }
    const cached = getCachedArtistImageUrl(artist.name);
    setDeezerPhotoUrl(cached);
    if (cached) return;

    const controller = new AbortController();
    void fetchArtistImageUrl(artist.name, controller.signal).then((url) => {
      if (!controller.signal.aborted && url) {
        setDeezerPhotoUrl(url);
      }
    });
    return () => {
      controller.abort();
    };
  }, [artist?.id, artist?.name]);

  useLayoutEffect(() => {
    if (artist?.name) {
      navigation.setOptions({ title: artist.name });
    }
  }, [navigation, artist?.name]);

  const selectorInput = useMemo(
    () => ({
      artistsById: state.artistsById,
      venuesById: state.venuesById,
      eventsById: state.eventsById,
      homeLocation: state.homeLocation,
      scoringWeights: state.scoringWeights,
      dislikedStyles: state.onboardingProfile.dislikedStyles,
    }),
    [
      state.artistsById,
      state.venuesById,
      state.eventsById,
      state.homeLocation,
      state.scoringWeights,
      state.onboardingProfile.dislikedStyles,
    ]
  );

  const allArtistEvents = useMemo(
    () => selectEventsForArtist(selectorInput, route.params.artistId),
    [selectorInput, route.params.artistId]
  );

  const scoreExplanation = useMemo(
    () => selectArtistScoreExplanation(selectorInput, route.params.artistId),
    [selectorInput, route.params.artistId]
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

  const handleOpenVenue = useCallback(
    (venueId: string) => {
      navigation.navigate('VenueDetail', { venueId });
    },
    [navigation]
  );

  const keyExtractor = useCallback((item: ScoredEvent) => item.event.id, []);

  const renderEventItem = useCallback(
    ({ item }: { item: ScoredEvent }) => (
      <EventCard
        scored={item}
        homeCity={state.homeLocation.city}
        onPressEvent={handleOpenEvent}
        onPressArtist={handleOpenArtist}
        onPressVenue={handleOpenVenue}
        onToggleArtistStatus={toggleArtistStatus}
        onToggleIntent={toggleEventIntent}
      />
    ),
    [
      state.homeLocation.city,
      handleOpenEvent,
      handleOpenArtist,
      handleOpenVenue,
      toggleArtistStatus,
      toggleEventIntent,
    ]
  );

  if (!artist) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Artista no encontrado.</Text>
      </View>
    );
  }

  const baseScoreColor =
    artist.status === 'muted'
      ? COLORS.muted
      : scoreExplanation && scoreExplanation.localBaseScore > 0
      ? heatIntensityToColor(
          normalizeHeatIntensity(
            scoreExplanation.localBaseScore,
            state.scoringWeights
          ),
          true
        )
      : COLORS.border;

  const fallbackEventPhotoUrl = useMemo(() => {
    for (const item of [...upcomingEvents, ...pastEvents]) {
      if (item.event.lineup.length === 1 && item.event.imageUrl) {
        return item.event.imageUrl;
      }
    }
    return null;
  }, [upcomingEvents, pastEvents]);

  const artistPhotoUrl = !photoError
    ? deezerPhotoUrl ?? fallbackEventPhotoUrl
    : null;
  const hasPastEvents = pastEvents.length > 0;
  const effectiveTab: EventsTab = hasPastEvents ? activeTab : 'upcoming';
  const displayedEvents =
    effectiveTab === 'upcoming' ? upcomingEvents : pastEvents;

  return (
    <View style={styles.container}>
      {/* Cabecera fija compacta (el nombre del artista ya está en el header nativo) */}
      <View style={styles.fixedHeader}>
        <View style={styles.heroCard}>
          {/* Fila 1: foto cuadrada + géneros/bio en el centro + puntuación clicable a la derecha */}
          <View style={styles.topRow}>
            {artistPhotoUrl && (
              <Image
                source={{ uri: artistPhotoUrl }}
                style={styles.artistPhoto}
                contentFit="cover"
                cachePolicy="memory-disk"
                transition={150}
                onError={() => setPhotoError(true)}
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
              <Pressable
                onPress={() => setScoreModalVisible(true)}
                style={({ pressed }) => [
                  styles.scoreBox,
                  artistPhotoUrl && styles.scoreBoxTall,
                  { borderColor: baseScoreColor },
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={
                  artist.status === 'muted'
                    ? 'Artista silenciado. Ver desglose'
                    : `${scoreExplanation.localBaseScore} puntos. Ver desglose`
                }
              >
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
            )}
          </View>

          {/* Fila 2: escucha rápida (1 toque) + enlaces compactos Spotify y YouTube */}
          <View style={styles.listenLinksRow}>
            <View style={styles.previewTriggerGroup}>
              <ArtistPreviewButton artistName={artist.name} size="sm" />
              <Pressable
                onPress={() => {
                  void toggleArtistPreview(artist.name);
                }}
                style={({ pressed }) => [
                  styles.listenTextBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={`Escuchar preview de ${artist.name}`}
              >
                <Text style={styles.listenText} numberOfLines={1}>
                  Escuchar
                </Text>
              </Pressable>
            </View>

            <View style={styles.externalLinksGroup}>
              <Pressable
                onPress={() =>
                  void openExternalUrl(buildSpotifySearchUrl(artist.name))
                }
                style={({ pressed }) => [
                  styles.linkPill,
                  styles.spotifyBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Buscar ${artist.name} en Spotify`}
              >
                <Ionicons name="musical-notes" size={13} color="#0A1A10" />
                <Text style={styles.spotifyText}>Spotify</Text>
              </Pressable>

              <Pressable
                onPress={() =>
                  void openExternalUrl(buildYouTubeLiveSearchUrl(artist.name))
                }
                style={({ pressed }) => [
                  styles.linkPill,
                  styles.youtubeBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="link"
                accessibilityLabel={`Directos de ${artist.name} en YouTube`}
              >
                <Ionicons name="logo-youtube" size={13} color="#FFFFFF" />
                <Text style={styles.youtubeText}>YouTube</Text>
              </Pressable>
            </View>
          </View>

          {/* Barra inline de preview (solo aparece al reproducir, con salto 1/5) */}
          <ArtistPreviewInlineBar artistNames={artist.name} />

          {/* Fila 3: valoración directa sin label redundante */}
          <ArtistStatusBar
            compact
            status={artist.status}
            onChange={(nextStatus) => setArtistStatus(artist.id, nextStatus)}
          />
        </View>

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
          { paddingBottom: Math.max(insets.bottom, SPACING.lg) },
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
    justifyContent: 'space-between',
    gap: SPACING.xs,
  },
  previewTriggerGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  listenTextBtn: {
    paddingVertical: 4,
    paddingRight: 4,
  },
  listenText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  externalLinksGroup: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  linkPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 6.5,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
  },
  spotifyBtn: {
    backgroundColor: COLORS.spotify,
  },
  spotifyText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#0A1A10',
  },
  youtubeBtn: {
    backgroundColor: COLORS.youtube,
  },
  youtubeText: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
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
