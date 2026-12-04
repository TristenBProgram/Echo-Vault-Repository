/**
 * A small line that tells the person where their library is saved on the web:
 * "Synced to EchoVault server" or "Saved in this browser". Renders nothing on
 * the phone, and nothing until the library has loaded.
 */
import React from 'react';
import { Platform, StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useStorageMode } from '../context/LibraryContext';
import { colors } from '../theme';

export function StorageModeBadge({ style }: { style?: StyleProp<ViewStyle> }) {
  const mode = useStorageMode();
  if (Platform.OS !== 'web' || !mode) return null;
  const server = mode === 'server';
  const label = server ? 'Synced to EchoVault server' : 'Saved in this browser';
  return (
    <View style={[styles.row, style]} accessibilityLabel={label} testID="storage-mode">
      <Ionicons name={server ? 'cloud-done-outline' : 'laptop-outline'} size={13} color={colors.textDim} />
      <Text style={styles.text}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  text: { color: colors.textDim, fontSize: 12 },
});
