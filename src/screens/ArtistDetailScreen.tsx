import { Ionicons } from '@expo/vector-icons';
import { useNavigation, useRoute, type RouteProp } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ArtistPreviewTrackList } from '../components/ArtistPreviewControls';
import { ArtistStatusBar } from '../components/ArtistStatusBar';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  heatIntensityToColor,
  isWorkdayEvent,
  normalizeHeatIntensity,
} from '../scoring';
import { useAppState } from '../state/AppStateContext';
import { isEventPast } from '../state/search';
import {
  selectArtistScoreExplanation,
  selectEventsForArtist,
} from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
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

type DetailRoute = RouteProp<RootStackParamList, 'ArtistDetail'>;
type NavProp = NativeStackNavigationProp<RootStackParamList>;

function formatSignedPoints(pts: number): string {
  if (pts > 0) return `+${pts}`;
  return String(pts);
}

export const ArtistDetailScreen: React.FC = () => {
  const route = useRoute<DetailRoute>();
  const navigation = useNavigation<NavProp>();
  const { state, setArtistStatus, toggleArtistStatus, toggleEventIntent } =
    useAppState();

  const artist = state.artistsById[route.params.artistId];
  const todayKey = useMemo(() => getTodayDateKey(), []);
  const [showAllPast, setShowAllPast] = useState(false);
  const [scoreInfoExpanded, setScoreInfoExpanded] = useState(true);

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
    const upcoming: typeof allArtistEvents = [];
    const past: typeof allArtistEvents = [];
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

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
    >
      <View style={styles.heroCard}>
        <Text style={styles.name}>{artist.name}</Text>

        {artist.tags.length > 0 && (
          <View style={styles.tagsWrap}>
            {artist.tags.map((tag) => (
              <View key={tag} style={styles.tagPill}>
                <Text style={styles.tagText}>#{tag}</Text>
              </View>
            ))}
          </View>
        )}

        {artist.bio && <Text style={styles.bio}>{artist.bio}</Text>}

        <View style={styles.statusSection}>
          <Text style={styles.sectionLabel}>Nivel de interés</Text>
          <ArtistStatusBar
            status={artist.status}
            onChange={(nextStatus) => setArtistStatus(artist.id, nextStatus)}
          />
        </View>

        {/* Escucha rápida de previews (30s) */}
        <ArtistPreviewTrackList artistName={artist.name} />

        {/* Deep links a Spotify y YouTube Live */}
        <View style={styles.linksRow}>
          <Pressable
            onPress={() => openExternalUrl(buildSpotifySearchUrl(artist.name))}
            style={({ pressed }) => [
              styles.deepLinkBtn,
              styles.spotifyBtn,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="musical-notes" size={16} color="#0A1A10" />
            <Text style={styles.spotifyText}>Buscar en Spotify</Text>
          </Pressable>

          <Pressable
            onPress={() => openExternalUrl(buildYouTubeLiveSearchUrl(artist.name))}
            style={({ pressed }) => [
              styles.deepLinkBtn,
              styles.youtubeBtn,
              pressed && styles.pressed,
            ]}
          >
            <Ionicons name="logo-youtube" size={16} color="#FFFFFF" />
            <Text style={styles.youtubeText}>Directos en YouTube</Text>
          </Pressable>
        </View>
      </View>

      {/* Desglose transparente del cálculo de puntuación */}
      {scoreExplanation && (
        <View style={styles.scoreCard}>
          <Pressable
            onPress={() => setScoreInfoExpanded((prev) => !prev)}
            style={styles.scoreHeader}
            accessibilityRole="button"
          >
            <View style={styles.scoreHeaderLeft}>
              <Ionicons
                name="analytics-outline"
                size={15}
                color={COLORS.accent}
              />
              <View style={styles.scoreHeaderTitles}>
                <Text style={styles.scoreHeaderTitle}>
                  Cálculo de puntuación
                </Text>
                <Text style={styles.scoreHeaderSubtitle}>
                  {artist.status === 'muted'
                    ? 'Silenciado · no aparece en el Radar'
                    : 'Afinidad base local (≤ 15 km)'}
                </Text>
              </View>
            </View>

            <View style={styles.scoreHeaderRight}>
              <View
                style={[styles.scoreTotalBadge, { borderColor: baseScoreColor }]}
              >
                <Text style={styles.scoreTotalValue}>
                  {artist.status === 'muted'
                    ? 'OFF'
                    : `${formatSignedPoints(scoreExplanation.localBaseScore)} pts`}
                </Text>
              </View>
              <Ionicons
                name={scoreInfoExpanded ? 'chevron-up' : 'chevron-down'}
                size={16}
                color={COLORS.textMuted}
              />
            </View>
          </Pressable>

          {scoreInfoExpanded && (
            <View style={styles.scoreBody}>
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

              {/* 2. Tags positivos (solo para artistas neutral/suggested) */}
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
                            {scoreExplanation.caps.maxPositiveTagAffinity} (sin
                            tope: +{scoreExplanation.positiveTagUncapped})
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

              {/* 3. Penalización por tags/categorías (si existe) */}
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
                      <Text style={styles.scoreRowTitle}>
                        Escena / Co-billing
                      </Text>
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

              {/* 5. Historial en directo ("Me cuadra" / "Fui" / "Paso") */}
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

              {/* 6. Resultado en sus próximas fechas (aplicando distancia + laborable + cartel) */}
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
                        onPress={() => handleOpenEvent(item.event.id)}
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
            </View>
          )}
        </View>
      )}

      <Text style={styles.eventsTitle}>
        Próximos conciertos ({upcomingEvents.length})
      </Text>

      {upcomingEvents.length === 0 ? (
        <View style={styles.emptyBox}>
          <Text style={styles.emptyText}>
            No hay fechas próximas activas para {artist.name}.
          </Text>
        </View>
      ) : (
        upcomingEvents.map((item) => (
          <EventCard
            key={item.event.id}
            scored={item}
            homeCity={state.homeLocation.city}
            onPressEvent={handleOpenEvent}
            onPressArtist={handleOpenArtist}
            onPressVenue={handleOpenVenue}
            onToggleArtistStatus={toggleArtistStatus}
            onToggleIntent={toggleEventIntent}
          />
        ))
      )}

      {pastEvents.length > 0 && (
        <View style={styles.pastSection}>
          <Text style={styles.eventsTitle}>
            Historial pasado ({pastEvents.length})
          </Text>
          {(showAllPast ? pastEvents : pastEvents.slice(0, 5)).map((item) => (
            <EventCard
              key={item.event.id}
              scored={item}
              homeCity={state.homeLocation.city}
              onPressEvent={handleOpenEvent}
              onPressArtist={handleOpenArtist}
              onPressVenue={handleOpenVenue}
              onToggleArtistStatus={toggleArtistStatus}
              onToggleIntent={toggleEventIntent}
            />
          ))}
          {pastEvents.length > 5 && (
            <Pressable
              onPress={() => setShowAllPast((prev) => !prev)}
              style={({ pressed }) => [
                styles.showMorePastBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.showMorePastText}>
                {showAllPast
                  ? 'Mostrar menos'
                  : `Ver las ${pastEvents.length} fechas pasadas`}
              </Text>
            </Pressable>
          )}
        </View>
      )}
    </ScrollView>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  content: {
    padding: SPACING.lg,
    paddingBottom: SPACING.xl,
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
    marginBottom: SPACING.md,
  },
  name: {
    fontSize: 26,
    fontWeight: '800',
    color: COLORS.text,
  },
  tagsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tagPill: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  tagText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  bio: {
    fontSize: 14,
    color: COLORS.textMuted,
    lineHeight: 20,
  },
  statusSection: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  linksRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  deepLinkBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 11,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
  },
  spotifyBtn: {
    backgroundColor: COLORS.spotify,
  },
  spotifyText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#0A1A10',
  },
  youtubeBtn: {
    backgroundColor: COLORS.youtube,
  },
  youtubeText: {
    fontSize: 13,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  scoreCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: SPACING.lg,
    overflow: 'hidden',
  },
  scoreHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  scoreHeaderLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scoreHeaderTitles: {
    flex: 1,
    gap: 1,
  },
  scoreHeaderTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  scoreHeaderSubtitle: {
    fontSize: 11,
    color: COLORS.textSubtle,
  },
  scoreHeaderRight: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  scoreTotalBadge: {
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    backgroundColor: COLORS.bg,
  },
  scoreTotalValue: {
    fontSize: 12,
    fontWeight: '800',
    color: COLORS.text,
    fontVariant: ['tabular-nums'],
  },
  scoreBody: {
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    gap: 10,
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
    fontSize: 12.5,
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
    fontSize: 13,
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
  eventsTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
    marginBottom: SPACING.md,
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
  },
  pastSection: {
    marginTop: SPACING.lg,
  },
  showMorePastBtn: {
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    marginTop: SPACING.xs,
  },
  showMorePastText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.accent,
  },
  pressed: {
    opacity: 0.8,
  },
});
