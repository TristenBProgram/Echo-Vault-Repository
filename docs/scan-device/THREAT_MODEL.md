# Scan Device threat model

Owner: William Nguyen · Component: **ScanDevice** (`AudioFileManager`) · Primary weakness: **CWE-59** (Improper Link Resolution Before File Access)

This is Phase 1 of the Scan Device security plan. It lists what the scanner protects, where untrusted input enters, what can go wrong, and which file or test handles each risk.

## Assets

- **The user's files outside the music folders.** The scanner must never read, list, copy or delete them.
- **The app's private data**: `library.json` and the imported `Documents/music/` copies.
- **Availability.** The SLO is 99% of scans per month finishing without a crash, so one bad file must not take the app down.
- **User trust.** The app asks only for audio permissions.

## Entry points (untrusted input)

| Entry point | Platform | What is untrusted |
| --- | --- | --- |
| Android media store rows (`scanDevice()` in `src/lib/scanner.ts`) | Android | URIs, file names, sizes reported by other apps' files |
| Picked files (`importFromFiles()`) | iOS / Android | Names and content of any file the user picks |
| Web folder or file picks (`scanner.web.ts`, later a browser `FileSystemPort`) | Web | Names, nesting and content of the picked folder |
| Server music folders (later a Node `fs` `FileSystemPort`) | Backend | Whatever is on disk under the configured folders, including links |
| Saved `library.json` | All | Track URIs that could be tampered with or corrupted |

## Approved folders (scanning is limited to these)

| Platform | Approved root |
| --- | --- |
| Android | The MediaStore **audio** collection only (`READ_MEDIA_AUDIO`). The app never walks raw storage paths. |
| iOS / imports | The app's own `Documents/music/` folder. Picked files are copied in and only deleted from there. |
| Web | Only the folder the user picks in the browser. No other folder is reachable. |
| Server | An allowlist of absolute, real paths read from an environment variable (for example `MUSIC_ROOTS`). Each path is passed to the `AudioFileManager` constructor, and `/` is always ignored. |

## Threats and mitigations

| # | Threat | Mitigation | Implemented in | Tested in |
| --- | --- | --- | --- | --- |
| T1 | **CWE-59 link following**: a symlink inside a music folder points at `/etc`, another app's data or `library.json`. | Symlinks (to files or folders, including the start folder) are never followed. Each one is skipped as `SYMLINK` and logged as `[security] Skipped symbolic link`. | `audioFileManager.ts` `handleEntry`, `checkStartFolder` | `audioFileManager.test.ts` › *CWE-59 link safety* |
| T2 | **Real path escapes** through a hard link, bind mount or a parent folder swapped between check and use (TOCTOU). | Each file's real path is resolved with `realpath` and must be inside an approved root. Otherwise it is skipped as `OUTSIDE_APPROVED_FOLDER` and logged. | `audioFileManager.ts` `handleFile` | *blocks and logs a file whose real path escapes* |
| T3 | **CWE-22 traversal**: `..`, encoded `%2e%2e`, null bytes, backslashes, or entry names such as `../../x`. | One shared check canonicalises paths and rejects odd ones. Entry names must be a single plain segment. The `file://` URI guard on import and delete uses the same rules. | `safePath.ts` (`normalizePosixPath`, `isPathInside`, `joinPosixPath`, `isInsideFolder`), `scanner.ts` `deleteImportedFile` | `safePath.test.ts`, `scannerLinkSafety.test.ts` |
| T4 | **Link loops and DoS** from cyclic links, bind mounts, very deep trees or huge folders. | Links are never followed. A `visited` Set of folder ids catches other loops. `maxDepth` and `maxFilesPerScan` (10,000) bound each scan, and the walk is breadth-first with no recursion. | `audioFileManager.ts`, `scanConfig.ts` | *loops back*, *bind mount*, *scan limits* |
| T5 | **Malicious or disguised files**: an executable renamed `.mp3`, or a crafted file that crashes the metadata decoder. | Files are validated before they are added or opened by a decoder. Checks run cheapest first: name length, extension allowlist, size, approved root, then the **content signature must match the extension**. Devices and pipes are skipped. | `audioFileManager.ts` `rejectionReason`, `audioSignature.ts` | `audioSignature.test.ts`, *disguised files*, `addAudioFile` tests |
| T6 | **Oversized files** exhausting memory. | `maxFileSizeBytes` is checked from `lstat` **before** the file is opened. | `scanConfig.ts`, `handleFile` | *skips files over the size limit without opening them* |
| T7 | **Scan crashes** on unreadable files or folders (SLO). | Errors are caught per entry and recorded in `ScanReport.errors`, and the scan continues. Only an unusable start folder throws a typed `ScanError`. Every scan logs the number of files found, skipped and failed. | `audioFileManager.ts` `scanEntry`, `readFolderOnce`, `findAudioFiles` | *reliability: one bad entry never stops the scan* |
| T8 | **Permission overreach**: microphone, photos or video, or writing shared storage. | Android requests only audio read plus media-playback foreground service permissions. Plugin-added extras are listed in `android.blockedPermissions`, and expo-audio runs with `recordAudioAndroid: false` and `microphonePermission: false`. | `app.json` | `appPermissions.test.ts` (release gate) |
| T9 | **Vulnerable dependencies**. | Dependabot runs weekly. CI runs `npm audit` and fails on high or critical advisories unless they are allowlisted with a reason and an expiry date. | `.github/dependabot.yml`, `.github/workflows/security.yml`, `.github/npm-audit-allowlist.json` | CI `dependency-audit` job |
| T10 | **Unsafe code merged** without review or analysis. | CODEOWNERS covers the scanner and security files. CodeQL runs on every push and pull request. | `.github/CODEOWNERS`, `security.yml` | CI `codeql` job |

## Plan status

1. **Threat-model the scanner and define approved folders.** Done in this document.
2. **Build one safe file-access check and require peer review.** `safePath.ts` and `AudioFileManager.rejectionReason` are done, and CODEOWNERS covers them. Branch protection with "Require review from Code Owners" still has to be turned on in GitHub settings.
3. **Fail unsafe builds with automated security scans.** `security.yml` runs CodeQL and the npm audit gate. To make them block merges, add them as required status checks in branch protection.
4. **Run symlink and loop tests on every build.** The `scanner-security-tests` CI job does this.
5. **Confirm audio-only permissions and passing tests before release.** `appPermissions.test.ts` and the CI jobs do this.
6. **Review logs and crashes.** Search logs for `[security]` (blocked links, escapes, scans outside approved folders) and `[scan]` (summaries and unreadable entries) after each release.

## Residual risks

- Expo's file API cannot report symlinks or real paths. On a phone, imports and deletes therefore rely on the `file://` URI check in `safePath.ts`. The `FileSystemPort` checks (lstat and realpath) apply wherever a port can provide them: Node, web and tests.
- A race between `lstat`/`realpath` and the read is narrowed but not removed. The scanner reads only a 12-byte header and never writes or deletes.
- The signature check only proves the container type. Decoders still need to handle malformed frames.
- On iOS, `microphonePermission: false` removes `NSMicrophoneUsageDescription`. If App Store upload warns about it (ITMS-90683, because expo-audio links recording APIs), put back a usage string that explains the microphone is never used.
