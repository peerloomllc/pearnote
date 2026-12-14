# Restore from a seeder (slice 5 step 4, part 3)

T3: what a seeder holds, and who can get a person's notes with the 12 words.
Fills in the wire protocol's §8.2 (the keyring), which the amendment
"removing a device and restoring" left for slice 5.

## Decisions (Tim, 2026-12-14)

1. **Seeder restore is off once a device is removed.** Every own device holds
   the 12 words, so a keyring that opens with the words alone would let a
   removed device back in. Removing a device wipes the keyring on the
   seeders and turns it off for good on this phrase.
2. **"Edit here" copies the notes.** A device restored from the seeder with
   no own device online can read but not write the notebook (only an own
   device online can let a new one write). A button copies every note into a fresh
   notebook on this device. An old device that turns up later keeps its own
   copy and no longer syncs with it.

## The keyring

Derived from the phrase with keyed BLAKE2b, one purpose string each, under
`pearnote/keyring/`: `root` (from the phrase), then `locator`, `sign`
(Ed25519 seed) and `box` (XChaCha20-Poly1305 key). The topic, signature and
claim come from the seeder's `keyringRecord.js`, copied as PearCal does.
This replaces the single `keyringKey` in §1.

Before sealing:

```
{ v: 1, notebook: { groupId, groupKey, encryptionKey, bootstrap, since }, off?: true }
```

`since` is when this notebook became the person's current one (set when a
device makes it or switches to it). Sealed versions are as in PearCal:
`{ locator, seq, nonce, ciphertext, signKey, sig }`, seq the writer's clock.

**Who writes it.** Every own device that has paired a seeder, when its
notebook changes and once a minute, at most once a minute. It first reads the
stored keyring and does not write when:

- the notebook's `keyring/off` row exists (decision 1), or
- the stored one names a different notebook with a later `since` (this
  device is an old one that did not follow an "Edit here" copy).

**Off.** `device:remove` appends `keyring { off: true }` to the new notebook
(a row the removed device can never read or write) and puts
`{ v: 1, off: true }` on each paired seeder, over the old keys. Notebook
moves copy the row. A removed device can still put back the old notebook's
keys, which it already had.

## Restoring

"Restore with 12 words" on a device with no notes:

1. As now, ask own devices on `ownTopic` for up to 110 s. Allow links the
   device as before, as a writer.
2. At the same time, look up the keyring topic and ask each seeder announcing
   it for the keyring. If one opens and is not off: make the 12 words this
   device's identity (device-link restarts on a fresh personal base), claim
   and pair each seeder that had it, then open the notebook read-only with
   its keys. The notes show read-only, with a banner: "Restored from your
   seeder. You can edit here as soon as PearNote is open on another of your
   devices. If you lost them, tap Edit here." Core's pair hello lets any
   device holding the notebook's keys write once a writer is online
   (amendment "removing a device and restoring"), so no tap is needed.
3. **Edit here** copies the notebook into a new one (as a notebook move
   does, without the `move` op, which this device cannot append), switches
   to it and writes the keyring with the new notebook and `since` = now.
   Shared notes come along in the `shared/` rows. Their note bases let this
   device write again once any member's device is online (the device proof,
   as for any new own device).

The seeder stays blind: it gets the sealed keyring, a claim signed with the
keyring's sign key and this device's key. Never the phrase, the box key or a
note's keys.

## Verify

- Unit: derive, seal and open; a different phrase cannot open it; off and
  `since` rules.
- Integration with the real seeder (`test/seeder.test.js`): a device pairs
  and writes the keyring; a new device with the 12 words and no own device
  online reads the notes from the seeder alone, taps Edit here, writes a
  note, and the keyring then names the new notebook. After a device removal
  the keyring is off and a restore finds nothing.
- Device: desktop and the TCL with a local seeder.

## Rollback

Unpair the seeder (Stop using). The keyring is one record per seeder at the
locator; nothing else changes.
