/**
 * Web-only theme ("Midnight Glass"). Metro picks this file instead of
 * `theme.ts` when bundling for the browser, so the phone app keeps its
 * original colors. Same keys as `theme.ts`, so every screen works unchanged.
 */
export const colors = {
  bg: '#0B0B12',
  surface: '#14121C',
  surfaceHigh: '#1D1A28',
  border: '#2A2638',
  text: '#F5F5F7',
  textDim: '#A6A6B4',
  textFaint: '#7A7A8C',
  accent: '#FF6B4A',
  onAccent: '#1A0B06',
};

export const spacing = {
  xs: 4,
  sm: 8,
  md: 12,
  lg: 16,
  xl: 24,
  xxl: 32,
};
