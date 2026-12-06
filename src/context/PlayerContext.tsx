/**
 * PLAYER FACADE (boundary between the Presentation and State layers).
 *
 * Keeps the original `usePlayer()` / `PlayerProvider` imports working. The
 * player now lives in the PlayerStore (`src/stores/PlayerStore.tsx`), which
 * plays sound through the audio engine adapter and reports plays and errors
 * on the event bus instead of calling the library directly.
 */
import { PlayerStoreProvider, usePlayerStore, type PlayerStoreValue } from '../stores/PlayerStore';

/** The `usePlayer()` value (same shape as before the refactor). */
export type PlayerContextValue = PlayerStoreValue;

/** Provides the player. Same as `PlayerStoreProvider`. */
export const PlayerProvider = PlayerStoreProvider;

/** The current player. Must be used inside `PlayerProvider`. */
export const usePlayer = usePlayerStore;
