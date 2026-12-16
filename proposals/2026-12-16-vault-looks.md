# Vault looks: built-in themes per vault

**Status:** approved by Tim 2026-12-16 (PR #76). His answers: the four looks
as below; Paper also sets note text in a serif font (bundled, nothing
fetched); Notes gets a look like any vault (question 3 takes the
recommended answer).

**Goal:** each vault can have its own look, as each Obsidian vault can have
its own theme, so a work vault and a journal can be told apart at a glance.
Light and dark stay a separate choice.

**Tier:** T2. One new optional field on the vault `settings` op and row.
Old builds ignore it, so old and new devices still sync.

## Scope

### Changes

- **Four looks**, each a full set of colours with a light and a dark
  version. Pear is today's green and the default.

  | Look | Light: main colour on background | Dark: main colour on background |
  | --- | --- | --- |
  | Pear | #3f6b1f on #ffffff (6.3:1) | #a6d27c on #141712 (10.4:1) |
  | Sea | #1f5f8b on #ffffff (6.8:1) | #8cc4ec on #11161b (9.7:1) |
  | Paper | #8a4b22 on #fbf6ec, warm cream (6.3:1) | #e2b58a on #1b1712 (9.5:1) |
  | Slate | #3d4650 on #ffffff (9.6:1) | #c3ccd6 on #151719 (11.1:1) |

  White text on each light main colour is at least 6.3:1, so buttons keep
  the contrast DESIGN.md asks for (the dark ones use dark text, as now).
  Each look sets every suite colour variable (`--color-primary`,
  `--color-surface-*`, text, border, divider). Paper also sets the note
  text (the editor, not the rest of the app) in a bundled serif font.
  Layout and tag colours stay the same.
- **Settings > This vault** gets a row of four round swatches named Pear,
  Sea, Paper and Slate, above System / Light / Dark. Tapping one changes the
  vault's look on all your devices.
- **Switching vaults** changes the look with the vault, as the light/dark
  choice does today.

### Unchanged

Light, dark and System per vault; the vault rows, keys, moves and the
seeder; the first-run screens and store screenshots (always Pear).

## 1. Data

The `settings` op in each vault's base (and in the notebook, for Notes)
gains an optional field:

    { type: 'settings', name, theme, look, v: 1 }

- `look` is one of `pear`, `sea`, `paper`, `slate`. An op without it keeps
  the look already stored, so a device that sends only a new name does not
  reset it. A row with no look shows Pear.
- The wire rule skips an op whose `look` is present but not one of the four.
- Adding a look later is a new value: an older build that does not know it
  skips that op (so it keeps the previous name and look until it updates).

## 2. Showing it

The UI keeps the open vault's look in localStorage beside the theme and
sets `data-look` on `<html>`; the CSS has one block per look and theme.
The phone shell still paints its own light or dark background for the
moment before the UI loads, so a Paper or Sea vault starts with a brief
plain background, as now.

## Compat

1.0.0 has no vaults and already skips every `settings` op. No build with
vaults has been released, so no released build reads `settings` without
knowing `look`.

## Verify

- `test/notebookWire.test.js`: `look` accepted for the four, skipped
  otherwise; an op without `look` keeps the stored one.
- Desktop smoke, vaults part: pick Sea in one vault, check
  `--color-primary` changes, switch away and back.
- Android emulator and iOS Simulator: each look in light and dark, by
  screenshot, since the look is what is being judged.

## Rollback

Revert the UI; stored `look` fields are then ignored and every vault shows
Pear.

## Open questions

1. **The four looks.** Pear, Sea, Paper and Slate as above? Recommended:
   yes; colours can be tuned in the PR with screenshots.
2. **Paper with a serif font for the note text?** Recommended: no, colours
   only for now; a font choice can come later as its own setting.
3. **Does Notes get a look too?** Recommended: yes, the same as any vault.
