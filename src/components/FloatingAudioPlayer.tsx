import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef } from 'react';
import {
  ActivityIndicator,
  Animated,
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
} from '../navigation/AppNavigator';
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
import { COLORS, RADIUS, SPACING } from '../theme';
import type { Artist } from '../types';
import {
  buildYouTubeLiveSearchUrl,
  openExternalUrl,
} from '../utils/deepLinks';
import { PreviewProgressBar } from './ArtistPreviewControls';
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from './ArtistQuickActions';
import { BottomEdgeScrim } from './BottomEdgeScrim';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const RADAR_FLOATING_DOCK_HEIGHT = 60;

/** Extra bottom clearance for scrollable lists while the floating audio bar is active. */
export const FLOATING_AUDIO_PLAYER_CLEARANCE = 76;

export interface FloatingAudioPlayerProps {
  /**
   * Set `true` inside `TunerModal` (a native `<Modal>`) so the player sits cleanly
   * in flow right above the step-navigation footer, never covering the artist list.
   */
  insideModal?: boolean;
}

/**
 * Single cohesive audio preview player across the whole app.
 * Stays mounted at zero cost (`null`) when idle.
 */
export const FloatingAudioPlayer: React.FC<FloatingAudioPlayerProps> = ({
  insideModal = false,
}) => {
  const tunerModalVisible = useTunerModalVisible();
  const snapshot = useAudioPreviewSnapshot();

  // Only show the modal instance while TunerModal is open, and the global instance otherwise
  if (insideModal && !tunerModalVisible) return null;
  if (!insideModal && tunerModalVisible) return null;
  if (snapshot.status === 'idle' || !snapshot.activeArtistName) return null;

  return (
    <FloatingAudioPlayerBar snapshot={snapshot} insideModal={insideModal} />
  );
};

interface FloatingAudioPlayerBarProps {
  snapshot: AudioPreviewControlSnapshot;
  insideModal: boolean;
}

const FloatingAudioPlayerBar: React.FC<FloatingAudioPlayerBarProps> = ({
  snapshot,
  insideModal,
}) => {
  const insets = useSafeAreaInsets();
  const activeRoute = useActiveRouteInfo();
  const indices = useAppIndices();
  const { toggleArtistStatus, rateTunerArtist } = useAppActions();
  const { toggleArtistPreview, nextTrack, stop } = useAudioPreviewActions();

  const { activeArtistName, tracks, trackIndex, currentTrack, status, errorMessage } =
    snapshot;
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

  // Smooth entry animation on mount
  const enterAnim = useRef(new Animated.Value(0)).current;
  useEffect(() => {
    enterAnim.setValue(0);
    Animated.timing(enterAnim, {
      toValue: 1,
      duration: 210,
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

      // Auto-stop playback when the user dislikes (👎) the currently playing artist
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
    rateTunerArtist(manual, 'neutral');
    navigateToArtist(manual.id);
  }, [
    canOpenArtistDetail,
    displayArtist,
    liveArtist,
    buildFallbackManualArtist,
    rateTunerArtist,
  ]);

  const dockBottomInset = Math.max(insets.bottom, 12);
  const isOnRadar = activeRoute.name === 'Radar';
  const floatingBottom = isOnRadar
    ? dockBottomInset + RADAR_FLOATING_DOCK_HEIGHT + 10
    : dockBottomInset + 4;

  const isPlaying = status === 'playing';
  const isPaused = status === 'paused';
  const hasMultiple = tracks.length > 1;
  const showProgressBar = (isPlaying || isPaused) && Boolean(currentTrack);

  const containerStyle = insideModal
    ? styles.modalHost
    : [styles.floatingHost, { bottom: floatingBottom }];

  const animatedTransform = {
    opacity: enterAnim,
    transform: [
      {
        translateY: enterAnim.interpolate({
          inputRange: [0, 1],
          outputRange: [14, 0],
        }),
      },
    ],
  };

  return (
    <>
      {!insideModal && !isOnRadar && (
        <BottomEdgeScrim height={floatingBottom + 86} zIndex={34} />
      )}
      <Animated.View
        pointerEvents="box-none"
        style={[containerStyle, animatedTransform]}
      >
      <View
        style={[
          styles.island,
          status === 'error' && styles.islandError,
          status === 'empty' && styles.islandMuted,
        ]}
      >
        {/* Top GPU-animated 30s progress hairline */}
        {showProgressBar && (
          <View style={styles.progressWrap}>
            <PreviewProgressBar active={isPlaying || isPaused} />
          </View>
        )}

        {status === 'loading' ? (
          <View style={styles.row}>
            <View style={styles.loadingArt}>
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
              <Ionicons name="close" size={17} color={COLORS.textMuted} />
            </Pressable>
          </View>
        ) : status === 'error' ? (
          <View style={styles.row}>
            <View style={styles.errorArt}>
              <Ionicons
                name="alert-circle-outline"
                size={18}
                color={COLORS.wouldGo}
              />
            </View>
            <View style={styles.infoCol}>
              <Text style={styles.artistName} numberOfLines={1}>
                {displayArtist}
              </Text>
              <Text style={styles.errorMeta} numberOfLines={1}>
                {errorMessage ?? 'No se pudo cargar el preview'}
              </Text>
            </View>
            <Pressable
              onPress={() => {
                void toggleArtistPreview(displayArtist, { forceRefresh: true });
              }}
              hitSlop={6}
              style={({ pressed }) => [styles.retryChip, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Reintentar preview de ${displayArtist}`}
            >
              <Ionicons name="refresh" size={12} color={COLORS.wouldGo} />
              <Text style={styles.retryChipText}>Reintentar</Text>
            </Pressable>
            <Pressable
              onPress={stop}
              hitSlop={8}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Cerrar reproductor"
            >
              <Ionicons name="close" size={17} color={COLORS.textMuted} />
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
              <View style={styles.emptyArt}>
                <Ionicons
                  name="musical-notes-outline"
                  size={17}
                  color={COLORS.textSubtle}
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

            <Pressable
              onPress={() => {
                void openExternalUrl(buildYouTubeLiveSearchUrl(displayArtist));
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.youtubeChip,
                pressed && styles.pressed,
              ]}
              accessibilityRole="link"
              accessibilityLabel={`Buscar ${displayArtist} en YouTube`}
            >
              <Ionicons name="logo-youtube" size={12} color="#FFFFFF" />
              <Text style={styles.youtubeChipText}>YouTube</Text>
            </Pressable>

            <ArtistQuickActions
              status={artistStatus}
              onToggle={handleToggleRating}
              variant="icons"
            />

            <Pressable
              onPress={stop}
              hitSlop={8}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel="Cerrar aviso"
            >
              <Ionicons name="close" size={17} color={COLORS.textMuted} />
            </Pressable>
          </View>
        ) : currentTrack ? (
          <View style={styles.row}>
            {/* Left: artwork + artist name (tap to open ArtistDetail) + track title & 1/5 */}
            <Pressable
              onPress={handleOpenArtist}
              disabled={!canOpenArtistDetail}
              style={({ pressed }) => [
                styles.infoTrigger,
                canOpenArtistDetail && pressed && styles.pressed,
              ]}
              accessibilityRole={canOpenArtistDetail ? 'button' : undefined}
              accessibilityLabel={
                canOpenArtistDetail
                  ? `Abrir ficha de ${displayArtist}`
                  : displayArtist
              }
            >
              {currentTrack.artworkUrl ? (
                <Image
                  source={{ uri: currentTrack.artworkUrl }}
                  style={styles.artwork}
                  contentFit="cover"
                  cachePolicy="memory-disk"
                  transition={120}
                />
              ) : (
                <View style={styles.artworkFallback}>
                  <Ionicons name="musical-notes" size={16} color="#D8CEFF" />
                </View>
              )}

              <View style={styles.infoCol}>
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
              </View>
            </Pressable>

            {/* Audio controls: Play/Pause + Next (no Back button) */}
            <View style={styles.controlsCluster}>
              <Pressable
                onPress={() => {
                  void toggleArtistPreview(displayArtist);
                }}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.playToggleBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel={
                  isPlaying ? 'Pausar preview' : 'Reanudar preview'
                }
              >
                <Ionicons
                  name={isPlaying ? 'pause' : 'play'}
                  size={15}
                  color="#FFFFFF"
                  style={!isPlaying ? styles.playIconOpticalShift : undefined}
                />
              </Pressable>

              {hasMultiple && (
                <Pressable
                  onPress={nextTrack}
                  hitSlop={6}
                  style={({ pressed }) => [
                    styles.skipBtn,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={`Siguiente canción (${trackIndex + 1} de ${tracks.length})`}
                >
                  <Ionicons
                    name="play-skip-forward"
                    size={15}
                    color={COLORS.text}
                  />
                </Pressable>
              )}

              <View style={styles.divider} />

              <ArtistQuickActions
                status={artistStatus}
                onToggle={handleToggleRating}
                variant="icons"
              />

              <Pressable
                onPress={stop}
                hitSlop={8}
                style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
                accessibilityRole="button"
                accessibilityLabel="Parar y cerrar reproductor"
              >
                <Ionicons name="close" size={17} color={COLORS.textMuted} />
              </Pressable>
            </View>
          </View>
        ) : null}
      </View>
    </Animated.View>
    </>
  );
};

const styles = StyleSheet.create({
  floatingHost: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 35,
  },
  modalHost: {
    paddingHorizontal: SPACING.md,
    paddingTop: 8,
    paddingBottom: 6,
    backgroundColor: COLORS.bg,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.10)',
  },
  island: {
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surfaceFloatingPlayer,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.55)',
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.58,
    shadowRadius: 18,
    elevation: 18,
  },
  islandError: {
    borderColor: 'rgba(245, 185, 66, 0.55)',
  },
  islandMuted: {
    borderColor: COLORS.borderFloating,
  },
  progressWrap: {
    height: 2.5,
    width: '100%',
  },
  row: {
    minHeight: 56,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 8,
  },
  infoTrigger: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  artwork: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceElevated,
    flexShrink: 0,
  },
  artworkFallback: {
    width: 38,
    height: 38,
    borderRadius: 8,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  loadingArt: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: COLORS.accentSoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  errorArt: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: COLORS.wouldGoSoft,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  emptyArt: {
    width: 36,
    height: 36,
    borderRadius: 8,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  infoCol: {
    flex: 1,
    minWidth: 0,
    gap: 1.5,
  },
  artistTitleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  artistName: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
    flexShrink: 1,
  },
  trackCounter: {
    fontSize: 10,
    fontWeight: '700',
    color: '#D8CEFF',
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
    overflow: 'hidden',
    flexShrink: 0,
  },
  trackTitle: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  subtleMeta: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  errorMeta: {
    fontSize: 11.5,
    color: COLORS.wouldGo,
  },
  controlsCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    flexShrink: 0,
  },
  playToggleBtn: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playIconOpticalShift: {
    marginLeft: 1.5,
  },
  skipBtn: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  divider: {
    width: 1,
    height: 20,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    marginHorizontal: 1,
  },
  closeBtn: {
    width: 26,
    height: 26,
    borderRadius: 13,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  retryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.4)',
  },
  retryChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  youtubeChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    backgroundColor: '#CC0000',
  },
  youtubeChipText: {
    fontSize: 11,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  pressed: {
    opacity: 0.72,
  },
});
