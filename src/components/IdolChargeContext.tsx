import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { COLORS, RADIUS } from '../theme';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export interface IdolChargeHostController {
  startCharge: (durationMs: number) => void;
  completeCharge: () => void;
  cancelCharge: () => void;
}

const IdolChargeContext = createContext<IdolChargeHostController | null>(null);

export function useIdolChargeHost(): IdolChargeHostController | null {
  return useContext(IdolChargeContext);
}

interface IdolChargeSurfaceProps {
  style?: StyleProp<ViewStyle>;
  borderRadius?: number;
  /** Stronger inflate/tilt for compact single rows; gentler for tall cards. */
  intensity?: 'row' | 'card';
  children: React.ReactNode;
}

/**
 * Host container that displays the 1-second ⭐ Ídolo long-press charge animation
 * across the entire card/row (so it stays fully visible outside the user's thumb):
 * - Golden sweep emerging from the right (under the thumb) across the full width
 * - Subtle golden border glow + elastic inflate & wobble
 * - Zero idle views & zero GPU overhead when not charging
 */
export const IdolChargeSurface: React.FC<IdolChargeSurfaceProps> = React.memo(
  ({ style, borderRadius = RADIUS.md, intensity = 'card', children }) => {
    const [overlayMounted, setOverlayMounted] = useState(false);
    const [measuredWidth, setMeasuredWidth] = useState(320);
    const widthRef = useRef(320);

    const chargeProgress = useRef(new Animated.Value(0)).current;
    const chargeScale = useRef(new Animated.Value(1)).current;
    const chargeWobble = useRef(new Animated.Value(0)).current;
    const wobbleLoopRef = useRef<Animated.CompositeAnimation | null>(null);
    const mountedRef = useRef(true);

    useEffect(() => {
      mountedRef.current = true;
      return () => {
        mountedRef.current = false;
        wobbleLoopRef.current?.stop();
        chargeProgress.stopAnimation();
        chargeScale.stopAnimation();
        chargeWobble.stopAnimation();
      };
    }, [chargeProgress, chargeScale, chargeWobble]);

    const handleLayout = useCallback((e: LayoutChangeEvent) => {
      const w = e.nativeEvent.layout.width;
      if (w > 0) {
        widthRef.current = w;
      }
    }, []);

    const targetScale = intensity === 'row' ? 1.022 : 1.016;
    const popScale = intensity === 'row' ? 1.036 : 1.028;
    const maxDeg = intensity === 'row' ? 0.85 : 0.65;

    const startCharge = useCallback(
      (durationMs: number) => {
        wobbleLoopRef.current?.stop();
        wobbleLoopRef.current = null;
        chargeProgress.stopAnimation();
        chargeScale.stopAnimation();
        chargeWobble.stopAnimation();
        chargeProgress.setValue(0);
        chargeWobble.setValue(0);

        const nextW = Math.max(120, Math.round(widthRef.current || 320));
        setMeasuredWidth(nextW);
        setOverlayMounted(true);

        Animated.parallel([
          Animated.timing(chargeProgress, {
            toValue: 1,
            duration: durationMs,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeScale, {
            toValue: targetScale,
            duration: durationMs,
            easing: Easing.out(Easing.quad),
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]).start();

        wobbleLoopRef.current = Animated.loop(
          Animated.sequence([
            Animated.timing(chargeWobble, {
              toValue: 1,
              duration: 70,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(chargeWobble, {
              toValue: -1,
              duration: 140,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
            Animated.timing(chargeWobble, {
              toValue: 0,
              duration: 70,
              useNativeDriver: USE_NATIVE_DRIVER,
            }),
          ])
        );
        wobbleLoopRef.current.start();
      },
      [chargeProgress, chargeScale, chargeWobble, targetScale]
    );

    const completeCharge = useCallback(() => {
      wobbleLoopRef.current?.stop();
      wobbleLoopRef.current = null;
      chargeWobble.stopAnimation();
      chargeWobble.setValue(0);
      chargeScale.stopAnimation();

      Animated.sequence([
        Animated.timing(chargeScale, {
          toValue: popScale,
          duration: 75,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(chargeScale, {
          toValue: 1,
          friction: 5,
          tension: 250,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();

      Animated.timing(chargeProgress, {
        toValue: 0,
        duration: 240,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start(({ finished }) => {
        if (finished && mountedRef.current) {
          setOverlayMounted(false);
        }
      });
    }, [chargeProgress, chargeScale, chargeWobble, popScale]);

    const cancelCharge = useCallback(() => {
      wobbleLoopRef.current?.stop();
      wobbleLoopRef.current = null;
      chargeWobble.stopAnimation();
      chargeWobble.setValue(0);
      chargeScale.stopAnimation();
      chargeProgress.stopAnimation();

      Animated.parallel([
        Animated.spring(chargeScale, {
          toValue: 1,
          friction: 5.5,
          tension: 260,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(chargeProgress, {
          toValue: 0,
          duration: 160,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start(({ finished }) => {
        if (finished && mountedRef.current) {
          setOverlayMounted(false);
        }
      });
    }, [chargeProgress, chargeScale, chargeWobble]);

    const controller = useMemo<IdolChargeHostController>(
      () => ({ startCharge, completeCharge, cancelCharge }),
      [startCharge, completeCharge, cancelCharge]
    );

    const rotate = chargeWobble.interpolate({
      inputRange: [-1, 1],
      outputRange: [`-${maxDeg}deg`, `${maxDeg}deg`],
    });

    const FEATHER_WIDTH = 56;
    const sweepTranslateX = chargeProgress.interpolate({
      inputRange: [0, 1],
      outputRange: [measuredWidth, -FEATHER_WIDTH],
    });
    const sweepOpacity = chargeProgress.interpolate({
      inputRange: [0, 0.12, 1],
      outputRange: [0, 0.72, 1],
    });
    const ambientOpacity = chargeProgress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 0.08],
    });
    const progressBarTranslateX = chargeProgress.interpolate({
      inputRange: [0, 1],
      outputRange: [measuredWidth, 0],
    });
    const glowBorderOpacity = chargeProgress.interpolate({
      inputRange: [0, 0.15, 1],
      outputRange: [0, 0.42, 0.78],
    });

    return (
      <IdolChargeContext.Provider value={controller}>
        <Animated.View
          onLayout={handleLayout}
          style={[
            style,
            { transform: [{ scale: chargeScale }, { rotate }] },
          ]}
        >
          {overlayMounted && (
            <View
              pointerEvents="none"
              style={[styles.clipLayer, { borderRadius }]}
            >
              {/* Suave velo cálido ambiental */}
              <Animated.View
                style={[styles.ambientWash, { opacity: ambientOpacity }]}
              />
              {/* Aura dorada difuminada (5 bandas progresivas sin corte duro) */}
              <Animated.View
                style={[
                  styles.sweepGroup,
                  {
                    width: measuredWidth + FEATHER_WIDTH,
                    opacity: sweepOpacity,
                    transform: [{ translateX: sweepTranslateX }],
                  },
                ]}
              >
                <View style={[styles.featherBand, styles.feather1]} />
                <View style={[styles.featherBand, styles.feather2]} />
                <View style={[styles.featherBand, styles.feather3]} />
                <View style={[styles.featherBand, styles.feather4]} />
                <View style={styles.sweepBody} />
              </Animated.View>
              {/* Línea fina de progreso dorado en el borde inferior */}
              <Animated.View
                style={[
                  styles.bottomProgressBar,
                  {
                    transform: [{ translateX: progressBarTranslateX }],
                  },
                ]}
              />
              {/* Brillo suave en el contorno */}
              <Animated.View
                style={[
                  styles.borderGlow,
                  {
                    borderRadius,
                    opacity: glowBorderOpacity,
                  },
                ]}
              />
            </View>
          )}
          {children}
        </Animated.View>
      </IdolChargeContext.Provider>
    );
  }
);

const styles = StyleSheet.create({
  clipLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    overflow: 'hidden',
    zIndex: 0,
  },
  ambientWash: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: COLORS.idol,
  },
  sweepGroup: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    flexDirection: 'row',
  },
  featherBand: {
    width: 14,
    height: '100%',
  },
  feather1: {
    backgroundColor: 'rgba(255, 184, 48, 0.025)',
  },
  feather2: {
    backgroundColor: 'rgba(255, 184, 48, 0.055)',
  },
  feather3: {
    backgroundColor: 'rgba(255, 184, 48, 0.09)',
  },
  feather4: {
    backgroundColor: 'rgba(255, 184, 48, 0.125)',
  },
  sweepBody: {
    flex: 1,
    backgroundColor: 'rgba(255, 184, 48, 0.155)',
  },
  bottomProgressBar: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2.5,
    backgroundColor: COLORS.idol,
  },
  borderGlow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    borderWidth: 1,
    borderColor: COLORS.idol,
  },
});
