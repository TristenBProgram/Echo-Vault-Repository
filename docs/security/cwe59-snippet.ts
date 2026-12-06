// CWE-59 fix: only delete files that are truly inside the app's music folder.
// A tampered library.json could hold "music/../library.json", so we resolve the
// path first; tricks like ".." or encoded "%2e%2e" can't escape the folder.
// Full version: src/lib/safePath.ts and deleteImportedFile() in src/lib/scanner.ts
export function normalize(uri: string): string | null {
  try {
    if (!uri.startsWith('file://')) return null;              // local files only
    const path = decodeURIComponent(uri.slice(7));            // decode %20 etc. once
    if (/%(2e|2f|5c)|\\|\0/i.test(path)) return null;         // double-encoding, backslash, null byte
    const parts: string[] = [];
    for (const seg of path.split('/')) {
      if (seg === '..') { if (!parts.pop()) return null; }    // ".." goes up, never past the root
      else if (seg && seg !== '.') parts.push(seg);           // skip empty and "." segments
    }
    return 'file:///' + parts.join('/');
  } catch { return null; }                                    // malformed encoding = unsafe
}

export function safeDelete(musicDir: string, uri: string, deleteFile: (u: string) => void) {
  const dir = normalize(musicDir), file = normalize(uri);
  if (!dir || !file || !file.startsWith(dir + '/')) {        // trailing "/" blocks "music-backup"
    console.warn('[security] Blocked:', uri);                 // log every blocked attempt
    return false;
  }
  deleteFile(uri);
  return true;
}
