/**
 * SCAN NOTICES (Domain layer, pure).
 *
 * The words the person sees after a scan, kept out of the LibraryStore so
 * they are unit tested and stay consistent between Android and web. Part of
 * the Scan Device reliability goal (99% monthly SLO): every scan ends with a
 * clear outcome, and a failure says the library is untouched.
 */

/** Counts behind the success notice. */
export type ScanNoticeCounts = { added: number; skipped: number; errors: number };

/** Shown when a scan fails for any reason other than permission or support. */
export const SCAN_FAILED_NOTICE = 'Scan failed. Your library is safe — try again later.';

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * "Scan finished: 3 songs added, 2 skipped." plus, when files could not be
 * read or saved, "1 file couldn't be read."
 */
export function scanFinishedNotice({ added, skipped, errors }: ScanNoticeCounts): string {
  const base = `Scan finished: ${plural(added, 'song', 'songs')} added, ${skipped} skipped.`;
  return errors > 0 ? `${base} ${plural(errors, 'file', 'files')} couldn’t be read.` : base;
}
