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
import { useAffinityPalette } from '../state/paletteState';
import {
  COLORS,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  type ThermalLevel,
  type ThermalTierSpec,
} from '../theme';
import type { ArtistStatus } from '../types';
import {
  dismissMilestoneBanner,
  useMilestoneBanner,
  type MilestoneBannerEvent,
} from '../utils/feedback';
import { SignalBarsIcon } from './SignalBarsIcon';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

interface MilestoneToastProps {
  /** Set true when mounted inside a React Native `<Modal>` so toasts render above modal windows. */
  insideModal?: boolean;
}

function resolveToneSpec(
  tone: MilestoneBannerEvent['tone'],
  isLarge: boolean,
  thermal: Record<ThermalLevel, ThermalTierSpec>
): {
  accentColor: string;
  borderColor: string;
  signalStatus?: ArtistStatus;
  iconName?: keyof typeof Ionicons.glyphMap;
} {
  switch (tone) {
    case 'idol':
      return {
        accentColor: thermal.peak.solid,
        borderColor: COLORS.borderStrong,
        signalStatus: 'idol',
      };
    case 'love':
      return {
        accentColor: thermal.hot.solid,
        borderColor: COLORS.borderStrong,
        signalStatus: 'love',
      };
    case 'like':
      return {
        accentColor: thermal.warm.solid,
        borderColor: COLORS.borderStrong,
        signalStatus: 'like',
      };
    case 'muted':
      return {
        accentColor: COLORS.discardFeedback,
        borderColor: COLORS.borderStrong,
        signalStatus: 'muted',
      };
    case 'going':
      return {
        accentColor: COLORS.accent,
        borderColor: COLORS.borderStrong,
        iconName: 'checkmark-sharp',
      };
    case 'accent':
    default:
      return {
        accentColor: COLORS.accent,
        borderColor: COLORS.borderStrong,
        iconName: isLarge ? 'radio-outline' : 'musical-notes-outline',
      };
  }
}

/**
 * Industrial floating top toast for progressive actions (compact) and Radar
 * trait / level unlocks (large card: #15151B, 1px hairline border, Barlow Condensed).
 * Renders null when idle (0 views, 0 GPU overhead).
 */
export const MilestoneToast: React.FC<MilestoneToastProps> = ({
  insideModal = false,
}) => {
  const tunerModalVisible = useTunerModalVisible();
  const { thermal } = useAffinityPalette();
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
        friction: 8,
        tension: 140,
        useNativeDriver: USE_NATIVE_DRIVER,
      }),
      Animated.delay(holdMs),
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
  }, [banner, suppressedByModal, anim]);

  if (!banner || suppressedByModal) return null;

  const isLarge = banner.size === 'large';
  const { accentColor, borderColor, signalStatus, iconName } = resolveToneSpec(
    banner.tone,
    isLarge,
    thermal
  );

  const translateY = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [-22, 0],
  });
  const scale = anim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.97, 1],
  });

  const iconSize = isLarge ? 19 : 15;

  return (
    <View
      pointerEvents="box-none"
      style={[styles.host, { top: insets.top + SPACING.sm }]}
    >
      <Animated.View
        style={[
          isLarge ? styles.cardLarge : styles.pillCompact,
          {
            borderColor,
            opacity: anim,
            transform: [{ translateY }, { scale }],
          },
        ]}
      >
        <View
          style={[styles.leftAccentBar, { backgroundColor: accentColor }]}
        />
        <Pressable
          onPress={dismissMilestoneBanner}
          style={isLarge ? styles.cardLargeInner : styles.pillCompactInner}
          accessibilityRole="button"
          accessibilityLabel={banner.title}
        >
          <View
            style={[
              isLarge ? styles.iconBoxLarge : styles.iconBoxCompact,
            ]}
          >
            {signalStatus ? (
              <SignalBarsIcon status={signalStatus} size="sm" />
            ) : (
              <Ionicons
                name={iconName ?? 'radio-outline'}
                size={iconSize}
                color={accentColor}
              />
            )}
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
    flexDirection: 'row',
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    maxWidth: '96%',
    overflow: 'hidden',
    elevation: 10,
  },
  pillCompactInner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexShrink: 1,
  },
  cardLarge: {
    flexDirection: 'row',
    width: '100%',
    maxWidth: 440,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    overflow: 'hidden',
    elevation: 12,
  },
  cardLargeInner: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 13,
  },
  leftAccentBar: {
    width: LAYOUT.thermalBarWidth,
  },
  iconBoxCompact: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  iconBoxLarge: {
    width: 36,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 1,
    flexShrink: 0,
  },
  textColLarge: {
    flex: 1,
    gap: 2,
  },
  textColCompact: {
    flexShrink: 1,
    gap: 1,
  },
  badgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 1.0,
    textTransform: 'uppercase',
    ...TABULAR_NUMS,
  },
  titleCompact: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: 0.35,
    color: COLORS.textPrimary,
  },
  titleLarge: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 19,
    lineHeight: 22,
    letterSpacing: 0.35,
    color: COLORS.textPrimary,
  },
  subtitleCompact: {
    fontSize: 12,
    lineHeight: 16.5,
    color: COLORS.textSecondary,
  },
  subtitleLarge: {
    fontSize: 12.5,
    lineHeight: 17.5,
    color: COLORS.textSecondary,
    marginTop: 2,
  },
});
