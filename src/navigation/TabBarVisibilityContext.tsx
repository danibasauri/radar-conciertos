import React, {
  createContext,
  useCallback,
  useContext,
  useMemo,
  useRef,
} from 'react';
import {
  Animated,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';

export const TOP_TAB_BAR_HEIGHT = 46;

interface TabBarVisibilityContextValue {
  /** 0 = fully visible, 1 = fully hidden */
  hideProgress: Animated.Value;
  showTabBar: () => void;
  hideTabBar: () => void;
  onScrollForTabBar: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
}

const TabBarVisibilityContext = createContext<TabBarVisibilityContextValue | null>(
  null
);

const SCROLL_DELTA_THRESHOLD = 10;

export const TabBarVisibilityProvider: React.FC<{
  children: React.ReactNode;
}> = ({ children }) => {
  const hideProgress = useRef(new Animated.Value(0)).current;
  const hiddenRef = useRef(false);
  const lastYRef = useRef(0);

  const animateTo = useCallback(
    (hide: boolean) => {
      if (hiddenRef.current === hide) return;
      hiddenRef.current = hide;
      Animated.timing(hideProgress, {
        toValue: hide ? 1 : 0,
        duration: 180,
        useNativeDriver: true,
      }).start();
    },
    [hideProgress]
  );

  const showTabBar = useCallback(() => {
    animateTo(false);
  }, [animateTo]);

  const hideTabBar = useCallback(() => {
    animateTo(true);
  }, [animateTo]);

  const onScrollForTabBar = useCallback(
    (e: NativeSyntheticEvent<NativeScrollEvent>) => {
      const y = e.nativeEvent.contentOffset.y;
      if (y <= 12) {
        lastYRef.current = y;
        animateTo(false);
        return;
      }

      const delta = y - lastYRef.current;
      if (delta > SCROLL_DELTA_THRESHOLD) {
        animateTo(true);
        lastYRef.current = y;
      } else if (delta < -SCROLL_DELTA_THRESHOLD) {
        animateTo(false);
        lastYRef.current = y;
      }
    },
    [animateTo]
  );

  const value = useMemo(
    () => ({
      hideProgress,
      showTabBar,
      hideTabBar,
      onScrollForTabBar,
    }),
    [hideProgress, showTabBar, hideTabBar, onScrollForTabBar]
  );

  return (
    <TabBarVisibilityContext.Provider value={value}>
      {children}
    </TabBarVisibilityContext.Provider>
  );
};

export function useTabBarVisibility(): TabBarVisibilityContextValue {
  const ctx = useContext(TabBarVisibilityContext);
  if (!ctx) {
    throw new Error(
      'useTabBarVisibility must be used inside TabBarVisibilityProvider'
    );
  }
  return ctx;
}
