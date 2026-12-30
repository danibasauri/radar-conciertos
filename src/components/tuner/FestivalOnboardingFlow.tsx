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
import { COLORS, RADIUS, SPACING } from '../../theme';
import type { Artist, TunerSuggestion } from '../../types';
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
import {
  ArtistQuickActions,
  type ToggleableArtistStatus,
} from '../ArtistQuickActions';
import { FloatingAudioPlayer } from '../FloatingAudioPlayer';
import { BalatroVoteCard } from '../GamificationEffects';
import {
  formatSimilarArtistWithStatus,
  getDistinctSimilarArtists,
  type ExpandedArtistContext,
} from './ArtistEventsContext';
import {
  CompactArtistRow,
  FestivalArtistList,
  FestivalGrid,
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
 * Progressive 1-line voting legend:
 * - `positive` (Step 2): teaches ONLY 1× Like / 2× Love so beginners aren't overwhelmed
 * - `negative` (Step 4): teaches ONLY 👎 Dislike
 * - `full` (Steps 5 & 6): compact reminder of both
 */
const VotingLegendBar: React.FC<{ variant: 'positive' | 'negative' | 'full' }> =
  ({ variant }) => {
    if (variant === 'positive') {
      return (
        <View style={styles.legendBar}>
          <View style={styles.legendMainRow}>
            <View style={styles.legendItem}>
              <Ionicons name="thumbs-up" size={15} color={COLORS.like} />
              <Text style={styles.legendText}>
                <Text style={[styles.legendStrong, { color: COLORS.like }]}>
                  1×
                </Text>{' '}
                = Like
              </Text>
            </View>
            <Text style={styles.legendDot}>·</Text>
            <View style={styles.legendItem}>
              <Ionicons name="thumbs-up" size={15} color={COLORS.love} />
              <Text style={styles.legendText}>
                <Text style={[styles.legendStrong, { color: COLORS.love }]}>
                  2×
                </Text>{' '}
                = ❤️ Love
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
        <View style={[styles.legendBar, styles.legendBarNegative]}>
          <View style={styles.legendMainRow}>
            <View style={styles.legendItem}>
              <Ionicons name="thumbs-down" size={15} color={COLORS.muted} />
              <Text style={styles.legendText}>
                Marca solo los que{' '}
                <Text style={[styles.legendStrong, { color: COLORS.muted }]}>
                  NO
                </Text>{' '}
                van contigo
              </Text>
            </View>
          </View>
          <Text style={styles.legendNeutralHint}>
            Salta el resto o los que no conozcas
          </Text>
        </View>
      );
    }

    return (
      <View style={styles.legendBar}>
        <View style={styles.legendMainRow}>
          <View style={styles.legendItem}>
            <Ionicons name="thumbs-up" size={14} color={COLORS.like} />
            <Text style={styles.legendText}>
              <Text style={[styles.legendStrong, { color: COLORS.like }]}>
                1×
              </Text>{' '}
              Like
            </Text>
          </View>
          <Text style={styles.legendDot}>·</Text>
          <View style={styles.legendItem}>
            <Ionicons name="heart" size={14} color={COLORS.love} />
            <Text style={styles.legendText}>
              <Text style={[styles.legendStrong, { color: COLORS.love }]}>
                2×
              </Text>{' '}
              Love
            </Text>
          </View>
          <Text style={styles.legendDot}>·</Text>
          <View style={styles.legendItem}>
            <Ionicons name="thumbs-down" size={14} color={COLORS.muted} />
            <Text style={styles.legendText}>
              <Text style={[styles.legendStrong, { color: COLORS.muted }]}>
                No
              </Text>{' '}
              me va
            </Text>
          </View>
        </View>
        <Text style={styles.legendNeutralHint}>
          Si dudas o no te suena, puedes dejarlo sin marcar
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
  const live = resolveLiveArtist(artistsById, artistIdByNormName, item.artist);
  const isIdol = live.status === 'idol';
  const isLove = live.status === 'love';
  const isLike = live.status === 'like';
  const isMuted = live.status === 'muted';
  const displayTags =
    live.tags.length > 0 ? live.tags : item.artist.tags;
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
      style={[
        styles.finalCard,
        tone === 'negative' && styles.finalCardNegative,
        isIdol && styles.finalCardIdol,
        isLove && styles.finalCardLove,
        isLike && styles.finalCardLike,
        isMuted && styles.finalCardMuted,
      ]}
    >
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
        <ArtistQuickActions
          status={live.status}
          onToggle={(target) => onToggleArtist(live, target)}
          variant="icons"
        />
      </View>

      {(reasonText || extraSimilar.length > 0) && (
        <View style={styles.finalReasonBlock}>
          {reasonText ? (
            <View style={styles.signalRow}>
              <Ionicons
                name={tone === 'negative' ? 'remove-circle' : 'add-circle'}
                size={14}
                color={tone === 'negative' ? COLORS.muted : COLORS.like}
              />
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
                name="git-network-outline"
                size={12}
                color={COLORS.textSubtle}
              />
              <Text style={styles.moreSimilarToggleText}>
                {isSimilarExpanded
                  ? 'Ocultar similares'
                  : `+${extraSimilar.length} similares en el grafo`}
              </Text>
              <Ionicons
                name={isSimilarExpanded ? 'chevron-up' : 'chevron-down'}
                size={12}
                color={COLORS.textSubtle}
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
  const scrollToTop = () => {
    scrollRef.current?.scrollTo({ y: 0, animated: false });
  };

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

  const oppositeFestivals = useMemo(() => {
    const likedSet = new Set(selectedLikedFestivalIds);
    const suggestedSet = new Set(oppositeSuggestions.map((s) => s.festival.id));
    return festivals.filter(
      (f) => !likedSet.has(f.id) && !suggestedSet.has(f.id)
    );
  }, [festivals, selectedLikedFestivalIds, oppositeSuggestions]);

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

  const remainingLikes = Math.max(0, ONBOARDING_MIN_POSITIVES - positiveCount);
  const canAdvanceFromLiked = remainingLikes === 0;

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

  const holePad = 7;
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
    outputRange: [1, 1.18],
  });
  const ringOpacity = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.95, 0.35],
  });

  // Snapshot of the user's loved/liked artists when entering Step 7 (`pick_idols`)
  // so holding to inflate an artist into ⭐ Ídolo never causes rows to jump mid-interaction.
  const [idolCandidateIds, setIdolCandidateIds] = useState<string[]>([]);
  useEffect(() => {
    if (onboardingStage !== 'pick_idols') return;
    const all = Object.values(artistsById);
    const idolsAndLoves = all
      .filter((a) => a.status === 'idol' || a.status === 'love')
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'idol' ? -1 : 1;
        return a.name.localeCompare(b.name);
      });
    const extras =
      idolsAndLoves.length < 4
        ? all
            .filter((a) => a.status === 'like')
            .sort((a, b) => a.name.localeCompare(b.name))
            .slice(0, 8 - idolsAndLoves.length)
        : [];
    setIdolCandidateIds([...idolsAndLoves, ...extras].slice(0, 24).map((a) => a.id));
  }, [onboardingStage]);

  const idolCandidates = useMemo(
    () =>
      idolCandidateIds
        .map((id) => artistsById[id])
        .filter((a): a is Artist => Boolean(a)),
    [idolCandidateIds, artistsById]
  );

  const selectedIdolCount = useMemo(
    () => idolCandidates.filter((a) => a.status === 'idol').length,
    [idolCandidates]
  );

  return (
    <View ref={rootRef} collapsable={false} style={styles.root}>
      {/* Barra de progreso de 7 pasos */}
      <View style={styles.progressRow}>
        {[1, 2, 3, 4, 5, 6, 7].map((stepNum) => (
          <View
            key={stepNum}
            style={[
              styles.progressSegment,
              stepNum <= onboardingProgressStep && styles.progressSegmentActive,
            ]}
          />
        ))}
      </View>

      {/* Leyenda progresiva fija de 1 línea en los pasos de votación */}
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
            scrollEnabled={!showPlayOverlay}
            ListHeaderComponent={
              <View style={styles.finalStepHeaderWrap}>
                <View style={styles.finalStepHeader}>
                  <Ionicons name="sparkles" size={16} color={COLORS.love} />
                  <Text style={styles.finalStepTitle}>
                    Creemos que te encajan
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
            ListHeaderComponent={
              <View style={styles.finalStepHeaderWrap}>
                <View style={styles.finalStepHeader}>
                  <Ionicons name="ban-outline" size={16} color={COLORS.muted} />
                  <Text style={styles.finalStepTitle}>
                    Creemos que te sobran
                  </Text>
                </View>
              </View>
            }
            ListEmptyComponent={
              <View style={styles.emptyCard}>
                <Text style={styles.emptyCardText}>
                  No hemos detectado más ruido claro. ¡Pulsa Siguiente para elegir tus ⭐ Ídolos!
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
                    Has llegado al final · Pulsa Siguiente para elegir tus ⭐ Ídolos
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

              <FestivalGrid
                festivals={festivals}
                exploredIds={selectedLikedFestivalIds}
                onSelectFestival={onToggleLikedFestival}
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

              {oppositeSuggestions.length > 0 && (
                <View style={styles.oppositeSection}>
                  <Text style={tunerSharedStyles.subSectionLabel}>
                    Sugeridos por contraste
                  </Text>
                  {oppositeSuggestions.map((item) => {
                    const selected = selectedOppositeFestivalIds.includes(
                      item.festival.id
                    );
                    return (
                      <Pressable
                        key={item.festival.id}
                        onPress={() =>
                          onToggleOppositeFestival(item.festival.id)
                        }
                        style={({ pressed }) => [
                          styles.oppositeCard,
                          selected && styles.oppositeCardSelected,
                          pressed && tunerSharedStyles.pressed,
                        ]}
                      >
                        <View style={styles.oppositeCardInfo}>
                          <Text style={styles.oppositeCardTitle}>
                            {item.festival.name}
                          </Text>
                          <Text
                            style={styles.oppositeCardScene}
                            numberOfLines={1}
                          >
                            {item.festival.sceneLabel}
                          </Text>
                        </View>
                        <Ionicons
                          name={
                            selected ? 'checkmark-circle' : 'ellipse-outline'
                          }
                          size={20}
                          color={selected ? COLORS.muted : COLORS.textSubtle}
                        />
                      </Pressable>
                    );
                  })}
                </View>
              )}

              {oppositeFestivals.length > 0 && (
                <>
                  <Text style={tunerSharedStyles.subSectionLabel}>
                    Otros festivales
                  </Text>
                  <FestivalGrid
                    festivals={oppositeFestivals}
                    exploredIds={selectedOppositeFestivalIds}
                    onSelectFestival={onToggleOppositeFestival}
                    tone="opposite"
                  />
                </>
              )}
            </>
          )}

          {onboardingStage === 'pick_idols' && (
            <>
              <Text style={styles.stepTitle}>
                ¿Por alguno cruzarías Europa?
              </Text>
              <Text style={styles.multiHint}>
                Opcional · Resérvalo para ese puñado de artistas de tu vida
              </Text>

              <View style={styles.idolGestureCard}>
                <View style={styles.idolGestureBadge}>
                  <Ionicons name="star" size={14} color={COLORS.idol} />
                  <Text style={styles.idolGestureBadgeText}>
                    NUEVO GESTO · ÍDOLO (+215 PTS)
                  </Text>
                </View>
                <Text style={styles.idolGestureDesc}>
                  <Text style={styles.idolGestureBold}>
                    Mantén pulsado 1 segundo
                  </Text>{' '}
                  el botón ❤️ de tus favoritos hasta que se infle y se vuelva{' '}
                  <Text style={[styles.idolGestureBold, { color: COLORS.idol }]}>
                    ⭐ Ídolo
                  </Text>
                  . Así destacarán incluso cuando toquen solos en Europa.
                </Text>
              </View>

              {idolCandidates.length > 0 ? (
                <View style={tunerSharedStyles.compactList}>
                  {idolCandidates.map((artist) => (
                    <CompactArtistRow
                      key={artist.id}
                      artist={artist}
                      metaLine={
                        artist.tags.length > 0
                          ? artist.tags.slice(0, 3).join(' · ')
                          : 'Mantén pulsado ❤️ para subir a Ídolo'
                      }
                      artistsById={artistsById}
                      artistIdByNormName={artistIdByNormName}
                      onToggleArtist={onToggleArtist}
                    />
                  ))}
                </View>
              ) : (
                <Text style={tunerSharedStyles.sectionDesc}>
                  Cuando marques artistas con ❤️ Me flipa, podrás mantener
                  pulsado el botón en cualquier momento para convertirlos en ⭐
                  Ídolo.
                </Text>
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
            ✨ ¡Base lista! Cuantos más artistas añadas aquí, más fino irá tu
            Radar
          </Text>
        )}
        {onboardingStage === 'rate_opposite' && canAdvanceFromOpposite && (
          <Text style={styles.keepGoingHint}>
            ✨ ¡Filtro activo! Cuantos más descartes aquí, más limpia quedará tu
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
              disabled={selectedLikedFestivalIds.length === 0}
              style={[
                tunerSharedStyles.primaryBtn,
                selectedLikedFestivalIds.length === 0 &&
                  tunerSharedStyles.primaryBtnDisabled,
              ]}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                {selectedLikedFestivalIds.length === 0
                  ? 'Elige al menos 1 festival'
                  : selectedLikedFestivalIds.length === 1
                  ? 'Ver artistas (1 festival) →'
                  : `Ver artistas (${selectedLikedFestivalIds.length} festivales) →`}
              </Text>
            </Pressable>
          )}

          {onboardingStage === 'rate_liked' && (
            <>
              <Pressable
                onPress={() => {
                  onSetStage('pick_liked');
                  scrollToTop();
                }}
                style={tunerSharedStyles.secondaryBtn}
                accessibilityLabel="Cambiar festivales elegidos"
              >
                <Ionicons
                  name="chevron-back"
                  size={15}
                  color={COLORS.textMuted}
                />
                <Text style={tunerSharedStyles.secondaryBtnText}>Festis</Text>
              </Pressable>
              <Pressable
                onPress={() => {
                  onSetStage('pick_opposite');
                  scrollToTop();
                }}
                disabled={!canAdvanceFromLiked}
                style={[
                  tunerSharedStyles.primaryBtn,
                  !canAdvanceFromLiked && tunerSharedStyles.primaryBtnDisabled,
                ]}
              >
                <Text style={tunerSharedStyles.primaryBtnText}>
                  {canAdvanceFromLiked
                    ? 'Siguiente: filtrar ruido →'
                    : `Marca ${remainingLikes} más (Nv. 1 · ${positiveCount}/${ONBOARDING_MIN_POSITIVES})`}
                </Text>
              </Pressable>
            </>
          )}

          {onboardingStage === 'pick_opposite' && (
            <Pressable
              onPress={onStartRateOppositeMix}
              disabled={selectedOppositeFestivalIds.length === 0}
              style={[
                tunerSharedStyles.primaryBtn,
                selectedOppositeFestivalIds.length === 0 &&
                  tunerSharedStyles.primaryBtnDisabled,
              ]}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                {selectedOppositeFestivalIds.length === 0
                  ? 'Elige al menos 1 festival'
                  : selectedOppositeFestivalIds.length === 1
                  ? 'Filtrar artistas (1 festival) →'
                  : `Filtrar artistas (${selectedOppositeFestivalIds.length} festivales) →`}
              </Text>
            </Pressable>
          )}

          {onboardingStage === 'rate_opposite' && (
            <>
              <Pressable
                onPress={() => {
                  onSetStage('pick_opposite');
                  scrollToTop();
                }}
                style={tunerSharedStyles.secondaryBtn}
                accessibilityLabel="Cambiar festivales opuestos"
              >
                <Ionicons
                  name="chevron-back"
                  size={15}
                  color={COLORS.textMuted}
                />
                <Text style={tunerSharedStyles.secondaryBtnText}>Festis</Text>
              </Pressable>
              <Pressable
                onPress={onOpenFinalAffinity}
                disabled={!canAdvanceFromOpposite}
                style={[
                  tunerSharedStyles.primaryBtn,
                  !canAdvanceFromOpposite &&
                    tunerSharedStyles.primaryBtnDisabled,
                ]}
              >
                <Text style={tunerSharedStyles.primaryBtnText}>
                  {canAdvanceFromOpposite
                    ? 'Siguiente: probar tu Radar →'
                    : `Descarta ${remainingDislikes} más (Nv. 2 · ${mutedCount}/${ONBOARDING_MIN_DISLIKES})`}
                </Text>
              </Pressable>
            </>
          )}

          {onboardingStage === 'final_affinity' && (
            <Pressable
              onPress={onOpenFinalNoise}
              style={tunerSharedStyles.primaryBtn}
            >
              <Text style={tunerSharedStyles.primaryBtnText}>
                Siguiente: confirmar descartes →
              </Text>
            </Pressable>
          )}

          {onboardingStage === 'final_noise' && (
            <Pressable
              onPress={() => {
                onSetStage('pick_idols');
                scrollToTop();
              }}
              style={tunerSharedStyles.primaryBtn}
            >
              <Ionicons name="star" size={16} color={COLORS.idol} />
              <Text style={tunerSharedStyles.primaryBtnText}>
                Último paso: tus Ídolos →
              </Text>
            </Pressable>
          )}

          {onboardingStage === 'pick_idols' && (
            <>
              <Pressable
                onPress={() => {
                  onSetStage('final_noise');
                  scrollToTop();
                }}
                style={tunerSharedStyles.secondaryBtn}
                accessibilityLabel="Volver a descartes"
              >
                <Ionicons
                  name="chevron-back"
                  size={15}
                  color={COLORS.textMuted}
                />
                <Text style={tunerSharedStyles.secondaryBtnText}>Atrás</Text>
              </Pressable>
              <Pressable
                onPress={onFinish}
                style={tunerSharedStyles.primaryBtn}
              >
                <Ionicons name="checkmark-circle" size={17} color="#FFFFFF" />
                <Text style={tunerSharedStyles.primaryBtnText}>
                  {selectedIdolCount > 0
                    ? `¡Listo! Abrir mi Radar (${selectedIdolCount} ⭐)`
                    : '¡Listo! Abrir mi Radar'}
                </Text>
              </Pressable>
            </>
          )}
        </View>
      </View>

      {/* Spotlight señalando directamente al botón ▶ real del artista verificado */}
      {showPlayOverlay && verifiedPlayTarget && spotlightRect && (
        <View pointerEvents="box-none" style={styles.spotlightRoot}>
          {/* 4 paneles oscuros que dejan el botón ▶ real completamente visible y tocable */}
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[styles.scrimPiece, { top: 0, left: 0, right: 0, height: Math.max(0, holeTop) }]}
          />
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[styles.scrimPiece, { top: holeTop + holeSize, left: 0, right: 0, bottom: 0 }]}
          />
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[styles.scrimPiece, { top: holeTop, left: 0, width: Math.max(0, holeLeft), height: holeSize }]}
          />
          <Pressable
            onPress={() => setPlayOverlayDismissed(true)}
            style={[styles.scrimPiece, { top: holeTop, left: holeLeft + holeSize, right: 0, height: holeSize }]}
          />

          {/* Aro luminoso pulsante alrededor del botón ▶ real */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.spotlightRing,
              {
                top: holeTop,
                left: holeLeft,
                width: holeSize,
                height: holeSize,
                borderRadius: holeSize / 2,
                opacity: ringOpacity,
                transform: [{ scale: ringScale }],
              },
            ]}
          />

          {/* Tooltip con flecha apuntando directamente al botón ▶ (voltea arriba si está cerca del borde inferior) */}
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
                          holeLeft + holeSize / 2 - SPACING.lg - 7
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
                        color="#D8CEFF"
                      />
                      <Text style={styles.playOverlayBadgeText}>
                        Escucha rápida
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
                    <Text style={styles.spotlightDismissText}>Entendido</Text>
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
  },
  progressRow: {
    flexDirection: 'row',
    gap: 5,
    paddingHorizontal: SPACING.lg,
    paddingBottom: SPACING.sm,
  },
  progressSegment: {
    flex: 1,
    height: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
  },
  progressSegmentActive: {
    backgroundColor: COLORS.accent,
  },
  legendBar: {
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
    marginHorizontal: SPACING.lg,
    marginBottom: SPACING.xs,
    paddingVertical: 9,
    paddingHorizontal: 14,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  legendMainRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
  },
  legendNeutralHint: {
    fontSize: 11,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  legendBarNegative: {
    borderColor: 'rgba(224, 108, 117, 0.38)',
    backgroundColor: 'rgba(224, 108, 117, 0.08)',
  },
  legendItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  legendText: {
    fontSize: 13.5,
    fontWeight: '600',
    color: COLORS.text,
  },
  legendStrong: {
    fontWeight: '800',
  },
  legendDot: {
    fontSize: 14,
    fontWeight: '800',
    color: COLORS.textSubtle,
  },
  stepTitle: {
    fontSize: 20,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 25,
    marginBottom: 4,
  },
  multiHint: {
    fontSize: 12.5,
    fontWeight: '600',
    color: COLORS.textMuted,
    marginBottom: SPACING.md,
  },
  oppositeSection: {
    gap: 8,
    marginBottom: SPACING.md,
  },
  oppositeCard: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: 'rgba(224, 108, 117, 0.3)',
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  oppositeCardSelected: {
    borderColor: COLORS.muted,
    backgroundColor: 'rgba(224, 108, 117, 0.14)',
  },
  oppositeCardInfo: {
    flex: 1,
    gap: 2,
  },
  oppositeCardTitle: {
    fontSize: 14.5,
    fontWeight: '700',
    color: COLORS.text,
  },
  oppositeCardScene: {
    fontSize: 12,
    color: COLORS.textMuted,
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
    gap: 6,
  },
  finalStepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  finalStepTitle: {
    fontSize: 17,
    fontWeight: '800',
    color: COLORS.text,
  },
  footerWrap: {
    gap: 7,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  footerRow: {
    flexDirection: 'row',
    gap: SPACING.sm,
  },
  keepGoingHint: {
    fontSize: 11.5,
    fontWeight: '600',
    color: '#D8CEFF',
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
    backgroundColor: 'rgba(8, 10, 16, 0.76)',
  },
  spotlightRing: {
    position: 'absolute',
    borderWidth: 2.5,
    borderColor: COLORS.accent,
  },
  spotlightTooltipWrap: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
  },
  spotlightArrow: {
    position: 'absolute',
    top: -7,
    width: 14,
    height: 14,
    backgroundColor: COLORS.surfaceFloating,
    borderTopWidth: 1.5,
    borderLeftWidth: 1.5,
    borderColor: 'rgba(139, 108, 255, 0.55)',
    transform: [{ rotate: '45deg' }],
    zIndex: 2,
  },
  playOverlayCard: {
    backgroundColor: COLORS.surfaceFloating,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: 'rgba(139, 108, 255, 0.55)',
    padding: SPACING.md,
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 12 },
    shadowOpacity: 0.55,
    shadowRadius: 24,
    elevation: 20,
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
    backgroundColor: COLORS.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
  },
  playOverlayBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#EDE7FF',
  },
  playOverlayTitle: {
    fontSize: 16.5,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 21,
  },
  playOverlayBody: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 18.5,
  },
  spotlightDismissBtn: {
    alignSelf: 'flex-end',
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 2,
  },
  spotlightDismissText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: COLORS.textMuted,
  },
  finalCard: {
    backgroundColor: COLORS.surface,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    paddingHorizontal: 12,
    paddingVertical: 11,
    marginBottom: 9,
    gap: 8,
  },
  finalCardNegative: {
    borderColor: 'rgba(224, 108, 117, 0.3)',
  },
  finalCardIdol: {
    borderColor: 'rgba(255, 184, 48, 0.7)',
    backgroundColor: 'rgba(255, 184, 48, 0.09)',
  },
  finalCardLove: {
    borderColor: 'rgba(255, 77, 121, 0.55)',
    backgroundColor: 'rgba(255, 77, 121, 0.07)',
  },
  idolGestureCard: {
    backgroundColor: 'rgba(255, 184, 48, 0.08)',
    borderWidth: 1,
    borderColor: 'rgba(255, 184, 48, 0.38)',
    borderRadius: RADIUS.md,
    paddingHorizontal: 13,
    paddingVertical: 11,
    gap: 6,
    marginBottom: SPACING.md,
  },
  idolGestureBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  idolGestureBadgeText: {
    fontSize: 10.5,
    fontWeight: '800',
    color: COLORS.idol,
    letterSpacing: 0.45,
  },
  idolGestureDesc: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    lineHeight: 18,
  },
  idolGestureBold: {
    color: COLORS.text,
    fontWeight: '700',
  },
  finalCardLike: {
    borderColor: 'rgba(94, 211, 146, 0.45)',
    backgroundColor: 'rgba(94, 211, 146, 0.06)',
  },
  finalCardMuted: {
    borderColor: 'rgba(224, 108, 117, 0.45)',
    opacity: 0.78,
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
    fontSize: 15,
    fontWeight: '700',
    color: COLORS.text,
  },
  finalCardTags: {
    fontSize: 11.5,
    color: COLORS.textSubtle,
  },
  finalReasonBlock: {
    gap: 4,
  },
  signalRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 6,
  },
  signalPositiveText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.like,
    fontWeight: '600',
  },
  signalNegativeText: {
    flex: 1,
    fontSize: 12,
    lineHeight: 17,
    color: COLORS.muted,
    fontWeight: '600',
  },
  moreSimilarToggle: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingTop: 2,
  },
  moreSimilarToggleText: {
    fontSize: 11.5,
    fontWeight: '600',
    color: COLORS.textSubtle,
  },
  moreSimilarBox: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.sm,
    paddingHorizontal: 10,
    paddingVertical: 7,
    marginTop: 2,
  },
  moreSimilarText: {
    fontSize: 11.5,
    lineHeight: 16.5,
    color: COLORS.textMuted,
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
    color: COLORS.textMuted,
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
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
});
