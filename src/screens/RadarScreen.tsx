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
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EventCard } from '../components/EventCard';
import type { ToggleableArtistStatus } from '../components/RatingControls';
import { useSignalFaderDragging } from '../components/SignalFaderOverlay';
import {
  computeScopeBandDeltas,
  ScopeFilterBar,
} from '../components/ScopeFilterBar';
import type { RootStackParamList } from '../navigation/navigationService';
import { heatIntensityToColor } from '../scoring';
import {
  useAppActions,
  useAppReady,
  useFeedStatus,
  useScoringSelectorInput,
  useShowRadarTour,
  useTunerModalVisible,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import { useAffinityPalette } from '../state/paletteState';
import {
  getMaxEffortTierForScope,
  RADAR_SCOPES,
  setRadarScopeIndex,
  setRadarSelectedDateKey,
  useRadarScopeIndex,
  useRadarSelectedDateKey,
  type RadarScopeIndex,
} from '../state/radarViewState';
import {
  filterDaySectionsByEffort,
  selectRadarByDay,
} from '../state/selectors';
import {
  COLORS,
  FLOATING_AUDIO_PLAYER_CLEARANCE,
  FONT_FAMILIES,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
  TYPOGRAPHY,
} from '../theme';
import type { EventIntent, RadarDayEventItem, RadarDaySection } from '../types';
import { formatDayHeader, formatRadarDayLabel } from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';

type NavProp = NativeStackNavigationProp<RootStackParamList>;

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
  bottomPadding: number;
}> = React.memo(({ bottomPadding }) => {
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
    outputRange: [0, 0.4, 0],
  });

  return (
    <View style={[styles.bootWrap, { paddingBottom: bottomPadding }]}>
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
            <Ionicons name="radio-outline" size={20} color={COLORS.accent} />
          </View>
        </View>
        <Text style={styles.bootTitle}>SINTONIZANDO TU RADAR</Text>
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
                style={[styles.bootSkeletonPill, { width: 52, height: 20 }]}
              />
            </View>
            <View
              style={[
                styles.bootSkeletonBar,
                {
                  width: idx % 2 === 0 ? '42%' : '54%',
                  height: 11,
                  opacity: 0.7,
                },
              ]}
            />
            <View
              style={[
                styles.bootSkeletonBar,
                { width: '72%', height: 11, opacity: 0.55 },
              ]}
            />
          </Animated.View>
        ))}
      </View>
    </View>
  );
});

interface DayPageProps {
  section: RadarDaySection;
  width: number;
  listBottomPadding: number;
  homeCity: string;
  scopeIndex: RadarScopeIndex;
  orderRefreshSeq: number;
  unfilteredCount: number;
  hasAnyActiveSections: boolean;
  hasAnyUnfilteredSections: boolean;
  nextActiveDay: string | null;
  todayKey: string;
  onPressEvent: (eventId: string, forDay?: string) => void;
  onPressArtist: (artistId: string) => void;
  onToggleArtistStatus: (
    artistId: string,
    targetStatus: ToggleableArtistStatus
  ) => void;
  onToggleIntent: (eventId: string, intent: EventIntent) => void;
  onExpandToEurope: () => void;
  onSelectDate: (dateKey: string) => void;
  onOpenTuner: () => void;
  isRefreshing: boolean;
  onPullRefresh: () => void;
}

const DayPage = React.memo<DayPageProps>(
  ({
    section,
    width,
    listBottomPadding,
    homeCity,
    scopeIndex,
    orderRefreshSeq,
    unfilteredCount,
    hasAnyActiveSections,
    hasAnyUnfilteredSections,
    nextActiveDay,
    todayKey,
    onPressEvent,
    onPressArtist,
    onToggleArtistStatus,
    onToggleIntent,
    onExpandToEurope,
    onSelectDate,
    onOpenTuner,
    isRefreshing,
    onPullRefresh,
  }) => {
    const hasDistantEventsOnDay = scopeIndex < 3 && unfilteredCount > section.events.length;
    const canExpandScope =
      hasDistantEventsOnDay ||
      (scopeIndex < 3 && !hasAnyActiveSections && hasAnyUnfilteredSections);
    const activeScopeSpec = RADAR_SCOPES[scopeIndex];

    const [showNegativeEvents, setShowNegativeEvents] = useState(false);
    const pinnedPartitionRef = useRef<{
      sig: string;
      visibleIds: Set<string>;
      hiddenIds: Set<string>;
    } | null>(null);
    const visibilitySig = `${section.dateKey}::${scopeIndex}::${orderRefreshSeq}::${
      section.events.length > 0 ? 1 : 0
    }`;

    useEffect(() => {
      setShowNegativeEvents(false);
    }, [section.dateKey, scopeIndex, orderRefreshSeq]);

    const { visibleEvents, hiddenNegativeEvents } = useMemo(() => {
      if (
        !pinnedPartitionRef.current ||
        pinnedPartitionRef.current.sig !== visibilitySig
      ) {
        const visibleIds = new Set<string>();
        const hiddenIds = new Set<string>();
        for (const ev of section.events) {
          if (ev.score >= 0 || ev.event.intent === 'interested') {
            visibleIds.add(ev.event.id);
          } else {
            hiddenIds.add(ev.event.id);
          }
        }
        pinnedPartitionRef.current = { sig: visibilitySig, visibleIds, hiddenIds };
      }

      const { visibleIds, hiddenIds } = pinnedPartitionRef.current;
      const visible: RadarDayEventItem[] = [];
      const negative: RadarDayEventItem[] = [];

      // Keep both visible and hidden partitions frozen while the user stays on this day
      // so rating or muting an artist never makes a card jump or vanish mid-session.
      for (const ev of section.events) {
        if (visibleIds.has(ev.event.id)) {
          visible.push(ev);
        } else if (hiddenIds.has(ev.event.id)) {
          negative.push(ev);
        } else if (ev.score >= 0 || ev.event.intent === 'interested') {
          visibleIds.add(ev.event.id);
          visible.push(ev);
        } else {
          hiddenIds.add(ev.event.id);
          negative.push(ev);
        }
      }

      return { visibleEvents: visible, hiddenNegativeEvents: negative };
    }, [section.events, visibilitySig]);

    const displayedEvents = useMemo(
      () =>
        showNegativeEvents
          ? [...visibleEvents, ...hiddenNegativeEvents]
          : visibleEvents,
      [showNegativeEvents, visibleEvents, hiddenNegativeEvents]
    );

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
      () => [styles.listContent, { paddingBottom: listBottomPadding }],
      [listBottomPadding]
    );

    const pageContainerStyle = useMemo(
      () => [styles.pageContainer, { width }],
      [width]
    );

    const footerComponent = useMemo(() => {
      if (hiddenNegativeEvents.length === 0 || displayedEvents.length === 0) {
        return undefined;
      }
      return (
        <Pressable
          onPress={() => setShowNegativeEvents((prev) => !prev)}
          style={({ pressed }) => [
            styles.negativeToggleBtn,
            pressed && styles.pressed,
          ]}
          accessibilityRole="button"
          accessibilityLabel={
            showNegativeEvents
              ? 'Ocultar eventos fuera de radar'
              : `Ver ${hiddenNegativeEvents.length} eventos fuera de radar`
          }
        >
          <Text style={styles.negativeToggleText}>
            {showNegativeEvents
              ? 'OCULTAR FUERA DE RADAR'
              : `VER ${hiddenNegativeEvents.length} FUERA DE RADAR`}
          </Text>
          <Ionicons
            name={showNegativeEvents ? 'chevron-up' : 'chevron-down'}
            size={15}
            color={COLORS.textSecondary}
          />
        </Pressable>
      );
    }, [hiddenNegativeEvents.length, displayedEvents.length, showNegativeEvents]);

    const emptyComponent = useMemo(() => {
      if (displayedEvents.length > 0) return undefined;

      if (hiddenNegativeEvents.length > 0) {
        return (
          <View style={styles.emptyBox}>
            <Ionicons
              name="radio-outline"
              size={28}
              color={COLORS.textMuted}
            />
            <Text style={styles.emptyTitle}>SIN SEÑALES AFINES ESTE DÍA</Text>
            <Text style={styles.emptySubtitle}>
              {hiddenNegativeEvents.length === 1
                ? `Hay 1 evento fuera de tu radar en ${activeScopeSpec.label}.`
                : `Hay ${hiddenNegativeEvents.length} eventos fuera de tu radar en ${activeScopeSpec.label}.`}
            </Text>
            <View style={styles.emptyActions}>
              <Pressable
                onPress={() => setShowNegativeEvents(true)}
                style={({ pressed }) => [
                  styles.secondaryActionBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryActionText}>
                  {hiddenNegativeEvents.length === 1
                    ? 'VER 1 EVENTO'
                    : `VER LOS ${hiddenNegativeEvents.length} EVENTOS`}
                </Text>
              </Pressable>
              {hasDistantEventsOnDay && (
                <Pressable
                  onPress={onExpandToEurope}
                  style={({ pressed }) => [
                    styles.secondaryActionBtn,
                    pressed && styles.pressed,
                  ]}
                >
                  <Text style={styles.secondaryActionText}>VER EUROPA</Text>
                </Pressable>
              )}
            </View>
          </View>
        );
      }

      return (
        <View style={styles.emptyBox}>
          <Ionicons
            name="calendar-clear-outline"
            size={30}
            color={COLORS.textMuted}
          />
          <Text style={styles.emptyTitle}>
            {scopeIndex < 3
              ? `SIN PLANES EN ${activeScopeSpec.label} ESTE DÍA`
              : !hasAnyActiveSections
              ? 'SIN CONCIERTOS ACTIVOS'
              : 'SIN PLANES ESTE DÍA'}
          </Text>
          <Text style={styles.emptySubtitle}>
            {hasDistantEventsOnDay
              ? `Hay ${unfilteredCount} ${
                  unfilteredCount === 1
                    ? 'evento más lejos'
                    : 'eventos más lejos'
                } en esta fecha. Amplía el alcance arriba o cambia de día.`
              : !hasAnyActiveSections && hasAnyUnfilteredSections && scopeIndex < 3
              ? `No hay eventos próximos en ${activeScopeSpec.label}. Amplía el alcance arriba para ver más fechas.`
              : !hasAnyActiveSections
              ? 'Afina tu perfil o amplía el alcance arriba para ver más conciertos y festivales.'
              : 'Cambia de día o abre el calendario para explorar otras fechas.'}
          </Text>
          <View style={styles.emptyActions}>
            {canExpandScope && (
              <Pressable
                onPress={onExpandToEurope}
                style={({ pressed }) => [
                  styles.secondaryActionBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.secondaryActionText}>VER EUROPA</Text>
              </Pressable>
            )}
            {nextActiveDay && (
              <Pressable
                onPress={() => onSelectDate(nextActiveDay)}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.primaryActionText}>
                  IR A {formatDayHeader(nextActiveDay, todayKey).toUpperCase()}
                </Text>
              </Pressable>
            )}
            {!hasAnyActiveSections && !canExpandScope && (
              <Pressable
                onPress={onOpenTuner}
                style={({ pressed }) => [
                  styles.primaryActionBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.primaryActionText}>AFINAR PERFIL</Text>
              </Pressable>
            )}
          </View>
        </View>
      );
    }, [
      displayedEvents.length,
      hiddenNegativeEvents.length,
      scopeIndex,
      activeScopeSpec.label,
      hasAnyActiveSections,
      hasAnyUnfilteredSections,
      hasDistantEventsOnDay,
      canExpandScope,
      unfilteredCount,
      nextActiveDay,
      todayKey,
      onExpandToEurope,
      onSelectDate,
      onOpenTuner,
    ]);

    const isFaderDragging = useSignalFaderDragging();

    return (
      <View style={pageContainerStyle}>
        <FlatList
          data={displayedEvents}
          keyExtractor={keyExtractor}
          scrollEnabled={!isFaderDragging}
          nestedScrollEnabled
          removeClippedSubviews
          initialNumToRender={6}
          maxToRenderPerBatch={4}
          windowSize={5}
          updateCellsBatchingPeriod={60}
          contentContainerStyle={listContentStyle}
          renderItem={renderEventCard}
          ListEmptyComponent={emptyComponent}
          ListFooterComponent={footerComponent}
          refreshControl={
            <RefreshControl
              refreshing={isRefreshing}
              onRefresh={onPullRefresh}
              tintColor={COLORS.accent}
              colors={[COLORS.accent]}
              progressBackgroundColor={COLORS.surfaceElevated}
            />
          }
        />
      </View>
    );
  }
);

export const RadarScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const insets = useSafeAreaInsets();
  const isFaderDragging = useSignalFaderDragging();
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
  const palette = useAffinityPalette();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  // Defer full multi-day Radar re-scoring so button taps inside EventCard paint immediately on frame 0
  const deferredSelectorInput = useDeferredValue(selectorInput);
  const showRadarTour = useShowRadarTour();

  // Shared persisted scope (`LOCAL` by default) + active date synced with `CalendarScreen`
  const scopeIndex = useRadarScopeIndex();
  const selectedDateKey = useRadarSelectedDateKey();
  const maxEffortTier = getMaxEffortTierForScope(scopeIndex);

  // Unfreeze the current day's card order whenever the user finishes a TunerModal session
  // or returns to Radar from Calendar / EventDetail / ArtistDetail / other tabs.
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
  const screenWidthRef = useRef(screenWidth);
  const pageIndexByDateRef = useRef<Map<string, number>>(new Map());

  const todayKey = useTodayDateKey();
  const [dismissedOfflineSig, setDismissedOfflineSig] = useState<string | null>(
    null
  );
  const [manualRefreshing, setManualRefreshing] = useState(false);

  selectedDateRef.current = selectedDateKey;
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

  const unfilteredDaySections = useMemo(() => {
    if (!ready) return [];
    return selectRadarByDay(effectiveSelectorInput, {
      filter: 'all',
      maxDistanceKm: null,
      fromDateKey: todayKey,
      includeDistantNoise: true,
      includeMuted: true,
    });
  }, [ready, effectiveSelectorInput, todayKey]);

  const isBootLoading =
    !ready || (feedStatus.refreshing && unfilteredDaySections.length === 0);

  // Filtered sections derived directly from already-scored unfiltered sections (O(E), <1ms on scope tap)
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

  const orderScopeSig = `${scopeIndex}::${
    effectiveSelectorInput.activeProfileSlot ?? 'main'
  }::${effectiveSelectorInput.homeLocation.city}::${
    effectiveSelectorInput.scoringWeights.effortTier2Penalty ?? 90
  }::${effectiveSelectorInput.scoringWeights.weekdayExtraDistancePenalty}::${
    effectiveSelectorInput.scoringWeights.maxCombinedAmbientAffinity
  }::${effectiveSelectorInput.scoringWeights.clubScoreDelta ?? 0}::${orderRefreshSeq}`;

  // Horizontal pager pages: all active days for the chosen scope, plus the currently selected
  // date inserted chronologically if it temporarily has 0 events at that scope.
  // Freezes the card order of the currently viewed day so rating an artist never makes
  // cards jump under the user's finger; refreshes on day change, scope change, or view focus.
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
    setRadarSelectedDateKey(activeSections[0].dateKey);
  }, [activeSections, selectedDateKey]);

  // Programmatically scroll pager when pages/selectedDateKey change (e.g. scope switch or return from Calendar),
  // NEVER while the user is actively swiping horizontally.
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
    selectedDateKey ?? activeSections[0]?.dateKey ?? todayKey;

  const unfilteredSelectedDayEvents = useMemo(() => {
    if (!effectiveSelectedDateKey) return [];
    return unfilteredByDateKey.get(effectiveSelectedDateKey)?.events ?? [];
  }, [unfilteredByDateKey, effectiveSelectedDateKey]);

  const bandDeltas = useMemo(
    () => computeScopeBandDeltas(unfilteredSelectedDayEvents, palette),
    [unfilteredSelectedDayEvents, palette]
  );

  const selectDate = useCallback(
    (dateKey: string) => {
      if (dateKey < todayKey) return;
      isUserSwipingRef.current = false;
      setRadarSelectedDateKey(dateKey);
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
        setRadarSelectedDateKey(nextDateKey);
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

  const handleSelectScope = useCallback((nextScope: RadarScopeIndex) => {
    isUserSwipingRef.current = false;
    setRadarScopeIndex(nextScope);
  }, []);

  const handleExpandToEurope = useCallback(() => {
    isUserSwipingRef.current = false;
    setRadarScopeIndex(3);
  }, []);

  const handleOpenCalendar = useCallback(() => {
    navigation.navigate('Calendar', {
      initialDateKey: effectiveSelectedDateKey,
    });
  }, [navigation, effectiveSelectedDateKey]);

  const activePageIndex = pageIndexByDate.get(effectiveSelectedDateKey) ?? 0;
  const activeDaySection = pages[activePageIndex];
  const activeDayThermal = useMemo(() => {
    if (!activeDaySection || activeDaySection.events.length === 0) return null;
    const hasIdol = activeDaySection.events.some(
      (ev) => (ev.idolArtists?.length ?? 0) > 0
    );
    if (hasIdol && activeDaySection.maxScore >= 105) {
      return palette.thermal.peak;
    }
    const meta = palette.getEventAffinityMeta(activeDaySection.maxScore);
    if (meta.level === 'warm' || meta.level === 'hot' || meta.level === 'peak') {
      return palette.thermal[meta.level];
    }
    return null;
  }, [activeDaySection, palette]);

  const canStepPrev = activePageIndex > 0;
  const canStepNext = activePageIndex < pages.length - 1;
  const showTodayBtn = effectiveSelectedDateKey !== todayKey;

  const stepByDays = useCallback(
    (delta: -1 | 1) => {
      const nextIdx = activePageIndex + delta;
      const nextPage = pages[nextIdx];
      if (!nextPage || screenWidth <= 0) return;
      isUserSwipingRef.current = false;
      pendingScrollDateRef.current = null;
      selectedDateRef.current = nextPage.dateKey;
      lastScrolledTargetRef.current = { index: nextIdx, width: screenWidth };
      pagerRef.current?.scrollToOffset({
        offset: nextIdx * screenWidth,
        animated: true,
      });
      setRadarSelectedDateKey(nextPage.dateKey);
    },
    [activePageIndex, pages, screenWidth]
  );

  const handleStepPrev = useCallback(() => stepByDays(-1), [stepByDays]);
  const handleStepNext = useCallback(() => stepByDays(1), [stepByDays]);

  const handleJumpToday = useCallback(() => {
    selectDate(todayKey);
  }, [selectDate, todayKey]);

  const handlePullRefresh = useCallback(() => {
    if (manualRefreshing) return;
    setManualRefreshing(true);
    setDismissedOfflineSig(null);
    void refreshFeed({ force: true }).finally(() => {
      setManualRefreshing(false);
    });
  }, [manualRefreshing, refreshFeed]);

  const dayLabel = formatRadarDayLabel(effectiveSelectedDateKey, todayKey);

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

  const listBottomPadding =
    SPACING.xl + (audioPlayerActive ? FLOATING_AUDIO_PLAYER_CLEARANCE : 0);

  const renderDayPage = useCallback(
    ({ item: section }: { item: RadarDaySection }) => {
      const isEmpty = section.events.length === 0;
      const unfilteredCount =
        unfilteredByDateKey.get(section.dateKey)?.events.length ??
        section.events.length;
      const nextActiveDay = isEmpty
        ? activeSections.find((s) => s.dateKey > section.dateKey)?.dateKey ??
          activeSections.find((s) => s.dateKey < section.dateKey)?.dateKey ??
          null
        : null;
      return (
        <DayPage
          section={section}
          width={screenWidth}
          listBottomPadding={listBottomPadding}
          homeCity={selectorInput.homeLocation.city}
          scopeIndex={scopeIndex}
          orderRefreshSeq={orderRefreshSeq}
          unfilteredCount={unfilteredCount}
          hasAnyActiveSections={isEmpty ? activeSections.length > 0 : true}
          hasAnyUnfilteredSections={unfilteredDaySections.length > 0}
          nextActiveDay={nextActiveDay}
          todayKey={todayKey}
          onPressEvent={handleOpenEvent}
          onPressArtist={handleOpenArtist}
          onToggleArtistStatus={toggleArtistStatus}
          onToggleIntent={toggleEventIntent}
          onExpandToEurope={handleExpandToEurope}
          onSelectDate={selectDate}
          onOpenTuner={openTuner}
          isRefreshing={manualRefreshing}
          onPullRefresh={handlePullRefresh}
        />
      );
    },
    [
      screenWidth,
      listBottomPadding,
      selectorInput.homeLocation.city,
      scopeIndex,
      orderRefreshSeq,
      unfilteredByDateKey,
      unfilteredDaySections.length,
      activeSections,
      todayKey,
      handleOpenEvent,
      handleOpenArtist,
      toggleArtistStatus,
      toggleEventIntent,
      handleExpandToEurope,
      selectDate,
      openTuner,
      manualRefreshing,
      handlePullRefresh,
    ]
  );

  return (
    <View style={styles.root}>
      {/* Cabecera fija de 2 filas: Fila 1 (Alcance acumulativo) + Fila 2 (Día clickable -> Calendario) */}
      <View style={[styles.fixedHeader, { paddingTop: insets.top }]}>
        <ScopeFilterBar
          activeScopeIndex={scopeIndex}
          bandDeltas={bandDeltas}
          onSelectScope={handleSelectScope}
        />

        <View style={styles.dayBarRow}>
          <Pressable
            onPress={handleStepPrev}
            disabled={!canStepPrev}
            hitSlop={6}
            style={({ pressed }) => [
              styles.dayStepBtn,
              !canStepPrev && styles.dayStepBtnDisabled,
              pressed && canStepPrev && styles.dayTriggerPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Día anterior"
          >
            <Ionicons
              name="chevron-back"
              size={17}
              color={COLORS.textPrimary}
            />
          </Pressable>

          <Pressable
            onPress={handleOpenCalendar}
            style={({ pressed }) => [
              styles.dayTrigger,
              activeDayThermal && {
                backgroundColor: activeDayThermal.cellBg,
                borderColor: activeDayThermal.cellBorder,
              },
              pressed && styles.dayTriggerPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel={`Día seleccionado ${dayLabel}. Abrir calendario`}
          >
            <Ionicons
              name="calendar-outline"
              size={16}
              color={
                activeDayThermal ? activeDayThermal.solid : COLORS.textSecondary
              }
            />
            <Text style={styles.dayTriggerText} numberOfLines={1}>
              {dayLabel}
            </Text>
          </Pressable>

          <Pressable
            onPress={handleStepNext}
            disabled={!canStepNext}
            hitSlop={6}
            style={({ pressed }) => [
              styles.dayStepBtn,
              !canStepNext && styles.dayStepBtnDisabled,
              pressed && canStepNext && styles.dayTriggerPressed,
            ]}
            accessibilityRole="button"
            accessibilityLabel="Día siguiente"
          >
            <Ionicons
              name="chevron-forward"
              size={17}
              color={COLORS.textPrimary}
            />
          </Pressable>

          {showTodayBtn && (
            <Pressable
              onPress={handleJumpToday}
              hitSlop={6}
              style={({ pressed }) => [
                styles.todayBtn,
                pressed && styles.dayTriggerPressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Volver a hoy"
            >
              <Ionicons
                name="today-outline"
                size={17}
                color={COLORS.textPrimary}
              />
            </Pressable>
          )}
        </View>
      </View>

      {/* Indicador discreto cuando el catálogo está en modo offline o demo */}
      {showFeedNotice && (
        <View style={styles.feedNoticeWrap}>
          <View style={styles.feedNoticeBar}>
            <Ionicons
              name={
                feedStatus.origin === 'emergency_mock'
                  ? 'flask-outline'
                  : 'cloud-offline-outline'
              }
              size={14}
              color={COLORS.textSecondary}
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
                <ActivityIndicator size="small" color={COLORS.accent} />
              ) : (
                <Text style={styles.feedNoticeRetryText}>REINTENTAR</Text>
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

      {/* Pager horizontal nativo por días */}
      <View style={styles.contentWrap}>
        {isBootLoading ? (
          <RadarColdBootPlaceholder bottomPadding={listBottomPadding} />
        ) : (
          <FlatList
            ref={pagerRef}
            data={pages}
            keyExtractor={(item) => item.dateKey}
            horizontal
            pagingEnabled
            scrollEnabled={!isFaderDragging}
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

      {/* Mensaje de bienvenida único tras completar el tutorial */}
      {welcomeMounted && (
        <Animated.View
          pointerEvents="box-none"
          style={[
            styles.tourOverlayHost,
            {
              bottom:
                SPACING.md +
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
              <Text style={styles.tourBadgeText}>RADAR CALIBRADO</Text>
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
              Sigue afinando tus gustos valorando artistas y marcando VOY en
              conciertos para que el Radar afine cada día más tus
              recomendaciones.
            </Text>

            <View style={styles.tourFooter}>
              <Pressable
                onPress={markRadarTourSeen}
                style={({ pressed }) => [
                  styles.tourNextBtn,
                  pressed && styles.pressed,
                ]}
              >
                <Text style={styles.tourNextBtnText}>EMPEZAR A EXPLORAR</Text>
              </Pressable>
            </View>
          </View>
        </Animated.View>
      )}
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  fixedHeader: {
    backgroundColor: COLORS.background,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  dayBarRow: {
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingHorizontal: SPACING.md,
    backgroundColor: COLORS.background,
  },
  dayStepBtn: {
    width: 34,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  dayStepBtnDisabled: {
    opacity: 0.28,
  },
  dayTrigger: {
    width: 194,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 7,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  dayTriggerPressed: {
    backgroundColor: COLORS.surfaceElevated,
    borderColor: COLORS.accent,
  },
  dayTriggerText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16.5,
    lineHeight: 19,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  todayBtn: {
    width: 34,
    height: 36,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  contentWrap: {
    flex: 1,
  },
  feedNoticeWrap: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
  },
  feedNoticeBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 10,
    paddingVertical: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  feedNoticeText: {
    flex: 1,
    fontSize: 12,
    color: COLORS.textSecondary,
  },
  feedNoticeRetryBtn: {
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surfaceElevated,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  feedNoticeRetryText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11.5,
    letterSpacing: 0.7,
    color: COLORS.textPrimary,
  },
  bootWrap: {
    flex: 1,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.md,
  },
  bootHero: {
    alignItems: 'center',
    paddingVertical: SPACING.md,
    marginBottom: SPACING.sm,
    gap: 6,
  },
  bootRadarOrb: {
    width: 56,
    height: 56,
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 4,
  },
  bootRadarPulse: {
    position: 'absolute',
    width: 50,
    height: 50,
    borderRadius: 25,
    borderWidth: 1.5,
    borderColor: COLORS.accent,
    backgroundColor: COLORS.accentSoft,
  },
  bootRadarCore: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.textPrimary,
    letterSpacing: 1.0,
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
    borderLeftWidth: 4,
    borderLeftColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
    paddingHorizontal: SPACING.md,
    paddingVertical: 12,
    gap: 8,
  },
  bootSkeletonTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  bootSkeletonBar: {
    borderRadius: RADIUS.xs,
    backgroundColor: 'rgba(255, 255, 255, 0.08)',
  },
  bootSkeletonPill: {
    borderRadius: RADIUS.xs,
    backgroundColor: 'rgba(255, 255, 255, 0.06)',
  },
  pageContainer: {
    flex: 1,
  },
  listContent: {
    paddingHorizontal: 16,
    paddingTop: 14,
  },
  negativeToggleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    height: 42,
    marginTop: 2,
    marginBottom: 8,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  negativeToggleText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.9,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  emptyBox: {
    alignItems: 'center',
    paddingVertical: 56,
    paddingHorizontal: SPACING.xl,
    gap: SPACING.sm,
  },
  emptyTitle: {
    ...TYPOGRAPHY.sectionTitle,
    color: COLORS.textPrimary,
    textAlign: 'center',
    letterSpacing: 0.8,
  },
  emptySubtitle: {
    fontSize: 14.5,
    color: COLORS.textMuted,
    textAlign: 'center',
    lineHeight: 21,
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
    justifyContent: 'center',
    backgroundColor: COLORS.accent,
    paddingHorizontal: 18,
    height: 42,
    borderRadius: RADIUS.sm,
  },
  primaryActionText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15.5,
    letterSpacing: 0.9,
    color: COLORS.onAccent,
  },
  secondaryActionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    height: 42,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    backgroundColor: COLORS.surface,
  },
  secondaryActionText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15.5,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  pressed: {
    opacity: 0.72,
  },
  tourOverlayHost: {
    position: 'absolute',
    left: SPACING.md,
    right: SPACING.md,
    zIndex: 40,
  },
  tourCard: {
    backgroundColor: COLORS.surfaceElevated,
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    padding: SPACING.md,
    gap: 8,
  },
  tourHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  tourBadgeText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11.5,
    letterSpacing: 1.0,
    color: COLORS.textSecondary,
  },
  tourTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 18,
    lineHeight: 21,
    color: COLORS.textPrimary,
  },
  tourBody: {
    fontSize: 13,
    color: COLORS.textSecondary,
    lineHeight: 19,
  },
  tourFooter: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'flex-end',
    marginTop: 4,
  },
  tourNextBtn: {
    backgroundColor: COLORS.accent,
    paddingHorizontal: 16,
    height: 36,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tourNextBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13.5,
    letterSpacing: 0.9,
    color: COLORS.onAccent,
  },
});
