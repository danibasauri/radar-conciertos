import { Ionicons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  Text,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { buildMonthlyHeatmap, isFlameHeatIntensity } from '../scoring';
import { COLORS, RADIUS, SPACING } from '../theme';
import type {
  MonthHeatmapData,
  MonthHeatmapDay,
  RadarDaySection,
  ScoringWeights,
} from '../types';
import { formatMonthYear } from '../utils/format';
import { FlickerFlame, HotDayEntrancePop } from './GamificationEffects';

const WEEKDAY_LABELS = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const CELL_HEIGHT = 38;
const WEEK_ROW_GAP = 5;
const MONTH_TITLE_HEIGHT = 28;
const MONTH_BOTTOM_SPACING = 18;

interface MonthBlock {
  key: string;
  label: string;
  heatmap: MonthHeatmapData;
  weeks: Array<Array<MonthHeatmapDay | null>>;
  height: number;
}

interface MonthHeatmapCalendarProps {
  daySections: RadarDaySection[];
  selectedDateKey: string | null;
  todayKey: string;
  interestedDateKeys: Set<string>;
  scoringWeights: ScoringWeights;
  onSelectDay: (dateKey: string) => void;
  onClose: () => void;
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
  selectedDateKey: string | null;
  todayKey: string;
  interestedDateKeys: Set<string>;
  onSelectDay: (dateKey: string) => void;
}

const MonthBlockRow = React.memo<MonthBlockRowProps>(
  ({ item, selectedDateKey, todayKey, interestedDateKeys, onSelectDay }) => (
    <View style={[styles.monthBlock, { height: item.height }]}>
      <View style={styles.monthTitleRow}>
        <Text style={styles.monthTitle}>{item.label}</Text>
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
              const hasInterested = !isPast && interestedDateKeys.has(day.dateKey);
              const isHotDay =
                hasEvents && isFlameHeatIntensity(day.heatIntensity);
              const hasIdolDay = hasEvents && Boolean(day.hasIdolArtist);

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

              const dayButton = (
                <Pressable
                  onPress={() => onSelectDay(day.dateKey)}
                  style={({ pressed }) => [
                    styles.dayCell,
                    { backgroundColor: day.heatColor },
                    !hasEvents && styles.dayCellEmpty,
                    hasIdolDay && !isHotDay && !isSelected && styles.dayCellIdol,
                    isHotDay && !isSelected && styles.dayCellHot,
                    isToday && !isSelected && styles.dayCellToday,
                    isSelected && styles.dayCellSelected,
                    pressed && styles.pressed,
                  ]}
                  accessibilityRole="button"
                  accessibilityState={{ selected: isSelected }}
                  accessibilityLabel={`${day.dayOfMonth} ${item.label}, ${day.eventCount} eventos${hasIdolDay ? ', toca un ídolo' : ''}`}
                >
                  {hasIdolDay && (
                    <Ionicons
                      name="star"
                      size={8.5}
                      color={COLORS.idol}
                      style={styles.idolStarCorner}
                    />
                  )}
                  {isHotDay && (
                    <FlickerFlame
                      size={9}
                      color="rgba(255, 224, 150, 0.96)"
                      coreColor="#FFFFFF"
                      delayMs={(day.dayOfMonth % 6) * 55 + 120}
                      style={styles.hotFlameCorner}
                    />
                  )}
                  <Text
                    style={[
                      styles.dayNumber,
                      !hasEvents && styles.dayNumberMuted,
                      isHotDay && styles.dayNumberHot,
                    ]}
                  >
                    {day.dayOfMonth}
                  </Text>

                  {hasInterested && (
                    <View style={styles.cellIndicators}>
                      <View style={styles.interestedDot} />
                    </View>
                  )}
                </Pressable>
              );

              if (isHotDay) {
                return (
                  <HotDayEntrancePop
                    key={day.dateKey}
                    enabled
                    delayMs={(day.dayOfMonth % 6) * 35}
                    style={styles.hotCellWrap}
                  >
                    {dayButton}
                  </HotDayEntrancePop>
                );
              }

              return React.cloneElement(dayButton, { key: day.dateKey });
            })}
          </View>
        ))}
      </View>
    </View>
  )
);

export const MonthHeatmapCalendar: React.FC<MonthHeatmapCalendarProps> = ({
  daySections,
  selectedDateKey,
  todayKey,
  interestedDateKeys,
  scoringWeights,
  onSelectDay,
  onClose,
}) => {
  const insets = useSafeAreaInsets();

  const { months, offsets } = useMemo(() => {
    const todayYm = parseYearMonth(todayKey) ?? {
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1,
    };
    const lastEventYm =
      daySections.length > 0
        ? parseYearMonth(daySections[daySections.length - 1].dateKey)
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
      daySections
        .filter((s) => s.dateKey >= todayKey)
        .map((s) => [s.dateKey, s])
    );
    const built: MonthBlock[] = [];
    const builtOffsets: number[] = [];
    let runningOffset = 0;

    for (let s = startSerial; s <= endSerial; s += 1) {
      const { year, month } = serialToYearMonth(s);
      const heatmap = buildMonthlyHeatmap(
        daySections,
        year,
        month,
        scoringWeights,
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

    return {
      months: built,
      offsets: builtOffsets,
    };
  }, [daySections, todayKey, scoringWeights]);

  const initialScrollIndex = useMemo(() => {
    const targetYm = selectedDateKey
      ? parseYearMonth(selectedDateKey)
      : parseYearMonth(todayKey);
    const targetKey = targetYm
      ? `${targetYm.year}-${String(targetYm.month).padStart(2, '0')}`
      : null;
    const idx = targetKey ? months.findIndex((m) => m.key === targetKey) : 0;
    return idx >= 0 ? idx : 0;
  }, [months, selectedDateKey, todayKey]);

  const initialLabel = months[initialScrollIndex]?.label ?? '';
  const todayMonthLabel = months[0]?.label ?? '';
  const [stickyMonthLabel, setStickyMonthLabel] = useState(initialLabel);
  const stickyLabelRef = useRef(initialLabel);
  const showCalendarTodayBtn =
    selectedDateKey !== todayKey || stickyMonthLabel !== todayMonthLabel;

  useEffect(() => {
    stickyLabelRef.current = initialLabel;
    setStickyMonthLabel(initialLabel);
  }, [initialLabel]);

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

  const renderMonth = useCallback(
    ({ item }: { item: MonthBlock }) => (
      <MonthBlockRow
        item={item}
        selectedDateKey={selectedDateKey}
        todayKey={todayKey}
        interestedDateKeys={interestedDateKeys}
        onSelectDay={onSelectDay}
      />
    ),
    [selectedDateKey, todayKey, interestedDateKeys, onSelectDay]
  );

  return (
    <View
      style={[
        styles.sheet,
        { paddingBottom: Math.max(insets.bottom, SPACING.md) },
      ]}
    >
      {/* Cabecera con el mes visible en sticky + botón Hoy + cerrar */}
      <View style={styles.sheetHeader}>
        <Text style={styles.sheetTitle}>{stickyMonthLabel}</Text>
        <View style={styles.sheetHeaderActions}>
          {showCalendarTodayBtn && (
            <Pressable
              onPress={() => onSelectDay(todayKey)}
              hitSlop={6}
              style={({ pressed }) => [
                styles.todaySheetBtn,
                pressed && styles.pressed,
              ]}
              accessibilityRole="button"
              accessibilityLabel="Ir a hoy"
            >
              <Ionicons
                name="return-up-back"
                size={13}
                color="#D8CEFF"
              />
              <Text style={styles.todaySheetBtnText}>Hoy</Text>
            </Pressable>
          )}
          <Pressable
            onPress={onClose}
            hitSlop={8}
            style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            accessibilityLabel="Cerrar calendario"
          >
            <Ionicons name="close" size={18} color={COLORS.textMuted} />
          </Pressable>
        </View>
      </View>

      {/* Cabecera fija L M X J V S D */}
      <View style={styles.weekHeaderRow}>
        {WEEKDAY_LABELS.map((label) => (
          <View key={label} style={styles.weekdayCell}>
            <Text style={styles.weekdayText}>{label}</Text>
          </View>
        ))}
      </View>

      {/* Lista vertical optimizada (solo 2-3 meses montados inicialmente para apertura instantánea) */}
      <FlatList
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
        removeClippedSubviews
        onScroll={handleScroll}
        scrollEventThrottle={32}
        showsVerticalScrollIndicator={false}
        contentContainerStyle={styles.monthsContent}
        renderItem={renderMonth}
      />
    </View>
  );
};

const styles = StyleSheet.create({
  sheet: {
    height: '72%',
    backgroundColor: COLORS.surface,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    paddingHorizontal: SPACING.md,
    paddingTop: SPACING.sm,
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingVertical: 6,
  },
  sheetTitle: {
    fontSize: 16,
    fontWeight: '800',
    color: COLORS.text,
  },
  sheetHeaderActions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  todaySheetBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    height: 28,
    paddingHorizontal: 10,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.accentSoft,
    borderWidth: 1,
    borderColor: 'rgba(124, 92, 255, 0.4)',
  },
  todaySheetBtnText: {
    fontSize: 12,
    fontWeight: '700',
    color: '#D8CEFF',
  },
  closeBtn: {
    width: 28,
    height: 28,
    borderRadius: RADIUS.pill,
    backgroundColor: COLORS.surfaceElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  weekHeaderRow: {
    flexDirection: 'row',
    gap: WEEK_ROW_GAP,
    paddingBottom: 6,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  weekdayCell: {
    flex: 1,
    alignItems: 'center',
  },
  weekdayText: {
    fontSize: 10,
    fontWeight: '700',
    color: COLORS.textSubtle,
  },
  monthsContent: {
    paddingTop: SPACING.sm,
    paddingBottom: SPACING.md,
  },
  monthBlock: {
    paddingBottom: MONTH_BOTTOM_SPACING,
  },
  monthTitleRow: {
    height: MONTH_TITLE_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  monthTitle: {
    fontSize: 13,
    fontWeight: '800',
    color: COLORS.textMuted,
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
    gap: 1,
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.08)',
  },
  dayCellEmpty: {
    borderColor: COLORS.border,
  },
  dayCellPast: {
    backgroundColor: 'transparent',
    borderColor: 'rgba(255, 255, 255, 0.04)',
    opacity: 0.42,
  },
  dayCellToday: {
    borderColor: COLORS.accent,
    borderWidth: 1.5,
  },
  dayCellHot: {
    borderColor: 'rgba(255, 224, 166, 0.78)',
    borderWidth: 1.5,
  },
  dayCellIdol: {
    borderColor: 'rgba(255, 184, 48, 0.78)',
    borderWidth: 1.5,
  },
  hotCellWrap: {
    flex: 1,
  },
  idolStarCorner: {
    position: 'absolute',
    top: 3,
    left: 3,
  },
  hotFlameCorner: {
    position: 'absolute',
    top: 3,
    right: 3,
  },
  dayCellSelected: {
    borderColor: '#FFFFFF',
    borderWidth: 2,
  },
  dayNumber: {
    fontSize: 12,
    fontWeight: '800',
    color: '#FFFFFF',
  },
  dayNumberHot: {
    fontWeight: '900',
  },
  dayNumberMuted: {
    color: COLORS.textSubtle,
    fontWeight: '600',
  },
  dayNumberPast: {
    color: COLORS.textSubtle,
    fontWeight: '500',
  },
  cellIndicators: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  interestedDot: {
    width: 5,
    height: 5,
    borderRadius: 3,
    backgroundColor: COLORS.going,
  },
  pressed: {
    opacity: 0.72,
  },
});
