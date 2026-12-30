import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useLayoutEffect, useMemo, useState } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { recommendTunerMode } from '../components/tuner/tunerShared';
import { getBundledPastFestivalSeries } from '../data/pastFestivals';
import type { RootStackParamList } from '../navigation/navigationService';
import { findCalibrationCandidates } from '../scoring';
import {
  useActiveProfileSlot,
  useAppActions,
  useAppSelector,
  useAppStore,
  useFeedStatus,
  useRadarPreferences,
  useScoringSelectorInput,
  useTunerModalVisible,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import {
  buildScoringContext,
  selectAttendedEvents,
  selectInterestedEvents,
  selectLearnedTagsProfile,
  selectPassedEvents,
} from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  RADIUS,
  SPACING,
} from '../theme';
import type { Artist } from '../types';
import { confirmAction } from '../utils/confirm';
import { exportScoringDebugJson } from '../utils/debugExport';
import { clearArtistPreviewCache } from '../utils/musicPreview';
import { useTodayDateKey } from '../utils/useTodayDateKey';
import {
  formatBackupSummaryText,
  formatPositiveArtistsExport,
  parseProfileBackupJson,
  serializeProfileBackup,
  summarizeOverridesForBackup,
} from '../utils/profileBackup';
import { computeRadarLevel } from '../utils/radarLevel';
import { MusicalPortraitModal } from './profile/MusicalPortraitModal';
import { ProfileArtistsTab } from './profile/ProfileArtistsTab';
import { ProfileEventsTab } from './profile/ProfileEventsTab';
import { ProfileSettingsTab } from './profile/ProfileSettingsTab';
import { profileSharedStyles } from './profile/profileSharedStyles';
import { ProfileTastesTab } from './profile/ProfileTastesTab';

type NavProp = NativeStackNavigationProp<RootStackParamList>;
type ProfileTab = 'tastes' | 'artists' | 'events';

export const ProfileScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const audioPlayerActive = useIsAudioPreviewActive();
  const store = useAppStore();
  const {
    adapters,
    toggleArtistStatus,
    toggleEventIntent,
    setRadarPreferences,
    setTagOverride,
    switchProfileSlot,
    openTuner,
    refreshLocation,
    importUserOverrides,
    resetUserOverrides,
  } = useAppActions();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  const pausedForModal = useTunerModalVisible();
  const activeProfileSlot = useActiveProfileSlot();
  const radarPreferences = useRadarPreferences();
  const locationSource = useAppSelector((s) => s.locationSource, 'user');
  const onboardingCompleted = useAppSelector(
    (s) => s.onboardingCompleted,
    'user'
  );
  const feedGeneratedAt = useAppSelector((s) => s.feedGeneratedAt, 'catalog');
  const feedStatus = useFeedStatus();

  const [profileTab, setProfileTab] = useState<ProfileTab>('tastes');
  const [portraitModalVisible, setPortraitModalVisible] = useState(false);
  const [settingsModalVisible, setSettingsModalVisible] = useState(false);

  const [exportingDebug, setExportingDebug] = useState(false);
  const [debugStatusMessage, setDebugStatusMessage] = useState<string | null>(
    null
  );
  const [lastDebugJson, setLastDebugJson] = useState<string | null>(null);
  const [settingsSubView, setSettingsSubView] = useState<
    'main' | 'debug_json' | 'backup_json' | 'positive_artists' | 'restore_backup'
  >('main');
  const [exportingBackup, setExportingBackup] = useState(false);
  const [backupStatusMessage, setBackupStatusMessage] = useState<string | null>(
    null
  );
  const [lastBackupJson, setLastBackupJson] = useState<string | null>(null);
  const [exportingPositiveArtists, setExportingPositiveArtists] =
    useState(false);
  const [positiveArtistsStatusMessage, setPositiveArtistsStatusMessage] =
    useState<string | null>(null);
  const [lastPositiveArtistsText, setLastPositiveArtistsText] = useState<
    string | null
  >(null);
  const [restoreInput, setRestoreInput] = useState('');
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [restoringBackup, setRestoringBackup] = useState(false);
  const todayKey = useTodayDateKey();

  const isGeminiProvider = adapters.tunerProvider.providerId === 'gemini';
  const isSandboxProfile = activeProfileSlot === 'sandbox';

  useLayoutEffect(() => {
    navigation.setOptions({
      title: isSandboxProfile ? 'Radar · Pruebas' : 'Mi Radar',
      headerRight: () => (
        <Pressable
          onPress={() => setSettingsModalVisible(true)}
          hitSlop={8}
          style={({ pressed }) => [
            styles.headerSettingsBtn,
            pressed && profileSharedStyles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Abrir ajustes"
        >
          <Ionicons
            name="options-outline"
            size={16}
            color={COLORS.text}
          />
          <Text style={styles.headerSettingsLabel}>Ajustes</Text>
        </Pressable>
      ),
    });
  }, [navigation, isSandboxProfile]);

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
    const idol: Artist[] = [];
    const love: Artist[] = [];
    const like: Artist[] = [];
    const muted: Artist[] = [];
    if (selectorInput.ratedArtistIds) {
      for (const id of selectorInput.ratedArtistIds) {
        const artist = selectorInput.artistsById[id];
        if (!artist) continue;
        if (artist.status === 'idol') idol.push(artist);
        else if (artist.status === 'love') love.push(artist);
        else if (artist.status === 'like') like.push(artist);
        else if (artist.status === 'muted') muted.push(artist);
      }
    } else {
      for (const artist of Object.values(selectorInput.artistsById)) {
        if (artist.status === 'idol') idol.push(artist);
        else if (artist.status === 'love') love.push(artist);
        else if (artist.status === 'like') like.push(artist);
        else if (artist.status === 'muted') muted.push(artist);
      }
    }
    idol.sort((a, b) => a.name.localeCompare(b.name));
    love.sort((a, b) => a.name.localeCompare(b.name));
    like.sort((a, b) => a.name.localeCompare(b.name));
    muted.sort((a, b) => a.name.localeCompare(b.name));
    return { idol, love, like, muted };
  }, [selectorInput.artistsById, selectorInput.ratedArtistIds]);

  const totalArtistsCount =
    artistBuckets.idol.length +
    artistBuckets.love.length +
    artistBuckets.like.length +
    artistBuckets.muted.length;
  const totalEventsCount = interestedEvents.length + attendedEvents.length;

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

  // Live agenda counts for the smart calibration recommendation (only when `Mi ADN` is visible)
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

  const recommendation = useMemo(
    () =>
      recommendTunerMode({
        idolCount: artistBuckets.idol.length,
        loveCount: artistBuckets.love.length,
        likeCount: artistBuckets.like.length,
        mutedCount: artistBuckets.muted.length,
        mixedCount: calibrationCounts.mixed,
        noiseCount: calibrationCounts.noise,
      }),
    [
      artistBuckets.idol.length,
      artistBuckets.love.length,
      artistBuckets.like.length,
      artistBuckets.muted.length,
      calibrationCounts.mixed,
      calibrationCounts.noise,
    ]
  );

  const festivalArchiveSeries = useMemo(() => {
    return getBundledPastFestivalSeries();
  }, []);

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

  const handleOpenTunerChooser = useCallback(() => {
    openTuner();
  }, [openTuner]);

  const handleSwitchProfileSlotFromSettings = useCallback(
    async (
      slot: 'main' | 'sandbox',
      options?: { openOnboardingIfEmpty?: boolean }
    ) => {
      if (options?.openOnboardingIfEmpty) {
        setSettingsModalVisible(false);
      }
      await switchProfileSlot(slot, options);
    },
    [switchProfileSlot]
  );

  const handleCloseSettingsModal = useCallback(() => {
    setSettingsSubView('main');
    setRestoreError(null);
    setSettingsModalVisible(false);
  }, []);

  const handleExportProfileBackup = useCallback(async () => {
    if (exportingBackup) return;
    setExportingBackup(true);
    setBackupStatusMessage(null);
    try {
      const userSnap = store.getUserSnapshot();
      const json = serializeProfileBackup(
        userSnap.overrides,
        userSnap.activeProfileSlot
      );
      const summary = summarizeOverridesForBackup(userSnap.overrides);
      let summaryText = formatBackupSummaryText(json, summary);
      if (Platform.OS === 'web') {
        try {
          const nav = (globalThis as { navigator?: { clipboard?: { writeText?: (s: string) => Promise<void> } } }).navigator;
          if (nav?.clipboard?.writeText) {
            await nav.clipboard.writeText(json);
            summaryText = `${summaryText} Copiada al portapapeles.`;
          }
        } catch {
          // Fallback to viewing in modal
        }
      } else {
        try {
          const dateTag = new Date().toISOString().slice(0, 10);
          await Share.share({
            title: `radar-conciertos-backup-${dateTag}.json`,
            message: json,
          });
        } catch {
          // User may dismiss share sheet; JSON remains accessible in modal
        }
      }
      setLastBackupJson(json);
      setBackupStatusMessage(summaryText);
    } catch (err) {
      setBackupStatusMessage(
        err instanceof Error
          ? `Error al exportar copia: ${err.message}`
          : 'No se pudo generar la copia de seguridad.'
      );
    } finally {
      setExportingBackup(false);
    }
  }, [exportingBackup, store]);

  const handleExportPositiveArtists = useCallback(async () => {
    if (exportingPositiveArtists) return;
    setExportingPositiveArtists(true);
    setPositiveArtistsStatusMessage(null);
    try {
      const catalogSnap = store.getCatalogSnapshot();
      const { text, counts } = formatPositiveArtistsExport(
        catalogSnap.artistsById,
        {
          idolArtistIds: catalogSnap.indices.idolArtistIds,
          loveArtistIds: catalogSnap.indices.loveArtistIds,
          likeArtistIds: catalogSnap.indices.likeArtistIds,
        }
      );
      if (counts.total === 0) {
        setPositiveArtistsStatusMessage(
          'Todavía no tienes artistas marcados como Ídolo, Love o Like.'
        );
        return;
      }
      setLastPositiveArtistsText(text);
      setPositiveArtistsStatusMessage(
        `Lista lista (${counts.total} artistas · ${counts.idol} ídolo, ${counts.love} love, ${counts.like} like).`
      );
      // Open the selectable viewer immediately so nothing stalls behind a nested native share sheet
      setSettingsSubView('positive_artists');
    } catch (err) {
      setPositiveArtistsStatusMessage(
        err instanceof Error
          ? `Error al exportar artistas: ${err.message}`
          : 'No se pudo generar la lista de artistas.'
      );
    } finally {
      setExportingPositiveArtists(false);
    }
  }, [exportingPositiveArtists, store]);

  const handleShareTextPayload = useCallback(
    async (title: string, text: string) => {
      if (!text) return;
      if (Platform.OS === 'web') {
        try {
          const nav = (
            globalThis as {
              navigator?: {
                clipboard?: { writeText?: (s: string) => Promise<void> };
              };
            }
          ).navigator;
          if (nav?.clipboard?.writeText) {
            await nav.clipboard.writeText(text);
            setPositiveArtistsStatusMessage('Copiado al portapapeles.');
          }
        } catch {
          // Text stays selectable on screen
        }
        return;
      }
      try {
        await Share.share({ title, message: text });
      } catch {
        // User dismissed share sheet; text stays selectable on screen
      }
    },
    []
  );

  const handleRestoreProfileBackup = useCallback(async () => {
    if (restoringBackup) return;
    const parsed = parseProfileBackupJson(restoreInput);
    if (!parsed.ok) {
      setRestoreError(parsed.error);
      return;
    }
    setRestoringBackup(true);
    setRestoreError(null);
    try {
      await importUserOverrides(parsed.overrides);
      const totalArts =
        (parsed.summary.idolArtists ?? 0) +
        parsed.summary.loveArtists +
        parsed.summary.likeArtists +
        parsed.summary.mutedArtists;
      setBackupStatusMessage(
        `Copia restaurada: ${totalArts} artistas, ${parsed.summary.attendedEvents} fui, ${parsed.summary.interestedEvents} me cuadra.`
      );
      setRestoreInput('');
      setSettingsSubView('main');
    } catch (err) {
      setRestoreError(
        err instanceof Error
          ? `Error al restaurar: ${err.message}`
          : 'No se pudo restaurar la copia.'
      );
    } finally {
      setRestoringBackup(false);
    }
  }, [importUserOverrides, restoreInput, restoringBackup]);

  const handleConfirmReset = useCallback(() => {
    const label = isSandboxProfile ? 'perfil de pruebas' : 'perfil principal';
    confirmAction(
      `Reiniciar ${label}`,
      isSandboxProfile
        ? 'Se vaciará el perfil de pruebas para empezar el tutorial desde cero. Tu perfil principal quedará intacto.'
        : 'Se borrarán todos tus artistas guardados (love, like, silenciados), preferencias e intenciones de tu perfil principal.',
      'Reiniciar',
      () => {
        setSettingsModalVisible(false);
        void resetUserOverrides({ reopenOnboarding: true });
      }
    );
  }, [isSandboxProfile, resetUserOverrides]);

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

  const listBottomPadding =
    Math.max(insets.bottom, SPACING.lg) +
    (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  return (
    <View style={styles.container}>
      {/* Cabecera fija compacta (misma filosofía que ArtistDetail / VenueDetail) */}
      <View style={styles.fixedHeader}>
        {isSandboxProfile && (
          <View style={styles.sandboxBanner}>
            <View style={styles.sandboxBannerLeft}>
              <Ionicons name="flask" size={15} color={COLORS.wouldGo} />
              <Text style={styles.sandboxBannerTitle} numberOfLines={1}>
                Modo pruebas · tu radar real está a salvo
              </Text>
            </View>
            <Pressable
              onPress={() => {
                void switchProfileSlot('main', {
                  openOnboardingIfEmpty: false,
                });
              }}
              style={({ pressed }) => [
                styles.sandboxSwitchBtn,
                pressed && profileSharedStyles.pressed,
              ]}
            >
              <Text style={styles.sandboxSwitchBtnText}>Volver</Text>
            </Pressable>
          </View>
        )}

        {/* Navegación principal en 3 pestañas equilibradas */}
        <View style={styles.profileTabsBar}>
          <ProfileTabButton
            label="Mi ADN"
            icon="sparkles"
            active={profileTab === 'tastes'}
            onPress={() => setProfileTab('tastes')}
          />
          <ProfileTabButton
            label={
              totalArtistsCount > 0
                ? `Artistas (${totalArtistsCount})`
                : 'Artistas'
            }
            icon="musical-notes"
            active={profileTab === 'artists'}
            onPress={() => setProfileTab('artists')}
          />
          <ProfileTabButton
            label={
              totalEventsCount > 0
                ? `Eventos (${totalEventsCount})`
                : 'Eventos'
            }
            icon="calendar-outline"
            active={profileTab === 'events'}
            onPress={() => setProfileTab('events')}
          />
        </View>
      </View>

      {/* Zona inferior independiente con scroll propio por pestaña */}
      <View style={styles.body}>
        {profileTab === 'tastes' && (
          <ProfileTastesTab
            radarLevel={radarLevel}
            stats={{
              idol: artistBuckets.idol.length,
              love: artistBuckets.love.length,
              like: artistBuckets.like.length,
              muted: artistBuckets.muted.length,
              interested: interestedEvents.length,
              attended: attendedEvents.length,
            }}
            isGeminiProvider={isGeminiProvider}
            onboardingCompleted={onboardingCompleted}
            recommendation={recommendation}
            learnedTags={learnedTags}
            bottomPadding={listBottomPadding}
            onOpenPortraitModal={() => setPortraitModalVisible(true)}
            onOpenTuner={handleOpenTunerChooser}
            onSetTagOverride={setTagOverride}
          />
        )}

        {profileTab === 'artists' && (
          <ProfileArtistsTab
            artistBuckets={artistBuckets}
            bottomPadding={listBottomPadding}
            onOpenArtist={handleOpenArtist}
            onToggleArtistStatus={toggleArtistStatus}
          />
        )}

        {profileTab === 'events' && (
          <ProfileEventsTab
            interestedEvents={interestedEvents}
            attendedEvents={attendedEvents}
            passedEvents={passedEvents}
            festivalArchiveSeries={festivalArchiveSeries}
            eventsById={selectorInput.eventsById}
            homeCity={selectorInput.homeLocation.city}
            bottomPadding={listBottomPadding}
            onOpenEvent={handleOpenEvent}
            onOpenArtist={handleOpenArtist}
            onToggleArtistStatus={toggleArtistStatus}
            onToggleEventIntent={toggleEventIntent}
          />
        )}
      </View>

      {/* Modal: Tu Retrato Musical Completo */}
      <MusicalPortraitModal
        visible={portraitModalVisible}
        radarLevel={radarLevel}
        topInset={insets.top}
        bottomInset={insets.bottom}
        onClose={() => setPortraitModalVisible(false)}
      />

      {/* Modal: Ajustes (accesible desde la cabecera sin saturar las pestañas) */}
      {settingsModalVisible && (
        <Modal
          visible={settingsModalVisible}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() => {
            if (settingsSubView !== 'main') {
              setSettingsSubView('main');
              setRestoreError(null);
            } else {
              handleCloseSettingsModal();
            }
          }}
        >
          <View
            style={[
              styles.settingsModalRoot,
              {
                paddingTop:
                  Platform.OS === 'ios'
                    ? SPACING.md
                    : Math.max(insets.top, SPACING.md),
              },
            ]}
          >
          <View style={styles.settingsModalHeader}>
            <View style={styles.settingsModalHeaderLeft}>
              {settingsSubView !== 'main' ? (
                <Pressable
                  onPress={() => {
                    setSettingsSubView('main');
                    setRestoreError(null);
                  }}
                  style={profileSharedStyles.iconBtn}
                  accessibilityLabel="Volver a ajustes"
                >
                  <Ionicons
                    name="chevron-back"
                    size={18}
                    color={COLORS.textMuted}
                  />
                </Pressable>
              ) : (
                <Ionicons
                  name="options-outline"
                  size={18}
                  color="#D8CEFF"
                />
              )}
              <Text style={styles.settingsModalTitle}>
                {settingsSubView === 'debug_json'
                  ? 'JSON de diagnóstico'
                  : settingsSubView === 'backup_json'
                  ? 'Copia de seguridad (JSON)'
                  : settingsSubView === 'positive_artists'
                  ? 'Artistas positivos (lista)'
                  : settingsSubView === 'restore_backup'
                  ? 'Restaurar copia'
                  : 'Ajustes del Radar'}
              </Text>
            </View>
            <Pressable
              onPress={handleCloseSettingsModal}
              style={profileSharedStyles.iconBtn}
              accessibilityLabel="Cerrar ajustes"
            >
              <Ionicons name="close" size={20} color={COLORS.textMuted} />
            </Pressable>
          </View>

          {settingsSubView === 'debug_json' ||
          settingsSubView === 'backup_json' ||
          settingsSubView === 'positive_artists' ? (
            <View
              style={[
                styles.debugInlineBody,
                { paddingBottom: Math.max(insets.bottom, SPACING.lg) },
              ]}
            >
              <View style={styles.viewerActionRow}>
                <Text style={styles.debugModalHint}>
                  Mantén pulsado sobre el texto para seleccionar y copiar, o usa
                  Compartir:
                </Text>
                <Pressable
                  onPress={() => {
                    const activeText =
                      settingsSubView === 'positive_artists'
                        ? lastPositiveArtistsText ?? ''
                        : settingsSubView === 'backup_json'
                        ? lastBackupJson ?? ''
                        : lastDebugJson ?? '';
                    const dateTag = new Date().toISOString().slice(0, 10);
                    const title =
                      settingsSubView === 'positive_artists'
                        ? `radar-artistas-positivos-${dateTag}.txt`
                        : settingsSubView === 'backup_json'
                        ? `radar-conciertos-backup-${dateTag}.json`
                        : `radar-conciertos-debug-${dateTag}.json`;
                    void handleShareTextPayload(title, activeText);
                  }}
                  style={({ pressed }) => [
                    styles.restoreConfirmBtn,
                    pressed && profileSharedStyles.pressed,
                  ]}
                >
                  <Ionicons name="share-outline" size={16} color="#FFFFFF" />
                  <Text style={styles.restoreConfirmBtnText}>
                    {Platform.OS === 'web'
                      ? 'Copiar al portapapeles'
                      : 'Compartir / guardar texto'}
                  </Text>
                </Pressable>
              </View>
              <ScrollView
                style={styles.viewerScrollBox}
                contentContainerStyle={styles.viewerScrollContent}
                nestedScrollEnabled
              >
                <Text
                  selectable
                  style={[
                    styles.viewerSelectableText,
                    settingsSubView === 'positive_artists' &&
                      styles.viewerSelectableListText,
                  ]}
                >
                  {settingsSubView === 'positive_artists'
                    ? lastPositiveArtistsText ?? ''
                    : settingsSubView === 'backup_json'
                    ? lastBackupJson ?? ''
                    : lastDebugJson ?? ''}
                </Text>
              </ScrollView>
            </View>
          ) : settingsSubView === 'restore_backup' ? (
            <KeyboardAvoidingView
              style={styles.debugInlineBody}
              behavior={Platform.OS === 'ios' ? 'padding' : undefined}
            >
              <View
                style={[
                  styles.debugInlineBody,
                  {
                    paddingHorizontal: 0,
                    paddingBottom: Math.max(insets.bottom, SPACING.lg),
                  },
                ]}
              >
                <Text style={styles.debugModalHint}>
                  Pega aquí el JSON de tu copia de seguridad. Reemplazará los
                  datos del perfil activo ({isSandboxProfile ? 'Pruebas' : 'Principal'}).
                </Text>
                <TextInput
                  value={restoreInput}
                  onChangeText={(text) => {
                    setRestoreInput(text);
                    if (restoreError) setRestoreError(null);
                  }}
                  placeholder='{"schemaVersion": 1, "app": "radar-conciertos", ...}'
                  placeholderTextColor={COLORS.textSubtle}
                  multiline
                  autoCapitalize="none"
                  autoCorrect={false}
                  scrollEnabled
                  style={styles.debugModalInput}
                />
                {restoreError && (
                  <Text style={styles.restoreErrorText}>{restoreError}</Text>
                )}
                <Pressable
                  onPress={() => {
                    void handleRestoreProfileBackup();
                  }}
                  disabled={restoringBackup}
                  style={({ pressed }) => [
                    styles.restoreConfirmBtn,
                    pressed && profileSharedStyles.pressed,
                  ]}
                >
                  <Ionicons
                    name="checkmark-circle-outline"
                    size={16}
                    color="#FFFFFF"
                  />
                  <Text style={styles.restoreConfirmBtnText}>
                    {restoringBackup
                      ? 'Restaurando...'
                      : 'Restaurar copia en este perfil'}
                  </Text>
                </Pressable>
              </View>
            </KeyboardAvoidingView>
          ) : (
            <ScrollView
              contentContainerStyle={[
                styles.settingsModalScroll,
                { paddingBottom: Math.max(insets.bottom, SPACING.xl) },
              ]}
            >
              <ProfileSettingsTab
                isSandboxProfile={isSandboxProfile}
                radarPreferences={radarPreferences}
                homeCity={selectorInput.homeLocation.city}
                locationSource={locationSource}
                exportingDebug={exportingDebug}
                debugStatusMessage={debugStatusMessage}
                lastDebugJson={lastDebugJson}
                exportingBackup={exportingBackup}
                backupStatusMessage={backupStatusMessage}
                lastBackupJson={lastBackupJson}
                backupCountsLabel={`${totalArtistsCount} artistas, ${totalEventsCount} eventos`}
                exportingPositiveArtists={exportingPositiveArtists}
                positiveArtistsStatusMessage={positiveArtistsStatusMessage}
                lastPositiveArtistsText={lastPositiveArtistsText}
                feedGeneratedAt={feedGeneratedAt}
                feedStatus={feedStatus}
                onSwitchProfileSlot={handleSwitchProfileSlotFromSettings}
                onChangeRadarPreferences={setRadarPreferences}
                onRefreshLocation={refreshLocation}
                onExportProfileBackup={handleExportProfileBackup}
                onOpenBackupJsonModal={() => setSettingsSubView('backup_json')}
                onExportPositiveArtists={handleExportPositiveArtists}
                onOpenPositiveArtistsModal={() =>
                  setSettingsSubView('positive_artists')
                }
                onOpenRestoreBackupModal={() => {
                  setRestoreError(null);
                  setSettingsSubView('restore_backup');
                }}
                onExportDebugJson={handleExportDebugJson}
                onClearPreviewCache={handleClearPreviewCache}
                onOpenDebugModal={() => setSettingsSubView('debug_json')}
                onConfirmReset={handleConfirmReset}
              />
            </ScrollView>
          )}
          </View>
        </Modal>
      )}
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
      pressed && profileSharedStyles.pressed,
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

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  headerSettingsBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  headerSettingsLabel: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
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
  body: {
    flex: 1,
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
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  sandboxBannerLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  sandboxBannerTitle: {
    flex: 1,
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  sandboxSwitchBtn: {
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.wouldGo,
  },
  sandboxSwitchBtnText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.wouldGo,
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
    paddingVertical: 8,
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
  settingsModalRoot: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  settingsModalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.md,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  settingsModalHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  settingsModalTitle: {
    fontSize: 18,
    fontWeight: '800',
    color: COLORS.text,
  },
  settingsModalScroll: {
    padding: SPACING.lg,
    gap: SPACING.md,
  },
  debugInlineBody: {
    flex: 1,
    padding: SPACING.lg,
    gap: SPACING.sm,
  },
  debugModalHint: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  viewerActionRow: {
    gap: SPACING.sm,
  },
  viewerScrollBox: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  viewerScrollContent: {
    padding: SPACING.md,
  },
  viewerSelectableText: {
    color: COLORS.text,
    fontSize: 11.5,
    lineHeight: 16,
  },
  viewerSelectableListText: {
    fontSize: 13.5,
    lineHeight: 20,
  },
  debugModalInput: {
    flex: 1,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
    color: COLORS.text,
    fontSize: 11,
    textAlignVertical: 'top',
  },
  restoreErrorText: {
    fontSize: 12,
    color: COLORS.muted,
    fontWeight: '600',
  },
  restoreConfirmBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
  },
  restoreConfirmBtnText: {
    fontSize: 14,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
