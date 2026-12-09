import { Ionicons } from '@expo/vector-icons';
import { useEffect, useMemo, useState, type ComponentProps, type ReactNode } from 'react';
import { Alert, FlatList, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { libraryStyles } from './libraryStyles';
import { MiniPlayer } from './MiniPlayer';
import { TrackListHeader, TrackRow } from './TrackRow';
import { PlaylistCover } from './PlaylistCover';
import { wideLayout } from '../lib/wideLayout';
import { useWideWeb } from '../lib/useWideWeb';
import { useLibrary } from '../context/LibraryContext';
import { usePlayer } from '../context/PlayerContext';
import { isPlaylistNameUnique, MAX_PLAYLIST_NAME_LENGTH, validatePlaylistName } from '../lib/playlistCreate';
import { exportPlaylistData, matchPlaylistTracks, parsePlaylistData } from '../lib/playlistTransfer';
import { searchPlaylists, sortPlaylists, type PlaylistSort } from '../lib/playlists';
import { searchTracks } from '../lib/tracks';
import { colors, spacing } from '../theme';
import type { Playlist, PlaylistCategory, Track } from '../types';

type PlaylistOrganizerProps = {
  active: boolean;
  query: string;
  onClearSearch: () => void;
  renderHeader: (onCreatePlaylist: () => void) => ReactNode;
  /** Open this playlist straight away (from a Home screen link). */
  openPlaylistId?: string;
  /** Open the New playlist dialog straight away (from a Home screen link). */
  openCreate?: boolean;
  /** Called once a requested playlist or dialog has been opened. */
  onOpened?: () => void;
};

const SORT_LABEL: Record<PlaylistSort, string> = { name: 'A–Z', category: 'Category', recent: 'Recent' };
const NEXT_SORT: Record<PlaylistSort, PlaylistSort> = { name: 'category', category: 'recent', recent: 'name' };

const CATEGORIES: PlaylistCategory[] = [
  'Workout',
  'Study',
  'Driving',
  'Chill',
  'Party',
  'Sleep',
  'Hip-Hop',
  'R&B',
  'Pop',
  'Country',
  'Rock',
  'Favorites',
  'Custom',
];
const CATEGORY_ICON: Record<PlaylistCategory, ComponentProps<typeof Ionicons>['name']> = {
  Workout: 'barbell',
  Study: 'book',
  Driving: 'car',
  Chill: 'moon',
  Party: 'musical-notes',
  Sleep: 'cloudy-night',
  'Hip-Hop': 'headset',
  'R&B': 'heart',
  Pop: 'star',
  Country: 'sunny',
  Rock: 'flash',
  Favorites: 'heart',
  Custom: 'list',
};

function showPlaylistAlert(title: string, message: string) {
  if (Platform.OS === 'web') {
    window.alert(message);
    return;
  }
  Alert.alert(title, message);
}

function confirmPlaylistAction(title: string, message: string, action: string, onConfirm: () => void) {
  if (Platform.OS === 'web') {
    if (window.confirm(message)) onConfirm();
    return;
  }
  Alert.alert(title, message, [
    { text: 'Cancel', style: 'cancel' },
    { text: action, style: 'destructive', onPress: onConfirm },
  ]);
}

export function PlaylistOrganizer({ active, query, onClearSearch, renderHeader, openPlaylistId, openCreate, onOpened }: PlaylistOrganizerProps) {
  const lib = useLibrary();
  const { playTracks } = usePlayer();
  const { getTracksForPlaylist } = lib;

  const [playlistSort, setPlaylistSort] =
    useState<PlaylistSort>('name');
  const [selectedPlaylistId, setSelectedPlaylistId] =
    useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [showRename, setShowRename] = useState(false);
  const [showAddSongs, setShowAddSongs] = useState(false);
  const [playlistName, setPlaylistName] = useState('');
  const [renameName, setRenameName] = useState('');
  const [category, setCategory] =
    useState<PlaylistCategory>('Custom');
  const [songQuery, setSongQuery] = useState('');

  const playlists = useMemo(
    () => active ? sortPlaylists(searchPlaylists(lib.playlists, query), playlistSort) : [],
    [active, lib.playlists, query, playlistSort],
  );
  const libraryTrackIds = useMemo(() => new Set(lib.tracks.map(track => track.id)), [lib.tracks]);

  const selectedPlaylist = lib.playlists.find(playlist => playlist.id === selectedPlaylistId);
  const playlistTracks = useMemo(
    () => selectedPlaylistId ? getTracksForPlaylist(selectedPlaylistId) : [],
    [selectedPlaylistId, getTracksForPlaylist],
  );
  const filteredAddSongs = useMemo(
    () => showAddSongs ? searchTracks(lib.tracks, songQuery.trim().toLowerCase()) : [],
    [lib.tracks, showAddSongs, songQuery],
  );

  const wide = useWideWeb();

  // Links from the Home screen open a playlist or the New playlist dialog
  // (state adjusted during render, once per link; the link is then cleared).
  const requestKey = openPlaylistId ? `p:${openPlaylistId}` : openCreate ? 'create' : null;
  const [handledRequest, setHandledRequest] = useState<string | null>(null);
  if (requestKey !== handledRequest) {
    setHandledRequest(requestKey);
    if (openPlaylistId) setSelectedPlaylistId(openPlaylistId);
    if (openCreate) {
      setSelectedPlaylistId(null);
      setShowCreate(true);
    }
  }
  useEffect(() => {
    if (requestKey) onOpened?.();
  }, [requestKey, onOpened]);

  // Keep the playlist sort selected when switching Library tabs.
  if (!active) return null;

  const handleCreatePlaylist = () => {
    if (!validatePlaylistName(playlistName)) {
      showPlaylistAlert('Invalid playlist name', 'Please enter a valid playlist name (1–60 characters).');
      return;
    }
    if (!isPlaylistNameUnique(playlistName, lib.playlists)) {
      showPlaylistAlert('Duplicate playlist name', 'Duplicate playlist names are not allowed. Please choose a different name.');
      return;
    }
    if (!lib.createNewPlaylist(playlistName, category)) {
      showPlaylistAlert('Could not create playlist', 'Please check the playlist name and try again.');
      return;
    }
    setShowCreate(false);
    setPlaylistName('');
    setCategory('Custom');
    onClearSearch();
  };

  const handleRenamePlaylist = () => {
    if (!selectedPlaylist) return;
    if (!validatePlaylistName(renameName)) {
      showPlaylistAlert('Invalid playlist name', 'Please enter a valid playlist name (1–60 characters).');
      return;
    }
    if (!isPlaylistNameUnique(renameName, lib.playlists, selectedPlaylist.id)) {
      showPlaylistAlert('Duplicate playlist name', 'Duplicate playlist names are not allowed. Please choose a different name.');
      return;
    }
    if (!lib.renameExistingPlaylist(selectedPlaylist.id, renameName)) {
      showPlaylistAlert('Could not rename playlist', 'Please check the playlist name and try again.');
      return;
    }
    setShowRename(false);
    setRenameName('');
  };

  const handleExportPlaylist = (playlist: Playlist) => {
    try {
      const data = exportPlaylistData(playlist, lib.tracks);
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = (playlist.name.replace(/[^a-z0-9-_ ]/gi, '').trim() || 'playlist') + '.echovault.json';
      document.body.appendChild(anchor);
      try {
        anchor.click();
      } finally {
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
    } catch {
      showPlaylistAlert('Export failed', 'EchoVault could not create this playlist file.');
    }
  };

  const handleImportPlaylist = () => {
    const picker = document.createElement('input');
    picker.type = 'file';
    picker.accept = '.json,application/json';
    picker.onchange = async () => {
      const file = picker.files?.[0];
      if (!file) return;
      if (file.size > 2 * 1024 * 1024) {
        showPlaylistAlert('File too large', 'Choose a playlist file smaller than 2 MB.');
        return;
      }
      try {
        const imported = parsePlaylistData(await file.text());
        const matched = matchPlaylistTracks(imported.tracks, lib.tracks);
        const baseName = imported.playlist.name;
        const existingNames = new Set(lib.playlists.map(playlist => playlist.name.toLocaleLowerCase()));
        let name = baseName;
        let suffix = 2;
        while (existingNames.has(name.toLocaleLowerCase())) {
          name = `${baseName} (${suffix++})`;
        }
        lib.importPlaylist(name, imported.playlist.category, matched.trackIds);
        onClearSearch();
        showPlaylistAlert(
          'Playlist imported',
          `Imported "${name}" with ${matched.trackIds.length} matched songs. ${matched.missing.length} songs were skipped.`,
        );
      } catch (error) {
        showPlaylistAlert('Could not import playlist', error instanceof Error ? error.message : 'The selected file could not be read.');
      }
    };
    picker.click();
  };

  const handleDeletePlaylist = () => {
    if (!selectedPlaylist) return;
    confirmPlaylistAction(
      'Delete playlist?',
      `Delete "${selectedPlaylist.name}"? Your songs will remain in your music library.`,
      'Delete',
      () => {
        lib.deletePlaylist(selectedPlaylist.id);
        setSelectedPlaylistId(null);
      },
    );
  };
  const handlePlayPlaylist = (index = 0) => {
    if (playlistTracks.length === 0) {
      showPlaylistAlert(
        'Empty playlist',
        'Add songs to this playlist first.'
      );
      return;
    }
    playTracks(playlistTracks, index);
  };
  const confirmRemoveSong = (playlistId: string, track: Track) => {
    confirmPlaylistAction(
      'Remove from playlist?',
      `Remove "${track.title}" from this playlist?`,
      'Remove',
      () => lib.removeTrackFromPlaylist(playlistId, track.id),
    );
  };

  const renderPlaylist = ({ item }: { item: Playlist }) => {
    const songCount = item.trackIds.reduce((count, id) => count + Number(libraryTrackIds.has(id)), 0);
    return (
      <Pressable
        style={({ pressed }) => [
          libraryStyles.artistRow,
          pressed && { backgroundColor: colors.surface },
        ]}
        onPress={() => {
          setSelectedPlaylistId(item.id);
          onClearSearch();
        }}
      >
        <PlaylistCover tracks={getTracksForPlaylist(item.id)} size={56} radius={12} icon={CATEGORY_ICON[item.category]} name={item.name} />
        <View style={{ flex: 1 }}>
          <Text
            style={libraryStyles.artistName}
            numberOfLines={1}
          >
            {item.name}
          </Text>
          <Text style={libraryStyles.artistSub}>
            {item.category} · {songCount}{' '}
            {songCount === 1 ? 'song' : 'songs'}
          </Text>
        </View>
        <Ionicons
          name="chevron-forward"
          size={18}
          color={colors.textFaint}
        />
      </Pressable>
    );
  };
  // Playlist detail page inside the library
  if (selectedPlaylist) {
    return (
      <SafeAreaView
        style={libraryStyles.screen}
        edges={['top']}
      >
        <View style={[{ flex: 1 }, wide && wideLayout.column]}>
        <View style={libraryStyles.header}>
          <Pressable
            style={styles.backButton}
            onPress={() => setSelectedPlaylistId(null)}
          >
            <Ionicons
              name="chevron-back"
              size={25}
              color={colors.text}
            />
            <Text style={styles.backText}>Playlists</Text>
          </Pressable>
        </View>
        <FlatList
          data={playlistTracks}
          keyExtractor={item => item.id}
          ListHeaderComponent={
            <>
            <View style={[styles.detailHeader, wide && styles.detailHeaderWide]}>
              <View style={[styles.largeArtwork, wide && styles.largeArtworkWide]}>
                <PlaylistCover
                  tracks={playlistTracks}
                  size={wide ? 200 : 150}
                  radius={wide ? 24 : 20}
                  icon={CATEGORY_ICON[selectedPlaylist.category]}
                  name={selectedPlaylist.name}
                />
              </View>
              <View style={wide ? styles.detailTextWide : styles.detailText}>
              {wide && <Text style={styles.detailEyebrow}>PLAYLIST</Text>}
              <Text style={[styles.detailTitle, wide && styles.detailTitleWide]}>
                {selectedPlaylist.name}
              </Text>
              <Text style={libraryStyles.artistSub}>
                {selectedPlaylist.category} ·{' '}
                {playlistTracks.length} songs
              </Text>
              <View style={styles.actionRow}>
                <Pressable
                  style={styles.primaryButton}
                  onPress={() => handlePlayPlaylist()}
                >
                  <Ionicons
                    name="play"
                    size={20}
                    color={colors.onAccent}
                  />
                  <Text style={styles.primaryText}>
                    Play
                  </Text>
                </Pressable>
                <Pressable
                  style={styles.secondaryButton}
                  onPress={() => {
                    setSongQuery('');
                    setShowAddSongs(true);
                  }}
                >
                  <Ionicons
                    name="add"
                    size={20}
                    color={colors.text}
                  />
                  <Text style={styles.secondaryText}>
                    Add Songs
                  </Text>
                </Pressable>
              </View>
              {Platform.OS === 'web' && (
                <View style={styles.actionRow}>
                  <Pressable style={styles.secondaryButton} onPress={() => handleExportPlaylist(selectedPlaylist)}>
                    <Ionicons name="download-outline" size={18} color={colors.text} />
                    <Text style={styles.secondaryText}>Export JSON</Text>
                  </Pressable>
                </View>
              )}
              <View style={styles.manageRow}>
                <Pressable
                  onPress={() => {
                    setRenameName(selectedPlaylist.name);
                    setShowRename(true);
                  }}
                >
                  <Text style={styles.manageText}>
                    Rename
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleDeletePlaylist}
                >
                  <Text style={styles.deleteText}>
                    Delete Playlist
                  </Text>
                </Pressable>
              </View>
              </View>
            </View>
            {wide && playlistTracks.length > 0 && <TrackListHeader />}
            </>
          }
          renderItem={({ item, index }) => (
            <View style={styles.playlistTrackRow}>
              <View style={styles.playlistTrack}>
                <TrackRow
                  track={item}
                  onPress={() => handlePlayPlaylist(index)}
                  onLongPress={() => confirmRemoveSong(selectedPlaylist.id, item)}
                />
              </View>
              {/* Wide windows already show a remove button inside the song row. */}
              {Platform.OS === 'web' && !wide && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${item.title} from playlist`}
                  onPress={() => confirmRemoveSong(selectedPlaylist.id, item)}
                >
                  <Ionicons name="remove-circle-outline" size={24} color={colors.textDim} />
                </Pressable>
              )}
            </View>
          )}
          ListEmptyComponent={
            <Text style={libraryStyles.empty}>
              No songs in this playlist yet.
            </Text>
          }
          contentContainerStyle={{
            paddingBottom: spacing.xl,
          }}
        />
        </View>
        <MiniPlayer />
        {/* Add Songs Modal */}
        <Modal
          visible={showAddSongs}
          animationType="slide"
          presentationStyle="pageSheet"
          onRequestClose={() =>
            setShowAddSongs(false)
          }
        >
          <SafeAreaView style={libraryStyles.screen}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>
                Add Songs
              </Text>
              <Pressable
                onPress={() =>
                  setShowAddSongs(false)
                }
              >
                <Text style={styles.doneText}>
                  Done
                </Text>
              </Pressable>
            </View>
            <TextInput
              style={styles.modalInput}
              placeholder="Search your music"
              placeholderTextColor={colors.textFaint}
              value={songQuery}
              onChangeText={setSongQuery}
            />
            <FlatList
              data={filteredAddSongs}
              keyExtractor={item => item.id}
              renderItem={({ item }) => {
                const alreadyAdded =
                  selectedPlaylist.trackIds.includes(
                    item.id
                  );
                return (
                  <Pressable
                    style={styles.songPickerRow}
                    onPress={() => {
                      if (alreadyAdded) {
                        lib.removeTrackFromPlaylist(
                          selectedPlaylist.id,
                          item.id
                        );
                      } else {
                        lib.addTrackToPlaylist(
                          selectedPlaylist.id,
                          item.id
                        );
                      }
                    }}
                  >
                    <View style={{ flex: 1 }}>
                      <Text
                        style={libraryStyles.artistName}
                        numberOfLines={1}
                      >
                        {item.title}
                      </Text>
                      <Text
                        style={libraryStyles.artistSub}
                        numberOfLines={1}
                      >
                        {item.artist}
                      </Text>
                    </View>
                    <Ionicons
                      name={
                        alreadyAdded
                          ? 'checkmark-circle'
                          : 'add-circle-outline'
                      }
                      size={26}
                      color={
                        alreadyAdded
                          ? colors.accent
                          : colors.textDim
                      }
                    />
                  </Pressable>
                );
              }}
              ListEmptyComponent={
                <Text style={libraryStyles.empty}>
                  No songs found.
                </Text>
              }
            />
          </SafeAreaView>
        </Modal>
        {/* Rename Playlist Modal */}
        <Modal
          visible={showRename}
          transparent
          animationType="fade"
          onRequestClose={() =>
            setShowRename(false)
          }
        >
          <View style={styles.modalOverlay}>
            <View style={styles.modalCard}>
              <Text style={styles.modalTitle}>
                Rename Playlist
              </Text>
              <TextInput
                style={styles.modalInput}
                value={renameName}
                onChangeText={setRenameName}
                placeholder="Playlist name"
                placeholderTextColor={
                  colors.textFaint
                }
                maxLength={MAX_PLAYLIST_NAME_LENGTH}
              />
              <View style={styles.modalActions}>
                <Pressable
                  onPress={() =>
                    setShowRename(false)
                  }
                >
                  <Text style={styles.secondaryText}>
                    Cancel
                  </Text>
                </Pressable>
                <Pressable
                  onPress={handleRenamePlaylist}
                >
                  <Text style={styles.doneText}>
                    Save
                  </Text>
                </Pressable>
              </View>
            </View>
          </View>
        </Modal>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={libraryStyles.screen} edges={['top']}>
      <View style={[{ flex: 1 }, wide && wideLayout.column]}>
      {renderHeader(() => setShowCreate(true))}
      <FlatList
        data={playlists}
        keyExtractor={p => p.id}
        renderItem={renderPlaylist}
        ListHeaderComponent={
          <>
            <View style={styles.playlistHeader}>
              <Text style={styles.sectionTitle}>
                My Playlists
              </Text>
              <Pressable
                onPress={() => setPlaylistSort(current => NEXT_SORT[current])}
                style={libraryStyles.sort}
              >
                <Ionicons
                  name="swap-vertical"
                  size={17}
                  color={colors.textDim}
                />
                <Text style={libraryStyles.sortText}>
                  {SORT_LABEL[playlistSort]}
                </Text>
              </Pressable>
            </View>
            <View style={styles.listActions}>
              <Pressable
                style={styles.createPlaylistButton}
                onPress={() => setShowCreate(true)}
                accessibilityRole="button"
                accessibilityLabel="Create playlist"
              >
                <Ionicons name="add" size={20} color={colors.onAccent} />
                <Text style={styles.primaryText}>Create Playlist</Text>
              </Pressable>
              {Platform.OS === 'web' && (
                <Pressable style={styles.importButton} onPress={handleImportPlaylist}>
                  <Ionicons name="folder-open-outline" size={18} color={colors.text} />
                  <Text style={styles.secondaryText}>Import Playlist</Text>
                </Pressable>
              )}
            </View>
          </>
        }
        ListEmptyComponent={
          <View style={styles.emptyContainer}>
            <Ionicons
              name="musical-notes-outline"
              size={54}
              color={colors.textDim}
            />
            <Text style={libraryStyles.empty}>
              {query
                ? 'No matching playlists.'
                : 'No playlists yet.'}
            </Text>
          </View>
        }
        contentContainerStyle={{
          paddingBottom: spacing.xl,
        }}
      />
      </View>

      <MiniPlayer />
      {/* Create Playlist Modal */}
      <Modal
        visible={showCreate}
        transparent
        animationType="slide"
        onRequestClose={() =>
          setShowCreate(false)
        }
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>
              Create Playlist
            </Text>
            <Text style={styles.fieldLabel}>
              Playlist Name
            </Text>
            <TextInput
              style={styles.modalInput}
              value={playlistName}
              onChangeText={setPlaylistName}
              placeholder="My Workout Playlist"
              placeholderTextColor={colors.textFaint}
              maxLength={MAX_PLAYLIST_NAME_LENGTH}
            />
            <Text style={styles.fieldLabel}>
              Choose Category
            </Text>
            <ScrollView
              style={{ maxHeight: 260 }}
              keyboardShouldPersistTaps="handled"
            >
              <View style={styles.categoryGrid}>
                {CATEGORIES.map(c => (
                  <Pressable
                    key={c}
                    onPress={() =>
                      setCategory(c)
                    }
                    style={[
                      styles.categoryChip,
                      category === c &&
                        styles.categoryActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.categoryText,
                        category === c &&
                          styles.categoryTextActive,
                      ]}
                    >
                      {c}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </ScrollView>
            <View style={styles.modalActions}>
              <Pressable
                onPress={() => {
                  setShowCreate(false);
                  setPlaylistName('');
                  setCategory('Custom');
                }}
              >
                <Text style={styles.secondaryText}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                style={styles.primaryButton}
                onPress={handleCreatePlaylist}
              >
                <Text style={styles.primaryText}>
                  Create
                </Text>
              </Pressable>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  playlistTrackRow: { flexDirection: 'row', alignItems: 'center', paddingRight: Platform.OS === 'web' ? spacing.lg : 0 },
  playlistTrack: { flex: 1, minWidth: 0 },
  playlistArtwork: {
    width: 56,
    height: 56,
    backgroundColor: colors.surfaceHigh,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  playlistHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  listActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.md,
  },
  createPlaylistButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    backgroundColor: colors.accent,
    borderRadius: 999,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  importButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: colors.surfaceHigh,
    borderRadius: 999,
    paddingHorizontal: spacing.lg,
    paddingVertical: 10,
  },
  sectionTitle: {
    color: colors.text,
    fontSize: 20,
    fontWeight: '700',
  },
  emptyContainer: {
    alignItems: 'center',
    padding: spacing.xl,
  },
  primaryButton: {
    backgroundColor: colors.accent,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 25,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    marginTop: spacing.md,
  },
  primaryText: {
    color: colors.onAccent,
    fontSize: 14,
    fontWeight: '700',
  },
  secondaryButton: {
    backgroundColor: colors.surfaceHigh,
    paddingHorizontal: 18,
    paddingVertical: 12,
    borderRadius: 25,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: spacing.md,
  },
  secondaryText: {
    color: colors.text,
    fontSize: 14,
    fontWeight: '600',
  },
  backButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  backText: {
    color: colors.text,
    fontSize: 16,
  },
  detailHeader: {
    padding: spacing.lg,
    alignItems: 'center',
  },
  largeArtwork: {
    width: 150,
    height: 150,
    backgroundColor: colors.surfaceHigh,
    borderRadius: 20,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: spacing.md,
  },
  // Desktop: cover beside the title, left-aligned like artist pages.
  detailText: { alignItems: 'center' },
  detailHeaderWide: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.xl + 8, paddingBottom: spacing.xl },
  largeArtworkWide: { width: 200, height: 200, borderRadius: 24, marginBottom: 0 },
  detailTextWide: { flex: 1, minWidth: 0, alignItems: 'flex-start' },
  detailEyebrow: { color: colors.textDim, fontSize: 11, fontWeight: '800', letterSpacing: 1.4 },
  detailTitleWide: { fontSize: 52, letterSpacing: -1.5, textAlign: 'left', marginTop: spacing.xs },
  detailTitle: {
    color: colors.text,
    fontSize: 25,
    fontWeight: '800',
    textAlign: 'center',
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.md,
    alignItems: 'center',
  },
  manageRow: {
    flexDirection: 'row',
    gap: spacing.xl,
    marginTop: spacing.lg,
    marginBottom: spacing.md,
  },
  manageText: {
    color: colors.textDim,
    fontSize: 14,
  },
  deleteText: {
    color: '#F87171',
    fontSize: 14,
  },
  modalOverlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.7)',
    justifyContent: 'center',
    padding: spacing.lg,
  },
  modalCard: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    backgroundColor: colors.surface,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
  },
  modalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: spacing.lg,
  },
  modalTitle: {
    color: colors.text,
    fontSize: 22,
    fontWeight: '700',
    marginBottom: spacing.md,
  },
  modalInput: {
    backgroundColor: colors.surfaceHigh,
    color: colors.text,
    borderRadius: 10,
    padding: 14,
    fontSize: 16,
    marginBottom: spacing.md,
  },
  fieldLabel: {
    color: colors.textDim,
    fontSize: 13,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  categoryGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  categoryChip: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    backgroundColor: colors.surfaceHigh,
    borderRadius: 20,
  },
  categoryActive: {
    backgroundColor: colors.accent,
  },
  categoryText: {
    color: colors.text,
    fontSize: 13,
  },
  categoryTextActive: {
    color: colors.onAccent,
    fontWeight: '700',
  },
  modalActions: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginTop: spacing.lg,
  },
  doneText: {
    color: colors.accent,
    fontSize: 16,
    fontWeight: '700',
  },
  songPickerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
    borderBottomWidth: 0.5,
    borderBottomColor: colors.surfaceHigh,
  },
});
