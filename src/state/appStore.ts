import { appStoreReducer, createInitialStoreState } from './appReducer';
import type {
  AppAction,
  AppCatalogSnapshot,
  AppState,
  AppStore,
  AppStoreChannel,
  AppStoreState,
  AppUiSnapshot,
  AppUserSnapshot,
} from './appStoreTypes';
import type { SelectorInput } from './selectors';

export interface DispatchableAppStore extends AppStore {
  dispatch: (action: AppAction) => boolean;
}

/**
 * Pure external store matching the `useSyncExternalStore` pattern in `AudioPreviewContext`.
 * Notifies only the domain channels (`ui`, `catalog`, `user`, `scoring`, `all`) whose
 * immutable snapshot reference actually changed.
 */
export function createAppStore(
  initialState: AppStoreState = createInitialStoreState()
): DispatchableAppStore {
  let current = initialState;

  const listeners: Record<AppStoreChannel, Set<() => void>> = {
    ui: new Set(),
    catalog: new Set(),
    user: new Set(),
    scoring: new Set(),
    all: new Set(),
  };

  const notify = (channel: AppStoreChannel) => {
    const channelSet = listeners[channel];
    if (channelSet.size === 0) return;
    // Iterate snapshot in case a listener unsubscribes mid-emission
    for (const listener of Array.from(channelSet)) {
      listener();
    }
  };

  const subscribe = (
    channel: AppStoreChannel,
    listener: () => void
  ): (() => void) => {
    listeners[channel].add(listener);
    return () => {
      listeners[channel].delete(listener);
    };
  };

  const dispatch = (action: AppAction): boolean => {
    const prev = current;
    const next = appStoreReducer(prev, action);
    if (next === prev) return false;
    current = next;

    if (next.ui !== prev.ui) notify('ui');
    if (next.catalog !== prev.catalog) notify('catalog');
    if (next.user !== prev.user) notify('user');
    if (next.scoringInput !== prev.scoringInput) notify('scoring');
    notify('all');
    return true;
  };

  return {
    dispatch,
    getStoreState: (): AppStoreState => current,
    getSnapshot: (): AppState => current.full,
    getUiSnapshot: (): AppUiSnapshot => current.ui,
    getCatalogSnapshot: (): AppCatalogSnapshot => current.catalog,
    getUserSnapshot: (): AppUserSnapshot => current.user,
    getScoringInputSnapshot: (): SelectorInput => current.scoringInput,
    subscribe,
    subscribeUi: (listener) => subscribe('ui', listener),
    subscribeCatalog: (listener) => subscribe('catalog', listener),
    subscribeUser: (listener) => subscribe('user', listener),
    subscribeScoring: (listener) => subscribe('scoring', listener),
    subscribeAll: (listener) => subscribe('all', listener),
  };
}
