import { parseFilename } from './format';

export type QuickTransferFile = {
  id: string;
  name: string;
  label: string;
  file: File;
  importedAt: number;
};

const storeName = 'files';

function openFiles(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('echo-vault-quick-transfer', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withFiles<T>(
  mode: IDBTransactionMode,
  operation: (store: IDBObjectStore, setResult: (result: T) => void) => void,
): Promise<T> {
  const database = await openFiles();
  try {
    return await new Promise<T>((resolve, reject) => {
      const transaction = database.transaction(storeName, mode);
      let result: T;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error ?? new Error('File change was cancelled.'));
      operation(transaction.objectStore(storeName), value => { result = value; });
    });
  } finally {
    database.close();
  }
}

export function loadQuickTransferFiles() {
  return withFiles<QuickTransferFile[]>('readonly', (store, setResult) => {
    const request = store.getAll();
    request.onsuccess = () => {
      const files: QuickTransferFile[] = request.result;
      setResult(files.sort((a, b) => b.importedAt - a.importedAt));
    };
  });
}

export function importQuickTransferFiles(files: File[]) {
  const importedAt = Date.now();
  const records = files.map(file => ({
    id: Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''),
    name: file.name,
    label: parseFilename(file.name).title,
    file,
    importedAt,
  }));

  return withFiles<QuickTransferFile[]>('readwrite', (store, setResult) => {
    for (const record of records) store.add(record);
    setResult(records);
  });
}

export function labelQuickTransferFile(id: string, label: string) {
  return withFiles<boolean>('readwrite', (store, setResult) => {
    const request = store.get(id);
    request.onsuccess = () => {
      const record: QuickTransferFile | undefined = request.result;
      if (record) store.put({ ...record, label });
      setResult(Boolean(record));
    };
  });
}

export function removeQuickTransferFile(id: string) {
  return withFiles<void>('readwrite', (store, setResult) => {
    store.delete(id);
    setResult(undefined);
  });
}
