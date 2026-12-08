import { Ionicons } from '@expo/vector-icons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FlatList,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Artwork } from '../../components/Artwork';
import { libraryStyles } from '../../components/libraryStyles';
import { PlaylistOrganizer } from '../../components/PlaylistOrganizer';
import { MiniPlayer } from '../../components/MiniPlayer';
import { TrackListHeader, TrackRow } from '../../components/TrackRow';
import { wideLayout } from '../../lib/wideLayout';
import { useWideWeb } from '../../lib/useWideWeb';
import { useLibrary } from '../../context/LibraryContext';
import { usePlayer } from '../../context/PlayerContext';
import { showAlert } from '../../lib/dialog';
import { colors, spacing } from '../../theme';
import type { Track } from '../../types';
import {
  searchTracks,
  sortTracks,
  type SortMode,
} from '../../lib/tracks';

type Tab = 'songs' | 'artists' | 'playlists';
type Sort = SortMode;

const SORT_LABEL: Record<Sort, string> = {
  title: 'A–Z',
  artist: 'Artist',
  recent: 'Recently added',
};

export default function LibraryScreen() {
  const router = useRouter();
  const lib = useLibrary();
  const { playTracks } = usePlayer();
  const [tab, setTab] = useState<Tab>('songs');
  const [sort, setSort] = useState<Sort>('title');
  const [query, setQuery] = useState('');
  const wide = useWideWeb();

  // Home links here with ?tab=playlists, ?playlist=<id> (open it) or ?create=1 (new playlist).
  const params = useLocalSearchParams<{ tab?: string; playlist?: string; create?: string }>();
  const openPlaylistId = params.playlist || undefined;
  const openCreate = params.create === '1';
  const showPlaylists = params.tab === 'playlists' || !!openPlaylistId || openCreate;
  // Switch to the Playlists tab once per link (state adjusted during render, not in an effect).
  const linkKey = showPlaylists ? `${params.tab ?? ''}|${openPlaylistId ?? ''}|${openCreate}` : null;
  const [handledLink, setHandledLink] = useState<string | null>(null);
  if (linkKey !== handledLink) {
    setHandledLink(linkKey);
    if (linkKey) {
      setTab('playlists');
      setQuery('');
    }
  }
  useEffect(() => {
    if (params.tab) router.setParams({ tab: undefined });
  }, [params.tab, router]);
  const clearOpenParams = useCallback(
    () => router.setParams({ playlist: undefined, create: undefined }),
    [router],
  );

  const q = query.trim().toLowerCase();
  // Existing songs
  const songs = useMemo(() => {
    return sortTracks(searchTracks(lib.tracks, q), sort);
  }, [lib.tracks, q, sort]);
  // Existing artists
  const artists = useMemo(
    () =>
      q
        ? lib.artists.filter(a =>
            a.name.toLowerCase().includes(q)
          )
        : lib.artists,
    [lib.artists, q],
  );
  const cycleSort = () =>
    setSort(s =>
      s === 'title'
        ? 'artist'
        : s === 'artist'
          ? 'recent'
          : 'title'
    );
  // Existing remove-song functionality
  const confirmRemove = (t: Track) => {
    if (t.source !== 'imported') {
      showAlert(
        t.title,
        'This song is on your phone. Delete it with your Files app if you want it gone.'
      );
      return;
    }
    showAlert(
      'Remove song?',
      `“${t.title}” will be removed from the app.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => lib.removeTrack(t.id),
        },
      ]
    );
  };

  const renderHeader = (onCreatePlaylist?: () => void) => (
    <>
        <View style={libraryStyles.header}>
          <Text style={[styles.heading, wide && styles.headingWide]}>
            Library
          </Text>
          <View style={styles.headerButtons}>
            {lib.canScan && (
              <Pressable
                onPress={lib.scan}
                hitSlop={8}
                accessibilityLabel={Platform.OS === 'web' ? 'Scan a folder' : 'Rescan phone'}
              >
                <Ionicons
                  name="refresh"
                  size={24}
                  color={colors.text}
                />
              </Pressable>
            )}
            <Pressable
              onPress={
                tab === 'playlists'
                  ? onCreatePlaylist
                  : lib.importFiles
              }
              hitSlop={8}
              accessibilityLabel={
                tab === 'playlists'
                  ? 'Create playlist'
                  : 'Add from Files'
              }
            >
              <Ionicons
                name="add"
                size={28}
                color={colors.text}
              />
            </Pressable>
          </View>
        </View>
        <View style={styles.search}>
          <Ionicons
            name="search"
            size={18}
            color={colors.textDim}
          />
          <TextInput
            value={query}
            onChangeText={setQuery}
            placeholder={
              tab === 'playlists'
                ? 'Search playlists'
                : 'Search songs and artists'
            }
            placeholderTextColor={colors.textFaint}
            style={styles.input}
            autoCorrect={false}
            returnKeyType="search"
            clearButtonMode="while-editing"
          />
        </View>
        <View style={styles.chips}>
          {(['songs', 'artists', 'playlists'] as Tab[]).map(t => (
            <Pressable
              key={t}
              onPress={() => {
                setTab(t);
                setQuery('');
              }}
              style={[
                styles.chip,
                tab === t && styles.chipActive,
              ]}
            >
              <Text
                style={[
                  styles.chipText,
                  tab === t && styles.chipTextActive,
                ]}
              >
                {t === 'songs'
                  ? 'Songs'
                  : t === 'artists'
                    ? 'Artists'
                    : 'Playlists'}
              </Text>
            </Pressable>
          ))}
          {tab === 'songs' && (
            <Pressable
              onPress={cycleSort}
              style={libraryStyles.sort}
              hitSlop={6}
            >
              <Ionicons
                name="swap-vertical"
                size={16}
                color={colors.textDim}
              />
              <Text style={libraryStyles.sortText}>
                {SORT_LABEL[sort]}
              </Text>
            </Pressable>
          )}
        </View>
        {lib.notice && <Text style={wide ? styles.noticeWide : libraryStyles.empty} accessibilityLiveRegion="polite">{lib.notice}</Text>}
    </>
  );

  return (
    <>
      <PlaylistOrganizer
        active={tab === 'playlists'}
        query={q}
        onClearSearch={() => setQuery('')}
        renderHeader={renderHeader}
        openPlaylistId={openPlaylistId}
        openCreate={openCreate}
        onOpened={clearOpenParams}
      />
      {tab !== 'playlists' && (
        <SafeAreaView style={libraryStyles.screen} edges={['top']}>
          <View style={[{ flex: 1 }, wide && wideLayout.column]}>
          {renderHeader()}
          {wide && tab === 'songs' && songs.length > 0 && <TrackListHeader />}
          {tab === 'songs' ? (
            <FlatList
              data={songs}
              keyExtractor={t => t.id}
              renderItem={({ item, index }) => (
                <TrackRow
                  track={item}
                  onPress={() =>
                    playTracks(songs, index)
                  }
                  onLongPress={() =>
                    confirmRemove(item)
                  }
                />
              )}
              ListEmptyComponent={
                <Text style={libraryStyles.empty}>
                  {q ? 'No matches.' : 'No songs yet.'}
                </Text>
              }
              contentContainerStyle={{
                paddingBottom: spacing.xl,
              }}
              keyboardShouldPersistTaps="handled"
            />
          ) : (
            <FlatList
              data={artists}
              keyExtractor={a => a.name}
              renderItem={({ item }) => (
                <Pressable
                  style={({ pressed }) => [
                    libraryStyles.artistRow,
                    pressed && {
                      backgroundColor: colors.surface,
                    },
                  ]}
                  onPress={() =>
                    router.push({
                      pathname: '/artist/[name]',
                      params: { name: item.name },
                    })
                  }
                >
                  <Artwork
                    track={item.tracks[0]}
                    seed={item.name}
                    label={item.name}
                    size={56}
                    round
                  />
                  <View style={{ flex: 1 }}>
                    <Text
                      style={libraryStyles.artistName}
                      numberOfLines={1}
                    >
                      {item.name}
                    </Text>
                    <Text style={libraryStyles.artistSub}>
                      {item.tracks.length}{' '}
                      {item.tracks.length === 1
                        ? 'song'
                        : 'songs'}
                    </Text>
                  </View>
                  <Ionicons
                    name="chevron-forward"
                    size={18}
                    color={colors.textFaint}
                  />
                </Pressable>
              )}
              ListEmptyComponent={
                <Text style={libraryStyles.empty}>
                  {q ? 'No matches.' : 'No artists yet.'}
                </Text>
              }
              contentContainerStyle={{
                paddingBottom: spacing.xl,
              }}
              keyboardShouldPersistTaps="handled"
            />
          )}
          </View>
          <MiniPlayer />
        </SafeAreaView>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  // Desktop: same heading size as the other pages; the scan notice sits under the tabs.
  headingWide: { fontSize: 40, letterSpacing: -1.2 },
  noticeWide: { color: colors.textDim, fontSize: 13, paddingHorizontal: spacing.lg, marginBottom: spacing.md },
  heading: {
    color: colors.text,
    fontSize: 30,
    fontWeight: '800',
    letterSpacing: -0.5,
  },
  headerButtons: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.lg,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.surfaceHigh,
    marginHorizontal: spacing.lg,
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    borderRadius: 10,
  },
  input: {
    flex: 1,
    color: colors.text,
    fontSize: 15,
    paddingVertical: 10,
  },
  chips: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  chip: {
    paddingVertical: 7,
    paddingHorizontal: 14,
    borderRadius: 999,
    backgroundColor: colors.surfaceHigh,
  },
  chipActive: {
    backgroundColor: colors.accent,
  },
  chipText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  chipTextActive: {
    color: colors.onAccent,
  },
});
