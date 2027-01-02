import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated,
  Dimensions,
  Easing,
  PanResponder,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import {
  FADER_ACTIVATION_DELAY_MS,
  FADER_STEP_PX,
  getSignalFaderSettings,
} from '../state/faderSettings';
import { useAffinityPalette } from '../state/paletteState';
import { COLORS, FONT_FAMILIES, RADIUS } from '../theme';
import type { ArtistStatus } from '../types';
import {
  suppressNextArtistHaptic,
  triggerFaderEngageHaptic,
  triggerFaderNotchTick,
  triggerFaderStepHaptic,
} from '../utils/feedback';
import { SignalBarsIcon } from './SignalBarsIcon';
import {
  closeSignalFaderSession,
  openSignalFaderSession,
  updateSignalFaderSession,
} from './SignalFaderOverlay';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const STATUS_ORDER: readonly ArtistStatus[] = [
  'muted',
  'neutral',
  'like',
  'love',
  'idol',
];

function statusToIndex(status: ArtistStatus): number {
  const idx = STATUS_ORDER.indexOf(status);
  return idx >= 0 ? idx : 1;
}

function statusToLabel(status: ArtistStatus): string {
  if (status === 'idol') return 'OBSESIÓN';
  if (status === 'love') return 'ME FLIPA';
  if (status === 'like') return 'ME VA';
  if (status === 'muted') return 'OFF';
  return 'SEÑAL';
}

export type ToggleableArtistStatus = Exclude<ArtistStatus, 'neutral'>;

export interface RatingControlsProps {
  status: ArtistStatus;
  onToggle: (targetStatus: ToggleableArtistStatus) => void;
  /** Optional artist name shown in the centered HUD header for clear context (e.g. MiniPlayer). */
  artistName?: string;
  /**
   * Set true when rendered outside any vertical ScrollView/FlatList (e.g. docked MiniPlayer)
   * so vertical slides engage at 0ms without needing scroll-disambiguation.
   */
  instantSlide?: boolean;
  /** Compact single-icon trigger for rows/cards; labeled pill trigger for detail headers. */
  variant?: 'icons' | 'labeled';
}

const EDGE_MARGIN_BOTTOM_PX = 24;
const EDGE_MARGIN_TOP_PX = 64;
const MIN_ADAPTIVE_STEP_PX = 14;
const SCROLL_ABORT_SLOP_PX = 12;

/**
 * Single-icon Vertical V5 Signal Fader trigger with native scroll disambiguation:
 * - Inside scrollable lists (`instantSlide = false`):
 *   - Moving >= 12px before the short hold threshold (~95ms) aborts and yields natively to FlatList/ScrollView.
 *   - Holding steady ~95ms engages the fader and flips `useSignalFaderDragging()` -> `true` so ancestor
 *     FlatLists/ScrollViews disable native scrolling before the finger starts sliding.
 *   - Quick clean tap (< 95ms, < 12px) opens the full 5-row tap-to-pick panel in the thumb zone.
 * - Outside scroll views (`instantSlide = true`, e.g. MiniPlayer):
 *   - Sliding >= 6px engages immediately at 0ms delay.
 */
export const RatingControls: React.FC<RatingControlsProps> = ({
  status,
  onToggle,
  artistName,
  instantSlide = false,
  variant = 'icons',
}) => {
  const isLabeled = variant === 'labeled';
  const { thermal } = useAffinityPalette();
  const [previewStatus, setPreviewStatus] = useState<ArtistStatus | null>(null);
  const [isEngaged, setIsEngaged] = useState(false);

  const triggerRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const statusRef = useRef<ArtistStatus>(status);
  const onToggleRef = useRef(onToggle);
  const artistNameRef = useRef(artistName);
  const instantSlideRef = useRef(instantSlide);
  statusRef.current = status;
  onToggleRef.current = onToggle;
  artistNameRef.current = artistName;
  instantSlideRef.current = instantSlide;

  const prevStatusRef = useRef<ArtistStatus>(status);
  const muteShakeX = useRef(new Animated.Value(0)).current;
  const dragScale = useRef(new Animated.Value(1)).current;
  const confirmPulseScale = useRef(new Animated.Value(1)).current;
  const confirmFlash = useRef(new Animated.Value(0)).current;

  const commitDesiredStatus = useCallback((desired: ArtistStatus) => {
    const current = statusRef.current;
    if (desired === current) return;
    suppressNextArtistHaptic();
    if (desired === 'neutral') {
      if (current !== 'neutral') {
        onToggleRef.current(current);
      }
      return;
    }
    onToggleRef.current(desired);
  }, []);

  useEffect(() => {
    const prev = prevStatusRef.current;
    prevStatusRef.current = status;
    if (prev === status) return;

    // Crisp confirming border/tint flash on the trigger itself (especially clear on MiniPlayer)
    confirmFlash.stopAnimation();
    confirmFlash.setValue(1);
    Animated.timing(confirmFlash, {
      toValue: 0,
      duration: 210,
      easing: Easing.out(Easing.quad),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();

    if (status === 'idol' || status === 'love' || status === 'like') {
      confirmPulseScale.stopAnimation();
      confirmPulseScale.setValue(status === 'idol' ? 1.16 : 1.11);
      Animated.timing(confirmPulseScale, {
        toValue: 1,
        duration: 145,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    } else if (status === 'muted') {
      muteShakeX.stopAnimation();
      muteShakeX.setValue(0);
      Animated.sequence([
        Animated.timing(muteShakeX, {
          toValue: -4,
          duration: 36,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(muteShakeX, {
          toValue: 3.5,
          duration: 36,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(muteShakeX, {
          toValue: -1.8,
          duration: 32,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(muteShakeX, {
          toValue: 0,
          duration: 32,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();
    }
  }, [status, muteShakeX, confirmPulseScale, confirmFlash]);

  // Mutable gesture tracking ref (keeps PanResponder stable across renders)
  const gestureRef = useRef<{
    startIdx: number;
    previewIdx: number;
    startPageX: number;
    startPageY: number;
    windowHeight: number;
    lastSubTick: number;
    engaged: boolean;
    scrollAborted: boolean;
    sessionId: number | null;
    holdTimer: ReturnType<typeof setTimeout> | null;
    anchor: { x: number; y: number; width: number; height: number } | null;
  }>({
    startIdx: 1,
    previewIdx: 1,
    startPageX: 200,
    startPageY: 400,
    windowHeight: 800,
    lastSubTick: 0,
    engaged: false,
    scrollAborted: false,
    sessionId: null,
    holdTimer: null,
    anchor: null,
  });

  useEffect(() => {
    return () => {
      const g = gestureRef.current;
      if (g.holdTimer) {
        clearTimeout(g.holdTimer);
        g.holdTimer = null;
      }
      if (g.sessionId !== null) {
        closeSignalFaderSession(g.sessionId);
        g.sessionId = null;
      }
    };
  }, []);

  const openOverlayNow = useCallback(
    (
      isDragging: boolean,
      fallbackPageX: number,
      fallbackPageY: number
    ): number => {
      const g = gestureRef.current;
      const curStatus = STATUS_ORDER[g.previewIdx] ?? statusRef.current;
      if (g.sessionId !== null) {
        updateSignalFaderSession(g.sessionId, {
          currentStatus: curStatus,
          isDragging,
        });
        return g.sessionId;
      }
      const rect = g.anchor ?? {
        x: Math.max(12, fallbackPageX - 19),
        y: Math.max(40, fallbackPageY - 17),
        width: 38,
        height: 34,
      };
      const id = openSignalFaderSession({
        anchorX: rect.x,
        anchorY: rect.y,
        anchorWidth: rect.width,
        anchorHeight: rect.height,
        artistName: artistNameRef.current,
        currentStatus: curStatus,
        isDragging,
        onCommit: (nextStatus) => {
          commitDesiredStatus(nextStatus);
        },
        onDismiss: () => {
          if (gestureRef.current.sessionId === id) {
            gestureRef.current.sessionId = null;
            setIsEngaged(false);
            setPreviewStatus(null);
          }
        },
      });
      g.sessionId = id;
      return id;
    },
    [commitDesiredStatus]
  );

  const resetDragScale = useCallback(() => {
    dragScale.stopAnimation();
    Animated.timing(dragScale, {
      toValue: 1,
      duration: 95,
      easing: Easing.out(Easing.cubic),
      useNativeDriver: USE_NATIVE_DRIVER,
    }).start();
  }, [dragScale]);

  const beginTouch = useCallback(
    (pageX: number, pageY: number) => {
      const g = gestureRef.current;
      if (g.holdTimer) {
        clearTimeout(g.holdTimer);
        g.holdTimer = null;
      }
      const startIdx = statusToIndex(statusRef.current);
      g.startIdx = startIdx;
      g.previewIdx = startIdx;
      g.startPageX = pageX;
      g.startPageY = pageY;
      g.windowHeight = Dimensions.get('window').height;
      g.lastSubTick = 0;
      g.engaged = false;
      g.scrollAborted = false;
      g.anchor = null;

      setIsEngaged(true);
      dragScale.stopAnimation();
      Animated.timing(dragScale, {
        toValue: 1.07,
        duration: 90,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();

      triggerRef.current?.measureInWindow((x, y, width, height) => {
        if (Number.isFinite(x) && Number.isFinite(y) && width > 0) {
          g.anchor = { x, y, width, height };
        }
      });

      const settings = getSignalFaderSettings();
      const delayMs = instantSlideRef.current
        ? 105
        : FADER_ACTIVATION_DELAY_MS[settings.activationSpeed];
      g.holdTimer = setTimeout(() => {
        g.holdTimer = null;
        if (g.scrollAborted || g.sessionId !== null) return;
        g.engaged = true;
        triggerFaderEngageHaptic();
        openOverlayNow(true, pageX, pageY);
      }, delayMs);
    },
    [dragScale, openOverlayNow]
  );

  const handleDragMove = useCallback(
    (pageX: number, pageY: number) => {
      const g = gestureRef.current;
      if (g.scrollAborted) return;

      const movedDist = Math.hypot(pageX - g.startPageX, pageY - g.startPageY);

      if (!g.engaged) {
        if (instantSlideRef.current) {
          if (movedDist >= 6) {
            if (g.holdTimer) {
              clearTimeout(g.holdTimer);
              g.holdTimer = null;
            }
            g.engaged = true;
            triggerFaderEngageHaptic();
            openOverlayNow(true, pageX, pageY);
          } else {
            return;
          }
        } else {
          // Inside a scrollable list: moving before the hold threshold means the user is scrolling.
          // Abort cleanly so FlatList/ScrollView takes over without hijacking the scroll.
          if (movedDist >= SCROLL_ABORT_SLOP_PX) {
            if (g.holdTimer) {
              clearTimeout(g.holdTimer);
              g.holdTimer = null;
            }
            g.scrollAborted = true;
            resetDragScale();
            setIsEngaged(false);
            setPreviewStatus(null);
          }
          return;
        }
      }

      const settings = getSignalFaderSettings();
      const baseStepPx = FADER_STEP_PX[settings.stepPreset];

      // Asymmetric adaptive edge compression: if sliding from near the bottom
      // (e.g. MiniPlayer) or top edge leaves less room than remaining stops need,
      // compress only that direction's step size so OFF and OBSESIÓN are always reachable.
      const upwardDy = g.startPageY - pageY;
      let stepPx = baseStepPx;
      if (upwardDy < 0 && g.startIdx > 0) {
        const availableDown = Math.max(
          24,
          g.windowHeight - EDGE_MARGIN_BOTTOM_PX - g.startPageY
        );
        stepPx = Math.max(
          MIN_ADAPTIVE_STEP_PX,
          Math.min(baseStepPx, availableDown / g.startIdx)
        );
      } else if (upwardDy > 0 && g.startIdx < 4) {
        const stepsUp = 4 - g.startIdx;
        const availableUp = Math.max(24, g.startPageY - EDGE_MARGIN_TOP_PX);
        stepPx = Math.max(
          MIN_ADAPTIVE_STEP_PX,
          Math.min(baseStepPx, availableUp / stepsUp)
        );
      }

      const rawSteps = upwardDy / stepPx;
      const stepDelta = Math.round(rawSteps);
      const nextIdx = Math.max(0, Math.min(4, g.startIdx + stepDelta));
      const subStepPx = Math.max(6, Math.round(stepPx / 3));
      const subTick = Math.round(upwardDy / subStepPx);

      // Fractional residual in [-0.5, 0.5] for smooth real-time ruler & drum scroll
      const residualSteps = rawSteps - (nextIdx - g.startIdx);
      const clampedFraction = Math.max(-0.5, Math.min(0.5, residualSteps));
      const roundedFraction = Math.round(clampedFraction * 20) / 20;

      if (nextIdx !== g.previewIdx) {
        g.previewIdx = nextIdx;
        g.lastSubTick = subTick;
        const nextStatus = STATUS_ORDER[nextIdx];
        setPreviewStatus(nextStatus);
        triggerFaderStepHaptic(nextStatus, settings);
        if (g.sessionId !== null) {
          updateSignalFaderSession(g.sessionId, {
            currentStatus: nextStatus,
            isDragging: true,
            dragFraction: roundedFraction,
          });
        }
      } else {
        if (g.sessionId !== null) {
          updateSignalFaderSession(g.sessionId, {
            dragFraction: roundedFraction,
          });
        }
        if (subTick !== g.lastSubTick) {
          const movingUp = subTick > g.lastSubTick;
          const canTick =
            (movingUp && g.previewIdx < 4) ||
            (!movingUp && g.previewIdx > 0);
          g.lastSubTick = subTick;
          if (canTick) {
            triggerFaderNotchTick();
          }
        }
      }
    },
    [openOverlayNow, resetDragScale]
  );

  const finishTouch = useCallback(
    (pageX: number, pageY: number) => {
      const g = gestureRef.current;
      if (g.holdTimer) {
        clearTimeout(g.holdTimer);
        g.holdTimer = null;
      }
      resetDragScale();

      if (g.scrollAborted) {
        g.scrollAborted = false;
        g.engaged = false;
        setIsEngaged(false);
        setPreviewStatus(null);
        return;
      }

      // If engaged via hold or slide, releasing ALWAYS closes the fader immediately
      // (committing only if the level changed).
      if (g.engaged || g.previewIdx !== g.startIdx) {
        const finalStatus = STATUS_ORDER[g.previewIdx];
        const changed = g.previewIdx !== g.startIdx;
        const sid = g.sessionId;
        g.sessionId = null;
        g.engaged = false;
        if (sid !== null) {
          closeSignalFaderSession(sid);
        }
        setIsEngaged(false);
        setPreviewStatus(null);
        if (changed) {
          commitDesiredStatus(finalStatus);
        }
        return;
      }

      // Clean quick tap without holding or scrolling -> open 5-row tap-to-pick in thumb zone
      triggerFaderEngageHaptic();
      openOverlayNow(false, pageX, pageY);
    },
    [commitDesiredStatus, openOverlayNow, resetDragScale]
  );

  const abortTouch = useCallback(() => {
    const g = gestureRef.current;
    if (g.holdTimer) {
      clearTimeout(g.holdTimer);
      g.holdTimer = null;
    }
    resetDragScale();
    if (g.sessionId !== null) {
      const sid = g.sessionId;
      g.sessionId = null;
      closeSignalFaderSession(sid);
    }
    g.engaged = false;
    g.scrollAborted = false;
    setIsEngaged(false);
    setPreviewStatus(null);
  }, [resetDragScale]);

  const panResponder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onStartShouldSetPanResponderCapture: () => instantSlideRef.current,
        onMoveShouldSetPanResponder: () =>
          gestureRef.current.engaged || instantSlideRef.current,
        onPanResponderTerminationRequest: () =>
          !gestureRef.current.engaged && !instantSlideRef.current,
        onShouldBlockNativeResponder: () => instantSlideRef.current,
        onPanResponderGrant: (evt) => {
          beginTouch(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
        },
        onPanResponderMove: (evt) => {
          handleDragMove(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
        },
        onPanResponderRelease: (evt) => {
          finishTouch(evt.nativeEvent.pageX, evt.nativeEvent.pageY);
        },
        onPanResponderTerminate: () => {
          abortTouch();
        },
      }),
    [abortTouch, beginTouch, finishTouch, handleDragMove]
  );

  const displayedStatus = previewStatus ?? status;
  const isMuted = displayedStatus === 'muted';
  const isPositive =
    displayedStatus === 'like' ||
    displayedStatus === 'love' ||
    displayedStatus === 'idol';

  const activeAccentColor =
    displayedStatus === 'idol'
      ? thermal.peak.solid
      : displayedStatus === 'love'
      ? thermal.hot.solid
      : displayedStatus === 'like'
      ? thermal.warm.solid
      : isMuted
      ? COLORS.discardFeedback
      : COLORS.accent;

  const activeSoftBg =
    displayedStatus === 'idol'
      ? thermal.peak.soft
      : displayedStatus === 'love'
      ? thermal.hot.soft
      : displayedStatus === 'like'
      ? thermal.warm.soft
      : isMuted
      ? COLORS.discardFeedbackSoft
      : isEngaged
      ? COLORS.accentSoft
      : 'transparent';

  const confirmFlashOpacity = confirmFlash.interpolate({
    inputRange: [0, 1],
    outputRange: [0, 0.36],
  });

  return (
    <Animated.View
      ref={triggerRef}
      collapsable={false}
      {...panResponder.panHandlers}
      style={[
        isLabeled ? styles.labeledTrigger : styles.ghostTrigger,
        (isPositive || isMuted || isEngaged) && {
          backgroundColor: activeSoftBg,
          borderColor:
            isEngaged && displayedStatus === 'neutral'
              ? COLORS.accent
              : activeAccentColor,
        },
        {
          transform: [
            { translateX: muteShakeX },
            { scale: Animated.multiply(dragScale, confirmPulseScale) },
          ],
        },
      ]}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={`Señal de artista: ${statusToLabel(
        displayedStatus
      )}. Mantén y desliza arriba o abajo, o toca para elegir nivel`}
    >
      <Animated.View
        pointerEvents="none"
        style={[
          styles.confirmFlashOverlay,
          {
            backgroundColor: activeAccentColor,
            opacity: confirmFlashOpacity,
          },
        ]}
      />
      <SignalBarsIcon status={displayedStatus} size="md" />
      {isLabeled && (
        <Text
          style={[
            styles.label,
            (isPositive || isMuted) && { color: activeAccentColor },
          ]}
          numberOfLines={1}
        >
          {statusToLabel(displayedStatus)}
        </Text>
      )}
    </Animated.View>
  );
};

/** Backwards-compatible alias while screens migrate. */
export const ArtistQuickActions = RatingControls;

const styles = StyleSheet.create({
  ghostTrigger: {
    minWidth: 38,
    height: 34,
    paddingHorizontal: 6,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  labeledTrigger: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    height: 40,
    paddingHorizontal: 14,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    overflow: 'hidden',
  },
  confirmFlashOverlay: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderRadius: RADIUS.sm,
  },
  label: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15,
    letterSpacing: 0.9,
    color: COLORS.textSecondary,
  },
});
