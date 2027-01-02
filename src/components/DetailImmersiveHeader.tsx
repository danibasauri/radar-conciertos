import { Ionicons } from '@expo/vector-icons';
import {
  Image,
  type ImageContentPosition,
  type ImageLoadEventData,
} from 'expo-image';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { COLORS, FONT_FAMILIES, LAYOUT, RADIUS, TABULAR_NUMS } from '../theme';

const GRID_STEP = 24;
const MAJOR_GRID_EVERY = 3;
const FREQUENCY_BAR_COUNT = 34;
const RADAR_RINGS: ReadonlyArray<{ diameter: number; opacity: number }> = [
  { diameter: 66, opacity: 0.28 },
  { diameter: 124, opacity: 0.2 },
  { diameter: 184, opacity: 0.14 },
  { diameter: 248, opacity: 0.095 },
  { diameter: 314, opacity: 0.06 },
];

/** Photos narrower than this (tall vertical posters) or wider than `EXTREME_WIDE_RATIO` (ultra-wide banners) use centered `contain` over a subtle darkened blur aura to avoid cutting off poster titles or side logos. */
const EXTREME_TALL_RATIO = 0.85;
const EXTREME_WIDE_RATIO = 2.15;

export function getDetailHeroHeight(topInset: number): number {
  return Math.max(LAYOUT.heroHeight, topInset + 204);
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

interface FrequencyBarSpec {
  heightRatio: number;
  opacity: number;
}

function buildDeterministicFrequencyBars(
  seedInput: string
): FrequencyBarSpec[] {
  const seed = hashSeed(seedInput.trim().toLowerCase() || 'radar');
  const phase1 = (seed % 17) * 0.4;
  const phase2 = ((seed >> 4) % 13) * 0.6;
  const bars: FrequencyBarSpec[] = [];
  for (let i = 0; i < FREQUENCY_BAR_COUNT; i += 1) {
    const t = i / (FREQUENCY_BAR_COUNT - 1);
    const envelope = Math.sin(t * Math.PI) * 0.65 + 0.35;
    const wave1 = Math.sin(t * 9.5 + phase1) * 0.5 + 0.5;
    const wave2 = Math.cos(t * 21.0 + phase2) * 0.5 + 0.5;
    const raw = envelope * (0.22 + 0.48 * wave1 + 0.3 * wave2);
    const heightRatio = Math.min(0.96, Math.max(0.16, 0.16 + raw * 0.8));
    const opacity = raw > 0.72 ? 0.34 : 0.11 + raw * 0.17;
    bars.push({ heightRatio, opacity });
  }
  return bars;
}

export interface DetailFloatingTopBarProps {
  onBack?: () => void;
  rightSlot?: React.ReactNode;
  /** Animated scroll offset; fades in a crisp `#060608` header backdrop & compact title once scrolled past the hero. */
  scrollY?: Animated.Value;
  /** Compact uppercase title shown in the bar after scrolling past the hero. */
  scrolledTitle?: string;
}

/**
 * Fixed floating top chrome shared by `EventDetail`, `ArtistDetail`, and `VenueDetail`
 * while their unified `252px` hero scrolls underneath.
 */
export const DetailFloatingTopBar: React.FC<DetailFloatingTopBarProps> = ({
  onBack,
  rightSlot,
  scrollY,
  scrolledTitle,
}) => {
  const insets = useSafeAreaInsets();
  const topBarOffset = insets.top + 8;
  const barHeight = topBarOffset + 34 + 10;
  const heroHeight = getDetailHeroHeight(insets.top);

  const revealStart = Math.max(24, heroHeight - barHeight - 28);
  const revealEnd = Math.max(revealStart + 24, heroHeight - barHeight + 8);

  const barOpacity = useMemo(
    () =>
      scrollY
        ? scrollY.interpolate({
            inputRange: [revealStart, revealEnd],
            outputRange: [0, 1],
            extrapolate: 'clamp',
          })
        : null,
    [scrollY, revealStart, revealEnd]
  );

  return (
    <View
      pointerEvents="box-none"
      style={[styles.floatingBarRoot, { height: barHeight }]}
    >
      {barOpacity && (
        <Animated.View
          pointerEvents="none"
          style={[styles.floatingBarBackdrop, { opacity: barOpacity }]}
        />
      )}

      <View
        pointerEvents="box-none"
        style={[styles.heroTopOverlay, { top: topBarOffset }]}
      >
        {onBack ? (
          <Pressable
            onPress={onBack}
            hitSlop={10}
            style={({ pressed }) => [
              styles.backBtnFloating,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Volver"
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={COLORS.textPrimary}
            />
          </Pressable>
        ) : (
          <View />
        )}

        {scrolledTitle && barOpacity ? (
          <Animated.Text
            style={[styles.floatingBarTitle, { opacity: barOpacity }]}
            numberOfLines={1}
          >
            {scrolledTitle}
          </Animated.Text>
        ) : (
          <View style={styles.floatingBarSpacer} />
        )}

        {rightSlot ? (
          <View style={styles.rightCluster}>{rightSlot}</View>
        ) : null}
      </View>
    </View>
  );
};

export interface DetailImmersiveHeaderProps {
  onBack?: () => void;
  /**
   * Hero rendering mode:
   * - `photo`: Unified `252px` full-bleed hero (with Option A monochrome geometric fallback if no image)
   * - `blueprint`: Unified `252px` OLED-calibrated two-tier technical grid hero for venues
   * - `compact`: Compact safe-area bar (used by non-hero screens)
   */
  variant?: 'photo' | 'blueprint' | 'compact';
  /** Photo URL for full-bleed `photo` hero behind status bar & floating controls */
  imageUrl?: string | null;
  /** Focal alignment for standard landscape photos (e.g. `'center'`) */
  imagePosition?: ImageContentPosition;
  /** Initial aspect hint before `onLoad` fires (`'square'` avoids cropping faces on 1:1 artist photos) */
  imageAspectHint?: 'square' | 'landscape';
  onImageError?: () => void;
  /** Geometric fallback pattern when a `photo` hero has no image: `'event'` (radar rings) or `'artist'` (acoustic pulse) */
  fallbackVariant?: 'event' | 'artist';
  /** Deterministic seed (artist name or event id) shaping the fallback geometry uniquely per entity */
  fallbackSeed?: string;
  /** Optional subtle editorial monogram/tag rendered when a `photo` hero has no image */
  fallbackTag?: string;
  /** Optional custom content inside the `blueprint` hero (coordinates, capacity, usual genres) */
  blueprintContent?: React.ReactNode;
  /** Compact top-bar title (used in `compact` variant) */
  title?: string;
  /** Optional subtle badge next to compact `title` (e.g. "PRUEBAS") */
  titleBadge?: string;
  /** Right-side floating controls (share, affinity badge, favorite button, etc.) */
  rightSlot?: React.ReactNode;
  /** Set true when `DetailFloatingTopBar` renders the pinned top controls above a scrolling hero. */
  hideTopControls?: boolean;
}

/**
 * Unified editorial hero canvas for all 3 detail screens (`EventDetail`, `ArtistDetail`, `VenueDetail`):
 * - Exact same `252px` architectural height (`Math.max(LAYOUT.heroHeight, insets.top + 204)`)
 *   for photos, fallbacks, and venue blueprints (`~3:2` editorial frame on mobile).
 * - Standard `1:1`, `4:3`, `3:2`, and `16:9` photos fill edge-to-edge cleanly with `cover`
 *   and upper focal alignment for portraits/squares.
 * - Extreme vertical posters (`< 0.85`) and ultra-wide panoramic banners (`> 2.15`) switch
 *   to centered `contain` over a darkened blurred aura so no poster typography or logos are cut off.
 */
export const DetailImmersiveHeader: React.FC<DetailImmersiveHeaderProps> = ({
  onBack,
  variant,
  imageUrl,
  imagePosition = 'center',
  imageAspectHint,
  onImageError,
  fallbackVariant = 'event',
  fallbackSeed,
  fallbackTag,
  blueprintContent,
  title,
  titleBadge,
  rightSlot,
  hideTopControls = false,
}) => {
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const [loadedRatio, setLoadedRatio] = useState<number | null>(null);

  useEffect(() => {
    setLoadedRatio(null);
  }, [imageUrl]);

  const handleImageLoad = useCallback((event: ImageLoadEventData) => {
    const w = event.source?.width;
    const h = event.source?.height;
    if (typeof w === 'number' && typeof h === 'number' && w > 0 && h > 0) {
      setLoadedRatio(w / h);
    }
  }, []);

  const resolvedVariant: 'photo' | 'blueprint' | 'compact' =
    variant ?? (imageUrl ? 'photo' : 'compact');

  const heroHeight = getDetailHeroHeight(insets.top);
  const topBarOffset = insets.top + 8;
  const openCanvasTop = topBarOffset + 42;
  const openCanvasHeight = Math.max(88, heroHeight - openCanvasTop);
  const radarCenterY = Math.round(openCanvasTop + openCanvasHeight * 0.48);
  const waveBandTop = openCanvasTop + 8;
  const waveBandBottom = 38;
  const waveBandHeight = Math.max(
    56,
    heroHeight - waveBandTop - waveBandBottom
  );
  const waveCenterY = Math.round(waveBandTop + waveBandHeight / 2);

  const isExtremeAspect = Boolean(
    resolvedVariant === 'photo' &&
      imageUrl &&
      loadedRatio !== null &&
      (loadedRatio < EXTREME_TALL_RATIO || loadedRatio > EXTREME_WIDE_RATIO)
  );
  const isPortraitOrSquare =
    loadedRatio !== null
      ? loadedRatio < 1.25
      : imageAspectHint === 'square' ||
        (imageAspectHint === undefined && fallbackVariant === 'artist');
  const resolvedCoverPosition: ImageContentPosition = isPortraitOrSquare
    ? { top: '22%' }
    : imagePosition;

  const gridLines = useMemo(() => {
    if (resolvedVariant !== 'blueprint') {
      return {
        verticals: [] as Array<{ pos: number; major: boolean }>,
        horizontals: [] as Array<{ pos: number; major: boolean }>,
        crosses: [] as Array<{ x: number; y: number }>,
      };
    }
    const vCount = Math.ceil(screenWidth / GRID_STEP);
    const hCount = Math.ceil(heroHeight / GRID_STEP);
    const verticals: Array<{ pos: number; major: boolean }> = [];
    const horizontals: Array<{ pos: number; major: boolean }> = [];
    const majorXs: number[] = [];
    const majorYs: number[] = [];
    for (let i = 1; i < vCount; i += 1) {
      const pos = i * GRID_STEP;
      const major = i % MAJOR_GRID_EVERY === 0;
      verticals.push({ pos, major });
      if (major) majorXs.push(pos);
    }
    for (let i = 1; i < hCount; i += 1) {
      const pos = i * GRID_STEP;
      const major = i % MAJOR_GRID_EVERY === 0;
      horizontals.push({ pos, major });
      if (major && pos >= openCanvasTop) majorYs.push(pos);
    }
    const crosses: Array<{ x: number; y: number }> = [];
    for (const x of majorXs) {
      for (const y of majorYs) {
        crosses.push({ x, y });
      }
    }
    return { verticals, horizontals, crosses };
  }, [resolvedVariant, screenWidth, heroHeight, openCanvasTop]);

  const frequencyBars = useMemo(() => {
    if (resolvedVariant !== 'photo' || imageUrl || fallbackVariant !== 'artist') {
      return [];
    }
    return buildDeterministicFrequencyBars(fallbackSeed ?? fallbackTag ?? '');
  }, [resolvedVariant, imageUrl, fallbackVariant, fallbackSeed, fallbackTag]);

  const radarSweepDeg = useMemo(() => {
    const h = hashSeed(fallbackSeed ?? fallbackTag ?? 'event');
    return 20 + (h % 19);
  }, [fallbackSeed, fallbackTag]);

  if (resolvedVariant === 'photo' || resolvedVariant === 'blueprint') {
    const isBlueprint = resolvedVariant === 'blueprint';
    const blueprintArcTop = Math.round(openCanvasTop + openCanvasHeight * 0.5 - 80);

    return (
      <View
        style={[
          styles.heroContainer,
          isBlueprint ? styles.blueprintBg : styles.photoBg,
          { height: heroHeight },
        ]}
      >
        {isBlueprint ? (
          <>
            {/* OLED-calibrated two-tier Blueprint grid (24px minor + 72px major + intersection crosshairs + right arcs) */}
            <View pointerEvents="none" style={StyleSheet.absoluteFill}>
              <View style={styles.blueprintRadialGlow} />
              {gridLines.verticals.map((line) => (
                <View
                  key={`v-${line.pos}`}
                  style={[
                    styles.gridVLine,
                    line.major && styles.gridLineMajor,
                    { left: line.pos },
                  ]}
                />
              ))}
              {gridLines.horizontals.map((line) => (
                <View
                  key={`h-${line.pos}`}
                  style={[
                    styles.gridHLine,
                    line.major && styles.gridLineMajor,
                    { top: line.pos },
                  ]}
                />
              ))}
              {gridLines.crosses.map((pt) => (
                <React.Fragment key={`x-${pt.x}-${pt.y}`}>
                  <View
                    style={[
                      styles.gridCrossH,
                      { left: pt.x - 4, top: pt.y },
                    ]}
                  />
                  <View
                    style={[
                      styles.gridCrossV,
                      { left: pt.x, top: pt.y - 4 },
                    ]}
                  />
                </React.Fragment>
              ))}
              {/* Subtle architectural concentric arcs on the right */}
              <View
                style={[
                  styles.blueprintArcOuter,
                  { top: blueprintArcTop },
                ]}
              />
              <View
                style={[
                  styles.blueprintArcInner,
                  { top: blueprintArcTop + 28 },
                ]}
              />
              {/* Crisp OLED corner registration brackets */}
              <View style={[styles.cornerTickH, { top: openCanvasTop, left: 14 }]} />
              <View style={[styles.cornerTickV, { top: openCanvasTop, left: 14 }]} />
              <View style={[styles.cornerTickH, { top: openCanvasTop, right: 14 }]} />
              <View style={[styles.cornerTickV, { top: openCanvasTop, right: 14 }]} />
            </View>

            {/* Technical specs block inside Blueprint hero */}
            {blueprintContent && (
              <View
                style={[
                  styles.blueprintBody,
                  { paddingTop: topBarOffset + 44 },
                ]}
              >
                {blueprintContent}
              </View>
            )}
          </>
        ) : imageUrl && isExtremeAspect ? (
          /* Extreme vertical poster (< 0.85) or ultra-wide panoramic banner (> 2.15):
             full uncropped image (`contain`) over a subtle darkened blur aura. */
          <>
            <Image
              source={{ uri: imageUrl }}
              style={styles.ambientBackdropImage}
              contentFit="cover"
              blurRadius={28}
              cachePolicy="memory-disk"
              transition={150}
            />
            <View pointerEvents="none" style={styles.ambientBackdropVeil} />

            <View
              pointerEvents="none"
              style={[
                styles.containedImageWrap,
                loadedRatio !== null &&
                  loadedRatio > EXTREME_WIDE_RATIO && {
                    paddingTop: topBarOffset + 28,
                    paddingBottom: 22,
                  },
              ]}
            >
              <Image
                source={{ uri: imageUrl }}
                style={styles.heroFullPhoto}
                contentFit="contain"
                contentPosition="center"
                cachePolicy="memory-disk"
                transition={150}
                onLoad={handleImageLoad}
                onError={onImageError}
              />
            </View>

            <View
              pointerEvents="none"
              style={[styles.heroPhotoTopScrim, { height: insets.top + 60 }]}
            />
            <View pointerEvents="none" style={styles.heroPhotoBottomFade} />
            <View pointerEvents="none" style={styles.heroBottomSeam} />
          </>
        ) : imageUrl ? (
          /* Standard editorial full-bleed cover (`1:1`, `4:3`, `3:2`, `16:9`) */
          <>
            <Image
              source={{ uri: imageUrl }}
              style={styles.heroFullPhoto}
              contentFit="cover"
              contentPosition={resolvedCoverPosition}
              cachePolicy="memory-disk"
              transition={150}
              onLoad={handleImageLoad}
              onError={onImageError}
            />
            <View
              pointerEvents="none"
              style={[styles.heroPhotoTopScrim, { height: insets.top + 60 }]}
            />
            <View pointerEvents="none" style={styles.heroPhotoBottomFade} />
            <View pointerEvents="none" style={styles.heroBottomSeam} />
          </>
        ) : fallbackVariant === 'artist' ? (
          /* Option A — Artist fallback: deterministic acoustic frequency fingerprint */
          <View pointerEvents="none" style={styles.photoFallbackCanvas}>
            <View style={styles.artistFallbackGlow} />
            <View style={[styles.artistWaveAxis, { top: waveCenterY }]} />
            <View
              style={[
                styles.artistWaveRow,
                { top: waveBandTop, height: waveBandHeight },
              ]}
            >
              {frequencyBars.map((bar, idx) => (
                <View key={`fb-${idx}`} style={styles.artistWaveSlot}>
                  <View
                    style={[
                      styles.artistWaveBar,
                      {
                        height: Math.max(
                          12,
                          Math.round(bar.heightRatio * waveBandHeight)
                        ),
                        backgroundColor: `rgba(255, 255, 255, ${bar.opacity.toFixed(
                          3
                        )})`,
                      },
                    ]}
                  />
                </View>
              ))}
            </View>
            <View style={[styles.fallbackTickH, { top: openCanvasTop, left: 14 }]} />
            <View style={[styles.fallbackTickV, { top: openCanvasTop, left: 14 }]} />
            <View style={[styles.fallbackTickH, { top: openCanvasTop, right: 14 }]} />
            <View style={[styles.fallbackTickV, { top: openCanvasTop, right: 14 }]} />
            {fallbackTag ? (
              <View style={styles.fallbackTagRow}>
                <Text style={styles.photoFallbackTag} numberOfLines={1}>
                  {fallbackTag.toUpperCase()}
                </Text>
              </View>
            ) : null}
          </View>
        ) : (
          /* Option A — Event fallback: concentric radar rings + crosshair axes + sweep line */
          <View pointerEvents="none" style={styles.photoFallbackCanvas}>
            <View style={styles.eventFallbackGlow} />
            <View style={[styles.radarAxisH, { top: radarCenterY }]} />
            <View style={styles.radarAxisV} />
            {RADAR_RINGS.map((ring) => (
              <View
                key={`ring-${ring.diameter}`}
                style={[
                  styles.radarRing,
                  {
                    width: ring.diameter,
                    height: ring.diameter,
                    borderRadius: ring.diameter / 2,
                    right: 64 - ring.diameter / 2,
                    top: radarCenterY - ring.diameter / 2,
                    borderColor: `rgba(255, 255, 255, ${ring.opacity})`,
                  },
                ]}
              />
            ))}
            <View
              style={[
                styles.radarSweepPivot,
                {
                  top: radarCenterY,
                  transform: [{ rotate: `${radarSweepDeg}deg` }],
                },
              ]}
            >
              <View style={styles.radarSweepBeam} />
            </View>
            <View style={[styles.radarOriginRing, { top: radarCenterY - 4.5 }]}>
              <View style={styles.radarOriginCore} />
            </View>
            <View style={[styles.fallbackTickH, { top: openCanvasTop, left: 14 }]} />
            <View style={[styles.fallbackTickV, { top: openCanvasTop, left: 14 }]} />
            <View style={[styles.fallbackTickH, { top: openCanvasTop, right: 14 }]} />
            <View style={[styles.fallbackTickV, { top: openCanvasTop, right: 14 }]} />
            {fallbackTag ? (
              <View style={styles.fallbackTagRow}>
                <View style={styles.fallbackSignalDot} />
                <Text style={styles.photoFallbackTag} numberOfLines={1}>
                  {fallbackTag.toUpperCase()}
                </Text>
              </View>
            ) : null}
          </View>
        )}

        {/* Inline floating top controls (omitted when pinned via `DetailFloatingTopBar`) */}
        {!hideTopControls && (
          <View
            pointerEvents="box-none"
            style={[styles.heroTopOverlay, { top: topBarOffset }]}
          >
            {onBack ? (
              <Pressable
                onPress={onBack}
                hitSlop={10}
                style={({ pressed }) => [
                  styles.backBtnFloating,
                  pressed && styles.pressed,
                ]}
                accessibilityRole="button"
                accessibilityLabel="Volver"
              >
                <Ionicons
                  name="chevron-back"
                  size={20}
                  color={COLORS.textPrimary}
                />
              </Pressable>
            ) : (
              <View />
            )}

            {rightSlot ? (
              <View style={styles.rightCluster}>{rightSlot}</View>
            ) : null}
          </View>
        )}
      </View>
    );
  }

  return (
    <View style={[styles.compactBar, { paddingTop: insets.top + 8 }]}>
      <View style={styles.compactLeft}>
        {onBack ? (
          <Pressable
            onPress={onBack}
            hitSlop={10}
            style={({ pressed }) => [
              styles.backBtnCompact,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Volver"
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={COLORS.textPrimary}
            />
          </Pressable>
        ) : null}

        {title ? (
          <View style={styles.titleWrap}>
            <Text style={styles.compactTitle} numberOfLines={1}>
              {title}
            </Text>
            {titleBadge ? (
              <View style={styles.titleBadge}>
                <Text style={styles.titleBadgeText}>{titleBadge}</Text>
              </View>
            ) : null}
          </View>
        ) : null}
      </View>

      {rightSlot ? <View style={styles.rightCluster}>{rightSlot}</View> : null}
    </View>
  );
};

const styles = StyleSheet.create({
  floatingBarRoot: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 20,
  },
  floatingBarBackdrop: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: COLORS.background,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  floatingBarTitle: {
    flex: 1,
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 18,
    lineHeight: 21,
    letterSpacing: 0.5,
    color: COLORS.textPrimary,
    marginHorizontal: 4,
  },
  floatingBarSpacer: {
    flex: 1,
  },
  heroContainer: {
    width: '100%',
    overflow: 'hidden',
    position: 'relative',
  },
  photoBg: {
    backgroundColor: '#0A0A0E',
  },
  blueprintBg: {
    backgroundColor: '#0A0A0E',
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  heroFullPhoto: {
    width: '100%',
    height: '100%',
  },
  ambientBackdropImage: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    opacity: 0.28,
    transform: [{ scale: 1.16 }],
  },
  ambientBackdropVeil: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    backgroundColor: 'rgba(6, 6, 8, 0.52)',
  },
  containedImageWrap: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 2,
  },
  heroPhotoTopScrim: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    zIndex: 3,
    experimental_backgroundImage:
      'linear-gradient(to bottom, rgba(6, 6, 8, 0.62) 0%, rgba(6, 6, 8, 0.24) 55%, rgba(6, 6, 8, 0) 100%)',
  },
  heroPhotoBottomFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 84,
    zIndex: 3,
    experimental_backgroundImage:
      'linear-gradient(to bottom, rgba(6, 6, 8, 0) 0%, rgba(6, 6, 8, 0.48) 54%, #060608 100%)',
  },
  heroBottomSeam: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 2,
    backgroundColor: COLORS.background,
    zIndex: 4,
  },
  photoFallbackCanvas: {
    flex: 1,
    backgroundColor: '#0A0A0E',
    justifyContent: 'flex-end',
    paddingHorizontal: 16,
    paddingBottom: 16,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    overflow: 'hidden',
  },
  eventFallbackGlow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    experimental_backgroundImage:
      'radial-gradient(circle at 84% 56%, rgba(255, 255, 255, 0.09) 0%, rgba(10, 10, 14, 0) 62%)',
  },
  artistFallbackGlow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    experimental_backgroundImage:
      'radial-gradient(ellipse at 50% 54%, rgba(255, 255, 255, 0.08) 0%, rgba(10, 10, 14, 0) 68%)',
  },
  blueprintRadialGlow: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    experimental_backgroundImage:
      'radial-gradient(circle at 86% 58%, rgba(255, 255, 255, 0.065) 0%, rgba(10, 10, 14, 0) 60%)',
  },
  radarAxisH: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
  },
  radarAxisV: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    right: 64,
    width: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.10)',
  },
  radarRing: {
    position: 'absolute',
    borderWidth: 1,
  },
  radarSweepPivot: {
    position: 'absolute',
    right: 64 - 152,
    width: 304,
    height: 1,
    flexDirection: 'row',
  },
  radarSweepBeam: {
    width: 152,
    height: 1,
    experimental_backgroundImage:
      'linear-gradient(to left, rgba(255, 255, 255, 0.30) 0%, rgba(255, 255, 255, 0) 100%)',
  },
  radarOriginRing: {
    position: 'absolute',
    right: 64 - 4.5,
    width: 9,
    height: 9,
    borderRadius: 4.5,
    borderWidth: 1.5,
    borderColor: 'rgba(255, 255, 255, 0.62)',
    backgroundColor: '#0A0A0E',
    alignItems: 'center',
    justifyContent: 'center',
  },
  radarOriginCore: {
    width: 3,
    height: 3,
    borderRadius: 1.5,
    backgroundColor: 'rgba(255, 255, 255, 0.85)',
  },
  artistWaveAxis: {
    position: 'absolute',
    left: 16,
    right: 16,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.13)',
  },
  artistWaveRow: {
    position: 'absolute',
    left: 16,
    right: 16,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  artistWaveSlot: {
    flex: 1,
    height: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  artistWaveBar: {
    width: 2,
    borderRadius: 1,
  },
  fallbackTagRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  fallbackSignalDot: {
    width: 5,
    height: 5,
    borderRadius: RADIUS.dot,
    backgroundColor: 'rgba(255, 255, 255, 0.65)',
  },
  photoFallbackTag: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12,
    lineHeight: 15,
    letterSpacing: 2.2,
    color: 'rgba(255, 255, 255, 0.72)',
    ...TABULAR_NUMS,
  },
  fallbackTickH: {
    position: 'absolute',
    width: 11,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
  },
  fallbackTickV: {
    position: 'absolute',
    width: 1,
    height: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.36)',
  },
  gridVLine: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    width: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
  },
  gridHLine: {
    position: 'absolute',
    left: 0,
    right: 0,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.065)',
  },
  gridLineMajor: {
    backgroundColor: 'rgba(255, 255, 255, 0.14)',
  },
  gridCrossH: {
    position: 'absolute',
    width: 9,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  gridCrossV: {
    position: 'absolute',
    width: 1,
    height: 9,
    backgroundColor: 'rgba(255, 255, 255, 0.28)',
  },
  blueprintArcOuter: {
    position: 'absolute',
    right: -42,
    width: 160,
    height: 160,
    borderRadius: 80,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.14)',
  },
  blueprintArcInner: {
    position: 'absolute',
    right: -14,
    width: 104,
    height: 104,
    borderRadius: 52,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.20)',
  },
  cornerTickH: {
    position: 'absolute',
    width: 11,
    height: 1,
    backgroundColor: 'rgba(255, 255, 255, 0.42)',
  },
  cornerTickV: {
    position: 'absolute',
    width: 1,
    height: 11,
    backgroundColor: 'rgba(255, 255, 255, 0.42)',
  },
  blueprintBody: {
    flex: 1,
    justifyContent: 'flex-end',
    paddingHorizontal: 16,
    paddingBottom: 16,
    zIndex: 2,
  },
  heroTopOverlay: {
    position: 'absolute',
    left: 12,
    right: 12,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    zIndex: 6,
  },
  backBtnFloating: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(6, 6, 8, 0.74)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  compactBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingBottom: 6,
    gap: 10,
    backgroundColor: COLORS.background,
  },
  compactLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  backBtnCompact: {
    width: 34,
    height: 34,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  titleWrap: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minWidth: 0,
  },
  compactTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 19,
    lineHeight: 22,
    letterSpacing: 0.6,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  titleBadge: {
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
  },
  titleBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10,
    color: COLORS.textPrimary,
    letterSpacing: 0.7,
  },
  rightCluster: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    flexShrink: 0,
  },
  pressed: {
    opacity: 0.72,
  },
});
