# Scan Device: Implementation Checklist

**Feature owner:** William Nguyen (Group F) · **Branch:** `feature/scan-device` · **Component:** ScanDevice · **Class:** `AudioFileManager`

Every item from the team spreadsheet rows for Scan Device, with the file or test that proves it. `[x]` = done and verified; `[ ]` = not done, with the reason.

## 1. Unit Test Spec: `Test findAudioFiles()`

| Spreadsheet name | Where it is |
|---|---|
| Component **ScanDevice** | [`src/lib/scanner.ts`](../../src/lib/scanner.ts) `scanDevice()`, with browser and server versions |
| Class **AudioFileManager** | [`src/lib/audioFileManager.ts`](../../src/lib/audioFileManager.ts) |
| Methods **findAudioFiles()**, **addAudioFile(file)** | `AudioFileManager.findAudioFiles`, `AudioFileManager.addAudioFile` |
| Variables **isAudioFile**, **audioFiles** | `AudioFileManager.isAudioFile`, `AudioFileManager.audioFiles` |

- [x] **Correct:** valid folder with supported audio (.mp3, .wav) → both found
- [x] **Incorrect:** `null` → `INVALID_PATH` (400 on the server)
- [x] **Incorrect:** empty string → `INVALID_PATH` (400)
- [x] **Incorrect:** non-existent path → `NOT_FOUND` (404)
- [x] **Incorrect:** restricted folder (outside the approved folders) → `RESTRICTED` (403)
- [x] **Boundary:** a folder with exactly 1 audio file
- [x] **Boundary:** a file name at the maximum length (255) is accepted, and one character over is rejected as `NAME_TOO_LONG`
- [x] **Edge:** empty folder → nothing found, no errors
- [x] **Edge:** only unsupported files (.txt) → skipped as `UNSUPPORTED_TYPE`
- [x] **Edge:** deeply nested subfolders → found; beyond the depth limit (12) → stopped as `MAX_DEPTH`

**Evidence:**
- The `Test findAudioFiles()` block in [`src/lib/__tests__/audioFileManager.test.ts`](../../src/lib/__tests__/audioFileManager.test.ts) (61 tests, fake file system)
- The same cases on a real disk, through the REST API, in [`services/test/scan.test.ts`](../../services/test/scan.test.ts)

## 2. CWE-59: Improper Link Resolution Before File Access (rank 3)

### Mitigations

- [x] **Design: limit scanning to approved folders.** `AudioFileManager` takes a list of approved root folders and refuses anything else.
  - Android: the media-store audio collection
  - Web: only the folder the user picks
  - Server: `MUSIC_DIRS`
- [x] **Design: "don't follow symbolic links" as a requirement.** It is threat **T1** in [`THREAT_MODEL.md`](THREAT_MODEL.md). Links are never followed, even when the start folder itself is a link.
- [x] **Code: resolve each file's real path and confirm it is inside an approved folder.** `realpath` plus a containment check for every file, in [`audioFileManager.ts`](../../src/lib/audioFileManager.ts) and [`safePath.ts`](../../src/lib/safePath.ts).
- [x] **Code: skip links and loops.** Links are skipped with the reason `SYMLINK`. A visited-folder Set (device:inode) stops loops (`LOOP`), and depth and file-count limits apply.
- [x] **Code (server): close the gap between check and use.** [`services/library/nodeFileSystem.ts`](../../services/library/nodeFileSystem.ts) opens files with `O_NOFOLLOW` and requires the inode to match the earlier check. Streaming re-checks the real path, link status and inode on every request.
- [x] **Code (app): guarded delete.** `deleteImportedFile` only deletes inside the app's music folder, using [`safePath.ts`](../../src/lib/safePath.ts) (the fix carried over from `feature/cwe59-link-safety`).
- [x] **Least privilege: audio-only permission.** [`app.json`](../../app.json) requests only `READ_MEDIA_AUDIO`, `READ_EXTERNAL_STORAGE` (Android 12 and older), audio settings and media-playback foreground service.
  - Blocked: `RECORD_AUDIO`, `WRITE_EXTERNAL_STORAGE`, photos and video.
  - The microphone prompt is turned off.
- [x] **Scan & Test: static analysis on every commit.** CodeQL (security-extended queries) in [`.github/workflows/security.yml`](../../.github/workflows/security.yml).
- [x] **Scan & Test: tests against fake looping and outside-pointing links.** In memory in `audioFileManager.test.ts`, and with real symlinks on a real disk in `services/test/scan.test.ts`.
- [x] **Monitor: log blocked links.** Each blocked link is logged as a `scan.blocked` / `[security]` warning, and each scan logs a `scan.finished` summary.
- [x] **Monitor: track crashes.** [`src/adapters/crashReporter.ts`](../../src/adapters/crashReporter.ts) catches uncaught errors on phone and web and logs `app.crash`.

### Phases

- [x] **Phase 1:** threat-model the scanner and define the approved folders → [`THREAT_MODEL.md`](THREAT_MODEL.md)
- [x] **Phase 2:** build a safe file-access function and require peer review
  - One shared check: `safePath.ts` plus `AudioFileManager`
  - [`.github/CODEOWNERS`](../../.github/CODEOWNERS) requests review from @TristenBProgram and @willnguyen23 on every scanner and security file
- [x] **Phase 3:** automated security scans in CI that fail unsafe builds
  - CodeQL
  - An `npm audit` gate ([`npm-audit-gate.mjs`](../../.github/scripts/npm-audit-gate.mjs)) that fails on any high or critical advisory not allowlisted with a reason and an expiry date
- [x] **Phase 4:** symlink and loop tests on every build. The `scanner-security-tests` CI job runs 10 app suites (201 tests) and the real-disk server scan tests.
- [x] **Phase 5:** confirm audio-only permissions and passing tests before release. [`appPermissions.test.ts`](../../src/lib/__tests__/appPermissions.test.ts) fails the build if a non-audio permission comes back (checked by re-adding `RECORD_AUDIO`).
- [x] **Phase 6:** review logs and crashes
  - Scan reports are saved and available at `GET /api/v1/scans/latest`
  - Logs: `scan.finished`, `scan.blocked`, `app.crash`
  - The review step is in the threat model

## 3. Code Complexity Goals

### Reading complexity

- [x] Clear names that match the spreadsheet
- [x] Comments explain *why*: every file has a header naming its layer and job
- [x] Related logic grouped in well-named files: `scanConfig`, `audioSignature`, `safePath`, `audioFileManager`

### Structural complexity

- [x] Single responsibility: config, signature, path safety, walking and storage are separate modules
- [x] Short functions
- [x] One shared safe file-access check instead of copied path checks
- [x] The scanner is independent of the UI: a pure class with an injected `FileSystemPort`, tested alone

### Data complexity

- [x] A simple scan data type: `ScannedAudioFile`, `ScanReport`
- [x] Validate early: type, size, name, path and content signature are checked before a file is added
- [x] Allowed extensions and limits in one constant list: [`scanConfig.ts`](../../src/lib/scanConfig.ts)
- [x] A Set of visited folders prevents duplicates and loops

### Decision complexity

- [x] All "is this file allowed?" checks live in one method: `addAudioFile`
- [x] A lookup Set of extensions instead of if/else chains
- [x] Early returns, no deep nesting
- [x] Scan rules kept in a separate config, easy to update and test

## 4. Reliability: Scan Device Component, SLO 99% per month

- [x] **Skip, don't crash.** The scanner records a bad file or folder and keeps going.
- [x] **The library is safe.** A failed scan never clears it ([`libraryScan.test.tsx`](../../src/__tests__/libraryScan.test.tsx)).
- [x] **In-app message:** "Scan finished: N songs added, M skipped." or "Scan failed. Your library is safe — try again later." ([`scanNotice.ts`](../../src/lib/scanNotice.ts))
- [x] **Log each scan's result:** files found, skipped and errors, through the logger and the `scan.completed` event.
- [x] **Log blocked links and unreadable files.** Corrupted and disguised files are rejected by [`audioSignature.ts`](../../src/lib/audioSignature.ts) as `SIGNATURE_MISMATCH`.
- [ ] **Firebase Crashlytics email alerts.** Not configured: it needs a Firebase project and a development build. `crashReporter.ts` has `setCrashSink()` as the plug-in point.
- [x] **Postmortem follow-up "add a test for that case":** tests exist for a corrupted or disguised file, a link loop and a large library (the file-count limit).

## 5. Team Security Bottleneck and DevSecOps

- [x] **"A harmful file could crash the app."** Files are validated before processing: size limit, name limit, and a content signature that must match the extension.
- [x] **Software Composition Analysis.** [`.github/dependabot.yml`](../../.github/dependabot.yml) checks the app, `services/` and GitHub Actions weekly.
  - The critical (cross-spawn) and high (zod, express) advisories were fixed.
  - The backend audits with 0 vulnerabilities.

## 6. Where Scan Device Runs

- [x] **Android:** media-store rows are validated by `AudioFileManager.addAudioFile` ([`scanner.ts`](../../src/lib/scanner.ts))
- [x] **Web:** a "Scan a folder" button ([`scanner.web.ts`](../../src/lib/scanner.web.ts), [`browserFolderFileSystem.ts`](../../src/lib/browserFolderFileSystem.ts))
- [x] **Server:** `POST /api/v1/scans`, `GET /api/v1/scans/latest` ([`services/library/scanService.ts`](../../services/library/scanService.ts))

## Verification (run on this branch)

- [x] `npx tsc --noEmit`, `npx expo lint`, and `npx jest`: 28 suites, 407 tests
- [x] `npm --prefix services test`: 64 tests, 25 of them new for scanning
- [x] The `npm audit` gate passes
- [x] **Chrome, browser mode:** "Scan a folder" added the 3 real songs (nested included), skipped the disguised `.mp3` and `notes.txt`, showed the right notice, played a song, kept songs after a reload, added no duplicates on rescan, and handled cancel cleanly
- [x] **Live server scan:** with a link pointing outside and a folder loop, it added 3 songs and skipped the disguised file and both links. The web app in server mode listed and streamed the scanned songs, with no console errors.

## Not Done (Needs an Account or a Device)

- [ ] Turn on branch protection in GitHub settings ("Require review from Code Owners", plus the security jobs as required checks), so CODEOWNERS and CI actually block merges
- [ ] Create a Firebase project for Crashlytics
- [ ] Test Android scanning on a real phone (covered by unit tests only)
- [ ] Run Docker (not installed on the development machine)
