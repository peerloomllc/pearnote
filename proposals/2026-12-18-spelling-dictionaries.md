# Spelling dictionaries: per vault, all vaults and ignore in a note

**Status:** approved by Tim 2026-12-18 (PR #94). His answers: ignored words
sync to all his computers; the menu also shows up to three suggestions.

**Goal:** right-click a word the spellchecker flags and say it is right, for
this vault, for every vault, for some vaults or only in this note.

**Tier:** T2. One new op and row in each vault's base. Old builds skip the
op, so old and new devices still sync.

## Scope

Desktop only: the red underlines on phones belong to the keyboard.

### Changes

Right-clicking a flagged word in a note shows up to three suggested spellings,
then these, above Cut, Copy and Paste:

1. **Add to this vault's dictionary**
2. **Add to dictionary of all vaults** (also covers vaults made later)
3. **Add to selected vaults...** opens a list of the vaults with checkboxes,
   the open vault ticked, and an Add button
4. **Ignore in this note**

The underline goes away at once, everywhere the word is used in the places
chosen. Capitals do not matter: adding "pearnote" also covers "PearNote".

Settings gets a **Dictionary** page listing the open vault's words and the
words for all vaults, each with a remove button, so a mistake can be undone.

### Unchanged

The spellchecker itself, its language and its downloaded word list. Nothing
is written to the computer's own dictionary. Notes and their text.

## 1. Data

    { type: 'word', word, on, all?, note?, v: 1 }

- `word`: 1 to 60 characters, no spaces, lower case, Unicode NFC.
- `on`: true adds it, false removes it.
- `all: true`: for every vault; written only to the notebook.
- `note`: ignored in that note only, in the base that holds the note's pin.
- With neither, the word belongs to the vault whose base holds the op.
- Rows: `word/<key>`, `word-all/<key>` and `word-note/<note>/<key>`, each
  `{ word }`, deleted when `on` is false. `<key>` is the word percent-encoded
  (`encodeURIComponent`), since a range over a prefix stops at U+00FF and
  would miss words in Cyrillic, Greek and others.
- The wire rule skips anything else, an op with both `all` and `note`, and a
  `note` that does not exist.

Words sync to your own devices and the seeder with the vault, encrypted like
the rest of it. People you share a note with do not get them.

**Ignored words** go when the note is deleted for good, and move with it to
another vault. For a shared note they stay in your own base.

**Moving to new keys** (after removing a device): `src/move.js` copies the
word rows too. A device that follows later adds the words the new base lacks,
so a word removed in between can come back and has to be removed again.

## 2. Showing it

Electron's own custom dictionary cannot do this: it is one list for the whole
app, and on a Mac and Windows it also writes to the system's dictionary.

Instead, an editor plugin like the one in `src/ui/find.js` puts
`spellcheck="false"` on each listed word as a decoration. The note is not
changed. The desktop shell passes the flagged word from the right-click to
the page, which does the adding.

Tried 2026-12-18 in Electron 44 on Linux with a plain editable page:

| Check | Result |
| --- | --- |
| Marked word | not flagged |
| Same word, unmarked | flagged |
| Other misspellings in the line | still flagged |
| Flagged word, then marked | clears without an edit |
| Mark removed | flagged again after the next edit |

The last row means a word removed in Settings may not be underlined again
until its line is edited or the note is reopened.

## Compat

1.1.2 and older skip `word` ops. If an old build carries out a move to new
keys, it does not copy the words; a newer device copies what is missing only
if it still has the old base, otherwise they have to be added again.

## Verify

- `test/notebookWire.test.js`: `word` accepted and skipped as above; on and
  off; `all` kept apart from the vault's own.
- `test/devices.test.js`: words are still there after removing a device.
- Desktop smoke: right-click a flagged word for each of the four choices;
  switch vaults and notes and check where it is flagged.
- macOS separately: it uses Apple's spellchecker, so the mark has to be
  proven there too.

## Rollback

Revert the UI; the rows are then ignored and every word is flagged as before.
