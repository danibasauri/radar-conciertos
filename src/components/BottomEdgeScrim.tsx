import React from 'react';
import { StyleSheet, View } from 'react-native';

interface BottomEdgeScrimProps {
  /** Total height of the fade from transparent top to solid dark bottom edge. */
  height: number;
  zIndex?: number;
}

const SCRIM_BANDS = [
  { flex: 1.2, bg: 'rgba(13, 15, 20, 0.06)' },
  { flex: 1.2, bg: 'rgba(13, 15, 20, 0.16)' },
  { flex: 1.2, bg: 'rgba(13, 15, 20, 0.32)' },
  { flex: 1.2, bg: 'rgba(13, 15, 20, 0.52)' },
  { flex: 1.4, bg: 'rgba(13, 15, 20, 0.74)' },
  { flex: 1.8, bg: 'rgba(13, 15, 20, 0.90)' },
  { flex: 2.0, bg: 'rgba(13, 15, 20, 0.98)' },
] as const;

/**
 * Pure-RN smooth dark bottom scrim (`pointerEvents="none"`) that softly attenuates
 * scrolled cards passing behind floating bottom docks and audio bars without any native dependency.
 */
export const BottomEdgeScrim: React.FC<BottomEdgeScrimProps> = React.memo(
  ({ height, zIndex = 10 }) => (
    <View
      pointerEvents="none"
      style={[styles.host, { height, zIndex }]}
    >
      {SCRIM_BANDS.map((band, idx) => (
        <View
          key={idx}
          style={{ flex: band.flex, backgroundColor: band.bg }}
        />
      ))}
    </View>
  )
);

const styles = StyleSheet.create({
  host: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    flexDirection: 'column',
  },
});
