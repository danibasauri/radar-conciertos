import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

import { COLORS, RADIUS } from '../theme';
import type { ArtistStatus } from '../types';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

const SPARK_ANGLES = [-160, -128, -96, -64, -32, 8, 42, 145].map(
  (deg) => (deg * Math.PI) / 180
);
const SPARK_DISTANCES = [22, 30, 26, 32, 24, 21, 18, 19];

interface MicroSparkBurstProps {
  /** Increment to trigger a 420ms radial Balatro-style spark burst; renders null when idle. */
  burstKey: number;
  color: string;
}

/**
 * Zero-idle-cost Balatro-inspired radial spark burst (8 tiny dots/diamonds that
 * pop outward in 420ms via native driver and unmount completely back to null).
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
        duration: 420,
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
      inputRange: [0, 0.18, 0.72, 1],
      outputRange: [1, 0.95, 0.65, 0],
    });
    const scale = anim.interpolate({
      inputRange: [0, 0.28, 1],
      outputRange: [0.4, 1.25, 0.15],
    });

    return (
      <View pointerEvents="none" style={styles.burstAnchor}>
        {SPARK_ANGLES.map((rad, idx) => {
          const dist = SPARK_DISTANCES[idx];
          const isDiamond = idx % 2 === 0;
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
                isDiamond ? styles.sparkDiamond : styles.sparkDot,
                {
                  backgroundColor: color,
                  opacity,
                  transform: [
                    { translateX: tx },
                    { translateY: ty },
                    { scale },
                    ...(isDiamond ? [{ rotate: '45deg' }] : []),
                  ],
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
  /** Animates a crisp Balatro elastic spring pop + micro-tilt whenever `active` transitions false -> true or `triggerKey` increments. */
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
          tension: 290,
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
      outputRange: ['-11deg', '11deg'],
    });

    return (
      <Animated.View style={{ transform: [{ scale }, { rotate }] }}>
        {children}
      </Animated.View>
    );
  }
);

interface FloatingScoreChipProps {
  /** Increment to launch a single-shot Balatro floating chip badge (unmounts to null when idle). */
  triggerKey: number;
  label: string;
  color: string;
  bgColor?: string;
  tiltDeg?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Zero-idle-cost Balatro-style pop-up score/action badge ("+100", "¡ME CUADRA!", "👍 +55").
 * Springs in tilted, floats upward 34px, fades out in 680ms, and unmounts completely.
 */
export const FloatingScoreChip: React.FC<FloatingScoreChipProps> = React.memo(
  ({
    triggerKey,
    label,
    color,
    bgColor = '#11131B',
    tiltDeg = -5,
    style,
  }) => {
    const [visible, setVisible] = useState(false);
    const progress = useRef(new Animated.Value(0)).current;
    const popScale = useRef(new Animated.Value(0.5)).current;
    const lastKeyRef = useRef(triggerKey);

    useEffect(() => {
      if (triggerKey <= 0 || triggerKey === lastKeyRef.current) return;
      lastKeyRef.current = triggerKey;
      setVisible(true);
      progress.stopAnimation();
      popScale.stopAnimation();
      progress.setValue(0);
      popScale.setValue(0.45);

      const running = Animated.parallel([
        Animated.spring(popScale, {
          toValue: 1,
          friction: 5,
          tension: 310,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(progress, {
          toValue: 1,
          duration: 680,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]);

      running.start(({ finished }) => {
        if (finished) {
          setVisible(false);
        }
      });

      return () => {
        running.stop();
      };
    }, [triggerKey, progress, popScale]);

    if (!visible || !label) return null;

    const translateY = progress.interpolate({
      inputRange: [0, 0.35, 1],
      outputRange: [4, -18, -36],
    });
    const opacity = progress.interpolate({
      inputRange: [0, 0.12, 0.68, 1],
      outputRange: [0, 1, 1, 0],
    });
    const rotate = progress.interpolate({
      inputRange: [0, 0.4, 1],
      outputRange: [`${tiltDeg}deg`, `${Math.round(tiltDeg * -0.4)}deg`, '0deg'],
    });

    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.floatingChip,
          {
            backgroundColor: bgColor,
            borderColor: color,
            opacity,
            transform: [{ translateY }, { scale: popScale }, { rotate }],
          },
          style,
        ]}
      >
        <Text style={[styles.floatingChipText, { color }]}>{label}</Text>
      </Animated.View>
    );
  }
);

interface CardFoilSheenProps {
  /** Only renders a single-shot diagonal holographic highlight sweep for top-affinity cards, then unmounts. */
  enabled: boolean;
  replayKey?: number;
  tintColor: string;
}

/**
 * Single-shot Balatro-inspired holographic foil sheen sweep for clearly high-affinity cards.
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
      const delayMs = isExplicitReplay ? 0 : 120;
      const timer = setTimeout(() => {
        if (!active) return;
        setRunning(true);
        progress.stopAnimation();
        progress.setValue(0);
        Animated.timing(progress, {
          toValue: 1,
          duration: 740,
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
      outputRange: [-150, 460],
    });
    const opacity = progress.interpolate({
      inputRange: [0, 0.3, 0.72, 1],
      outputRange: [0, 0.28, 0.2, 0],
    });

    return (
      <View pointerEvents="none" style={styles.sheenClip}>
        <Animated.View
          style={[
            styles.sheenBeamWrap,
            {
              opacity,
              transform: [{ translateX }, { rotate: '20deg' }],
            },
          ]}
        >
          <View style={[styles.sheenBeamWide, { backgroundColor: tintColor }]} />
          <View style={styles.sheenBeamCore} />
        </Animated.View>
      </View>
    );
  }
);

interface HotDayEntrancePopProps {
  /** Single-shot staggered Balatro spring-pop for blazing hot calendar cells; 0% idle cost once settled. */
  enabled: boolean;
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

export const HotDayEntrancePop: React.FC<HotDayEntrancePopProps> = React.memo(
  ({ enabled, delayMs = 0, style, children }) => {
    const scale = useRef(new Animated.Value(enabled ? 0.88 : 1)).current;
    const tilt = useRef(new Animated.Value(enabled ? -1 : 0)).current;
    const hasPlayedRef = useRef(false);

    useEffect(() => {
      if (!enabled || hasPlayedRef.current) return;
      hasPlayedRef.current = true;
      const timer = setTimeout(() => {
        Animated.parallel([
          Animated.spring(scale, {
            toValue: 1,
            friction: 5,
            tension: 250,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.spring(tilt, {
            toValue: 0,
            friction: 5.5,
            tension: 240,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]).start();
      }, delayMs);

      return () => {
        clearTimeout(timer);
        scale.stopAnimation();
        tilt.stopAnimation();
      };
    }, [enabled, delayMs, scale, tilt]);

    if (!enabled) {
      return <View style={style}>{children}</View>;
    }

    const rotate = tilt.interpolate({
      inputRange: [-1, 0],
      outputRange: ['-3.5deg', '0deg'],
    });

    return (
      <Animated.View style={[style, { transform: [{ scale }, { rotate }] }]}>
        {children}
      </Animated.View>
    );
  }
);

interface FlickerFlameProps {
  size?: number;
  color: string;
  coreColor?: string;
  /** Increment to re-ignite the brief 2-beat Balatro flame flicker; 0% idle GPU once settled. */
  igniteKey?: number;
  /** Optional stagger delay (ms) on initial mount */
  delayMs?: number;
  style?: StyleProp<ViewStyle>;
}

/**
 * Zero-idle-cost Balatro-style lively flame: plays a crisp ~950ms 2-beat flicker
 * + tiny rising ember on mount and whenever `igniteKey` increments, then rests
 * completely idle with 0% CPU/GPU/battery overhead.
 */
export const FlickerFlame: React.FC<FlickerFlameProps> = React.memo(
  ({
    size = 13,
    color,
    coreColor = '#FFE69C',
    igniteKey = 0,
    delayMs = 0,
    style,
  }) => {
    const scaleY = useRef(new Animated.Value(1)).current;
    const scaleX = useRef(new Animated.Value(1)).current;
    const sway = useRef(new Animated.Value(0)).current;
    const ember = useRef(new Animated.Value(0)).current;
    const [showEmber, setShowEmber] = useState(false);

    useEffect(() => {
      let active = true;
      const timer = setTimeout(() => {
        if (!active) return;
        setShowEmber(true);
        scaleY.stopAnimation();
        scaleX.stopAnimation();
        sway.stopAnimation();
        ember.stopAnimation();
        scaleY.setValue(0.92);
        scaleX.setValue(1.06);
        sway.setValue(0);
        ember.setValue(0);

        const anim = Animated.parallel([
          Animated.sequence([
            Animated.timing(scaleY, {
              toValue: 1.24,
              duration: 150,
              easing: Easing.out(Easing.quad),
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(scaleY, {
              toValue: 0.94,
              duration: 140,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(scaleY, {
              toValue: 1.16,
              duration: 160,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.spring(scaleY, {
              toValue: 1,
              friction: 6,
              tension: 220,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
          Animated.sequence([
            Animated.timing(scaleX, {
              toValue: 0.9,
              duration: 150,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(scaleX, {
              toValue: 1.08,
              duration: 140,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.spring(scaleX, {
              toValue: 1,
              friction: 6,
              tension: 220,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
          Animated.sequence([
            Animated.timing(sway, {
              toValue: -1,
              duration: 140,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(sway, {
              toValue: 0.85,
              duration: 180,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(sway, {
              toValue: -0.45,
              duration: 160,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.spring(sway, {
              toValue: 0,
              friction: 6,
              tension: 220,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
          Animated.timing(ember, {
            toValue: 1,
            duration: 680,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]);

        anim.start(({ finished }) => {
          if (active && finished) {
            setShowEmber(false);
          }
        });
      }, delayMs);

      return () => {
        active = false;
        clearTimeout(timer);
        scaleY.stopAnimation();
        scaleX.stopAnimation();
        sway.stopAnimation();
        ember.stopAnimation();
      };
    }, [igniteKey, delayMs, scaleY, scaleX, sway, ember]);

    const rotate = sway.interpolate({
      inputRange: [-1, 1],
      outputRange: ['-9deg', '9deg'],
    });
    const emberY = ember.interpolate({
      inputRange: [0, 1],
      outputRange: [0, -Math.max(9, size * 0.95)],
    });
    const emberX = ember.interpolate({
      inputRange: [0, 0.5, 1],
      outputRange: [0, 2.5, -1.5],
    });
    const emberOpacity = ember.interpolate({
      inputRange: [0, 0.25, 0.8, 1],
      outputRange: [0, 0.95, 0.7, 0],
    });
    const emberScale = ember.interpolate({
      inputRange: [0, 0.3, 1],
      outputRange: [0.4, 1, 0.2],
    });

    const emberSize = Math.max(2.5, Math.round(size * 0.24));

    return (
      <View
        pointerEvents="none"
        style={[
          styles.flameWrap,
          { width: size, height: size },
          style,
        ]}
      >
        {showEmber && (
          <Animated.View
            style={[
              styles.flameEmber,
              {
                width: emberSize,
                height: emberSize,
                borderRadius: emberSize / 2,
                backgroundColor: coreColor,
                opacity: emberOpacity,
                transform: [
                  { translateY: emberY },
                  { translateX: emberX },
                  { scale: emberScale },
                ],
              },
            ]}
          />
        )}
        <Animated.View
          style={{
            alignItems: 'center',
            justifyContent: 'center',
            transform: [{ scaleX }, { scaleY }, { rotate }],
          }}
        >
          <Ionicons name="flame" size={size} color={color} />
          <View
            style={[
              styles.flameCore,
              {
                width: Math.max(3, size * 0.28),
                height: Math.max(3, size * 0.34),
                borderRadius: size * 0.2,
                backgroundColor: coreColor,
                bottom: Math.max(1.5, size * 0.14),
              },
            ]}
          />
        </Animated.View>
      </View>
    );
  }
);

interface BalatroVoteCardProps {
  /** Stable entity ID so FlatList recycling never fires false vote animations. */
  entityId: string;
  status: ArtistStatus;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}

/**
 * Zero-idle-cost Balatro vote wrapper for Tuner & Tutorial artist cards:
 * - 👍 `like`: upbeat tilt + bounce + green foil sheen + floating chip
 * - ❤️ `love`: punchy tilt + bounce + pink foil sheen + floating chip
 * - 👎 `muted`: crisp horizontal shake + subtle dip + red chip
 */
export const BalatroVoteCard: React.FC<BalatroVoteCardProps> = React.memo(
  ({ entityId, status, style, children }) => {
    const scale = useRef(new Animated.Value(1)).current;
    const tilt = useRef(new Animated.Value(0)).current;
    const shakeX = useRef(new Animated.Value(0)).current;
    const [sheenState, setSheenState] = useState<{ key: number; color: string }>(
      { key: 0, color: COLORS.like }
    );
    const [chipPopup, setChipPopup] = useState<{
      key: number;
      label: string;
      color: string;
      tiltDeg: number;
    }>({ key: 0, label: '', color: COLORS.like, tiltDeg: -4 });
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
        setSheenState((s) => (s.key === 0 ? s : { key: 0, color: COLORS.like }));
        setChipPopup((c) =>
          c.key === 0
            ? c
            : { key: 0, label: '', color: COLORS.like, tiltDeg: -4 }
        );
        return;
      }
      if (prev.status === status) {
        return;
      }

      scale.stopAnimation();
      tilt.stopAnimation();
      shakeX.stopAnimation();

      if (status === 'idol' || status === 'love' || status === 'like') {
        const isIdol = status === 'idol';
        const isLove = status === 'love';
        const color = isIdol
          ? COLORS.idol
          : isLove
          ? COLORS.love
          : COLORS.like;
        const tiltDir = isIdol || isLove ? 1 : -1;
        setSheenState((s) => ({ key: s.key + 1, color }));
        setChipPopup((c) => ({
          key: c.key + 1,
          label: isIdol ? '⭐ ÍDOLO' : isLove ? '❤️ ME FLIPA' : '👍 ME GUSTA',
          color,
          tiltDeg: isIdol ? 6 : isLove ? 5 : -4,
        }));
        Animated.sequence([
          Animated.parallel([
            Animated.timing(scale, {
              toValue: isIdol ? 1.045 : isLove ? 1.03 : 1.022,
              duration: 75,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(tilt, {
              toValue: tiltDir,
              duration: 75,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
          Animated.parallel([
            Animated.spring(scale, {
              toValue: 1,
              friction: 5.2,
              tension: 260,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.spring(tilt, {
              toValue: 0,
              friction: 5.2,
              tension: 240,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
        ]).start();
      } else if (status === 'muted') {
        setChipPopup((c) => ({
          key: c.key + 1,
          label: '👎 FUERA',
          color: COLORS.muted,
          tiltDeg: -6,
        }));
        Animated.parallel([
          Animated.sequence([
            Animated.timing(scale, {
              toValue: 0.972,
              duration: 70,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.spring(scale, {
              toValue: 1,
              friction: 6,
              tension: 240,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
          Animated.sequence([
            Animated.timing(shakeX, {
              toValue: -6,
              duration: 50,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(shakeX, {
              toValue: 5,
              duration: 55,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(shakeX, {
              toValue: -3,
              duration: 50,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.spring(shakeX, {
              toValue: 0,
              friction: 6,
              tension: 260,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ]),
        ]).start();
      }
    }, [entityId, status, scale, tilt, shakeX]);

    const rotate = tilt.interpolate({
      inputRange: [-1, 1],
      outputRange: ['-1.4deg', '1.4deg'],
    });

    return (
      <Animated.View
        style={[
          style,
          {
            transform: [{ translateX: shakeX }, { scale }, { rotate }],
          },
        ]}
      >
        <CardFoilSheen
          enabled={sheenState.key > 0}
          replayKey={sheenState.key}
          tintColor={sheenState.color}
        />
        <FloatingScoreChip
          triggerKey={chipPopup.key}
          label={chipPopup.label}
          color={chipPopup.color}
          tiltDeg={chipPopup.tiltDeg}
        />
        {children}
      </Animated.View>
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
    zIndex: 12,
  },
  sparkDot: {
    position: 'absolute',
    width: 4.5,
    height: 4.5,
    borderRadius: 2.5,
  },
  sparkDiamond: {
    position: 'absolute',
    width: 5,
    height: 5,
    borderRadius: 1,
  },
  floatingChip: {
    position: 'absolute',
    top: -10,
    right: 12,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    borderWidth: 1.5,
    zIndex: 25,
    elevation: 6,
  },
  floatingChipText: {
    fontSize: 11,
    fontWeight: '900',
    letterSpacing: 0.35,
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
  sheenBeamWrap: {
    position: 'absolute',
    top: -45,
    bottom: -45,
    width: 78,
    flexDirection: 'row',
    alignItems: 'stretch',
    justifyContent: 'center',
  },
  sheenBeamWide: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    right: 0,
  },
  sheenBeamCore: {
    width: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.72)',
  },
  flameWrap: {
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  flameCore: {
    position: 'absolute',
    opacity: 0.85,
  },
  flameEmber: {
    position: 'absolute',
    top: 1,
  },
});
