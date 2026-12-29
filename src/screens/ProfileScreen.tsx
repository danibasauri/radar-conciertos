import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useState } from 'react';
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { FLOATING_AUDIO_PLAYER_CLEARANCE } from '../components/FloatingAudioPlayer';
import { getBundledPastFestivalSeries } from '../data/pastFestivals';
import type { RootStackParamList } from '../navigation/AppNavigator';
import { findCalibrationCandidates } from '../scoring';
import {
  useActiveProfileSlot,
  useAppActions,
  useAppSelector,
  useAppStore,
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
import { COLORS, RADIUS, SPACING } from '../theme';
import type { Artist } from '../types';
import { confirmAction } from '../utils/confirm';
import { exportScoringDebugJson } from '../utils/debugExport';
import { getTodayDateKey } from '../utils/format';
import { clearArtistPreviewCache } from '../utils/musicPreview';
import { computeRadarLevel } from '../utils/radarLevel';
import { MusicalPortraitModal } from './profile/MusicalPortraitModal';
import { ProfileEventsTab } from './profile/ProfileEventsTab';
import { ProfileSettingsTab } from './profile/ProfileSettingsTab';
import { profileSharedStyles } from './profile/profileSharedStyles';
import { ProfileTastesTab } from './profile/ProfileTastesTab';

type NavProp = NativeStackNavigationProp<RootStackParamList>;
type ProfileTab = 'tastes' | 'events' | 'settings';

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
    switchProfileSlot,
    openTuner,
    refreshLocation,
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

  const [profileTab, setProfileTab] = useState<ProfileTab>('tastes');
  const [portraitModalVisible, setPortraitModalVisible] = useState(false);

  const [exportingDebug, setExportingDebug] = useState(false);
  const [debugStatusMessage, setDebugStatusMessage] = useState<string | null>(
    null
  );
  const [lastDebugJson, setLastDebugJson] = useState<string | null>(null);
  const [debugModalVisible, setDebugModalVisible] = useState(false);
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

  const handleConfirmReset = useCallback(() => {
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

  return (
    <View style={styles.safeArea}>
      <ScrollView
        contentContainerStyle={[
          styles.scrollContent,
          {
            paddingTop: SPACING.md,
            paddingBottom:
              Math.max(insets.bottom, SPACING.xl) +
              (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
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
                pressed && profileSharedStyles.pressed,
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
              ❤️ {artistBuckets.love.length} · 👍 {artistBuckets.like.length} ·
              👎 {artistBuckets.muted.length} · {interestedEvents.length}{' '}
              {interestedEvents.length === 1 ? 'plan' : 'planes'}
              {attendedEvents.length > 0
                ? ` · ${attendedEvents.length} fui`
                : ''}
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

        {profileTab === 'tastes' && (
          <ProfileTastesTab
            radarLevel={radarLevel}
            isGeminiProvider={isGeminiProvider}
            onboardingCompleted={onboardingCompleted}
            calibrationCounts={calibrationCounts}
            learnedTags={learnedTags}
            artistBuckets={artistBuckets}
            onOpenPortraitModal={() => setPortraitModalVisible(true)}
            onOpenTuner={openTuner}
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
            onOpenEvent={handleOpenEvent}
            onOpenArtist={handleOpenArtist}
            onOpenVenue={handleOpenVenue}
            onToggleArtistStatus={toggleArtistStatus}
            onToggleEventIntent={toggleEventIntent}
          />
        )}

        {profileTab === 'settings' && (
          <ProfileSettingsTab
            isSandboxProfile={isSandboxProfile}
            radarPreferences={radarPreferences}
            homeCity={selectorInput.homeLocation.city}
            locationSource={locationSource}
            exportingDebug={exportingDebug}
            debugStatusMessage={debugStatusMessage}
            lastDebugJson={lastDebugJson}
            onSwitchProfileSlot={switchProfileSlot}
            onChangeRadarPreferences={setRadarPreferences}
            onRefreshLocation={refreshLocation}
            onExportDebugJson={handleExportDebugJson}
            onClearPreviewCache={handleClearPreviewCache}
            onOpenDebugModal={() => setDebugModalVisible(true)}
            onConfirmReset={handleConfirmReset}
          />
        )}
      </ScrollView>

      {/* Modal: Tu Retrato Musical Completo */}
      <MusicalPortraitModal
        visible={portraitModalVisible}
        radarLevel={radarLevel}
        topInset={insets.top}
        bottomInset={insets.bottom}
        onClose={() => setPortraitModalVisible(false)}
      />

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
                style={({ pressed }) => [
                  pressed && profileSharedStyles.pressed,
                ]}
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
});
