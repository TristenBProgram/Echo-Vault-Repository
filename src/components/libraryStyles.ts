import { StyleSheet } from 'react-native';
import { colors, spacing } from '../theme';

export const libraryStyles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: colors.bg,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  sort: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  sortText: {
    color: colors.textDim,
    fontSize: 13,
  },
  empty: {
    color: colors.textDim,
    textAlign: 'center',
    marginTop: spacing.xxl,
  },
  artistRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.md,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  artistName: {
    color: colors.text,
    fontSize: 16,
    fontWeight: '600',
  },
  artistSub: {
    color: colors.textDim,
    fontSize: 13,
    marginTop: 2,
  },
});
