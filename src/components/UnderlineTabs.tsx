import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { COLORS, FONT_FAMILIES, TABULAR_NUMS } from '../theme';

export interface UnderlineTabItem<T extends string = string> {
  readonly key: T;
  readonly label: string;
  readonly count?: number;
}

export interface UnderlineTabsProps<T extends string = string> {
  tabs: ReadonlyArray<UnderlineTabItem<T>>;
  activeKey: T;
  onChange: (key: T) => void;
  /** Enables horizontal scrolling for 5+ tabs (e.g. Search entity filters). */
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
}

/**
 * Reusable Industrial Monochrome underline tabs:
 * Barlow Condensed uppercase + 2px Stark White (#FFFFFF) active bottom indicator.
 */
export function UnderlineTabs<T extends string = string>({
  tabs,
  activeKey,
  onChange,
  scrollable = false,
  style,
}: UnderlineTabsProps<T>) {
  const renderTab = (tab: UnderlineTabItem<T>) => {
    const active = tab.key === activeKey;
    return (
      <Pressable
        key={tab.key}
        onPress={() => onChange(tab.key)}
        style={({ pressed }) => [
          styles.tab,
          !scrollable && styles.tabEqual,
          active && styles.tabActive,
          pressed && styles.pressed,
        ]}
        accessibilityRole="tab"
        accessibilityState={{ selected: active }}
      >
        <View style={styles.labelRow}>
          <Text
            style={[styles.label, active && styles.labelActive]}
            numberOfLines={1}
          >
            {tab.label.toUpperCase()}
          </Text>
          {typeof tab.count === 'number' && tab.count > 0 && (
            <Text
              style={[styles.count, active && styles.countActive]}
              numberOfLines={1}
            >
              {tab.count}
            </Text>
          )}
        </View>
      </Pressable>
    );
  };

  if (scrollable) {
    return (
      <View style={[styles.container, style]}>
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.scrollContent}
        >
          {tabs.map(renderTab)}
        </ScrollView>
      </View>
    );
  }

  return (
    <View style={[styles.container, styles.row, style]}>
      {tabs.map(renderTab)}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
    backgroundColor: COLORS.background,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'stretch',
  },
  scrollContent: {
    flexDirection: 'row',
    alignItems: 'stretch',
    paddingHorizontal: 16,
    gap: 22,
  },
  tab: {
    paddingVertical: 13,
    paddingHorizontal: 4,
    borderBottomWidth: 2,
    borderBottomColor: 'transparent',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: -1,
  },
  tabEqual: {
    flex: 1,
  },
  tabActive: {
    borderBottomColor: COLORS.accent,
  },
  labelRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  label: {
    fontFamily: FONT_FAMILIES.displaySemiBold,
    fontSize: 16,
    lineHeight: 19,
    letterSpacing: 1.0,
    color: COLORS.textMuted,
  },
  labelActive: {
    fontFamily: FONT_FAMILIES.displayBold,
    color: COLORS.accent,
  },
  count: {
    fontFamily: FONT_FAMILIES.displayMedium,
    fontSize: 13.5,
    lineHeight: 16,
    color: COLORS.textMuted,
    ...TABULAR_NUMS,
  },
  countActive: {
    color: COLORS.textSecondary,
  },
  pressed: {
    opacity: 0.72,
  },
});
