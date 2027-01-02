import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import type { ArtistStatus } from '../types';
import { triggerInteractionFeedback } from '../utils/feedback';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const CHARGE_DEADZONE_MS = 110;
const CHARGE_RAMP_MS = 310;
export const IDOL_HOLD_DURATION_MS = CHARGE_DEADZONE_MS + CHARGE_RAMP_MS; // 420ms

/**
 * Tactile 420ms hold-to-upgrade interaction for marking an artist as +3 Ídolo (crown):
 * - Quick taps (< 110ms) never start charging or flicker.
 * - Holding for 420ms fills a crisp button-local progress ring/bar + subtle wobble
 *   + rhythmic haptic ticks, culminating in an elastic Balatro spring pop.
 */
export function useIdolChargePress(
  status: ArtistStatus,
  onActivateIdol: () => void
) {
  const chargeScale = useRef(new Animated.Value(1)).current;
  const chargeProgress = useRef(new Animated.Value(0)).current;
  const chargeWobble = useRef(new Animated.Value(0)).current;
  const [isCharging, setIsCharging] = useState(false);

  const deadzoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const wobbleLoopRef = useRef<Animated.CompositeAnimation | null>(null);
  const longPressCompletedRef = useRef(false);
  const chargeStartedRef = useRef(false);
  const clearCompletedTimerRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const onActivateIdolRef = useRef(onActivateIdol);
  onActivateIdolRef.current = onActivateIdol;

  const clearTimers = useCallback(() => {
    if (deadzoneTimerRef.current) {
      clearTimeout(deadzoneTimerRef.current);
      deadzoneTimerRef.current = null;
    }
    if (completeTimerRef.current) {
      clearTimeout(completeTimerRef.current);
      completeTimerRef.current = null;
    }
    if (tickTimerRef.current) {
      clearTimeout(tickTimerRef.current);
      tickTimerRef.current = null;
    }
    if (clearCompletedTimerRef.current !== null) {
      clearTimeout(clearCompletedTimerRef.current);
      clearCompletedTimerRef.current = null;
    }
    if (wobbleLoopRef.current) {
      wobbleLoopRef.current.stop();
      wobbleLoopRef.current = null;
    }
  }, []);

  const resetVisuals = useCallback(
    (springBack = true) => {
      setIsCharging(false);
      chargeScale.stopAnimation();
      chargeProgress.stopAnimation();
      chargeWobble.stopAnimation();
      chargeWobble.setValue(0);
      if (springBack) {
        Animated.parallel([
          Animated.spring(chargeScale, {
            toValue: 1,
            friction: 5,
            tension: 280,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeProgress, {
            toValue: 0,
            duration: 110,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ]).start();
      } else {
        chargeScale.setValue(1);
        chargeProgress.setValue(0);
      }
    },
    [chargeScale, chargeProgress, chargeWobble]
  );

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  const handlePressIn = useCallback(() => {
    longPressCompletedRef.current = false;
    chargeStartedRef.current = false;
    if (status === 'idol') return;

    clearTimers();

    deadzoneTimerRef.current = setTimeout(() => {
      deadzoneTimerRef.current = null;
      chargeStartedRef.current = true;
      setIsCharging(true);
      triggerInteractionFeedback('idol_charge');

      chargeProgress.setValue(0);
      Animated.parallel([
        Animated.timing(chargeScale, {
          toValue: 1.18,
          duration: CHARGE_RAMP_MS,
          easing: Easing.out(Easing.quad),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(chargeProgress, {
          toValue: 1,
          duration: CHARGE_RAMP_MS,
          easing: Easing.linear,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();

      wobbleLoopRef.current = Animated.loop(
        Animated.sequence([
          Animated.timing(chargeWobble, {
            toValue: 1,
            duration: 45,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeWobble, {
            toValue: -1,
            duration: 90,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeWobble, {
            toValue: 0,
            duration: 45,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ])
      );
      wobbleLoopRef.current.start();
    }, CHARGE_DEADZONE_MS);

    tickTimerRef.current = setTimeout(() => {
      tickTimerRef.current = null;
      triggerInteractionFeedback('idol_charge');
    }, CHARGE_DEADZONE_MS + Math.round(CHARGE_RAMP_MS * 0.55));

    completeTimerRef.current = setTimeout(() => {
      clearTimers();
      longPressCompletedRef.current = true;
      chargeStartedRef.current = false;
      setIsCharging(false);
      onActivateIdolRef.current();

      chargeWobble.stopAnimation();
      chargeWobble.setValue(0);
      chargeScale.stopAnimation();
      Animated.sequence([
        Animated.timing(chargeScale, {
          toValue: 1.32,
          duration: 65,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(chargeScale, {
          toValue: 1,
          friction: 4.4,
          tension: 280,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();
      Animated.timing(chargeProgress, {
        toValue: 0,
        duration: 150,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    }, IDOL_HOLD_DURATION_MS);
  }, [status, clearTimers, chargeScale, chargeProgress, chargeWobble]);

  const handlePressOut = useCallback(() => {
    const completed = longPressCompletedRef.current;
    const hadStartedCharging = chargeStartedRef.current;
    chargeStartedRef.current = false;
    clearTimers();
    if (completed) {
      clearCompletedTimerRef.current = setTimeout(() => {
        clearCompletedTimerRef.current = null;
        longPressCompletedRef.current = false;
      }, 120);
      return;
    }
    if (hadStartedCharging) {
      resetVisuals(true);
    }
  }, [clearTimers, resetVisuals]);

  const consumeLongPress = useCallback((): boolean => {
    if (longPressCompletedRef.current) {
      longPressCompletedRef.current = false;
      return true;
    }
    return false;
  }, []);

  const chargeRotate = chargeWobble.interpolate({
    inputRange: [-1, 1],
    outputRange: ['-3.5deg', '3.5deg'],
  });

  return {
    isCharging,
    hasChargeHost: false,
    chargeScale,
    chargeProgress,
    chargeRotate,
    handlePressIn,
    handlePressOut,
    consumeLongPress,
  };
}
