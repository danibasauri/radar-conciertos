import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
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
import { getBundledPastFestivalSeries } from '../data/pastFestivals';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { findCalibrationCandidates } from '../scoring';
import {
  useActiveProfileSlot,
  useAppActions,
  useAppSelector,
  useAppStore,
  useLocationLoading,
  useRadarPreferences,
  useScoringSelectorInput,
  useTunerModalVisible,
} from '../state/AppStateContext';
import {
  buildScoringContext,
  selectAttendedEvents,
  selectInterestedEvents,
  selectLearnedTagsProfile,
  selectPassedEvents,
} from '../state/selectors';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  Artist,
  DiscoveryPreference,
  FormatPreference,
  MobilityPreference,
  WeekdayPreference,
} from '../types';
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
type ProfileTab = 'tastes' | 'events' | 'settings';
type ArtistTab = 'love' | 'like' | 'muted';

const MOBILITY_OPTIONS: Array<{ id: MobilityPreference; label: string }> = [
  { id: 'local_only', label: 'Mi ciudad' },
  { id: 'regional', label: '~1h / Euskadi' },
  { id: 'traveler', label: 'Viajero' },
];

const WEEKDAY_OPTIONS: Array<{ id: WeekdayPreference; label: string }> = [
  { id: 'weekend_only', label: 'Solo finde' },
  { id: 'balanced', label: 'Equilibrado' },
  { id: 'any_day', label: 'Cualquier día' },
];

const DISCOVERY_OPTIONS: Array<{ id: DiscoveryPreference; label: string }> = [
  { id: 'safe', label: 'Tiro seguro' },
  { id: 'balanced', label: 'Equilibrado' },
  { id: 'explorer', label: 'Explorador' },
];

const FORMAT_OPTIONS: Array<{ id: FormatPreference; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'concerts_festivals', label: 'Salas / festis' },
  { id: 'club_friendly', label: 'Pro club' },
];

export const ProfileScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const store = useAppStore();
  const {
    adapters,
    toggleArtistStatus,
    toggleEventIntent,
    setRadarPreferences,
    switchProfileSlot,
    openTuner,
    refreshLocation,
    resetUserOverrides,
  } = useAppActions();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  const pausedForModal = useTunerModalVisible();
  const activeProfileSlot = useActiveProfileSlot();
  const radarPreferences = useRadarPreferences();
  const locationLoading = useLocationLoading();
  const locationSource = useAppSelector((s) => s.locationSource, 'user');
  const onboardingCompleted = useAppSelector(
    (s) => s.onboardingCompleted,
    'user'
  );
  const feedGeneratedAt = useAppSelector((s) => s.feedGeneratedAt, 'catalog');

  const [profileTab, setProfileTab] = useState<ProfileTab>('tastes');
  const [artistTab, setArtistTab] = useState<ArtistTab>('love');
  const [showPassedEvents, setShowPassedEvents] = useState(false);
  const [showAllAttended, setShowAllAttended] = useState(false);
  const [showFestivalArchive, setShowFestivalArchive] = useState(false);
  const [expandedArchiveFestId, setExpandedArchiveFestId] = useState<
    string | null
  >(null);
  const [portraitModalVisible, setPortraitModalVisible] = useState(false);

  const [exportingDebug, setExportingDebug] = useState(false);
  const [debugStatusMessage, setDebugStatusMessage] = useState<string | null>(
    null
  );
  const [lastDebugJson, setLastDebugJson] = useState<string | null>(null);
  const [debugModalVisible, setDebugModalVisible] = useState(false);
  const feedbackPrefs = useFeedbackPreferences();
  const todayKey = useMemo(() => getTodayDateKey(), []);

  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';
  const isSandboxProfile = activeProfileSlot === 'sandbox';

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
    [selectorInput]
  );

  const artistBuckets = useMemo(() => {
    const love: Artist[] = [];
    const like: Artist[] = [];
    const muted: Artist[] = [];
    if (selectorInput.ratedArtistIds) {
      for (const id of selectorInput.ratedArtistIds) {
        const artist = selectorInput.artistsById[id];
        if (!artist) continue;
        if (artist.status === 'love') love.push(artist);
        else if (artist.status === 'like') like.push(artist);
        else if (artist.status === 'muted') muted.push(artist);
      }
    } else {
      for (const artist of Object.values(selectorInput.artistsById)) {
        if (artist.status === 'love') love.push(artist);
        else if (artist.status === 'like') like.push(artist);
        else if (artist.status === 'muted') muted.push(artist);
      }
    }
    love.sort((a, b) => a.name.localeCompare(b.name));
    like.sort((a, b) => a.name.localeCompare(b.name));
    muted.sort((a, b) => a.name.localeCompare(b.name));
    return { love, like, muted };
  }, [selectorInput.artistsById, selectorInput.ratedArtistIds]);

  const radarLevel = useMemo(
    () =>
      computeRadarLevel({
        artistsById: selectorInput.artistsById,
        eventsById: selectorInput.eventsById,
        venuesById: selectorInput.venuesById,
        homeLocation: selectorInput.homeLocation,
        dislikedStyles: selectorInput.dislikedStyles,
        ratedArtistIds: selectorInput.ratedArtistIds,
        interestedEventIds: selectorInput.interestedEventIds,
        attendedEventIds: selectorInput.attendedEventIds,
        catalogArtistCount:
          store.getCatalogSnapshot().indices.catalogArtistCount,
      }),
    [selectorInput, store]
  );

  // Live agenda counts for `Resolver dudas` and `Limpiar ruido` (only computed when `Mis gustos` is visible)
  const calibrationCounts = useMemo(() => {
    if (pausedForModal || profileTab !== 'tastes') {
      return { mixed: 0, noise: 0 };
    }
    const ctx = buildScoringContext(selectorInput);
    const mixed = findCalibrationCandidates(ctx, {
      mode: 'mixed',
      fromDateKey: todayKey,
      limit: 12,
      weights: selectorInput.scoringWeights,
    }).length;
    const noise = findCalibrationCandidates(ctx, {
      mode: 'noise',
      fromDateKey: todayKey,
      limit: 12,
      weights: selectorInput.scoringWeights,
    }).length;
    return { mixed, noise };
  }, [pausedForModal, profileTab, selectorInput, todayKey]);

  const festivalArchiveSeries = useMemo(() => {
    return getBundledPastFestivalSeries();
  }, []);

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
    const label = isSandboxProfile ? 'perfil de pruebas' : 'perfil principal';
    confirmAction(
      `Reiniciar ${label}`,
      isSandboxProfile
        ? 'Se vaciará el perfil de pruebas para empezar el tutorial desde cero. Tu perfil principal quedará intacto.'
        : 'Se borrarán todos tus artistas guardados (love, like, silenciados), preferencias e intenciones de tu perfil principal.',
      'Reiniciar',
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
        feedGeneratedAt,
        locationSource,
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
    feedGeneratedAt,
    locationSource,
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
            paddingTop: SPACING.md,
            paddingBottom: Math.max(insets.bottom, SPACING.xl),
          },
        ]}
      >
        {/* Banner visible cuando el perfil de pruebas (sandbox) está activo */}
        {isSandboxProfile && (
          <View style={styles.sandboxBanner}>
            <View style={styles.sandboxBannerLeft}>
              <Ionicons name="flask" size={16} color={COLORS.wouldGo} />
              <View style={styles.sandboxBannerTextCol}>
                <Text style={styles.sandboxBannerTitle}>
                  Modo perfil de pruebas
                </Text>
                <Text style={styles.sandboxBannerSub}>
                  Tu perfil principal está a salvo sin tocar.
                </Text>
              </View>
            </View>
            <Pressable
              onPress={() => {
                void switchProfileSlot('main', {
                  openOnboardingIfEmpty: false,
                });
              }}
              style={({ pressed }) => [
                styles.sandboxSwitchBtn,
                pressed && styles.pressed,
              ]}
            >
              <Text style={styles.sandboxSwitchBtnText}>Volver</Text>
            </Pressable>
          </View>
        )}

        {/* Resumen compacto */}
        <View style={styles.header}>
          <View style={styles.headerLeft}>
            <Text style={styles.subtitle}>
              ❤️ {artistBuckets.love.length} · 👍 {artistBuckets.like.length} · 👎{' '}
              {artistBuckets.muted.length} · {interestedEvents.length}{' '}
              {interestedEvents.length === 1 ? 'plan' : 'planes'}
              {attendedEvents.length > 0 ? ` · ${attendedEvents.length} fui` : ''}
            </Text>
          </View>
          <View style={styles.levelCompactBadge}>
            <Ionicons name="sparkles" size={11} color="#D8CEFF" />
            <Text style={styles.levelCompactBadgeText}>
              Nv. {radarLevel.level}/{radarLevel.maxLevel}
            </Text>
          </View>
        </View>

        {/* Navegación principal del perfil en 3 bloques claros */}
        <View style={styles.profileTabsBar}>
          <ProfileTabButton
            label="Mis gustos"
            icon="sparkles"
            active={profileTab === 'tastes'}
            onPress={() => setProfileTab('tastes')}
          />
          <ProfileTabButton
            label={
              interestedEvents.length > 0
                ? `Mis eventos (${interestedEvents.length})`
                : 'Mis eventos'
            }
            icon="calendar-outline"
            active={profileTab === 'events'}
            onPress={() => setProfileTab('events')}
          />
          <ProfileTabButton
            label="Ajustes"
            icon="options-outline"
            active={profileTab === 'settings'}
            onPress={() => setProfileTab('settings')}
          />
        </View>

        {/* ==================== TAB 1: MIS GUSTOS ==================== */}
        {profileTab === 'tastes' && (
          <>
            {/* 1. Tu Retrato Musical (Niveles por rasgos) */}
            <View style={styles.radarLevelCard}>
              <View style={styles.radarLevelTop}>
                <View style={styles.radarLevelBadgeRow}>
                  <View style={styles.radarLevelPill}>
                    <Ionicons name="radio" size={11} color="#D8CEFF" />
                    <Text style={styles.radarLevelPillText}>
                      Nv. {radarLevel.level}/{radarLevel.maxLevel}
                    </Text>
                  </View>
                  <Text style={styles.radarLevelTitle} numberOfLines={1}>
                    {radarLevel.title}
                  </Text>
                </View>
                <Text style={styles.radarLevelXp}>
                  {radarLevel.unlockedCount}/{radarLevel.maxLevel} rasgos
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

              {radarLevel.nextTraitTitle && radarLevel.nextUnlockHint && (
                <Text style={styles.nextTraitHint}>
                  Próximo rasgo ·{' '}
                  <Text style={styles.nextTraitName}>
                    {radarLevel.nextTraitTitle}
                  </Text>{' '}
                  ({radarLevel.nextUnlockHint})
                </Text>
              )}

              <Text style={styles.portraitPreviewText} numberOfLines={3}>
                {radarLevel.fullDescription}
              </Text>

              <Pressable
                onPress={() => setPortraitModalVisible(true)}
                style={({ pressed }) => [
                  styles.portraitOpenBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Ionicons
                  name="document-text-outline"
                  size={14}
                  color="#D8CEFF"
                />
                <Text style={styles.portraitOpenBtnText}>
                  Ver retrato completo ({radarLevel.unlockedCount}/
                  {radarLevel.maxLevel} rasgos)
                </Text>
                <Ionicons name="chevron-forward" size={14} color="#D8CEFF" />
              </Pressable>
            </View>

            {/* 2. Calibrador del Radar */}
            <View style={styles.tunerCard}>
              <View style={styles.tunerTop}>
                <View style={styles.providerPill}>
                  <Ionicons name="sparkles" size={12} color="#D8CEFF" />
                  <Text style={styles.providerPillText}>
                    {isGeminiProvider ? 'Afinador + Grafo' : 'Afinador Local'}
                  </Text>
                </View>
                <Text style={styles.tunerRoundLabel}>
                  {onboardingCompleted
                    ? `${radarLevel.stats.ratedArtists} artistas`
                    : 'Sin calibrar'}
                </Text>
              </View>

              <Text style={styles.tunerTitle}>Calibra tu radar musical</Text>
              <Text style={styles.tunerDesc}>
                Suma artistas por afinidad o desde carteles de festivales,
                resuelve dudas reales o limpia ruido de tu agenda.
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
                  onPress={() => openTuner('festivals')}
                  style={({ pressed }) => [
                    styles.tunerFestivalBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="musical-notes-outline"
                    size={15}
                    color={COLORS.going}
                  />
                  <Text style={styles.tunerFestivalBtnText}>Por festival</Text>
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
                    {calibrationCounts.mixed > 0
                      ? ` (${calibrationCounts.mixed})`
                      : ''}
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
                    {calibrationCounts.noise > 0
                      ? ` (${calibrationCounts.noise})`
                      : ''}
                  </Text>
                </Pressable>
              </View>
            </View>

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
                    Valora artistas con ❤️, 👍 o 👎 para que el radar aprenda qué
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
                              <Text style={styles.mutedTagText}>
                                #{tag.label}
                              </Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}
                  </>
                )}
              </View>
            </View>

            {/* 4. Tus artistas (Love / Like / No) */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionTitleRow}>
                  <Ionicons
                    name="musical-notes"
                    size={16}
                    color={COLORS.love}
                  />
                  <Text style={styles.sectionTitle}>Tus artistas</Text>
                </View>
              </View>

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
                  icon="thumbs-down"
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
                      ? 'Aún no tienes artistas imprescindibles (love). Usa el afinador o toca ❤️ en cualquier evento.'
                      : artistTab === 'like'
                      ? 'No tienes artistas en "Me gusta". Toca 👍 en eventos o en el afinador.'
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
                        onToggle={(target) =>
                          toggleArtistStatus(artist.id, target)
                        }
                        variant="icons"
                      />
                    </View>
                  ))}
                </View>
              )}
            </View>
          </>
        )}

        {/* ==================== TAB 2: MIS EVENTOS ==================== */}
        {profileTab === 'events' && (
          <>
            {/* 1. Planes marcados (Me cuadra) */}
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
                    Todavía no has marcado ningún concierto o festival. Pulsa
                    "Me cuadra" en el Radar para guardar tus planes aquí y
                    calibrar tu disposición a viajar.
                  </Text>
                </View>
              ) : (
                interestedEvents.map((item) => (
                  <EventCard
                    key={item.event.id}
                    scored={item}
                    homeCity={selectorInput.homeLocation.city}
                    onPressEvent={handleOpenEvent}
                    onPressArtist={handleOpenArtist}
                    onPressVenue={handleOpenVenue}
                    onToggleArtistStatus={toggleArtistStatus}
                    onToggleIntent={toggleEventIntent}
                  />
                ))
              )}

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
                            {item.venue.name} ·{' '}
                            {formatEventDate(item.event.startsAt)}
                          </Text>
                        </Pressable>
                        <Pressable
                          onPress={() =>
                            toggleEventIntent(item.event.id, 'passed')
                          }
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

            {/* 2. Historial · Eventos a los que he ido */}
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

              {attendedEvents.length === 0 ? (
                <View style={styles.emptyCard}>
                  <Text style={styles.emptyCardText}>
                    Aún no has marcado ediciones pasadas como "Fui". Abre el
                    Archivo de festivales de abajo para marcar los carteles a
                    los que has asistido.
                  </Text>
                </View>
              ) : (
                <>
                  {(showAllAttended
                    ? attendedEvents
                    : attendedEvents.slice(0, 4)
                  ).map((item) => (
                    <EventCard
                      key={item.event.id}
                      scored={item}
                      homeCity={selectorInput.homeLocation.city}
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
                </>
              )}
            </View>

            {/* 3. Hemeroteca / Archivo de Festivales */}
            <View style={styles.section}>
              <Pressable
                onPress={() => setShowFestivalArchive((prev) => !prev)}
                style={styles.archiveHeaderCard}
              >
                <View style={styles.sectionTitleRow}>
                  <Ionicons name="albums" size={17} color={COLORS.accent} />
                  <View style={styles.archiveHeaderCol}>
                    <Text style={styles.sectionTitle}>
                      Archivo de festivales ({festivalArchiveSeries.length})
                    </Text>
                    <Text style={styles.archiveSubtitle}>
                      Consulta carteles por año y marca "Fui" en tus ediciones
                    </Text>
                  </View>
                </View>
                <Ionicons
                  name={showFestivalArchive ? 'chevron-up' : 'chevron-down'}
                  size={18}
                  color={COLORS.textMuted}
                />
              </Pressable>

              {showFestivalArchive && (
                <View style={styles.archiveList}>
                  {festivalArchiveSeries.map((series) => {
                    const isOpen = expandedArchiveFestId === series.id;
                    const years = series.editions.map((e) => e.year);
                    const minY = Math.min(...years);
                    const maxY = Math.max(...years);
                    return (
                      <View key={series.id} style={styles.archiveSeriesCard}>
                        <Pressable
                          onPress={() =>
                            setExpandedArchiveFestId(isOpen ? null : series.id)
                          }
                          style={styles.archiveSeriesHeader}
                        >
                          <View style={styles.archiveHeaderCol}>
                            <Text style={styles.archiveSeriesName}>
                              {series.name}
                            </Text>
                            <Text style={styles.archiveSeriesMeta}>
                              {series.city} · {series.editions.length} ediciones
                              ({minY}–{maxY})
                            </Text>
                          </View>
                          <Ionicons
                            name={isOpen ? 'chevron-up' : 'chevron-down'}
                            size={16}
                            color={COLORS.textMuted}
                          />
                        </Pressable>

                        {isOpen && (
                          <View style={styles.archiveYearsWrap}>
                            {series.editions.map((ed) => {
                              const eventId = `past-${series.id}-${ed.year}`;
                              const ev = selectorInput.eventsById[eventId];
                              const attended = ev?.intent === 'attended';
                              return (
                                <Pressable
                                  key={eventId}
                                  onPress={() => handleOpenEvent(eventId)}
                                  style={({ pressed }) => [
                                    styles.archiveYearPill,
                                    attended && styles.archiveYearPillAttended,
                                    pressed && styles.pressed,
                                  ]}
                                >
                                  {attended && (
                                    <Ionicons
                                      name="checkmark-circle"
                                      size={12}
                                      color={COLORS.wouldGo}
                                    />
                                  )}
                                  <Text
                                    style={[
                                      styles.archiveYearText,
                                      attended &&
                                        styles.archiveYearTextAttended,
                                    ]}
                                  >
                                    {ed.year}
                                  </Text>
                                  <Text style={styles.archiveYearCount}>
                                    ({ed.lineup.length})
                                  </Text>
                                </Pressable>
                              );
                            })}
                          </View>
                        )}
                      </View>
                    );
                  })}
                </View>
              )}
            </View>
          </>
        )}

        {/* ==================== TAB 3: AJUSTES ==================== */}
        {profileTab === 'settings' && (
          <>
            {/* 1. Perfiles en este móvil (Principal / Pruebas) */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionTitleRow}>
                  <Ionicons name="flask-outline" size={16} color={COLORS.wouldGo} />
                  <Text style={styles.sectionTitle}>Perfiles en este dispositivo</Text>
                </View>
              </View>

              <View style={styles.settingsCard}>
                <Text style={styles.settingsDesc}>
                  Alterna entre tu perfil real y un perfil de pruebas totalmente
                  aislado para probar el tutorial desde cero sin tocar tus
                  gustos.
                </Text>

                <View style={styles.profileSlotRow}>
                  <Pressable
                    onPress={() => {
                      void switchProfileSlot('main', {
                        openOnboardingIfEmpty: false,
                      });
                    }}
                    style={({ pressed }) => [
                      styles.profileSlotBtn,
                      !isSandboxProfile && styles.profileSlotBtnActive,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      name="person"
                      size={15}
                      color={!isSandboxProfile ? '#D8CEFF' : COLORS.textMuted}
                    />
                    <Text
                      style={[
                        styles.profileSlotTitle,
                        !isSandboxProfile && styles.profileSlotTitleActive,
                      ]}
                    >
                      Principal
                    </Text>
                    <Text style={styles.profileSlotSub}>Tu radar real</Text>
                  </Pressable>

                  <Pressable
                    onPress={() => {
                      void switchProfileSlot('sandbox', {
                        openOnboardingIfEmpty: true,
                      });
                    }}
                    style={({ pressed }) => [
                      styles.profileSlotBtn,
                      isSandboxProfile && styles.profileSlotBtnSandbox,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      name="flask"
                      size={15}
                      color={isSandboxProfile ? COLORS.wouldGo : COLORS.textMuted}
                    />
                    <Text
                      style={[
                        styles.profileSlotTitle,
                        isSandboxProfile && { color: COLORS.wouldGo },
                      ]}
                    >
                      Pruebas
                    </Text>
                    <Text style={styles.profileSlotSub}>Sandbox aislado</Text>
                  </Pressable>
                </View>

                {isSandboxProfile && (
                  <Pressable
                    onPress={handleConfirmReset}
                    style={({ pressed }) => [
                      styles.sandboxResetBtn,
                      pressed && styles.pressed,
                    ]}
                  >
                    <Ionicons
                      name="refresh"
                      size={14}
                      color={COLORS.wouldGo}
                    />
                    <Text style={styles.sandboxResetBtnText}>
                      Vaciar pruebas y lanzar tutorial desde 0
                    </Text>
                  </Pressable>
                )}
              </View>
            </View>

            {/* 2. Preferencias del algoritmo del Radar */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionTitleRow}>
                  <Ionicons name="options-outline" size={16} color={COLORS.accent} />
                  <Text style={styles.sectionTitle}>Preferencias del Radar</Text>
                </View>
              </View>

              <View style={styles.settingsCard}>
                <PreferenceSelectorGroup
                  label="Movilidad / viajes"
                  hint="Ajusta cuánto penaliza la distancia en tu ranking"
                  options={MOBILITY_OPTIONS}
                  value={radarPreferences.mobility}
                  onChange={(mobility) => setRadarPreferences({ mobility })}
                />
                <PreferenceSelectorGroup
                  label="Entre semana"
                  hint="Disponibilidad de domingo tarde a miércoles"
                  options={WEEKDAY_OPTIONS}
                  value={radarPreferences.weekdays}
                  onChange={(weekdays) => setRadarPreferences({ weekdays })}
                />
                <PreferenceSelectorGroup
                  label="Nivel de descubrimiento"
                  hint="Peso de artistas nuevos vs. conocidos"
                  options={DISCOVERY_OPTIONS}
                  value={radarPreferences.discovery}
                  onChange={(discovery) => setRadarPreferences({ discovery })}
                />
                <PreferenceSelectorGroup
                  label="Formato preferido"
                  hint="Equilibrio entre salas, festivales y sesiones club"
                  options={FORMAT_OPTIONS}
                  value={radarPreferences.format}
                  onChange={(format) => setRadarPreferences({ format })}
                />
              </View>
            </View>

            {/* 3. Ubicación y vibración */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionTitleRow}>
                  <Ionicons
                    name="location-outline"
                    size={16}
                    color={COLORS.going}
                  />
                  <Text style={styles.sectionTitle}>Ubicación y tacto</Text>
                </View>
              </View>

              <View style={styles.locationCard}>
                <View style={styles.locationInfo}>
                  <Ionicons
                    name={
                      locationSource === 'gps'
                        ? 'navigate'
                        : 'location-outline'
                    }
                    size={16}
                    color={
                      locationSource === 'gps'
                        ? COLORS.going
                        : COLORS.textMuted
                    }
                  />
                  <View style={styles.locationTextCol}>
                    <Text style={styles.locationTitle} numberOfLines={1}>
                      {selectorInput.homeLocation.city}
                    </Text>
                    <Text style={styles.locationMeta}>
                      {locationSource === 'gps'
                        ? 'Ubicación GPS activa'
                        : 'Ubicación por defecto (Basauri)'}
                    </Text>
                  </View>
                </View>

                <Pressable
                  onPress={() => {
                    void refreshLocation();
                  }}
                  disabled={locationLoading}
                  style={({ pressed }) => [
                    styles.locationBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  {locationLoading ? (
                    <ActivityIndicator size="small" color={COLORS.accent} />
                  ) : (
                    <>
                      <Ionicons
                        name="locate-outline"
                        size={14}
                        color={COLORS.accent}
                      />
                      <Text style={styles.locationBtnText}>Actualizar</Text>
                    </>
                  )}
                </Pressable>
              </View>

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
                  size={14}
                  color={
                    feedbackPrefs.hapticsEnabled
                      ? '#D8CEFF'
                      : COLORS.textSubtle
                  }
                />
                <Text
                  style={[
                    styles.prefChipText,
                    feedbackPrefs.hapticsEnabled && styles.prefChipTextActive,
                  ]}
                >
                  Vibración táctil:{' '}
                  {feedbackPrefs.hapticsEnabled ? 'Activada' : 'Desactivada'}
                </Text>
              </Pressable>
            </View>

            {/* 4. Diagnóstico y reinicio */}
            <View style={styles.section}>
              <View style={styles.sectionHeader}>
                <View style={styles.sectionTitleRow}>
                  <Ionicons
                    name="code-slash-outline"
                    size={16}
                    color={COLORS.textMuted}
                  />
                  <Text style={styles.sectionTitle}>Diagnóstico y datos</Text>
                </View>
              </View>

              <View style={styles.debugCard}>
                <Text style={styles.debugDesc}>
                  Exporta en JSON tus puntuaciones por día, pesos actuales y
                  resumen de gustos para analizar el algoritmo.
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
                    <Text style={styles.debugSecondaryText}>
                      Reset previews
                    </Text>
                  </Pressable>
                </View>

                {debugStatusMessage && (
                  <Text style={styles.debugStatusText}>
                    {debugStatusMessage}
                  </Text>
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

                <Pressable
                  onPress={handleConfirmReset}
                  style={({ pressed }) => [
                    styles.dangerResetBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons
                    name="trash-outline"
                    size={14}
                    color={COLORS.muted}
                  />
                  <Text style={styles.dangerResetText}>
                    {isSandboxProfile
                      ? 'Reiniciar perfil de pruebas'
                      : 'Reiniciar perfil principal desde cero'}
                  </Text>
                </Pressable>
              </View>
            </View>
          </>
        )}
      </ScrollView>

      {/* Modal: Tu Retrato Musical Completo */}
      <Modal
        visible={portraitModalVisible}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setPortraitModalVisible(false)}
      >
        <View
          style={[
            styles.portraitModalRoot,
            {
              paddingTop: Math.max(insets.top, SPACING.md),
              paddingBottom: Math.max(insets.bottom, SPACING.lg),
            },
          ]}
        >
          <View style={styles.portraitModalHeader}>
            <View style={styles.portraitModalHeaderLeft}>
              <View style={styles.radarLevelPill}>
                <Ionicons name="sparkles" size={11} color="#D8CEFF" />
                <Text style={styles.radarLevelPillText}>
                  Nv. {radarLevel.level}/{radarLevel.maxLevel}
                </Text>
              </View>
              <Text style={styles.portraitModalTitle}>Tu Retrato Musical</Text>
            </View>
            <Pressable
              onPress={() => setPortraitModalVisible(false)}
              style={styles.iconBtn}
              accessibilityLabel="Cerrar retrato musical"
            >
              <Ionicons name="close" size={20} color={COLORS.textMuted} />
            </Pressable>
          </View>

          <ScrollView contentContainerStyle={styles.portraitModalScroll}>
            <View style={styles.fullDescCard}>
              <Text style={styles.fullDescLabel}>Tu descripción completa</Text>
              <Text style={styles.fullDescText}>
                {radarLevel.fullDescription}
              </Text>
            </View>

            <Text style={styles.traitsHeading}>
              Rasgos ({radarLevel.unlockedCount}/{radarLevel.maxLevel}{' '}
              desbloqueados)
            </Text>

            {radarLevel.traits.map((trait) => (
              <View
                key={trait.id}
                style={[
                  styles.traitRowCard,
                  !trait.unlocked && styles.traitRowCardLocked,
                ]}
              >
                <View
                  style={[
                    styles.traitIconBox,
                    trait.unlocked
                      ? styles.traitIconBoxUnlocked
                      : styles.traitIconBoxLocked,
                  ]}
                >
                  <Ionicons
                    name={
                      (trait.unlocked
                        ? trait.icon
                        : 'lock-closed-outline') as keyof typeof Ionicons.glyphMap
                    }
                    size={16}
                    color={trait.unlocked ? '#D8CEFF' : COLORS.textSubtle}
                  />
                </View>

                <View style={styles.traitTextCol}>
                  <View style={styles.traitTitleRow}>
                    <Text
                      style={[
                        styles.traitTitle,
                        !trait.unlocked && styles.traitTitleLocked,
                      ]}
                    >
                      Nv. {trait.level} · {trait.title}
                    </Text>
                    {trait.unlocked && (
                      <Ionicons
                        name="checkmark-circle"
                        size={15}
                        color={COLORS.going}
                      />
                    )}
                  </View>

                  {trait.unlocked ? (
                    <Text style={styles.traitSummary}>{trait.summary}</Text>
                  ) : (
                    <>
                      <Text style={styles.traitLockedHint}>
                        {trait.unlockHint}
                      </Text>
                      <View style={styles.traitMiniTrack}>
                        <View
                          style={[
                            styles.traitMiniFill,
                            { width: `${Math.round(trait.progress * 100)}%` },
                          ]}
                        />
                      </View>
                    </>
                  )}
                </View>
              </View>
            ))}
          </ScrollView>
        </View>
      </Modal>

      {/* Modal: Debug JSON */}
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

interface ProfileTabButtonProps {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  active: boolean;
  onPress: () => void;
}

const ProfileTabButton: React.FC<ProfileTabButtonProps> = ({
  label,
  icon,
  active,
  onPress,
}) => (
  <Pressable
    onPress={onPress}
    style={({ pressed }) => [
      styles.profileTabBtn,
      active && styles.profileTabBtnActive,
      pressed && styles.pressed,
    ]}
    accessibilityRole="tab"
    accessibilityState={{ selected: active }}
  >
    <Ionicons
      name={icon}
      size={14}
      color={active ? '#E8E0FF' : COLORS.textMuted}
    />
    <Text
      style={[styles.profileTabText, active && styles.profileTabTextActive]}
      numberOfLines={1}
    >
      {label}
    </Text>
  </Pressable>
);

interface PreferenceSelectorGroupProps<T extends string> {
  label: string;
  hint: string;
  options: Array<{ id: T; label: string }>;
  value: T;
  onChange: (next: T) => void;
}

function PreferenceSelectorGroup<T extends string>({
  label,
  hint,
  options,
  value,
  onChange,
}: PreferenceSelectorGroupProps<T>) {
  return (
    <View style={styles.prefGroup}>
      <Text style={styles.prefGroupLabel}>{label}</Text>
      <Text style={styles.prefGroupHint}>{hint}</Text>
      <View style={styles.prefOptionsRow}>
        {options.map((opt) => {
          const active = value === opt.id;
          return (
            <Pressable
              key={opt.id}
              onPress={() => onChange(opt.id)}
              style={({ pressed }) => [
                styles.prefOptionPill,
                active && styles.prefOptionPillActive,
                pressed && styles.pressed,
              ]}
            >
              <Text
                style={[
                  styles.prefOptionText,
                  active && styles.prefOptionTextActive,
                ]}
                numberOfLines={1}
              >
                {opt.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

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
      style={[styles.segmentText, active && { color, fontWeight: '700' }]}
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
  scrollContent: {
    paddingHorizontal: SPACING.lg,
    gap: SPACING.md,
  },
  sandboxBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: COLORS.wouldGo,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  sandboxBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  sandboxBannerTextCol: {
    flex: 1,
    gap: 1,
  },
  sandboxBannerTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.wouldGo,
  },
  sandboxBannerSub: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  sandboxSwitchBtn: {
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.wouldGo,
  },
  sandboxSwitchBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  headerLeft: {
    flex: 1,
  },
  subtitle: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  levelCompactBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.4)',
  },
  levelCompactBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D8CEFF',
  },
  profileTabsBar: {
    flexDirection: 'row',
    gap: 6,
    backgroundColor: COLORS.surface,
    padding: 4,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  profileTabBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 9,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
  },
  profileTabBtnActive: {
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.accent,
  },
  profileTabText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  profileTabTextActive: {
    color: '#EDE7FF',
    fontWeight: '700',
  },
  iconBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarLevelCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.35)',
    padding: SPACING.md,
    gap: 9,
  },
  radarLevelTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  radarLevelBadgeRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  radarLevelPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  radarLevelPillText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D8CEFF',
  },
  radarLevelTitle: {
    flex: 1,
    fontSize: 14.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  radarLevelXp: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  radarLevelTrack: {
    height: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
  },
  radarLevelFill: {
    height: '100%',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  nextTraitHint: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
    lineHeight: 16,
  },
  nextTraitName: {
    color: '#D8CEFF',
    fontWeight: '700',
  },
  portraitPreviewText: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  portraitOpenBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.45)',
  },
  portraitOpenBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#E7E0FF',
  },
  tunerCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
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
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  tunerTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
  },
  tunerDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  tunerActions: {
    flexDirection: 'row',
    gap: SPACING.sm,
    marginTop: 2,
  },
  tunerPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
  },
  tunerPrimaryText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  tunerFestivalBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.goingSoft,
    borderWidth: 1,
    borderColor: 'rgba(66, 211, 146, 0.45)',
    paddingVertical: 11,
    borderRadius: RADIUS.md,
  },
  tunerFestivalBtnText: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.going,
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
    borderRadius: RADIUS.md,
    borderWidth: 1,
  },
  tunerModeShortcutMixed: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: 'rgba(245, 185, 66, 0.4)',
  },
  tunerModeShortcutMixedText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  tunerModeShortcutNoise: {
    backgroundColor: COLORS.mutedSoft,
    borderColor: 'rgba(224, 108, 117, 0.4)',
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
    fontSize: 15.5,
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
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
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
    gap: 7,
  },
  tagGroupLabel: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.3,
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
    borderRadius: RADIUS.pill,
    paddingLeft: 10,
    paddingRight: 5,
    paddingVertical: 4,
  },
  positiveTagText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: '#E6DFFF',
  },
  tagWeightBadge: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
    borderRadius: RADIUS.pill,
    paddingHorizontal: 5,
    paddingVertical: 1,
  },
  tagWeightText: {
    fontSize: 10,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  mutedTagChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.mutedSoft,
    borderRadius: RADIUS.pill,
    paddingHorizontal: 9,
    paddingVertical: 4,
  },
  mutedTagText: {
    fontSize: 11.5,
    fontWeight: '700',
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
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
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
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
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
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  passedBox: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  passedToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingVertical: 11,
  },
  passedToggleText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  passedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    paddingHorizontal: SPACING.md,
    paddingVertical: 9,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  passedInfo: {
    flex: 1,
    gap: 2,
  },
  passedTitle: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  passedMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  restoreBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  restoreBtnText: {
    fontSize: 11.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  archiveHeaderCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.sm,
  },
  archiveHeaderCol: {
    flex: 1,
    gap: 2,
  },
  archiveSubtitle: {
    fontSize: 11.5,
    color: COLORS.textMuted,
  },
  archiveList: {
    gap: 8,
  },
  archiveSeriesCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    overflow: 'hidden',
  },
  archiveSeriesHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 8,
  },
  archiveSeriesName: {
    fontSize: 14,
    fontWeight: '700',
    color: COLORS.text,
  },
  archiveSeriesMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  archiveYearsWrap: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
    paddingHorizontal: 12,
    paddingBottom: 12,
    paddingTop: 4,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  archiveYearPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  archiveYearPillAttended: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  archiveYearText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  archiveYearTextAttended: {
    color: COLORS.wouldGo,
  },
  archiveYearCount: {
    fontSize: 10.5,
    color: COLORS.textSubtle,
  },
  settingsCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    gap: SPACING.md,
  },
  settingsDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  profileSlotRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  profileSlotBtn: {
    flex: 1,
    alignItems: 'center',
    gap: 3,
    paddingVertical: 12,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  profileSlotBtnActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  profileSlotBtnSandbox: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  profileSlotTitle: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  profileSlotTitleActive: {
    color: '#EDE7FF',
  },
  profileSlotSub: {
    fontSize: 11,
    color: COLORS.textSubtle,
  },
  sandboxResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.5)',
  },
  sandboxResetBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  prefGroup: {
    gap: 4,
  },
  prefGroupLabel: {
    fontSize: 13.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  prefGroupHint: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
    marginBottom: 4,
  },
  prefOptionsRow: {
    flexDirection: 'row',
    gap: 6,
  },
  prefOptionPill: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 8,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  prefOptionPillActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  prefOptionText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  prefOptionTextActive: {
    color: '#EDE7FF',
    fontWeight: '700',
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
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  locationBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  prefChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 11,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  prefChipActive: {
    backgroundColor: COLORS.accentSoft,
    borderColor: 'rgba(139, 108, 255, 0.5)',
  },
  prefChipText: {
    fontSize: 13,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  prefChipTextActive: {
    color: '#EDE7FF',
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
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  debugActionsRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  debugPrimaryBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
  },
  debugPrimaryText: {
    fontSize: 13,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  debugSecondaryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 13,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  debugSecondaryText: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
  },
  debugStatusText: {
    fontSize: 12,
    color: COLORS.going,
    lineHeight: 17,
  },
  debugViewBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: 9,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.accentSoft,
  },
  debugViewBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  dangerResetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: 4,
    paddingVertical: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.mutedSoft,
    borderWidth: 1,
    borderColor: 'rgba(224, 108, 117, 0.4)',
  },
  dangerResetText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.muted,
  },
  portraitModalRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  portraitModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  portraitModalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  portraitModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
  },
  portraitModalScroll: {
    padding: SPACING.lg,
    gap: 10,
  },
  fullDescCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.lg,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.45)',
    padding: SPACING.md,
    gap: 6,
    marginBottom: 4,
  },
  fullDescLabel: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D8CEFF',
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  fullDescText: {
    fontSize: 14,
    color: COLORS.text,
    lineHeight: 21,
  },
  traitsHeading: {
    fontSize: 12.5,
    fontWeight: '800',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.4,
    marginTop: 4,
  },
  traitRowCard: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 11,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(139, 108, 255, 0.3)',
    padding: 12,
  },
  traitRowCardLocked: {
    borderColor: COLORS.border,
    opacity: 0.72,
  },
  traitIconBox: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
  },
  traitIconBoxUnlocked: {
    backgroundColor: COLORS.accentSoft,
  },
  traitIconBoxLocked: {
    backgroundColor: COLORS.surfaceElevated,
  },
  traitTextCol: {
    flex: 1,
    gap: 4,
  },
  traitTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  traitTitle: {
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.text,
    flex: 1,
  },
  traitTitleLocked: {
    color: COLORS.textMuted,
  },
  traitSummary: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18.5,
  },
  traitLockedHint: {
    fontSize: 12,
    color: COLORS.textSubtle,
  },
  traitMiniTrack: {
    height: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    overflow: 'hidden',
    marginTop: 2,
  },
  traitMiniFill: {
    height: '100%',
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  debugModalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.65)',
    justifyContent: 'flex-end',
  },
  debugModalSheet: {
    backgroundColor: COLORS.surface,
    borderTopLeftRadius: RADIUS.lg,
    borderTopRightRadius: RADIUS.lg,
    padding: SPACING.lg,
    gap: SPACING.sm,
    maxHeight: '82%',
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
    fontSize: 12,
    color: COLORS.textMuted,
  },
  debugModalInput: {
    backgroundColor: COLORS.bg,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    color: COLORS.text,
    fontSize: 11,
    minHeight: 260,
    maxHeight: 420,
    textAlignVertical: 'top',
  },
  pressed: {
    opacity: 0.78,
  },
});
