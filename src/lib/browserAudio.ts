function openAudioDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('echovault-audio', 1);
    request.onupgradeneeded = () => request.result.createObjectStore('tracks');
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function accessAudio<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  const database = await openAudioDatabase();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction('tracks', mode);
      const request = operation(transaction.objectStore('tracks'));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? request.error ?? new Error('Audio storage was interrupted'));
    });
  } finally {
    database.close();
  }
}

export async function loadBrowserAudio(id: string): Promise<Blob | null> {
  const blob: Blob | undefined = await accessAudio('readonly', store => store.get(id));
  return blob ?? null;
}

export async function deleteBrowserAudio(id: string): Promise<void> {
  await accessAudio('readwrite', store => store.delete(id));
}
