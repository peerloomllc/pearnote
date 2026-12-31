# CLAUDE.md

Constitution applies. See `/home/tim/peerloomllc/CONSTITUTION.md` for risk tiers,
the proposal gate, the DECISIONS convention and the verify gate.

## Project overview

PearNote is a private notes app for phones and computers: many small notes,
search, tags, checklists, pictures and `[[` links. No account, no server, no
ads. Plan in `PLAN.md`; the approved T3 wire protocol is
`proposals/2026-12-13-wire-protocol.md` with its amendments (follow it for any
data change).

Three layers, as in the rest of the suite, plus a desktop shell:
- React Native (Expo) shell: `app/index.tsx`
- WebView React UI: `src/ui/` (built into `assets/app-ui.bundle` and
  `assets/index.html` by `scripts/build-ui.mjs`); TipTap and Yjs editor in
  `src/ui/Editor.jsx`
- Bare worklet: `src/bare.js` on `@peerloom/core` and `@peerloom/device-link`
- Electron desktop: `desktop/`, running the same worklet and UI

`.npmrc` sets `install-links=true` and `scripts/sync-peerloom-packages.js` runs
after every install: `npm install` here copies the current `../peerloom-core`
and `../peerloom-device-link`. Never run `npm install --ignore-scripts`.

## Where things are

- `src/notes.js` - note methods on the notebook base (one per person); each
  note is a Yjs document stored as `y/` rows. Rules in `src/notebookWire.js`.
- `src/devices.js` - own devices and the recovery phrase (device-link). The
  phrase lives in the OS keystore, owned by the shell, which also shows it
  (`shell:phrase`: `src/PhraseWindow.tsx` on phones, a message box on
  computers); the page never gets it. Showing it and the code under "Link
  another" ask for the phone's unlock first (`confirmPerson` in both shells;
  Touch ID on a Mac that has it, nothing on other computers or on a phone
  without a screen lock). Android takes no screenshots while the words are
  shown (`modules/no-screenshots`).
- The page (`app/index.tsx`, `scripts/build-ui.mjs`, `desktop/main.js`): a
  content policy lets only the app's own script run and loads nothing from
  the internet, web links open in the browser, and `ALLOWED` in both shells
  lists what the page may ask the worklet for. A new worklet method needs a
  prefix in it. HTML from outside goes through `readHtml`
  (`src/ui/markdown.js`), never `innerHTML`.
- `src/own.js` - which devices may write in the notebook and the vaults: a
  device proves that it holds the base's key (channel `pearnote/own/1`). While
  a device in the list runs 1.1.4 or older, core's pair hello works as before.
- `src/bring.js` - linking a device that has notes: adds them to the other
  device's notebook, then switches to it (`notebook:toBring`, run from
  `note:list` and by itself until done).
- `src/restore.js`, `src/restoring.js` - restoring with the 12 words from
  another own device, or from a seeder's keyring (`src/keyring.js`,
  `src/keyringRecord.js`).
- `src/share.js`, `src/noteWire.js`, `src/join.js` - sharing one note.
- `src/move.js` - moving a base to new keys after a removal.
- `src/pictures.js` - pictures, one encrypted Hyperblobs core per base.
- `src/relay.js`, `src/seeders.js` - the blind relay and the opt-in seeder.
- `src/ui/About.jsx`, `src/ui/donations.js` - About page; donations hidden on
  iOS by `SHOW_DONATIONS_IOS`.
- Version history (a note's More menu): `note:versions` and `note:version`
  in `src/notes.js` rebuild earlier versions from the timed `y/` rows, one
  per editing session (5 minutes apart); restoring is an ordinary edit made
  by the editor, so Undo reverses it. No data change.
- Backups: `plugins/with-android-backup-exclusion.js` keeps `files/pearnote`
  out of Google's cloud backup (device-to-device transfer still allowed) and
  `modules/backup-exclusion` marks `<Documents>/pearnote` excluded from iCloud
  Backup on every start (from PearCare). The recovery phrase is in the
  keystore, this device only.
- Vaults (`proposals/2026-12-16-vaults.md`): the notebook is the vault
  `main` (Notes); each other vault is a notebook-shaped base whose keys are a
  `vault/` row in the notebook, with its name and theme in its own
  `settings` row. `space` and `spaceOf` in `src/notes.js` give the open
  vault and a note's vault; the open one is kept in localDb. A shared note's
  keys stay in the notebook and `filed/` says its vault. Built so far:
  making, switching, renaming, each vault's theme, Move to vault, sharing
  from any vault, and removing a device and the seeder (`moveVaults`,
  `carryVaults` in `src/move.js`), deleting a vault (30 days in the Trash)
  and `Vault name:` links (`note:titles`). Each vault has a look (Pear,
  Sea, Paper, Slate) in its `settings` row (`proposals/2026-12-16-vault-looks.md`).
- Siri (iPhone): `plugins/with-ios-siri-note.js` adds a "Make a note"
  App Intent and its phrases ("Make a note in PearNote") to AppDelegate.swift;
  Siri asks for the text, `modules/siri-note` hands it to the page
  (`shell:siri:take`) and it becomes a note in the open vault.
- Lock PearNote (Settings > Privacy, phones only, off by default,
  `src/AppLock.tsx`, from PearPetal and PearCare): the phone's own unlock when
  the app opens and after a minute away. Lock or no lock, the app switcher shows
  no notes: the same cover goes up when the app is not in front (on Android not
  in split screen), and Android keeps no picture
  (`plugins/with-android-no-recents-picture.js`).
- Files for the share sheet (`src/shareFile.ts`): a copy in `<cache>/shared/`,
  deleted when the sheet closes on iPhone and after an hour on Android, where a
  mail app may read it only when the mail is sent.
- Focus mode (Settings > Writing, this device only, `useFocusMode` in
  `src/ui/App.jsx`): the list and the bars are hidden (on a wide window on
  every screen, on a phone while a note is open) until the pointer is over
  them or they are tapped; the list slides away 1.5 s after the pointer
  leaves (`.focus-mode` in `src/ui/theme.js`). Eye buttons hide the notes
  list and the formatting bar (`src/ui/hidden.js`, this device only); a
  hidden list or bar comes back the same way on hover or tap. A note's
  Linked from and Mentioned in show under its bar while its link button
  (beside Tags) is on.
- The notes list: a right-click or long press on a note opens a menu (Pin,
  Select, Move to vault, Move to trash); Ctrl or Cmd+click and Shift+click
  pick several, and the menu then acts on all of them.
- Find and replace in a note: Ctrl+F (Find), Ctrl+H (with Replace) or the
  note's More menu; `src/ui/find.js` marks the matches, case ignored.
- Titles: the first line, or the note's own title after Rename in the list's
  right-click menu (`note:rename`, `meta.title` in the note's Y.Doc).
- Export one note as PDF, Word or ODT (note's More menu and the list's
  right-click menu): `src/ui/office.js` writes .docx and .odt itself; the PDF
  is a page `exportNote` in `src/ui/transfer.js` makes and the shell prints
  (`shell:savePdf`, expo-print on phones).
- Spelling (computers, `src/ui/spelling.jsx`): PearNote underlines misspelled
  words itself, asking Electron about each one; right-click adds a word to
  this vault's, all vaults' or chosen vaults' dictionary or ignores it in the
  note (`word/`, `word-all/` and `word-note/` rows). Settings > Dictionary
  lists and removes them. The word lists of all languages are part of the Linux
  and Windows apps (`scripts/spelling-lists.js` takes them from the Electron
  release at build time) and `desktop/spellcheck.js` puts the person's in place
  at the start, so none is fetched from Google. A Mac checks spelling itself.
- Reading: the page can be zoomed and follows the phone's text size up to 140%
  (`src/textSize.ts`: `textZoom` on Android, `-webkit-text-size-adjust` on
  iPhone; `--text-scale` for round avatars). A phone on its side keeps one
  column (`useWide` in `src/ui/App.jsx`).
- Midnight (Settings, this device only, `data-midnight` in
  `src/ui/theme.js`): dark mode on pure black in every look.
- Saving: `src/ui/unsaved.js` holds what was typed until `note:update` has
  saved it, tries again and keeps it in `unsaved.json` meanwhile
  (`shell:keepUnsaved`); `UnsavedBar` and `LostNote` in `src/ui/App.jsx` show
  it. A button's work goes in `tryTo` (`src/ui/Failed.jsx`), which says what
  failed in a pop-up with Try again. `tell` there shows an error and `say` a
  result; a question is `Ask` in `src/ui/Devices.jsx`. All are cards in the
  middle, and every pop-up closes with Esc, keeps the Tab key inside and gives
  the focus back (`src/ui/windowKeys.js`). Anything over one `y` op's size goes
  through `src/yParts.js`.
- Typing that comes in for a note after it moved to another vault is added to
  it there (`src/lateEdits.js`, from `note:list`).
- `src/ui/Onboarding.jsx` - first run: welcome, a four-card tour and your
  name (with Skip), once per install (`pearnote:firstRun` in localStorage);
  the tour again from About.

## Canonical verify

`npm run verify` -> `node --test test/*.test.js && build:bare && build:bare:ios && build:ui && smoke:desktop`.
Do not merge red.

## Design

Follow `DESIGN.md` for every screen.

## Building and installing

`android/` and `ios/` are generated by `expo prebuild` and gitignored; native
changes go in `plugins/`. `scripts/android-debug-install.sh` builds the
standalone debug APK (`com.peerloom.pearnote.debug`, no Metro); pass
`ABIS=x86_64` for an emulator.

## Sharing one note

A note's More menu has Share with someone (wire protocol §9, amendment
"sharing one note, as built"). Sharing moves the note into a note base of its
own (`src/noteWire.js` for its rules, `src/share.js` for the methods); the
notebook keeps a `shared/` row with its keys, so all your devices get it.
Invites are single-use links for 24 hours, Can edit or Can view; the other
person pastes or scans one in Open a shared note, and `src/join.js` runs the
`pearnote/join/1` handshake. Only the owner's devices let someone in: they
write the person down in the note, and hand over the key once their own copy
lists them (`letIn`; amendment "listed before the key"). `letInOld` does the
same for people with 1.1.4 or older and goes in the release after. The owner
can Close open links in the Share sheet, which moves the note to new keys
with everyone in it. Your other devices add
themselves to the note base when they next come online; until then their
edits wait in the notebook and are copied over. A tapped invite asks before it
joins (`Ask` in `src/ui/Devices.jsx`; so does every device link), and one for
a note you already have is refused (`onJoined`). In the Share sheet the owner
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

Settings > Connection. **Connect anywhere** sends the locked data through the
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
real UI in Electron with an offscreen window and real key events, in eight
parts, each its own launch with a throwaway data folder: `notes` (the list
beside the note, search, pins, tags, trash, Today's note, New from template, Version history, Focus mode, the list's right-click menu and picking several), `links` (`[[`, the link button and Linked from, hiding and showing with the eye buttons, Mentioned in, Outline, Ctrl+O and Ctrl+N, Ctrl+F and Ctrl+H),
`files` (import, a picture, Share as Markdown, export, with the file dialogs
answered by `desktop/smoke/common.js`), `devices` (Link another's code,
linking asks first, the recovery phrase), `computer` (Keep syncing, Start at login, Connect anywhere), `share`
(sharing a note, both invite links, cancelling them, People, a bad link refused, a tapped
link asks first), `first`
(the first-run welcome, tour and name, and the tour again from About),
`saving` (saves and buttons that fail, quitting meanwhile, what is too big) and
`vaults` (a new vault, its own notes, name and theme, switching back, Move to vault, a `Vault:` link, deleting and restoring a vault). The
other parts start past first run. `--part
notes,links` runs some. It skips on Linux without a display.

Installers land in `desktop/dist/`. `scripts/stage-desktop.js` gathers the
Bare runtime, the worklet bundle with the target's addons, the UI and the
licences into `desktop/build/resources`, which electron-builder copies into
the app. Each build runs `scripts/smoke-packaged.js` against the packaged app
(hidden window, throwaway data: makes a note and checks the worklet has it).
`desktop/build/afterPack.js` sets in the Electron program itself that it does
not start as plain Node or with a debugger.

- `npm run dist:linux`: AppImage and deb, built here.
- `npm run dist:windows`: NSIS installer, built here with Wine. Unsigned and
  not started here.
On desktop, Settings > This computer has Keep syncing when the window is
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

## Releasing

`./scripts/release.sh` on main, ported from PearOffice's (the suite's steps in
`/home/tim/peerloomllc/RELEASE-PIPELINE.md`, checked by
`../check-release-pipeline.sh pearnote`; settings in `scripts/app.conf`,
secrets in `scripts/.env`, helpers from `../peerloom-release`). The first
release is the version in `package.json` (1.0.0); later ones count up from
the latest `vX.Y.Z` tag. `scripts/release/bump.js` sets the version in
`package.json`, `desktop/package.json`, both lock files and `app.json`
(Android `versionCode` = major * 1000000 + minor * 1000 + patch, iOS
`buildNumber` + 1). `scripts/build-android-release.sh` builds the arm64 APK
and app bundle into `dist/android/` and refuses one not signed with the
PearNote key. The App Store step needs `ASC_APP_ID` in `scripts/.env` (app
6847651915, "PearNote: Private Notes"). `scripts/ios-appstore.sh` builds on the
Mac Mini, exports with the "PearNote App Store" profile installed there, stops
if Associated Domains is missing, has Apple check the IPA and uploads it
(`SKIP_UPLOAD=1` stops before the upload).
`--check-versions` shows what each place has published; `--help` lists the
flags.

## Store screenshots and text

Store screenshot mode (`src/ui/screenshot.js`) runs the UI on made-up notes
with a frozen clock and the light theme, opening one of six scenes. The
phone shell turns it on when its documents folder holds `screenshot-scene`
(only the capture scripts write it; no worklet starts). The garden plan
picture is drawn from `design/screenshots/garden-plan.svg`.

- `scripts/android-screenshots.sh [serial]`: debug build on an emulator
  (Pixel_8a), demo status bar, `metadata/android/screenshots/<avd>/light/`
  plus 2:1 copies for Play in `<avd>_Play/`.
- `scripts/ios-screenshots.sh`: `scripts/ios-sim.sh` then each scene on the
  PearCare-iOS27 Simulator (iPhone 17 Pro Max) into
  `metadata/ios/screenshots/iPhone-17-Pro-Max/`. Erase the Simulator after
  (rule 20).
- `node scripts/desktop-screenshots.js [scenes]`: the desktop app at
  1440 x 900 (scenes 2, 3 and 5 by default) into
  `metadata/desktop/screenshots/`; a window opens while it runs.
- `node scripts/feature-graphic.mjs`: Play's 1024 x 500 banner from the
  first Android scene.

Store text: `metadata/listing-play.md`, `metadata/listing-appstore.md`,
`metadata/ios/app-info/` and `metadata/ios/version/default/` (the release
script uploads these two) and `metadata/ios/review_notes.txt`. Zapstore's
pictures are `metadata/zapstore/*.webp`, 720 wide, from the Android scenes.

## Branch strategy

Feature branches, merged through a GitHub PR.
