import { Ionicons } from '@expo/vector-icons';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ActivityIndicator,
  Animated,
  Easing,
  FlatList,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { ToggleableArtistStatus } from '../components/ArtistQuickActions';
import { BottomEdgeScrim } from '../components/BottomEdgeScrim';
import {
  DISTANCE_RING_OPTIONS,
  DistanceRadarButton,
  DistanceRadarPopover,
  type DistanceRingMeta,
} from '../components/DistanceRadarWidget';
import { EventCard } from '../components/EventCard';
import { MonthHeatmapCalendar } from '../components/MonthHeatmapCalendar';
import type { RootStackParamList } from '../navigation/navigationService';
import { heatIntensityToColor, normalizeHeatIntensity } from '../scoring';
import {
  useAppActions,
  useAppReady,
  useFeedStatus,
  useScoringSelectorInput,
  useShowRadarTour,
  useTunerModalVisible,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import {
  filterDaySectionsByEffort,
  selectRadarByDay,
} from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  RADIUS,
  SPACING,
} from '../theme';
import type { EventIntent, RadarDayEventItem, RadarDaySection } from '../types';
import { triggerInteractionFeedback } from '../utils/feedback';
import { formatCompactDayHeader, formatDayHeader } from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

const FLOATING_DOCK_HEIGHT = 60;

function computeHeatScoreFromEvents(events: RadarDayEventItem[]): number {
  if (events.length === 0) return 0;
  const maxScore = events[0].score;
  const extraGoodEvents = events
    .slice(1)
    .filter((item) => item.score >= 40).length;
  return maxScore + Math.min(8, extraGoodEvents * 4);
}

function findTightestEffortTier(effortTier: number): number | null {
  for (const opt of DISTANCE_RING_OPTIONS) {
    if (opt.maxEffortTier !== null && effortTier <= opt.maxEffortTier) {
      return opt.maxEffortTier;
    }
  }
  return null;
}

function createEmptySection(dateKey: string): RadarDaySection {
  return {
    dateKey,
    events: [],
    maxScore: 0,
    heatScore: 0,
    heatIntensity: 0,
    heatColor: heatIntensityToColor(0, false),
  };
}

const USE_NATIVE_DRIVER = Platform.OS !== 'web';
const SKELETON_ROWS = [0, 1, 2, 3];

const RadarColdBootPlaceholder: React.FC<{
  topPadding: number;
  bottomPadding: number;
}> = React.memo(({ topPadding, bottomPadding }) => {
  const pulseAnim = useRef(new Animated.Value(0)).current;
  const shimmerAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    const radarLoop = Animated.loop(
      Animated.timing(pulseAnim, {
        toValue: 1,
        duration: 1800,
        easing: Easing.out(Easing.quad),
        useNativeDriver: USE_NATIVE_DRIVER,
      })
    );
    const shimmerLoop = Animated.loop(
      Animated.sequence([
        Animated.timing(shimmerAnim, {
          toValue: 1,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(shimmerAnim, {
          toValue: 0,
          duration: 850,
          easing: Easing.inOut(Easing.ease),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ])
    );
    radarLoop.start();
    shimmerLoop.start();
    return () => {
      radarLoop.stop();
      shimmerLoop.stop();
    };
  }, [pulseAnim, shimmerAnim]);

  const skeletonOpacity = shimmerAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.42, 0.82],
  });

  const ring1Scale = pulseAnim.interpolate({
    inputRange: [0, 1],
    outputRange: [0.65, 1.75],
  });
  const ring1Opacity = pulseAnim.interpolate({
    inputRange: [0, 0.25, 1],
    outputRange: [0, 0.55, 0],
  });

  return (
    <View
      style={[
        styles.bootWrap,
        { paddingTop: topPadding + 12, paddingBottom: bottomPadding },
      ]}
    >
      <View style={styles.bootHero}>
        <View style={styles.bootRadarOrb}>
          <Animated.View
            style={[
              styles.bootRadarPulse,
              {
                opacity: ring1Opacity,
                transform: [{ scale: ring1Scale }],
              },
            ]}
          />
          <View style={styles.bootRadarCore}>
            <Ionicons name="radio-outline" size={22} color="#D8CEFF" />
          </View>
        </View>
        <Text style={styles.bootTitle}>Sintonizando tu Radar…</Text>
        <Text style={styles.bootSubtitle}>
          Ordenando conciertos y festivales según tus gustos
        </Text>
      </View>

      <View style={styles.bootSkeletonList}>
        {SKELETON_ROWS.map((idx) => (
          <Animated.View
            key={idx}
            style={[styles.bootSkeletonCard, { opacity: skeletonOpacity }]}
          >
            <View style={styles.bootSkeletonTop}>
              <View
                style={[
                  styles.bootSkeletonBar,
                  { width: idx % 2 === 0 ? '62%' : '48%', height: 15 },
                ]}
              />
              <View
                style={[styles.bootSkeletonPill, { width: 58, height: 22 }]}
              />
            </View>
            <View
              style={[
                styles.bootSkeletonBar,
                { width: idx % 2 === 0 ? '42%' : '54%', height: 11, opacity: 0.7 },
              ]}
            />
            <View
              style={[
                styles.bootSkeletonBar,
                { width: '72%', height: 11, opacity: 0.55 },
              ]}
            />
            <View style={styles.bootSkeletonFooter}>
              <View
                style={[styles.bootSkeletonPill, { width: '46%', height: 28 }]}
              />
              <View style={styles.bootSkeletonDots}>
                <View style={styles.bootSkeletonIcon} />
                <View style={styles.bootSkeletonIcon} />
              </View>
            </View>
          </Animated.View>
        ))}
      </View>
    </View>
  );
});

interface DayPageProps {
  section: RadarDaySection;
  width: number;
  listTopPadding: number;
  listBottomPadding: number;
  homeCity: string;
  maxEffortTier: number | null;
  unfilteredCount: number;
  hasAnyActiveSections: boolean;
  nextActiveDay: string | null;
  todayKey: string;
  onPressEvent: (eventId: string, forDay?: string) => void;
  onPressArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
  onToggleIntent: (eventId: string, intent: EventIntent) => void;
  onClearDistance: () => void;
  onSelectDate: (dateKey: string) => void;
  onOpenTuner: () => void;
}

const DayPage = React.memo<DayPageProps>(
  ({
    section,
    width,
    listTopPadding,
    listBottomPadding,
    homeCity,
    maxEffortTier,
    unfilteredCount,
    hasAnyActiveSections,
    nextActiveDay,
    todayKey,
    onPressEvent,
    onPressArtist,
    onToggleArtistStatus,
    onToggleIntent,
    onClearDistance,
    onSelectDate,
    onOpenTuner,
  }) => {
    const hasDistantEvents = maxEffortTier !== null && unfilteredCount > 0;
    const activeEffortOption =
      maxEffortTier !== null
        ? DISTANCE_RING_OPTIONS.find((o) => o.maxEffortTier === maxEffortTier)
        : undefined;

    const keyExtractor = useCallback(
      (ev: RadarDayEventItem) => `${ev.dateKey}::${ev.event.id}`,
      []
    );

    const renderEventCard = useCallback(
      ({ item: scored }: { item: RadarDayEventItem }) => (
        <EventCard
          scored={scored}
          homeCity={homeCity}
          onPressEvent={onPressEvent}
          onPressArtist={onPressArtist}
          onToggleArtistStatus={onToggleArtistStatus}
          onToggleIntent={onToggleIntent}
        />
      ),
      [
        homeCity,
        onPressEvent,
        onPressArtist,
        onToggleArtistStatus,
        onToggleIntent,
      ]
    );

    const listContentStyle = useMemo(
      () => [
        styles.listContent,
        { paddingTop: listTopPadding, paddingBottom: listBottomPadding },
      ],
      [listTopPadding, listBottomPadding]
    );

    const pageContainerStyle = useMemo(
      () => [styles.pageContainer, { width }],
      [width]
    );

    const emptyComponent = useMemo(() => {
      if (section.events.length > 0) return undefined;
      return (
        <View style={styles.emptyBox}>
          <Ionicons
            name="calendar-clear-outline"
            size={34}
            color={COLORS.textSubtle}
          />
          <Text style={styles.emptyTitle}>
            {activeEffortOption
              ? `Sin planes en «${activeEffortOption.shortLabel}» este día`
              : !hasAnyActiveSections
              ? 'Sin conciertos activos'
              : 'Sin planes este día'}
          </Text>
          <Text style={styles.emptySubtitle}>
            {hasDistantEvents
              ? `Hay ${unfilteredCount} ${
                  unfilteredCount === 1
                    ? 'evento más lejos'
                    : 'eventos más lejos'
                } en esta fecha. Amplía el radar abajo o desliza a otro día.`
              : !hasAnyActiveSections
              ? 'Afina tu perfil con la IA o amplía la distancia para ver más conciertos y festivales.'
              : 'Desliza izquierda/derecha para cambiar de día o abre el calendario abajo.'}
          </Text>
          <View style={styles.emptyActions}>
            {hasDistantEvents && (
              <Pressable
                onPress={onClearDistance}
                style={styles.secondaryActionBtn}
              >
                <Text style={styles.secondaryActionText}>Ver todo (∞)</Text>
              </Pressable>
            )}
            {nextActiveDay && (
              <Pressable
                onPress={() => onSelectDate(nextActiveDay)}
                style={styles.primaryActionBtn}
              >
                <Text style={styles.primaryActionText}>
                  Ir a {formatDayHeader(nextActiveDay, todayKey)}
                </Text>
              </Pressable>
            )}
            {!hasAnyActiveSections && !hasDistantEvents && (
              <Pressable
                onPress={onOpenTuner}
                style={styles.primaryActionBtn}
              >
                <Ionicons name="sparkles" size={14} color="#FFFFFF" />
                <Text style={styles.primaryActionText}>Afinar perfil</Text>
              </Pressable>
            )}
          </View>
        </View>
      );
    }, [
      section.events.length,
      activeEffortOption,
      hasAnyActiveSections,
      hasDistantEvents,
      unfilteredCount,
      nextActiveDay,
      todayKey,
      onClearDistance,
      onSelectDate,
      onOpenTuner,
    ]);

    return (
      <View style={pageContainerStyle}>
        <FlatList
          data={section.events}
          keyExtractor={keyExtractor}
          nestedScrollEnabled
          removeClippedSubviews
          initialNumToRender={6}
          maxToRenderPerBatch={4}
          windowSize={5}
          updateCellsBatchingPeriod={60}
          contentContainerStyle={listContentStyle}
          renderItem={renderEventCard}
          ListEmptyComponent={emptyComponent}
        />
      </View>
    );
  }
);

export const RadarScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const { width: screenWidth } = useWindowDimensions();
  const {
    toggleArtistStatus,
    toggleEventIntent,
    openTuner,
    markRadarTourSeen,
    refreshFeed,
  } = useAppActions();
  const ready = useAppReady();
  const feedStatus = useFeedStatus();
  const tunerModalVisible = useTunerModalVisible();
  const audioPlayerActive = useIsAudioPreviewActive();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  // Defer full multi-day Radar re-scoring so button taps inside EventCard paint immediately on frame 0
  const deferredSelectorInput = useDeferredValue(selectorInput);
  const showRadarTour = useShowRadarTour();

  // Unfreeze the current day's card order whenever the user finishes a TunerModal session
  // or returns to Radar from ArtistDetail / Search / Profile.
  const [orderRefreshSeq, setOrderRefreshSeq] = useState(0);
  const prevTunerVisibleRef = useRef(tunerModalVisible);
  useEffect(() => {
    if (prevTunerVisibleRef.current && !tunerModalVisible) {
      setOrderRefreshSeq((n) => n + 1);
    }
    prevTunerVisibleRef.current = tunerModalVisible;
  }, [tunerModalVisible]);

  useEffect(() => {
    const unsub = navigation.addListener('focus', () => {
      setOrderRefreshSeq((n) => n + 1);
    });
    return unsub;
  }, [navigation]);

  const [welcomeMounted, setWelcomeMounted] = useState(false);
  const welcomeAnim = useRef(new Animated.Value(0)).current;

  useEffect(() => {
    if (!showRadarTour) {
      setWelcomeMounted(false);
      welcomeAnim.setValue(0);
      return;
    }
    // Wait for TunerModal's native slide-down dismissal to finish before revealing the welcome banner
    const timer = setTimeout(() => {
      setWelcomeMounted(true);
      welcomeAnim.setValue(0);
      Animated.timing(welcomeAnim, {
        toValue: 1,
        duration: 240,
        useNativeDriver: USE_NATIVE_DRIVER,
      }).start();
    }, 420);
    return () => clearTimeout(timer);
  }, [showRadarTour, welcomeAnim]);

  const pagerRef = useRef<FlatList<RadarDaySection> | null>(null);
  const selectedDateRef = useRef<string | null>(null);
  const pendingScrollDateRef = useRef<string | null>(null);
  const lastScrolledTargetRef = useRef<{ index: number; width: number } | null>(
    null
  );
  const frozenDayOrderRef = useRef<{
    dateKey: string;
    scopeSig: string;
    ids: string[];
  } | null>(null);
  const isUserSwipingRef = useRef(false);
  const maxEffortTierRef = useRef<number | null>(null);
  const screenWidthRef = useRef(screenWidth);
  const pageIndexByDateRef = useRef<Map<string, number>>(new Map());
  const unfilteredByDateKeyRef = useRef<Map<string, RadarDaySection>>(new Map());

  const todayKey = useTodayDateKey();
  const todayDayNumber = useMemo(
    () => String(Number.parseInt(todayKey.slice(8, 10), 10) || ''),
    [todayKey]
  );

  const [maxEffortTier, setMaxEffortTier] = useState<number | null>(null);
  const [selectedDateKey, setSelectedDateKey] = useState<string | null>(null);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [distanceMenuOpen, setDistanceMenuOpen] = useState(false);
  const [dismissedOfflineSig, setDismissedOfflineSig] = useState<string | null>(
    null
  );

  selectedDateRef.current = selectedDateKey;
  maxEffortTierRef.current = maxEffortTier;
  screenWidthRef.current = screenWidth;

  const hasDeferredCatalogEvents = useMemo(
    () => Object.keys(deferredSelectorInput.eventsById).length > 0,
    [deferredSelectorInput.eventsById]
  );

  // Use `selectorInput` directly on the very first hydrated render so cold boot never
  // stalls on an empty deferred `{}` snapshot (nor flashes "Sin conciertos activos" if an
  // urgent store update like SET_FEED_STATUS interrupts the initial transition). Once the
  // deferred snapshot has real events, keep using `deferredSelectorInput` for smooth taps.
  const effectiveSelectorInput = hasDeferredCatalogEvents
    ? deferredSelectorInput
    : selectorInput;

  // `selectorInput` stays frozen while TunerModal covers the screen (0 background re-renders per tap).
  // Skip scoring while initial catalog hydration runs so frame 0 paints the floating dock immediately.
  const unfilteredDaySections = useMemo(() => {
    if (!ready) return [];
    return selectRadarByDay(effectiveSelectorInput, {
      filter: 'all',
      maxDistanceKm: null,
      fromDateKey: todayKey,
      includeDistantNoise: true,
    });
  }, [ready, effectiveSelectorInput, todayKey]);

  // Pure boot-loading state (zero ref mutations during render, safe under React 19 concurrent interrupts):
  // stays on the Radar skeleton until hydration completes and any in-flight refresh finishes if 0 sections.
  const isBootLoading =
    !ready || (feedStatus.refreshing && unfilteredDaySections.length === 0);

  // Filtered sections derived directly from already-scored unfiltered sections (O(E), <1ms on ring tap)
  const filteredDaySections = useMemo(
    () =>
      filterDaySectionsByEffort(
        unfilteredDaySections,
        maxEffortTier,
        effectiveSelectorInput.scoringWeights
      ),
    [unfilteredDaySections, maxEffortTier, effectiveSelectorInput.scoringWeights]
  );

  const activeSections = useMemo(() => {
    const upcoming = filteredDaySections.filter(
      (section) => section.dateKey >= todayKey
    );
    return upcoming.length > 0 ? upcoming : filteredDaySections;
  }, [filteredDaySections, todayKey]);

  const unfilteredByDateKey = useMemo(
    () => new Map(unfilteredDaySections.map((s) => [s.dateKey, s])),
    [unfilteredDaySections]
  );
  unfilteredByDateKeyRef.current = unfilteredByDateKey;

  const orderScopeSig = `${maxEffortTier ?? 'all'}::${
    effectiveSelectorInput.activeProfileSlot ?? 'main'
  }::${effectiveSelectorInput.homeLocation.city}::${
    effectiveSelectorInput.scoringWeights.effortTier2Penalty ?? 90
  }::${effectiveSelectorInput.scoringWeights.weekdayExtraDistancePenalty}::${
    effectiveSelectorInput.scoringWeights.maxCombinedAmbientAffinity
  }::${effectiveSelectorInput.scoringWeights.clubScoreDelta ?? 0}::${orderRefreshSeq}`;

  // Horizontal pager pages: all active days for the chosen radius, plus the currently selected
  // date inserted chronologically if it temporarily has 0 events at that radius.
  // Also freezes the card order of the currently viewed day so liking/voting a card never makes
  // it jump away from under the user's finger; order naturally refreshes when switching days or filters.
  const pages = useMemo<RadarDaySection[]>(() => {
    let basePages: RadarDaySection[];
    if (activeSections.length === 0) {
      basePages = [createEmptySection(selectedDateKey ?? todayKey)];
    } else if (
      !selectedDateKey ||
      activeSections.some((s) => s.dateKey === selectedDateKey)
    ) {
      basePages = activeSections;
    } else {
      const merged = [...activeSections, createEmptySection(selectedDateKey)];
      merged.sort((a, b) => a.dateKey.localeCompare(b.dateKey));
      basePages = merged;
    }

    const activeDate = selectedDateKey ?? basePages[0]?.dateKey;
    if (!activeDate) return basePages;

    const activeIdx = basePages.findIndex((p) => p.dateKey === activeDate);
    if (activeIdx === -1) return basePages;
    const activePage = basePages[activeIdx];
    if (activePage.events.length <= 1) {
      frozenDayOrderRef.current = {
        dateKey: activeDate,
        scopeSig: orderScopeSig,
        ids: activePage.events.map((e) => e.event.id),
      };
      return basePages;
    }

    const frozen = frozenDayOrderRef.current;
    if (
      !frozen ||
      frozen.dateKey !== activeDate ||
      frozen.scopeSig !== orderScopeSig ||
      frozen.ids.length === 0
    ) {
      frozenDayOrderRef.current = {
        dateKey: activeDate,
        scopeSig: orderScopeSig,
        ids: activePage.events.map((e) => e.event.id),
      };
      return basePages;
    }

    const indexById = new Map(frozen.ids.map((id, i) => [id, i]));
    const stabilizedEvents = [...activePage.events].sort((a, b) => {
      const idxA = indexById.get(a.event.id);
      const idxB = indexById.get(b.event.id);
      if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
      if (idxA !== undefined) return -1;
      if (idxB !== undefined) return 1;
      return 0;
    });

    for (const ev of stabilizedEvents) {
      if (!indexById.has(ev.event.id)) {
        frozen.ids.push(ev.event.id);
      }
    }

    const nextPages = [...basePages];
    nextPages[activeIdx] = { ...activePage, events: stabilizedEvents };
    return nextPages;
  }, [activeSections, selectedDateKey, todayKey, orderScopeSig]);

  const pageIndexByDate = useMemo(
    () => new Map(pages.map((p, idx) => [p.dateKey, idx])),
    [pages]
  );
  pageIndexByDateRef.current = pageIndexByDate;

  // Initialize selectedDateKey once data hydrates
  useEffect(() => {
    if (selectedDateKey !== null || activeSections.length === 0) return;
    setSelectedDateKey(activeSections[0].dateKey);
  }, [activeSections, selectedDateKey]);

  // Only scroll pager programmatically when pages change (e.g. radius filter/rotation) or user picks from calendar,
  // NEVER while user is actively swiping horizontally.
  const scrollToDateIndex = useCallback((dateKey: string) => {
    const idx = pageIndexByDateRef.current.get(dateKey);
    const width = screenWidthRef.current;
    if (idx === undefined || width <= 0) return;
    pagerRef.current?.scrollToOffset({
      offset: idx * width,
      animated: false,
    });
  }, []);

  useEffect(() => {
    if (isUserSwipingRef.current || !selectedDateKey) return;
    const targetIdx = pageIndexByDateRef.current.get(selectedDateKey);
    if (targetIdx === undefined || screenWidth <= 0) return;
    // Skip redundant scrollToOffset calls when pages re-score without changing the active page index
    if (
      lastScrolledTargetRef.current &&
      lastScrolledTargetRef.current.index === targetIdx &&
      lastScrolledTargetRef.current.width === screenWidth
    ) {
      return;
    }
    lastScrolledTargetRef.current = { index: targetIdx, width: screenWidth };
    pendingScrollDateRef.current = selectedDateKey;
    scrollToDateIndex(selectedDateKey);
    const rafId = requestAnimationFrame(() => {
      if (
        !isUserSwipingRef.current &&
        pendingScrollDateRef.current === selectedDateKey
      ) {
        scrollToDateIndex(selectedDateKey);
      }
    });
    return () => cancelAnimationFrame(rafId);
  }, [pages, screenWidth, selectedDateKey, scrollToDateIndex]);

  const handlePagerContentSizeChange = useCallback((contentWidth: number) => {
    const targetDate = pendingScrollDateRef.current;
    if (!targetDate || isUserSwipingRef.current) return;
    const idx = pageIndexByDateRef.current.get(targetDate);
    const width = screenWidthRef.current;
    if (idx === undefined || width <= 0) return;
    if (contentWidth >= (idx + 1) * width - 1) {
      pagerRef.current?.scrollToOffset({
        offset: idx * width,
        animated: false,
      });
      pendingScrollDateRef.current = null;
    }
  }, []);

  const handleScrollToIndexFailed = useCallback((info: { index: number }) => {
    const width = screenWidthRef.current;
    if (width <= 0) return;
    pagerRef.current?.scrollToOffset({
      offset: info.index * width,
      animated: false,
    });
  }, []);

  const effectiveSelectedDateKey =
    selectedDateKey ?? activeSections[0]?.dateKey ?? null;

  const unfilteredSelectedDayEvents = useMemo(() => {
    if (!effectiveSelectedDateKey) return [];
    return unfilteredByDateKey.get(effectiveSelectedDateKey)?.events ?? [];
  }, [unfilteredByDateKey, effectiveSelectedDateKey]);

  // Color each effort ring strictly by the events in its travel-effort band for the selected day
  const distanceRings = useMemo<DistanceRingMeta[]>(() => {
    return DISTANCE_RING_OPTIONS.map((opt) => {
      const ringEvents = unfilteredSelectedDayEvents.filter((item) => {
        const tier = item.travelEffortTier ?? 4;
        return tier >= opt.minEffortTier && tier <= opt.maxBandEffortTier;
      });
      if (ringEvents.length === 0) {
        return { hasEvents: false, count: 0, color: null };
      }
      const heatScore = computeHeatScoreFromEvents(ringEvents);
      const intensity = normalizeHeatIntensity(
        heatScore,
        effectiveSelectorInput.scoringWeights
      );
      const color = heatIntensityToColor(intensity, true);
      return { hasEvents: true, count: ringEvents.length, color };
    });
  }, [unfilteredSelectedDayEvents, effectiveSelectorInput.scoringWeights]);

  const interestedDateKeys = useMemo(() => {
    const set = new Set<string>();
    for (const section of unfilteredDaySections) {
      if (section.events.some((item) => item.event.intent === 'interested')) {
        set.add(section.dateKey);
      }
    }
    return set;
  }, [unfilteredDaySections]);

  const selectDate = useCallback(
    (dateKey: string, fromCalendar = false) => {
      if (dateKey < todayKey) return;
      isUserSwipingRef.current = false;
      setSelectedDateKey(dateKey);
      setCalendarOpen(false);

      // When picking a day from the unfiltered month sheet, auto-expand effort filter only if needed
      const currentMaxTier = maxEffortTierRef.current;
      if (fromCalendar && currentMaxTier !== null) {
        const dayEventsAll =
          unfilteredByDateKeyRef.current.get(dateKey)?.events ?? [];
        const hasWithinCurrent = dayEventsAll.some(
          (item) => (item.travelEffortTier ?? 4) <= currentMaxTier
        );
        if (!hasWithinCurrent && dayEventsAll.length > 0) {
          const minEffortInDay = Math.min(
            ...dayEventsAll.map((item) => item.travelEffortTier ?? 4)
          );
          setMaxEffortTier(findTightestEffortTier(minEffortInDay));
        }
      }
    },
    [todayKey]
  );

  // Instant date sync as soon as horizontal swipe crosses midpoint
  const syncDateFromOffsetX = useCallback(
    (offsetX: number) => {
      if (screenWidth <= 0 || pages.length === 0) return;
      const nextIndex = Math.max(
        0,
        Math.min(pages.length - 1, Math.round(offsetX / screenWidth))
      );
      const nextDateKey = pages[nextIndex]?.dateKey;
      if (nextDateKey && nextDateKey !== selectedDateRef.current) {
        selectedDateRef.current = nextDateKey;
        lastScrolledTargetRef.current = { index: nextIndex, width: screenWidth };
        setSelectedDateKey(nextDateKey);
      }
    },
    [pages, screenWidth]
  );

  const handlePagerScrollBeginDrag = useCallback(() => {
    pendingScrollDateRef.current = null;
    isUserSwipingRef.current = true;
  }, []);

  const handlePagerScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      if (!isUserSwipingRef.current) return;
      syncDateFromOffsetX(e.nativeEvent.contentOffset.x);
    },
    [syncDateFromOffsetX]
  );

  const handlePagerScrollEnd = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      syncDateFromOffsetX(e.nativeEvent.contentOffset.x);
      isUserSwipingRef.current = false;
    },
    [syncDateFromOffsetX]
  );

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('EventDetail', { eventId, forDay });
    },
    [navigation]
  );

  const handleOpenArtist = useCallback(
    (artistId: string) => {
      navigation.navigate('ArtistDetail', { artistId });
    },
    [navigation]
  );

  const handleOpenSearch = useCallback(() => {
    navigation.navigate('Search');
  }, [navigation]);

  const handleOpenProfileSecret = useCallback(() => {
    triggerInteractionFeedback('like');
    navigation.navigate('Profile');
  }, [navigation]);

  const handleSelectEffort = useCallback((maxTier: number | null) => {
    isUserSwipingRef.current = false;
    setMaxEffortTier(maxTier);
  }, []);

  const handleClearDistance = useCallback(() => {
    isUserSwipingRef.current = false;
    setMaxEffortTier(null);
  }, []);

  const handleCloseCalendar = useCallback(() => {
    setCalendarOpen(false);
  }, []);

  const handleSelectDayFromCalendar = useCallback(
    (dateKey: string) => {
      selectDate(dateKey, true);
    },
    [selectDate]
  );

  const dateLabel = effectiveSelectedDateKey
    ? formatCompactDayHeader(effectiveSelectedDateKey, todayKey)
    : isBootLoading
    ? formatCompactDayHeader(todayKey, todayKey)
    : 'Sin fechas';
  const showTodayBtn = Boolean(
    effectiveSelectedDateKey && effectiveSelectedDateKey !== todayKey
  );

  const handleGoToToday = useCallback(() => {
    selectDate(todayKey, false);
  }, [selectDate, todayKey]);

  const feedNoticeSig =
    feedStatus.origin === 'remote'
      ? null
      : `${feedStatus.origin}::${feedStatus.error ?? ''}`;
  const showFeedNotice =
    !isBootLoading &&
    (feedStatus.origin === 'emergency_mock' ||
      (feedStatus.origin === 'offline_cache' &&
        feedStatus.error !== null &&
        dismissedOfflineSig !== feedNoticeSig));

  const handleRetryFeed = useCallback(() => {
    setDismissedOfflineSig(null);
    void refreshFeed({ force: true });
  }, [refreshFeed]);

  const dockBottomInset = Math.max(insets.bottom, 12);
  const listTopPadding =
    insets.top + SPACING.sm + (showFeedNotice ? 44 : 0);
  const listBottomPadding =
    dockBottomInset +
    FLOATING_DOCK_HEIGHT +
    24 +
    (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  const renderDayPage = useCallback(
    ({ item: section }: { item: RadarDaySection }) => {
      const isEmpty = section.events.length === 0;
      const unfilteredCount = isEmpty
        ? unfilteredByDateKey.get(section.dateKey)?.events.length ?? 0
        : section.events.length;
      const nextActiveDay = isEmpty
        ? activeSections.find((s) => s.dateKey > section.dateKey)?.dateKey ??
          activeSections.find((s) => s.dateKey < section.dateKey)?.dateKey ??
          null
        : null;

      return (
        <DayPage
          section={section}
          width={screenWidth}
          listTopPadding={listTopPadding}
          listBottomPadding={listBottomPadding}
          homeCity={selectorInput.homeLocation.city}
          maxEffortTier={isEmpty ? maxEffortTier : null}
          unfilteredCount={unfilteredCount}
          hasAnyActiveSections={isEmpty ? activeSections.length > 0 : true}
          nextActiveDay={nextActiveDay}
          todayKey={todayKey}
          onPressEvent={handleOpenEvent}
          onPressArtist={handleOpenArtist}
          onToggleArtistStatus={toggleArtistStatus}
          onToggleIntent={toggleEventIntent}
          onClearDistance={handleClearDistance}
          onSelectDate={selectDate}
          onOpenTuner={openTuner}
        />
      );
    },
    [
      screenWidth,
      listTopPadding,
      listBottomPadding,
      selectorInput.homeLocation.city,
      maxEffortTier,
      unfilteredByDateKey,
      activeSections,
      todayKey,
      handleOpenEvent,
      handleOpenArtist,
      toggleArtistStatus,
      toggleEventIntent,
      handleClearDistance,
      selectDate,
      openTuner,
    ]
  );

  return (
    <View style={styles.root}>
      {/* Pager horizontal nativo por días con 100% pantalla libre arriba */}
      <View style={styles.contentWrap}>
        {isBootLoading ? (
          <RadarColdBootPlaceholder
            topPadding={listTopPadding}
            bottomPadding={listBottomPadding}
          />
        ) : (
          <FlatList
            ref={pagerRef}
            data={pages}
            keyExtractor={(item) => item.dateKey}
            horizontal
            pagingEnabled
            directionalLockEnabled
            showsHorizontalScrollIndicator={false}
            getItemLayout={(_, index) => ({
              length: screenWidth,
              offset: screenWidth * index,
              index,
            })}
            onScrollBeginDrag={handlePagerScrollBeginDrag}
            onScroll={handlePagerScroll}
            onMomentumScrollEnd={handlePagerScrollEnd}
            onContentSizeChange={handlePagerContentSizeChange}
            onScrollToIndexFailed={handleScrollToIndexFailed}
            scrollEventThrottle={32}
            renderItem={renderDayPage}
            removeClippedSubviews
            windowSize={3}
            initialNumToRender={1}
            maxToRenderPerBatch={1}
          />
        )}
      </View>

      {/* Indicador no intrusivo cuando el catálogo está en modo offline o demo */}
      {showFeedNotice && (
        <View
          pointerEvents="box-none"
          style={[styles.feedNoticeWrap, { top: insets.top + 6 }]}
        >
          <View
            style={[
              styles.feedNoticePill,
              feedStatus.origin === 'emergency_mock' &&
                styles.feedNoticePillMock,
            ]}
          >
            <Ionicons
              name={
                feedStatus.origin === 'emergency_mock'
                  ? 'flask-outline'
                  : 'cloud-offline-outline'
              }
              size={14}
              color={
                feedStatus.origin === 'emergency_mock'
                  ? '#FFB4B4'
                  : '#F5B942'
              }
            />
            <Text style={styles.feedNoticeText} numberOfLines={1}>
              {feedStatus.origin === 'emergency_mock'
                ? 'Modo demo · sin conexión al catálogo'
                : 'Sin conexión · copia guardada'}
            </Text>
            <Pressable
              onPress={handleRetryFeed}
              disabled={feedStatus.refreshing}
              hitSlop={6}
              style={({ pressed }) => [
                styles.feedNoticeRetryBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Reintentar conexión al catálogo"
            >
              {feedStatus.refreshing ? (
                <ActivityIndicator size="small" color={COLORS.text} />
              ) : (
                <Text style={styles.feedNoticeRetryText}>Reintentar</Text>
              )}
            </Pressable>
            {feedStatus.origin === 'offline_cache' && feedNoticeSig && (
              <Pressable
                onPress={() => setDismissedOfflineSig(feedNoticeSig)}
                hitSlop={8}
                accessibilityRole="button"
                accessibilityLabel="Ocultar aviso sin conexión"
              >
                <Ionicons name="close" size={14} color={COLORS.textMuted} />
              </Pressable>
            )}
          </View>
        </View>
      )}

      {/* Velo oscuro degradado que atenúa las cards al pasar detrás del dock y del reproductor */}
      <BottomEdgeScrim
        height={
          dockBottomInset +
          FLOATING_DOCK_HEIGHT +
          44 +
          (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0)
        }
        zIndex={15}
      />

      {/* Dock inferior de dos islas flotantes: [ 📅 Fecha ▴  [día] | ◎ ]   [ 🔍 ] */}
      <View
        pointerEvents="box-none"
        style={[styles.floatingDockWrap, { bottom: dockBottomInset }]}
      >
        {/* Isla izquierda: Fecha destacada + micro icono Hoy + Radar concéntrico */}
        <View style={styles.mainIsland}>
          <Pressable
            onPress={() => setCalendarOpen(true)}
            style={({ pressed }) => [
              styles.dateTrigger,
              pressed && styles.pressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Fecha seleccionada ${dateLabel}. Abrir calendario mensual`}
          >
            <Ionicons
              name="calendar-outline"
              size={18}
              color={COLORS.accent}
            />
            <Text style={styles.dateLabel} numberOfLines={1}>
              {dateLabel}
            </Text>
            <Ionicons name="chevron-up" size={14} color={COLORS.textMuted} />
          </Pressable>

          {showTodayBtn && (
            <Pressable
              onPress={handleGoToToday}
              hitSlop={6}
              style={({ pressed }) => [
                styles.todayIconBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Volver a hoy"
            >
              <View style={styles.todayMiniCal}>
                <View style={styles.todayMiniCalTop} />
                <Text style={styles.todayMiniCalDay} numberOfLines={1}>
                  {todayDayNumber}
                </Text>
              </View>
            </Pressable>
          )}

          <View style={styles.islandDivider} />

          <View>
            <DistanceRadarButton
              rings={distanceRings}
              maxEffortTier={maxEffortTier}
              onPress={() => setDistanceMenuOpen(true)}
            />
          </View>
        </View>

        {/* Isla derecha: Buscar (tap) / Mi Perfil (pulsación larga) */}
        <Pressable
          onPress={handleOpenSearch}
          onLongPress={handleOpenProfileSecret}
          delayLongPress={420}
          style={({ pressed }) => [
            styles.searchIsland,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel="Buscar conciertos, artistas y salas"
          accessibilityHint="Mantén pulsado para abrir tu perfil"
        >
          <Ionicons name="search" size={24} color={COLORS.text} />
        </Pressable>
      </View>

      {/* Mensaje de bienvenida único tras completar el tutorial */}
      {welcomeMounted && (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.tourOverlayHost,
            {
              bottom:
                dockBottomInset +
                FLOATING_DOCK_HEIGHT +
                16 +
                (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0),
              opacity: welcomeAnim,
              transform: [
                {
                  translateY: welcomeAnim.interpolate({
                    inputRange: [0, 1],
                    outputRange: [12, 0],
                  }),
                },
              ],
            },
          ]}
        >
          <View style={styles.tourCard}>
            <View style={styles.tourHeader}>
              <View style={styles.tourBadge}>
                <Ionicons name="sparkles" size={11} color="#D8CEFF" />
                <Text style={styles.tourBadgeText}>¡Radar calibrado!</Text>
              </View>
              <Pressable
                onPress={markRadarTourSeen}
                hitSlop={10}
                accessibilityRole="button"
                accessibilityLabel="Cerrar mensaje de bienvenida"
              >
                <Ionicons name="close" size={18} color={COLORS.textMuted} />
              </Pressable>
            </View>

            <Text style={styles.tourTitle}>
              Ya puedes empezar a explorar música
            </Text>
            <Text style={styles.tourBody}>
              Sigue afinando tus gustos con ❤️, 👍, 👎 o «Me cuadra» en artistas
              y eventos para que te vayan saliendo recomendaciones cada vez más
              personalizadas.
            </Text>

            <View style={styles.tourFooter}>
              <Pressable
                onPress={markRadarTourSeen}
                style={({ pressed }) => [
                  styles.tourNextBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.tourNextBtnText}>Empezar a explorar</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      )}

      {/* Popover flotante de anillos de esfuerzo */}
      <DistanceRadarPopover
        visible={distanceMenuOpen}
        bottomOffset={dockBottomInset + FLOATING_DOCK_HEIGHT + 12}
        rings={distanceRings}
        maxEffortTier={maxEffortTier}
        onSelectEffort={handleSelectEffort}
        onClose={() => setDistanceMenuOpen(false)}
      />

      {/* Bottom sheet de calendario vertical */}
      <Modal
        visible={calendarOpen}
        transparent
        animationType="none"
        statusBarTranslucent
        onRequestClose={handleCloseCalendar}
      >
        <View style={styles.calendarModalOverlay}>
          <Pressable
            style={styles.backdrop}
            onPress={handleCloseCalendar}
            accessibilityLabel="Cerrar calendario"
          />
          {calendarOpen && (
            <MonthHeatmapCalendar
              daySections={unfilteredDaySections}
              selectedDateKey={selectedDateKey}
              todayKey={todayKey}
              interestedDateKeys={interestedDateKeys}
              scoringWeights={selectorInput.scoringWeights}
              onSelectDay={handleSelectDayFromCalendar}
              onClose={handleCloseCalendar}
            />
          )}
        </View>
      </Modal>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.bg,
  },
  contentWrap: {
    flex: 1,
  },
  feedNoticeWrap: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    alignItems: 'center',
    zIndex: 25,
  },
  feedNoticePill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(24, 24, 34, 0.94)',
    borderWidth: 1,
    borderColor: 'rgba(245, 185, 66, 0.42)',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.35,
    shadowRadius: 8,
    elevation: 8,
  },
  feedNoticePillMock: {
    borderColor: 'rgba(224, 108, 117, 0.58)',
    backgroundColor: 'rgba(38, 20, 26, 0.95)',
  },
  feedNoticeText: {
    flexShrink: 1,
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  feedNoticeRetryBtn: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.pill,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  feedNoticeRetryText: {
    fontSize: 11.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  bootWrap: {
    flex: 1,
    paddingHorizontal: SPACING.md,
  },
  bootHero: {
    alignItems: 'center',
    paddingVertical: SPACING.md,
    marginBottom: SPACING.sm,
    gap: 6,
  },
  bootRadarOrb: {
    width: 60,
    height: 60,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  bootRadarPulse: {
    position: 'absolute',
    width: 54,
    height: 54,
    borderRadius: 27,
    borderWidth: 2,
    borderColor: COLORS.accent,
    backgroundColor: 'rgba(124, 92, 255, 0.14)',
  },
  bootRadarCore: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.55)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: COLORS.text,
    letterSpacing: -0.2,
  },
  bootSubtitle: {
    fontSize: 12.5,
    color: COLORS.textMuted,
    textAlign: 'center',
  },
  bootSkeletonList: {
    gap: SPACING.sm,
  },
  bootSkeletonCard: {
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderLeftWidth: 3.5,
    borderLeftColor: 'rgba(124, 92, 255, 0.45)',
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    gap: 9,
  },
  bootSkeletonTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  bootSkeletonBar: {
    borderRadius: 6,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  bootSkeletonPill: {
    borderRadius: RADIUS.sm,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  bootSkeletonFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingTop: 6,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255, 255, 255, 0.05)',
  },
  bootSkeletonDots: {
    flexDirection: 'row',
    gap: 8,
  },
  bootSkeletonIcon: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  pageContainer: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: SPACING.md,
  },
  floatingDockWrap: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    zIndex: 20,
  },
  mainIsland: {
    flex: 1,
    height: FLOATING_DOCK_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 16,
    paddingRight: 8,
    gap: 8,
    borderRadius: FLOATING_DOCK_HEIGHT / 2,
    backgroundColor: COLORS.surfaceFloating,
    borderWidth: 1,
    borderColor: COLORS.borderFloating,
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.58,
    shadowRadius: 18,
    elevation: 18,
  },
  dateTrigger: {
    flex: 1,
    height: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  dateLabel: {
    fontSize: 16.5,
    fontWeight: '800',
    color: COLORS.text,
    letterSpacing: -0.2,
    flexShrink: 1,
  },
  todayIconBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.45)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayMiniCal: {
    width: 20,
    height: 20,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'flex-end',
    backgroundColor: COLORS.bg,
  },
  todayMiniCalTop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    height: 5,
    backgroundColor: COLORS.accent,
  },
  todayMiniCalDay: {
    fontSize: 9.5,
    fontWeight: '800',
    color: COLORS.text,
    lineHeight: 12,
    marginBottom: 0.5,
  },
  islandDivider: {
    width: 1,
    height: 28,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
  },
  searchIsland: {
    width: FLOATING_DOCK_HEIGHT,
    height: FLOATING_DOCK_HEIGHT,
    borderRadius: FLOATING_DOCK_HEIGHT / 2,
    backgroundColor: COLORS.surfaceFloating,
    borderWidth: 1,
    borderColor: COLORS.borderFloating,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.58,
    shadowRadius: 18,
    elevation: 18,
  },
  calendarModalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
  },
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(0, 0, 0, 0.58)',
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: '700',
    color: COLORS.text,
    textAlign: 'center',
  },
  emptySubtitle: {
    fontSize: 13,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 19,
  },
  emptyActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: SPACING.sm,
    marginTop: SPACING.xs,
  },
  primaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: COLORS.accent,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
  },
  primaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#FFFFFF',
  },
  secondaryActionBtn: {
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
    backgroundColor: COLORS.surface,
  },
  secondaryActionText: {
    fontSize: 12,
    fontWeight: '700',
    color: COLORS.text,
  },
  pressed: {
    opacity: 0.72,
  },
  tourOverlayHost: {
    position: 'absolute',
    left: SPACING.lg,
    right: SPACING.lg,
    zIndex: 40,
  },
  tourCard: {
    backgroundColor: COLORS.surfaceFloating,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    padding: SPACING.md,
    gap: 8,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 10 },
    shadowOpacity: 0.55,
    shadowRadius: 20,
    elevation: 18,
  },
  tourHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tourBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
  },
  tourBadgeText: {
    fontSize: 11,
    fontWeight: '800',
    color: '#D8CEFF',
  },
  tourTitle: {
    fontSize: 15.5,
    fontWeight: '800',
    color: COLORS.text,
  },
  tourBody: {
    fontSize: 13,
    color: COLORS.textMuted,
    lineHeight: 19,
  },
  tourFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  tourNextBtn: {
    paddingHorizontal: 16,
    paddingVertical: 9,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accent,
  },
  tourNextBtnText: {
    fontSize: 12.5,
    fontWeight: '700',
    color: '#FFFFFF',
  },
});
