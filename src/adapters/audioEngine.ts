/**
 * AUDIO ENGINE (Data & Platform adapter layer).
 *
 * Wraps expo-audio behind a small interface so the PlayerStore deals only in
 * "load this song", "play", "seek" and a plain status object. Everything
 * platform-specific lives here: the expo-audio player and its status hook,
 * the phone's audio session (background playback, silent mode), and the
 * lock-screen / notification metadata.
 */
import { useMemo } from 'react';
import { setAudioModeAsync, useAudioPlayer, useAudioPlayerStatus } from 'expo-audio';
import { logger } from './logger';

/** Live playback status, refreshed about four times a second. */
export type AudioEngineStatus = {
  playing: boolean;
  isBuffering: boolean;
  /** Position in seconds. */
  currentTime: number;
  /** Length in seconds, 0 until known. */
  duration: number;
  /** True for the status update in which the song reached its end. */
  didJustFinish: boolean;
  /** Error message from the player, or null. */
  error: string | null;
};

/** What to load: where the audio is plus what to show on the lock screen. */
export type AudioSourceInfo = { uri: string; title: string; artist: string };

/** Commands the PlayerStore can give the audio engine. */
export interface AudioEngine {
  /**
   * Prepares the audio session, swaps in `source` (paused), applies volume and
   * mute, and shows its title/artist on the lock screen.
   */
  load(source: AudioSourceInfo, settings: { volume: number; muted: boolean }): Promise<void>;
  /** Starts or resumes playback. Throws if the system refuses to start audio. */
  play(): void;
  pause(): void;
  seekTo(seconds: number): void;
  setVolume(volume: number): void;
  setMuted(muted: boolean): void;
  /** Requests the full music-app audio session; resolves true if granted. */
  configureSession(): Promise<boolean>;
}

/**
 * Asks the phone for a music-app audio session (keeps playing in the
 * background, pauses other apps' audio). iOS can refuse this, for example in
 * Expo Go or while another app holds the audio, and the refusal can be thrown
 * straight away rather than as a rejected promise, so everything is awaited
 * inside try/catch. On refusal we fall back to a basic session that still
 * plays. Returns true if the full session was granted.
 */
export async function configureAudioSession(): Promise<boolean> {
  try {
    await setAudioModeAsync({
      playsInSilentMode: true,
      shouldPlayInBackground: true,
      interruptionMode: 'doNotMix',
    });
    return true;
  } catch (e) {
    logger.warn('audio.session.limited', { message: 'Full audio session unavailable, using basic playback', error: e });
    try {
      await setAudioModeAsync({ playsInSilentMode: true, interruptionMode: 'mixWithOthers' });
    } catch {}
    return false;
  }
}

/**
 * Creates one audio player for the lifetime of the calling component and
 * returns a stable `engine` (safe in hook dependency lists) plus live `status`.
 */
export function useAudioEngine(): { engine: AudioEngine; status: AudioEngineStatus } {
  const player = useAudioPlayer(null, { updateInterval: 250 });
  const raw = useAudioPlayerStatus(player);

  const engine = useMemo<AudioEngine>(() => ({
    async load(source, settings) {
      await configureAudioSession();
      player.replace({ uri: source.uri, name: source.title });
      player.volume = settings.volume;
      player.muted = settings.muted;
      try {
        player.setActiveForLockScreen(true, { title: source.title, artist: source.artist });
      } catch (e) {
        logger.warn('audio.lockScreen.unavailable', { error: e });
      }
    },
    play: () => player.play(),
    pause: () => player.pause(),
    seekTo: seconds => {
      player.seekTo(seconds);
    },
    setVolume: volume => {
      player.volume = volume;
    },
    setMuted: muted => {
      player.muted = muted;
    },
    configureSession: configureAudioSession,
  }), [player]);

  // Only the fields the app uses, as a stable shape independent of expo-audio.
  const status = useMemo<AudioEngineStatus>(() => ({
    playing: raw.playing,
    isBuffering: raw.isBuffering,
    currentTime: raw.currentTime,
    duration: raw.duration,
    didJustFinish: raw.didJustFinish,
    error: raw.error ?? null,
  }), [raw.playing, raw.isBuffering, raw.currentTime, raw.duration, raw.didJustFinish, raw.error]);

  return { engine, status };
}
