import { useCallback, useEffect, useRef, useState } from 'react';
import { Animated, Easing, Platform } from 'react-native';
import type { ArtistStatus } from '../types';
import { triggerInteractionFeedback } from '../utils/feedback';
import { useIdolChargeHost } from './IdolChargeContext';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const CHARGE_DEADZONE_MS = 140;
const CHARGE_RAMP_MS = 860;
const TOTAL_HOLD_MS = CHARGE_DEADZONE_MS + CHARGE_RAMP_MS; // ~1.0s

/**
 * Tactile hold-to-inflate interaction for upgrading an artist to ⭐ `idol`:
 * - Normal taps (< 140ms) never start charging or flicker.
 * - Holding for ~1s delegates the full-width golden sweep + inflate/wobble to
 *   the nearest `IdolChargeSurface` (so it stays visible outside the user's thumb),
 *   falling back to animating the button itself when rendered standalone.
 */
export function useIdolChargePress(
  status: ArtistStatus,
  onActivateIdol: () => void
) {
  const chargeHost = useIdolChargeHost();
  const chargeHostRef = useRef(chargeHost);
  chargeHostRef.current = chargeHost;

  const chargeScale = useRef(new Animated.Value(1)).current;
  const chargeProgress = useRef(new Animated.Value(0)).current;
  const chargeWobble = useRef(new Animated.Value(0)).current;
  const [isCharging, setIsCharging] = useState(false);

  const deadzoneTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const completeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tick1TimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const tick2TimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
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
    if (tick1TimerRef.current) {
      clearTimeout(tick1TimerRef.current);
      tick1TimerRef.current = null;
    }
    if (tick2TimerRef.current) {
      clearTimeout(tick2TimerRef.current);
      tick2TimerRef.current = null;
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
      if (chargeHostRef.current) {
        chargeHostRef.current.cancelCharge();
        return;
      }
      chargeScale.stopAnimation();
      chargeProgress.stopAnimation();
      chargeWobble.stopAnimation();
      chargeWobble.setValue(0);
      if (springBack) {
        Animated.parallel([
          Animated.spring(chargeScale, {
            toValue: 1,
            friction: 5,
            tension: 260,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeProgress, {
            toValue: 0,
            duration: 140,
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
      if (chargeStartedRef.current) {
        chargeHostRef.current?.cancelCharge();
      }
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

      if (chargeHostRef.current) {
        chargeHostRef.current.startCharge(CHARGE_RAMP_MS);
        return;
      }

      Animated.parallel([
        Animated.timing(chargeScale, {
          toValue: 1.24,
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
            duration: 55,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeWobble, {
            toValue: -1,
            duration: 110,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
          Animated.timing(chargeWobble, {
            toValue: 0,
            duration: 55,
            useNativeDriver: USE_NATIVE_DRIVER,
          }),
        ])
      );
      wobbleLoopRef.current.start();
    }, CHARGE_DEADZONE_MS);

    tick1TimerRef.current = setTimeout(() => {
      tick1TimerRef.current = null;
      triggerInteractionFeedback('idol_charge');
    }, CHARGE_DEADZONE_MS + 240);

    tick2TimerRef.current = setTimeout(() => {
      tick2TimerRef.current = null;
      triggerInteractionFeedback('idol_charge');
    }, CHARGE_DEADZONE_MS + 560);

    completeTimerRef.current = setTimeout(() => {
      clearTimers();
      longPressCompletedRef.current = true;
      chargeStartedRef.current = false;
      setIsCharging(false);
      onActivateIdolRef.current();

      if (chargeHostRef.current) {
        chargeHostRef.current.completeCharge();
        return;
      }

      chargeWobble.stopAnimation();
      chargeWobble.setValue(0);
      chargeScale.stopAnimation();
      Animated.sequence([
        Animated.timing(chargeScale, {
          toValue: 1.34,
          duration: 75,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.spring(chargeScale, {
          toValue: 1,
          friction: 4.5,
          tension: 240,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]).start();
      Animated.timing(chargeProgress, {
        toValue: 0,
        duration: 180,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    }, TOTAL_HOLD_MS);
  }, [status, clearTimers, chargeScale, chargeProgress, chargeWobble]);

  const handlePressOut = useCallback(() => {
    const completed = longPressCompletedRef.current;
    const hadStartedCharging = chargeStartedRef.current;
    chargeStartedRef.current = false;
    clearTimers();
    if (completed) {
      // Auto-reset if the user dragged off the button so onPress never fires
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
    outputRange: ['-3.2deg', '3.2deg'],
  });

  return {
    isCharging,
    hasChargeHost: Boolean(chargeHost),
    chargeScale,
    chargeProgress,
    chargeRotate,
    handlePressIn,
    handlePressOut,
    consumeLongPress,
  };
}
