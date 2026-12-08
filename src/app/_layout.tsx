import { DarkTheme, ThemeProvider } from 'expo-router/react-navigation';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { installCrashReporter } from '../adapters/crashReporter';
import { logBusEvents } from '../adapters/logger';
import { RepositoryProvider } from '../stores/RepositoryProvider';
import { LibraryStoreProvider } from '../stores/LibraryStore';
import { PlaylistStoreProvider } from '../stores/PlaylistStore';
import { RecsStoreProvider } from '../stores/RecsStore';
import { PlayerStoreProvider } from '../stores/PlayerStore';
import { colors } from '../theme';
import { Platform } from 'react-native';
import { UpdateAnnouncement } from '../components/UpdateAnnouncement';

// Installed at module load (not in an effect) so errors thrown during the
// very first render are caught too. Idempotent, so Fast Refresh is safe.
installCrashReporter();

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

/**
 * Composition root. Layered + Event-Driven: screens (Presentation) read the
 * feature stores below (State), which call down into domain logic and the
 * adapters, and react to each other only through the event bus. The logger
 * subscribes to every bus event for the app's lifetime.
 */
export default function RootLayout() {
  useEffect(() => logBusEvents(), []);

  return (
    <ThemeProvider value={theme}>
      {/* Shared repository session (loads the saved library once). */}
      <RepositoryProvider>
        {/* One independent store per feature; order doesn't create dependencies. */}
        <LibraryStoreProvider>
          <PlaylistStoreProvider>
            <RecsStoreProvider>
              <PlayerStoreProvider>
                <StatusBar style="light" />
                <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: colors.bg } }}>
                  <Stack.Screen name="(tabs)" />
                  <Stack.Screen name="artist/[name]" />
                  <Stack.Screen name="recommendations" />
                  <Stack.Screen name="quick-transfer" />
                  {/* On the web the player draws its own slide-up over the page beneath it. */}
                  <Stack.Screen
                    name="player"
                    options={
                      Platform.OS === 'web'
                        ? { presentation: 'transparentModal', animation: 'none', contentStyle: { backgroundColor: 'transparent' } }
                        : { presentation: 'modal', animation: 'slide_from_bottom' }
                    }
                  />
                </Stack>
                {/* Expo Go update notices don't apply to the website. */}
                {Platform.OS !== 'web' && <UpdateAnnouncement />}
              </PlayerStoreProvider>
            </RecsStoreProvider>
          </PlaylistStoreProvider>
        </LibraryStoreProvider>
      </RepositoryProvider>
    </ThemeProvider>
  );
}
