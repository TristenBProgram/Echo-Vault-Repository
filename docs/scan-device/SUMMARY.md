# Scan Device: What I Built and Why

**William Nguyen · Group F · Software Engineering - CS3202 · Fall 2026**

**The feature.** Scan Device finds the music a person already owns and adds it to EchoVault, so they never have to import songs one by one. I built it around one class, `AudioFileManager`, using the names from our team spreadsheet: `findAudioFiles()` walks a folder, `addAudioFile(file)` decides whether one file is allowed, and `isAudioFile` and `audioFiles` hold the rule and the result. The class is pure TypeScript with no phone, browser or server code inside it. It reads files through a small `FileSystemPort` interface, so the same scanner runs in three places, each with a different port:
- **Android:** reads the phone's media library.
- **Web:** a "Scan a folder" button, for a folder the user picks.
- **Server:** the backend's `POST /api/v1/scans` endpoint, which reads a real disk.

This follows our Layered + Event-Driven architecture: the scanner is domain logic, the ports are adapters, and the result is announced on the event bus as `scan.completed`.

**Security first: CWE-59.** The weakness I was assigned is CWE-59, Improper Link Resolution Before File Access. A scanner that follows a symbolic link can be tricked into reading files outside the music folder, or into looping forever. My scanner never follows a link. It resolves every file's real path and confirms it is inside an approved folder. It remembers every folder it has visited, by device and inode, so a loop can't repeat, and it caps depth and file count. On the server, files are opened with `O_NOFOLLOW` and the inode must match the one checked earlier, which closes the gap where a file could be swapped for a link between the check and the read. Every streaming request checks again. I also carried over my earlier fix that stops a tampered library entry from deleting files outside the app's music folder.

**Every phase of my mitigation plan is in the repository:**
- **Phase 1:** a written threat model.
- **Phase 2:** one shared safe-path function, with CODEOWNERS (GitHub's file that names who must review changes) requiring peer review.
- **Phase 3:** CodeQL static analysis and a dependency-audit gate in CI.
- **Phase 4:** link and loop tests on every build.
- **Phase 5:** a test that fails if the app asks for more than audio permissions.
- **Phase 6:** saved, logged scan reports.

**Validating files, not just paths.** Our team named one security bottleneck: the app opens every audio file, and a harmful file could crash it. So the scanner checks each file before anything reads it: the size limit, the name length, and the file's first bytes, which must match its extension. A text file renamed `song.mp3` is rejected as a signature mismatch. Least privilege applies to the app too: the Android app now requests only audio-read and playback permissions. Recording, writing to shared storage, and photo and video access are explicitly blocked, because the Expo plugins were adding them quietly. Software Composition Analysis (Dependabot plus an audit gate) caught real issues: a critical `cross-spawn` advisory and high `zod` and `express` advisories. I fixed them, and the backend now audits clean.

**Testing.** I wrote unit tests for exactly the cases in our spreadsheet: correct (a folder with .mp3 and .wav), incorrect (null, empty string, a missing path, a restricted folder), boundary (one audio file, a name at the 255-character limit and one over), and edge (an empty folder, only .txt files, deeply nested folders). They run twice: once against an in-memory file system, and once against a real disk through the REST API, with real symbolic links and a real folder loop. In total the branch has 407 app tests and 64 backend tests, all passing. I also tested in Chrome end to end:
- "Scan a folder" added the right songs and skipped the disguised file.
- A server scan skipped an outside-pointing link and a loop.
- The web app streamed the scanned songs from the server.

**Reliability and complexity.** Our reliability target is 99% per month, so the scanner skips a bad file instead of crashing. A failed scan never touches the existing library, and the app tells the user either "Scan finished: N songs added, M skipped" or "Scan failed. Your library is safe — try again later." Every scan logs what it found, skipped and couldn't read, and a crash reporter catches uncaught errors. For code complexity I kept to the team goals:
- One config file holds the allowed extensions and limits.
- One method answers "is this file allowed?"
- A lookup set replaces if/else chains, and a visited set prevents loops.
- Functions stay short, with early returns instead of deep nesting.

**What's left.** Three things need an account or a device rather than code:
- Turning on branch protection in GitHub, so code-owner review and the security checks actually block merges.
- Connecting a Firebase project for Crashlytics alerts. The plug-in point exists.
- Testing Android scanning on a real phone, which today is covered by unit tests.

The full evidence list is in [CHECKLIST.md](CHECKLIST.md), and the threat model is in [THREAT_MODEL.md](THREAT_MODEL.md).
