import { NavigationContext } from '@react-navigation/native';
import React, { useContext, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { COLORS, RADIUS } from '../theme';
import type { ArtistStatus } from '../types';
import {
  launchFloatingReaction,
  type FloatingChipIconSpec,
} from './FloatingReactionOverlay';

export type { FloatingChipIconSpec };

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface MicroSparkBurstProps {
  burstKey: number;
  color: string;
}

/**
 * Intentionally silenced in the Industrial Monochrome system (Turn 2) to eliminate
 * arcade confetti clutter while keeping legacy call sites compiling cleanly until Turn 4.
 */
export const MicroSparkBurst: React.FC<MicroSparkBurstProps> = React.memo(
  () => null
);

interface PopScaleProps {
  /** Crisp Balatro elastic spring pop + micro-tilt whenever `active` activates or `triggerKey` increments. */
  active: boolean;
  triggerKey?: number;
  children: React.ReactNode;
}

export const PopScale: React.FC<PopScaleProps> = React.memo(
  ({ active, triggerKey = 0, children }) => {
    const scale = useRef(new Animated.Value(1)).current;
    const tilt = useRef(new Animated.Value(0)).current;
    const prevActiveRef = useRef(active);
    const prevTriggerRef = useRef(triggerKey);

    useEffect(() => {
      const wasActive = prevActiveRef.current;
      const prevTrigger = prevTriggerRef.current;
      prevActiveRef.current = active;
      prevTriggerRef.current = triggerKey;

      const activated = active && !wasActive;
      const retriggered = triggerKey > 0 && triggerKey !== prevTrigger;
      if (!activated && !retriggered) return;

      scale.stopAnimation();
      tilt.stopAnimation();
      scale.setValue(0.76);
      tilt.setValue(triggerKey % 2 === 0 ? -1 : 1);

      const anim = Animated.parallel([
        Animated.spring(scale, {
          toValue: 1,
          friction: 4.5,
          tension: 300,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(tilt, {
          toValue: 0,
          friction: 5,
          tension: 260,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]);
      anim.start();

      return () => {
        anim.stop();
      };
    }, [active, triggerKey, scale, tilt]);

    const rotate = tilt.interpolate({
      inputRange: [-1, 1],
      outputRange: ['-10deg', '10deg'],
    });

    return (
      <Animated.View style={{ transform: [{ scale }, { rotate }] }}>
        {children}
      </Animated.View>
    );
  }
);

interface FloatingScoreChipProps {
  /** Increment to launch a single-shot sharp industrial stamp chip in the root overlay. */
  triggerKey: number;
  label?: string;
  icon?: FloatingChipIconSpec;
  color: string;
  bgColor?: string;
  tiltDeg?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Lightweight invisible anchor that dispatches floating action/delta stamps into
 * the root `FloatingReactionOverlay` so they render cleanly above FlatLists.
 */
export const FloatingScoreChip: React.FC<FloatingScoreChipProps> = React.memo(
  ({
    triggerKey,
    label,
    icon,
    color,
    bgColor = COLORS.surface,
    tiltDeg = -4,
    style,
  }) => {
    const anchorRef = useRef<React.ComponentRef<typeof View> | null>(null);
    const lastKeyRef = useRef(triggerKey);
    const navigation = useContext(NavigationContext);

    useEffect(() => {
      if (triggerKey <= 0 || triggerKey === lastKeyRef.current) return;
      lastKeyRef.current = triggerKey;
      if (!label && !icon) return;
      if (navigation && !navigation.isFocused()) return;

      const node = anchorRef.current;
      if (!node) return;
      node.measureInWindow((ax, ay, aw, ah) => {
        if (!Number.isFinite(ax) || !Number.isFinite(ay)) return;
        if (ax === 0 && ay === 0 && aw === 0 && ah === 0) return;
        launchFloatingReaction({
          x: ax + aw / 2,
          y: ay,
          label,
          icon,
          color,
          bgColor,
          tiltDeg,
        });
      });
    }, [triggerKey, label, icon, color, bgColor, tiltDeg, navigation]);

    return (
      <View
        ref={anchorRef}
        collapsable={false}
        pointerEvents="none"
        style={[styles.floatingAnchor, style]}
      />
    );
  }
);

interface ThermalBarFoilProps {
  /** Increment to run a single-shot crisp vertical specular sweep strictly inside the 4px thermal bar. */
  triggerKey: number;
  /** Optional play-once-on-mount for peak (+3 / IMPERDIBLE) cards. */
  playOnMount?: boolean;
}

/**
 * Industrial Balatro specular foil flash constrained strictly inside the 4px left
 * thermal bar (0% idle GPU cost — unmounts completely when idle).
 */
export const ThermalBarFoil: React.FC<ThermalBarFoilProps> = React.memo(
  ({ triggerKey, playOnMount = false }) => {
    const [running, setRunning] = useState(false);
    const progress = useRef(new Animated.Value(0)).current;
    const lastKeyRef = useRef(triggerKey);
    const didMountPlayRef = useRef(false);

    useEffect(() => {
      const explicitTrigger =
        triggerKey > 0 && triggerKey !== lastKeyRef.current;
      lastKeyRef.current = triggerKey;

      const mountTrigger = playOnMount && !didMountPlayRef.current;
      if (mountTrigger) {
        didMountPlayRef.current = true;
      }

      if (!explicitTrigger && !mountTrigger) return;

      let active = true;
      const delayMs = explicitTrigger ? 0 : 90;
      const timer = setTimeout(() => {
        if (!active) return;
        setRunning(true);
        progress.stopAnimation();
        progress.setValue(0);
        Animated.timing(progress, {
          toValue: 1,
          duration: 520,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }).start(({ finished }) => {
          if (active && finished) {
            setRunning(false);
          }
        });
      }, delayMs);

      return () => {
        active = false;
        clearTimeout(timer);
        progress.stopAnimation();
      };
    }, [triggerKey, playOnMount, progress]);

    if (!running) return null;

    const translateY = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [-36, 130],
    });
    const opacity = progress.interpolate({
      inputRange: [0, 0.2, 0.78, 1],
      outputRange: [0, 0.95, 0.85, 0],
    });

    return (
      <View pointerEvents="none" style={styles.barFoilClip}>
        <Animated.View
          style={[
            styles.barFoilBeam,
            {
              opacity,
              transform: [{ translateY }],
            },
          ]}
        />
      </View>
    );
  }
);

interface CardFoilSheenProps {
  enabled: boolean;
  replayKey?: number;
  tintColor: string;
}

/**
 * Legacy full-card holographic sheen removed in the Industrial Monochrome system;
 * replaced by `ThermalBarFoil` on the 4px left thermal strip.
 */
export const CardFoilSheen: React.FC<CardFoilSheenProps> = React.memo(
  () => null
);

interface HotDayEntrancePopProps {
  enabled: boolean;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/** Legacy calendar bounce wrapper simplified to a static container. */
export const HotDayEntrancePop: React.FC<HotDayEntrancePopProps> = React.memo(
  ({ style, children }) => <View style={style}>{children}</View>
);

interface FlickerFlameProps {
  size?: number;
  color: string;
  coreColor?: string;
  igniteKey?: number;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
}

/** Legacy flickering flame icon removed in the Industrial Monochrome system. */
export const FlickerFlame: React.FC<FlickerFlameProps> = React.memo(() => null);

interface BalatroVoteCardProps {
  /** Stable entity ID so FlatList recycling never fires false vote animations. */
  entityId: string;
  status: ArtistStatus;
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  chargeIntensity?: 'row' | 'card';
  children: React.ReactNode;
}

/**
 * Zero-idle-cost tactile Balatro vote wrapper for artist rows/cards:
 * - +1 `like` / +2 `love` / +3 `idol`: dry crisp scale pulse + micro-tilt (no legacy flying icon)
 * - -1 `muted`: dry 140ms horizontal micro-shake
 */
export const BalatroVoteCard: React.FC<BalatroVoteCardProps> = React.memo(
  ({ entityId, status, style, children }) => {
    const scale = useRef(new Animated.Value(1)).current;
    const tilt = useRef(new Animated.Value(0)).current;
    const shakeX = useRef(new Animated.Value(0)).current;
    const navigation = useContext(NavigationContext);
    const prevRef = useRef<{ entityId: string; status: ArtistStatus }>({
      entityId,
      status,
    });

    useEffect(() => {
      const prev = prevRef.current;
      prevRef.current = { entityId, status };
      if (prev.entityId !== entityId) {
        scale.stopAnimation();
        tilt.stopAnimation();
        shakeX.stopAnimation();
        scale.setValue(1);
        tilt.setValue(0);
        shakeX.setValue(0);
        return;
      }
      if (prev.status === status) return;
      if (navigation && !navigation.isFocused()) return;

      scale.stopAnimation();
      tilt.stopAnimation();
      shakeX.stopAnimation();

      if (status === 'idol' || status === 'love' || status === 'like') {
        const isIdol = status === 'idol';
        const isLove = status === 'love';
        const tiltDir = isIdol || isLove ? 1 : -1;
        Animated.sequence([
          Animated.parallel([
            Animated.timing(scale, {
              toValue: isIdol ? 1.026 : isLove ? 1.018 : 1.012,
              duration: 55,
              easing: Easing.out(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(tilt, {
              toValue: tiltDir,
              duration: 55,
              easing: Easing.out(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
          Animated.parallel([
            Animated.timing(scale, {
              toValue: 1,
              duration: 135,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(tilt, {
              toValue: 0,
              duration: 135,
              easing: Easing.out(Easing.cubic),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
        ]).start();
      } else if (status === 'muted') {
        // Dry 140ms horizontal micro-shake
        Animated.sequence([
          Animated.timing(shakeX, {
            toValue: -4.5,
            duration: 36,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(shakeX, {
            toValue: 4,
            duration: 36,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(shakeX, {
            toValue: -2,
            duration: 34,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(shakeX, {
            toValue: 0,
            duration: 34,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]).start();
      }
    }, [entityId, status, scale, tilt, shakeX, navigation]);

    const rotate = tilt.interpolate({
      inputRange: [-1, 1],
      outputRange: ['-0.85deg', '0.85deg'],
    });

    return (
      <Animated.View
        style={{
          transform: [{ translateX: shakeX }, { scale }, { rotate }],
        }}
      >
        <View style={style}>{children}</View>
      </Animated.View>
    );
  }
);

const styles = StyleSheet.create({
  floatingAnchor: {
    position: 'absolute',
    top: -4,
    right: 28,
    width: 1,
    height: 1,
  },
  barFoilClip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    overflow: 'hidden',
  },
  barFoilBeam: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 36,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
    borderRadius: RADIUS.xs,
  },
});
