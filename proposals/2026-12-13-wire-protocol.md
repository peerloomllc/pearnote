# Wire protocol - PearNote v1

**Status**: open questions answered by Tim 2026-12-13 (see the end). Approval per Constitution §3 = Tim
merges this proposal. No code and no peers exist, so v1 is the
forward-compat floor.

**Goal**: Define how PearNote stores notes, keeps them on all of one person's
devices, shares one note with someone and backs everything up to a blind
seeder, so that each later slice in `PLAN.md` adds code without changing the
data.

**Tier**: T3. New protocol, device pairing, key management (recovery phrase
identity), invites and removal. Built on `@peerloom/core` and
`@peerloom/device-link`.

**Inputs**: `PLAN.md` (version 1 list settled by Tim 2026-12-13). Proven
shapes reused: PearOffice's Yjs document storage, invites, removal by moving
to fresh keys, picture cores and phrase recovery
(`pearoffice/proposals/2026-10-03-wire-protocol.md`,
`2026-10-06-document-images.md`, `2026-10-07-phrase-recovers-files.md`,
`2026-10-05-shared-compaction.md`); PearCare's device-link group fan-out
(`pearcare/proposals/2026-11-28-wire-protocol.md` §3a); PearList's blind
relay.

---

## The design in brief

Three kinds of base, each its own encrypted Autobase:

1. **Personal base** (device-link). One per person, only on their own
   devices. Holds the identity roster and settings that follow the person.
2. **Notebook base**. One per person, only on their own devices. Holds every
   private note, tags, pins and trash.
3. **Note base**. One per shared note. Created when a person shares a note;
   the note moves out of the notebook into it. Members are the owner's
   devices and the people it is shared with, as editors or viewers.

A person who never links a device or shares a note has a personal base and a
notebook base on one device, and nothing is announced to anyone else.

Why one notebook for all private notes: notes are many and small. A base per
note (PearOffice's file model) would mean hundreds of Autobases to open,
replicate and announce. Only a note that is shared needs its own keys,
because the keys are what decide who can read it.

---

## Scope

In scope:
- The three base kinds: creation, encryption, finding and joining.
- Note content as Yjs documents, and the Hyperbee keys and apply rules of the
  notebook and note bases.
- Tags, pins, trash, links between notes, pictures.
- Own-device linking, removal of a device, phrase recovery.
- Sharing one note: invite link, roles, removing someone.
- Seeder and relay at the level the data needs.

Out of scope for v1 (`PLAN.md`):
- Sharing a whole notebook or a tag.
- Live cursors and presence.
- Attachments other than pictures.
- Keeping a Markdown folder on disk in step with the app. Export and import
  are one-off file operations and need nothing here.

---

## Compat

No prior peers. Every op and view value carries `v: 1`. New optional fields
and new row families are free within v1. A new required field or a change to
an apply rule bumps to `v: 2`, with old rows translated in the apply step.
Changing base or encryption keys is a move to new bases (§9), not a version
bump. A device that sees an op with a higher `v` than it knows skips it and
the app says "Update PearNote to see everything".

---

## Design

### 1. Identity and keys

- `@peerloom/device-link` gives each person a recovery-phrase identity
  (Ed25519), the same on all their devices, created silently at first open.
  Setup never shows the phrase; Settings does.
- Each device also has core's per-device writer key in every base it writes
  to, the "coexist" shape PearList, PearPetal and PearCare use.
- Ops that change membership or roles carry `sig`, a signature by the acting
  person's identity key. `apply` checks it and checks that the appending
  writer maps to that identity through a `device/` row.
- From the identity seed, with keyed BLAKE2b and one purpose string each
  (PearOffice's recovery scheme):
  - `ownTopic = H("pearnote/own-devices/1", seed)`, the topic own devices
    meet on to find each other after a restore (§8);
  - `keyringKey = H("pearnote/keyring/1", seed)`, which encrypts the keyring
    kept on seeders (§8).

Each notebook and note base has, random 32 bytes each, minted by the
creating device:

| Key | Who holds it | Purpose |
| --- | --- | --- |
| `baseId` | members, seeder | Stable id across moves. Not secret. |
| `topicKey` | members | `topic = blake2b("pearnote/topic/v1" + topicKey)` on Hyperswarm |
| `bootstrap` | members, seeder | Autobase bootstrap key |
| `encryptionKey` | members only | Autobase `encryptionKey` |

The seeder never gets `encryptionKey` or `topicKey`, so it cannot read a note
or tell where members meet.

### 2. Note content

One `Y.Doc` per note, holding a TipTap document (`Y.XmlFragment` named
`body`) built from PearOffice's document schema, cut down to what notes use:

- headings, paragraphs, bold, italic, strike, inline code, code blocks,
  quotes, bullet and numbered lists, checklists, links, horizontal rule;
- `image` nodes (§6);
- `noteLink` inline nodes (§5).

Colours, fonts, page layout, columns, comments, chips and dropdowns are left
out. A paste or import that brings them drops them, as PearOffice's tidy step
already does.

The title is the first line's text. It is computed, never stored separately,
so two devices editing the first line cannot leave title and text out of step.
A note renamed by the person has its own title instead
(`proposals/2026-12-18-note-titles.md`).

A note's Yjs updates are kept in the base the note lives in: the notebook,
or its own note base once shared. Loading a note reads its `y/` rows in any
order (Yjs updates commute and may repeat). Each device keeps a local
snapshot per note (state plus the view length it covers) that is never
synced, as PearOffice does.

**Bad updates**: an update is applied to a scratch copy first; if that
throws, it is skipped and logged. Every device runs the same check on the
same bytes, so every device skips the same updates.

### 3. The notebook base

A core group, created at first open. Writers are the person's own devices
only. Own devices are admitted through device-link's `groupPlugin` (§7).

**Ops** (Autobase entries, JSON, every one with `v: 1`):

| Op | Fields | Effect in `apply` |
| --- | --- | --- |
| `y` | `note, data` (base64 Yjs update) | `put y/<note>/<writerKey>/<seq>` |
| `note` | `note, created` | `put note/<note>` once; a second `note` op for the same id is skipped |
| `pin` | `note, on` | `put pin/<note>` |
| `trash` | `note, at` or `null` | `put trash/<note>`; `null` restores |
| `purge` | `note` | delete `note/`, `pin/`, `trash/`, `tagged/<note>/*` and `y/<note>/*` from the view |
| `tag` | `tag, name, colour` or `deleted` | `put tag/<tag>` |
| `tagged` | `note, tag, on` | `put tagged/<note>/<tag>` |
| `shared` | `note, baseId, topicKey, bootstrap, encryptionKey, role` | `put shared/<note>`; see §9 |
| `device` | `writerKey, identity, sig` | `put device/<writerKey>` |
| `seeder` | `seederKey, sig` | `put seeder/<seederKey>` |
| `move` | `newBase, sealed, sig` | `put moved`, revoke every writer (§7) |
| `addWriter`, `revokeWriter` | as in core | only for writer keys signed by this identity |

`apply` never reads the clock. `created` and `at` are the writer's clock,
used only for sorting and the 30-day trash.

**View keys** (Hyperbee, utf-8 keys, JSON values):

```
notebook                    { baseId, owner: identity, v }
note/<note>                 { created, v }
y/<note>/<writerKey>/<seq>  { data }
pin/<note>                  { on }
trash/<note>                { at }
tag/<tag>                   { name, colour, deleted? }
tagged/<note>/<tag>         { on }
shared/<note>               { baseId, topicKey, bootstrap, encryptionKey, role }
device/<writerKey>          { identity, sig }
seeder/<seederKey>          { addedBy, sig }
moved                       { newBase, sealed, sig }
```

- Note and tag ids are random 16 bytes, hex.
- Pins, trash and tags are last-writer-wins by Autobase order: two devices
  that change the same row apart end with the same value everywhere.
- One row per note and tag pair (`tagged/`), so tags added on two devices
  apart both stay. Same-name tags made apart are shown as one (PearOffice's
  rule).
- **Trash**: a trashed note is hidden from the list. After 30 days by the
  device's clock, any own device appends `purge`. Purge removes the note from
  the view; its bytes stay in the Autobase cores until the next tidy-up move
  (§7), which copies only what the view still holds. The app says "deleted
  notes are fully removed the next time your notebook is tidied up".
- Notes the person was invited to are `shared/` rows too (role `editor` or
  `viewer`), so they appear on all the person's devices and in the keyring.

### 4. The note base (a shared note)

A core group per shared note, the same shape as a PearOffice file:

**Ops**: `y { data }`, `member { identity, role, name, sig }`,
`device { writerKey, identity, sig }`,
`invite { inviteId, role, secretHash, expiresAt, sig }`,
`inviteUse { inviteId, identity, writerKey, name }`,
`role { identity, role, sig }`, `seeder { seederKey, sig }`,
`move { newBase, sealed, sig }`, `left { identity, sig }`,
`addWriter`, `revokeWriter`.

**View keys**:

```
note                      { baseId, noteId, owner: identity, v }
member/<identity>         { role: owner|editor|viewer, name, addedBy, sig }
device/<writerKey>        { identity, sig }
invite/<inviteId>         { role, secretHash, expiresAt, sig }
invite-used/<inviteId>    { identity, writerKey }
y/<writerKey>/<seq>       { data }
seeder/<seederKey>        { addedBy, sig }
moved                     { newBase, sealed, sig }
```

Rules, as PearOffice's (`pearoffice/proposals/2026-10-03-wire-protocol.md`
§4): only the owner appends `member`, `invite` and `role`; owner and editor
devices append `y`; viewers hold the keys and replicate but are never
writers. Anything failing a check is skipped, the same on every device.

Pins, tags and trash for a shared note stay in each person's own notebook,
keyed by the note's `noteId`. They are personal: my tags on a note shared
with you are not yours.

### 5. Links between notes

A link is an inline `noteLink` node with `noteId` and nothing else. The text
shown is the target note's current title, looked up on the device that shows
it, so renaming a note updates every link to it, and no title is copied into
another note's data.

- Typing `[[` opens a picker of the person's notes; picking one inserts the
  node.
- **Backlinks** ("linked from") are computed on each device by scanning the
  notes it holds. Never stored, never synced.
- A link whose target this device cannot open (a private note of someone
  else, a deleted note, a note not yet synced) shows as "Note not available"
  and opens nothing. This answers the open question in `PLAN.md`: a shared
  note keeps its links to private notes, and the other person learns only
  that a link exists, not the title.
- Markdown export writes `[[Title]]`; import turns `[[Title]]` into a link
  when a note with that exact title exists, and leaves the text otherwise.

### 6. Pictures

PearOffice's design (`pearoffice/proposals/2026-10-06-document-images.md`),
per base instead of per file:

- Each writer device has a Hyperblobs picture core per base it writes
  pictures to, encrypted with
  `H("pearnote/pictures/1", encryptionKey)`.
- An `image` node holds `src: <coreKey>:<blobId>`, `hash`, `mime`,
  `width`, `height` and `alt` (`mime` added while building slice 3: the
  type the picture was stored as, for showing and exporting it). The note
  holds no picture bytes.
- Pictures are shrunk before they are stored (PearOffice's limits).
- Every member fetches every picture its notes reference. Seeders are given
  the picture cores with the base (§10).
- Sharing a note copies the pictures it uses into the new note base's
  picture cores, so the other person never gets a key to the notebook's.
- A move (removing a device, amendment below) stores each picture again in
  the moving device's picture core for the new base and points the nodes
  there; a staying device that follows later does the same for pictures
  the copy missed. A removed device keeps the old cores and cannot read
  the new ones.

### 7. Own devices

**Linking**: device-link's pair link, shown as a QR on one of the person's
devices and scanned by the other. Short-lived (10 minutes) and single use, as
in PearCare §3a:

```
pearnote://pair?topic={hex}&handshake={hex}&identity={hex}&expires={ms}
```

Amended 2026-12-30: the link carries `&v=2`. The showing device asks before it
hands anything over, and both devices show the same six digits (device-link's
`confirmLink`). A link or a device without it is refused.

During the handshake `collectGroups` hands the new device the notebook's keys
and `seedGroups` opens it. The new device appends its `device` op; an
existing device appends `addWriter` for it. Every `shared/` row is then on
the new device through the notebook, and it joins those note bases too: as a
writer (owner or editor role) through the same `device` + `addWriter` pair,
signed by the shared identity, or as a reader (viewer role).

A computer is linked the same way. Desktop is one more own device.

**Removing a device**: the removed device still holds the notebook key, so
another device moves the notebook to fresh keys (§9) and seals the new keys
to the identity. The removed device is told through device-link's roster and
signs itself out. Note bases the person owns are moved too. A removed device
keeps what it already had.

**Tidy-up**: the notebook grows with every keystroke ever saved. An own
device moves it to a fresh base holding only the current state when it
passes a size threshold, the same as PearOffice's compaction
(`pearoffice/proposals/2026-10-05-shared-compaction.md`), including the
carry-over of offline edits. Purged notes are left behind.

### 8. Recovery

Someone who loses every device gets their notes back with their 12 words
from either:

1. **Any of their own devices that is online.** The restored device derives
   `ownTopic`, joins it and sends a hello signed by the identity. Another own
   device that checks the signature replies with the notebook keys, and the
   restored device is admitted as in §7.
2. **Their seeder.** Every own device keeps a **keyring** on each paired
   seeder: the notebook's keys and the seeders' keys, encrypted with
   `keyringKey`, at most 1 MB, updated at most once a minute
   (PearOffice's `keyringSync`). Shared notes ride in the notebook's
   `shared/` rows, so they need no entry of their own.

Without a linked device or a seeder, the phrase restores only the identity.
The app says so where it shows the phrase. A leaked phrase gives the holder
every note, the same tradeoff PearOffice accepted.

### 9. Sharing one note

**Moving a note out of the notebook**. When the person shares a note:

1. Their device creates a note base with a new `baseId`, `topicKey`,
   `bootstrap` and `encryptionKey`. Its first entries: the owner's `member`
   row, every own device's `device` row and `addWriter`, one `y` op with the
   note's full current state (`Y.encodeStateAsUpdate`) and the picture copies
   (§6).
2. It appends `shared { note, baseId, ..., role: 'owner' }` to the
   notebook. From then on every own device reads and writes that note in the
   note base, and new `y` ops for that note in the notebook are ignored.
3. The note's old updates stay in the notebook until the next tidy-up.

An own device that edited the note offline in the notebook after step 2
replays those edits into the note base when it sees the `shared/` row, as
PearOffice devices do when they follow a move.

**Invite**: owner only, single use, 24 hours, role editor or viewer. The link
does not contain `encryptionKey`; it is handed over inside an encrypted
connection after the invite checks out (PearOffice §5):

```
https://peerloomllc.com/note/join#b={baseId}&t={topicKey}&i={inviteId}&k={secret}&o={ownerIdentity}&v=1
pearnote://join#...   (same fields)
```

The fields ride in the `#fragment`, so a browser that opens the link never
sends them to peerloomllc.com. The joiner meets members on the topic, opens a
Protomux channel `pearnote/join/1` and sends
`hello { inviteId, secret, identity, writerKey, name }`. Any member device
online checks the invite exists, is signed by the owner, is unused, matches
the secret and has not expired by its clock, then sends
`welcome { bootstrap, encryptionKey, noteId, role }`. A writer appends
`inviteUse`, which spends the invite everywhere. The joiner writes
`shared { ..., role }` to its own notebook.

As in PearOffice, two devices could check the same invite before either
`inviteUse` lands, so a leaked link used twice in that window can let two
people in. The owner sees both and can remove one.

**Changing a role**: editor to viewer revokes their writers and they keep
reading. Viewer to editor adds their devices as writers.

**Removing someone**: a move to fresh keys, as PearOffice §7. The owner's
device makes a new note base holding the current state, the remaining members
and their devices, then appends to the old base
`move { newBase: { topicKey, bootstrap }, sealed: { <identity>: crypto_box_seal(encryptionKey + topicKey, identityX25519) } }`,
one sealed entry per remaining person, and revokes every writer. Remaining
devices open their entry, follow and update their `shared/` row. The removed
person keeps what they had and nothing after.

**Leaving**: a member appends `left`, drops the `shared/` row from their
notebook and closes the base. An owner cannot leave a note others are in;
they remove the others or stop sharing.

**Stop sharing**: the owner removes everyone, and the note can stay in its
own base as a private note (the owner's devices are its only members).
Moving it back into the notebook is not needed.

### 10. Seeder and relay

**Seeder**: PeerLoom Seeder, opt-in, off by default. Paired once by QR from
Settings, then it follows every base the person is in: the notebook, every
note base and their picture cores. It receives `baseId`, `bootstrap` and core
keys, never `encryptionKey` or `topicKey`. The notebook's `seeder/` rows
carry it to every own device. In a note base, any member may add their own
seeder. A move tells the seeder the old base moved, and it drops the old
cores a week later.

**Relay**: PearList's blind relay. Direct connection first, the relay only
after hole-punching fails. "Connect anywhere" switch, device-local, on by
default. The relay sees encrypted traffic only.

### 11. Search

Each device builds its own search index from the notes it holds and keeps it
in its local store. It is never synced and never given to a seeder.

---

## Verify

`npm run verify` (to be set up in slice 1) runs, over a local DHT testnet
with real engines:

- Notebook: create, edit, pin, tag, trash, restore, purge; two own devices
  editing the same note apart converge; tags added apart both stay.
- Bad Yjs update skipped the same way on every device.
- Linking: a second device gets every note, shared notes included; a removed
  device cannot read anything written after the move.
- Recovery: a restored device finds its notebook from an online own device,
  and from a seeder alone with every device offline.
- Sharing: invite single use, expiry, viewer cannot write, forged and
  replayed ops skipped, a removed member cannot open the new base, an offline
  editor's edits carried across a move.
- Links: a link to a note the device cannot open shows "Note not available";
  renaming updates every link.
- Pictures: a shared note's pictures open for the other person; they get no
  notebook picture key.
- Seeder: holds nothing readable; a member catches up from it alone.

Then each slice is checked on an emulator and the iOS Simulator, and two-peer
sharing on an emulator plus the TCL (suite rules 15 and 24).

## Rollback

No peers exist. Before release, any part can change freely. After release, a
fix that changes keys or apply rules ships as `v: 2` rows or a move to new
bases, and old devices are told to update. A bad release is rolled back by
store and GitHub release as for the other apps; data written by the new
version that the old one cannot read is skipped, not lost.

## Open questions

Answered by Tim 2026-12-13:

1. **Editor code**: copy PearOffice's editor into PearNote for v1 (a smaller
   schema). Extract a shared package once both are stable.
2. **Tidy-up**: the same size limit as PearOffice, run by whichever own
   device is open and on Wi-Fi or is a computer.
3. **Trash**: 30 days.
4. **A shared note whose owner leaves for good**: editors keep editing, and
   nobody can change its members until the owner restores their phrase
   (PearOffice's rule). Fine for v1.

## Amendment 2026-12-13: removing a device and restoring

Found while building slice 2: every own device holds the recovery phrase, so a
lost or stolen device holds it too. Sealing a move's keys to the identity
(§7) and handing keys to anyone who proves the identity (§8.1) would let that
device straight back in. Tim chose, 2026-12-13: lock the notebook to the
devices that stay, and make restoring from the phrase need a tap on another
own device. This replaces the parts of §3, §7 and §8 below.

**Admission (§3).** The notebook keys reach a device only through the pair
channel (linking) or a sealed `move` entry. Writers are admitted by core's
pair hello, as in PearList. The `device` op and the identity check on
`addWriter` are dropped.

**Removing a device (§7).** The device that removes:

1. calls device-link's `removeDevice(writerKey, { move: true })`, which
   revokes the device on the personal base and moves that base;
2. creates a new notebook base and copies the current state into it: one
   `note` op and one `y` op (the note's merged Yjs state) per note, then its
   `pin`, `trash`, `tag` and `tagged` rows;
3. appends to the old notebook
   `move { newBase: { groupId, groupKey, bootstrap }, sealed: { <appPubkey>: base64(crypto_box_seal(encryptionKey, x25519(appPubkey))) }, at, copied }`,
   one entry per device that stays, keyed by its core identity key (the
   roster's `appPubkey`), and no entries when no other device stays;
4. opens the new notebook.

`apply` puts `moved` the first time and skips any later `move`. A device
that sees `moved` opens its entry, joins the new base and switches to it.
Before switching it carries over what it wrote that the copy missed: for each
note, the Yjs update between the new base's state and its old one, and notes
the new base does not have. Pins, trash and tags are carried where the old
base differs from the new one as copied and the new one has not changed them
since: `move` carries `copied`, the new base's view version right after the
copy (optional; added 2026-12-14), and the follower compares against a
checkout at that version. A note purged in the old base is not brought back.
The removed device gets no entry and keeps what it already had.

**Restoring from the phrase (§8.1).** The restoring device derives
`ownTopic = blake2b("pearnote/own-devices/1", key = blake2b(phrase))`
(the phrase is too long to be a BLAKE2b key itself) and joins it.
Every own device listens on it while PearNote is open. They speak
`pearnote/restore/1`:

- restoring device: `ask { identity }`
- own device: `challenge { nonce }`
- restoring device: `proof { sig }` (the identity key signs the nonce)
- own device: checks the signature against its own identity, then shows
  "A device with your 12 words wants your notes" with Allow and Don't allow.
  On Allow it starts pairing and sends `link { url }`, a normal pair link
  (§7). On Don't allow it sends `no`.

Amended 2026-12-30: `challenge` carries `v: 2`, and `sig` is over
`blake2b("pearnote/restore/2" || nonce || the connection's handshake hash)`.
The link sent after Allow links without a second question, and the restoring
device takes it only when its identity is the one of the words. An answer
without `v` counts as a device that needs an update.

The restoring device consumes the link and is linked as in §7. A stolen
device that asks is refused unless someone taps Allow on a device they hold.
With no own device online, the phrase restores only the identity; the seeder
keyring (§8.2) is still the other way back and waits for slice 5.

## Amendment 2026-12-13: sharing one note, as built

Found while planning slice 5: parts of §1, §4 and §9 cannot be built as
written, and PearOffice already runs a working version of the same model
(`pearoffice/src/worklet/membership.js`, `join.js`). Sharing follows
PearOffice's shapes. This replaces the parts of §1, §4 and §9 below.

**Identity.** Every `identity` in a note base is the person's device-link
identity (the phrase key), the same on all their devices. Signed ops carry a
signed object with a `purpose` (`pearnote/<op>/v1`) and the `baseId`, so a
signature from one base cannot be replayed in another.

**Keys and topic (§1).** `baseId` is core's group id and `topicKey` is core's
group key. The topic is core's `blake2b(groupKey)`, not
`blake2b("pearnote/topic/v1" + topicKey)`. This holds for the notebook too,
which already works this way.

**Note base ops (§4).** Added: `noteBase { noteId, owner }`, the founding op
(only the first counts), and `admit { device }`, by which a writer adds the
writer key of another device of a member (the device's proof is signed by the
member's identity). `invite` publishes `invitePub`, a public key derived from
the invite secret, in place of `secretHash`; the secret never goes over the
wire.

**Handshake (§9).** On `pearnote/join/1`, after meeting a member on the topic:

- joiner: `request { inviteId, identity, name, proof }` (`proof` signed with
  the invite secret)
- member: checks the invite is the owner's, unused, unexpired and matches the
  proof, then `welcome { bootstrap, encryptionKey, noteId, role }`, or
  `reject { reason }`
- joiner opens the base, then sends `claim { claim, device }` until a writer
  appends `inviteUse { claim, device }`, which spends the invite and adds the
  joiner's device.

`hello` carried a `writerKey` the joiner cannot have before it opens the
base, so it is replaced by this. Invites last 24 hours; a join that finds
nobody stops after 25 hours.

**Own devices (§9 step 1).** The sharing device writes its own `device` row.
The person's other devices are added when they next come online: each sees
the `shared/` row, sends its device proof, and any writer appends `admit`.
Until then they read the note but their edits wait.

**Offline edits.** Reading a shared note merges the note base with any
notebook updates for that note, and any own device writes the difference
into the note base once it can. The result is the same as replaying.

**Joiner's notebook.** The joiner appends both `note { note, created }` and
`shared { ..., role }`, so pins, tags and trash work as for any note.

**Limits.** A note over the notebook's 4 MB update limit cannot be shared
yet. `https://peerloomllc.com/note/join` links do not open the app until app
links are set up; people paste or scan them.

**Known gap.** A device proof is signed by the phrase identity, so a removed
or stolen own device could still get itself admitted to a note base it knows.
Removing a device must therefore also move every note base the person owns
to new keys (§9 removal), done in step 2 of slice 5.

## Amendment 2026-12-13: people on a shared note, as built

Slice 5 step 2. This replaces the parts of §9 (changing a role, removing
someone, leaving, stop sharing) and closes the known gap above for notes the
person owns.

**Note base ops.** Each is signed and carries `purpose` and `baseId`:

- `role { role: { identity, role, v, by } }`: owner only, appended by an
  owner device. `v` is one more than the member row's, so an old change
  cannot be appended again. Editor adds the person's devices as writers,
  viewer removes them.
- `left { left: { identity, v, via } }`: signed by the person leaving, any
  owner or editor device may append it, so a viewer (who cannot write)
  sends it on `pearnote/join/1` as `{ t: 'left', left }`. `v` and `via`
  must match the member row, so it cannot be replayed after they are
  invited back. Removes the member row and their devices. The owner
  cannot leave.
- `move { move: { sealed, by } }`: owner only. `sealed` maps each other
  person who stays (by identity) to `crypto_box_seal({ groupId, groupKey,
  encryptionKey, bootstrap })`. Never to the owner's own identity: a
  removed device of the owner holds it too. Once `moved` is in the view,
  apply skips every later op in that base.

**Removing someone and stop sharing.** The owner's device founds a new note
base (founding ops, a `member` row for each person who stays, one `y` with
the note's full state), appends `move` to the old one, and writes a new
`shared/` row with the new keys to its notebook. The owner's other devices
follow that row and are admitted with `admit` as before. Stop sharing is the
same move with nobody else kept.

**Following.** A device that sees `moved` in a note owned by someone else
opens its entry and rewrites its `shared/` row to the new base, keeping its
role. No entry: the row's role becomes `removed` (a new allowed value), the
note stays readable from the frozen old base and cannot be edited. Each
device keeps its own edits in its local copy of the note, so an edit that
reaches the old base as it moves is carried to the new one when the device
can write there (the same replay as in "sharing one note, as built").

**Role in the notebook.** A device that sees its member row's role differ
from its `shared/` row's rewrites the row, so all the person's devices show
the note as editable or read-only.

**Leaving.** The device appends (or sends) `left`, then `purge`s the note
from its notebook. `purge` now also deletes `shared/<note>`. The note base is
closed on that device.

**Removing a device.** After the notebook moves, every note the person owns
moves too, keeping all its members. The removed device has no notebook key
and no sealed entry, so it cannot find the new bases.

**Still open.** Notes the person was invited to are moved by their owner on
request since 2026-12-14 (`proposals/2026-12-14-removed-device-shared-notes.md`,
the `rekey` op). A viewer who leaves with no
writer online keeps the note base open and sends `left` again from
`note:list` until a writer has appended it (localDb `left:pending:<baseId>`,
given up after 30 days), then closes it.

## Amendment 2026-12-14: pictures and links in shared notes, as built

Slice 5 step 3. No new ops or rows.

**Pictures (§6).** A picture added to a shared note goes in the adding
device's picture core for the note base, encrypted with the key derived from
the note base's `encryptionKey`. Sharing a note, moving a note base and the
replay of an own device's offline edits each store pictures again under the
note base and point the nodes there, so a reference in a note base never
needs a notebook key. A notebook move leaves a shared note's pictures alone.

**Links to private notes (§5).** As written: the other person sees "Note not
available". Nothing changed.

**App links.** `https://peerloomllc.com/note/join#...` opens the app on
Android (an App Link, listed in the website's `assetlinks.json`) and iOS (a
Universal Link, in its `apple-app-site-association`). Without the app, the
page forwards to `pearnote://join#...` with the same fragment, which the
browser never sends to the website. This replaces the last sentence of
"Limits" in "sharing one note, as built".

## Amendment 2026-12-14: seeder and relay, as built

Slice 5 step 4. The keyring (§8.2) and restoring from a seeder are not built
yet; until then the phrase still restores only from an own device.

**Relay (§10).** As written, ported from PearCare. Menu > Connection >
Connect anywhere, on by default and kept on the device only. (PR #24.)

**Seeder rows.** Neither row is signed: only writers can append, and a
seeder row grants nothing, so a signature would add no check.

- Notebook: `seeder { seederKey, on }`. On puts `seeder/<seederKey> { on }`,
  off deletes it.
- Note base: `seeder { seederKey, on }` from an owner or editor device. On
  puts `seeder/<seederKey> { addedBy: identity }` if the row is missing; off
  deletes it only when `addedBy` is the same person.

**Which bases go to which seeders.** The notebook goes to the seeders in its
`seeder/` rows, so pairing on one device backs up all of them. A shared
note's base goes to those plus the seeders in its own `seeder/` rows, except
after it moved or this person was removed. Owner and editor devices list
their seeders on each note base. A viewer cannot write there, so its
seeders back the note up without the others knowing to fetch from them.
Each base's open picture cores go to the same seeders, with the base's key
as referrer. A notebook move copies the `seeder/` rows into the new base.

**Drops.** A device asks each seeder it paired to drop a base after the
7-day wait when it moves the notebook or a note, follows such a move, leaves
a note, or stops using that seeder (then every base it backed up).

## Amendment 2026-12-14: highlight

§2's note content gains one mark, `highlight` (TipTap's Highlight extension,
no colour attribute), stored in the note's Yjs document like bold or italic.
Markdown export writes it as `==text==` (Obsidian's syntax) and import and
paste read `==text==` back as a highlight. No PearNote build has been
released, so no device in use has the older schema; a dev build from before
this change would not know the mark. Approval = Tim merges the PR that adds
it.

## Amendment 2026-12-30: listed before the key

This replaces the handshake in "sharing one note, as built" (§9). Approved by
Tim on 2026-12-30.

On `pearnote/join/1`, after meeting a member on the topic:

- joiner: `request { inviteId, identity, proof, claim, device, here }`.
  `claim` and `device` are those of `inviteUse`. `here { baseId, inviteId,
  identity, node }` names the joiner's public key on the network, signed with
  its identity (`pearnote/join-here/v1`).
- a device of the owner: checks the invite and the request, and that `node` is
  the other end of the connection it came over. It appends
  `inviteUse { claim, device }`, and when its own copy of the note lists the
  person it answers `welcome { bootstrap, encryptionKey, noteId, role }`,
  otherwise `reject { reason }`. Someone listed already is answered again.
- joiner opens the base and is done when it lists them.

Editors' and viewers' devices do not answer a request with a claim. A base
with `moved` in its view rejects every request.

**Writer key.** `claim` names the joiner's writer key before it has the base:
the base's local data goes in the store under `invite:<inviteId>`.

**One invite, two devices.** Apply takes the first `inviteUse` of an invite and
skips a second. A device of the owner keeps whom it let in (localDb
`let-in:<baseId>:<inviteId>`). If the note later lists someone else for that
invite, it appends `member` and `admit` for its own.

**Older versions.** A joiner up to 1.1.4 sends no claim. For one release a
device of the owner then appends `member` for the identity in `proof` before
it answers (localDb `let-in-old:<baseId>:<inviteId>`), and the joiner's device
is added with `admit`. A member up to 1.1.4 answers before anything is
appended, so a joiner that got its key from one still sends
`claim { claim, device }` until a writer has appended it.

**Cancelling.** The owner ends every open link of a note by moving it (§9) with
all its members.

## Amendment 2026-12-30: own devices prove the key

This replaces "Writers are admitted by core's pair hello" in "removing a device
and restoring" (§3). Approved by Tim on 2026-12-30.

`K` is the encryption key of a base, the notebook or a vault, as 32 bytes, and
`h(parts) = blake2b-256(JSON.stringify(["pearnote/own/1", ...parts]), key = K)`.

Protomux channel `pearnote/own/1`, id `h(["channel", baseId])`. Both ends send
when it opens, and a device that cannot write yet again every 3 s:

`hello { writerKey, node, by, ask, mac }`

- `writerKey`: the sender's writer key in this base. `node`: its public key on
  the network. `by`: its core identity key (`appPubkey` in the device list).
  `ask`: true while it cannot write.
- `mac = hex(h(["hello", baseId, writerKey, node, by, ask]))`.

The other end checks `mac` and that `node` is the far end of the connection. It
remembers `by`. With `ask`, and when it can write itself, it appends
`addWriter { pubkey: writerKey }`, at most once in 30 s for a key.

A device opens the channel on every connection for each base it wants to write
in, and once per connection for its notebook, so that others learn it can send
the proof.

**Older versions.** Core's pair hello is answered with `addWriter` only while a
device in the list, other than this one, has not sent a `hello` that checks out.
Never on a note base.
