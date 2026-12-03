/**
 * PLAYER STORE (State layer).
 *
 * Owns what is playing: the queue, position in it, shuffle/repeat, volume and
 * mute, plus live playback status. Queue rules are pure domain logic
 * (`lib/queue`, `lib/controls`); the actual sound goes through the audio
 * engine adapter (`adapters/audioEngine`), never expo-audio directly.
 *
 * Event wiring (it never calls another store):
 * - emits `track.played`          when a song is loaded to play (LibraryStore updates recents)
 * - emits `track.durationLearned` when the player finds a song's real length
 * - emits `playback.error`        when a song can't start or play
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { useAudioEngine } from '../adapters/audioEngine';
import { logger } from '../adapters/logger';
import { bus } from '../events/bus';
import { clampVolume, seekBy } from '../lib/controls';
import { buildQueue, nextAction, nextRepeatMode, previousAction, toggleShuffleQueue, type NextAction } from '../lib/queue';
import type { RepeatMode, Track } from '../types';

/** Everything the PlayerStore provides (the `usePlayer()` value). */
export type PlayerStoreValue = {
  current: Track | null;
  queue: Track[];
  index: number;
  isPlaying: boolean;
  isBuffering: boolean;
  position: number;
  duration: number;
  shuffle: boolean;
  repeat: RepeatMode;
  error: string | null;
  /** App volume from 0 (silent) to 1 (full), within the phone's own volume. */
  volume: number;
  muted: boolean;
  /** Start playing a list, beginning at `startIndex` (or a random song if shuffling). */
  playTracks: (tracks: Track[], startIndex?: number, opts?: { shuffle?: boolean }) => void;
  togglePlay: () => void;
  play: () => void;
  pause: () => void;
  next: () => void;
  previous: () => void;
  seek: (seconds: number) => void;
  /** Jump forward (positive) or back (negative) by this many seconds. */
  skipBy: (seconds: number) => void;
  setVolume: (volume: number) => void;
  toggleMute: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  jumpTo: (queueIndex: number) => void;
};

const PlayerStoreContext = createContext<PlayerStoreValue | null>(null);

/** Provides the PlayerStore. Independent of the other stores; talks to them only via events. */
export function PlayerStoreProvider({ children }: { children: React.ReactNode }) {
  const { engine, status } = useAudioEngine();

  const [queue, setQueue] = useState<Track[]>([]);
  const [originalQueue, setOriginalQueue] = useState<Track[]>([]);
  const [index, setIndex] = useState(-1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<RepeatMode>('off');
  const [volume, setVolumeState] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playError, setPlayError] = useState<string | null>(null);

  // Refs so callbacks always see the latest values.
  const queueRef = useRef(queue);
  const indexRef = useRef(index);
  const repeatRef = useRef(repeat);
  const volumeRef = useRef(volume);
  const mutedRef = useRef(muted);
  queueRef.current = queue;
  volumeRef.current = volume;
  mutedRef.current = muted;
  indexRef.current = index;
  repeatRef.current = repeat;

  const current = index >= 0 ? queue[index] ?? null : null;
  const currentRef = useRef(current);
  currentRef.current = current;

  /**
   * Starts playback without letting an iOS audio-session refusal crash the app.
   * `trackId` is passed when a song was just loaded, since state may not have
   * caught up yet; otherwise the current song is assumed.
   */
  const startPlayback = useCallback((trackId?: string) => {
    try {
      engine.play();
      setPlayError(null);
    } catch (e: any) {
      const message = 'The phone wouldn’t let audio start. Close other apps playing sound, then tap play again.';
      logger.warn('playback.start.failed', { error: e });
      setPlayError(message);
      bus.emit('playback.error', { trackId: trackId ?? currentRef.current?.id ?? '', message: String(e?.message ?? e) });
    }
  }, [engine]);

  // Ask for the music-app audio session up front (load() asks again per song).
  useEffect(() => {
    engine.configureSession();
  }, [engine]);

  const load = useCallback(
    async (track: Track, autoplay = true) => {
      await engine.load(
        { uri: track.uri, title: track.title, artist: track.artist },
        { volume: volumeRef.current, muted: mutedRef.current },
      );
      // News for the library (recents) and anyone else listening.
      bus.emit('track.played', { trackId: track.id });
      if (autoplay) startPlayback(track.id);
    },
    [engine, startPlayback],
  );

  const playTracks = useCallback<PlayerStoreValue['playTracks']>(
    (tracks, startIndex = 0, opts) => {
      if (!tracks.length) return;
      const wantShuffle = opts?.shuffle ?? false;
      const { queue: q, index: i } = buildQueue(tracks, startIndex, wantShuffle);
      setOriginalQueue(tracks);
      setQueue(q);
      setIndex(i);
      setShuffle(wantShuffle);
      load(q[i]);
    },
    [load],
  );

  const goTo = useCallback(
    (i: number, autoplay = true) => {
      const q = queueRef.current;
      if (i < 0 || i >= q.length) return;
      setIndex(i);
      load(q[i], autoplay);
    },
    [load],
  );

  const perform = useCallback(
    (action: NextAction) => {
      if (action.type === 'restart') {
        engine.seekTo(0);
        startPlayback(currentRef.current?.id);
      } else if (action.type === 'play') {
        goTo(action.index);
      } else if (action.type === 'stop') {
        // End of the queue: load the first song paused, ready to play again.
        goTo(action.index, false);
      }
    },
    [goTo, engine, startPlayback],
  );

  const advance = useCallback(
    (fromFinish: boolean) =>
      perform(nextAction(indexRef.current, queueRef.current.length, repeatRef.current, fromFinish)),
    [perform],
  );

  // Move to the next song when one finishes.
  useEffect(() => {
    if (status.didJustFinish) advance(true);
  }, [status.didJustFinish, advance]);

  // Report durations learned while playing (imported files start at 0).
  useEffect(() => {
    if (current && status.duration > 0 && Math.abs(current.duration - status.duration) > 1) {
      bus.emit('track.durationLearned', { trackId: current.id, seconds: status.duration });
    }
  }, [current, status.duration]);

  // Report player errors (e.g. an unreadable file) once per error message.
  useEffect(() => {
    if (status.error) bus.emit('playback.error', { trackId: currentRef.current?.id ?? '', message: status.error });
  }, [status.error]);

  const previous = useCallback(() => {
    const action = previousAction(indexRef.current, status.currentTime);
    // "Previous" restarts the song in place rather than forcing playback.
    if (action.type === 'restart') engine.seekTo(0);
    else perform(action);
  }, [perform, engine, status.currentTime]);

  const play = useCallback(() => {
    if (!current) return;
    if (status.duration > 0 && status.currentTime >= status.duration - 0.5) engine.seekTo(0);
    startPlayback(current.id);
  }, [current, engine, startPlayback, status.currentTime, status.duration]);

  const pause = useCallback(() => engine.pause(), [engine]);

  const seek = useCallback((seconds: number) => engine.seekTo(Math.max(0, seconds)), [engine]);

  const skipBy = useCallback(
    (seconds: number) => {
      if (!current) return;
      engine.seekTo(seekBy(status.currentTime, seconds, status.duration));
    },
    [current, engine, status.currentTime, status.duration],
  );

  const setVolume = useCallback(
    (value: number) => {
      const v = clampVolume(value);
      setVolumeState(v);
      engine.setVolume(v);
      // Dragging the volume up un-mutes, like most music apps.
      if (v > 0 && mutedRef.current) {
        setMuted(false);
        engine.setMuted(false);
      }
    },
    [engine],
  );

  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    setMuted(next);
    engine.setMuted(next);
    // Un-muting at zero volume would still be silent, so bring it back up.
    if (!next && volumeRef.current === 0) {
      setVolumeState(0.5);
      engine.setVolume(0.5);
    }
  }, [engine]);

  const toggleShuffle = useCallback(() => {
    const cur = queueRef.current[indexRef.current];
    if (!cur) {
      setShuffle(s => !s);
      return;
    }
    const next = toggleShuffleQueue(originalQueue, cur, shuffle);
    setQueue(next.queue);
    setIndex(next.index);
    setShuffle(!shuffle);
  }, [shuffle, originalQueue]);

  const togglePlay = useCallback(() => {
    if (status.playing) pause();
    else play();
  }, [status.playing, play, pause]);

  const cycleRepeat = useCallback(() => {
    setRepeat(nextRepeatMode);
  }, []);

  const value = useMemo<PlayerStoreValue>(
    () => ({
      current,
      queue,
      index,
      isPlaying: status.playing,
      isBuffering: status.isBuffering,
      position: status.currentTime,
      duration: status.duration || current?.duration || 0,
      shuffle,
      repeat,
      error: playError ?? (status.error ? `Couldn’t play this file: ${status.error}` : null),
      volume,
      muted,
      playTracks,
      togglePlay,
      play,
      pause,
      next: () => advance(false),
      previous,
      seek,
      skipBy,
      setVolume,
      toggleMute,
      toggleShuffle,
      cycleRepeat,
      jumpTo: (i: number) => goTo(i),
    }),
    [current, queue, index, status, playError, shuffle, repeat, volume, muted, playTracks, togglePlay, play, pause, advance, previous, seek, skipBy, setVolume, toggleMute, toggleShuffle, cycleRepeat, goTo],
  );

  return <PlayerStoreContext.Provider value={value}>{children}</PlayerStoreContext.Provider>;
}

/** The PlayerStore. Must be used inside `PlayerStoreProvider`. */
export function usePlayerStore(): PlayerStoreValue {
  const ctx = useContext(PlayerStoreContext);
  if (!ctx) throw new Error('usePlayerStore must be used inside PlayerStoreProvider');
  return ctx;
}
