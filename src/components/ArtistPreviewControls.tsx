import { Ionicons } from '@expo/vector-icons';
import { Image } from 'expo-image';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import {
  useArtistActivePreviewSnapshot,
  useArtistPreviewButtonStatus,
  useArtistPreviewInlineSnapshot,
  useAudioPreviewActions,
  useAudioPreviewMotion,
} from '../state/AudioPreviewContext';
import { COLORS, RADIUS } from '../theme';
import { buildYouTubeLiveSearchUrl, openExternalUrl } from '../utils/deepLinks';
import {
  fetchArtistPreviews,
  getCachedArtistPreviews,
  normalizeArtistPreviewKey,
  type PreviewTrack,
} from '../utils/musicPreview';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * Native-driver GPU-animated progress bar (translateX inside overflow:hidden).
 * Zero React re-renders and zero Yoga layout passes during the entire 30s preview.
 */
export const PreviewProgressBar: React.FC<{ active: boolean }> = React.memo(
  ({ active }) => {
    const motion = useAudioPreviewMotion();
    const [trackWidth, setTrackWidth] = useState(0);
    const progressAnim = useRef(new Animated.Value(0)).current;

    const handleLayout = useCallback((e: LayoutChangeEvent) => {
      const w = Math.round(e.nativeEvent.layout.width);
      if (w > 0) {
        setTrackWidth((prev) => (prev === w ? prev : w));
      }
    }, []);

    useEffect(() => {
      progressAnim.stopAnimation();

      if (!active || !motion.trackKey) {
        progressAnim.setValue(0);
        return;
      }

      const durationSec = motion.durationSec > 0 ? motion.durationSec : 30;
      const elapsedSec = motion.isMoving
        ? Math.max(0, (Date.now() - motion.startedAtMs) / 1000)
        : 0;
      const currentSec = Math.min(durationSec, motion.positionSec + elapsedSec);
      const startFraction = Math.max(0, Math.min(1, currentSec / durationSec));
      progressAnim.setValue(startFraction);

      if (!motion.isMoving) {
        return;
      }

      const remainingMs = Math.max(0, (durationSec - currentSec) * 1000);
      if (remainingMs <= 16) {
        progressAnim.setValue(1);
        return;
      }

      const animation = Animated.timing(progressAnim, {
        toValue: 1,
        duration: remainingMs,
        easing: Easing.linear,
        useNativeDriver: USE_NATIVE_DRIVER,
      });
      animation.start();

      return () => {
        animation.stop();
      };
    }, [
      active,
      motion.trackKey,
      motion.positionSec,
      motion.durationSec,
      motion.isMoving,
      motion.startedAtMs,
      motion.syncSeq,
      progressAnim,
    ]);

    const translateX = useMemo(
      () =>
        trackWidth > 0
          ? progressAnim.interpolate({
              inputRange: [0, 1],
              outputRange: [-trackWidth, 0],
            })
          : 0,
      [progressAnim, trackWidth]
    );

    return (
      <View style={styles.progressTrack} onLayout={handleLayout}>
        {trackWidth > 0 && (
          <Animated.View
            style={[
              styles.progressFill,
              {
                width: trackWidth,
                transform: [{ translateX }],
              },
            ]}
          />
        )}
      </View>
    );
  }
);

interface ArtistPreviewButtonProps {
  artistName: string;
  size?: 'xs' | 'sm' | 'md';
}

/**
 * Compact circular Play / Pause / Spinner button for an artist.
 * Subscribes ONLY to its own `artistKey` so tapping Play never re-renders sibling cards.
 */
export const ArtistPreviewButton: React.FC<ArtistPreviewButtonProps> =
  React.memo(({ artistName, size = 'sm' }) => {
    const artistKey = useMemo(
      () => normalizeArtistPreviewKey(artistName),
      [artistName]
    );
    const status = useArtistPreviewButtonStatus(artistKey);
    const { toggleArtistPreview } = useAudioPreviewActions();

    if (!artistKey) return null;

    const isLoading = status === 'loading';
    const isPlaying = status === 'playing';
    const isPaused = status === 'paused';
    const isEmpty = status === 'empty';
    const isError = status === 'error';

    const btnStyle =
      size === 'xs'
        ? styles.playBtnXs
        : size === 'md'
        ? styles.playBtnMd
        : styles.playBtnSm;
    const iconSize = size === 'xs' ? 11 : size === 'md' ? 15 : 13;

    return (
      <Pressable
        onPress={(e) => {
          e.stopPropagation();
          void toggleArtistPreview(artistName);
        }}
        hitSlop={6}
        style={({ pressed }) => [
          styles.playBtnBase,
          btnStyle,
          isPlaying && styles.playBtnPlaying,
          (isPaused || isLoading) && styles.playBtnActiveSoft,
          isEmpty && styles.playBtnEmpty,
          isError && styles.playBtnError,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={
          isPlaying
            ? `Pausar preview de ${artistName}`
            : isError
            ? `Reintentar preview de ${artistName}`
            : `Escuchar preview de ${artistName}`
        }
        accessibilityState={{ busy: isLoading, selected: isPlaying }}
      >
        {isLoading ? (
          <ActivityIndicator size="small" color="#D8CEFF" />
        ) : (
          <Ionicons
            name={
              isPlaying
                ? 'pause'
                : isError
                ? 'refresh'
                : isEmpty
                ? 'volume-mute-outline'
                : 'play'
            }
            size={iconSize}
            color={
              isPlaying
                ? '#FFFFFF'
                : isError
                ? COLORS.wouldGo
                : isEmpty
                ? COLORS.textSubtle
                : '#D8CEFF'
            }
            style={
              !isPlaying && !isEmpty && !isError
                ? styles.playIconOpticalShift
                : undefined
            }
          />
        )}
      </Pressable>
    );
  });

interface ArtistPreviewInlineBarProps {
  /** Single artist name or list of artist names belonging to this card. */
  artistNames: string | string[];
  /** Show the artist name ahead of the track title (useful on multi-artist cards). */
  showArtistPrefix?: boolean;
}

/**
 * Self-hiding compact preview strip that renders ONLY when one of `artistNames`
 * is the globally active preview artist. Non-active cards stay at `null` with 0 re-renders.
 */
export const ArtistPreviewInlineBar: React.FC<ArtistPreviewInlineBarProps> =
  React.memo(({ artistNames, showArtistPrefix = false }) => {
    const keys = useMemo(() => {
      const list = Array.isArray(artistNames) ? artistNames : [artistNames];
      return list.map(normalizeArtistPreviewKey).filter(Boolean);
    }, [artistNames]);

    const snapshot = useArtistPreviewInlineSnapshot(keys);
    const { toggleArtistPreview, nextTrack, stop } = useAudioPreviewActions();

    if (!snapshot) {
      return null;
    }

    const {
      activeArtistName,
      tracks,
      trackIndex,
      currentTrack,
      status,
      errorMessage,
    } = snapshot;

    const displayArtist =
      activeArtistName ??
      (Array.isArray(artistNames) ? artistNames[0] : artistNames);

    if (status === 'loading') {
      return (
        <View style={styles.inlineBar}>
          <View style={styles.inlineRow}>
            <ActivityIndicator size="small" color={COLORS.accent} />
            <Text style={styles.inlineLoadingText} numberOfLines={1}>
              Buscando preview de {displayArtist}...
            </Text>
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                stop();
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.inlineIconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Cancelar búsqueda"
            >
              <Ionicons name="close" size={14} color={COLORS.textSubtle} />
            </Pressable>
          </View>
        </View>
      );
    }

    if (status === 'error') {
      return (
        <View style={[styles.inlineBar, styles.inlineBarError]}>
          <View style={styles.inlineRow}>
            <Ionicons
              name="alert-circle-outline"
              size={14}
              color={COLORS.wouldGo}
            />
            <Text style={styles.inlineErrorText} numberOfLines={2}>
              {errorMessage ?? 'No se pudo cargar el preview.'}
            </Text>
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                void toggleArtistPreview(displayArtist, { forceRefresh: true });
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.retryChip,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Reintentar preview de ${displayArtist}`}
            >
              <Ionicons name="refresh" size={11} color={COLORS.wouldGo} />
              <Text style={styles.retryChipText}>Reintentar</Text>
            </Pressable>
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                stop();
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.inlineIconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Cerrar aviso"
            >
              <Ionicons name="close" size={14} color={COLORS.textSubtle} />
            </Pressable>
          </View>
        </View>
      );
    }

    if (status === 'empty') {
      return (
        <View style={[styles.inlineBar, styles.inlineBarMuted]}>
          <View style={styles.inlineRow}>
            <Ionicons
              name="musical-notes-outline"
              size={13}
              color={COLORS.textSubtle}
            />
            <Text style={styles.inlineEmptyText} numberOfLines={1}>
              Sin preview de audio
            </Text>
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                void openExternalUrl(buildYouTubeLiveSearchUrl(displayArtist));
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.youtubeQuickChip,
                pressed && styles.pressed,
              ]}
              accessibilityRole="link"
              accessibilityLabel={`Buscar ${displayArtist} en YouTube`}
            >
              <Ionicons name="logo-youtube" size={11} color="#FFFFFF" />
              <Text style={styles.youtubeQuickText}>YouTube</Text>
            </Pressable>
            <Pressable
              onPress={(e) => {
                e.stopPropagation();
                stop();
              }}
              hitSlop={6}
              style={({ pressed }) => [
                styles.inlineIconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityLabel="Cerrar aviso"
            >
              <Ionicons name="close" size={14} color={COLORS.textSubtle} />
            </Pressable>
          </View>
        </View>
      );
    }

    if (!currentTrack) return null;

    const isPlaying = status === 'playing';
    const hasMultiple = tracks.length > 1;

    return (
      <View style={styles.inlineBar}>
        <View style={styles.inlineRow}>
          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              void toggleArtistPreview(displayArtist);
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.inlineToggleBtn,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={
              isPlaying ? 'Pausar preview' : 'Reanudar preview'
            }
          >
            <Ionicons
              name={isPlaying ? 'pause' : 'play'}
              size={12}
              color="#FFFFFF"
              style={!isPlaying ? styles.playIconOpticalShift : undefined}
            />
          </Pressable>

          {currentTrack.artworkUrl && (
            <Image
              source={{ uri: currentTrack.artworkUrl }}
              style={styles.inlineArtwork}
              contentFit="cover"
              cachePolicy="memory-disk"
              transition={0}
            />
          )}

          <View style={styles.inlineTitleWrap}>
            <Text style={styles.inlineTrackTitle} numberOfLines={1}>
              {showArtistPrefix ? `${displayArtist} · ` : ''}
              {currentTrack.title}
            </Text>
          </View>

          {hasMultiple && (
            <>
              <Text style={styles.inlineCounter}>
                {trackIndex + 1}/{tracks.length}
              </Text>
              <Pressable
                onPress={(e) => {
                  e.stopPropagation();
                  nextTrack();
                }}
                hitSlop={6}
                style={({ pressed }) => [
                  styles.inlineNextBtn,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Siguiente tema"
              >
                <Ionicons name="play-skip-forward" size={13} color="#D8CEFF" />
              </Pressable>
            </>
          )}

          <Pressable
            onPress={(e) => {
              e.stopPropagation();
              stop();
            }}
            hitSlop={6}
            style={({ pressed }) => [
              styles.inlineIconBtn,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Detener preview"
          >
            <Ionicons name="close" size={14} color={COLORS.textSubtle} />
          </Pressable>
        </View>

        <PreviewProgressBar active={isPlaying || status === 'paused'} />
      </View>
    );
  });

interface ArtistPreviewTrackListProps {
  artistName: string;
}

/**
 * Compact 3-5 top tracks listening block for `ArtistDetailScreen`.
 * Keeps instant peeking speed while cancelling HTTP fetches if user navigates away early.
 */
export const ArtistPreviewTrackList: React.FC<ArtistPreviewTrackListProps> =
  React.memo(({ artistName }) => {
    const artistKey = useMemo(
      () => normalizeArtistPreviewKey(artistName),
      [artistName]
    );
    const activeSnapshot = useArtistActivePreviewSnapshot(artistKey);
    const { playArtistTrackAt, toggleArtistPreview } = useAudioPreviewActions();

    const [tracks, setTracks] = useState<PreviewTrack[]>(
      () => getCachedArtistPreviews(artistName)?.tracks ?? []
    );
    const [loading, setLoading] = useState<boolean>(
      () => getCachedArtistPreviews(artistName) === null
    );
    const [fetchError, setFetchError] = useState<string | null>(null);
    const [reloadNonce, setReloadNonce] = useState(0);

    useEffect(() => {
      let active = true;
      const forceRefresh = reloadNonce > 0;
      if (!forceRefresh) {
        const cached = getCachedArtistPreviews(artistName);
        if (cached) {
          setTracks(cached.tracks);
          setFetchError(null);
          setLoading(false);
          return;
        }
      }

      const controller = new AbortController();
      setLoading(true);
      setFetchError(null);
      setTracks([]);

      fetchArtistPreviews(artistName, {
        limit: 5,
        forceRefresh,
        signal: controller.signal,
      })
        .then((res) => {
          if (!active || controller.signal.aborted) return;
          setTracks(res.tracks);
          setFetchError(
            res.tracks.length === 0 && res.errorCode
              ? res.errorMessage ?? 'No se pudieron cargar los previews.'
              : null
          );
          setLoading(false);
        })
        .catch(() => {
          if (!active || controller.signal.aborted) return;
          setTracks([]);
          setFetchError('Error de conexión al cargar los previews.');
          setLoading(false);
        });

      return () => {
        active = false;
        controller.abort();
      };
    }, [artistName, reloadNonce]);

    const handleRetryLoad = useCallback(() => {
      setReloadNonce((n) => n + 1);
    }, []);

    const sourceLabel =
      tracks[0]?.source === 'deezer'
        ? 'Deezer'
        : tracks[0]?.source === 'itunes'
        ? 'Apple Music'
        : null;

    return (
      <View style={styles.trackListSection}>
        <View style={styles.trackListHeader}>
          <View style={styles.trackListHeaderLeft}>
            <Ionicons name="headset-outline" size={13} color={COLORS.accent} />
            <Text style={styles.trackListTitle}>Escucha rápida · 30s</Text>
          </View>
          {sourceLabel && (
            <Text style={styles.trackListSource}>{sourceLabel}</Text>
          )}
        </View>

        {loading ? (
          <View style={styles.trackListLoading}>
            <ActivityIndicator size="small" color={COLORS.accent} />
            <Text style={styles.trackListLoadingText}>
              Cargando previews de {artistName}...
            </Text>
          </View>
        ) : fetchError ? (
          <View style={styles.trackListError}>
            <View style={styles.trackListErrorHeader}>
              <Ionicons
                name="alert-circle-outline"
                size={15}
                color={COLORS.wouldGo}
              />
              <Text style={styles.trackListErrorText}>{fetchError}</Text>
            </View>
            <Pressable
              onPress={handleRetryLoad}
              style={({ pressed }) => [
                styles.trackListRetryBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel={`Reintentar carga de previews de ${artistName}`}
            >
              <Ionicons name="refresh" size={13} color={COLORS.wouldGo} />
              <Text style={styles.trackListRetryText}>Reintentar</Text>
            </Pressable>
          </View>
        ) : tracks.length === 0 ? (
          <View style={styles.trackListEmpty}>
            <Text style={styles.trackListEmptyText}>
              Sin previews de 30s disponibles aquí — prueba en Spotify o YouTube
              abajo.
            </Text>
          </View>
        ) : (
          <View style={styles.trackRows}>
            {activeSnapshot?.status === 'error' && (
              <View style={styles.trackListError}>
                <View style={styles.trackListErrorHeader}>
                  <Ionicons
                    name="alert-circle-outline"
                    size={15}
                    color={COLORS.wouldGo}
                  />
                  <Text style={styles.trackListErrorText}>
                    {activeSnapshot.errorMessage ??
                      'No se pudo reproducir el preview.'}
                  </Text>
                </View>
                <Pressable
                  onPress={() => {
                    void toggleArtistPreview(artistName, { forceRefresh: true });
                  }}
                  style={({ pressed }) => [
                    styles.trackListRetryBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Ionicons name="refresh" size={13} color={COLORS.wouldGo} />
                  <Text style={styles.trackListRetryText}>Reintentar</Text>
                </Pressable>
              </View>
            )}
            {tracks.map((track, idx) => {
              const isActiveRow =
                Boolean(activeSnapshot) &&
                activeSnapshot!.trackIndex === idx &&
                (activeSnapshot!.status === 'playing' ||
                  activeSnapshot!.status === 'paused');
              const isPlayingRow =
                isActiveRow && activeSnapshot!.status === 'playing';

              return (
                <Pressable
                  key={track.id}
                  onPress={() => playArtistTrackAt(artistName, tracks, idx)}
                  style={({ pressed }) => [
                    styles.trackRow,
                    isActiveRow && styles.trackRowActive,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityLabel={
                    isPlayingRow
                      ? `Pausar ${track.title}`
                      : `Escuchar preview de ${track.title}`
                  }
                  accessibilityState={{ selected: isPlayingRow }}
                >
                  <View style={styles.trackRowMain}>
                    {track.artworkUrl ? (
                      <Image
                        source={{ uri: track.artworkUrl }}
                        style={styles.trackArtwork}
                        contentFit="cover"
                        cachePolicy="memory-disk"
                        transition={0}
                      />
                    ) : (
                      <View style={styles.trackArtworkPlaceholder}>
                        <Ionicons
                          name="musical-note"
                          size={14}
                          color={COLORS.textSubtle}
                        />
                      </View>
                    )}

                    <View style={styles.trackMeta}>
                      <Text
                        style={[
                          styles.trackTitle,
                          isActiveRow && styles.trackTitleActive,
                        ]}
                        numberOfLines={1}
                      >
                        {track.title}
                      </Text>
                      {track.albumTitle && (
                        <Text style={styles.trackAlbum} numberOfLines={1}>
                          {track.albumTitle}
                        </Text>
                      )}
                    </View>

                    <View
                      style={[
                        styles.trackPlayPill,
                        isPlayingRow && styles.trackPlayPillPlaying,
                      ]}
                    >
                      <Ionicons
                        name={isPlayingRow ? 'pause' : 'play'}
                        size={12}
                        color={isPlayingRow ? '#FFFFFF' : '#D8CEFF'}
                        style={
                          !isPlayingRow
                            ? styles.playIconOpticalShift
                            : undefined
                        }
                      />
                    </View>
                  </View>

                  {isActiveRow && (
                    <View style={styles.trackRowProgressWrap}>
                      <PreviewProgressBar active={isActiveRow} />
                    </View>
                  )}
                </Pressable>
              );
            })}
          </View>
        )}
      </View>
    );
  });

const styles = StyleSheet.create({
  playBtnBase: {
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.42)',
    backgroundColor: 'rgba(124, 92, 255, 0.14)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  playBtnXs: {
    width: 24,
    height: 24,
  },
  playBtnSm: {
    width: 28,
    height: 28,
  },
  playBtnMd: {
    width: 32,
    height: 32,
  },
  playBtnPlaying: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  playBtnActiveSoft: {
    backgroundColor: COLORS.accentSoft,
    borderColor: COLORS.accent,
  },
  playBtnEmpty: {
    backgroundColor: COLORS.bg,
    borderColor: COLORS.border,
  },
  playBtnError: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: COLORS.wouldGo,
  },
  playIconOpticalShift: {
    marginLeft: 1.5,
  },
  inlineBar: {
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(124, 92, 255, 0.12)',
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.34)',
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 6,
    gap: 5,
  },
  inlineBarMuted: {
    backgroundColor: 'rgba(13, 15, 20, 0.72)',
    borderColor: COLORS.border,
  },
  inlineBarError: {
    backgroundColor: COLORS.wouldGoSoft,
    borderColor: 'rgba(245, 158, 11, 0.45)',
  },
  inlineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  inlineToggleBtn: {
    width: 22,
    height: 22,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  inlineArtwork: {
    width: 22,
    height: 22,
    borderRadius: 4,
    backgroundColor: COLORS.surfaceElevated,
    flexShrink: 0,
  },
  inlineTitleWrap: {
    flex: 1,
    minWidth: 0,
  },
  inlineTrackTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  inlineLoadingText: {
    flex: 1,
    fontSize: 11,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
  inlineEmptyText: {
    flex: 1,
    fontSize: 11,
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  inlineErrorText: {
    flex: 1,
    fontSize: 11,
    color: COLORS.text,
    fontWeight: '600',
    lineHeight: 15,
  },
  retryChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: 'rgba(245, 158, 11, 0.2)',
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.5)',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  retryChipText: {
    fontSize: 10,
    fontWeight: '800',
    color: COLORS.wouldGo,
  },
  inlineCounter: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textMuted,
    fontVariant: ['tabular-nums'],
  },
  inlineNextBtn: {
    width: 24,
    height: 22,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(124, 92, 255, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  inlineIconBtn: {
    width: 22,
    height: 22,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  youtubeQuickChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: COLORS.youtube,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
  },
  youtubeQuickText: {
    fontSize: 10,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  progressTrack: {
    height: 2.5,
    borderRadius: 2,
    backgroundColor: 'rgba(255, 255, 255, 0.12)',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: 2,
    backgroundColor: COLORS.accent,
  },
  trackListSection: {
    gap: 8,
  },
  trackListHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  trackListHeaderLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trackListTitle: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.textSubtle,
    textTransform: 'uppercase',
    letterSpacing: 0.5,
  },
  trackListSource: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  trackListLoading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  trackListLoadingText: {
    fontSize: 12,
    color: COLORS.textMuted,
  },
  trackListEmpty: {
    paddingVertical: 10,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.bg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  trackListEmptyText: {
    fontSize: 12,
    color: COLORS.textSubtle,
    lineHeight: 17,
  },
  trackListError: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingVertical: 9,
    paddingHorizontal: 10,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.wouldGoSoft,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.45)',
  },
  trackListErrorHeader: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  trackListErrorText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.text,
    lineHeight: 16,
  },
  trackListRetryBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 9,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: 'rgba(245, 158, 11, 0.55)',
    backgroundColor: 'rgba(245, 158, 11, 0.16)',
  },
  trackListRetryText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.wouldGo,
  },
  trackRows: {
    gap: 6,
  },
  trackRow: {
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 9,
    paddingVertical: 8,
    gap: 6,
  },
  trackRowActive: {
    backgroundColor: 'rgba(124, 92, 255, 0.14)',
    borderColor: 'rgba(124, 92, 255, 0.5)',
  },
  trackRowMain: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
  },
  trackArtwork: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: COLORS.bg,
    flexShrink: 0,
  },
  trackArtworkPlaceholder: {
    width: 34,
    height: 34,
    borderRadius: 6,
    backgroundColor: COLORS.bg,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  trackMeta: {
    flex: 1,
    minWidth: 0,
    gap: 1,
  },
  trackTitle: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.text,
  },
  trackTitleActive: {
    color: '#FFFFFF',
  },
  trackAlbum: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  trackPlayPill: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(124, 92, 255, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.4)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  trackPlayPillPlaying: {
    backgroundColor: COLORS.accent,
    borderColor: COLORS.accent,
  },
  trackRowProgressWrap: {
    paddingTop: 1,
  },
  pressed: {
    opacity: 0.74,
  },
});
