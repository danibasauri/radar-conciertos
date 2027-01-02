import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Animated,
  FlatList,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import { useAffinityPalette } from '../../state/paletteState';
import {
  COLORS,
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../../theme';
import type { Artist, ArtistStatus, TunerSuggestion } from '../../types';
import {
  suppressFirstPlayToast,
  useHasPlayedPreview,
} from '../../utils/feedback';
import { fetchArtistPreviews } from '../../utils/musicPreview';
import type {
  FestivalArtistCandidate,
  OnboardingFestivalSummary,
  OppositeFestivalSuggestion,
} from '../../utils/festivalOnboarding';
import { ArtistPreviewButton } from '../ArtistPreviewControls';
import { FloatingAudioPlayer } from '../FloatingAudioPlayer';
import { BalatroVoteCard, ThermalBarFoil } from '../GamificationEffects';
import {
  RatingControls,
  type ToggleableArtistStatus,
} from '../RatingControls';
import { SignalBarsIcon } from '../SignalBarsIcon';
import { useSignalFaderDragging } from '../SignalFaderOverlay';
import {
  formatSimilarArtistWithStatus,
  getDistinctSimilarArtists,
  type ExpandedArtistContext,
} from './ArtistEventsContext';
import {
  FestivalArtistList,
  FestivalSelectionList,
  getArtistThermalBarColor,
} from './FestivalArtistList';
import {
  resolveLiveArtist,
  tunerSharedStyles,
  type OnboardingStage,
} from './tunerShared';

/** Minimum positive ratings in Step 2 -> unlocks Level 1 (Núcleo sonoro) & guarantees rich Step 5 affinities */
export const ONBOARDING_MIN_POSITIVES = 6;
/** Minimum negative ratings in Step 4 -> unlocks Level 2 (Frontera anti-ruido) & guarantees rich Step 6 noise */
export const ONBOARDING_MIN_DISLIKES = 4;

export interface FestivalOnboardingFlowProps {
  scrollRef: React.RefObject<React.ComponentRef<typeof ScrollView> | null>;
  onboardingStage: OnboardingStage;
  onboardingProgressStep: number;
  festivals: OnboardingFestivalSummary[];
  selectedLikedFestivalIds: string[];
  selectedOppositeFestivalIds: string[];
  onToggleLikedFestival: (festivalId: string) => void;
  onToggleOppositeFestival: (festivalId: string) => void;
  oppositeSuggestions: OppositeFestivalSuggestion[];
  activeFestivalCandidates: FestivalArtistCandidate[];
  hasMoreFestivalArtists: boolean;
  // Step 5 & Step 6 infinite-scroll verification feeds
  finalAffinityItems: TunerSuggestion[];
  hasMoreFinalAffinity: boolean;
  computingFinalAffinity: boolean;
  onLoadMoreFinalAffinity: () => void;
  finalNoiseItems: TunerSuggestion[];
  hasMoreFinalNoise: boolean;
  computingFinalNoise: boolean;
  onLoadMoreFinalNoise: () => void;
  positiveCount: number;
  mutedCount: number;
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  expandedContext: ExpandedArtistContext | null;
  onToggleExpandContext: (next: ExpandedArtistContext | null) => void;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  onStartRateLikedMix: () => void;
  onStartRateOppositeMix: () => void;
  onLoadMoreFestivalArtists: () => void;
  onSetStage: (stage: OnboardingStage) => void;
  onOpenFinalAffinity: () => void;
  onOpenFinalNoise: () => void;
  onFinish: () => void;
}

/**
 * Fixed top signal legend teaching the Vertical Signal Fader gesture & scale:
 * - `positive` (Step 2): hold & slide ↑ (or tap) -> ME VA (+1) · ME FLIPA (+2) · OBSESIÓN (+3)
 * - `negative` (Step 4): hold & slide ↓ (or tap) -> OFF (-1)
 * - `full` (Steps 5 & 6): compact reminder of the full vertical signal scale
 */
const VotingLegendBar: React.FC<{ variant: 'positive' | 'negative' | 'full' }> =
  ({ variant }) => {
    const { thermal } = useAffinityPalette();
    if (variant === 'positive') {
      return (
        <View style={styles.legendBar}>
          <View style={styles.legendGestureRow}>
            <SignalBarsIcon status="neutral" size="sm" />
            <Text style={styles.legendGestureText}>
              Mantén y desliza{' '}
              <Text style={styles.legendGestureStrong}>↑</Text> en las barras (o
              toca)
            </Text>
          </View>
          <View style={styles.legendMainRow}>
            <View style={styles.legendItem}>
              <SignalBarsIcon status="like" size="sm" />
              <Text
                style={[styles.legendLevelLabel, { color: thermal.warm.solid }]}
              >
                ME VA
              </Text>
            </View>
            <Text style={styles.legendDot}>·</Text>
            <View style={styles.legendItem}>
              <SignalBarsIcon status="love" size="sm" />
              <Text
                style={[styles.legendLevelLabel, { color: thermal.hot.solid }]}
              >
                ME FLIPA
              </Text>
            </View>
            <Text style={styles.legendDot}>·</Text>
            <View style={styles.legendItem}>
              <SignalBarsIcon status="idol" size="sm" />
              <Text
                style={[styles.legendLevelLabel, { color: thermal.peak.solid }]}
              >
                OBSESIÓN
              </Text>
            </View>
          </View>
          <Text style={styles.legendNeutralHint}>
            Salta los que no conozcas o te den igual
          </Text>
        </View>
      );
    }

    if (variant === 'negative') {
      return (
        <View style={styles.legendBar}>
          <View style={styles.legendGestureRow}>
            <SignalBarsIcon status="neutral" size="sm" />
            <Text style={styles.legendGestureText}>
              Mantén y desliza{' '}
              <Text
                style={[
                  styles.legendGestureStrong,
                  { color: COLORS.discardFeedback },
                ]}
              >
                ↓
              </Text>{' '}
              hasta
            </Text>
            <SignalBarsIcon status="muted" size="sm" />
            <Text style={styles.legendGestureText}>
              en los que no van contigo
            </Text>
          </View>
          <Text style={styles.legendNeutralHint}>
            También puedes tocar las barras · Salta los que no conozcas
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.legendBar}>
        <View style={styles.legendGestureRow}>
          <SignalBarsIcon status="neutral" size="sm" />
          <Text style={styles.legendGestureText}>
            Desliza <Text style={styles.legendGestureStrong}>↑</Text> para subir
            señal ·{' '}
            <Text
              style={[
                styles.legendGestureStrong,
                { color: COLORS.discardFeedback },
              ]}
            >
              ↓
            </Text>{' '}
            para OFF (o toca)
          </Text>
        </View>
        <View style={styles.legendMainRow}>
          <SignalBarsIcon status="muted" size="sm" />
          <Text style={styles.legendDot}>·</Text>
          <View style={styles.legendItem}>
            <SignalBarsIcon status="like" size="sm" />
            <Text
              style={[styles.legendLevelCompact, { color: thermal.warm.solid }]}
            >
              ME VA
            </Text>
          </View>
          <Text style={styles.legendDot}>·</Text>
          <View style={styles.legendItem}>
            <SignalBarsIcon status="love" size="sm" />
            <Text
              style={[styles.legendLevelCompact, { color: thermal.hot.solid }]}
            >
              ME FLIPA
            </Text>
          </View>
          <Text style={styles.legendDot}>·</Text>
          <View style={styles.legendItem}>
            <SignalBarsIcon status="idol" size="sm" />
            <Text
              style={[styles.legendLevelCompact, { color: thermal.peak.solid }]}
            >
              OBSESIÓN
            </Text>
          </View>
        </View>
        <Text style={styles.legendNeutralHint}>
          Si dudas o no te suena, déjalo en NEUTRO
        </Text>
      </View>
    );
  };

interface FinalCheckCardProps {
  item: TunerSuggestion;
  tone: 'positive' | 'negative';
  artistsById: Record<string, Artist>;
  artistIdByNormName: ReadonlyMap<string, string>;
  expandedContext: ExpandedArtistContext | null;
  onToggleExpandContext: (next: ExpandedArtistContext | null) => void;
  onToggleArtist: (artist: Artist, target: ToggleableArtistStatus) => void;
  playButtonAnchorRef?: React.RefObject<React.ComponentRef<typeof View> | null>;
  onPlayButtonLayout?: () => void;
}

const FinalCheckCard: React.FC<FinalCheckCardProps> = ({
  item,
  tone,
  artistsById,
  artistIdByNormName,
  expandedContext,
  onToggleExpandContext,
  onToggleArtist,
  playButtonAnchorRef,
  onPlayButtonLayout,
}) => {
  const { thermal } = useAffinityPalette();
  const live = resolveLiveArtist(artistsById, artistIdByNormName, item.artist);
  const isMuted = live.status === 'muted';
  const barColor = getArtistThermalBarColor(live.status, thermal);
  const [barFoilKey, setBarFoilKey] = useState(0);
  const prevRef = useRef<{ id: string; status: ArtistStatus }>({
    id: live.id,
    status: live.status,
  });

  useEffect(() => {
    const prev = prevRef.current;
    prevRef.current = { id: live.id, status: live.status };
    if (
      prev.id === live.id &&
      live.status === 'idol' &&
      prev.status !== 'idol'
    ) {
      setBarFoilKey((k) => k + 1);
    }
  }, [live.id, live.status]);

  const displayTags = live.tags.length > 0 ? live.tags : item.artist.tags;
  const reasonText =
    tone === 'negative'
      ? item.negativeSignal ?? item.reason
      : item.positiveSignal ?? item.reason;
  const extraSimilar = getDistinctSimilarArtists(
    live.name,
    live.similarArtists,
    reasonText
  );
  const isSimilarExpanded =
    expandedContext?.artistId === live.id &&
    expandedContext.kind === 'similar';

  return (
    <BalatroVoteCard
      entityId={live.id}
      status={live.status}
      style={[styles.finalCard, isMuted && styles.finalCardMuted]}
    >
      <View style={[styles.thermalBar, { backgroundColor: barColor }]}>
        <ThermalBarFoil triggerKey={barFoilKey} />
      </View>

      <View style={styles.finalCardBody}>
        <View style={styles.finalCardTopRow}>
          <View
            ref={playButtonAnchorRef}
            collapsable={false}
            onLayout={onPlayButtonLayout}
          >
            <ArtistPreviewButton artistName={live.name} size="sm" />
          </View>
          <View style={styles.finalCardInfo}>
            <Text style={styles.finalCardName} numberOfLines={1}>
              {live.name}
            </Text>
            {displayTags.length > 0 && (
              <Text style={styles.finalCardTags} numberOfLines={1}>
                {displayTags.slice(0, 3).join(' · ')}
              </Text>
            )}
          </View>
          <RatingControls
            status={live.status}
            onToggle={(target) => onToggleArtist(live, target)}
            artistName={live.name}
            variant="icons"
          />
        </View>

        {(reasonText || extraSimilar.length > 0) && (
          <View style={styles.finalReasonBlock}>
            {reasonText ? (
              <View style={styles.signalRow}>
                <View
                  style={
                    tone === 'negative'
                      ? styles.signalNegativeBadge
                      : styles.signalPositiveBadge
                  }
                >
                  <Text
                    style={
                      tone === 'negative'
                        ? styles.signalNegativeBadgeText
                        : styles.signalPositiveBadgeText
                    }
                  >
                    {tone === 'negative' ? '− EN CONTRA' : '+ A FAVOR'}
                  </Text>
                </View>
                <Text
                  style={
                    tone === 'negative'
                      ? styles.signalNegativeText
                      : styles.signalPositiveText
                  }
                >
                  {reasonText}
                </Text>
              </View>
            ) : null}

            {extraSimilar.length > 0 && (
              <Pressable
                onPress={() =>
                  onToggleExpandContext(
                    isSimilarExpanded
                      ? null
                      : { artistId: live.id, kind: 'similar' }
                  )
                }
                hitSlop={4}
                accessibilityRole="button"
                accessibilityState={{ expanded: isSimilarExpanded }}
                style={({ pressed }) => [
                  styles.moreSimilarToggle,
                  pressed && tunerSharedStyles.pressed,
                ]}
              >
                <Ionicons
                  name="people-outline"
                  size={12}
                  color={COLORS.textMuted}
                />
                <Text style={styles.moreSimilarToggleText}>
                  {isSimilarExpanded
                    ? 'Ocultar relacionados'
                    : extraSimilar.length === 1
                    ? '+1 artista en común'
                    : `+${extraSimilar.length} artistas en común`}
                </Text>
                <Ionicons
                  name={isSimilarExpanded ? 'chevron-up' : 'chevron-down'}
                  size={12}
                  color={COLORS.textMuted}
                />
              </Pressable>
            )}

            {isSimilarExpanded && extraSimilar.length > 0 && (
              <View style={styles.moreSimilarBox}>
                <Text style={styles.moreSimilarText}>
                  {extraSimilar
                    .map((name) =>
                      formatSimilarArtistWithStatus(
                        name,
                        artistsById,
                        artistIdByNormName
                      )
                    )
                    .join(' · ')}
                </Text>
              </View>
            )}
          </View>
        )}
      </View>
    </BalatroVoteCard>
  );
};

export const FestivalOnboardingFlow: React.FC<FestivalOnboardingFlowProps> = ({
  scrollRef,
  onboardingStage,
  onboardingProgressStep,
  festivals,
  selectedLikedFestivalIds,
  selectedOppositeFestivalIds,
  onToggleLikedFestival,
  onToggleOppositeFestival,
  oppositeSuggestions,
  activeFestivalCandidates,
  hasMoreFestivalArtists,
  finalAffinityItems,
  hasMoreFinalAffinity,
  computingFinalAffinity,
  onLoadMoreFinalAffinity,
  finalNoiseItems,
  hasMoreFinalNoise,
  computingFinalNoise,
  onLoadMoreFinalNoise,
  positiveCount,
  mutedCount,
  artistsById,
  artistIdByNormName,
  expandedContext,
  onToggleExpandContext,
  onToggleArtist,
  onStartRateLikedMix,
  onStartRateOppositeMix,
  onLoadMoreFestivalArtists,
  onSetStage,
  onOpenFinalAffinity,
  onOpenFinalNoise,
  onFinish,
}) => {
  const { height: viewportHeight } = useWindowDimensions();
  const isFaderDragging = useSignalFaderDragging();
  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

  const oppositeFestivals = useMemo(
    () => oppositeSuggestions.map((item) => item.festival),
    [oppositeSuggestions]
  );

  const hasPlayedPreview = useHasPlayedPreview();
  const rootRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const spotlightPlayRef = useRef<React.ComponentRef<typeof View> | null>(null);
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const [playOverlayDismissed, setPlayOverlayDismissed] = useState(false);
  const [verifiedPlayTarget, setVerifiedPlayTarget] = useState<{
    artistId: string;
    artistName: string;
  } | null>(null);
  const [spotlightRect, setSpotlightRect] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  // In Step 5, if user hasn't tried Play yet, silently verify one of the first visible
  // affinity artists has real playable tracks so the spotlight points to a working Play button.
  useEffect(() => {
    if (
      onboardingStage !== 'final_affinity' ||
      hasPlayedPreview ||
      playOverlayDismissed ||
      computingFinalAffinity ||
      finalAffinityItems.length === 0 ||
      verifiedPlayTarget !== null
    ) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    void (async () => {
      // Only check the top 3 cards so the spotlighted Play button is visible without scrolling
      for (const item of finalAffinityItems.slice(0, 3)) {
        if (cancelled) return;
        const result = await fetchArtistPreviews(item.artist.name, {
          signal: controller.signal,
          deezerId: item.artist.externalIds?.deezerId,
        });
        if (cancelled) return;
        if (result.tracks.length > 0) {
          setVerifiedPlayTarget({
            artistId: item.artist.id,
            artistName: item.artist.name,
          });
          return;
        }
      }
    })();

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    onboardingStage,
    hasPlayedPreview,
    playOverlayDismissed,
    computingFinalAffinity,
    finalAffinityItems,
    verifiedPlayTarget,
  ]);

  const measureSpotlightTarget = useCallback(() => {
    if (!rootRef.current || !spotlightPlayRef.current) return;
    rootRef.current.measureInWindow((rx, ry, rw, rh) => {
      if (rw <= 0 || rh <= 0) return;
      spotlightPlayRef.current?.measureInWindow((bx, by, bw, bh) => {
        if (bw <= 0 || bh <= 0) return;
        const relX = bx - rx;
        const relY = by - ry;
        if (relY < 0 || relY + bh > rh) return;
        setSpotlightRect({ x: relX, y: relY, width: bw, height: bh });
      });
    });
  }, []);

  useEffect(() => {
    if (
      onboardingStage !== 'final_affinity' ||
      !verifiedPlayTarget ||
      hasPlayedPreview ||
      playOverlayDismissed
    ) {
      setSpotlightRect(null);
      return;
    }
    const timer = setTimeout(measureSpotlightTarget, 80);
    return () => clearTimeout(timer);
  }, [
    onboardingStage,
    verifiedPlayTarget,
    hasPlayedPreview,
    playOverlayDismissed,
    measureSpotlightTarget,
  ]);

  const showPlayOverlay =
    onboardingStage === 'final_affinity' &&
    !hasPlayedPreview &&
    !playOverlayDismissed &&
    verifiedPlayTarget !== null &&
    spotlightRect !== null;

  useEffect(() => {
    if (!showPlayOverlay) return;
    suppressFirstPlayToast();
    const loop = Animated.loop(
      Animated.sequence([
        Animated.timing(pulseAnim, {
          toValue: 1,
          duration: 750,
          useNativeDriver: Platform.OS !== 'web',
        }),
        Animated.timing(pulseAnim, {
          toValue: 0,
          duration: 750,
          useNativeDriver: Platform.OS !== 'web',
        }),
      ])
    );
    loop.start();
    return () => {
      loop.stop();
    };
  }, [showPlayOverlay, pulseAnim]);

  const legendVariant: 'positive' | 'negative' | 'full' | null =
    onboardingStage === 'rate_liked'
      ? 'positive'
      : onboardingStage === 'rate_opposite'
      ? 'negative'
      : onboardingStage === 'final_affinity' || onboardingStage === 'final_noise'
      ? 'full'
      : null;

  const isRatingMix =
    onboardingStage === 'rate_liked' || onboardingStage === 'rate_opposite';

  const canAdvanceFromPickLiked = selectedLikedFestivalIds.length > 0;
  const remainingLikes = Math.max(0, ONBOARDING_MIN_POSITIVES - positiveCount);
  const canAdvanceFromLiked = remainingLikes === 0;

  const canAdvanceFromPickOpposite = selectedOppositeFestivalIds.length > 0;
  const remainingDislikes = Math.max(0, ONBOARDING_MIN_DISLIKES - mutedCount);
  const canAdvanceFromOpposite = remainingDislikes === 0;

  const keyExtractor = useCallback(
    (item: TunerSuggestion) => item.artist.id,
    []
  );

  const renderFinalAffinityItem = useCallback(
    ({ item }: { item: TunerSuggestion }) => {
      const isSpotlightTarget =
        verifiedPlayTarget?.artistId === item.artist.id;
      return (
        <FinalCheckCard
          item={item}
          tone="positive"
          artistsById={artistsById}
          artistIdByNormName={artistIdByNormName}
          expandedContext={expandedContext}
          onToggleExpandContext={onToggleExpandContext}
          onToggleArtist={onToggleArtist}
          playButtonAnchorRef={isSpotlightTarget ? spotlightPlayRef : undefined}
          onPlayButtonLayout={
            isSpotlightTarget ? measureSpotlightTarget : undefined
          }
        />
      );
    },
    [
      artistsById,
      artistIdByNormName,
      expandedContext,
      onToggleExpandContext,
      onToggleArtist,
      verifiedPlayTarget?.artistId,
      measureSpotlightTarget,
    ]
  );

  const renderFinalNoiseItem = useCallback(
    ({ item }: { item: TunerSuggestion }) => (
      <FinalCheckCard
        item={item}
        tone="negative"
        artistsById={artistsById}
        artistIdByNormName={artistIdByNormName}
        expandedContext={expandedContext}
        onToggleExpandContext={onToggleExpandContext}
        onToggleArtist={onToggleArtist}
      />
    ),
    [
      artistsById,
      artistIdByNormName,
      expandedContext,
      onToggleExpandContext,
      onToggleArtist,
    ]
  );

  const holePad = 6;
  const holeSize = spotlightRect
    ? Math.max(spotlightRect.width, spotlightRect.height) + holePad * 2
    : 0;
  const holeLeft = spotlightRect
    ? spotlightRect.x + spotlightRect.width / 2 - holeSize / 2
    : 0;
  const holeTop = spotlightRect
    ? spotlightRect.y + spotlightRect.height / 2 - holeSize / 2
    : 0;
  const ringScale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 1.16],
  });
  const ringOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 0.35],
  });

  return (
    <View ref={rootRef} collapsable={false} style={styles.root}>
      {/* Barra segmentada de 6 tramos: #FFFFFF activos, #1F1F26 pendientes */}
      <View style={styles.progressRow}>
        {[1, 2, 3, 4, 5, 6].map((stepNum) => (
          <View
            key={stepNum}
            style={[
              styles.progressSegment,
              stepNum <= onboardingProgressStep && styles.progressSegmentActive,
            ]}
          />
        ))}
      </View>

      {/* Leyenda fija superior en los pasos de valoración */}
      {legendVariant && <VotingLegendBar variant={legendVariant} />}

      {isRatingMix ? (
        <FestivalArtistList
          listKey={
            onboardingStage === 'rate_opposite'
              ? `mix-opp-${selectedOppositeFestivalIds.join(',')}`
              : `mix-liked-${selectedLikedFestivalIds.join(',')}`
          }
          candidates={activeFestivalCandidates}
          hasMore={hasMoreFestivalArtists}
          variant={
            onboardingStage === 'rate_opposite'
              ? 'onboarding_opposite'
              : 'onboarding_liked'
          }
          artistsById={artistsById}
          artistIdByNormName={artistIdByNormName}
          onToggleArtist={onToggleArtist}
          onLoadMore={onLoadMoreFestivalArtists}
        />
      ) : onboardingStage === 'final_affinity' ? (
        computingFinalAffinity ? (
          <View style={styles.centeredLoading}>
            <ActivityIndicator color={COLORS.accent} size="large" />
            <Text style={tunerSharedStyles.loadingText}>
              Buscando artistas afines a tus gustos…
            </Text>
          </View>
        ) : (
          <FlatList
            key="onboarding-final-affinity"
            style={styles.flexList}
            contentContainerStyle={styles.finalListContent}
            data={finalAffinityItems}
            keyExtractor={keyExtractor}
            renderItem={renderFinalAffinityItem}
            scrollEnabled={!showPlayOverlay && !isFaderDragging}
            ListHeaderComponent={
              <View style={styles.finalStepHeaderWrap}>
                <View style={styles.finalStepHeader}>
                  <Ionicons
                    name="radio-outline"
                    size={16}
                    color={COLORS.accent}
                  />
                  <Text style={styles.finalStepTitle}>
                    CREEMOS QUE TE ENCAJAN
                  </Text>
                </View>
              </View>
            }
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <Text style={styles.emptyCardText}>
                  No quedan más sugerencias afines por ahora. Puedes pasar al
                  siguiente paso.
                </Text>
              </View>
            }
            ListFooterComponent={
              hasMoreFinalAffinity ? (
                <Pressable
                  onPress={onLoadMoreFinalAffinity}
                  style={styles.infiniteFooterRow}
                >
                  <ActivityIndicator size="small" color={COLORS.accent} />
                  <Text style={styles.infiniteFooterText}>
                    Cargando más afines…
                  </Text>
                </Pressable>
              ) : finalAffinityItems.length > 0 ? (
                <View style={styles.infiniteFooterRow}>
                  <Text style={styles.infiniteFooterText}>
                    Has llegado al final · Pulsa Siguiente cuando quieras
                  </Text>
                </View>
              ) : undefined
            }
            onEndReached={() => {
              if (hasMoreFinalAffinity) onLoadMoreFinalAffinity();
            }}
            onEndReachedThreshold={0.45}
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={7}
          />
        )
      ) : onboardingStage === 'final_noise' ? (
        computingFinalNoise ? (
          <View style={styles.centeredLoading}>
            <ActivityIndicator color={COLORS.accent} size="large" />
            <Text style={tunerSharedStyles.loadingText}>
              Detectando qué te sobra en tu Radar…
            </Text>
          </View>
        ) : (
          <FlatList
            key="onboarding-final-noise"
            style={styles.flexList}
            contentContainerStyle={styles.finalListContent}
            data={finalNoiseItems}
            keyExtractor={keyExtractor}
            renderItem={renderFinalNoiseItem}
            scrollEnabled={!isFaderDragging}
            ListHeaderComponent={
              <View style={styles.finalStepHeaderWrap}>
                <View style={styles.finalStepHeader}>
                  <Ionicons
                    name="ban-outline"
                    size={16}
                    color={COLORS.discardFeedback}
                  />
                  <Text style={styles.finalStepTitle}>
                    CREEMOS QUE TE SOBRAN
                  </Text>
                </View>
              </View>
            }
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <Text style={styles.emptyCardText}>
                  No hemos detectado más ruido claro. ¡Pulsa Listo para abrir tu
                  Radar!
                </Text>
              </View>
            }
            ListFooterComponent={
              hasMoreFinalNoise ? (
                <Pressable
                  onPress={onLoadMoreFinalNoise}
                  style={styles.infiniteFooterRow}
                >
                  <ActivityIndicator size="small" color={COLORS.accent} />
                  <Text style={styles.infiniteFooterText}>
                    Cargando más descartes…
                  </Text>
                </Pressable>
              ) : finalNoiseItems.length > 0 ? (
                <View style={styles.infiniteFooterRow}>
                  <Text style={styles.infiniteFooterText}>
                    Has llegado al final · Pulsa Listo cuando quieras
                  </Text>
                </View>
              ) : undefined
            }
            onEndReached={() => {
              if (hasMoreFinalNoise) onLoadMoreFinalNoise();
            }}
            onEndReachedThreshold={0.45}
            initialNumToRender={8}
            maxToRenderPerBatch={8}
            windowSize={7}
          />
        )
      ) : (
        <ScrollView
          ref={scrollRef}
          contentContainerStyle={tunerSharedStyles.scrollContent}
          keyboardShouldPersistTaps="handled"
        >
          {onboardingStage === 'pick_liked' && (
            <>
              <Text style={styles.stepTitle}>
                ¿Qué festivales van contigo?
              </Text>
              <Text style={styles.multiHint}>
                Elige los 2 o 3 que más te representen
              </Text>

              <FestivalSelectionList
                festivals={festivals}
                selectedIds={selectedLikedFestivalIds}
                onToggleFestival={onToggleLikedFestival}
                tone="positive"
              />
            </>
          )}

          {onboardingStage === 'pick_opposite' && (
            <>
              <Text style={styles.stepTitle}>
                ¿Qué festivales NO son para ti?
              </Text>
              <Text style={styles.multiHint}>
                Elige 1 o 2 que choquen con tu rollo
              </Text>

              {oppositeFestivals.length > 0 && (
                <FestivalSelectionList
                  festivals={oppositeFestivals}
                  selectedIds={selectedOppositeFestivalIds}
                  onToggleFestival={onToggleOppositeFestival}
                  tone="opposite"
                />
              )}
            </>
          )}
        </ScrollView>
      )}

      {/* Reproductor flotante + footer contextual con puertas de nivel */}
      <FloatingAudioPlayer insideModal />

      <View style={styles.footerWrap}>
        {onboardingStage === 'rate_liked' && canAdvanceFromLiked && (
          <Text style={styles.keepGoingHint}>
            Base lista · Cuantos más artistas añadas aquí, más fino irá tu Radar
          </Text>
        )}
        {onboardingStage === 'rate_opposite' && canAdvanceFromOpposite && (
          <Text style={styles.keepGoingHint}>
            Filtro activo · Cuantos más descartes aquí, más limpia quedará tu
            agenda
          </Text>
        )}
        {onboardingStage === 'final_affinity' &&
          !computingFinalAffinity &&
          finalAffinityItems.length > 0 && (
            <Text style={styles.keepGoingHint}>
              Desliza todo lo que quieras: cuantos más valores aquí, mejor te
              entenderá el Radar
            </Text>
          )}
        {onboardingStage === 'final_noise' &&
          !computingFinalNoise &&
          finalNoiseItems.length > 0 && (
            <Text style={styles.keepGoingHint}>
              Desliza y afina todo lo que quieras: cuanto más descartes aquí,
              más limpio arrancará tu Radar
            </Text>
          )}

        <View style={styles.footerRow}>
          {onboardingStage === 'pick_liked' && (
            <Pressable
              onPress={onStartRateLikedMix}
              disabled={!canAdvanceFromPickLiked}
              style={({ pressed }) => [
                tunerSharedStyles.primaryBtn,
                !canAdvanceFromPickLiked &&
                  tunerSharedStyles.primaryBtnDisabled,
                canAdvanceFromPickLiked && pressed && tunerSharedStyles.pressed,
              ]}
            >
              <Text
                style={[
                  tunerSharedStyles.primaryBtnText,
                  !canAdvanceFromPickLiked &&
                    tunerSharedStyles.primaryBtnTextDisabled,
                ]}
              >
                {!canAdvanceFromPickLiked
                  ? 'ELIGE AL MENOS 1 FESTIVAL'
                  : selectedLikedFestivalIds.length === 1
                  ? 'VER ARTISTAS (1 FESTIVAL)'
                  : `VER ARTISTAS (${selectedLikedFestivalIds.length} FESTIVALES)`}
              </Text>
              {canAdvanceFromPickLiked && (
                <Ionicons
                  name="arrow-forward"
                  size={16}
                  color={COLORS.onAccent}
                />
              )}
            </Pressable>
          )}

          {onboardingStage === 'rate_liked' && (
            <>
              <Pressable
                onPress={() => {
                  onSetStage('pick_liked');
                  scrollToTop();
                }}
                style={({ pressed }) => [
                  tunerSharedStyles.secondaryBtn,
                  pressed && tunerSharedStyles.pressed,
                ]}
                accessibilityLabel="Cambiar festivales elegidos"
              >
                <Ionicons
                  name="chevron-back"
                  size={15}
                  color={COLORS.textSecondary}
                />
                <Text style={tunerSharedStyles.secondaryBtnText}>FESTIS</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onSetStage('pick_opposite');
                  scrollToTop();
                }}
                disabled={!canAdvanceFromLiked}
                style={({ pressed }) => [
                  tunerSharedStyles.primaryBtn,
                  !canAdvanceFromLiked && tunerSharedStyles.primaryBtnDisabled,
                  canAdvanceFromLiked && pressed && tunerSharedStyles.pressed,
                ]}
              >
                <Text
                  style={[
                    tunerSharedStyles.primaryBtnText,
                    !canAdvanceFromLiked &&
                      tunerSharedStyles.primaryBtnTextDisabled,
                  ]}
                >
                  {canAdvanceFromLiked
                    ? 'SIGUIENTE: FILTRAR RUIDO'
                    : `MARCA ${remainingLikes} MÁS · ${positiveCount}/${ONBOARDING_MIN_POSITIVES}`}
                </Text>
                {canAdvanceFromLiked && (
                  <Ionicons
                    name="arrow-forward"
                    size={16}
                    color={COLORS.onAccent}
                  />
                )}
              </Pressable>
            </>
          )}

          {onboardingStage === 'pick_opposite' && (
            <Pressable
              onPress={onStartRateOppositeMix}
              disabled={!canAdvanceFromPickOpposite}
              style={({ pressed }) => [
                tunerSharedStyles.primaryBtn,
                !canAdvanceFromPickOpposite &&
                  tunerSharedStyles.primaryBtnDisabled,
                canAdvanceFromPickOpposite &&
                  pressed &&
                  tunerSharedStyles.pressed,
              ]}
            >
              <Text
                style={[
                  tunerSharedStyles.primaryBtnText,
                  !canAdvanceFromPickOpposite &&
                    tunerSharedStyles.primaryBtnTextDisabled,
                ]}
              >
                {!canAdvanceFromPickOpposite
                  ? 'ELIGE AL MENOS 1 FESTIVAL'
                  : selectedOppositeFestivalIds.length === 1
                  ? 'FILTRAR ARTISTAS (1 FESTIVAL)'
                  : `FILTRAR ARTISTAS (${selectedOppositeFestivalIds.length} FESTIVALES)`}
              </Text>
              {canAdvanceFromPickOpposite && (
                <Ionicons
                  name="arrow-forward"
                  size={16}
                  color={COLORS.onAccent}
                />
              )}
            </Pressable>
          )}

          {onboardingStage === 'rate_opposite' && (
            <>
              <Pressable
                onPress={() => {
                  onSetStage('pick_opposite');
                  scrollToTop();
                }}
                style={({ pressed }) => [
                  tunerSharedStyles.secondaryBtn,
                  pressed && tunerSharedStyles.pressed,
                ]}
                accessibilityLabel="Cambiar festivales opuestos"
              >
                <Ionicons
                  name="chevron-back"
                  size={15}
                  color={COLORS.textSecondary}
                />
                <Text style={tunerSharedStyles.secondaryBtnText}>FESTIS</Text>
              </Pressable>
              <Pressable
                onPress={onOpenFinalAffinity}
                disabled={!canAdvanceFromOpposite}
                style={({ pressed }) => [
                  tunerSharedStyles.primaryBtn,
                  !canAdvanceFromOpposite &&
                    tunerSharedStyles.primaryBtnDisabled,
                  canAdvanceFromOpposite &&
                    pressed &&
                    tunerSharedStyles.pressed,
                ]}
              >
                <Text
                  style={[
                    tunerSharedStyles.primaryBtnText,
                    !canAdvanceFromOpposite &&
                      tunerSharedStyles.primaryBtnTextDisabled,
                  ]}
                >
                  {canAdvanceFromOpposite
                    ? 'SIGUIENTE: PROBAR TU RADAR'
                    : `MARCA ${remainingDislikes} EN OFF · ${mutedCount}/${ONBOARDING_MIN_DISLIKES}`}
                </Text>
                {canAdvanceFromOpposite && (
                  <Ionicons
                    name="arrow-forward"
                    size={16}
                    color={COLORS.onAccent}
                  />
                )}
              </Pressable>
            </>
          )}

          {onboardingStage === 'final_affinity' && (
            <Pressable
              onPress={onOpenFinalNoise}
              style={({ pressed }) => [
                tunerSharedStyles.primaryBtn,
                pressed && tunerSharedStyles.pressed,
              ]}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                SIGUIENTE: CONFIRMAR DESCARTES
              </Text>
              <Ionicons
                name="arrow-forward"
                size={16}
                color={COLORS.onAccent}
              />
            </Pressable>
          )}

          {onboardingStage === 'final_noise' && (
            <Pressable
              onPress={onFinish}
              style={({ pressed }) => [
                tunerSharedStyles.primaryBtn,
                pressed && tunerSharedStyles.pressed,
              ]}
            >
              <Ionicons
                name="checkmark-sharp"
                size={16}
                color={COLORS.onAccent}
              />
              <Text style={tunerSharedStyles.primaryBtnText}>
                LISTO · ABRIR MI RADAR
              </Text>
            </Pressable>
          )}
        </View>
      </View>

      {/* Spotlight señalando directamente al botón ▶ real del artista verificado */}
      {showPlayOverlay && verifiedPlayTarget && spotlightRect && (
        <View pointerEvents="box-none" style={styles.spotlightRoot}>
          {/* 4 paneles oscuros que dejan el botón ▶ real completamente visible y tocable */}
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[
              styles.scrimPiece,
              { top: 0, left: 0, right: 0, height: Math.max(0, holeTop) },
            ]}
          />
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[
              styles.scrimPiece,
              { top: holeTop + holeSize, left: 0, right: 0, bottom: 0 },
            ]}
          />
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[
              styles.scrimPiece,
              {
                top: holeTop,
                left: 0,
                width: Math.max(0, holeLeft),
                height: holeSize,
              },
            ]}
          />
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[
              styles.scrimPiece,
              {
                top: holeTop,
                left: holeLeft + holeSize,
                right: 0,
                height: holeSize,
              },
            ]}
          />

          {/* Marco pulsante en Stark White alrededor del botón ▶ cuadrado */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.spotlightRing,
              {
                top: holeTop,
                left: holeLeft,
                width: holeSize,
                height: holeSize,
                opacity: ringOpacity,
                transform: [{ scale: ringScale }],
              },
            ]}
          />

          {/* Tooltip industrial con flecha apuntando al botón ▶ */}
          {(() => {
            const flipAbove = holeTop + holeSize + 210 > viewportHeight;
            const tooltipPositionStyle = flipAbove
              ? { bottom: Math.max(12, viewportHeight - holeTop + 12) }
              : { top: holeTop + holeSize + 12 };
            return (
              <View style={[styles.spotlightTooltipWrap, tooltipPositionStyle]}>
                {!flipAbove && (
                  <View
                    style={[
                      styles.spotlightArrow,
                      {
                        left: Math.max(
                          18,
                          holeLeft + holeSize / 2 - SPACING.lg - 6
                        ),
                      },
                    ]}
                  />
                )}
                <View style={styles.playOverlayCard}>
                  <View style={styles.playOverlayHeader}>
                    <View style={styles.playOverlayBadge}>
                      <Ionicons
                        name="headset-outline"
                        size={12}
                        color={COLORS.textPrimary}
                      />
                      <Text style={styles.playOverlayBadgeText}>
                        ESCUCHA RÁPIDA
                      </Text>
                    </View>
                    <Pressable
                      onPress={() => setPlayOverlayDismissed(true)}
                      hitSlop={10}
                      accessibilityLabel="Cerrar sugerencia"
                    >
                      <Ionicons
                        name="close"
                        size={18}
                        color={COLORS.textMuted}
                      />
                    </Pressable>
                  </View>

                  <Text style={styles.playOverlayTitle}>
                    ¿No te suena {verifiedPlayTarget.artistName}?
                  </Text>
                  <Text style={styles.playOverlayBody}>
                    Toca ese botón ▶ para escuchar cómo suena al instante y
                    decidir si te encaja. Lo tienes junto a cada artista en toda
                    la app.
                  </Text>

                  <Pressable
                    onPress={() => setPlayOverlayDismissed(true)}
                    style={({ pressed }) => [
                      styles.spotlightDismissBtn,
                      pressed && tunerSharedStyles.pressed,
                    ]}
                  >
                    <Text style={styles.spotlightDismissText}>ENTENDIDO</Text>
                  </Pressable>
                </View>
              </View>
            );
          })()}
        </View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  progressRow: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  progressSegment: {
    flex: 1,
    height: 3,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.border,
  },
  progressSegmentActive: {
    backgroundColor: COLORS.accent,
  },
  legendBar: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xs,
    paddingVertical: 9,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  legendGestureRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 6,
  },
  legendGestureText: {
    fontSize: 12,
    fontWeight: '600',
    color: COLORS.textPrimary,
  },
  legendGestureStrong: {
    fontWeight: '800',
    color: COLORS.accent,
  },
  legendMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    gap: 7,
  },
  legendNeutralHint: {
    fontSize: 11,
    color: COLORS.textMuted,
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendLevelLabel: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    lineHeight: 16,
    letterSpacing: 0.75,
  },
  legendLevelCompact: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12.5,
    lineHeight: 15,
    letterSpacing: 0.65,
  },
  legendDot: {
    fontSize: 13,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  stepTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 25,
    lineHeight: 28,
    letterSpacing: 0.3,
    color: COLORS.textPrimary,
    marginBottom: 4,
  },
  multiHint: {
    fontSize: 13,
    color: COLORS.textSecondary,
    marginBottom: SPACING.md,
  },
  centeredLoading: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  flexList: {
    flex: 1,
  },
  finalListContent: {
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.xl,
  },
  finalStepHeaderWrap: {
    marginBottom: SPACING.sm,
    gap: 4,
  },
  finalStepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  finalStepTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 18,
    lineHeight: 21,
    letterSpacing: 0.7,
    color: COLORS.textPrimary,
  },
  footerWrap: {
    gap: 7,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  footerRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  keepGoingHint: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
    textAlign: 'center',
    lineHeight: 16,
  },
  spotlightRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 50,
  },
  scrimPiece: {
    position: 'absolute',
    backgroundColor: 'rgba(6, 6, 8, 0.80)',
  },
  spotlightRing: {
    position: 'absolute',
    borderWidth: 2,
    borderColor: COLORS.accent,
    borderRadius: RADIUS.md,
  },
  spotlightTooltipWrap: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
  },
  spotlightArrow: {
    position: 'absolute',
    top: -6,
    width: 12,
    height: 12,
    backgroundColor: COLORS.surfaceElevated,
    borderTopWidth: 1,
    borderLeftWidth: 1,
    borderColor: COLORS.borderStrong,
    transform: [{ rotate: '45deg' }],
    zIndex: 2,
  },
  playOverlayCard: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.md,
    gap: 8,
    elevation: 16,
  },
  playOverlayHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  playOverlayBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
  },
  playOverlayBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11.5,
    lineHeight: 14,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  playOverlayTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 19,
    lineHeight: 22,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  playOverlayBody: {
    fontSize: 13,
    color: COLORS.textSecondary,
    lineHeight: 18.5,
  },
  spotlightDismissBtn: {
    alignSelf: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    marginTop: 2,
  },
  spotlightDismissText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13,
    lineHeight: 16,
    letterSpacing: 0.9,
    color: COLORS.onAccent,
  },
  finalCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginBottom: 8,
    overflow: 'hidden',
  },
  finalCardMuted: {
    opacity: 0.52,
  },
  thermalBar: {
    width: LAYOUT.thermalBarWidth,
  },
  finalCardBody: {
    flex: 1,
    paddingHorizontal: 11,
    paddingVertical: 10,
    gap: 8,
  },
  finalCardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  finalCardInfo: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  finalCardName: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17.5,
    lineHeight: 20,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  finalCardTags: {
    fontSize: 11.5,
    color: COLORS.textSecondary,
  },
  finalReasonBlock: {
    gap: 5,
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 7,
  },
  signalPositiveBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    backgroundColor: 'rgba(255, 255, 255, 0.11)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.28)',
    marginTop: 1,
    flexShrink: 0,
  },
  signalPositiveBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10,
    lineHeight: 12.5,
    letterSpacing: 0.7,
    color: COLORS.textPrimary,
  },
  signalNegativeBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.discardFeedbackSoft,
    borderWidth: 1,
    borderColor: COLORS.discardFeedback,
    marginTop: 1,
    flexShrink: 0,
  },
  signalNegativeBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 10,
    lineHeight: 12.5,
    letterSpacing: 0.7,
    color: COLORS.discardFeedback,
  },
  signalPositiveText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16.5,
    color: COLORS.textPrimary,
  },
  signalNegativeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 16.5,
    color: COLORS.textSecondary,
  },
  moreSimilarToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 1,
  },
  moreSimilarToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  moreSimilarBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 2,
  },
  moreSimilarText: {
    fontSize: 11.5,
    lineHeight: 16.5,
    color: COLORS.textSecondary,
  },
  emptyCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    padding: SPACING.md,
  },
  emptyCardText: {
    fontSize: 13,
    color: COLORS.textSecondary,
    lineHeight: 19,
  },
  infiniteFooterRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 14,
  },
  infiniteFooterText: {
    fontSize: 12,
    color: COLORS.textMuted,
    fontWeight: '600',
  },
});
