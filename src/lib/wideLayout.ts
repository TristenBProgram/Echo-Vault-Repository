import { StyleSheet } from 'react-native';
import { spacing } from '../theme';

/**
 * Shared desktop (wide browser) layout, so every page lines up the same way:
 * content sits in one centered column; sections inside it add their own
 * spacing.lg side padding, as they do on phones.
 */
export const wideLayout = StyleSheet.create({
  column: { width: '100%', maxWidth: 1240, alignSelf: 'center', paddingHorizontal: spacing.md, paddingTop: spacing.lg },
});
