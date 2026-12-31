# PearNote - Decisions

Append-only, newest on top. Per Constitution §4. Started 2026-12-14; earlier
decisions are recorded here from the merged proposals.

## 2026-12-30 - The spelling lists are part of the app

Tier: T1 (Linux and Windows apps). Chosen by Tim 2026-12-30.
Choice: `scripts/spelling-lists.js` takes every language's list from the Electron release the app is built with, and `desktop/spellcheck.js` copies the person's into Electron's `Dictionaries` folder before Electron looks for it. The address Electron would fetch from is replaced by one that never answers.
Alternatives: naming Google on the privacy page or asking first - PearNote would still contact Google. Only the common languages - the others would lose their spelling check.
Consequence: a download is about 25 to 33 MB larger. After an Electron update the lists change with it; the smoke test part "spelling" fails when a language has none.

## 2026-12-30 - The phone's unlock, and no notes in the app switcher

Tier: T1. Plan and choices approved by Tim 2026-12-30.
Choice: "Lock PearNote" is off by default, for one phone, and uses the phone's own unlock, as in PearPetal and PearCare. The 12 words and the code under "Link another" ask for it with the lock on or off, because that code hands over the words too. A phone without a screen lock is not asked and cannot turn the lock on. If its screen lock is removed later, PearNote's lock turns itself off, so nobody is kept from their notes.
Computers: Touch ID on a Mac that has it, otherwise the explanation and its button (as in PearCal). No lock for the whole app there.
Screenshots: Android blocks them only while the words are shown, so people can still take one of a note.
App switcher: Android keeps no picture, but opened straight from PearNote it shows the running app, which is not paused. PearNote therefore covers itself and closes the words when its window loses the focus (Android 17 sends no other sign), so also behind the notifications and the phone's unlock, as on the iPhone. Not in split screen, where someone may read a note while typing in the other app. The share sheet pauses PearNote before the cover can show.
Shared files: Android does not say when another app has read the file, so its copy stays for an hour. iPhone's goes when the share sheet closes.

## 2026-12-30 - Own devices prove the key before they write in the notebook

Tier: T3 (who may write in a base). Proposal approved by Tim 2026-12-30. No new op or row, and the rules of apply are unchanged, so old and new versions build the same notebook.
Choice: a device that wants to write in the notebook or a vault sends a hash made with that base's encryption key over its writer key and its connection (`src/own.js`). A device that can write checks it and appends `addWriter`. Core's pair hello no longer adds anyone there (`mintAddWriter`).
Compat: 1.1.4 and older cannot send the proof. While a device in the list has not sent it, core's pair hello adds devices as before. Each device remembers who has (localDb `own:proved:`), so this ends by itself once all of a person's devices are updated.
Alternatives: a signature checked against the device list - a device restored from a seeder is not in it, and a new device only after some seconds. A mark in the device list saying who can prove the key - device-link keeps only the fields it knows.
Consequence: an old device that is never updated or removed keeps the old way in use.

## 2026-12-30 - Someone is listed in a shared note before they get its key

Tier: T3 (invites and keys). Proposal approved by Tim 2026-12-30. No new op or row; the join request has new fields, which older versions ignore.
Choice: a request to join carries the signed claim and device proof, and names the connection it goes out on, signed by the person who asks. A device of the owner appends `inviteUse`, checks that its own copy of the note lists the person, and then sends the key (`letIn` in `src/join.js`). Editors' and viewers' devices do not let people in any more. When two of the owner's devices used one invite while apart, the one whose person is missing adds them with `member` and `admit` (`listLetIn`). A note that moved answers nobody on its old links. The owner can cancel open links, which moves the note to new keys.
Limits: a newcomer waits until a device of the owner is online. All open links of a note are cancelled together. Older versions let people in as before until they are updated.
Compat: a request without a claim (1.1.4 and older) is answered for one release: the owner's device lists the person with `member` first (`letInOld`). After that release it is refused with what to update.
Alternatives: editors let people in too - the owner's devices would learn of them later. A new op to cancel one link - versions up to 1.1.4 would skip it for good.
Consequence: the joiner's local data goes under `invite:<inviteId>`, so its writer key is known before the note is open.

## 2026-12-30 - Linking a device asks first and shows the same number on both

Tier: T3 (the own-device link and the restore question). Proposal approved by Tim 2026-12-29.
Choice: device-link runs with `confirmLink: true` (0.5.1). The device with the notes asks "Link this device?" with the other device's model, both show the same six digits, and only a tap on Link hands anything over. Cancel closes the code for good. The link carries `v=2`. Restoring with the 12 words keeps its one question on the other device (Allow): that code links without asking again and is never shown. The restoring device signs the connection too, and takes a link only from the identity of its words.
Limits: both devices need this version to link or restore. A device or a link without it is refused with what to update. Devices that are linked already are not affected.
Consequence: `device:consumePairLink` waits for a person, up to the 10 minutes of the code. Without a connection it still gives up after 90 seconds. `LinkConfirm` is rendered in main.jsx, outside App, because the question can come on any screen.

## 2026-12-29 - A device with notes can be linked, and brings them along

Tier: T3. No new op, row or message, and the link and its handshake are unchanged.
Context: linking replaces the new device's notebook with the other device's, so only an empty device could be linked.
Choice: the new device opens the other notebook next to its own, copies what is missing there once it may write in it, switches to it, copies once more and then drops its own (`src/bring.js`). Vaults are not copied, only their keys are added. What was copied is kept in localDb (`bring:`), so it goes on after a restart without doubles. The question before linking says how many notes go along.
Limits: a device with a note it shares with someone, or with linked devices, has to show the code instead, because a shared note belongs to its owner's 12 words and the new device takes over the other device's. Restoring with the 12 words still needs a device without notes. Version history stays behind.
Alternatives: exporting and importing - loses pins, tags, vaults and the Trash, and nothing in the desktop app clears the data. Keeping two notebooks open for good - every screen would have to know about both.
Consequence: only the new device needs this version. Sharing, joining a shared note and removing a device are refused until the notes are added.

## 2026-12-29 - Typing for a note that moved follows it

Tier: T2. No new op, row or message.
Context: moving a note to another vault copies it there and takes it out of the old one. Typing from a device that was offline comes in under the old vault, where the note no longer is.
Choice: each device reads what is new in its vaults' logs, and adds typing of a note that left to that note where it is now, as an ordinary `y` op with the time it was typed (`src/lateEdits.js`). The first run reads everything, so typing from before this version comes back too. A note deleted for good stays deleted. One device with this version is enough for all of them.
Alternatives: a row saying where a note went - versions up to 1.1.4 would skip it for good. Keeping the note in both vaults for a while - it would show twice on those versions.
Consequence: two devices may add the same typing, which Yjs stores as one. How far each log was read is in localDb (`late:`).

## 2026-12-29 - A save is done when the worklet says so

Tier: T1. What is bigger than one `y` op holds is written as several (`src/yParts.js`), which every version reads.
Context: the page counted a save as done once it was sent.
Choice: the page keeps typing until the worklet has it, tries again, and meanwhile writes the notes to `unsaved.json` in PearNote's own folder, which the next start saves (`src/ui/unsaved.js`). Quitting on a computer waits for this. A full disk shuts the notes' store until the worklet starts again, so once there is room the shell starts a new one (`shell:restart`). A paste or imported file over 3 MB is refused, since such a note could not be shared or moved.
Alternatives: localStorage for the unsaved text - on Android it is part of Google's backup.
Consequence: `note:update` fails for a note that is not here, and the page then offers to save the text as a new note.

## 2026-12-29 - A link asks first, and an invite only adds a note

Tier: T2 for the invites, T1 for the rest. No new op, row or message.
Context: joining a note or linking a device is a choice to make each time, and the page needs only part of what the worklet offers.
Choice: an invite or device link asks in a pop-up before anything is sent. An invite for a note already here, in any vault, is refused unless the same person shared that note with you before (`onJoined` in `src/share.js`). The page has a content policy, web links open in the browser, and the page can only call the methods in `ALLOWED` (`app/index.tsx`, `desktop/main.js`). The shell shows the 12 words itself.
Alternatives: taking device links only while Link another is open - scanning with the phone's own camera would stop working.
Consequence: a new worklet method needs a prefix that is in `ALLOWED`. A device set up after you were removed from a note cannot open a new invite to it until you leave the old copy.

## 2026-12-28 - A folder is a tag with a `folder:` colour

Tier: T2. No new op or row (`proposals/2026-12-28-folders.md`).
Context: folders inside a vault, asked for in GitHub #106, with versions back to 1.0.0 still in use.
Choice: `folder:` plus the first 12 characters of the parent's id as a tag's colour; a note is in it by a `tagged` row (`src/folders.js`).
Alternatives: a `folder` op - devices on an old version would miss its rows for good, see the entry below.
Consequence: 1.1.4 and older show folders as grey tags. Deleting one there puts its notes in no folder.

## 2026-12-28 - No new op types; rows an old version skipped are added again

Tier: T2. Adds ops that already exist, so nothing new is stored or sent.
Context: a device whose version did not know an op yet (`vault`, `filed` and `settings` before 1.1.0, `word` before 1.1.3) never got its row, not even after updating, because Autobase applies each entry once. A vault made meanwhile stayed missing there.
Choice: once per base, a device reads the entries it already applied and appends those four ops again where the row is missing (`src/skipped.js`). From now on new data goes in an op every released version already stores as it is.
Alternatives: Autobase's `nukeTip` - tested, it does not go back that far. Sending the rows again from the other device - it cannot tell what is missing.
Consequence: a word that any device removed is not added again. Where versions were mixed, the signed length of the view stays at 0; syncing goes on.

## 2026-12-18 - A note's own title lives in its document
Tier: T2 (proposals/2026-12-18-note-titles.md, PRs #98 and #99)
Context: Tim asked to rename notes from the list's menu while the first line stays the default title.
Choice: `title` in a `Y.Map` named `meta` in the note's Y.Doc; no title means the first line.
Alternatives: editing the first line (changes the text); a row per note (another thing to carry on moves, and
everyone in a shared note would see different titles).
Consequence: old builds keep showing the first line. Renaming Today's note makes that button start a new one.

## 2026-12-18 - Spelling dictionaries: words in each vault's base, underlines drawn by PearNote
Tier: T2 (proposals/2026-12-18-spelling-dictionaries.md, PRs #94 and #95)
Context: Tim asked to add flagged words to one, some or all vaults' dictionaries, or ignore them in a note.
Choice: a `word` op and row in each vault's base, the notebook for all vaults and by note id for ignored
words. An editor plugin asks Electron about each word and draws the underlines.
Alternatives: Electron's custom dictionary (one for the whole app, also written to the system's on macOS
and Windows); the browser's underlines with listed words exempted (other words lost theirs).
Consequence: old builds skip the words; a word removed while a device was away from a move can come back.

## 2026-12-16 - Vaults: each vault its own base, keys in the notebook
Tier: T3 (proposals/2026-12-16-vaults.md, PR #69)
Context: Tim asked for Obsidian-style vaults: separate collections of notes, one open at a time.
Choice: the notebook is the first vault, Notes; each other vault is a notebook-shaped base whose
keys sit in the notebook's `vault/` rows (as `shared/` rows hold shared notes' keys), so linking,
the seeder keyring and restore carry them unchanged. Name and theme live in each vault's own base.
Removing a device moves every vault. Tags are per vault; deleting a vault trashes its notes.
Alternatives: a vault label on each note in one notebook (T2, simpler, but a whole vault could never
be shared).
Consequence: 1.0.0 builds see only Notes; a new build repairs vault keys after an old build's move.

## 2026-12-14 - Profiles: a name and picture in the notebook and in each shared note
Tier: T2 (proposals/2026-12-14-profiles.md, PR #39)
Context: shared notes listed people as "Someone you invited"; the sibling apps have a name and picture.
Choice: the profile is a `profile` row in the notebook (own devices, seeder); each shared note holds a
signed `profile` op per member with a version counter, and the picture (128 x 128 JPEG, 16 KB cap)
inside the base. Viewers hand theirs to a writer over `pearnote/join/1`, sent again on every new
channel until the note shows it. Everyone in a shared note sees it. Tim chose the recommended answers.
Alternatives: a per-device picture store (PearList), which loads only while that device is online.
Consequence: after a move each member's devices add their profile again in the new base.

## 2026-12-14 - New note is a centred "+" button
Tier: T0 (UI, PR #34)
Context: the New note button sat bottom right with a label.
Choice: Tim asked for a "+" only, centred at the bottom. DESIGN.md rule 2 updated.
Consequence: the button is found by its label "New note" (screen readers, smoke tests).

## 2026-12-14 - Restore from a seeder
Tier: T3 (proposals/2026-12-14-restore-from-seeder.md, PR #26)
Context: the 12 words could only bring notes back while another own device was online.
Choice: each device with a seeder keeps the notebook's keys there, sealed with
keys derived from the phrase. Removing a device wipes that keyring and turns it
off for good on this phrase, since every own device holds the words. A device
restored with no own device online can read but not write; "Edit here" copies
the notes into a fresh notebook.
Consequence: an old device that turns up later keeps its own copy and no longer
syncs with the copied notebook.

## 2026-12-14 - Removing a device: owners move notes shared with you
Tier: T3 (proposals/2026-12-14-removed-device-shared-notes.md, PR #23)
Context: a removed device kept getting changes to notes other people shared
with you, because only a note's owner can change its keys.
Choice: option A. Removing a device asks each owner to move the note to new
keys that the removed device cannot open.
Consequence: the removed device stops getting changes once each owner is online.

## 2026-12-13 - Wire protocol v1
Tier: T3 (proposals/2026-12-13-wire-protocol.md, PR #2, amendments since)
Context: first data format, no peers yet.
Choice: three kinds of base. A personal base (device-link) and one notebook
base per person hold every private note, tags, pins and trash; a shared note
moves into a note base of its own, since its keys decide who can read it.
Editor copied from PearOffice for v1; trash keeps notes 30 days; a shared note
whose owner leaves for good stays editable but nobody can change its members.
Alternatives: a base per note (PearOffice's file model), rejected as hundreds
of Autobases to open and announce; Markdown files on disk (Obsidian's model),
rejected because merging two devices' edits without a server is much harder,
so v1 offers Markdown export and import instead.
Consequence: later slices add code without changing the data.
