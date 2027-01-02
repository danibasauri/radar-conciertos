import { Ionicons } from '@expo/vector-icons';
import {
  useNavigation,
  useRoute,
  type RouteProp,
} from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  computeScopeBandDeltas,
  ScopeFilterBar,
} from '../components/ScopeFilterBar';
import type { RootStackParamList } from '../navigation/navigationService';
import { buildMonthlyHeatmap } from '../scoring';
import {
  useAppReady,
  useScoringSelectorInput,
} from '../state/AppStateContext';
import { useIsAudioPreviewActive } from '../state/AudioPreviewContext';
import {
  useAffinityPalette,
  type ActiveAffinityPalette,
} from '../state/paletteState';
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
  FONT_FAMILIES,
  LAYOUT,
  RADIUS,
  SPACING,
  TABULAR_NUMS,
} from '../theme';
import type {
  MonthHeatmapData,
  MonthHeatmapDay,
  RadarDayEventItem,
} from '../types';
import {
  formatEventTime,
  formatMonthYear,
  formatRadarDayLabel,
} from '../utils/format';
import { useTodayDateKey } from '../utils/useTodayDateKey';

type NavProp = NativeStackNavigationProp<RootStackParamList>;
type CalendarRoute = RouteProp<RootStackParamList, 'Calendar'>;

const WEEKDAY_LABELS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'] as const;
const CELL_HEIGHT = 44;
const WEEK_ROW_GAP = 6;
const MONTH_TITLE_HEIGHT = 32;
const MONTH_BOTTOM_SPACING = 22;
/** Threshold for warm/hot/peak (`>= +1`) preview events in the bottom drawer (`PINTA BIEN`+). */
const WARM_MIN_SCORE = 55;

interface MonthBlock {
  key: string;
  label: string;
  heatmap: MonthHeatmapData;
  weeks: Array<Array<MonthHeatmapDay | null>>;
  height: number;
}

function parseYearMonth(dateKey: string): { year: number; month: number } | null {
  const match = dateKey.match(/^(\d{4})-(\d{2})/);
  if (!match) return null;
  return {
    year: Number.parseInt(match[1], 10),
    month: Number.parseInt(match[2], 10),
  };
}

function monthToSerial(year: number, month: number): number {
  return year * 12 + (month - 1);
}

function serialToYearMonth(serial: number): { year: number; month: number } {
  const year = Math.floor(serial / 12);
  const month = (serial % 12) + 1;
  return { year, month };
}

interface MonthBlockRowProps {
  item: MonthBlock;
  selectedDateKey: string;
  todayKey: string;
  voyDateKeys: ReadonlySet<string>;
  palette: ActiveAffinityPalette;
  onSelectDay: (dateKey: string) => void;
}

const MonthBlockRow = React.memo<MonthBlockRowProps>(
  ({ item, selectedDateKey, todayKey, voyDateKeys, palette, onSelectDay }) => (
    <View style={[styles.monthBlock, { height: item.height }]}>
      <View style={styles.monthTitleRow}>
        <Text style={styles.monthTitle}>{item.label.toUpperCase()}</Text>
      </View>

      <View style={styles.grid}>
        {item.weeks.map((week, weekIdx) => (
          <View key={`${item.key}-w-${weekIdx}`} style={styles.weekRow}>
            {week.map((day, dayIdx) => {
              if (!day) {
                return (
                  <View
                    key={`${item.key}-e-${weekIdx}-${dayIdx}`}
                    style={styles.emptyCell}
                  />
                );
              }

              const isPast = day.dateKey < todayKey;
              const hasEvents = !isPast && day.eventCount > 0;
              const isSelected = !isPast && selectedDateKey === day.dateKey;
              const isToday = day.dateKey === todayKey;
              const hasVoy = !isPast && voyDateKeys.has(day.dateKey);

              if (isPast) {
                return (
                  <View
                    key={day.dateKey}
                    style={[styles.dayCell, styles.dayCellPast]}
                    accessibilityLabel={`${day.dayOfMonth} ${item.label}, día pasado`}
                  >
                    <Text style={[styles.dayNumber, styles.dayNumberPast]}>
                      {day.dayOfMonth}
                    </Text>
                  </View>
                );
              }

              // Calibrated Option A thermal cell colors guaranteeing white number contrast
              const cellTier = hasEvents
                ? day.hasIdolArtist && day.maxScore >= 105
                  ? palette.thermal.peak
                  : palette.getEventAffinityMeta(day.maxScore)
                : null;

              return (
                <Pressable
                  key={day.dateKey}
                  onPress={() => onSelectDay(day.dateKey)}
                  style={({ pressed }) => [
                    styles.dayCell,
                    cellTier
                      ? {
                          backgroundColor: cellTier.cellBg,
                          borderColor: cellTier.cellBorder,
                        }
                      : styles.dayCellEmpty,
                    isToday && !isSelected && styles.dayCellToday,
                    isSelected && styles.dayCellSelected,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${day.dayOfMonth} ${item.label}, ${day.eventCount} ${
                    day.eventCount === 1 ? 'evento' : 'eventos'
                  }${hasVoy ? ', marcado Voy' : ''}`}
                >
                  <Text
                    style={[
                      styles.dayNumber,
                      !hasEvents && styles.dayNumberMuted,
                    ]}
                  >
                    {day.dayOfMonth}
                  </Text>

                  {hasVoy && <View style={styles.voyDot} />}
                </Pressable>
              );
            })}
          </View>
        ))}
      </View>
    </View>
  )
);

interface DrawerEventRowProps {
  item: RadarDayEventItem;
  homeCity: string;
  palette: ActiveAffinityPalette;
  onPressEvent: (eventId: string, forDay?: string) => void;
}

const DrawerEventRow = React.memo<DrawerEventRowProps>(
  ({ item, homeCity, palette, onPressEvent }) => {
    const affinity = palette.getEventAffinityMeta(item.score);
    const isPeakIdol =
      item.lineupArtists.length <= 1 && item.primaryArtist.status === 'idol';
    const barColor = isPeakIdol ? palette.thermal.peak.solid : affinity.barColor;
    const isMultiArtist =
      item.event.kind === 'festival' ||
      item.event.lineup.length > 1 ||
      item.lineupArtists.length > 1;
    const title = isMultiArtist ? item.event.title : item.primaryArtist.name;
    const isLocalCity =
      item.venue.city.trim().toLowerCase() === homeCity.trim().toLowerCase() ||
      item.distanceKm <= 20;
    const place = isLocalCity
      ? item.venue.name
      : `${item.venue.name} · ${item.venue.city}`;
    const time = formatEventTime(item.event.startsAt);
    const isVoy = item.event.intent === 'interested';

    return (
      <Pressable
        onPress={() =>
          onPressEvent(
            item.event.id,
            item.totalDays > 1 ? item.dateKey : undefined
          )
        }
        style={({ pressed }) => [
          styles.previewCard,
          pressed && styles.pressed,
        ]}
        accessibilityRole="button"
        accessibilityLabel={`${title}, ${place}, ${affinity.label}`}
      >
        <View style={[styles.previewThermalBar, { backgroundColor: barColor }]} />
        <View style={styles.previewBody}>
          <View style={styles.previewMainCol}>
            <Text style={styles.previewTitle} numberOfLines={1}>
              {title}
            </Text>
            <Text style={styles.previewMeta} numberOfLines={1}>
              {time ? `${place} · ${time}` : place}
            </Text>
          </View>

          <View style={styles.previewRightCol}>
            <Text
              style={[
                styles.previewAffinity,
                {
                  color: isPeakIdol
                    ? palette.thermal.peak.solid
                    : affinity.textColor,
                },
              ]}
              numberOfLines={1}
            >
              {affinity.label}
            </Text>
            {isVoy && (
              <View style={styles.previewVoyBadge}>
                <Text style={styles.previewVoyText}>VOY</Text>
              </View>
            )}
          </View>
        </View>
      </Pressable>
    );
  }
);

export const CalendarScreen: React.FC = () => {
  const navigation = useNavigation<NavProp>();
  const route = useRoute<CalendarRoute>();
  const insets = useSafeAreaInsets();
  const ready = useAppReady();
  const audioPlayerActive = useIsAudioPreviewActive();
  const palette = useAffinityPalette();
  const selectorInput = useScoringSelectorInput({ pauseWhileTunerOpen: true });
  const todayKey = useTodayDateKey();

  const scopeIndex = useRadarScopeIndex();
  const sharedRadarDateKey = useRadarSelectedDateKey();
  const maxEffortTier = getMaxEffortTierForScope(scopeIndex);

  const initialDate =
    route.params?.initialDateKey ?? sharedRadarDateKey ?? todayKey;
  const [previewDateKey, setPreviewDateKey] = useState<string>(
    initialDate >= todayKey ? initialDate : todayKey
  );

  const monthsListRef = useRef<FlatList<MonthBlock> | null>(null);
  const previewScrollRef = useRef<React.ComponentRef<typeof ScrollView> | null>(
    null
  );
  const [drawerScrolledToEnd, setDrawerScrolledToEnd] = useState(false);

  const unfilteredDaySections = useMemo(() => {
    if (!ready) return [];
    return selectRadarByDay(selectorInput, {
      filter: 'all',
      maxDistanceKm: null,
      fromDateKey: todayKey,
      includeDistantNoise: true,
    });
  }, [ready, selectorInput, todayKey]);

  const filteredDaySections = useMemo(
    () =>
      filterDaySectionsByEffort(
        unfilteredDaySections,
        maxEffortTier,
        selectorInput.scoringWeights
      ),
    [unfilteredDaySections, maxEffortTier, selectorInput.scoringWeights]
  );

  const unfilteredByDateKey = useMemo(
    () => new Map(unfilteredDaySections.map((s) => [s.dateKey, s])),
    [unfilteredDaySections]
  );

  const filteredByDateKey = useMemo(
    () => new Map(filteredDaySections.map((s) => [s.dateKey, s])),
    [filteredDaySections]
  );

  const voyDateKeys = useMemo(() => {
    const set = new Set<string>();
    for (const section of filteredDaySections) {
      if (section.events.some((item) => item.event.intent === 'interested')) {
        set.add(section.dateKey);
      }
    }
    return set;
  }, [filteredDaySections]);

  const { months, offsets } = useMemo(() => {
    const todayYm = parseYearMonth(todayKey) ?? {
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1,
    };
    const lastEventYm =
      unfilteredDaySections.length > 0
        ? parseYearMonth(
            unfilteredDaySections[unfilteredDaySections.length - 1].dateKey
          )
        : null;

    const startSerial = monthToSerial(todayYm.year, todayYm.month);
    const minEndSerial = startSerial + 11;
    const eventEndSerial = lastEventYm
      ? monthToSerial(lastEventYm.year, lastEventYm.month) + 1
      : minEndSerial;
    const endSerial = Math.min(
      startSerial + 18,
      Math.max(minEndSerial, eventEndSerial)
    );

    const sectionByDate = new Map(
      filteredDaySections
        .filter((s) => s.dateKey >= todayKey)
        .map((s) => [s.dateKey, s])
    );

    const built: MonthBlock[] = [];
    const builtOffsets: number[] = [];
    let runningOffset = 0;

    for (let s = startSerial; s <= endSerial; s += 1) {
      const { year, month } = serialToYearMonth(s);
      const heatmap = buildMonthlyHeatmap(
        filteredDaySections,
        year,
        month,
        selectorInput.scoringWeights,
        sectionByDate
      );

      const cells: Array<MonthHeatmapDay | null> = [];
      for (let i = 0; i < heatmap.leadingEmptyCells; i += 1) {
        cells.push(null);
      }
      for (const day of heatmap.days) {
        cells.push(day);
      }
      while (cells.length % 7 !== 0) {
        cells.push(null);
      }

      const weeks: Array<Array<MonthHeatmapDay | null>> = [];
      for (let i = 0; i < cells.length; i += 7) {
        weeks.push(cells.slice(i, i + 7));
      }

      const gridHeight =
        weeks.length * CELL_HEIGHT +
        Math.max(0, weeks.length - 1) * WEEK_ROW_GAP;
      const height = MONTH_TITLE_HEIGHT + gridHeight + MONTH_BOTTOM_SPACING;

      builtOffsets.push(runningOffset);
      runningOffset += height;

      built.push({
        key: `${year}-${String(month).padStart(2, '0')}`,
        label: formatMonthYear(year, month),
        heatmap,
        weeks,
        height,
      });
    }

    return { months: built, offsets: builtOffsets };
  }, [
    filteredDaySections,
    unfilteredDaySections,
    todayKey,
    selectorInput.scoringWeights,
  ]);

  const initialScrollIndex = useMemo(() => {
    const targetYm = parseYearMonth(initialDate) ?? parseYearMonth(todayKey);
    const targetKey = targetYm
      ? `${targetYm.year}-${String(targetYm.month).padStart(2, '0')}`
      : null;
    const idx = targetKey ? months.findIndex((m) => m.key === targetKey) : 0;
    return idx >= 0 ? idx : 0;
  }, [months, initialDate, todayKey]);

  const initialLabel = months[initialScrollIndex]?.label ?? '';
  const todayMonthLabel = months[0]?.label ?? '';
  const [stickyMonthLabel, setStickyMonthLabel] = useState(initialLabel);
  const stickyLabelRef = useRef(initialLabel);

  useEffect(() => {
    stickyLabelRef.current = initialLabel;
    setStickyMonthLabel(initialLabel);
  }, [initialLabel]);

  const showTodayBtn =
    previewDateKey !== todayKey || stickyMonthLabel !== todayMonthLabel;

  const handleScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const scrollY = e.nativeEvent.contentOffset.y;
      let activeIdx = 0;
      for (let i = 0; i < months.length; i += 1) {
        const blockBottom = offsets[i] + months[i].height;
        if (blockBottom > scrollY + MONTH_TITLE_HEIGHT) {
          activeIdx = i;
          break;
        }
      }
      const nextLabel = months[activeIdx]?.label;
      if (nextLabel && nextLabel !== stickyLabelRef.current) {
        stickyLabelRef.current = nextLabel;
        setStickyMonthLabel(nextLabel);
      }
    },
    [months, offsets]
  );

  const handleSelectScope = useCallback((nextScope: RadarScopeIndex) => {
    setRadarScopeIndex(nextScope);
  }, []);

  const handleSelectDay = useCallback(
    (dateKey: string) => {
      if (dateKey < todayKey) return;
      setPreviewDateKey(dateKey);
    },
    [todayKey]
  );

  const handleJumpToday = useCallback(() => {
    setPreviewDateKey(todayKey);
    monthsListRef.current?.scrollToOffset({ offset: 0, animated: true });
  }, [todayKey]);

  const handleGoToDay = useCallback(() => {
    setRadarSelectedDateKey(previewDateKey);
    navigation.goBack();
  }, [previewDateKey, navigation]);

  const handleScrollToIndexFailed = useCallback(
    (info: { index: number }) => {
      const offset = offsets[info.index] ?? 0;
      monthsListRef.current?.scrollToOffset({ offset, animated: false });
    },
    [offsets]
  );

  const handleOpenEvent = useCallback(
    (eventId: string, forDay?: string) => {
      navigation.navigate('MainTabs', {
        screen: 'Radar',
        params: { screen: 'EventDetail', params: { eventId, forDay } },
      });
    },
    [navigation]
  );

  const unfilteredPreviewEvents = useMemo(
    () => unfilteredByDateKey.get(previewDateKey)?.events ?? [],
    [unfilteredByDateKey, previewDateKey]
  );

  const bandDeltas = useMemo(
    () => computeScopeBandDeltas(unfilteredPreviewEvents, palette),
    [unfilteredPreviewEvents, palette]
  );

  const previewDayAllEvents = useMemo(
    () => filteredByDateKey.get(previewDateKey)?.events ?? [],
    [filteredByDateKey, previewDateKey]
  );

  // Bottom drawer shows ONLY warm, hot, and peak (`>= +1`) events for the selected day
  const warmAndHotEvents = useMemo(
    () =>
      previewDayAllEvents.filter(
        (ev) => ev.score >= WARM_MIN_SCORE || (ev.idolArtists?.length ?? 0) > 0
      ),
    [previewDayAllEvents]
  );

  useEffect(() => {
    setDrawerScrolledToEnd(false);
    previewScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [previewDateKey, scopeIndex]);

  const handlePreviewScroll = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const { contentOffset, contentSize, layoutMeasurement } = e.nativeEvent;
      const atEnd =
        contentOffset.y + layoutMeasurement.height >= contentSize.height - 6;
      setDrawerScrolledToEnd((prev) => (prev === atEnd ? prev : atEnd));
    },
    []
  );

  const showDrawerBottomFade =
    warmAndHotEvents.length > 3 && !drawerScrolledToEnd;

  const renderMonth = useCallback(
    ({ item }: { item: MonthBlock }) => (
      <MonthBlockRow
        item={item}
        selectedDateKey={previewDateKey}
        todayKey={todayKey}
        voyDateKeys={voyDateKeys}
        palette={palette}
        onSelectDay={handleSelectDay}
      />
    ),
    [previewDateKey, todayKey, voyDateKeys, palette, handleSelectDay]
  );

  const activeScopeLabel = RADAR_SCOPES[scopeIndex].label;
  const previewDayTitle = formatRadarDayLabel(previewDateKey, todayKey);
  const drawerBottomPadding = audioPlayerActive
    ? insets.bottom + LAYOUT.miniPlayerHeight + 14
    : Math.max(insets.bottom, 14);

  return (
    <View style={styles.root}>
      {/* Cabecera superior: Volver + Mes sticky + Hoy */}
      <View style={[styles.topBar, { paddingTop: insets.top + 6 }]}>
        <View style={styles.topBarLeft}>
          <Pressable
            onPress={() => navigation.goBack()}
            hitSlop={10}
            style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Volver al Radar"
          >
            <Ionicons
              name="chevron-back"
              size={20}
              color={COLORS.textPrimary}
            />
          </Pressable>
          <Text style={styles.stickyMonthTitle} numberOfLines={1}>
            {stickyMonthLabel.toUpperCase()}
          </Text>
        </View>

        {showTodayBtn && (
          <Pressable
            onPress={handleJumpToday}
            hitSlop={6}
            style={({ pressed }) => [styles.todayBtn, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Ir a hoy"
          >
            <Ionicons
              name="today-outline"
              size={14}
              color={COLORS.textPrimary}
            />
            <Text style={styles.todayBtnText}>HOY</Text>
          </Pressable>
        )}
      </View>

      {/* Fila 1 idéntica a RadarScreen: filtro acumulativo de 4 alcances */}
      <ScopeFilterBar
        activeScopeIndex={scopeIndex}
        bandDeltas={bandDeltas}
        onSelectScope={handleSelectScope}
      />

      {/* Cabecera de días de la semana (sin leyenda de colores) */}
      <View style={styles.weekHeaderRow}>
        {WEEKDAY_LABELS.map((label) => (
          <View key={label} style={styles.weekdayCell}>
            <Text style={styles.weekdayText}>{label}</Text>
          </View>
        ))}
      </View>

      {/* Cuadrícula térmica limpia (Opción A) */}
      <FlatList
        ref={monthsListRef}
        style={styles.monthsList}
        data={months}
        keyExtractor={(item) => item.key}
        initialScrollIndex={initialScrollIndex}
        getItemLayout={(_, index) => ({
          length: months[index]?.height ?? 260,
          offset: offsets[index] ?? 0,
          index,
        })}
        initialNumToRender={2}
        maxToRenderPerBatch={2}
        windowSize={3}
        updateCellsBatchingPeriod={40}
        removeClippedSubviews
        onScroll={handleScroll}
        onScrollToIndexFailed={handleScrollToIndexFailed}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.monthsContent}
        renderItem={renderMonth}
      />

      {/* Cajón inferior fijo: preview compacta (>= +1, 3+ tarjetas con asomo de la 4ª) + CTA grande Stark White */}
      <View style={[styles.drawer, { paddingBottom: drawerBottomPadding }]}>
        <View style={styles.drawerHeader}>
          <Text style={styles.drawerDayLabel} numberOfLines={1}>
            {previewDayTitle}
          </Text>
          {warmAndHotEvents.length > 0 && (
            <Text style={styles.drawerCountMeta}>
              {warmAndHotEvents.length}{' '}
              {warmAndHotEvents.length === 1 ? 'SEÑAL' : 'SEÑALES'}
            </Text>
          )}
        </View>

        {warmAndHotEvents.length > 0 ? (
          <View style={styles.previewScrollWrap}>
            <ScrollView
              ref={previewScrollRef}
              style={styles.previewScroll}
              contentContainerStyle={styles.previewList}
              showsVerticalScrollIndicator
              indicatorStyle="white"
              onScroll={handlePreviewScroll}
              scrollEventThrottle={32}
            >
              {warmAndHotEvents.map((ev) => (
                <DrawerEventRow
                  key={`${ev.dateKey}::${ev.event.id}`}
                  item={ev}
                  homeCity={selectorInput.homeLocation.city}
                  palette={palette}
                  onPressEvent={handleOpenEvent}
                />
              ))}
            </ScrollView>
            {showDrawerBottomFade && (
              <View pointerEvents="none" style={styles.previewBottomFade} />
            )}
          </View>
        ) : (
          <View style={styles.drawerEmpty}>
            <Text style={styles.drawerEmptyText} numberOfLines={1}>
              {previewDayAllEvents.length > 0
                ? `Sin señal fuerte (${previewDayAllEvents.length} en radar)`
                : `Sin planes en ${activeScopeLabel} este día`}
            </Text>
          </View>
        )}

        <Pressable
          onPress={handleGoToDay}
          style={({ pressed }) => [styles.ctaBtn, pressed && styles.ctaPressed]}
          accessibilityRole="button"
          accessibilityLabel={`Ir al día ${previewDayTitle}`}
        >
          <Text style={styles.ctaText}>IR AL DÍA</Text>
          <Ionicons name="arrow-forward" size={16} color={COLORS.onAccent} />
        </Pressable>
      </View>
    </View>
  );
};

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: COLORS.background,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: SPACING.md,
    paddingBottom: SPACING.sm,
    backgroundColor: COLORS.background,
  },
  topBarLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    minWidth: 0,
  },
  backBtn: {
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
  stickyMonthTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 21,
    lineHeight: 24,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
    flexShrink: 1,
  },
  todayBtn: {
    height: 34,
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 11,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  todayBtnText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 14,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
  },
  weekHeaderRow: {
    flexDirection: 'row',
    gap: WEEK_ROW_GAP,
    paddingHorizontal: SPACING.md,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  weekdayCell: {
    flex: 1,
    alignItems: 'center',
  },
  weekdayText: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 13,
    letterSpacing: 0.6,
    color: COLORS.textMuted,
  },
  monthsList: {
    flex: 1,
  },
  monthsContent: {
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.lg,
  },
  monthBlock: {
    paddingBottom: MONTH_BOTTOM_SPACING,
  },
  monthTitleRow: {
    height: MONTH_TITLE_HEIGHT,
    justifyContent: 'center',
  },
  monthTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 15,
    letterSpacing: 0.9,
    color: COLORS.textSecondary,
  },
  grid: {
    gap: WEEK_ROW_GAP,
  },
  weekRow: {
    flexDirection: 'row',
    gap: WEEK_ROW_GAP,
  },
  emptyCell: {
    flex: 1,
    height: CELL_HEIGHT,
  },
  dayCell: {
    flex: 1,
    height: CELL_HEIGHT,
    borderRadius: RADIUS.sm,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
    position: 'relative',
  },
  dayCellEmpty: {
    backgroundColor: '#0E0E13',
    borderColor: '#1E1E27',
  },
  dayCellPast: {
    backgroundColor: 'transparent',
    borderColor: 'rgba(255, 255, 255, 0.05)',
    opacity: 0.34,
  },
  dayCellToday: {
    borderColor: 'rgba(255, 255, 255, 0.50)',
    borderWidth: 1.5,
  },
  dayCellSelected: {
    borderColor: COLORS.accent,
    borderWidth: 2,
  },
  dayNumber: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 16,
    lineHeight: 19,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  dayNumberMuted: {
    fontFamily: FONT_FAMILIES.displayMedium,
    color: COLORS.textMuted,
  },
  dayNumberPast: {
    fontFamily: FONT_FAMILIES.displayMedium,
    color: COLORS.textMuted,
  },
  voyDot: {
    position: 'absolute',
    bottom: 4,
    width: 4.5,
    height: 4.5,
    borderRadius: RADIUS.dot,
    backgroundColor: COLORS.accent,
  },
  drawer: {
    backgroundColor: COLORS.surfaceElevated,
    borderTopWidth: 1,
    borderTopColor: COLORS.borderStrong,
    paddingHorizontal: SPACING.lg,
    paddingTop: SPACING.md,
    gap: 12,
  },
  drawerHeader: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    gap: SPACING.sm,
  },
  drawerDayLabel: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 18.5,
    lineHeight: 22,
    letterSpacing: 0.9,
    color: COLORS.textPrimary,
    ...TABULAR_NUMS,
  },
  drawerCountMeta: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 13.5,
    lineHeight: 16,
    letterSpacing: 0.9,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  previewScrollWrap: {
    position: 'relative',
  },
  previewScroll: {
    maxHeight: 232,
  },
  previewList: {
    gap: 8,
  },
  previewBottomFade: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 26,
    experimental_backgroundImage:
      'linear-gradient(to bottom, rgba(29, 29, 38, 0) 0%, #1D1D26 100%)',
  },
  previewCard: {
    flexDirection: 'row',
    backgroundColor: COLORS.surface,
    borderWidth: 1,
    borderColor: COLORS.border,
    borderRadius: RADIUS.sm,
    overflow: 'hidden',
  },
  previewThermalBar: {
    width: LAYOUT.thermalBarWidth,
    alignSelf: 'stretch',
  },
  previewBody: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 10,
  },
  previewMainCol: {
    flex: 1,
    minWidth: 0,
    gap: 2,
  },
  previewTitle: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17,
    lineHeight: 20,
    letterSpacing: 0.25,
    color: COLORS.textPrimary,
  },
  previewMeta: {
    fontSize: 13,
    lineHeight: 17,
    color: COLORS.textSecondary,
    ...TABULAR_NUMS,
  },
  previewRightCol: {
    alignItems: 'flex-end',
    gap: 4,
    flexShrink: 0,
  },
  previewAffinity: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 12.5,
    lineHeight: 15,
    letterSpacing: 0.75,
  },
  previewVoyBadge: {
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: RADIUS.xs,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: COLORS.borderStrong,
  },
  previewVoyText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 11,
    lineHeight: 13,
    letterSpacing: 0.7,
    color: COLORS.textPrimary,
  },
  drawerEmpty: {
    paddingVertical: 10,
  },
  drawerEmptyText: {
    fontSize: 14,
    color: COLORS.textMuted,
  },
  ctaBtn: {
    height: 50,
    flexDirection: 'row',
    gap: 7,
    borderRadius: RADIUS.sm,
    backgroundColor: COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaPressed: {
    opacity: 0.82,
  },
  ctaText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 17.5,
    lineHeight: 21,
    letterSpacing: 1.1,
    color: COLORS.onAccent,
  },
  pressed: {
    opacity: 0.72,
  },
});
