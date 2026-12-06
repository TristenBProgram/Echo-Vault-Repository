/**
 * Web version of scanner.ts (Metro loads this file in the browser). Domain
 * layer; adapters/mediaSource.ts is the only caller.
 *
 * A browser can't scan the computer for music, but it can scan a folder the
 * person picks ("Scan a folder"). The picked files become a virtual folder
 * tree (browserFolderFileSystem) and the Scan Device AudioFileManager walks
 * it with the picked folder as the ONLY approved root, so the same CWE-59
 * checks as the server and tests apply: containment, real-path re-check, size
 * and name limits, and a content signature check that rejects disguised files.
 *
 * Accepted songs' audio is saved in IndexedDB (webAudioStore) so it is still
 * there after the page reloads. In server mode the remote repository uploads
 * each new song's audio when the LibraryStore saves the new tracks.
 */
import * as DocumentPicker from 'expo-document-picker';
import type { Track } from '../types';
import { AudioFileManager, type ScanLogger } from './audioFileManager';
import { createBrowserFolderFileSystem, supportsFolderPicking } from './browserFolderFileSystem';
import { parseFilename } from './format';
import { DEFAULT_SCAN_LIMITS } from './scanConfig';
import type { ScanResult, ScanSummary } from './scanner';
import { deleteAudio, isWebAudioId, pickedAudio, saveAudio } from './webAudioStore';

export type { ScanResult, ScanSummary } from './scanner';

const silentLogger: ScanLogger = { info: () => {}, warn: () => {} };

/** True when this browser can pick a whole folder. */
export function canScanDevice(): boolean {
  return supportsFolderPicking();
}

/**
 * Opens the browser's folder picker. Resolves with the picked files, or null
 * if the person cancelled.
 *
 * The input is attached (hidden) while open because some browsers ignore
 * clicks on detached inputs. Browsers with the `cancel` event report a cancel
 * directly; older ones are detected when the page gets focus back without a
 * `change` event.
 */
function pickFolder(): Promise<File[] | null> {
  return new Promise(resolve => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.setAttribute('webkitdirectory', '');
    input.style.display = 'none';
    input.setAttribute('aria-hidden', 'true');

    let settled = false;
    const finish = (files: File[] | null) => {
      if (settled) return;
      settled = true;
      window.removeEventListener('focus', onFocus);
      input.remove();
      resolve(files);
    };
    const onFocus = () => {
      // Fallback only: give `change` time to arrive after the dialog closes.
      setTimeout(() => {
        if (!input.files?.length) finish(null);
      }, 1000);
    };

    input.addEventListener('change', () => finish(Array.from(input.files ?? [])));
    input.addEventListener('cancel', () => finish(null));
    if (!('oncancel' in input)) window.addEventListener('focus', onFocus);
    document.body.appendChild(input);
    input.click();
  });
}

/**
 * A stable IndexedDB key for a picked file, so rescanning the same folder
 * replaces the saved copy (and the track) instead of duplicating it.
 * cyrb53-style 53-bit hash: not a security boundary, only an identity.
 */
function stableKey(relativePath: string, size: number, lastModified: number): string {
  const text = `${relativePath}|${size}|${lastModified}`;
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return `scan-${(4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)}`;
}

/**
 * "Scan a folder": lets the person pick a folder, finds the valid audio files
 * in it (subfolders included), saves them in this browser and returns them as
 * tracks with a report summary. Never throws.
 */
export async function scanDevice(logger: ScanLogger = silentLogger): Promise<ScanResult> {
  if (!supportsFolderPicking()) return { ok: false, reason: 'unsupported' };

  let picked: File[] | null;
  try {
    picked = await pickFolder();
  } catch (e: any) {
    return { ok: false, reason: 'error', message: String(e?.message ?? e) };
  }
  if (!picked) return { ok: false, reason: 'cancelled' };
  if (picked.length === 0) {
    return { ok: true, tracks: [], report: { found: 0, added: 0, skipped: 0, errors: 0 } };
  }

  try {
    const tree = createBrowserFolderFileSystem(picked);
    for (const path of tree.rejected) {
      logger.warn('[security] Blocked picked file with an unsafe relative path', { path });
    }

    // The picked folder is the only approved root: nothing outside it exists
    // in the tree, and AudioFileManager re-checks containment for every file.
    const manager = new AudioFileManager(tree.fs, [tree.folder], DEFAULT_SCAN_LIMITS, logger);
    const report = await manager.findAudioFiles(tree.folder);

    const tracks: Track[] = [];
    let saveErrors = 0;
    for (const accepted of report.audioFiles) {
      const file = tree.fileAt(accepted.path);
      if (!file) continue; // cannot happen: accepted paths come from the tree
      try {
        const id = await saveAudio(file, stableKey(file.webkitRelativePath || file.name, file.size, file.lastModified));
        const { title, artist } = parseFilename(accepted.name);
        tracks.push({
          id,
          uri: URL.createObjectURL(file),
          fileName: accepted.name.replace(/[^\w.\- ()]/g, '_'),
          title,
          artist,
          duration: 0,
          addedAt: Date.now(),
          // The browser keeps its own copy (IndexedDB), exactly like an
          // imported file, so removing the song deletes that copy.
          source: 'imported',
        });
      } catch (e) {
        saveErrors++;
        logger.warn('[scan] Could not save a scanned song in this browser', { path: accepted.path, message: String(e) });
      }
    }

    const summary: ScanSummary = {
      found: picked.length,
      added: tracks.length,
      skipped: report.skipped.length + tree.rejected.length,
      errors: report.errors.length + saveErrors,
    };
    return { ok: true, tracks, report: summary };
  } catch (e: any) {
    return { ok: false, reason: 'error', message: String(e?.message ?? e) };
  }
}

/** Lets the person pick audio files from their computer. */
export async function importFromFiles(): Promise<Track[]> {
  const result = await DocumentPicker.getDocumentAsync({ type: 'audio/*', multiple: true });
  if (result.canceled) return [];

  const tracks: Track[] = [];
  let failed = false;
  for (const picked of result.assets) {
    try {
      const audio = await pickedAudio(picked);
      const id = await saveAudio(audio);
      const { title, artist } = parseFilename(picked.name);
      tracks.push({
        id,
        uri: URL.createObjectURL(audio),
        fileName: picked.name.replace(/[^\w.\- ()]/g, '_'),
        title,
        artist,
        duration: 0,
        addedAt: Date.now(),
        source: 'imported',
      });
    } catch (e) {
      failed = true;
      console.warn('Could not import', picked.name, e);
    }
  }
  if (failed && tracks.length === 0) throw new Error('The selected audio could not be saved.');
  return tracks;
}

/** Deletes an imported song's saved audio from this browser. */
export function deleteImportedFile(track: Track) {
  if (track.source !== 'imported' || !isWebAudioId(track.id)) return;
  URL.revokeObjectURL(track.uri);
  deleteAudio(track.id).catch(e => console.warn('Could not delete', track.title, e));
}
