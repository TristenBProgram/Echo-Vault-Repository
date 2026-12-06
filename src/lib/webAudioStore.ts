/**
 * Browser storage for imported songs' audio.
 *
 * A browser has no app documents folder, and a picked file's blob: URL dies
 * when the page reloads, so each imported song's audio is saved in IndexedDB.
 * A track's id ("webaudio:<key>") points at its saved audio, and a fresh blob:
 * URL is created for the player each time the app loads.
 *
 * Only the web versions of storage, scanner and QuickTransfer use this file.
 */

import { deleteBrowserAudio, loadBrowserAudio } from './browserAudio';

const DB_NAME = 'echovault';
const STORE = 'audio';
const ID_PREFIX = 'webaudio:';
const LEGACY_ID = /^[a-f0-9]{32}$/;

let database: Promise<IDBDatabase> | null = null;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = null;
      reject(request.error);
    };
  });
  return database;
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = action(db.transaction(STORE, mode).objectStore(STORE));
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

const keyOf = (id: string) => id.slice(ID_PREFIX.length);

/** True for tracks whose audio is saved in this browser. */
export function isWebAudioId(id: string): boolean {
  return id.startsWith(ID_PREFIX) || LEGACY_ID.test(id);
}

/** Keys a caller may choose: short, plain characters only (they become track ids). */
const SAFE_KEY = /^[\w-]{1,64}$/;

/**
 * Saves a song's audio and returns the track id that refers to it.
 *
 * `key` lets the folder scanner use a stable key per file, so scanning the
 * same folder again overwrites the saved copy instead of storing a duplicate.
 * Without it a fresh random key is used.
 */
export async function saveAudio(audio: Blob, key?: string): Promise<string> {
  if (key !== undefined && !SAFE_KEY.test(key)) throw new Error('Invalid audio key.');
  key ??= `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  await run('readwrite', store => store.put(audio, key));
  return ID_PREFIX + key;
}

/** The saved audio for a track id, or null if it is gone. */
export async function getAudio(id: string): Promise<Blob | null> {
  if (LEGACY_ID.test(id)) return loadBrowserAudio(id);
  if (!isWebAudioId(id)) return null;
  const audio = await run<Blob | undefined>('readonly', store => store.get(keyOf(id)));
  return audio ?? null;
}

/** A playable URL for a track id, or null if its audio is gone. */
export async function audioUrlFor(id: string): Promise<string | null> {
  const audio = await getAudio(id);
  return audio ? URL.createObjectURL(audio) : null;
}

export async function deleteAudio(id: string): Promise<void> {
  if (LEGACY_ID.test(id)) return deleteBrowserAudio(id);
  if (!isWebAudioId(id)) return;
  await run('readwrite', store => store.delete(keyOf(id)));
}

/** Reads a picked file's audio, whether the picker gave a File or only a URL. */
export async function pickedAudio(asset: { file?: Blob; uri: string }): Promise<Blob> {
  if (asset.file) return asset.file;
  const response = await fetch(asset.uri);
  if (!response.ok) throw new Error('Could not read the picked file.');
  return response.blob();
}
