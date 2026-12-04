/**
 * Pure change detection used by the stores to turn "the list is now X" into
 * granular repository writes. No Expo or React imports.
 */

/** Items to upsert and ids to delete, going from `previous` to `next`. */
export type ListDiff<T> = { upserted: T[]; removedIds: string[] };

/**
 * Compares two lists of id'd items. An item counts as changed when it is new
 * or is a different object than before: domain helpers (mergeScan,
 * renamePlaylist, ...) return new objects for changes and reuse unchanged ones,
 * so identity is an exact, cheap change signal.
 */
export function diffById<T extends { id: string }>(previous: readonly T[], next: readonly T[]): ListDiff<T> {
  const before = new Map(previous.map(item => [item.id, item]));
  const nextIds = new Set(next.map(item => item.id));
  return {
    upserted: next.filter(item => before.get(item.id) !== item),
    removedIds: previous.filter(item => !nextIds.has(item.id)).map(item => item.id),
  };
}
