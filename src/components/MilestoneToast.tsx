import { Ionicons } from '@expo/vector-icons';
import React, { useEffect, useRef } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useTunerModalVisible } from '../state/AppStateContext';
import { COLORS, RADIUS, SPACING } from '../theme';
import {
  dismissMilestoneBanner,
  useMilestoneBanner,
} from '../utils/feedback';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface MilestoneToastProps {
  /** Set true when mounted inside a React Native `<Modal>` so toasts render above modal windows. */
  insideModal?: boolean;
}

/**
 * Floating top toast for streaks (compact) and Radar trait / level unlocks (large rich card).
 * Renders null when idle (0 views, 0 GPU overhead).
 */
export const MilestoneToast: React.FC<MilestoneToastProps> = ({
  insideModal = false,
}) => {
  const tunerModalVisible = useTunerModalVisible();
  const banner = useMilestoneBanner();
  const insets = useSafeAreaInsets();
  const anim = useRef(new Animated.Value(0)).current;
  const suppressedByModal = !insideModal && tunerModalVisible;

  useEffect(() => {
    if (!banner || suppressedByModal) return;
    anim.stopAnimation();
    anim.setValue(0);

    const isLarge = banner.size === 'large';
    const holdMs = banner.durationMs
      ? Math.max(1_200, banner.durationMs - 400)
      : isLarge
      ? 4_200
      : 2_200;

    const sequence = Animated.sequence([
      Animated.spring(anim, {
        toValue: 1,
        friction: 7,
        tension: 120,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.delay(holdMs),
      Animated.timing(anim, {
        toValue: 0,
        duration: 280,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
    ]);
    sequence.start();

    return () => {
      sequence.stop();
    };
  }, [banner, suppressedByModal, anim]);

  if (!banner || suppressedByModal) return null;

  const isLarge = banner.size === 'large';
  const accentColor =
    banner.tone === 'idol'
      ? COLORS.idol
      : banner.tone === 'love'
      ? COLORS.love
      : banner.tone === 'going'
      ? COLORS.going
      : COLORS.accent;
  const softAccentBg =
    banner.tone === 'idol'
      ? COLORS.idolSoft
      : banner.tone === 'love'
      ? COLORS.loveSoft
      : banner.tone === 'going'
      ? COLORS.goingSoft
      : COLORS.accentSoft;
  const iconName: keyof typeof Ionicons.glyphMap =
    banner.tone === 'idol'
      ? 'star'
      : banner.tone === 'love'
      ? 'sparkles'
      : banner.tone === 'going'
      ? 'checkmark-circle'
      : 'flame';

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-26, 0],
  });
  const scale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 1],
  });

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { top: insets.top + SPACING.sm }]}
    >
      <Animated.View
        style={[
          isLarge ? styles.cardLarge : styles.pillCompact,
          {
            borderColor: accentColor,
            opacity: anim,
            transform: [{ translateY }, { scale }],
          },
        ]}
      >
        <Pressable
          onPress={dismissMilestoneBanner}
          style={isLarge ? styles.cardLargeInner : styles.pillCompactInner}
        >
          <View
            style={[
              isLarge ? styles.iconCircleLarge : styles.iconCircleCompact,
              { backgroundColor: softAccentBg },
            ]}
          >
            <Ionicons
              name={iconName}
              size={isLarge ? 22 : 16}
              color={accentColor}
            />
          </View>

          <View style={isLarge ? styles.textColLarge : styles.textColCompact}>
            {banner.badge && (
              <Text
                style={[styles.badgeText, { color: accentColor }]}
                numberOfLines={1}
              >
                {banner.badge}
              </Text>
            )}
            <Text
              style={isLarge ? styles.titleLarge : styles.titleCompact}
              numberOfLines={isLarge ? 2 : 1}
            >
              {banner.title}
            </Text>
            {banner.subtitle && (
              <Text
                style={isLarge ? styles.subtitleLarge : styles.subtitleCompact}
                numberOfLines={3}
              >
                {banner.subtitle}
              </Text>
            )}
          </View>
        </Pressable>
      </Animated.View>
    </View>
  );
};

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    alignItems: 'center',
    zIndex: 999,
  },
  pillCompact: {
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surfaceFloating,
    borderWidth: 1.5,
    maxWidth: '95%',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.5,
    shadowRadius: 16,
    elevation: 16,
  },
  pillCompactInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  cardLarge: {
    width: '100%',
    maxWidth: 440,
    borderRadius: RADIUS.lg,
    backgroundColor: COLORS.surfaceFloating,
    borderWidth: 1.5,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.55,
    shadowRadius: 20,
    elevation: 18,
  },
  cardLargeInner: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 16,
    paddingVertical: 14,
  },
  iconCircleCompact: {
    width: 30,
    height: 30,
    borderRadius: 15,
    alignItems: 'center',
    justifyContent: 'center',
  },
  iconCircleLarge: {
    width: 42,
    height: 42,
    borderRadius: 21,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  textColLarge: {
    flex: 1,
    gap: 2,
  },
  textColCompact: {
    flexShrink: 1,
    gap: 2,
  },
  badgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    letterSpacing: 0.6,
  },
  titleCompact: {
    fontSize: 13.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  titleLarge: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 20,
  },
  subtitleCompact: {
    fontSize: 11.5,
    color: COLORS.textMuted,
    fontWeight: '500',
  },
  subtitleLarge: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18,
    fontWeight: '500',
    marginTop: 2,
  },
});
