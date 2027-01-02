import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useMemo, useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { recommendTunerMode } from '../components/tuner/tunerShared';
import { useSignalFaderDragging } from '../components/SignalFaderOverlay';
import {
  UnderlineTabs,
  type UnderlineTabItem,
} from '../components/UnderlineTabs';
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
} from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TYPOGRAPHY,
} from '../theme';
import type { Artist, Venue } from '../types';
import { confirmAction } from '../utils/confirm';
import { clearArtistPreviewCache } from '../utils/musicPreview';
import { computeRadarLevel } from '../utils/radarLevel';
import { useTodayDateKey } from '../utils/useTodayDateKey';
import { MusicalPortraitModal } from './profile/MusicalPortraitModal';
import { ProfileArtistsTab } from './profile/ProfileArtistsTab';
import { ProfileSettingsTab } from './profile/ProfileSettingsTab';
import { profileSharedStyles } from './profile/profileSharedStyles';
import { ProfileTastesTab } from './profile/ProfileTastesTab';

type NavProp = NativeStackNavigationProp<RootStackParamList>;
type ProfileTab = 'tastes' | 'artists' | 'settings';

export const ProfileScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const audioPlayerActive = useIsAudioPreviewActive();
  const isFaderDragging = useSignalFaderDragging();
  const store = useAppStore();
  const {
    adapters,
    toggleArtistStatus,
    setRadarPreferences,
    setTagOverride,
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
  const feedStatus = useFeedStatus();

  const [profileTab, setProfileTab] = useState<ProfileTab>('tastes');
  const [portraitModalVisible, setPortraitModalVisible] = useState(false);
  const [previewCacheMessage, setPreviewCacheMessage] = useState<string | null>(
    null
  );
  const todayKey = useTodayDateKey();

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
  const learnedTags = useMemo(
    () => selectLearnedTagsProfile(selectorInput),
    [selectorInput]
  );

  const favoriteVenues = useMemo<Venue[]>(() => {
    const ids = selectorInput.favoriteVenueIds ?? [];
    const list: Venue[] = [];
    for (const id of ids) {
      const v = selectorInput.venuesById[id];
      if (v) list.push(v);
    }
    list.sort((a, b) => a.name.localeCompare(b.name));
    return list;
  }, [selectorInput.favoriteVenueIds, selectorInput.venuesById]);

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

  // Live agenda counts for the smart calibration recommendation (only when `MI ADN` is visible)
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

  const handleOpenTunerChooser = useCallback(() => {
    openTuner();
  }, [openTuner]);

  const handleSwitchProfileSlot = useCallback(
    async (
      slot: 'main' | 'sandbox',
      options?: { openOnboardingIfEmpty?: boolean }
    ) => {
      await switchProfileSlot(slot, options);
    },
    [switchProfileSlot]
  );

  const handleConfirmReset = useCallback(() => {
    const label = isSandboxProfile ? 'perfil de pruebas' : 'perfil principal';
    confirmAction(
      `Reiniciar ${label}`,
      isSandboxProfile
        ? 'Se vaciará el perfil de pruebas para empezar el tutorial desde cero. Tu perfil principal quedará intacto.'
        : 'Se borrarán todos tus artistas guardados, preferencias e intenciones de tu perfil principal.',
      'Reiniciar',
      () => {
        void resetUserOverrides({ reopenOnboarding: true });
      }
    );
  }, [isSandboxProfile, resetUserOverrides]);

  const handleClearPreviewCache = useCallback(async () => {
    await clearArtistPreviewCache();
    setPreviewCacheMessage(
      'Caché de previews limpiada. Las próximas escuchas se recargarán de cero.'
    );
  }, []);

  const profileTabs = useMemo<UnderlineTabItem<ProfileTab>[]>(
    () => [
      { key: 'tastes', label: 'MI ADN' },
      { key: 'artists', label: 'ARTISTAS', count: totalArtistsCount },
      { key: 'settings', label: 'AJUSTES' },
    ],
    [totalArtistsCount]
  );

  const listBottomPadding =
    SPACING.lg + (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  return (
    <View style={styles.container}>
      {/* Cabecera raíz de la pestaña PERFIL en Barlow Condensed */}
      <View
        style={[styles.tabHeader, { paddingTop: insets.top + SPACING.sm }]}
      >
        <Text style={styles.tabHeaderTitle}>PERFIL</Text>
        {isSandboxProfile && (
          <View style={styles.sandboxPill}>
            <Text style={styles.sandboxPillText}>PRUEBAS</Text>
          </View>
        )}
      </View>

      {isSandboxProfile && (
        <View style={styles.sandboxBannerWrap}>
          <View style={styles.sandboxBanner}>
            <View style={styles.sandboxBannerLeft}>
              <Ionicons
                name="flask-outline"
                size={14}
                color={COLORS.textPrimary}
              />
              <Text style={styles.sandboxBannerTitle} numberOfLines={1}>
                Modo pruebas · tu perfil real está a salvo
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
              <Text style={styles.sandboxSwitchBtnText}>VOLVER</Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* 3 UnderlineTabs: MI ADN / ARTISTAS / AJUSTES */}
      <UnderlineTabs
        tabs={profileTabs}
        activeKey={profileTab}
        onChange={setProfileTab}
      />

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
            favoriteVenues={favoriteVenues}
            bottomPadding={listBottomPadding}
            onOpenPortraitModal={() => setPortraitModalVisible(true)}
            onOpenTuner={handleOpenTunerChooser}
            onOpenVenue={handleOpenVenue}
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

        {profileTab === 'settings' && (
          <ScrollView
            style={styles.settingsScroll}
            scrollEnabled={!isFaderDragging}
            contentContainerStyle={[
              styles.settingsScrollContent,
              { paddingBottom: listBottomPadding },
            ]}
            showsVerticalScrollIndicator={false}
          >
            <ProfileSettingsTab
              isSandboxProfile={isSandboxProfile}
              radarPreferences={radarPreferences}
              homeCity={selectorInput.homeLocation.city}
              locationSource={locationSource}
              previewCacheStatusMessage={previewCacheMessage}
              feedGeneratedAt={feedGeneratedAt}
              feedStatus={feedStatus}
              onSwitchProfileSlot={handleSwitchProfileSlot}
              onChangeRadarPreferences={setRadarPreferences}
              onRefreshLocation={refreshLocation}
              onClearPreviewCache={handleClearPreviewCache}
              onConfirmReset={handleConfirmReset}
            />
          </ScrollView>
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
    </View>
  );
};

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  tabHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.xs,
    backgroundColor: COLORS.background,
  },
  tabHeaderTitle: {
    ...TYPOGRAPHY.screenTitle,
    color: COLORS.textPrimary,
    letterSpacing: 1.0,
  },
  sandboxPill: {
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  sandboxPillText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10.5,
    letterSpacing: 0.8,
    color: COLORS.textPrimary,
  },
  sandboxBannerWrap: {
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.xs,
    backgroundColor: COLORS.background,
  },
  sandboxBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    borderRadius: RADIUS.sm,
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
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  sandboxSwitchBtn: {
    paddingHorizontal: 9,
    height: 26,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sandboxSwitchBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11,
    letterSpacing: 0.8,
    color: COLORS.onAccent,
  },
  body: {
    flex: 1,
  },
  settingsScroll: {
    flex: 1,
  },
  settingsScrollContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.md,
    gap: SPACING.lg,
  },
});
