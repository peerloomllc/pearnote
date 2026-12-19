# Your own title for a note

**Status:** approved by Tim 2026-12-18 (PR #98).

**Goal:** a note's title is its first line, as now, until you rename it from
the list's right-click (or long-press) menu. Tim asked for this 2026-12-18.

**Tier:** T2. One new optional value inside a note's own document. No new op
and no new row. Old builds keep it but still show the first line.

## Scope

### Changes

- **Rename** in the list's right-click and long-press menu, for one note you
  can edit. It asks for the title, filled in with the one it has.
- The new title is used everywhere a title shows: the list, links to the note,
  search, Linked from, Mentioned in, the Trash and file names in an export.
- The note's text does not change. When the title is your own, the note's top
  bar shows it, and the list shows the first line as part of the preview.
- Saving an empty title goes back to the first line.

### Unchanged

A note you never rename: its title keeps following the first line. Notes
shared with you to read cannot be renamed.

## 1. Data

The note's `Y.Doc` gets a `Y.Map` named `meta`, with one key:

    title: string, one line, at most 200 characters

- It travels as an ordinary `y` update, so it syncs, is backed up by the
  seeder, and follows the note when it is shared or moved to another vault.
- No `title`, or an empty one, means the first line.
- Two devices renaming at once: one title wins, the same on every device.
- This replaces "computed, never stored separately" in the wire protocol, §2.

`note:rename { id, title }` in the worklet writes it. `summary()` in
`src/notes.js` reads it. Each device's stored summary is made again once, so a
title that arrived under an old build shows after the update.

## 2. What it means

- **Shared notes:** the title is part of the note, so everyone in it sees the
  new one, and anyone who can edit can change it.
- **Version history** restores the text and leaves the title.
- **Today's note** and the note it opens are matched by title, so renaming
  today's note makes "Today's note" start a new one.
- **Exports:** Markdown, PDF, Word and ODT files are named after your title,
  and it is put at the top as a heading. Importing that Markdown gives a note
  whose first line is the title.

## Compat

Old builds ignore `meta` and show the first line. Their edits do not remove
it. Nothing to migrate. Rollback: an older build shows first lines again.

## Verify

- Unit tests: rename, clear, limits, a viewer refused, two devices, sharing
  and moving to a vault keep the title, an old stored summary is made again.
- Desktop smoke: rename from the menu, the list, the bar, a link and an export.
- Android emulator and iPhone Simulator: rename from the long-press menu.
