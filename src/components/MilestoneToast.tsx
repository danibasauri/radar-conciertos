import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, RADIUS, SPACING } from '../theme';
import { useMilestoneBanner } from '../utils/feedback';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

/**
 * Discreet floating top pill for streaks (x5, x10) and Radar level-ups.
 * Renders null when idle (0 views, 0 GPU overhead).
 */
export const MilestoneToast: React.FC = () => {
  const banner = useMilestoneBanner();
  const insets = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!banner) return;
    anim.stopAnimation();
    anim.setValue(0);

    const sequence = Animated.sequence([
      Animated.spring(anim, {
        toValue: 1,
        friction: 7,
        tension: 140,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.delay(1_800),
      Animated.timing(anim, {
        toValue: 0,
        duration: 240,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    sequence.start();

    return () => {
      sequence.stop();
    };
  }, [banner, anim]);

  if (!banner) return null;

  const accentColor =
    banner.tone === 'love'
      ? COLORS.love
      : banner.tone === 'going'
      ? COLORS.going
      : COLORS.accent;
  const iconName: keyof typeof Ionicons.glyphMap =
    banner.tone === 'love'
      ? 'sparkles'
      : banner.tone === 'going'
      ? 'checkmark-circle'
      : 'flame';

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-18, 0],
  });

  return (
    <View
      pointerEvents="none"
      style={[styles.host, { top: insets.top + SPACING.sm }]}
    >
      <Animated.View
        style={[
          styles.pill,
          {
            borderColor: accentColor,
            opacity: anim,
            transform: [{ translateY }],
          },
        ]}
      >
        <Ionicons name={iconName} size={15} color={accentColor} />
        <View style={styles.textCol}>
          <Text style={styles.title} numberOfLines={1}>
            {banner.title}
          </Text>
          {banner.subtitle && (
            <Text style={styles.subtitle} numberOfLines={1}>
              {banner.subtitle}
            </Text>
          )}
        </View>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    alignItems: 'center',
    zIndex: 999,
  },
  pill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(20, 24, 36, 0.96)',
    borderWidth: 1,
    maxWidth: '92%',
  },
  textCol: {
    flexShrink: 1,
  },
  title: {
    fontSize: 12.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  subtitle: {
    fontSize: 10.5,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
});
