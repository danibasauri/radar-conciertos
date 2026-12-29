import {
  createAudioPlayer,
  setAudioModeAsync,
  type AudioPlayer,
  type AudioStatus,
} from 'expo-audio';
import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
} from 'react';
import { AppState, Platform, type AppStateStatus } from 'react-native';
import { notifyFirstPlayPreview } from '../utils/feedback';
import {
  fetchArtistPreviews,
  normalizeArtistPreviewKey,
  type PreviewTrack,
} from '../utils/musicPreview';

export type AudioPreviewStatus =
  | 'idle'
  | 'loading'
  | 'playing'
  | 'paused'
  | 'empty'
  | 'error';

export interface AudioPreviewControlSnapshot {
  activeArtistKey: string | null;
  activeArtistName: string | null;
  tracks: PreviewTrack[];
  trackIndex: number;
  currentTrack: PreviewTrack | null;
  status: AudioPreviewStatus;
  errorMessage: string | null;
}

export interface AudioPreviewActions {
  /** Toggle play/pause for an artist (fetches previews on demand if needed). */
  toggleArtistPreview: (
    artistName: string,
    options?: {
      trackIndex?: number;
      preloadedTracks?: PreviewTrack[];
      forceRefresh?: boolean;
    }
  ) => Promise<void>;
  /** Start playing a specific track from an already-loaded list. */
  playArtistTrackAt: (
    artistName: string,
    tracks: PreviewTrack[],
    index: number
  ) => void;
  nextTrack: () => void;
  previousTrack: () => void;
  stop: () => void;
}

export interface AudioPreviewControlValue
  extends AudioPreviewControlSnapshot,
    AudioPreviewActions {}

export interface AudioPreviewMotionSnapshot {
  trackKey: string;
  positionSec: number;
  durationSec: number;
  isMoving: boolean;
  startedAtMs: number;
  syncSeq: number;
}

interface AudioPreviewStore {
  getControlSnapshot: () => AudioPreviewControlSnapshot;
  subscribeControl: (listener: () => void) => () => void;
  getMotionSnapshot: () => AudioPreviewMotionSnapshot;
  subscribeMotion: (listener: () => void) => () => void;
}

const INITIAL_CONTROL_SNAPSHOT: AudioPreviewControlSnapshot = {
  activeArtistKey: null,
  activeArtistName: null,
  tracks: [],
  trackIndex: 0,
  currentTrack: null,
  status: 'idle',
  errorMessage: null,
};

const INITIAL_MOTION_SNAPSHOT: AudioPreviewMotionSnapshot = {
  trackKey: '',
  positionSec: 0,
  durationSec: 30,
  isMoving: false,
  startedAtMs: 0,
  syncSeq: 0,
};

/**
 * Keep the native player warm for 15s during rapid artist peeking so switching
 * tracks has 0ms latency, then release ExoPlayer/AVPlayer completely to stop
 * Android's native BaseAudioPlayer status-polling coroutine and free buffers.
 */
const IDLE_PLAYER_RELEASE_MS = 15_000;
const PLAYER_UPDATE_INTERVAL_MS = 500;
const MOTION_DRIFT_RESYNC_SEC = 1.4;
const PLAYBACK_START_TIMEOUT_MS = 8_000;

const AudioPreviewStoreContext = createContext<AudioPreviewStore | null>(null);
const AudioPreviewActionsContext = createContext<AudioPreviewActions | null>(
  null
);

export const AudioPreviewProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const playerRef = useRef<AudioPlayer | null>(null);
  const playerSubRef = useRef<{ remove: () => void } | null>(null);
  const idleReleaseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const playbackWatchdogRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const audioModeConfiguredRef = useRef(false);

  const controlRef = useRef<AudioPreviewControlSnapshot>(
    INITIAL_CONTROL_SNAPSHOT
  );
  const motionRef = useRef<AudioPreviewMotionSnapshot>(INITIAL_MOTION_SNAPSHOT);
  const controlListenersRef = useRef<Set<() => void>>(new Set());
  const motionListenersRef = useRef<Set<() => void>>(new Set());

  const requestSeqRef = useRef(0);
  const fetchAbortRef = useRef<AbortController | null>(null);
  const activeUrlRef = useRef<string | null>(null);
  const pausedPositionSecRef = useRef(0);
  const motionSyncSeqRef = useRef(0);

  const emitControl = useCallback((next: AudioPreviewControlSnapshot) => {
    controlRef.current = next;
    for (const listener of controlListenersRef.current) {
      listener();
    }
  }, []);

  const updateControl = useCallback(
    (
      updater: (
        prev: AudioPreviewControlSnapshot
      ) => AudioPreviewControlSnapshot
    ) => {
      const prev = controlRef.current;
      const next = updater(prev);
      if (next === prev) return;
      emitControl(next);
    },
    [emitControl]
  );

  const emitMotion = useCallback(
    (patch: {
      trackKey?: string;
      positionSec: number;
      durationSec: number;
      isMoving: boolean;
    }) => {
      const prev = motionRef.current;
      const nextTrackKey = patch.trackKey ?? prev.trackKey;
      const nextPos = Math.max(0, Math.min(patch.positionSec, patch.durationSec));
      const nextDur = patch.durationSec > 0 ? patch.durationSec : 30;
      const now = Date.now();

      if (
        prev.trackKey === nextTrackKey &&
        prev.isMoving === patch.isMoving &&
        Math.abs(prev.durationSec - nextDur) < 0.1 &&
        Math.abs(prev.positionSec - nextPos) < 0.05
      ) {
        return;
      }

      motionSyncSeqRef.current += 1;
      motionRef.current = {
        trackKey: nextTrackKey,
        positionSec: nextPos,
        durationSec: nextDur,
        isMoving: patch.isMoving,
        startedAtMs: now,
        syncSeq: motionSyncSeqRef.current,
      };
      for (const listener of motionListenersRef.current) {
        listener();
      }
    },
    []
  );

  const clearIdleReleaseTimer = useCallback(() => {
    if (idleReleaseTimerRef.current !== null) {
      clearTimeout(idleReleaseTimerRef.current);
      idleReleaseTimerRef.current = null;
    }
  }, []);

  const clearPlaybackWatchdog = useCallback(() => {
    if (playbackWatchdogRef.current !== null) {
      clearTimeout(playbackWatchdogRef.current);
      playbackWatchdogRef.current = null;
    }
  }, []);

  const abortPendingFetch = useCallback(() => {
    if (fetchAbortRef.current) {
      fetchAbortRef.current.abort();
      fetchAbortRef.current = null;
    }
  }, []);

  const releasePlayerNow = useCallback(() => {
    clearIdleReleaseTimer();
    clearPlaybackWatchdog();
    if (playerSubRef.current) {
      try {
        playerSubRef.current.remove();
      } catch {
        // ignore
      }
      playerSubRef.current = null;
    }
    const existing = playerRef.current;
    playerRef.current = null;
    audioModeConfiguredRef.current = false;
    if (!existing) return;

    try {
      existing.pause();
    } catch {
      // ignore
    }
    try {
      existing.release();
    } catch {
      try {
        existing.remove();
      } catch {
        // ignore
      }
    }
  }, [clearIdleReleaseTimer, clearPlaybackWatchdog]);

  const scheduleIdleRelease = useCallback(() => {
    clearIdleReleaseTimer();
    if (!playerRef.current) return;
    idleReleaseTimerRef.current = setTimeout(() => {
      idleReleaseTimerRef.current = null;
      const status = controlRef.current.status;
      if (status !== 'playing' && status !== 'loading') {
        releasePlayerNow();
      }
    }, IDLE_PLAYER_RELEASE_MS);
  }, [clearIdleReleaseTimer, releasePlayerNow]);

  const configureAudioModeAsync = useCallback(async () => {
    if (audioModeConfiguredRef.current || Platform.OS === 'web') return;
    try {
      await setAudioModeAsync({
        playsInSilentMode: true,
        interruptionMode: 'doNotMix',
        allowsRecording: false,
        shouldPlayInBackground: false,
        shouldRouteThroughEarpiece: false,
      });
      audioModeConfiguredRef.current = true;
    } catch {
      // Non-fatal on simulators or unsupported platforms; allow retry next time
      audioModeConfiguredRef.current = false;
    }
  }, []);

  const loadAndPlayTrackRef = useRef<
    (
      artistKey: string,
      artistName: string,
      tracks: PreviewTrack[],
      index: number,
      startPositionSec?: number
    ) => void
  >(() => {});

  const handleTrackPlaybackFailure = useCallback(
    (reasonMessage: string) => {
      clearPlaybackWatchdog();
      const snapshot = controlRef.current;
      if (
        snapshot.tracks.length > 1 &&
        snapshot.trackIndex + 1 < snapshot.tracks.length &&
        snapshot.activeArtistKey &&
        snapshot.activeArtistName
      ) {
        loadAndPlayTrackRef.current(
          snapshot.activeArtistKey,
          snapshot.activeArtistName,
          snapshot.tracks,
          snapshot.trackIndex + 1
        );
        return;
      }
      activeUrlRef.current = null;
      pausedPositionSecRef.current = 0;
      emitMotion({ positionSec: 0, durationSec: 30, isMoving: false });
      updateControl((prev) => ({
        ...prev,
        status: 'error',
        errorMessage: reasonMessage,
      }));
      // Release native player cleanly on playback error so the next attempt starts fresh
      releasePlayerNow();
    },
    [clearPlaybackWatchdog, emitMotion, releasePlayerNow, updateControl]
  );

  const handlePlaybackStatusUpdate = useCallback(
    (audioStatus: AudioStatus) => {
      if (!activeUrlRef.current) return;

      const duration =
        Number.isFinite(audioStatus.duration) && audioStatus.duration > 0
          ? audioStatus.duration
          : motionRef.current.durationSec || 30;
      const currentTime =
        Number.isFinite(audioStatus.currentTime) && audioStatus.currentTime >= 0
          ? Math.min(audioStatus.currentTime, duration)
          : 0;

      if (audioStatus.error) {
        handleTrackPlaybackFailure(
          'No se pudo reproducir el audio. Pulsa para reintentar.'
        );
        return;
      }

      if (audioStatus.didJustFinish) {
        clearPlaybackWatchdog();
        pausedPositionSecRef.current = 0;
        emitMotion({ positionSec: 0, durationSec: duration, isMoving: false });
        updateControl((prev) =>
          prev.status === 'playing' ? { ...prev, status: 'paused' } : prev
        );
        try {
          void playerRef.current?.seekTo(0).catch(() => {});
        } catch {
          // ignore
        }
        scheduleIdleRelease();
        return;
      }

      const isActivelyPlaying =
        Boolean(audioStatus.playing) && !audioStatus.isBuffering;

      if (isActivelyPlaying || currentTime > 0.1) {
        clearPlaybackWatchdog();
      }

      if (
        audioStatus.playing &&
        controlRef.current.status === 'paused' &&
        controlRef.current.activeArtistKey
      ) {
        clearIdleReleaseTimer();
        updateControl((prev) =>
          prev.status === 'paused' ? { ...prev, status: 'playing' } : prev
        );
      }

      if (isActivelyPlaying) {
        pausedPositionSecRef.current = currentTime;
        const prevMotion = motionRef.current;
        if (!prevMotion.isMoving) {
          emitMotion({
            positionSec: currentTime,
            durationSec: duration,
            isMoving: true,
          });
        } else {
          // Only re-sync JS/UI if duration changed meaningfully or native time drifted > 1.4s
          const elapsedSec = Math.max(
            0,
            (Date.now() - prevMotion.startedAtMs) / 1000
          );
          const predictedSec = prevMotion.positionSec + elapsedSec;
          const drift = Math.abs(predictedSec - currentTime);
          const durationChanged =
            Math.abs(prevMotion.durationSec - duration) > 0.5;
          if (drift > MOTION_DRIFT_RESYNC_SEC || durationChanged) {
            emitMotion({
              positionSec: currentTime,
              durationSec: duration,
              isMoving: true,
            });
          }
        }
      } else if (motionRef.current.isMoving) {
        pausedPositionSecRef.current = currentTime;
        emitMotion({
          positionSec: currentTime,
          durationSec: duration,
          isMoving: false,
        });
      }
    },
    [
      clearIdleReleaseTimer,
      clearPlaybackWatchdog,
      emitMotion,
      handleTrackPlaybackFailure,
      scheduleIdleRelease,
      updateControl,
    ]
  );

  const ensurePlayer = useCallback((): AudioPlayer => {
    clearIdleReleaseTimer();
    if (playerRef.current) {
      return playerRef.current;
    }
    const created = createAudioPlayer(null, {
      updateInterval: PLAYER_UPDATE_INTERVAL_MS,
    });
    playerRef.current = created;
    playerSubRef.current = created.addListener(
      'playbackStatusUpdate',
      handlePlaybackStatusUpdate
    );
    return created;
  }, [clearIdleReleaseTimer, handlePlaybackStatusUpdate]);

  const loadAndPlayTrack = useCallback(
    (
      artistKey: string,
      artistName: string,
      tracks: PreviewTrack[],
      index: number,
      startPositionSec = 0
    ) => {
      clearPlaybackWatchdog();
      const safeIndex =
        tracks.length > 0
          ? ((index % tracks.length) + tracks.length) % tracks.length
          : 0;
      const track = tracks[safeIndex];
      if (!track?.previewUrl) {
        activeUrlRef.current = null;
        pausedPositionSecRef.current = 0;
        emitControl({
          activeArtistKey: artistKey,
          activeArtistName: artistName,
          tracks: [],
          trackIndex: 0,
          currentTrack: null,
          status: 'empty',
          errorMessage: null,
        });
        emitMotion({
          trackKey: '',
          positionSec: 0,
          durationSec: 30,
          isMoving: false,
        });
        scheduleIdleRelease();
        return;
      }

      const playSeq = requestSeqRef.current;
      activeUrlRef.current = track.previewUrl;
      pausedPositionSecRef.current = startPositionSec;
      const durationSec = track.durationSec ?? 30;
      const trackKey = `${artistKey}::${track.id}::${safeIndex}`;

      emitMotion({
        trackKey,
        positionSec: startPositionSec,
        durationSec,
        isMoving: false,
      });
      emitControl({
        activeArtistKey: artistKey,
        activeArtistName: artistName,
        tracks,
        trackIndex: safeIndex,
        currentTrack: track,
        status: 'playing',
        errorMessage: null,
      });

      const startPlayback = () => {
        if (
          requestSeqRef.current !== playSeq ||
          activeUrlRef.current !== track.previewUrl
        ) {
          return;
        }
        try {
          const player = ensurePlayer();
          player.replace({ uri: track.previewUrl });
          if (startPositionSec > 0.5) {
            void player.seekTo(startPositionSec).catch(() => {});
          }
          player.play();

          // Watchdog: if stream stalls or fails silently (expired URL, blocked audio, offline),
          // advance to next track or show explicit user feedback instead of freezing silently.
          playbackWatchdogRef.current = setTimeout(() => {
            playbackWatchdogRef.current = null;
            if (
              requestSeqRef.current !== playSeq ||
              activeUrlRef.current !== track.previewUrl ||
              controlRef.current.status !== 'playing' ||
              motionRef.current.isMoving
            ) {
              return;
            }
            const currentPos = playerRef.current?.currentTime ?? 0;
            if (Number.isFinite(currentPos) && currentPos > 0.1) {
              return;
            }
            handleTrackPlaybackFailure(
              'El preview no pudo empezar a sonar. Comprueba tu conexión o reintenta.'
            );
          }, PLAYBACK_START_TIMEOUT_MS);
        } catch (err) {
          handleTrackPlaybackFailure(
            err instanceof Error
              ? `Error de audio: ${err.message}`
              : 'No se pudo reproducir el audio. Pulsa para reintentar.'
          );
        }
      };

      if (Platform.OS !== 'web' && !audioModeConfiguredRef.current) {
        void configureAudioModeAsync().then(startPlayback);
      } else {
        startPlayback();
      }
    },
    [
      clearPlaybackWatchdog,
      configureAudioModeAsync,
      emitControl,
      emitMotion,
      ensurePlayer,
      handleTrackPlaybackFailure,
      scheduleIdleRelease,
    ]
  );

  loadAndPlayTrackRef.current = loadAndPlayTrack;

  // Pause and immediately release native player when app leaves foreground
  useEffect(() => {
    const sub = AppState.addEventListener(
      'change',
      (nextState: AppStateStatus) => {
        if (nextState !== 'active') {
          abortPendingFetch();
          clearPlaybackWatchdog();
          const current = controlRef.current;
          if (current.status === 'playing' || current.status === 'loading') {
            const elapsedSec = motionRef.current.isMoving
              ? Math.max(0, (Date.now() - motionRef.current.startedAtMs) / 1000)
              : 0;
            const livePos = Math.min(
              motionRef.current.durationSec,
              motionRef.current.positionSec + elapsedSec
            );
            pausedPositionSecRef.current = livePos;
            emitMotion({
              positionSec: livePos,
              durationSec: motionRef.current.durationSec,
              isMoving: false,
            });
            updateControl((prev) =>
              prev.status === 'playing'
                ? { ...prev, status: 'paused' }
                : prev.status === 'loading'
                ? INITIAL_CONTROL_SNAPSHOT
                : prev
            );
          }
          releasePlayerNow();
        }
      }
    );
    return () => {
      sub.remove();
    };
  }, [
    abortPendingFetch,
    clearPlaybackWatchdog,
    emitMotion,
    releasePlayerNow,
    updateControl,
  ]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      abortPendingFetch();
      releasePlayerNow();
    };
  }, [abortPendingFetch, releasePlayerNow]);

  const stop = useCallback(() => {
    requestSeqRef.current += 1;
    abortPendingFetch();
    clearPlaybackWatchdog();
    activeUrlRef.current = null;
    pausedPositionSecRef.current = 0;

    if (playerRef.current) {
      try {
        playerRef.current.pause();
      } catch {
        // ignore
      }
      scheduleIdleRelease();
    }

    emitControl(INITIAL_CONTROL_SNAPSHOT);
    emitMotion({
      trackKey: '',
      positionSec: 0,
      durationSec: 30,
      isMoving: false,
    });
  }, [
    abortPendingFetch,
    clearPlaybackWatchdog,
    emitControl,
    emitMotion,
    scheduleIdleRelease,
  ]);

  const pauseCurrentPlayback = useCallback(() => {
    clearPlaybackWatchdog();
    const elapsedSec = motionRef.current.isMoving
      ? Math.max(0, (Date.now() - motionRef.current.startedAtMs) / 1000)
      : 0;
    const livePos = Math.min(
      motionRef.current.durationSec,
      motionRef.current.positionSec + elapsedSec
    );
    pausedPositionSecRef.current = livePos;

    if (playerRef.current) {
      try {
        if (
          Number.isFinite(playerRef.current.currentTime) &&
          playerRef.current.currentTime >= 0
        ) {
          pausedPositionSecRef.current = playerRef.current.currentTime;
        }
        playerRef.current.pause();
      } catch {
        // ignore
      }
    }

    emitMotion({
      positionSec: pausedPositionSecRef.current,
      durationSec: motionRef.current.durationSec,
      isMoving: false,
    });
    updateControl((prev) => ({ ...prev, status: 'paused' }));
    scheduleIdleRelease();
  }, [clearPlaybackWatchdog, emitMotion, scheduleIdleRelease, updateControl]);

  const resumeCurrentPlayback = useCallback(
    (
      artistKey: string,
      artistName: string,
      tracks: PreviewTrack[],
      trackIndex: number
    ) => {
      const existing = playerRef.current;
      if (existing && activeUrlRef.current) {
        clearIdleReleaseTimer();
        try {
          existing.play();
          updateControl((prev) => ({ ...prev, status: 'playing' }));
          return;
        } catch {
          // fall through to reload
        }
      }
      loadAndPlayTrack(
        artistKey,
        artistName,
        tracks,
        trackIndex,
        pausedPositionSecRef.current
      );
    },
    [clearIdleReleaseTimer, loadAndPlayTrack, updateControl]
  );

  const playArtistTrackAt = useCallback(
    (artistName: string, tracks: PreviewTrack[], index: number) => {
      const artistKey = normalizeArtistPreviewKey(artistName);
      if (!artistKey) return;
      requestSeqRef.current += 1;
      abortPendingFetch();

      const current = controlRef.current;
      const isSameArtistAndTrack =
        current.activeArtistKey === artistKey && current.trackIndex === index;

      if (isSameArtistAndTrack && current.status === 'playing') {
        pauseCurrentPlayback();
        return;
      }

      if (
        isSameArtistAndTrack &&
        current.status === 'paused' &&
        activeUrlRef.current
      ) {
        resumeCurrentPlayback(artistKey, artistName.trim(), tracks, index);
        return;
      }

      loadAndPlayTrack(artistKey, artistName.trim(), tracks, index);
    },
    [
      abortPendingFetch,
      loadAndPlayTrack,
      pauseCurrentPlayback,
      resumeCurrentPlayback,
    ]
  );

  const toggleArtistPreview = useCallback(
    async (
      artistName: string,
      options?: {
        trackIndex?: number;
        preloadedTracks?: PreviewTrack[];
        forceRefresh?: boolean;
      }
    ) => {
      const trimmed = artistName.trim();
      const artistKey = normalizeArtistPreviewKey(trimmed);
      if (!artistKey) return;

      const current = controlRef.current;
      const requestedIndex = options?.trackIndex;
      const forceRefresh = Boolean(options?.forceRefresh);

      // First-time Play discovery toast (once only, only during fresh onboarding)
      notifyFirstPlayPreview();

      // Same artist already active: toggle pause/play, switch track, or retry on error
      if (current.activeArtistKey === artistKey && !forceRefresh) {
        if (current.status === 'loading' || current.status === 'empty') {
          stop();
          return;
        }
        if (current.status === 'error') {
          // Tapping Play again on an errored artist retries cleanly from network
          await toggleArtistPreview(trimmed, {
            trackIndex: requestedIndex,
            forceRefresh: true,
          });
          return;
        }
        if (
          requestedIndex !== undefined &&
          requestedIndex !== current.trackIndex &&
          current.tracks.length > 0
        ) {
          requestSeqRef.current += 1;
          loadAndPlayTrack(artistKey, trimmed, current.tracks, requestedIndex);
          return;
        }
        if (current.status === 'playing') {
          pauseCurrentPlayback();
          return;
        }
        if (current.status === 'paused' && activeUrlRef.current) {
          resumeCurrentPlayback(
            artistKey,
            trimmed,
            current.tracks,
            current.trackIndex
          );
          return;
        }
      }

      // Pause any previous artist and cancel any in-flight HTTP lookup immediately
      abortPendingFetch();
      clearPlaybackWatchdog();
      if (playerRef.current) {
        try {
          playerRef.current.pause();
        } catch {
          // ignore
        }
      }
      activeUrlRef.current = null;
      pausedPositionSecRef.current = 0;

      if (
        !forceRefresh &&
        options?.preloadedTracks &&
        options.preloadedTracks.length > 0
      ) {
        requestSeqRef.current += 1;
        loadAndPlayTrack(
          artistKey,
          trimmed,
          options.preloadedTracks,
          requestedIndex ?? 0
        );
        return;
      }

      const seq = requestSeqRef.current + 1;
      requestSeqRef.current = seq;
      const controller = new AbortController();
      fetchAbortRef.current = controller;

      emitMotion({
        trackKey: '',
        positionSec: 0,
        durationSec: 30,
        isMoving: false,
      });
      emitControl({
        activeArtistKey: artistKey,
        activeArtistName: trimmed,
        tracks: [],
        trackIndex: 0,
        currentTrack: null,
        status: 'loading',
        errorMessage: null,
      });

      const result = await fetchArtistPreviews(trimmed, {
        forceRefresh,
        signal: controller.signal,
      });
      if (fetchAbortRef.current === controller) {
        fetchAbortRef.current = null;
      }
      if (requestSeqRef.current !== seq || controller.signal.aborted) {
        return;
      }

      if (result.tracks.length === 0) {
        if (result.errorCode) {
          emitControl({
            activeArtistKey: artistKey,
            activeArtistName: trimmed,
            tracks: [],
            trackIndex: 0,
            currentTrack: null,
            status: 'error',
            errorMessage:
              result.errorMessage ?? 'No se pudo cargar este preview.',
          });
        } else {
          emitControl({
            activeArtistKey: artistKey,
            activeArtistName: trimmed,
            tracks: [],
            trackIndex: 0,
            currentTrack: null,
            status: 'empty',
            errorMessage: null,
          });
        }
        scheduleIdleRelease();
        return;
      }

      loadAndPlayTrack(
        artistKey,
        trimmed,
        result.tracks,
        requestedIndex ?? 0
      );
    },
    [
      abortPendingFetch,
      clearPlaybackWatchdog,
      emitControl,
      emitMotion,
      loadAndPlayTrack,
      pauseCurrentPlayback,
      resumeCurrentPlayback,
      scheduleIdleRelease,
      stop,
    ]
  );

  const nextTrack = useCallback(() => {
    const current = controlRef.current;
    if (
      !current.activeArtistKey ||
      !current.activeArtistName ||
      current.tracks.length <= 1
    ) {
      return;
    }
    requestSeqRef.current += 1;
    abortPendingFetch();
    loadAndPlayTrack(
      current.activeArtistKey,
      current.activeArtistName,
      current.tracks,
      (current.trackIndex + 1) % current.tracks.length
    );
  }, [abortPendingFetch, loadAndPlayTrack]);

  const previousTrack = useCallback(() => {
    const current = controlRef.current;
    if (
      !current.activeArtistKey ||
      !current.activeArtistName ||
      current.tracks.length <= 1
    ) {
      return;
    }
    requestSeqRef.current += 1;
    abortPendingFetch();
    loadAndPlayTrack(
      current.activeArtistKey,
      current.activeArtistName,
      current.tracks,
      (current.trackIndex - 1 + current.tracks.length) % current.tracks.length
    );
  }, [abortPendingFetch, loadAndPlayTrack]);

  const store = useMemo<AudioPreviewStore>(
    () => ({
      getControlSnapshot: () => controlRef.current,
      subscribeControl: (listener) => {
        controlListenersRef.current.add(listener);
        return () => {
          controlListenersRef.current.delete(listener);
        };
      },
      getMotionSnapshot: () => motionRef.current,
      subscribeMotion: (listener) => {
        motionListenersRef.current.add(listener);
        return () => {
          motionListenersRef.current.delete(listener);
        };
      },
    }),
    []
  );

  const actions = useMemo<AudioPreviewActions>(
    () => ({
      toggleArtistPreview,
      playArtistTrackAt,
      nextTrack,
      previousTrack,
      stop,
    }),
    [toggleArtistPreview, playArtistTrackAt, nextTrack, previousTrack, stop]
  );

  return (
    <AudioPreviewStoreContext.Provider value={store}>
      <AudioPreviewActionsContext.Provider value={actions}>
        {children}
      </AudioPreviewActionsContext.Provider>
    </AudioPreviewStoreContext.Provider>
  );
};

function useAudioPreviewStore(): AudioPreviewStore {
  const store = useContext(AudioPreviewStoreContext);
  if (!store) {
    throw new Error(
      'AudioPreview hooks must be used inside AudioPreviewProvider'
    );
  }
  return store;
}

/**
 * Stable action callbacks only — NEVER triggers re-renders when playback state changes.
 */
export function useAudioPreviewActions(): AudioPreviewActions {
  const actions = useContext(AudioPreviewActionsContext);
  if (!actions) {
    throw new Error(
      'useAudioPreviewActions must be used inside AudioPreviewProvider'
    );
  }
  return actions;
}

/**
 * Selective subscription for a single artist's Play/Pause/Loading button.
 * Non-matching buttons stay at primitive `'idle'` and do NOT re-render when other artists play.
 */
export function useArtistPreviewButtonStatus(
  artistKey: string
): AudioPreviewStatus {
  const store = useAudioPreviewStore();
  return useSyncExternalStore(store.subscribeControl, () => {
    if (!artistKey) return 'idle';
    const snap = store.getControlSnapshot();
    return snap.activeArtistKey === artistKey ? snap.status : 'idle';
  });
}

/**
 * Selective subscription for a card's inline preview bar.
 * Returns `null` (referentially stable) unless one of `artistKeys` is actively playing/loading/paused.
 */
export function useArtistPreviewInlineSnapshot(
  artistKeys: string[]
): AudioPreviewControlSnapshot | null {
  const store = useAudioPreviewStore();
  return useSyncExternalStore(store.subscribeControl, () => {
    const snap = store.getControlSnapshot();
    if (
      !snap.activeArtistKey ||
      snap.status === 'idle' ||
      !artistKeys.includes(snap.activeArtistKey)
    ) {
      return null;
    }
    return snap;
  });
}

/**
 * Selective subscription for an artist's track list screen.
 * Returns `null` unless `artistKey` is currently active.
 */
export function useArtistActivePreviewSnapshot(
  artistKey: string
): AudioPreviewControlSnapshot | null {
  const store = useAudioPreviewStore();
  return useSyncExternalStore(store.subscribeControl, () => {
    if (!artistKey) return null;
    const snap = store.getControlSnapshot();
    return snap.activeArtistKey === artistKey ? snap : null;
  });
}

/**
 * Low-frequency motion anchor for native-driver Animated progress bars
 * (0 React re-renders while a track plays smoothly).
 */
export function useAudioPreviewMotion(): AudioPreviewMotionSnapshot {
  const store = useAudioPreviewStore();
  return useSyncExternalStore(store.subscribeMotion, store.getMotionSnapshot);
}

/**
 * Primitive boolean selector — only re-renders when the floating player mounts/unmounts.
 */
export function useIsAudioPreviewActive(): boolean {
  const store = useAudioPreviewStore();
  return useSyncExternalStore(store.subscribeControl, () => {
    const snap = store.getControlSnapshot();
    return snap.status !== 'idle' && Boolean(snap.activeArtistName);
  });
}

/**
 * Raw control snapshot for the single global `FloatingAudioPlayer`.
 */
export function useAudioPreviewSnapshot(): AudioPreviewControlSnapshot {
  const store = useAudioPreviewStore();
  return useSyncExternalStore(store.subscribeControl, store.getControlSnapshot);
}

/**
 * Full control state + actions (prefer selective hooks above in list items).
 */
export function useAudioPreviewControl(): AudioPreviewControlValue {
  const store = useAudioPreviewStore();
  const actions = useAudioPreviewActions();
  const snapshot = useSyncExternalStore(
    store.subscribeControl,
    store.getControlSnapshot
  );
  return useMemo(() => ({ ...snapshot, ...actions }), [snapshot, actions]);
}
