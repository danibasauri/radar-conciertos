import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import {
  useArtistPreviewButtonStatus,
  useAudioPreviewActions,
  useAudioPreviewMotion,
} from '../state/AudioPreviewContext';
import { COLORS, RADIUS } from '../theme';
import { normalizeArtistPreviewKey } from '../utils/musicPreview';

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
  pressed: {
    opacity: 0.74,
  },
});
