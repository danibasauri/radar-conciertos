import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { canonicalArtistKey } from '../adapters/shared/artistCanonicalization';
import { slugify } from '../adapters/shared/normalization';
import {
  navigateToArtist,
  useActiveRouteInfo,
} from '../navigation/navigationService';
import { normalizeArtistName } from '../state/appCatalogMerge';
import {
  useAppActions,
  useAppIndices,
  useArtistById,
  useTunerModalVisible,
} from '../state/AppStateContext';
import {
  useAudioPreviewActions,
  useAudioPreviewSnapshot,
  type AudioPreviewControlSnapshot,
} from '../state/AudioPreviewContext';
import {
  COLORS,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  TABULAR_NUMS,
} from '../theme';
import type { Artist } from '../types';
import {
  buildYouTubeLiveSearchUrl,
  openExternalUrl,
} from '../utils/deepLinks';
import { PreviewProgressBar } from './ArtistPreviewControls';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from './RatingControls';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const FULLSCREEN_STACK_ROUTES = new Set<string>(['Calendar']);

export interface FloatingAudioPlayerProps {
  /**
   * Set `true` inside `TunerModal` (a native `<Modal>`) so the player sits cleanly
   * in flow right above the step-navigation footer, never covering the artist list.
   */
  insideModal?: boolean;
}

/**
 * Anchored Spotify-style industrial MiniPlayer across the entire app.
 * Renders `null` at zero idle cost when no preview is active.
 */
export const MiniPlayer: React.FC<FloatingAudioPlayerProps> = ({
  insideModal = false,
}) => {
  const tunerModalVisible = useTunerModalVisible();
  const snapshot = useAudioPreviewSnapshot();

  if (insideModal && !tunerModalVisible) return null;
  if (!insideModal && tunerModalVisible) return null;
  if (snapshot.status === 'idle' || !snapshot.activeArtistName) return null;

  return <MiniPlayerBar snapshot={snapshot} insideModal={insideModal} />;
};

/** Backwards-compatible export used by `App.tsx` and `TunerModal.tsx`. */
export const FloatingAudioPlayer = MiniPlayer;

interface MiniPlayerBarProps {
  snapshot: AudioPreviewControlSnapshot;
  insideModal: boolean;
}

const MiniPlayerBar: React.FC<MiniPlayerBarProps> = ({
  snapshot,
  insideModal,
}) => {
  const insets = useSafeAreaInsets();
  const activeRoute = useActiveRouteInfo();
  const indices = useAppIndices();
  const { toggleArtistStatus, rateTunerArtist } = useAppActions();
  const { toggleArtistPreview, nextTrack, stop } = useAudioPreviewActions();

  const {
    activeArtistName,
    tracks,
    trackIndex,
    currentTrack,
    status,
    errorMessage,
  } = snapshot;
  const displayArtist = activeArtistName ?? '';

  // O(1) lookup of the playing artist inside the user's catalog
  const matchedArtistId = useMemo(() => {
    if (!displayArtist) return null;
    const norm = normalizeArtistName(displayArtist);
    if (norm) {
      const exact = indices.artistIdByNormName.get(norm);
      if (exact) return exact;
    }
    const canon = canonicalArtistKey(displayArtist);
    if (canon) {
      const byCanon = indices.artistIdByCanonKey.get(canon);
      if (byCanon) return byCanon;
    }
    return null;
  }, [displayArtist, indices.artistIdByNormName, indices.artistIdByCanonKey]);

  const liveArtist = useArtistById(matchedArtistId ?? '');
  const artistStatus = liveArtist?.status ?? 'neutral';

  const enterAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    enterAnim.setValue(0);
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 180,
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [enterAnim]);

  const buildFallbackManualArtist = useCallback(
    (name: string): Artist => {
      const clean = name.trim();
      const slug = slugify(clean) || 'artist';
      return {
        id: `a-live-${slug}`,
        name: clean,
        status: 'neutral',
        source: 'manual',
        tags: [],
      };
    },
    []
  );

  const handleToggleRating = useCallback(
    (target: ToggleableArtistStatus) => {
      const willBecomeMuted = target === 'muted' && artistStatus !== 'muted';

      if (liveArtist) {
        toggleArtistStatus(liveArtist.id, target);
      } else if (displayArtist) {
        const manual = buildFallbackManualArtist(displayArtist);
        rateTunerArtist(manual, target);
      }

      if (willBecomeMuted) {
        stop();
      }
    },
    [
      artistStatus,
      liveArtist,
      displayArtist,
      toggleArtistStatus,
      rateTunerArtist,
      buildFallbackManualArtist,
      stop,
    ]
  );

  const canOpenArtistDetail =
    !insideModal &&
    Boolean(displayArtist) &&
    !(
      activeRoute.name === 'ArtistDetail' &&
      liveArtist &&
      activeRoute.artistId === liveArtist.id
    );

  const handleOpenArtist = useCallback(() => {
    if (!canOpenArtistDetail || !displayArtist) return;
    if (liveArtist) {
      navigateToArtist(liveArtist.id);
      return;
    }
    const manual = buildFallbackManualArtist(displayArtist);
    navigateToArtist(manual.id, manual.name);
  }, [
    canOpenArtistDetail,
    displayArtist,
    liveArtist,
    buildFallbackManualArtist,
  ]);

  const isAboveTabBar =
    !insideModal &&
    !Boolean(activeRoute.name && FULLSCREEN_STACK_ROUTES.has(activeRoute.name));
  const targetDockOffset = isAboveTabBar ? -LAYOUT.tabBarHeight : 0;

  // Smooth GPU-driven vertical docking glide when switching between Tab screens and full-screen Stack routes
  const dockOffsetAnim = useRef(new Animated.Value(targetDockOffset)).current;
  const hasMountedDockRef = useRef(false);

  useEffect(() => {
    if (insideModal) return;
    if (!hasMountedDockRef.current) {
      hasMountedDockRef.current = true;
      dockOffsetAnim.setValue(targetDockOffset);
      return;
    }
    Animated.timing(dockOffsetAnim, {
      toValue: targetDockOffset,
      duration: 210,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [insideModal, targetDockOffset, dockOffsetAnim]);

  const isPlaying = status === 'playing';
  const isPaused = status === 'paused';
  const hasMultiple = tracks.length > 1;
  const showProgressBar = (isPlaying || isPaused) && Boolean(currentTrack);

  const safeAreaFillerOpacity = dockOffsetAnim.interpolate({
    inputRange: [-LAYOUT.tabBarHeight, -LAYOUT.tabBarHeight * 0.25, 0],
    outputRange: [0, 0.25, 1],
    extrapolate: 'clamp',
  });

  const enterTranslateY = enterAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [10, 0],
  });

  const combinedTranslateY = insideModal
    ? enterTranslateY
    : Animated.add(enterTranslateY, dockOffsetAnim);

  const containerStyle = insideModal
    ? styles.modalHost
    : [styles.dockedHost, { bottom: insets.bottom }];

  const animatedTransform = {
    opacity: enterAnim,
    transform: [{ translateY: combinedTranslateY }],
  };

  return (
    <Animated.View
      pointerEvents="box-none"
      style={[containerStyle, animatedTransform]}
    >
      <View style={styles.bar}>
        {/* Top 2px Stark White progress hairline */}
        {showProgressBar && (
          <View style={styles.progressWrap}>
            <PreviewProgressBar active={isPlaying || isPaused} />
          </View>
        )}

        {status === 'loading' ? (
          <View style={styles.row}>
            <View style={styles.artworkFallback}>
              <ActivityIndicator size="small" color={COLORS.accent} />
            </View>
            <View style={styles.infoCol}>
              <Text style={styles.artistName} numberOfLines={1}>
                {displayArtist}
              </Text>
              <Text style={styles.subtleMeta} numberOfLines={1}>
                Buscando preview…
              </Text>
            </View>
            <Pressable
              onPress={stop}
              hitSlop={8}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Cancelar búsqueda de preview"
            >
              <Ionicons name="close" size={19} color={COLORS.textMuted} />
            </Pressable>
          </View>
        ) : status === 'error' ? (
          <View style={styles.row}>
            <View style={styles.artworkFallback}>
              <Ionicons
                name="alert-circle-outline"
                size={20}
                color={COLORS.textSecondary}
              />
            </View>
            <View style={styles.infoCol}>
              <Text style={styles.artistName} numberOfLines={1}>
                {displayArtist}
              </Text>
              <Text style={styles.subtleMeta} numberOfLines={1}>
                {errorMessage ?? 'No se pudo cargar el preview'}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                void toggleArtistPreview(displayArtist, { forceRefresh: true });
              }}
              hitSlop={6}
              style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Reintentar preview de ${displayArtist}`}
            >
              <Ionicons name="refresh" size={13} color={COLORS.textPrimary} />
              <Text style={styles.actionChipText}>REINTENTAR</Text>
            </Pressable>
            <Pressable
              onPress={stop}
              hitSlop={8}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Cerrar reproductor"
            >
              <Ionicons name="close" size={19} color={COLORS.textMuted} />
            </Pressable>
          </View>
        ) : status === 'empty' ? (
          <View style={styles.row}>
            <Pressable
              onPress={handleOpenArtist}
              disabled={!canOpenArtistDetail}
              style={({ pressed }) => [
                styles.infoTrigger,
                canOpenArtistDetail && pressed && styles.pressed,
              ]}
            >
              <View style={styles.artworkFallback}>
                <Ionicons
                  name="musical-notes-outline"
                  size={18}
                  color={COLORS.textMuted}
                />
              </View>
              <View style={styles.infoCol}>
                <Text style={styles.artistName} numberOfLines={1}>
                  {displayArtist}
                </Text>
                <Text style={styles.subtleMeta} numberOfLines={1}>
                  Sin preview de audio
                </Text>
              </View>
            </Pressable>

            <View style={styles.controlsCluster}>
              <Pressable
                onPress={() => {
                  void openExternalUrl(buildYouTubeLiveSearchUrl(displayArtist));
                }}
                hitSlop={6}
                style={({ pressed }) => [styles.actionChip, pressed && styles.pressed]}
                accessibilityRole="link"
                accessibilityLabel={`Buscar ${displayArtist} en YouTube`}
              >
                <Ionicons name="logo-youtube" size={13} color={COLORS.textPrimary} />
                <Text style={styles.actionChipText}>YOUTUBE</Text>
              </Pressable>

              <RatingControls
                status={artistStatus}
                onToggle={handleToggleRating}
                artistName={displayArtist}
                instantSlide
                variant="icons"
              />

              <Pressable
                onPress={stop}
                hitSlop={8}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Cerrar aviso"
              >
                <Ionicons name="close" size={19} color={COLORS.textMuted} />
              </Pressable>
            </View>
          </View>
        ) : currentTrack ? (
          <View style={styles.row}>
            {/* Left: Play/Pause overlaid directly on sharp square artwork (consistent with card Play-on-left pattern) */}
            <Pressable
              onPress={() => {
                void toggleArtistPreview(displayArtist);
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.artworkPlayBtn,
                isPlaying && styles.artworkPlayBtnPlaying,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={
                isPlaying ? 'Pausar preview' : 'Reanudar preview'
              }
            >
              {currentTrack.artworkUrl ? (
                <Image
                  source={{ uri: currentTrack.artworkUrl }}
                  style={styles.artworkImage}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={120}
                />
              ) : (
                <View style={styles.artworkPlaceholderInner} />
              )}
              <View
                style={[
                  styles.artworkScrim,
                  isPlaying && styles.artworkScrimPlaying,
                ]}
              >
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={18}
                  color={COLORS.accent}
                  style={!isPlaying ? styles.playIconOpticalShift : undefined}
                />
              </View>
            </Pressable>

            {/* Center: Artist name + track counter + track title (tapping opens artist sheet) */}
            <Pressable
              onPress={handleOpenArtist}
              disabled={!canOpenArtistDetail}
              style={({ pressed }) => [
                styles.infoColTrigger,
                canOpenArtistDetail && pressed && styles.pressed,
              ]}
              accessibilityRole={canOpenArtistDetail ? 'button' : undefined}
              accessibilityLabel={
                canOpenArtistDetail
                  ? `Abrir ficha de ${displayArtist}`
                  : displayArtist
              }
            >
              <View style={styles.artistTitleRow}>
                <Text style={styles.artistName} numberOfLines={1}>
                  {displayArtist}
                </Text>
                {hasMultiple && (
                  <Text style={styles.trackCounter}>
                    {trackIndex + 1}/{tracks.length}
                  </Text>
                )}
              </View>
              <Text style={styles.trackTitle} numberOfLines={1}>
                {currentTrack.title}
              </Text>
            </Pressable>

            {/* Right: spacious Next + hairline divider + live-synced RatingControls + Close */}
            <View style={styles.controlsCluster}>
              {hasMultiple && (
                <Pressable
                  onPress={nextTrack}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.nextTrackBtn,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Siguiente canción (${trackIndex + 1} de ${tracks.length})`}
                >
                  <Ionicons
                    name="play-skip-forward"
                    size={16}
                    color={COLORS.textPrimary}
                  />
                </Pressable>
              )}

              {hasMultiple && <View style={styles.divider} />}

              <RatingControls
                status={artistStatus}
                onToggle={handleToggleRating}
                artistName={displayArtist}
                instantSlide
                variant="icons"
              />

              <Pressable
                onPress={stop}
                hitSlop={8}
                style={({ pressed }) => [
                  styles.closeBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Parar y cerrar reproductor"
              >
                <Ionicons name="close" size={19} color={COLORS.textMuted} />
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
      {!insideModal && insets.bottom > 0 && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.safeAreaFiller,
            {
              height: insets.bottom,
              bottom: -insets.bottom,
              opacity: safeAreaFillerOpacity,
            },
          ]}
        />
      )}
    </Animated.View>
  );
};

const styles = StyleSheet.create({
  dockedHost: {
    position: 'absolute',
    left: 0,
    right: 0,
    zIndex: 35,
  },
  safeAreaFiller: {
    position: 'absolute',
    left: 0,
    right: 0,
    backgroundColor: COLORS.surfaceElevated,
  },
  modalHost: {
    backgroundColor: COLORS.surfaceElevated,
  },
  bar: {
    backgroundColor: COLORS.surfaceElevated,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderStrong,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  progressWrap: {
    height: 2,
    width: '100%',
  },
  row: {
    minHeight: LAYOUT.miniPlayerHeight,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 11,
  },
  infoTrigger: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 11,
  },
  infoColTrigger: {
    flex: 1,
    minWidth: 0,
    justifyContent: 'center',
    gap: 2,
  },
  artworkPlayBtn: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    overflow: 'hidden',
    flexShrink: 0,
    position: 'relative',
  },
  artworkPlayBtnPlaying: {
    borderColor: COLORS.accent,
  },
  artworkImage: {
    width: '100%',
    height: '100%',
  },
  artworkPlaceholderInner: {
    width: '100%',
    height: '100%',
    backgroundColor: COLORS.surface,
  },
  artworkScrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(6, 6, 8, 0.56)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artworkScrimPlaying: {
    backgroundColor: 'rgba(6, 6, 8, 0.44)',
  },
  artworkFallback: {
    width: 44,
    height: 44,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  artistTitleRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 6,
  },
  artistName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 18,
    lineHeight: 21,
    letterSpacing: 0.3,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  trackCounter: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
    flexShrink: 0,
  },
  trackTitle: {
    fontSize: 13,
    lineHeight: 17,
    color: COLORS.textSecondary,
  },
  subtleMeta: {
    fontSize: 13,
    lineHeight: 17,
    color: COLORS.textMuted,
  },
  controlsCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  playIconOpticalShift: {
    marginLeft: 2,
  },
  nextTrackBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    width: 1,
    height: 20,
    backgroundColor: COLORS.borderStrong,
    marginHorizontal: 1,
  },
  actionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 30,
    paddingHorizontal: 10,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  actionChipText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13,
    letterSpacing: 0.75,
    color: COLORS.textPrimary,
  },
  pressed: {
    opacity: 0.7,
  },
});
