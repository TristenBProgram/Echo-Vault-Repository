const DATABASE_NAME = 'echo-vault-audio';
const STORE_NAME = 'files';
const ID_PREFIX = 'echo-vault-audio:';
const objectUrls = new Map<string, string>();

export function createBrowserAudioId(): string {
  const token = globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  return `${ID_PREFIX}${token}`;
}

export function isBrowserAudioId(id: string): boolean {
  return id.startsWith(ID_PREFIX);
}

function openDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('Browser audio storage is unavailable.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE_NAME)) {
        request.result.createObjectStore(STORE_NAME);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error('Could not open browser audio storage.'));
  });
}

export async function saveBrowserAudio(id: string, file: Blob): Promise<void> {
  const database = await openDatabase();

  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error('Could not save the selected audio file.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error('Saving the selected audio file was interrupted.'));
    };
    transaction.objectStore(STORE_NAME).put(file, id);
  });
}

export async function getBrowserAudioUri(id: string): Promise<string | null> {
  const cachedUri = objectUrls.get(id);
  if (cachedUri) return cachedUri;

  const database = await openDatabase();
  const file = await new Promise<Blob | null>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readonly');
    const request = transaction.objectStore(STORE_NAME).get(id);
    request.onsuccess = () => {
      database.close();
      resolve(request.result instanceof Blob ? request.result : null);
    };
    request.onerror = () => {
      database.close();
      reject(request.error ?? new Error('Could not read the saved audio file.'));
    };
  });
  if (!file) return null;

  const uri = URL.createObjectURL(file);
  objectUrls.set(id, uri);
  return uri;
}

export async function deleteBrowserAudio(id: string): Promise<void> {
  const cachedUri = objectUrls.get(id);
  if (cachedUri) {
    URL.revokeObjectURL(cachedUri);
    objectUrls.delete(id);
  }

  const database = await openDatabase();
  await new Promise<void>((resolve, reject) => {
    const transaction = database.transaction(STORE_NAME, 'readwrite');
    transaction.objectStore(STORE_NAME).delete(id);
    transaction.oncomplete = () => {
      database.close();
      resolve();
    };
    transaction.onerror = () => {
      database.close();
      reject(transaction.error ?? new Error('Could not remove the saved audio file.'));
    };
    transaction.onabort = () => {
      database.close();
      reject(transaction.error ?? new Error('Removing the saved audio file was interrupted.'));
    };
  });
}
