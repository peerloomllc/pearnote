# Removed devices and notes others shared with you

**Status**: Tim chose option A (2026-12-14). Approval = Tim merges this proposal.

**Tier**: T3 (key management, who gets a note's keys).

**Goal**: when you remove one of your devices, it stops getting new changes
to notes other people shared with you, as it already does for your notebook
and for notes you shared yourself (PR #21).

## The problem

The removed device holds your 12 words, so it holds your identity, the only
thing that names you inside someone else's note base. It also still holds
that note base's keys. So today it:

1. keeps reading every new edit to those notes, because it has their
   encryption key; and
2. can, as an editor, still write, and can ask another writer to `admit` a
   new writer key signed by your identity.

Only the note's owner can change its keys (a move, §9). Anything signed
"by you" could have been signed by the removed device too, so no rule inside
the note base can tell your phone from the stolen one. The fix needs the
owner to move the note and a way to hand you the new keys that the removed
device cannot open.

## Options

**A. Ask the owner to move the note (recommended).** When you remove a
device, your device that stays asks each note's owner to move it:

- a new note base op `rekey { identity, devices, at, sig }`, signed by your
  identity, with `devices` the core keys of your devices that stay (the
  same keys the notebook move seals to). An editor's device appends it; a
  viewer's sends it on `pearnote/join/1` for a writer to append, as `left`;
- the owner's device, the next time it is open, moves the note keeping
  everyone, and seals your entry to each listed device key instead of to
  your identity. Everyone else is sealed by identity as now;
- your devices look for their own device key in `sealed` as well as your
  identity.

Risk left: a removed device running modified code could send its own
`rekey` naming itself. The owner's device acts on the newest request per
person, so whichever arrives last wins. An unmodified PearNote on the
removed device never sends one. Nothing happens until the owner opens the
app, so the removed device keeps reading until then.

**B. Same as A, but the owner taps to confirm.** The owner sees "Someone in
this note removed a device. Move the note so it stops getting changes?"
before the move. Same leftover risk, plus the owner may not tap.

**C. Leave it, and say so.** Removing a device tells you it may still see
notes others shared with you until they remove and re-invite you. No code.

## As built

- `rekey` is not tied to one base (no `baseId` in the signed object): the
  owner's device carries each person's latest request into every new base
  it moves the note to, marked `carried`, so a later move (for example
  removing someone else) still seals that person's keys to their devices.
  Only the holder of the identity could sign one anyway.
- The view keeps `rekey/<identity> { rekey, pending }`. `pending` is false
  only for a copy an owner device carried while moving.
- Only the owner device that founded the current base answers, so two owner
  devices never move the note at once. If that device is gone, the request
  waits; the owner can still remove someone or stop sharing by hand.
- The person's device keeps the request in localDb
  (`rekey:pending:<noteId>`) and sends it every 5 s from `note:list` until
  the note has moved and the request sits in the new base as handled.

## Rollback

A and B add one op and an apply rule. Before release nothing is out there,
so rollback is reverting the PR. After release, builds without the change
skip `rekey`, and the note simply does not move.
