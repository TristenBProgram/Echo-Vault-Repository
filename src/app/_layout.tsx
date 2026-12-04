import { useSyncExternalStore } from 'react';
import { DarkTheme, ThemeProvider } from 'expo-router/react-navigation';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { Platform } from 'react-native';
import { LibraryProvider } from '../context/LibraryContext';
import { PlayerProvider } from '../context/PlayerContext';
import { colors } from '../theme';
import { UpdateAnnouncement } from '../components/UpdateAnnouncement';

const theme = {
  ...DarkTheme,
  colors: {
    ...DarkTheme.colors,
    background: colors.bg,
    card: colors.bg,
    border: colors.border,
    primary: colors.accent,
    text: colors.text,
  },
};

const subscribeToHydration = () => () => {};
const getClientSnapshot = () => true;
const getServerSnapshot = () => false;

export default function RootLayout() {
  const isHydrated = useSyncExternalStore(
    subscribeToHydration,
    getClientSnapshot,
    getServerSnapshot,
  );
  const isReady = Platform.OS !== 'web' || isHydrated;

  // expo-audio creates its web Audio player during render, so defer web rendering until hydration.
  if (!isReady) return null;

  return (
    <ThemeProvider value={theme}>
      <LibraryProvider>
        <PlayerProvider>
          <StatusBar style="light" />
          <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="artist/[name]" />
            <Stack.Screen name="recommendations" />
            <Stack.Screen name="player" options={{ presentation: 'modal', animation: 'slide_from_bottom' }} />
          </Stack>
          <UpdateAnnouncement />
        </PlayerProvider>
      </LibraryProvider>
    </ThemeProvider>
  );
}
