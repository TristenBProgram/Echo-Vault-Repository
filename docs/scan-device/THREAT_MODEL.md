# Scan Device threat model

Owner: William Nguyen · Component: **ScanDevice** (`AudioFileManager`) · Primary weakness: **CWE-59** (Improper Link Resolution Before File Access)

This is Phase 1 of the Scan Device security plan. It lists what the scanner protects, where untrusted input enters, what can go wrong, and which file or test handles each risk.

## Where the scanner runs (real file-system ports)

`AudioFileManager` is pure TypeScript and touches storage only through a `FileSystemPort`. Every platform now has a real port, so the same checks run everywhere:

| Platform | Port | What it can see | Evidence |
| --- | --- | --- | --- |
| Server (backend) | Node `fs` port, `services/library/nodeFileSystem.ts` | Folders listed in `MUSIC_DIRS`. Uses `lstat` (links are never followed), `realpath`, `dev:ino` ids for loop detection, and opens files with `O_NOFOLLOW` plus an inode re-check when streaming. | `services/test/scan.test.ts` (real disk, real symlinks) |
| Web | Browser folder port, `src/lib/browserFolderFileSystem.ts` | Only the folder the person picks with "Scan a folder" (`<input webkitdirectory>`), as a virtual read-only tree under `/picked`. Browsers expose file contents, never links. | `src/lib/__tests__/browserFolderFileSystem.test.ts` |
| Android | No disk port: media-store rows are validated with `AudioFileManager.addAudioFile` under a virtual `/media-store/<id>` root | Rows of the MediaStore **audio** collection | `src/lib/__tests__/scanner.test.ts` › *Scan Device validation of media-store rows* |
| Tests | In-memory fake, `src/lib/fakeFileSystem.ts` | Hand-built trees with links, loops and bind mounts | `src/lib/__tests__/audioFileManager.test.ts` |

## Assets

- **The user's files outside the music folders.** The scanner must never read, list, copy or delete them.
- **The app's private data**: `library.json` and the imported `Documents/music/` copies.
- **Availability.** The SLO is 99% of scans per month finishing without a crash, so one bad file must not take the app down.
- **User trust.** The app asks only for audio permissions.

## Entry points (untrusted input)

| Entry point | Platform | What is untrusted |
| --- | --- | --- |
| Android media store rows (`scanDevice()` / `validateMediaRows()` in `src/lib/scanner.ts`) | Android | URIs and file names reported for other apps' files (expo-media-library 58 reports no size) |
| Picked files (`importFromFiles()`) | iOS / Android | Names and content of any file the user picks |
| Web folder pick ("Scan a folder": `scanner.web.ts` + `browserFolderFileSystem.ts`) and file picks | Web | Names, `webkitRelativePath` nesting and content of the picked folder |
| Server music folders (`POST /api/v1/scans`, `services/library/nodeFileSystem.ts`) | Backend | Whatever is on disk under `MUSIC_DIRS`, including links, and the optional `directory` in the request body |
| Saved `library.json` | All | Track URIs that could be tampered with or corrupted |

## Approved folders (scanning is limited to these)

| Platform | Approved root |
| --- | --- |
| Android | The MediaStore **audio** collection only (`READ_MEDIA_AUDIO`). The app never walks raw storage paths. Each row is validated as `/media-store/<encoded id>/<filename>`; a file name that is not one plain path segment is refused. |
| iOS / imports | The app's own `Documents/music/` folder. Picked files are copied in and only deleted from there. |
| Web | Only the folder the user picks in the browser, passed as the **only** approved root. No other folder exists in the virtual tree. |
| Server | An allowlist of absolute folders in the `MUSIC_DIRS` environment variable (`:`-separated), each resolved with `realpath` at startup. Each path is passed to the `AudioFileManager` constructor; relative, missing and `/` entries are dropped and logged. |

## Threats and mitigations

| # | Threat | Mitigation | Implemented in | Tested in |
| --- | --- | --- | --- | --- |
| T1 | **CWE-59 link following**: a symlink inside a music folder points at `/etc`, another app's data or `library.json`. | Symlinks (to files or folders, including the start folder) are never followed. Each one is skipped as `SYMLINK` and logged as `[security] Skipped symbolic link`. | `audioFileManager.ts` `handleEntry`, `checkStartFolder` | `audioFileManager.test.ts` › *CWE-59 link safety*; server: `services/test/scan.test.ts` (real symlinks) |
| T2 | **Real path escapes** through a hard link, bind mount or a parent folder swapped between check and use (TOCTOU). | Each file's real path is resolved with `realpath` and must be inside an approved root. Otherwise it is skipped as `OUTSIDE_APPROVED_FOLDER` and logged. | `audioFileManager.ts` `handleFile` | *blocks and logs a file whose real path escapes* |
| T3 | **CWE-22 traversal**: `..`, encoded `%2e%2e`, null bytes, backslashes, or entry names such as `../../x`. | One shared check canonicalises paths and rejects odd ones. Entry names must be a single plain segment. The `file://` URI guard on import and delete uses the same rules. Media-store file names and the browser's `webkitRelativePath` go through the same rules; unsafe ones never become paths and are logged as `scan.blocked`. | `safePath.ts` (`normalizePosixPath`, `isPathInside`, `joinPosixPath`, `isInsideFolder`), `scanner.ts` `deleteImportedFile` / `validateMediaRows`, `browserFolderFileSystem.ts` | `safePath.test.ts`, `scannerLinkSafety.test.ts`, `scanner.test.ts`, `browserFolderFileSystem.test.ts` |
| T4 | **Link loops and DoS** from cyclic links, bind mounts, very deep trees or huge folders. | Links are never followed. A `visited` Set of folder ids catches other loops. `maxDepth` and `maxFilesPerScan` (10,000) bound each scan, and the walk is breadth-first with no recursion. | `audioFileManager.ts`, `scanConfig.ts` | *loops back*, *bind mount*, *scan limits* |
| T5 | **Malicious or disguised files**: an executable renamed `.mp3`, or a crafted file that crashes the metadata decoder. | Files are validated before they are added or opened by a decoder. Checks run cheapest first: name length, extension allowlist, size, approved root, then the **content signature must match the extension**. Devices and pipes are skipped. | `audioFileManager.ts` `rejectionReason`, `audioSignature.ts` | `audioSignature.test.ts`, *disguised files*, `addAudioFile` tests, `browserFolderFileSystem.test.ts` (disguised `.mp3` in a picked folder) |
| T6 | **Oversized files** exhausting memory. | `maxFileSizeBytes` is checked from `lstat` **before** the file is opened. | `scanConfig.ts`, `handleFile` | *skips files over the size limit without opening them* |
| T7 | **Scan crashes** on unreadable files or folders (SLO). | Errors are caught per entry and recorded in `ScanReport.errors`, and the scan continues. Only an unusable start folder throws a typed `ScanError`. In the app, a failed scan never changes the library and shows "Scan failed. Your library is safe — try again later."; a success shows "Scan finished: N songs added, M skipped."; a cancelled folder pick shows nothing. One `scan.finished` log entry and a `scan.completed` event `{ count, found, added, skipped, errors }` summarise every scan. A web folder scan only adds songs, so it can never remove server-scanned ones. | `audioFileManager.ts` `scanEntry`, `readFolderOnce`, `findAudioFiles`; `src/stores/LibraryStore.tsx`; `src/lib/scanNotice.ts`; `tracks.ts` `mergeFolderScan` | *reliability: one bad entry never stops the scan*, `src/__tests__/libraryScan.test.tsx`, `scanNotice.test.ts` |
| T7b | **Uncaught app crashes** go unnoticed. | `src/adapters/crashReporter.ts` hooks React Native's `ErrorUtils` (native) and `window` `error` / `unhandledrejection` (web) and logs each as `app.crash`. `setCrashSink()` is the plug-in point for Firebase Crashlytics (not configured yet: it needs a Firebase project and a development build). | `crashReporter.ts`, installed in `src/app/_layout.tsx` | `src/__tests__/crashReporter.test.ts` |
| T8 | **Permission overreach**: microphone, photos or video, or writing shared storage. | Android requests only audio read plus media-playback foreground service permissions. Plugin-added extras are listed in `android.blockedPermissions`, and expo-audio runs with `recordAudioAndroid: false` and `microphonePermission: false`. | `app.json` | `appPermissions.test.ts` (release gate) |
| T9 | **Vulnerable dependencies**. | Dependabot runs weekly. CI runs `npm audit` and fails on high or critical advisories unless they are allowlisted with a reason and an expiry date. | `.github/dependabot.yml`, `.github/workflows/security.yml`, `.github/npm-audit-allowlist.json` | CI `dependency-audit` job |
| T10 | **Unsafe code merged** without review or analysis. | CODEOWNERS covers the scanner and security files. CodeQL runs on every push and pull request. | `.github/CODEOWNERS`, `security.yml` | CI `codeql` job |

## Plan status

1. **Threat-model the scanner and define approved folders.** Done in this document.
2. **Build one safe file-access check and require peer review.** `safePath.ts` and `AudioFileManager.rejectionReason` are done, and CODEOWNERS covers them. Branch protection with "Require review from Code Owners" still has to be turned on in GitHub settings.
3. **Fail unsafe builds with automated security scans.** `security.yml` runs CodeQL and the npm audit gate. To make them block merges, add them as required status checks in branch protection.
4. **Run symlink and loop tests on every build.** The `scanner-security-tests` CI job does this.
5. **Confirm audio-only permissions and passing tests before release.** `appPermissions.test.ts` and the CI jobs do this.
6. **Review logs and crashes.** After each release search the app logs for `scan.blocked` (every blocked link, escape or unsafe name; the scanner's own `[security]` lines), `scan.finished` / `scan.failed` (one per scan, for the SLO), `scan.warning` (unreadable entries, file limit) and `app.crash`. The server logs `[security]` and `[scan]` lines the same way.

## Residual risks

- Expo's file API cannot report symlinks or real paths. On a phone, imports and deletes therefore rely on the `file://` URI check in `safePath.ts`. The `FileSystemPort` checks (lstat and realpath) apply wherever a port can provide them: Node (`nodeFileSystem.ts`), the browser folder port and tests.
- Android media-store metadata (expo-media-library 58) has no file size and the app reads no header, so neither the size limit nor the signature check applies to Android scans. The player streams the `content://` URI and the app never loads the whole file itself.
- In the browser, the folder port trusts the browser not to expose links; the relative paths themselves are still validated.
- Crash reports go to the app logger only until Firebase Crashlytics is configured.
- On the server, file reads have no check-then-use window: `openVerified` opens with `O_NOFOLLOW` first and runs every check on the open handle (`fstat`), so CodeQL's `js/file-system-race` (CWE-367) finding was fixed, not dismissed. The walk's `lstat`/`realpath` decisions (which folders to enter) can still race with a concurrent change, but any file actually read goes through that verified handle. The scanner reads only a 12-byte header and never writes or deletes.
- The signature check only proves the container type. Decoders still need to handle malformed frames.
- On iOS, `microphonePermission: false` removes `NSMicrophoneUsageDescription`. If App Store upload warns about it (ITMS-90683, because expo-audio links recording APIs), put back a usage string that explains the microphone is never used.
