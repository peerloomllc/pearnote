# PearNote

Private notes on all your phones and computers. No account, no server, no
ads and no tracking. Share a note only if you want to.

Planning stage. See `PLAN.md`.

## Sharing one note

A note's More menu has Share with someone (wire protocol §9, amendment
"sharing one note, as built"). Sharing moves the note into a note base of its
own (`src/noteWire.js` for its rules, `src/share.js` for the methods); the
notebook keeps a `shared/` row with its keys, so all your devices get it.
Invites are single-use links for 24 hours, Can edit or Can view; the other
person pastes or scans one in Open a shared note, and `src/join.js` runs the
`pearnote/join/1` handshake that hands over the key. Your other devices add
themselves to the note base when they next come online; until then their
edits wait in the notebook and are copied over. In the Share sheet the owner
taps a person to make them Can view or Can edit, or to remove them, and can
Stop sharing; anyone else can Leave this note (amendment "people on a shared
note, as built"). Removing someone or stopping moves the note to new keys the
removed people do not get; they keep a read-only copy. Removing one of your
devices moves every note you shared the same way. A shared note's pictures
live under its own base (wire protocol §6), so everyone in it can open them;
sharing and moving store them again there. A tapped
`https://peerloomllc.com/note/join#...` link opens the app on Android and
iOS (`app/index.tsx`, `app/+native-intent.tsx`, the website's app link
files); the website page forwards to `pearnote://join` otherwise, which an
installed desktop app takes (`desktop/main.js`; a dev run takes one on the
command line).
`scripts/ios-dev-install.sh` builds for the iPhone SE plugged into the Mac
Mini, signed with the App Store Connect key (`ASC_KEY_ID`, `ASC_ISSUER_ID`) so
the App ID keeps Associated Domains; `scripts/ios-sim.sh` builds for the
Simulator.

## Seeder and relay

Menu > Connection. **Connect anywhere** sends the locked data through the
PeerLoom relay when two devices cannot reach each other directly; on by
default. **Seeder** pairs a PeerLoom Seeder by its code or link. It then keeps
a locked copy of the notebook, every shared note and their pictures, for all
the person's devices (`src/seeders.js`; wire protocol §10 and its "seeder and
relay, as built" amendment). Each device with a seeder also keeps the
notebook's keys there, sealed with the 12 words, so "Use my 12 words" brings
the notes back with no other device online (`src/keyring.js`,
`src/restoring.js`, `proposals/2026-12-14-restore-from-seeder.md`). Removing a
device turns that off. `test/seeder.test.js` runs the real seeder from
`../peerloom-seeder` when it is checked out there.

## Desktop

The desktop app is Electron (`desktop/`), running the same worklet and UI as
the phones. Install it once with `npm install --prefix desktop`, then
`npm run desktop` builds the UI and worklet and opens it, with data in
`~/.pearnote-dev` (`PEARNOTE_DATA` to change). The recovery phrase is kept
in Electron's folder, encrypted with the system keystore where there is one.

`npm run smoke:desktop` (also the last step of `npm run verify`) drives the
real UI in Electron with an offscreen window and real key events, in six
parts, each its own launch with a throwaway data folder: `notes` (the list
beside the note, search, pins, tags, trash), `links` (`[[`, Linked from),
`files` (import, a picture, Share as Markdown, export, with the file dialogs
answered by `desktop/smoke/common.js`), `devices` (Link another's code, the
recovery phrase), `computer` (Keep syncing, Start at login, Connect anywhere) and `share`
(sharing a note, both invite links, People, a bad link refused). `--part
notes,links` runs some. It skips on Linux without a display.

Installers land in `desktop/dist/`. `scripts/stage-desktop.js` gathers the
Bare runtime, the worklet bundle with the target's addons, the UI and the
licences into `desktop/build/resources`, which electron-builder copies into
the app. Each build runs `scripts/smoke-packaged.js` against the packaged app
(hidden window, throwaway data: makes a note and checks the worklet has it).

- `npm run dist:linux`: AppImage and deb, built here.
- `npm run dist:windows`: NSIS installer, built here with Wine. Unsigned and
  not started here.
On desktop, the menu's This computer has Keep syncing when the window is
closed (a tray icon; closing the window hides it) and Start when the computer
starts (`desktop/login.js`: XDG autostart on Linux, a LaunchAgent on macOS,
login items on Windows; starts hidden with `--hidden`). Update checks
(`desktop/updates.js`, on `@peerloom/host`'s code copied into
`desktop/vendor/peerloom-host` by `node scripts/vendor-peerloom-host.js`) read
the latest GitHub release a minute after start, then hourly, and show a bar
over the notes list. They need the repo's releases to be public. Test them
with `PEARNOTE_UPDATE_LATEST_URL` pointing at a release JSON;
`PEARNOTE_NO_UPDATE_CHECK=1` turns them off.

On Windows, an installed copy can keep its data in a folder you choose (This
computer > Data folder; `desktop/data-folder.js` and `desktop/moving.js`, from
PearOffice): the pointer is `%APPDATA%\pearnote-desktop\data-location.json`
and the move runs at the next start, copying and checking every file before
the old folder goes. `PEARNOTE_DATA_FOLDER_ANY=1` turns it on elsewhere for
testing. `npm run dist:windows` also makes `PearNote-<v>-win-portable.zip`
(`scripts/zip-portable.js`): a `portable` file beside PearNote.exe makes it
keep everything in `PearNote Data` beside it, with the recovery phrase as
plain text there, since another computer's keystore could not read it.

- `npm run dist:mac` (Apple silicon) and `npm run dist:mac:intel`: dmg and zip,
  built, signed and notarized on the Mac Mini over SSH
  (`scripts/build-desktop-mac.sh`), checked there.
