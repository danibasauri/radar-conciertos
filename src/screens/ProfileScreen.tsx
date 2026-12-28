import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { ArtistQuickActions } from '../components/ArtistQuickActions';
import { EventCard } from '../components/EventCard';
import type { RootStackParamList } from '../navigation/AppNavigator';
import {
  TOP_TAB_BAR_HEIGHT,
  useTabBarVisibility,
} from '../navigation/TabBarVisibilityContext';
import { useAppState } from '../state/AppStateContext';
import {
  selectAttendedEvents,
  selectInterestedEvents,
  selectLearnedTagsProfile,
  selectPassedEvents,
} from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import { confirmAction } from '../utils/confirm';
import { exportScoringDebugJson } from '../utils/debugExport';
import {
  setFeedbackPreferences,
  triggerInteractionFeedback,
  useFeedbackPreferences,
} from '../utils/feedback';
import { formatEventDate, getTodayDateKey } from '../utils/format';
import { clearArtistPreviewCache } from '../utils/musicPreview';
import { computeRadarLevel } from '../utils/radarLevel';

type NavProp = NativeStackNavigationProp<RootStackParamList>;
type ArtistTab = 'love' | 'like' | 'muted';

export const ProfileScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const {
    state,
    adapters,
    toggleArtistStatus,
    toggleEventIntent,
    openTuner,
    refreshLocation,
    resetUserOverrides,
  } = useAppState();

  const [artistTab, setArtistTab] = useState<ArtistTab>('love');
  const [showPassedEvents, setShowPassedEvents] = useState(false);
  const [showAllAttended, setShowAllAttended] = useState(false);
  const [exportingDebug, setExportingDebug] = useState(false);
  const [debugStatusMessage, setDebugStatusMessage] = useState<string | null>(
    null
  );
  const [lastDebugJson, setLastDebugJson] = useState<string | null>(null);
  const [debugModalVisible, setDebugModalVisible] = useState(false);
  const { onScrollForTabBar, showTabBar } = useTabBarVisibility();
  const feedbackPrefs = useFeedbackPreferences();
  const todayKey = useMemo(() => getTodayDateKey(), []);

  useFocusEffect(
    useCallback(() => {
      showTabBar();
    }, [showTabBar])
  );

  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';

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

  const interestedEvents = useMemo(
    () => selectInterestedEvents(selectorInput, todayKey),
    [selectorInput, todayKey]
  );
  const attendedEvents = useMemo(
    () => selectAttendedEvents(selectorInput),
    [selectorInput]
  );
  const passedEvents = useMemo(
    () => selectPassedEvents(selectorInput),
    [selectorInput]
  );
  const learnedTags = useMemo(
    () => selectLearnedTagsProfile(selectorInput),
    [
      state.artistsById,
      state.eventsById,
      state.onboardingProfile.dislikedStyles,
    ]
  );

  const artistBuckets = useMemo(() => {
    const all = Object.values(state.artistsById);
    const love = all
      .filter((a) => a.status === 'love')
      .sort((a, b) => a.name.localeCompare(b.name));
    const like = all
      .filter((a) => a.status === 'like')
      .sort((a, b) => a.name.localeCompare(b.name));
    const muted = all
      .filter((a) => a.status === 'muted')
      .sort((a, b) => a.name.localeCompare(b.name));
    return { love, like, muted };
  }, [state.artistsById]);

  const radarLevel = useMemo(
    () =>
      computeRadarLevel({
        artistsById: state.artistsById,
        eventsById: state.eventsById,
      }),
    [state.artistsById, state.eventsById]
  );

  const visibleArtists = artistBuckets[artistTab];

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation]
  );

  const handleOpenVenue = useCallback(
    (venueId: string) => {
      navigation.navigate('VenueDetail', { venueId });
    },
    [navigation]
  );

  const handleConfirmReset = () => {
    confirmAction(
      'Reiniciar perfil de gustos',
      'Se borrarán todos tus artistas guardados (love, like, silenciados), semillas e intenciones de conciertos para empezar desde cero.',
      'Reiniciar todo',
      () => {
        void resetUserOverrides({ reopenOnboarding: true });
      }
    );
  };

  const handleExportDebugJson = useCallback(async () => {
    if (exportingDebug) return;
    setExportingDebug(true);
    setDebugStatusMessage(null);
    try {
      const res = await exportScoringDebugJson(selectorInput, {
        todayKey,
        feedGeneratedAt: state.feedGeneratedAt,
        locationSource: state.locationSource,
      });
      setDebugStatusMessage(res.summary);
      if (res.json) {
        setLastDebugJson(res.json);
      }
    } catch (err) {
      setDebugStatusMessage(
        err instanceof Error
          ? `Error al exportar: ${err.message}`
          : 'No se pudo exportar el JSON de puntuaciones.'
      );
    } finally {
      setExportingDebug(false);
    }
  }, [
    exportingDebug,
    selectorInput,
    todayKey,
    state.feedGeneratedAt,
    state.locationSource,
  ]);

  const handleClearPreviewCache = useCallback(async () => {
    await clearArtistPreviewCache();
    setDebugStatusMessage(
      'Caché de previews limpiada. Las próximas escuchas se recargarán de cero.'
    );
  }, []);

  return (
    <View style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: insets.top + TOP_TAB_BAR_HEIGHT + SPACING.md,
            paddingBottom: Math.max(insets.bottom, SPACING.xl),
          },
        ]}
        onScroll={onScrollForTabBar}
        scrollEventThrottle={64}
      >
        {/* Cabecera */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.title}>Mi Perfil</Text>
            <Text style={styles.subtitle}>
              {artistBuckets.love.length} love · {artistBuckets.like.length} like ·{' '}
              {interestedEvents.length}{' '}
              {interestedEvents.length === 1 ? 'plan' : 'planes'}
              {attendedEvents.length > 0
                ? ` · ${attendedEvents.length} ${
                    attendedEvents.length === 1 ? 'fui' : 'asistidos'
                  }`
                : ''}
            </Text>
          </View>

          <Pressable
            onPress={handleConfirmReset}
            style={({ pressed }) => [styles.iconBtn, pressed && styles.pressed]}
            accessibilityLabel="Reiniciar perfil de gustos"
          >
            <Ionicons name="refresh-outline" size={18} color={COLORS.textMuted} />
          </Pressable>
        </View>
        {/* 0. Ubicación actual */}
        <View style={styles.locationCard}>
          <View style={styles.locationInfo}>
            <Ionicons
              name={state.locationSource === 'gps' ? 'navigate' : 'location-outline'}
              size={16}
              color={state.locationSource === 'gps' ? COLORS.going : COLORS.textMuted}
            />
            <View style={styles.locationTextCol}>
              <Text style={styles.locationTitle} numberOfLines={1}>
                {state.homeLocation.city}
              </Text>
              <Text style={styles.locationMeta}>
                {state.locationSource === 'gps'
                  ? 'Ubicación GPS activa'
                  : 'Ubicación por defecto (Basauri)'}
              </Text>
            </View>
          </View>

          <Pressable
            onPress={() => {
              void refreshLocation();
            }}
            disabled={state.locationLoading}
            style={({ pressed }) => [
              styles.locationBtn,
              pressed && styles.pressed,
            ]}
          >
            {state.locationLoading ? (
              <ActivityIndicator size="small" color={COLORS.accent} />
            ) : (
              <>
                <Ionicons name="locate-outline" size={14} color={COLORS.accent} />
                <Text style={styles.locationBtnText}>Actualizar</Text>
              </>
            )}
          </Pressable>
        </View>

        {/* 0.5 Nivel de calibración + preferencias discretas de tacto/sonido */}
        <View style={styles.radarLevelCard}>
          <View style={styles.radarLevelTop}>
            <View style={styles.radarLevelBadgeRow}>
              <View style={styles.radarLevelPill}>
                <Ionicons name="radio" size={11} color="#D8CEFF" />
                <Text style={styles.radarLevelPillText}>
                  Nv. {radarLevel.level}
                </Text>
              </View>
              <Text style={styles.radarLevelTitle}>{radarLevel.title}</Text>
            </View>
            <Text style={styles.radarLevelXp}>
              {radarLevel.nextLevelXp !== null
                ? `${radarLevel.xp}/${radarLevel.nextLevelXp} pts`
                : `${radarLevel.xp} pts · Máx`}
            </Text>
          </View>

          <View style={styles.radarLevelTrack}>
            <View
              style={[
                styles.radarLevelFill,
                { width: `${Math.round(radarLevel.progress * 100)}%` },
              ]}
            />
          </View>

          <View style={styles.feedbackPrefsRow}>
            <Pressable
              onPress={() => {
                const next = !feedbackPrefs.hapticsEnabled;
                setFeedbackPreferences({ hapticsEnabled: next });
                if (next) {
                  triggerInteractionFeedback('like');
                }
              }}
              style={({ pressed }) => [
                styles.prefChip,
                feedbackPrefs.hapticsEnabled && styles.prefChipActive,
                pressed && styles.pressed,
              ]}
              accessibilityRole="switch"
              accessibilityState={{ checked: feedbackPrefs.hapticsEnabled }}
            >
              <Ionicons
                name="phone-portrait-outline"
                size={13}
                color={
                  feedbackPrefs.hapticsEnabled ? '#D8CEFF' : COLORS.textSubtle
                }
              />
              <Text
                style={[
                  styles.prefChipText,
                  feedbackPrefs.hapticsEnabled && styles.prefChipTextActive,
                ]}
              >
                Vibración táctil
              </Text>
            </Pressable>
          </View>
        </View>

        {/* 1. Afinador IA */}
        <View style={styles.tunerCard}>
          <View style={styles.tunerTop}>
            <View style={styles.providerPill}>
              <Ionicons name="sparkles" size={12} color="#D8CEFF" />
              <Text style={styles.providerPillText}>
                {isGeminiProvider ? 'Afinador Gemini AI' : 'Afinador IA (Mock)'}
              </Text>
            </View>
            <Text style={styles.tunerRoundLabel}>
              {state.onboardingCompleted
                ? `Ronda ${state.tunerRoundIndex + 1}`
                : 'Sin calibrar'}
            </Text>
          </View>

          <Text style={styles.tunerTitle}>Calibra tu radar musical</Text>
          <Text style={styles.tunerDesc}>
            Descubre artistas afines, resuelve dudas con señales mixtas o limpia
            ruido de tu agenda en un toque.
          </Text>

          <View style={styles.tunerActions}>
            <Pressable
              onPress={() => openTuner('affinity')}
              style={({ pressed }) => [
                styles.tunerPrimaryBtn,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="sparkles" size={15} color="#FFFFFF" />
              <Text style={styles.tunerPrimaryText}>Afinidad</Text>
            </Pressable>

            <Pressable
              onPress={handleConfirmReset}
              style={({ pressed }) => [
                styles.tunerSecondaryBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.tunerSecondaryText}>Reiniciar</Text>
            </Pressable>
          </View>

          <View style={styles.tunerQuickModesRow}>
            <Pressable
              onPress={() => openTuner('mixed')}
              style={({ pressed }) => [
                styles.tunerModeShortcut,
                styles.tunerModeShortcutMixed,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons
                name="git-compare-outline"
                size={14}
                color={COLORS.wouldGo}
              />
              <Text style={styles.tunerModeShortcutMixedText}>
                Resolver dudas
              </Text>
            </Pressable>

            <Pressable
              onPress={() => openTuner('noise')}
              style={({ pressed }) => [
                styles.tunerModeShortcut,
                styles.tunerModeShortcutNoise,
                pressed && styles.pressed,
              ]}
            >
              <Ionicons name="ban-outline" size={14} color={COLORS.muted} />
              <Text style={styles.tunerModeShortcutNoiseText}>
                Limpiar ruido
              </Text>
            </Pressable>
          </View>
        </View>

        {/* 2. Planes marcados (Me encaja) */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <MaterialCommunityIcons
                name="horse-variant"
                size={18}
                color={COLORS.going}
              />
              <Text style={styles.sectionTitle}>
                Planes marcados ({interestedEvents.length})
              </Text>
            </View>
          </View>

          {interestedEvents.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyCardText}>
                Todavía no has marcado ningún concierto o festival. Pulsa "Me
                cuadra" en el Radar para guardar tus planes aquí y calibrar tu
                disposición a viajar.
              </Text>
            </View>
          ) : (
            interestedEvents.map((item) => (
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

          {/* Eventos marcados como Paso (colapsable para poder deshacer) */}
          {passedEvents.length > 0 && (
            <View style={styles.passedBox}>
              <Pressable
                onPress={() => setShowPassedEvents((prev) => !prev)}
                style={styles.passedToggle}
              >
                <Text style={styles.passedToggleText}>
                  {passedEvents.length}{' '}
                  {passedEvents.length === 1
                    ? 'evento descartado (Paso)'
                    : 'eventos descartados (Paso)'}
                </Text>
                <Ionicons
                  name={showPassedEvents ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={COLORS.textMuted}
                />
              </Pressable>

              {showPassedEvents &&
                passedEvents.map((item) => (
                  <View key={item.event.id} style={styles.passedRow}>
                    <Pressable
                      onPress={() =>
                        navigation.navigate('EventDetail', {
                          eventId: item.event.id,
                        })
                      }
                      style={styles.passedInfo}
                    >
                      <Text style={styles.passedTitle} numberOfLines={1}>
                        {item.event.title}
                      </Text>
                      <Text style={styles.passedMeta} numberOfLines={1}>
                        {item.venue.name} · {formatEventDate(item.event.startsAt)}
                      </Text>
                    </Pressable>
                    <Pressable
                      onPress={() => toggleEventIntent(item.event.id, 'passed')}
                      style={({ pressed }) => [
                        styles.restoreBtn,
                        pressed && styles.pressed,
                      ]}
                    >
                      <Text style={styles.restoreBtnText}>Recuperar</Text>
                    </Pressable>
                  </View>
                ))}
            </View>
          )}
        </View>

        {/* 2b. Historial · Eventos a los que he ido */}
        {attendedEvents.length > 0 && (
          <View style={styles.section}>
            <View style={styles.sectionHeader}>
              <View style={styles.sectionTitleRow}>
                <Ionicons
                  name="checkmark-circle"
                  size={17}
                  color={COLORS.wouldGo}
                />
                <Text style={styles.sectionTitle}>
                  Eventos a los que he ido ({attendedEvents.length})
                </Text>
              </View>
            </View>

            {(showAllAttended
              ? attendedEvents
              : attendedEvents.slice(0, 4)
            ).map((item) => (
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

            {attendedEvents.length > 4 && (
              <Pressable
                onPress={() => setShowAllAttended((prev) => !prev)}
                style={({ pressed }) => [
                  styles.passedToggle,
                  styles.passedBox,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.passedToggleText}>
                  {showAllAttended
                    ? 'Mostrar menos'
                    : `Ver los ${attendedEvents.length} eventos asistidos`}
                </Text>
                <Ionicons
                  name={showAllAttended ? 'chevron-up' : 'chevron-down'}
                  size={16}
                  color={COLORS.textMuted}
                />
              </Pressable>
            )}
          </View>
        )}

        {/* 3. Tags aprendidos */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Ionicons name="pricetags" size={16} color={COLORS.accent} />
              <Text style={styles.sectionTitle}>Tags aprendidos</Text>
            </View>
          </View>

          <View style={styles.tagsCard}>
            {learnedTags.positive.length === 0 &&
            learnedTags.muted.length === 0 ? (
              <Text style={styles.emptyCardText}>
                Valora artistas con ❤️, 👍 o 🚫 para que el radar aprenda qué
                escenas y géneros potenciar o penalizar automáticamente.
              </Text>
            ) : (
              <>
                {learnedTags.positive.length > 0 && (
                  <View style={styles.tagGroup}>
                    <Text style={styles.tagGroupLabel}>
                      Escenas potenciadas ({learnedTags.positive.length})
                    </Text>
                    <View style={styles.tagWrap}>
                      {learnedTags.positive.slice(0, 14).map((tag) => (
                        <View key={tag.key} style={styles.positiveTagChip}>
                          <Text style={styles.positiveTagText}>
                            #{tag.label}
                          </Text>
                          <View style={styles.tagWeightBadge}>
                            <Text style={styles.tagWeightText}>
                              {tag.weight}
                            </Text>
                          </View>
                        </View>
                      ))}
                    </View>
                  </View>
                )}

                {learnedTags.muted.length > 0 && (
                  <View style={styles.tagGroup}>
                    <Text style={styles.tagGroupLabel}>
                      Estilos penalizados ({learnedTags.muted.length})
                    </Text>
                    <View style={styles.tagWrap}>
                      {learnedTags.muted.slice(0, 10).map((tag) => (
                        <View key={tag.key} style={styles.mutedTagChip}>
                          <Ionicons
                            name="ban"
                            size={11}
                            color={COLORS.muted}
                          />
                          <Text style={styles.mutedTagText}>#{tag.label}</Text>
                        </View>
                      ))}
                    </View>
                  </View>
                )}
              </>
            )}
          </View>
        </View>

        {/* 4. Tus artistas (Imprescindibles / Me gusta / Silenciados) */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Ionicons name="musical-notes" size={16} color={COLORS.love} />
              <Text style={styles.sectionTitle}>Tus artistas</Text>
            </View>
          </View>

          {/* Selector de segmento */}
          <View style={styles.artistTabsRow}>
            <ArtistSegmentButton
              label={`Love (${artistBuckets.love.length})`}
              icon="heart"
              active={artistTab === 'love'}
              color={COLORS.love}
              softBg={COLORS.loveSoft}
              onPress={() => setArtistTab('love')}
            />
            <ArtistSegmentButton
              label={`Like (${artistBuckets.like.length})`}
              icon="thumbs-up"
              active={artistTab === 'like'}
              color={COLORS.like}
              softBg={COLORS.likeSoft}
              onPress={() => setArtistTab('like')}
            />
            <ArtistSegmentButton
              label={`No (${artistBuckets.muted.length})`}
              icon="ban"
              active={artistTab === 'muted'}
              color={COLORS.muted}
              softBg={COLORS.mutedSoft}
              onPress={() => setArtistTab('muted')}
            />
          </View>

          {visibleArtists.length === 0 ? (
            <View style={styles.emptyCard}>
              <Text style={styles.emptyCardText}>
                {artistTab === 'love'
                  ? 'Aún no tienes artistas imprescindibles (love). Usa el afinador IA o toca ❤️ en cualquier evento.'
                  : artistTab === 'like'
                  ? 'No tienes artistas en "Me gusta". Toca 👍 en eventos o en el afinador IA.'
                  : 'No has silenciado ningún artista todavía.'}
              </Text>
            </View>
          ) : (
            <View style={styles.artistsList}>
              {visibleArtists.map((artist) => (
                <View key={artist.id} style={styles.artistRow}>
                  <Pressable
                    onPress={() =>
                      navigation.navigate('ArtistDetail', {
                        artistId: artist.id,
                      })
                    }
                    style={({ pressed }) => [
                      styles.artistRowInfo,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Text style={styles.artistRowName} numberOfLines={1}>
                      {artist.name}
                    </Text>
                    {artist.tags.length > 0 && (
                      <Text style={styles.artistRowTags} numberOfLines={1}>
                        {artist.tags.slice(0, 3).join(' · ')}
                      </Text>
                    )}
                  </Pressable>

                  <ArtistQuickActions
                    status={artist.status}
                    onToggle={(target) => toggleArtistStatus(artist.id, target)}
                    variant="icons"
                  />
                </View>
              ))}
            </View>
          )}
        </View>

        {/* 5. Diagnóstico y exportación del algoritmo */}
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <View style={styles.sectionTitleRow}>
              <Ionicons
                name="code-slash-outline"
                size={16}
                color={COLORS.textMuted}
              />
              <Text style={styles.sectionTitle}>Diagnóstico del algoritmo</Text>
            </View>
          </View>

          <View style={styles.debugCard}>
            <Text style={styles.debugDesc}>
              Exporta en JSON tus puntuaciones por día, pesos actuales y resumen
              de gustos para analizar y ajustar la normalización del Radar.
            </Text>

            <View style={styles.debugActionsRow}>
              <Pressable
                onPress={() => {
                  void handleExportDebugJson();
                }}
                disabled={exportingDebug}
                style={({ pressed }) => [
                  styles.debugPrimaryBtn,
                  pressed && styles.pressed,
                ]}
              >
                {exportingDebug ? (
                  <ActivityIndicator size="small" color="#FFFFFF" />
                ) : (
                  <Ionicons
                    name="share-outline"
                    size={15}
                    color="#FFFFFF"
                  />
                )}
                <Text style={styles.debugPrimaryText}>
                  {exportingDebug ? 'Exportando...' : 'Exportar JSON'}
                </Text>
              </Pressable>

              <Pressable
                onPress={() => {
                  void handleClearPreviewCache();
                }}
                style={({ pressed }) => [
                  styles.debugSecondaryBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name="musical-notes-outline"
                  size={14}
                  color={COLORS.textMuted}
                />
                <Text style={styles.debugSecondaryText}>Reset previews</Text>
              </Pressable>
            </View>

            {debugStatusMessage && (
              <Text style={styles.debugStatusText}>{debugStatusMessage}</Text>
            )}

            {lastDebugJson && (
              <Pressable
                onPress={() => setDebugModalVisible(true)}
                style={({ pressed }) => [
                  styles.debugViewBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name="document-text-outline"
                  size={14}
                  color={COLORS.accent}
                />
                <Text style={styles.debugViewBtnText}>
                  Ver / copiar JSON en pantalla
                </Text>
              </Pressable>
            )}
          </View>
        </View>
      </ScrollView>

      <Modal
        visible={debugModalVisible}
        transparent
        animationType="slide"
        onRequestClose={() => setDebugModalVisible(false)}
      >
        <View style={styles.debugModalBackdrop}>
          <View
            style={[
              styles.debugModalSheet,
              { paddingBottom: Math.max(insets.bottom, SPACING.md) },
            ]}
          >
            <View style={styles.debugModalHeader}>
              <Text style={styles.debugModalTitle}>JSON de diagnóstico</Text>
              <Pressable
                onPress={() => setDebugModalVisible(false)}
                hitSlop={8}
                style={({ pressed }) => [pressed && styles.pressed]}
              >
                <Ionicons name="close" size={20} color={COLORS.textMuted} />
              </Pressable>
            </View>
            <Text style={styles.debugModalHint}>
              Mantén pulsado sobre el texto para seleccionar todo y copiarlo.
            </Text>
            <TextInput
              value={lastDebugJson ?? ''}
              multiline
              editable={false}
              selectTextOnFocus
              scrollEnabled
              style={styles.debugModalInput}
            />
          </View>
        </View>
      </Modal>
    </View>
  );
};

interface ArtistSegmentButtonProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  active: boolean;
  color: string;
  softBg: string;
  onPress: () => void;
}

const ArtistSegmentButton: React.FC<ArtistSegmentButtonProps> = ({
  label,
  icon,
  active,
  color,
  softBg,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [
      styles.segmentBtn,
      active && { backgroundColor: softBg, borderColor: color },
      pressed && styles.pressed,
    ]}
    accessibilityRole="button"
    accessibilityState={{ selected: active }}
  >
    <Ionicons name={icon} size={13} color={active ? color : COLORS.textMuted} />
    <Text
      style={[
        styles.segmentText,
        active && { color, fontWeight: '700' },
      ]}
      numberOfLines={1}
    >
      {label}
    </Text>
  </Pressable>
);

const styles = StyleSheet.create({
  safeArea: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  headerLeft: {
    flex: 1,
  },
  title: {
    fontSize: 22,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 12,
    color: COLORS.textMuted,
    marginTop: 2,
  },
  iconBtn: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.lg,
  },
  locationCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    gap: SPACING.sm,
  },
  locationInfo: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.sm,
  },
  locationTextCol: {
    flex: 1,
    gap: 1,
  },
  locationTitle: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  locationMeta: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  locationBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    minWidth: 92,
  },
  locationBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  tunerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: '#3B3066',
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  tunerTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  providerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  providerPillText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  tunerRoundLabel: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  tunerTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
  },
  tunerDesc: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 19,
  },
  tunerActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 4,
  },
  tunerPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingVertical: 11,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
  },
  tunerPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tunerSecondaryBtn: {
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surfaceElevated,
    justifyContent: 'center',
  },
  tunerSecondaryText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  tunerQuickModesRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  tunerModeShortcut: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  tunerModeShortcutMixed: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: 'rgba(245, 185, 66, 0.45)',
  },
  tunerModeShortcutMixedText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  tunerModeShortcutNoise: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: 'rgba(224, 108, 117, 0.45)',
  },
  tunerModeShortcutNoiseText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.muted,
  },
  section: {
    gap: SPACING.sm,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  sectionTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sectionTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
  },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
  },
  emptyCardText: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 19,
  },
  passedBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  passedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  passedToggleText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  passedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingTop: SPACING.xs,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  passedInfo: {
    flex: 1,
    gap: 2,
  },
  passedTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  passedMeta: {
    fontSize: 11,
    color: COLORS.textSubtle,
  },
  restoreBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  restoreBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.accent,
  },
  tagsCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  tagGroup: {
    gap: 8,
  },
  tagGroupLabel: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  tagWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  positiveTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.45)',
    borderRadius: RADIUS.pill,
    paddingLeft: 10,
    paddingRight: 5,
    paddingVertical: 4,
  },
  positiveTagText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#E1D9FF',
  },
  tagWeightBadge: {
    backgroundColor: 'rgba(124, 92, 255, 0.35)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 6,
    paddingVertical: 1,
  },
  tagWeightText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  mutedTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.mutedSoft,
    borderWidth: 1,
    borderColor: 'rgba(224, 108, 117, 0.45)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  mutedTagText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.muted,
  },
  artistTabsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  segmentBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 8,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  segmentText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  artistsList: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    gap: SPACING.sm,
  },
  artistRowInfo: {
    flex: 1,
    gap: 2,
  },
  artistRowName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  artistRowTags: {
    fontSize: 11,
    color: COLORS.textSubtle,
  },
  radarLevelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    gap: 10,
  },
  radarLevelTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  radarLevelBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    flexShrink: 1,
  },
  radarLevelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  radarLevelPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D8CEFF',
  },
  radarLevelTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  radarLevelXp: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSubtle,
    fontVariant: ['tabular-nums'],
  },
  radarLevelTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  radarLevelFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: COLORS.accent,
  },
  feedbackPrefsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  prefChip: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  prefChipActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: 'rgba(124, 92, 255, 0.45)',
  },
  prefChipText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  prefChipTextActive: {
    color: '#D8CEFF',
    fontWeight: '700',
  },
  debugCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  debugDesc: {
    fontSize: 12,
    color: COLORS.textMuted,
    lineHeight: 17,
  },
  debugActionsRow: {
    flexDirection: 'row',
    gap: SPACING.xs,
  },
  debugPrimaryBtn: {
    flex: 1.2,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accent,
  },
  debugPrimaryText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  debugSecondaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.bg,
  },
  debugSecondaryText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  debugStatusText: {
    fontSize: 11.5,
    color: COLORS.going,
    lineHeight: 16,
  },
  debugViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: 5,
    paddingVertical: 5,
    paddingHorizontal: 9,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.35)',
    backgroundColor: COLORS.accentSoft,
  },
  debugViewBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  debugModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.72)',
    justifyContent: 'flex-end',
  },
  debugModalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    borderTopWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    maxHeight: '80%',
    gap: SPACING.xs,
  },
  debugModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  debugModalTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
  },
  debugModalHint: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  debugModalInput: {
    minHeight: 260,
    maxHeight: 420,
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.sm,
    color: COLORS.text,
    fontSize: 11,
    fontFamily: 'monospace',
    textAlignVertical: 'top',
  },
  pressed: {
    opacity: 0.78,
  },
});
