import { Ionicons, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  Platform,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { useTunerModalVisible } from '../state/AppStateContext';
import { COLORS, FONT_FAMILIES, RADIUS } from '../theme';

const USE_NATIVE_DRIVER = Platform.OS !== 'web';

export interface FloatingChipIconSpec {
  family?: 'ionicons' | 'mci';
  name: string;
  size?: number;
}

export interface FloatingReactionPayload {
  /** Window X coordinate (center of the reaction chip) */
  x: number;
  /** Window Y coordinate (starting top of the reaction chip) */
  y: number;
  label?: string;
  icon?: FloatingChipIconSpec;
  color: string;
  bgColor?: string;
  tiltDeg?: number;
}

interface ActiveReaction extends FloatingReactionPayload {
  id: number;
}

type ReactionListener = (reaction: ActiveReaction) => void;

let reactionSeq = 0;
const reactionListeners = new Set<ReactionListener>();

/**
 * Launches a floating reaction icon/chip in the top-level overlay so it always
 * renders above every card, FlatList cell, and header without ever clipping.
 */
export function launchFloatingReaction(payload: FloatingReactionPayload): void {
  if (!payload.label && !payload.icon) return;
  reactionSeq += 1;
  const item: ActiveReaction = { ...payload, id: reactionSeq };
  for (const listener of Array.from(reactionListeners)) {
    listener(item);
  }
}

interface FloatingReactionBubbleProps {
  reaction: ActiveReaction;
  originX: number;
  originY: number;
  onDone: (id: number) => void;
}

const FloatingReactionBubble: React.FC<FloatingReactionBubbleProps> = React.memo(
  ({ reaction, originX, originY, onDone }) => {
    const progress = useRef(new Animated.Value(0)).current;
    const popScale = useRef(new Animated.Value(0.45)).current;

    useEffect(() => {
      const running = Animated.parallel([
        Animated.spring(popScale, {
          toValue: 1,
          friction: 5,
          tension: 310,
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
        Animated.timing(progress, {
          toValue: 1,
          duration: 680,
          easing: Easing.out(Easing.cubic),
          useNativeDriver: USE_NATIVE_DRIVER,
        }),
      ]);

      running.start(() => {
        onDone(reaction.id);
      });

      return () => {
        running.stop();
      };
    }, [reaction.id, progress, popScale, onDone]);

    const {
      x,
      y,
      label,
      icon,
      color,
      bgColor = COLORS.surface,
      tiltDeg = -4,
    } = reaction;

    const isIconOnly = Boolean(icon && !label);
    const iconSize = icon?.size ?? 19;
    const localLeft = x - originX;
    const localTop = y - originY;

    const translateY = progress.interpolate({
      inputRange: [0, 0.35, 1],
      outputRange: [2, -20, -40],
    });
    const opacity = progress.interpolate({
      inputRange: [0, 0.12, 0.68, 1],
      outputRange: [0, 1, 1, 0],
    });
    const rotate = progress.interpolate({
      inputRange: [0, 0.4, 1],
      outputRange: [`${tiltDeg}deg`, `${Math.round(tiltDeg * -0.4)}deg`, '0deg'],
    });

    return (
      <Animated.View
        pointerEvents="none"
        style={[
          styles.bubbleAnchor,
          {
            left: localLeft,
            top: localTop,
            opacity,
            transform: [{ translateY }, { scale: popScale }, { rotate }],
          },
        ]}
      >
        <View
          style={[
            isIconOnly ? styles.chipIconOnly : styles.chipPill,
            {
              backgroundColor: bgColor,
              borderColor: color,
            },
          ]}
        >
          {icon ? (
            icon.family === 'mci' ? (
              <MaterialCommunityIcons
                name={icon.name as keyof typeof MaterialCommunityIcons.glyphMap}
                size={iconSize}
                color={color}
              />
            ) : (
              <Ionicons
                name={icon.name as keyof typeof Ionicons.glyphMap}
                size={iconSize}
                color={color}
              />
            )
          ) : null}
          {label ? (
            <Text style={[styles.chipText, { color }]}>{label}</Text>
          ) : null}
        </View>
      </Animated.View>
    );
  }
);

interface FloatingReactionOverlayProps {
  /** Set true inside `<Modal>` (e.g. TunerModal) so reactions render above the modal sheet. */
  insideModal?: boolean;
}

/**
 * Zero-idle-cost root overlay for floating Balatro vote/action icons.
 * Always sits above FlatLists, headers, and cards (`zIndex: 9999, elevation: 99`).
 */
export const FloatingReactionOverlay: React.FC<FloatingReactionOverlayProps> = ({
  insideModal = false,
}) => {
  const tunerModalVisible = useTunerModalVisible();
  const active = insideModal ? tunerModalVisible : !tunerModalVisible;
  const [reactions, setReactions] = useState<ActiveReaction[]>([]);
  const [origin, setOrigin] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const hostRef = useRef<React.ComponentRef<typeof View> | null>(null);

  const syncOrigin = useCallback(() => {
    hostRef.current?.measureInWindow((hx, hy) => {
      if (!Number.isFinite(hx) || !Number.isFinite(hy)) return;
      setOrigin((prev) =>
        prev.x === hx && prev.y === hy ? prev : { x: hx, y: hy }
      );
    });
  }, []);

  useEffect(() => {
    if (!active) {
      setReactions([]);
      return;
    }
    const listener: ReactionListener = (item) => {
      setReactions((prev) => [...prev.slice(-6), item]);
    };
    reactionListeners.add(listener);
    return () => {
      reactionListeners.delete(listener);
    };
  }, [active]);

  const handleDone = useCallback((id: number) => {
    setReactions((prev) => prev.filter((item) => item.id !== id));
  }, []);

  if (!active || reactions.length === 0) return null;

  return (
    <View
      ref={hostRef}
      collapsable={false}
      onLayout={syncOrigin}
      pointerEvents="none"
      style={styles.overlayRoot}
    >
      {reactions.map((reaction) => (
        <FloatingReactionBubble
          key={reaction.id}
          reaction={reaction}
          originX={origin.x}
          originY={origin.y}
          onDone={handleDone}
        />
      ))}
    </View>
  );
};

const styles = StyleSheet.create({
  overlayRoot: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
    zIndex: 9999,
    elevation: 99,
  },
  bubbleAnchor: {
    position: 'absolute',
    width: 0,
    height: 0,
    alignItems: 'center',
    justifyContent: 'center',
    overflow: 'visible',
  },
  chipPill: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
    elevation: 10,
  },
  chipIconOnly: {
    width: 30,
    height: 30,
    borderRadius: RADIUS.sm,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.5,
    shadowRadius: 8,
    elevation: 10,
  },
  chipText: {
    fontFamily: FONT_FAMILIES.displayBold,
    fontSize: 13,
    letterSpacing: 0.8,
  },
});
