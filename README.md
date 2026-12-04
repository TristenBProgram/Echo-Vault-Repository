# EchoVault

**Local music. Modern experience.**

EchoVault is a local-first music playback application built for people who want the convenience of a modern streaming-style music player while keeping full ownership of the music stored on their device.

The goal of EchoVault is to make downloaded music easy to organize, browse, and play without requiring a subscription or an internet connection.

## Features

- Scan supported audio files stored on the user's device
- Organize songs in a clean music library
- Display available song, artist, album, and artwork information
- Play downloaded music without internet access
- Get offline music recommendations from your downloaded library
- Provide play, pause, resume, and stop controls
- Create and manage custom playlists
- Keep playlist data after the application is closed and reopened
- Handle missing metadata and playback errors safely
- Add structured logs for important events, warnings, and errors

## Who EchoVault Is For

EchoVault is designed for:

- Listeners who own downloaded music
- Audiophiles who use formats such as FLAC and WAV
- DJs and independent artists
- Users who want to avoid recurring music subscriptions
- Users who may have limited or unreliable internet access

## Product Vision

EchoVault combines a modern listening experience with three main goals:

1. **Modern UX** – A clean, streaming-style interface for browsing and playing music.
2. **True Ownership** – The user's music stays on their device and remains under their control.
3. **Offline Freedom** – Music can be played without depending on an internet connection.

## Planned User Stories

### Local Music Discovery

As a listener, I want EchoVault to scan my local music folder so that I do not have to import every song manually.

### Organized Music Library

As a user, I want my downloaded music displayed in an organized library so that I can quickly find a track.

### Offline Playback

As a traveler or offline listener, I want to play downloaded music without internet access so that I can listen anywhere.

### Playlist Management

As a listener, I want to create playlists from local tracks so that I can organize music for different activities.

### Metadata and Artwork

As a listener, I want useful track metadata and album art so that my local library feels like a modern streaming application.

## Current Development Plan

### Sprint 1

- Set up the project structure and implementation approach
- Build the basic library screen and user interface
- Implement local audio-folder scanning
- Add playback controls and playback states
- Implement offline playback
- Implement playlist creation, adding, removing, and saving
- Run integration and acceptance testing

### Future Sprints

- Add metadata and album artwork support
- Create a structured logging system
- Log scan, playback, and playlist events and errors
- Add diagnostic-log export and privacy checks
- Run end-to-end user acceptance testing
- Collect user feedback and improve the product backlog
- Fix critical and high-priority defects
- Complete release planning, Sprint Review, and retrospective

## Running the App with Expo Go

EchoVault is built with React Native and Expo. **The current way to test and use the app is Expo Go**, a free app that runs EchoVault on your own phone straight from your computer, with no App Store install or Xcode build needed.

### What You Need

- A computer with **Git** and **Node.js 22.13+ (22 LTS) or 24.3+ (24 LTS)** installed
  - Check with `git --version` and `node -v` in a terminal
  - Node.js can be installed from [nodejs.org](https://nodejs.org), or with nvm: `nvm install` followed by `nvm use` in the repository (uses `.nvmrc`). Node 25 is unsupported by SDK 58.
- A phone with the **Expo Go** app installed from the [App Store](https://apps.apple.com/app/expo-go/id982107779) or [Google Play](https://play.google.com/store/apps/details?id=host.exp.exponent)
  - Keep Expo Go updated. This project uses **Expo SDK 58**.
- Your phone and computer on the **same Wi-Fi network**

### 1. Get the Code

```bash
git clone https://github.com/TristenBProgram/Echo-Vault-Repository.git
cd Echo-Vault-Repository
```

To test a feature branch, switch to it after cloning:

```bash
git checkout feature-branch-name
```

### 2. Install Dependencies

```bash
npm install
```

Run this again after pulling changes that modify `package.json`.

### 3. Start the Development Server

```bash
npm start
```

A QR code appears in the terminal. `npm start` selects Expo Go explicitly (`expo start --go`). Leave this terminal running while you use the app.

### 4. Open EchoVault on Your Phone

- **iPhone:** Open the Camera app, point it at the QR code, and tap the banner that appears.
- **Android:** Open Expo Go and tap **Scan QR code**.

EchoVault loads in Expo Go. When you save a code change on your computer, the app reloads on your phone automatically.

### Getting Music to Test With

You need a few audio files (MP3, M4A, WAV, FLAC) on your phone. Good free, legal sources:

- **[YouTube Audio Library](https://studio.youtube.com/channel/UC/music):** free music YouTube provides for download as MP3s (sign in, then **Audio Library** in YouTube Studio)
- **[Pixabay Music](https://pixabay.com/music/)** and **[Free Music Archive](https://freemusicarchive.org/):** free tracks, many with no account needed
- **Music you already own**, such as Bandcamp purchases, ripped CDs, or your own recordings

To get files onto your phone:

- **iPhone:** Download the file in Safari (it goes to **Files → Downloads**), or AirDrop it from a Mac and choose **Save to Files**.
- **Android:** Download the file in your browser. It lands in the **Downloads** folder, which EchoVault can scan.

Tip: rename files to `Artist - Title.mp3` before adding them so they display nicely.

### 5. Add Music and Play

- **iPhone:** Tap **Add from Files** and pick audio files from the Files app (iCloud Drive, Downloads, AirDrop). iOS does not allow apps to scan the whole device, so music is imported this way, and the app keeps its own copy.
- **Android:** Tap **Scan my phone** and allow access to music and audio. If no permission prompt appears in Expo Go, use **Add from Files** instead (see limitations below).
- Tap any song to play it. The mini player appears at the bottom of the screen; tap it to open **Now Playing**, which has play/pause, a progress bar you can drag, 15-second skip buttons, volume and mute, shuffle, and repeat.

Song titles and artists are read from file names, so files named like `Artist - Title.mp3` display best.

### Music Recommendations

Once you have added music, tap **For you** on Home, below the playback and import buttons. Tap a song to start from that pick, or **Play mix** to play the recommendations in order.

The mix contains up to 20 downloaded songs. It favors artists in your recent listening, gives songs outside your recent rotation a boost, and spreads picks across artists. Each song includes a short explanation. With no listening history, the mix starts with recent downloads and a variety of artists.

Recommendations update as you play, import, remove, or rescan music. They use the listening history already saved on your device, so they work after restarting the app and without an internet connection. No account, API key, or additional service is required. Artist matching uses the available file metadata; unknown artists are not treated as related.

Inside **For you**, choose a listening mode:

- **For you:** balances recent artist interest, explicit likes, and variety.
- **Discover:** only includes downloads outside your last 20 distinct listens. This explores your own library, not an online catalog.
- **Liked songs:** builds a mix from songs you have liked.

Select any artist chip in **For you** to give that artist more weight; tap it again to remove the preference. Artist choices are saved locally, and every artist in your library can be selected.

Tap the **heart** under a recommendation to like or unlike it. Likes also increase interest in other songs by that artist. Tap the **eye-off** icon to hide a song from every recommendation mode. **Hidden songs → Restore** makes it eligible again. Feedback is saved locally across restarts; hiding a song never deletes the file or changes the queue already playing.

Tap **New mix** to rerank recommendations and start with a different song when at least two are available. **Play mix** starts the displayed mix; it stays in the playback queue while you browse other modes or update feedback. All modes show up to 20 songs.

### Useful Commands

| Command | What it does |
|---|---|
| `npm start` | Start the SDK 58 app for Expo Go |
| `npm start -- --clear` | Start with a cleared cache (try this first if something looks out of date) |
| `npm start -- --tunnel` | Use when your phone can't connect over Wi-Fi |
| `npm test` | Run the unit tests |
| Shake phone | Open the Expo developer menu (reload, debugging tools) |

### Expo Go Limitations

Expo Go is the fastest way to test, but a few features only work in a full build of the app (a development build), which will be set up in a later sprint:

- **Background playback:** music stops when you leave the app in Expo Go
- **Lock-screen and notification controls**
- **Scanning the whole device on Android** may be blocked in Expo Go

Everything else, including importing music, browsing the library, and all playback controls, works in Expo Go.

### Troubleshooting

- **Phone can't connect or keeps loading:** Make sure the phone and computer are on the same Wi-Fi, or run `npm start -- --tunnel`.
- **"No usable data found" when scanning:** Install Expo Go, stop any old dev server with Ctrl+C, and run `npm start` so the QR code targets Expo Go. Use the Camera app on iPhone or the scanner inside Expo Go on Android.
- **You see "Welcome to Expo" instead of EchoVault:** Leftover template screens are taking priority. `src/app` should contain only `(tabs)`, `artist`, `_layout.tsx`, `player.tsx`, and `recommendations.tsx`.
- **Red error screen after pulling changes:** Run `npm install`, then `npm start -- --clear`.
- **"Cannot find native module" errors:** Run `npx expo install --fix`, and update Expo Go on your phone.
- **Audio won't start:** Close other apps that are playing sound, then tap play again.

## Continuous Integration and Automatic Updates

Pushes to `main` are tested and published automatically, so testers get new changes without pulling the code or reinstalling the app. This is handled by the GitHub Actions workflow in `.github/workflows/ci.yml` and [EAS Update](https://docs.expo.dev/eas-update/introduction/).

### How It Works

1. **Checks:** Every pull request, and pushes to `main`, `music-player`, `ci-cd-setup`, and `feature/music-recommendations`, run all unit/integration tests, the TypeScript check, and lint. Recommendation logic must maintain at least 95% coverage for statements, branches, functions, and lines. Coverage reports are saved as workflow artifacts.
2. **Bundle:** After checks pass, Expo exports iOS and Android bundles. The bundles are saved as artifacts and downloaded by the deployment jobs, which publish them with `--skip-bundler`. Only iOS and Android are exported; the deployment does not attempt a web export. This checks JavaScript bundling; it does not compile or install a native app.
3. **Publish:** Successful pushes to `main`, `music-player`, and `ci-cd-setup` publish an over-the-air update to the EAS `production` branch for iOS and Android. Successful pushes to `feature/music-recommendations` publish only to the isolated EAS `music-recommendations` branch when `EXPO_TOKEN` is configured. Pull requests never publish updates.
4. **Receive:** Devices running a build with the matching channel and runtime download the update in the background on launch and apply it the next time the app restarts. Close and reopen the app once or twice to see the change.
5. **Announce:** Production deployment also updates the `update-status` branch, which the in-app update announcement reads to tell users a new release is available. Feature previews do not update that announcement.

### Getting Updates on Your Device

Updates only reach a development, preview, or production **build** of the app, not Expo Go. Install a build once, and every later push to `main` reaches it automatically:

```bash
npx eas-cli@latest login
npx eas-cli@latest build --profile production
```

Build channels are set in `eas.json`. The automatic updates are published to the `production` branch, so use a build whose profile is on the `production` channel.

### Limits

- Updates only change JavaScript and assets. Adding a native module or changing native config in `app.json` requires a new build.
- An update only reaches builds with a matching runtime version. The runtime version follows the `version` field in `app.json`, so bumping `version` starts a new update line.
- Publishing requires an `EXPO_TOKEN` repository secret (create a token at [expo.dev/settings/access-tokens](https://expo.dev/settings/access-tokens) and add it under **Settings → Secrets and variables → Actions**).

### Music recommendations preview setup

Complete this before the live review; creating the initial native build can exceed the five-minute demo slot. Use Node 22 (`nvm use` if available) and `npm ci`. The existing Expo project must be accessible to your Expo account.

1. Add the `EXPO_TOKEN` repository secret with permission to update this Expo project. Keep the value out of code, commits, screenshots, and logs.
2. Create an isolated EAS branch and channel once, after logging in:

   ```bash
   npx eas-cli@latest login
   npx eas-cli@latest branch:create music-recommendations
   npx eas-cli@latest channel:create music-recommendations --branch music-recommendations
   ```

   If these already exist, use `npx eas-cli@latest channel:view music-recommendations` to check the mapping; use `channel:edit music-recommendations --branch music-recommendations` to correct it if necessary.
3. Build and install the preview on your test device:

   ```bash
   npx eas-cli@latest build --profile music-recommendations --platform android
   ```

   Use `--platform ios` for an iPhone; that requires Apple signing and device provisioning. The profile inherits internal distribution and embeds the `music-recommendations` channel with the `preview` environment. A cloud build may consume Expo build quota. Expo Go can test local code but cannot demonstrate delivery of this OTA update.
4. Push the committed work to `feature/music-recommendations`, then open **GitHub → Actions → EchoVault CI**. Confirm checks, bundles, and the preview publication succeed. Download the `recommendation-preview-<commit>` receipt artifact; it contains the published update IDs. A missing-token warning means CI passed but deployment did not happen.
5. Restart the installed preview build to receive the update. Import a few music files, open **For you**, and confirm the updated screen. Rehearse this on the actual device and network before class. App version/runtime changes require a matching new build.

The pipeline follows [Expo's GitHub Actions update guidance](https://docs.expo.dev/eas-update/github-actions/) and uses [channels and runtime versions](https://docs.expo.dev/eas-update/deployment/) to keep the feature preview separate from production.

### Feature architecture and acceptance evidence

Music recommendations run entirely on the device. `src/lib/recommendations.ts` ranks library tracks using recent artist interest, explicitly selected artists, likes, novelty, and an artist repetition penalty. It produces deterministic results for the same inputs and mix variant. `LibraryContext` connects this pure logic to listening history and saved feedback; `src/lib/storage.ts` persists them with the library and playlists. `src/app/recommendations.tsx` displays the mix and sends preference, feedback, and playback actions to their providers.

| Acceptance criterion | Automated evidence | Device demonstration |
| --- | --- | --- |
| First-time users get unique downloads with artist variety, capped at 20 | `recommendations.test.ts` cold start, diversity, limits | Import songs, open For you |
| Recent listening, selected artists, and likes influence suggestions with explanations | `recommendations.test.ts` recency, selected artist, likes | Select an artist, play a song, like another, inspect explanations |
| Discover excludes the last 20 distinct listens | Recommendation mode tests and `storage.test.ts` history boundary | Play a song, switch to Discover |
| Hidden songs disappear in every mode and can be restored | Recommendation feedback and all-hidden recovery tests | Hide a pick, open Hidden songs, restore it |
| Feedback survives restart and stale/deleted tracks are excluded | `storage.test.ts` restart, rescan, malformed feedback, playlist coexistence | Restart app and verify feedback remains |
| Refresh changes the first pick when two or more songs are available | Recommendation refresh tests | Tap New mix |
| Mix playback uses the displayed order and works offline | Queue unit tests cover queue behavior; screen wiring needs device verification | Enable airplane mode after update delivery, Play mix, skip forward |

Run `npm run validate` for lint, typecheck, the entire test suite with the recommendation coverage gate, and exports for both mobile platforms. Coverage describes the ranking module only; it does not measure screen, native playback, or device behavior. File-system calls are mocked in persistence tests, so device restart testing remains necessary. Web static export is outside this mobile gate; the app defers web rendering until browser hydration, stores library metadata in localStorage, and stores imported audio in IndexedDB. Device scanning remains mobile-only.

### Fifteen minute live review plan

| Time | Show and explain |
| --- | --- |
| 0–2 minutes: setup and context | State the offline recommendation user story. Have this branch, GitHub Actions, a passing baseline run, and the installed preview ready. Show For you, explanations, likes, and hidden songs. |
| 2–7 minutes: code review | Walk from screen → context → ranking → storage. Open the tests and workflow. Explain push/PR triggers, coverage, bundle validation, `needs` deployment gates, credentials, and isolated channels. Show actual feature commits using `git log --oneline -- src/lib/recommendations.ts src/app/recommendations.tsx .github/workflows/ci.yml`. Explain team review before merging into main. |
| 7–12 minutes: live change and deployment | In `src/app/recommendations.tsx`, change the personal mode description to a short, visible sentence of your choice. Run lint and typecheck, commit that file, and push this branch. Follow the new Actions run, inspect its deployment receipt, and restart the installed preview to show the changed description. Use workflow time to explain tests. |
| 12–15 minutes: questions | Explain security, architecture, reliability, limitations, failure handling, and the team's merge process. Show your own contribution and review evidence. |

For the live description edit, after saving the file:

```bash
npm run lint
npm run typecheck
git add src/app/recommendations.tsx
git commit -m "Clarify the personalized music mix description"
git push origin feature/music-recommendations
```

Rehearse the pipeline first: runner queues and Expo/network latency can exceed the review slot. Keep a previous successful run and installed preview ready as evidence; distinguish those from the new live deployment if it is still running. Never call a queued, skipped, or failed update a successful deployment.

### Rubric discussion and review checklist

| Criterion supplied for Ticket 5 Sprint 2 | Evidence and explanation to prepare |
| --- | --- |
| Security, 1.34 points | Listening data stays local. GitHub credentials default to read-only; only the existing production announcement job gets contents write permission. The Expo token is scoped to credential checking and publishing steps for the feature preview. PR jobs receive no Expo token and cannot deploy. Use repository secrets and reviewer protection. |
| Architecture, 1.33 points | Explain separation between pure ranking, context state, storage, screen, and playback. Explain CI versus CD and the Git feature branch versus the EAS update branch/channel. |
| Reliability, 1.33 points | Show tests, coverage gate, TypeScript, lint, bundle artifacts, deployment dependencies, and the same-branch workflow queue. Explain empty libraries, unknown metadata, stale history, hidden recovery, persistence, and native/device testing limits. |
| Engagement, 4 points | Participate throughout the review, operate your own feature, and answer follow-up questions with concrete examples. |
| Cognizance, 4 points | Explain when and why you sought help, what you verified yourself, and remaining limitations. Acknowledge AI assistance according to course policy. |
| Collegiality, 4 points | Communicate respectfully, explain tradeoffs clearly, and credit teammates' actual work. |
| Consensus, 4 points | Bring actual team agreement and PR review evidence; explain how conflicting changes and merge decisions were resolved. |

The rubric totals 20 points; 16 depend on your participation and teamwork. Implementation supports the technical discussion but cannot guarantee a grade or replace that evidence.

- [ ] Preview token, branch/channel mapping, installed build, and baseline deployment verified before class.
- [ ] Music files imported; offline, hide/restore, restart, and playback acceptance checks performed on the device.
- [ ] Coverage HTML report and Actions artifacts available to show.
- [ ] Real commits and team reviews ready; no fabricated contribution or approval claims.
- [ ] Team owner has enabled required status checks for **Test and validate app** and **Validate iOS and Android bundles**, plus required review/Code Owner approval on `main`. The workflow and CODEOWNERS file alone do not enable branch protection.
- [ ] Recovery understood: failed checks block publication; repair and push a new commit. For a bad published preview, revert the faulty change in a new commit, validate, and push again. Production promotion happens through reviewed merging into `main`.

Be ready to answer: Why offline rather than an API? What makes one track rank above another? Why exclude unknown artists from affinity? What happens if every song is hidden? Why do passing tests not prove native playback? What prevents a feature push or a PR from deploying to production? What requires a new native build rather than an OTA update?

## Project Status

EchoVault is currently in active development as part of **CS 3203 – Software Engineering, Fall 2026**.

The current Scrum plan focuses on building a small, testable first version and improving it through future sprints and user feedback.

## Team

**Group F**

- Tristen Banaj
- Abiel Berhanu
- Warren Du
- Cuong Huynh
- William Nguyen

## Contributing

For team development:

1. Create or update your assigned branch.
2. Make and test your changes.
3. Commit your work with a clear commit message.
4. Push your branch to GitHub.
5. Open a pull request for team review before merging into the `main` branch.

Example:

```bash
git checkout -b feature-name
git add .
git commit -m "Describe the change"
git push origin feature-name
```

## Branch Strategy

To prevent changes made by different team members from interfering with each other, EchoVault will use a **feature-branch workflow**.

The `main` branch will contain the stable version of the project. Team members should create separate branches for the features or tasks they are working on instead of making major changes directly on `main`.

Example branch names:

- `feature/music-scanner`
- `feature/playback-controls`
- `feature/playlists`
- `feature/metadata`
- `feature/logging`

### Development Workflow

1. Update the local `main` branch.

```bash
git checkout main
git pull origin main
```

2. Create a new branch for the assigned task.

```bash
git checkout -b feature/music-scanner
```

3. Make and test changes on the feature branch.

4. Commit the changes.

```bash
git add .
git commit -m "Implement local music folder scanning"
```

5. Push the branch to GitHub.

```bash
git push origin feature/music-scanner
```

6. Create a pull request.

7. Have the changes reviewed before merging them into `main`.

### Branching

Branching allows each team member to work on a feature separately without changing the stable version of EchoVault.

### Merging

Merging combines completed changes from a feature branch into the `main` branch after the work has been reviewed and tested.

### Squashing

Squashing combines several small commits into one cleaner commit. This helps keep the project's commit history organized and easier to understand.

### Rebasing

Rebasing updates a feature branch with the newest changes from `main`. This can help keep the branch current and reduce conflicts before merging.

Example:

```bash
git checkout feature/music-scanner
git fetch origin
git rebase origin/main
```

If a conflict occurs during the rebase, the developer resolves the conflict before continuing.

### Why We Use This Strategy

This strategy allows multiple EchoVault developers to work at the same time while reducing conflicts, keeping the project history organized, and protecting the stable version of the application.

## Documentation

Project documentation currently includes:

- Ticket 1: Product Vision
- Ticket 2: Scrum Plan
- Ticket 3: README and Code Management Strategy
