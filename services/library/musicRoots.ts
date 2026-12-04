/**
 * Library service - approved music folders ("roots") for server-side scans.
 *
 * Architecture role: configuration for the scan feature. The operator lists
 * the folders the server may scan in `MUSIC_DIRS` (separated by the platform
 * path delimiter, `:` on Linux/macOS). Nothing outside these folders is ever
 * listed, read or streamed.
 *
 * Security role (CWE-59): each folder is canonicalised with `realpath` ONCE at
 * startup, so the approved list holds real paths and a link in the
 * configuration itself is resolved up front, where the operator can see it in
 * the log. Entries that are relative, missing, not folders, or resolve to `/`
 * are dropped and logged; approving `/` would approve the whole disk.
 */
import { stat, realpath } from 'node:fs/promises';
import path from 'node:path';
import type { Logger } from '../shared/logger';

/**
 * Parses and canonicalises `MUSIC_DIRS`. Returns the usable roots (deduplicated,
 * in the order given). An empty result means scanning is disabled.
 */
export async function resolveMusicRoots(raw: string | undefined, logger: Logger): Promise<string[]> {
  const roots: string[] = [];
  for (const entry of (raw ?? '').split(path.delimiter)) {
    const configured = entry.trim();
    if (!configured) continue;
    if (!path.isAbsolute(configured)) {
      logger.warn('music folder ignored: not an absolute path', { folder: configured });
      continue;
    }
    let real: string;
    try {
      real = await realpath(configured);
      if (!(await stat(real)).isDirectory()) {
        logger.warn('music folder ignored: not a folder', { folder: configured });
        continue;
      }
    } catch {
      logger.warn('music folder ignored: not found', { folder: configured });
      continue;
    }
    if (real === '/' || real === path.parse(real).root) {
      logger.warn('[security] music folder ignored: the file system root cannot be approved', { folder: configured });
      continue;
    }
    if (!roots.includes(real)) roots.push(real);
  }
  if (roots.length === 0) {
    logger.warn('scanning disabled: set MUSIC_DIRS to one or more existing music folders');
  } else {
    // Server-side log only: the absolute folders are never sent to clients.
    logger.info('music folders approved for scanning', { folders: roots });
  }
  return roots;
}
