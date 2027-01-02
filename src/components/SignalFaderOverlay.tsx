import React, {
  useCallback,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import {
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTunerModalVisible } from '../state/AppStateContext';
import { useSignalFaderSettings } from '../state/faderSettings';
import { useAffinityPalette } from '../state/paletteState';
import { COLORS, FONT_FAMILIES, RADIUS } from '../theme';
import type { ArtistStatus } from '../types';
import { triggerFaderStepHaptic } from '../utils/feedback';
import { SignalBarsIcon } from './SignalBarsIcon';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const HUD_HEADER_HEIGHT = 30;

// S1 — Generous 5-stop panel (64px rows, effortless thumb targets in 2-tap mode)
const PANEL_WIDTH = 260;
const PANEL_HEIGHT = 320;
const PANEL_RULER_TICKS = Array.from({ length: 17 }, (_, i) => i);

// S2 — Frequency drum with fixed center reticle (72px active + 58px upper & lower windows)
// so adjacent stops render completely readable above and below when present.
const DRUM_WIDTH = 260;
const DRUM_ROW_H = 72;
const DRUM_PEEK = 58;
const DRUM_HEIGHT = DRUM_ROW_H + DRUM_PEEK * 2; // 188px
const DRUM_TOTAL_TRACK_H = DRUM_ROW_H * 5; // 360px
const DRUM_RULER_TICKS = Array.from({ length: 21 }, (_, i) => i);

export const SIGNAL_FADER_LEVELS: ReadonlyArray<{
  readonly status: ArtistStatus;
  readonly label: string;
  /** 0 = muted (bottom) .. 4 = idol (top) */
  readonly index: number;
  /** 0 = idol (top) .. 4 = muted (bottom) */
  readonly rowIndex: number;
}> = [
  { status: 'idol', label: 'OBSESIÓN', index: 4, rowIndex: 0 },
  { status: 'love', label: 'ME FLIPA', index: 3, rowIndex: 1 },
  { status: 'like', label: 'ME VA', index: 2, rowIndex: 2 },
  { status: 'neutral', label: 'NEUTRO', index: 1, rowIndex: 3 },
  { status: 'muted', label: 'OFF', index: 0, rowIndex: 4 },
];

export interface SignalFaderSession {
  readonly id: number;
  readonly anchorX: number;
  readonly anchorY: number;
  readonly anchorWidth: number;
  readonly anchorHeight: number;
  readonly artistName?: string;
  readonly currentStatus: ArtistStatus;
  readonly isDragging: boolean;
  /** Fractional drag progress in [-0.5, 0.5] within the current step for subtle live scroll motion. */
  readonly dragFraction?: number;
  readonly onCommit: (nextStatus: ArtistStatus) => void;
  readonly onDismiss?: () => void;
}

type SessionListener = (session: SignalFaderSession | null) => void;
type DragFractionListener = (fraction: number) => void;

let activeSession: SignalFaderSession | null = null;
let sessionSeq = 0;
let liveDragFraction = 0;
const sessionListeners = new Set<SessionListener>();
const dragFractionListeners = new Set<DragFractionListener>();
const draggingListeners = new Set<() => void>();
let lastDraggingSnapshot = false;

function getDraggingSnapshot(): boolean {
  return Boolean(activeSession?.isDragging);
}

function subscribeDragging(listener: () => void): () => void {
  draggingListeners.add(listener);
  return () => {
    draggingListeners.delete(listener);
  };
}

/**
 * Returns `true` strictly while a vertical Signal Fader drag gesture is active,
 * allowing parent `FlatList`/`ScrollView` containers to disable native scrolling
 * on Android & iOS at the exact instant the hold threshold engages.
 */
export function useSignalFaderDragging(): boolean {
  return useSyncExternalStore(
    subscribeDragging,
    getDraggingSnapshot,
    getDraggingSnapshot
  );
}

function emitSession(): void {
  for (const listener of Array.from(sessionListeners)) {
    listener(activeSession);
  }
  const nextDragging = getDraggingSnapshot();
  if (nextDragging !== lastDraggingSnapshot) {
    lastDraggingSnapshot = nextDragging;
    for (const listener of Array.from(draggingListeners)) {
      listener();
    }
  }
}

export function openSignalFaderSession(
  input: Omit<SignalFaderSession, 'id'>
): number {
  const prev = activeSession;
  sessionSeq += 1;
  liveDragFraction = input.dragFraction ?? 0;
  activeSession = { ...input, id: sessionSeq };
  emitSession();
  if (prev) {
    prev.onDismiss?.();
  }
  return sessionSeq;
}

export function updateSignalFaderSession(
  id: number,
  patch: Partial<
    Pick<SignalFaderSession, 'currentStatus' | 'isDragging' | 'dragFraction'>
  >
): void {
  if (!activeSession || activeSession.id !== id) {
    return;
  }
  if (patch.dragFraction !== undefined) {
    liveDragFraction = patch.dragFraction;
  }
  if (
    (patch.currentStatus === undefined ||
      patch.currentStatus === activeSession.currentStatus) &&
    (patch.isDragging === undefined ||
      patch.isDragging === activeSession.isDragging)
  ) {
    return;
  }
  activeSession = { ...activeSession, ...patch };
  emitSession();
}

/**
 * High-frequency native-driven drag progress update (`[-0.5, 0.5]`) that bypasses
 * React state completely (0 overlay re-renders/sec while sliding between stops).
 */
export function setSignalFaderDragFraction(id: number, fraction: number): void {
  if (!activeSession || activeSession.id !== id) return;
  if (fraction === liveDragFraction) return;
  liveDragFraction = fraction;
  for (const listener of Array.from(dragFractionListeners)) {
    listener(fraction);
  }
}

export function closeSignalFaderSession(id?: number): void {
  if (!activeSession) return;
  if (id !== undefined && activeSession.id !== id) return;
  const prev = activeSession;
  activeSession = null;
  liveDragFraction = 0;
  emitSession();
  prev.onDismiss?.();
}

function getDrumTrackY(rowIndex: number, dragFraction = 0): number {
  const baseTrackY = DRUM_PEEK - rowIndex * DRUM_ROW_H;
  const pushingBeyondEnd =
    (rowIndex === 0 && dragFraction > 0) ||
    (rowIndex === 4 && dragFraction < 0);
  const delta = pushingBeyondEnd ? dragFraction * 8 : dragFraction * 24;
  return baseTrackY + delta;
}

export interface SignalFaderOverlayProps {
  /** Set true inside `TunerModal` so the overlay mounts above the modal's native layer. */
  insideModal?: boolean;
}

/**
 * Global Vertical V5 Signal Fader overlay rendered once in `App.tsx` and once inside
 * `TunerModal.tsx`. Supports:
 * - S1 (`panel`): expanded 5-row panel (`260×320`) with dry detent clack (always used in 2-tap mode)
 * - S2 (`drum`): frequency wheel (`260×188`) with fixed center reticle and full upper/lower neighbors
 * - Placement: centered HUD (upper-middle while dragging, thumb-zone in 2-tap mode) or side-anchored
 * - Instant zero-delay close on commit/release + zero-re-render native dragFraction tracking.
 */
export const SignalFaderOverlay: React.FC<SignalFaderOverlayProps> = ({
  insideModal = false,
}) => {
  const tunerModalVisible = useTunerModalVisible();
  const activeHost = insideModal ? tunerModalVisible : !tunerModalVisible;
  const { thermal } = useAffinityPalette();
  const { visualStyle, placement } = useSignalFaderSettings();
  const insets = useSafeAreaInsets();
  const { width: screenWidth, height: screenHeight } = useWindowDimensions();

  const [session, setSession] = useState<SignalFaderSession | null>(
    activeHost ? activeSession : null
  );
  const [origin, setOrigin] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const hostRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const scaleAnim = useRef(new Animated.Value(0.95)).current;
  const opacityAnim = useRef(new Animated.Value(0)).current;
  const kickAnim = useRef(new Animated.Value(1)).current;
  const nudgeYAnim = useRef(new Animated.Value(0)).current;
  const panelElasticAnim = useRef(new Animated.Value(0)).current;
  const panelRulerElasticAnim = useRef(new Animated.Value(0)).current;
  const drumTrackYAnim = useRef(new Animated.Value(getDrumTrackY(3, 0))).current;
  const prevStatusRef = useRef<ArtistStatus | null>(null);
  const activeRowIndexRef = useRef<number>(3);
  const visualStyleRef = useRef(visualStyle);
  visualStyleRef.current = visualStyle;

  const syncOrigin = useCallback(() => {
    hostRef.current?.measureInWindow((hx, hy) => {
      if (!Number.isFinite(hx) || !Number.isFinite(hy)) return;
      setOrigin((prev) =>
        prev.x === hx && prev.y === hy ? prev : { x: hx, y: hy }
      );
    });
  }, []);

  useEffect(() => {
    if (!activeHost) {
      setSession(null);
      return;
    }
    setSession(activeSession);
    const listener: SessionListener = (next) => {
      setSession(next);
    };
    const fractionListener: DragFractionListener = (fraction) => {
      if (!activeSession?.isDragging) return;
      if (visualStyleRef.current === 'drum') {
        drumTrackYAnim.setValue(getDrumTrackY(activeRowIndexRef.current, fraction));
      } else {
        const elastic = Math.max(-4, Math.min(4, -fraction * 7));
        panelElasticAnim.setValue(elastic);
        panelRulerElasticAnim.setValue(-elastic * 1.3);
      }
    };
    sessionListeners.add(listener);
    dragFractionListeners.add(fractionListener);
    return () => {
      sessionListeners.delete(listener);
      dragFractionListeners.delete(fractionListener);
    };
  }, [activeHost, drumTrackYAnim, panelElasticAnim, panelRulerElasticAnim]);

  // Crisp dry entrance + initial drum positioning when a new session opens
  useEffect(() => {
    if (!session) {
      prevStatusRef.current = null;
      return;
    }
    prevStatusRef.current = session.currentStatus;
    const initMeta =
      SIGNAL_FADER_LEVELS.find((l) => l.status === session.currentStatus) ??
      SIGNAL_FADER_LEVELS[3];
    activeRowIndexRef.current = initMeta.rowIndex;
    drumTrackYAnim.stopAnimation();
    drumTrackYAnim.setValue(getDrumTrackY(initMeta.rowIndex, 0));
    nudgeYAnim.stopAnimation();
    nudgeYAnim.setValue(0);
    panelElasticAnim.setValue(0);
    panelRulerElasticAnim.setValue(0);
    kickAnim.stopAnimation();
    kickAnim.setValue(1);

    scaleAnim.stopAnimation();
    opacityAnim.stopAnimation();
    scaleAnim.setValue(0.95);
    opacityAnim.setValue(0);
    Animated.parallel([
      Animated.timing(scaleAnim, {
        toValue: 1,
        duration: 105,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.timing(opacityAnim, {
        toValue: 1,
        duration: 85,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]).start();
  }, [
    session?.id,
    scaleAnim,
    opacityAnim,
    kickAnim,
    nudgeYAnim,
    drumTrackYAnim,
  ]);

  // Dry mechanical clack + drum detent motion whenever active stop changes
  useEffect(() => {
    if (!session) return;
    const curMeta =
      SIGNAL_FADER_LEVELS.find((l) => l.status === session.currentStatus) ??
      SIGNAL_FADER_LEVELS[3];
    activeRowIndexRef.current = curMeta.rowIndex;
    const prevMeta = prevStatusRef.current
      ? SIGNAL_FADER_LEVELS.find((l) => l.status === prevStatusRef.current)
      : null;

    if (visualStyle === 'drum') {
      const targetTrackY = getDrumTrackY(
        curMeta.rowIndex,
        session.isDragging ? liveDragFraction : 0
      );
      if (prevMeta && prevMeta.status !== session.currentStatus) {
        drumTrackYAnim.stopAnimation();
        Animated.timing(drumTrackYAnim, {
          toValue: targetTrackY,
          duration: 105,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }).start();
      } else {
        drumTrackYAnim.setValue(targetTrackY);
      }
    } else if (!session.isDragging) {
      panelElasticAnim.setValue(0);
      panelRulerElasticAnim.setValue(0);
    }

    if (prevMeta && prevMeta.status !== session.currentStatus) {
      const movedUp = curMeta.index > prevMeta.index;
      const peakScale =
        session.currentStatus === 'idol'
          ? 1.016
          : session.currentStatus === 'love'
          ? 1.012
          : session.currentStatus === 'like'
          ? 1.01
          : 1.007;

      kickAnim.stopAnimation();
      nudgeYAnim.stopAnimation();

      const animations: Animated.CompositeAnimation[] = [
        Animated.sequence([
          Animated.timing(kickAnim, {
            toValue: peakScale,
            duration: 26,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(kickAnim, {
            toValue: 1,
            duration: 74,
            easing: Easing.out(Easing.cubic),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]),
      ];

      if (visualStyle === 'panel') {
        animations.push(
          Animated.sequence([
            Animated.timing(nudgeYAnim, {
              toValue: movedUp ? -2 : 2,
              duration: 26,
              easing: Easing.out(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(nudgeYAnim, {
              toValue: 0,
              duration: 74,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ])
        );
      } else {
        nudgeYAnim.setValue(0);
      }

      Animated.parallel(animations).start();
    }

    prevStatusRef.current = session.currentStatus;
  }, [
    session?.currentStatus,
    session?.isDragging,
    visualStyle,
    kickAnim,
    nudgeYAnim,
    panelElasticAnim,
    panelRulerElasticAnim,
    drumTrackYAnim,
  ]);

  if (!activeHost || !session) return null;

  // In 2-tap mode (!session.isDragging), ALWAYS render the full 5-stop panel so every
  // level (OFF through OBSESIÓN) is guaranteed reachable in a single second tap.
  const isTapPickMode = !session.isDragging;
  const isDrum = visualStyle === 'drum' && !isTapPickMode;
  const isCenteredHud = placement === 'center';
  const showHeader = isCenteredHud && Boolean(session.artistName?.trim());
  const headerH = showHeader ? HUD_HEADER_HEIGHT : 0;

  const boxWidth = isDrum ? DRUM_WIDTH : PANEL_WIDTH;
  const bodyHeight = isDrum ? DRUM_HEIGHT : PANEL_HEIGHT;
  const totalHeight = bodyHeight + headerH;

  const anchorLocalX = session.anchorX - origin.x;
  const anchorLocalY = session.anchorY - origin.y;
  const anchorCenterY = anchorLocalY + session.anchorHeight / 2;

  const minTop = insets.top + 14;
  const maxTop = Math.max(
    minTop,
    screenHeight - insets.bottom - totalHeight - 14
  );

  let left: number;
  let top: number;

  if (isCenteredHud) {
    left = Math.max(12, Math.round((screenWidth - boxWidth) / 2));
    // Ergonomic split by gesture:
    // - Hold + Slide: upper-middle focal zone (~28–36% height) -> eyes-on, zero thumb occlusion.
    // - Tap-to-pick (2-clicks): comfortable lower-middle thumb zone (~60% height) -> easy 1-handed reach for left & right thumbs.
    const targetCenterRatio = isTapPickMode
      ? 0.6
      : anchorCenterY < screenHeight * 0.42
      ? 0.28
      : 0.36;
    const preferredTop = Math.round(
      screenHeight * targetCenterRatio - totalHeight / 2
    );
    top = Math.max(minTop, Math.min(maxTop, preferredTop));
  } else {
    const preferredLeft = anchorLocalX - boxWidth - 10;
    left =
      preferredLeft >= 10
        ? Math.min(preferredLeft, screenWidth - boxWidth - 10)
        : Math.min(
            anchorLocalX + session.anchorWidth + 10,
            screenWidth - boxWidth - 10
          );
    top = Math.max(
      minTop,
      Math.min(maxTop, anchorCenterY - totalHeight / 2)
    );
  }

  const activeMeta =
    SIGNAL_FADER_LEVELS.find((l) => l.status === session.currentStatus) ??
    SIGNAL_FADER_LEVELS[3];
  const activeLevelIdx = activeMeta.index;

  const getStopColor = (st: ArtistStatus): string => {
    if (st === 'idol') return thermal.peak.solid;
    if (st === 'love') return thermal.hot.solid;
    if (st === 'like') return thermal.warm.solid;
    if (st === 'muted') return COLORS.discardFeedback;
    return COLORS.accent;
  };

  const activeColor = getStopColor(session.currentStatus);
  const interactive = !session.isDragging;

  const handleTapCommit = (lvStatus: ArtistStatus) => {
    const changed = lvStatus !== session.currentStatus;
    triggerFaderStepHaptic(lvStatus);
    const commit = session.onCommit;
    closeSignalFaderSession(session.id);
    if (changed) {
      commit(lvStatus);
    }
  };

  const frameStyle = [
    styles.faderFrame,
    {
      width: boxWidth,
      height: totalHeight,
      left,
      top,
      opacity: opacityAnim,
      borderColor:
        session.currentStatus === 'neutral'
          ? COLORS.borderStrong
          : activeColor,
      transform: isDrum
        ? [{ scale: Animated.multiply(scaleAnim, kickAnim) }]
        : [
            { translateY: Animated.add(nudgeYAnim, panelElasticAnim) },
            { scale: Animated.multiply(scaleAnim, kickAnim) },
          ],
    },
  ];

  const headerNode = showHeader ? (
    <View style={styles.hudHeader}>
      <View style={styles.hudHeaderLeft}>
        <View style={[styles.hudHeaderDot, { backgroundColor: activeColor }]} />
        <Text style={styles.hudHeaderTitle} numberOfLines={1}>
          {session.artistName}
        </Text>
      </View>
    </View>
  ) : null;

  return (
    <View
      ref={hostRef}
      collapsable={false}
      onLayout={syncOrigin}
      pointerEvents={interactive ? 'auto' : 'none'}
      style={styles.overlayRoot}
    >
      {/* Subtle scrim: dismissable on tap-to-pick; non-blocking focus tint in centered HUD drag */}
      {interactive ? (
        <Pressable
          style={[styles.scrim, isCenteredHud && styles.scrimHud]}
          onPress={() => closeSignalFaderSession(session.id)}
          accessibilityLabel="Cerrar sintonizador de señal"
        />
      ) : isCenteredHud ? (
        <Animated.View
          pointerEvents="none"
          style={[styles.scrimHudDrag, { opacity: opacityAnim }]}
        />
      ) : null}

      <Animated.View
        pointerEvents={interactive ? 'auto' : 'none'}
        style={frameStyle}
      >
        {headerNode}

        {isDrum ? (
          /* S2 — Frequency Drum (224×168) with fixed centered reticle & readable neighbors */
          <View style={styles.faderBodyRow}>
            {/* Vertical graduated ruler scrolling in lockstep with the drum */}
            <View pointerEvents="none" style={styles.drumRulerCol}>
              <Animated.View
                style={[
                  styles.drumRulerTrack,
                  { transform: [{ translateY: drumTrackYAnim }] },
                ]}
              >
                {DRUM_RULER_TICKS.map((tickIdx) => {
                  const isMajor = tickIdx % 4 === 0;
                  const invertedPos = 4 - tickIdx / 4;
                  const isLit =
                    session.currentStatus === 'muted'
                      ? invertedPos <= 0.5
                      : session.currentStatus === 'neutral'
                      ? Math.abs(invertedPos - 1) <= 0.35
                      : invertedPos >= 1 && invertedPos <= activeLevelIdx + 0.1;
                  return (
                    <View
                      key={tickIdx}
                      style={[
                        styles.rulerTick,
                        isMajor ? styles.rulerTickMajor : styles.rulerTickMinor,
                        {
                          backgroundColor: isLit
                            ? activeColor
                            : isMajor
                            ? '#5A5A70'
                            : '#2C2C3A',
                        },
                      ]}
                    />
                  );
                })}
              </Animated.View>
            </View>

            {/* Drum viewport with fixed centered reticle & scrolling stops */}
            <View style={styles.drumViewport}>
              {/* Fixed center reticle */}
              <View
                pointerEvents="none"
                style={[
                  styles.drumReticle,
                  {
                    backgroundColor:
                      session.currentStatus === 'muted'
                        ? 'rgba(123, 146, 178, 0.22)'
                        : 'rgba(255, 255, 255, 0.11)',
                    borderTopColor: activeColor,
                    borderBottomColor: activeColor,
                    borderLeftColor: activeColor,
                  },
                ]}
              />

              {/* Subtle technical end-stop hints when no neighbor exists above (+3) or below (OFF) */}
              {activeMeta.rowIndex === 0 && (
                <View pointerEvents="none" style={styles.drumEndStopTop}>
                  <View style={styles.drumEndStopLine} />
                  <Text style={styles.drumEndStopText}>MÁX</Text>
                  <View style={styles.drumEndStopLine} />
                </View>
              )}
              {activeMeta.rowIndex === 4 && (
                <View pointerEvents="none" style={styles.drumEndStopBottom}>
                  <View style={styles.drumEndStopLine} />
                  <Text style={styles.drumEndStopText}>FIN</Text>
                  <View style={styles.drumEndStopLine} />
                </View>
              )}

              <Animated.View
                style={[
                  styles.drumTrack,
                  { transform: [{ translateY: drumTrackYAnim }] },
                ]}
              >
                {SIGNAL_FADER_LEVELS.map((lv) => {
                  const isCurrent = lv.status === session.currentStatus;
                  const stopColor = getStopColor(lv.status);
                  return (
                    <Pressable
                      key={lv.status}
                      disabled={!interactive}
                      onPress={() => handleTapCommit(lv.status)}
                      style={({ pressed }) => [
                        styles.drumRow,
                        !isCurrent && styles.drumRowNeighbor,
                        pressed && styles.pressed,
                      ]}
                      accessibilityRole="button"
                      accessibilityState={{ selected: isCurrent }}
                      accessibilityLabel={`Nivel ${lv.label}`}
                    >
                      <Text
                        style={[
                          isCurrent ? styles.drumLabelActive : styles.drumLabelNeighbor,
                          isCurrent && { color: stopColor },
                        ]}
                        numberOfLines={1}
                      >
                        {lv.label}
                      </Text>
                      <SignalBarsIcon
                        status={lv.status}
                        size={isCurrent ? 'lg' : 'sm'}
                        dimmed={!isCurrent && lv.status !== 'neutral'}
                      />
                    </Pressable>
                  );
                })}
              </Animated.View>

              {/* Short subtle depth fades strictly at outer rims so neighbor text stays 100% legible */}
              <View pointerEvents="none" style={styles.drumTopFade} />
              <View pointerEvents="none" style={styles.drumBottomFade} />
            </View>
          </View>
        ) : (
          /* S1 — Expanded 5-stop Panel (260×320) with clean illuminated ruler & dry detent clack */
          <View style={styles.faderBodyRow}>
            <View pointerEvents="none" style={styles.panelRulerTrack}>
              <Animated.View
                style={[
                  styles.panelRulerInner,
                  { transform: [{ translateY: panelRulerElasticAnim }] },
                ]}
              >
                {PANEL_RULER_TICKS.map((tickIdx) => {
                  const invertedPos = 4 - tickIdx / 4; // 4 at top .. 0 at bottom
                  const isMajor = tickIdx % 4 === 0;
                  const isLit =
                    session.currentStatus === 'muted'
                      ? invertedPos <= 0.5
                      : session.currentStatus === 'neutral'
                      ? Math.abs(invertedPos - 1) <= 0.35
                      : invertedPos >= 1 && invertedPos <= activeLevelIdx + 0.1;

                  return (
                    <View
                      key={tickIdx}
                      style={[
                        styles.rulerTick,
                        isMajor ? styles.rulerTickMajor : styles.rulerTickMinor,
                        {
                          backgroundColor: isLit
                            ? activeColor
                            : isMajor
                            ? '#5A5A70'
                            : '#2C2C3A',
                        },
                      ]}
                    />
                  );
                })}
              </Animated.View>
            </View>

            {/* 5 generous stops (64px each) ordered top (+3) to bottom (-1 OFF) */}
            <View style={styles.stopsCol}>
              {SIGNAL_FADER_LEVELS.map((lv, idx) => {
                const isCurrent = lv.status === session.currentStatus;
                const stopColor = getStopColor(lv.status);
                const activeBg =
                  lv.status === 'muted'
                    ? 'rgba(123, 146, 178, 0.22)'
                    : lv.status === 'neutral'
                    ? 'rgba(255, 255, 255, 0.10)'
                    : 'rgba(255, 255, 255, 0.12)';

                return (
                  <Pressable
                    key={lv.status}
                    disabled={!interactive}
                    onPress={() => handleTapCommit(lv.status)}
                    style={({ pressed }) => [
                      styles.stopRow,
                      idx < SIGNAL_FADER_LEVELS.length - 1 &&
                        styles.stopRowDivider,
                      isCurrent && {
                        backgroundColor: activeBg,
                        borderLeftColor: stopColor,
                      },
                      pressed && styles.pressed,
                    ]}
                    accessibilityRole="button"
                    accessibilityState={{ selected: isCurrent }}
                    accessibilityLabel={`Nivel ${lv.label}`}
                  >
                    <Text
                      style={[
                        styles.stopLabel,
                        isCurrent && styles.stopLabelActive,
                        isCurrent && { color: stopColor },
                      ]}
                      numberOfLines={1}
                    >
                      {lv.label}
                    </Text>
                    <SignalBarsIcon
                      status={lv.status}
                      size={isCurrent ? 'lg' : 'md'}
                      dimmed={!isCurrent && lv.status !== 'neutral'}
                    />
                  </Pressable>
                );
              })}
            </View>
          </View>
        )}
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9998,
    elevation: 98,
  },
  scrim: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.24)',
  },
  scrimHud: {
    backgroundColor: 'rgba(0, 0, 0, 0.36)',
  },
  scrimHudDrag: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(0, 0, 0, 0.28)',
  },
  faderFrame: {
    position: 'absolute',
    flexDirection: 'column',
    backgroundColor: '#0B0B0F',
    borderWidth: 1,
    borderColor: '#4A4A5C',
    borderRadius: RADIUS.md,
    overflow: 'hidden',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.68,
    shadowRadius: 22,
    elevation: 22,
  },
  hudHeader: {
    height: HUD_HEADER_HEIGHT,
    backgroundColor: '#08080C',
    borderBottomWidth: 1,
    borderBottomColor: '#1E1E28',
    paddingHorizontal: 11,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  hudHeaderLeft: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  hudHeaderDot: {
    width: 5,
    height: 5,
    borderRadius: 1,
    flexShrink: 0,
  },
  hudHeaderTitle: {
    flex: 1,
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 14.5,
    lineHeight: 17,
    letterSpacing: 0.85,
    textTransform: 'uppercase',
    color: COLORS.textPrimary,
  },
  faderBodyRow: {
    flex: 1,
    flexDirection: 'row',
  },
  // S1 Panel ruler & rows
  panelRulerTrack: {
    width: 17,
    backgroundColor: '#08080C',
    borderRightWidth: 1,
    borderRightColor: '#1E1E28',
    overflow: 'hidden',
  },
  panelRulerInner: {
    flex: 1,
    paddingVertical: 24,
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  rulerTick: {
    height: 1,
  },
  rulerTickMajor: {
    width: 10,
  },
  rulerTickMinor: {
    width: 5.5,
  },
  stopsCol: {
    flex: 1,
    flexDirection: 'column',
  },
  stopRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
    borderLeftWidth: 3,
    borderLeftColor: 'transparent',
    position: 'relative',
    overflow: 'hidden',
  },
  stopRowDivider: {
    borderBottomWidth: 1,
    borderBottomColor: 'rgba(255, 255, 255, 0.05)',
  },
  stopLabel: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 18.5,
    lineHeight: 22,
    letterSpacing: 0.95,
    color: COLORS.textSecondary,
  },
  stopLabelActive: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 21,
    lineHeight: 24,
  },
  // S2 Frequency drum
  drumRulerCol: {
    width: 17,
    backgroundColor: '#08080C',
    borderRightWidth: 1,
    borderRightColor: '#1E1E28',
    overflow: 'hidden',
  },
  drumRulerTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: DRUM_TOTAL_TRACK_H,
    paddingVertical: 18,
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  drumViewport: {
    flex: 1,
    position: 'relative',
    overflow: 'hidden',
  },
  drumReticle: {
    position: 'absolute',
    top: DRUM_PEEK,
    left: 0,
    right: 0,
    height: DRUM_ROW_H,
    borderTopWidth: 1,
    borderBottomWidth: 1,
    borderLeftWidth: 3,
    zIndex: 1,
    overflow: 'hidden',
  },
  drumEndStopTop: {
    position: 'absolute',
    top: 0,
    left: 16,
    right: 16,
    height: DRUM_PEEK,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    zIndex: 1,
  },
  drumEndStopBottom: {
    position: 'absolute',
    bottom: 0,
    left: 16,
    right: 16,
    height: DRUM_PEEK,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    zIndex: 1,
  },
  drumEndStopLine: {
    flex: 1,
    height: 1,
    backgroundColor: '#1E1E28',
  },
  drumEndStopText: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 10.5,
    letterSpacing: 1.4,
    color: '#3E3E4E',
  },
  drumTrack: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: DRUM_TOTAL_TRACK_H,
    zIndex: 2,
  },
  drumRow: {
    height: DRUM_ROW_H,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 18,
  },
  drumRowNeighbor: {
    opacity: 0.56,
  },
  drumLabelActive: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 23,
    lineHeight: 26,
    letterSpacing: 1.05,
    color: COLORS.textPrimary,
  },
  drumLabelNeighbor: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 17,
    lineHeight: 20,
    letterSpacing: 0.9,
    color: COLORS.textSecondary,
  },
  drumTopFade: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 14,
    zIndex: 3,
    experimental_backgroundImage:
      'linear-gradient(to bottom, rgba(11, 11, 15, 0.78) 0%, rgba(11, 11, 15, 0) 100%)',
  },
  drumBottomFade: {
    position: 'absolute',
    bottom: 0,
    left: 0,
    right: 0,
    height: 14,
    zIndex: 3,
    experimental_backgroundImage:
      'linear-gradient(to top, rgba(11, 11, 15, 0.78) 0%, rgba(11, 11, 15, 0) 100%)',
  },
  pressed: {
    opacity: 0.72,
  },
});
