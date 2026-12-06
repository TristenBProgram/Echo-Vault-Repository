/**
 * Web version of quickTransferIO.ts (Metro loads this file in the browser).
 *
 * The browser has no MP3 converter, so QuickTransfer handles MP3 files only:
 * importing saves the MP3 in this browser, and exporting downloads it to the
 * computer's Downloads folder instead of opening a phone share sheet.
 */
import * as DocumentPicker from 'expo-document-picker';
import type { Track } from '../types';
import { parseFilename } from './format';
import {
  getTransferableTracks,
  mp3FileName,
  resolveSongFile,
  safePickedFileName,
  TransferError,
  uniqueMp3FileName,
} from './quickTransfer';
import type { AudioConverter, ImportResult } from './quickTransferIO';
import { getAudio, isWebAudioId, pickedAudio, saveAudio } from './webAudioStore';

export type { AudioConverter, ImportResult } from './quickTransferIO';

const isMp3 = (fileName: string) => fileName.toLowerCase().endsWith('.mp3');
const CONVERT_ON_PHONE = 'Converting other formats to MP3 needs the Echo Vault phone app.';

/** Picks MP3 files from the computer and returns library tracks. */
export async function importSongsAsMp3(
  existingTracks: Track[],
  onStatus?: (message: string) => void,
  _converter?: AudioConverter,
): Promise<ImportResult> {
  const selection = await DocumentPicker.getDocumentAsync({ type: 'audio/*', multiple: true });
  if (selection.canceled) return { cancelled: true, imported: [], failures: [] };

  const names = getTransferableTracks(existingTracks).map(item => item.fileName);
  const imported: Track[] = [];
  const failures: string[] = [];

  for (const asset of selection.assets) {
    try {
      const pickedName = safePickedFileName(asset.name);
      if (!isMp3(pickedName)) {
        throw new TransferError('unavailable', `Only MP3 files can be added in the browser. ${CONVERT_ON_PHONE}`);
      }
      const fileName = uniqueMp3FileName(pickedName, names);
      onStatus?.(`Preparing ${asset.name}…`);
      const audio = await pickedAudio(asset);
      if (audio.size <= 0) throw new TransferError('failed', 'This file is empty.');
      const id = await saveAudio(audio);
      const { title, artist } = parseFilename(asset.name);
      imported.push({
        id,
        uri: URL.createObjectURL(audio),
        fileName,
        title,
        artist,
        duration: 0,
        addedAt: Date.now(),
        source: 'imported',
      });
      names.push(fileName);
    } catch (error) {
      failures.push(`${asset.name}: ${error instanceof Error ? error.message : 'Import failed.'}`);
    }
  }
  return { cancelled: false, imported, failures };
}

/** Finds a library song by filename and downloads it as an MP3. */
export async function downloadFile(
  requestedName: string,
  tracks: Track[],
  onStatus?: (message: string) => void,
  _converter?: AudioConverter,
): Promise<{ fileName: string; bytes: number }> {
  const { track, fileName } = resolveSongFile(tracks, requestedName);
  if (!isMp3(fileName)) {
    throw new TransferError('unavailable', `Only MP3 songs can be saved from the browser. ${CONVERT_ON_PHONE}`);
  }

  const outputName = mp3FileName(fileName);
  onStatus?.(`Preparing ${outputName}…`);
  // A song synced to the EchoVault server may have no copy in this browser, so
  // fall back to downloading it from its uri.
  const audio = (isWebAudioId(track.id) ? await getAudio(track.id) : null)
    ?? await fetch(track.uri).then(response => (response.ok ? response.blob() : null)).catch(() => null);
  if (!audio || audio.size <= 0) {
    throw new TransferError('missing', 'This song is no longer available in this browser.');
  }

  const url = URL.createObjectURL(audio);
  const link = document.createElement('a');
  link.href = url;
  link.download = outputName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  // Give the browser time to start the download before releasing the file.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  return { fileName: outputName, bytes: audio.size };
}
