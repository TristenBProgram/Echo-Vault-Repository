import { Platform, useWindowDimensions } from 'react-native';

/** Browser windows at least this wide get the desktop layout (sidebar and player bar). */
export const WIDE_WEB_MIN_WIDTH = 900;

/**
 * True in a web browser whose window is wide enough for the desktop layout.
 * Always false on phones, so native screens never change.
 */
export function useWideWeb(): boolean {
  const { width } = useWindowDimensions();
  return Platform.OS === 'web' && width >= WIDE_WEB_MIN_WIDTH;
}
