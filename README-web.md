# EchoVault Web

**Local music. Modern experience. Now in your browser.**

This branch (`feature/web-version`) runs EchoVault in a web browser, with an optional microservices backend that stores your library on a server. The original phone version and its instructions are in [README.md](README.md).

> **Status:** the web app, the layered architecture, and the backend all work. Connecting the web app to the backend is in progress, so for now the web app saves to browser storage.

## What You Need

- **Git** and **Node.js 22.13+ (22 LTS) or 24.3+ (24 LTS)**. Check with `git --version` and `node -v`.
- A browser: Chrome, Edge, Firefox, or Safari.

## Run the Web App

```bash
git clone --branch feature/web-version https://github.com/TristenBProgram/Echo-Vault-Repository.git
cd Echo-Vault-Repository
npm install
npm run web
```

Open the address it prints (usually <http://localhost:8081>), click **Add from Files**, and pick audio files from your computer.

Without the backend, songs and playlists are saved in that browser only. They stay after a page reload, but they won't appear in another browser or on another computer.

### What Works

- Adding songs from your computer
- Playback, the mini player, and the full player screen (keyboard media keys work too)
- Library, artists, search, sorting, and removing songs
- Playlists and recommendations
- QuickTransfer: adding MP3 files and downloading a song as an MP3

### Differences From the Phone App

- A browser can't scan your computer for music, so you add files instead.
- QuickTransfer handles MP3 files only. Converting other formats to MP3 needs the phone app.
- Exported songs go to your browser's Downloads folder instead of a share sheet.

## Run the Backend (Microservices + REST API)

The backend lives in [`services/`](services/). It is four small services, each with its own REST API and its own data.

| Service | Port | Owns |
|---|---|---|
| API gateway | 4000 | The only public entry point. Routes requests, handles CORS, and runs the event bus |
| Library service | 4001 | Tracks, uploaded audio files, and recently played songs |
| Playlist service | 4002 | Playlists |
| Recommendation service | 4003 | Liked and hidden songs, and computed recommendations |

Start it in its own terminal:

```bash
npm install --prefix services   # first time only
npm run services                # starts all four services; Ctrl+C stops them
```

Open <http://localhost:4000/api/v1/health> to check it's running. Then start the web app with `npm run web` in a second terminal.

Try the API directly:

```bash
curl http://localhost:4000/api/v1/tracks
curl http://localhost:4000/api/v1/playlists
curl "http://localhost:4000/api/v1/recommendations?mode=personal"
```

*(In progress: the web app will use the backend at `http://localhost:4000/api/v1` when it's reachable, and fall back to browser storage when it isn't.)*

The endpoint list, the event flow, and a diagram are in [`services/README.md`](services/README.md).

## Architecture

EchoVault follows a **Layered + Event-Driven** architecture. Calls only go down through the layers, and a small event bus carries news that several parts care about.

| Layer | Folder | Job |
|---|---|---|
| Presentation | [`src/app/`](src/app/) | Screens. They draw the UI and turn clicks into actions |
| State | [`src/stores/`](src/stores/) | One store per feature: Library, Playlist, Player, and Recommendations |
| Domain | [`src/lib/`](src/lib/) | Pure logic, such as queue order, playlist rules, and recommendation scoring |
| Data & Platform | [`src/adapters/`](src/adapters/) | The only code that touches storage, files, or audio: MediaSource, Repository, AudioEngine, and Logger |
| Event bus | [`src/events/`](src/events/) | Typed events such as `track.played`, `scan.completed`, `playlist.changed`, and `playback.error` |

Files ending in `.web.ts` (for example [`src/lib/storage.web.ts`](src/lib/storage.web.ts)) are the browser versions of a module. Expo picks them automatically when the app runs on the web.

## Run the Tests

```bash
npm test                              # app unit tests
npx tsc --noEmit                      # app type check
npm run lint                          # app lint
npm --prefix services test            # backend tests
npm --prefix services run typecheck   # backend type check
```

## Troubleshooting

- **`npm run web` fails or modules are missing:** run `npm install` again from the repository root.
- **The backend won't start:** make sure ports 4000 to 4003 are free, and that you ran `npm install --prefix services`.
- **Songs disappeared:** browser storage is per browser. Clearing site data or using a private window starts with an empty library.
