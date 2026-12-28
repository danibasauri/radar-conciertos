import React, { useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform, StyleSheet, View } from 'react-native';

import { RADIUS } from '../theme';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const SPARK_ANGLES = [-140, -100, -55, -20, 35].map(
  (deg) => (deg * Math.PI) / 180
);
const SPARK_DISTANCES = [15, 20, 18, 16, 13];

interface MicroSparkBurstProps {
  /** Increment to trigger a 360ms radial micro-spark burst; renders null when idle. */
  burstKey: number;
  color: string;
}

/**
 * Zero-idle-cost subtle spark burst (5 tiny 4px particles that fade out in 360ms
 * and unmount completely back to null).
 */
export const MicroSparkBurst: React.FC<MicroSparkBurstProps> = React.memo(
  ({ burstKey, color }) => {
    const [visible, setVisible] = useState(false);
    const anim = useRef(new Animated.Value(0)).current;
    const lastKeyRef = useRef(burstKey);

    useEffect(() => {
      if (burstKey <= 0 || burstKey === lastKeyRef.current) return;
      lastKeyRef.current = burstKey;
      setVisible(true);
      anim.stopAnimation();
      anim.setValue(0);

      const running = Animated.timing(anim, {
        toValue: 1,
        duration: 360,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: USE_NATIVE_DRIVER,
      });
      running.start(({ finished }) => {
        if (finished) {
          setVisible(false);
        }
      });

      return () => {
        running.stop();
      };
    }, [burstKey, anim]);

    if (!visible) return null;

    const opacity = anim.interpolate({
      inputRange: [0, 0.2, 1],
      outputRange: [0.95, 0.85, 0],
    });
    const scale = anim.interpolate({
      inputRange: [0, 0.35, 1],
      outputRange: [0.5, 1.05, 0.2],
    });

    return (
      <View pointerEvents="none" style={styles.burstAnchor}>
        {SPARK_ANGLES.map((rad, idx) => {
          const dist = SPARK_DISTANCES[idx];
          const tx = anim.interpolate({
            inputRange: [0, 1],
            outputRange: [0, Math.cos(rad) * dist],
          });
          const ty = anim.interpolate({
            inputRange: [0, 1],
            outputRange: [0, Math.sin(rad) * dist],
          });
          return (
            <Animated.View
              key={idx}
              style={[
                styles.sparkDot,
                {
                  backgroundColor: color,
                  opacity,
                  transform: [{ translateX: tx }, { translateY: ty }, { scale }],
                },
              ]}
            />
          );
        })}
      </View>
    );
  }
);

interface PopScaleProps {
  /** Animates a crisp 200ms elastic spring pop whenever `active` transitions false -> true. */
  active: boolean;
  children: React.ReactNode;
}

export const PopScale: React.FC<PopScaleProps> = React.memo(
  ({ active, children }) => {
    const scale = useRef(new Animated.Value(1)).current;
    const prevActiveRef = useRef(active);

    useEffect(() => {
      const wasActive = prevActiveRef.current;
      prevActiveRef.current = active;
      if (!active || wasActive) return;

      scale.stopAnimation();
      scale.setValue(0.84);
      const spring = Animated.spring(scale, {
        toValue: 1,
        friction: 5,
        tension: 240,
        useNativeDriver: USE_NATIVE_DRIVER,
      });
      spring.start();

      return () => {
        spring.stop();
      };
    }, [active, scale]);

    return (
      <Animated.View style={{ transform: [{ scale }] }}>{children}</Animated.View>
    );
  }
);

interface CardFoilSheenProps {
  /** Only renders a single-shot 820ms diagonal highlight sweep for top-affinity cards, then unmounts. */
  enabled: boolean;
  replayKey?: number;
  tintColor: string;
}

/**
 * Single-shot subtle holographic/foil sheen sweep for clearly high-affinity cards.
 * Runs ONCE on mount (or on explicit positive replay) and unmounts immediately so
 * resting cards keep 0% GPU / battery overhead.
 */
export const CardFoilSheen: React.FC<CardFoilSheenProps> = React.memo(
  ({ enabled, replayKey = 0, tintColor }) => {
    const [running, setRunning] = useState(false);
    const progress = useRef(new Animated.Value(0)).current;
    const hasRunOnceRef = useRef(false);
    const lastReplayRef = useRef(replayKey);

    useEffect(() => {
      if (!enabled) {
        setRunning(false);
        return;
      }

      const isExplicitReplay = replayKey !== lastReplayRef.current && replayKey > 0;
      lastReplayRef.current = replayKey;

      if (hasRunOnceRef.current && !isExplicitReplay) {
        return;
      }
      hasRunOnceRef.current = true;

      let active = true;
      const delayMs = isExplicitReplay ? 0 : 160;
      const timer = setTimeout(() => {
        if (!active) return;
        setRunning(true);
        progress.stopAnimation();
        progress.setValue(0);
        Animated.timing(progress, {
          toValue: 1,
          duration: 820,
          easing: Easing.inOut(Easing.quad),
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
    }, [enabled, replayKey, progress]);

    if (!running) return null;

    const translateX = progress.interpolate({
      inputRange: [0, 1],
      outputRange: [-140, 440],
    });
    const opacity = progress.interpolate({
      inputRange: [0, 0.35, 0.75, 1],
      outputRange: [0, 0.14, 0.11, 0],
    });

    return (
      <View pointerEvents="none" style={styles.sheenClip}>
        <Animated.View
          style={[
            styles.sheenBeam,
            {
              backgroundColor: tintColor,
              opacity,
              transform: [{ translateX }, { rotate: '18deg' }],
            },
          ]}
        />
      </View>
    );
  }
);

const styles = StyleSheet.create({
  burstAnchor: {
    position: 'absolute',
    top: '50%',
    left: '50%',
    width: 0,
    height: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
    zIndex: 10,
  },
  sparkDot: {
    position: 'absolute',
    width: 4,
    height: 4,
    borderRadius: 2,
  },
  sheenClip: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    borderRadius: RADIUS.md,
    overflow: 'hidden',
  },
  sheenBeam: {
    position: 'absolute',
    top: -40,
    bottom: -40,
    width: 58,
  },
});
