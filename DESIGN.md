# PearNote design

Direction chosen 2026-12-13: **Plain page**. A white page, notes as rows split
by thin lines, bold titles and one dark pear green for the main button. It
shows the most notes on a screen, which suits quick capture and search.
Mockups (with the two looks not chosen):
https://claude.ai/artifact/FF8qfeBsxhSWtga9zJY16E

PearNote follows the suite's shared style (PearList, PearCare) and changes it
only where noted below.

## Kept from the suite

- **Manrope** for all text, bundled (`src/ui/fonts.js`), nothing fetched.
- **Theme variables** with the suite's names (`--color-primary`,
  `--color-text-*`, `--color-surface-*`, `--color-border`, `--color-divider`,
  `--color-error`), switched by `[data-theme]` on `<html>`. System / Light /
  Dark, where System follows the device's setting. Each vault also has a
  look (Pear, Sea, Paper, Slate; `[data-look]`, colours in `src/ui/theme.js`,
  proposals/2026-12-16-vault-looks.md); Paper sets note text in Literata.
- **Bottom sheets** for menus and pickers, **Phosphor icons** (regular, fill
  when on), button press scales to 0.97.
- **Safe areas** through `--pear-safe-*`.

## Where PearNote differs

| | Suite | PearNote | Why |
| --- | --- | --- | --- |
| Default theme | Dark | Follows the phone | A notes app is used all day; white paper by day. |
| Lists | Cards with borders | Rows split by thin lines | More notes per screen, less noise. |
| Screen title | 22 px | 28 px bold | One clear heading over a quiet list. |
| Main button | Pill, bright green | 16 px corners, #3f6b1f (light), #a6d27c (dark) | Dark enough for white text (6.3:1). |
| Selected chip | Green | Ink (text colour) | Green stays for the one main action. |

## Palette

| Token | Light | Dark |
| --- | --- | --- |
| surface-base | #ffffff | #141712 |
| surface-card (sheets) | #ffffff | #1c2019 |
| surface-elevated, input (search) | #f2f3ee | #23271f |
| text-primary | #1d2118 | #eceee6 |
| text-secondary | #5a6150 | #b2b8a8 |
| text-muted | #666c5d | #959c8c |
| border | #dfe1d8 | #353a30 |
| edge (fields, switches that are off) | #878e6d | #69735f |
| divider | #ecede6 | #272b23 |
| primary | #3f6b1f | #a6d27c |
| text-on-primary | #ffffff | #14200a |

All text pairs pass 4.5:1 and `edge` passes 3:1, in every look. Tags keep
their own colours as small dots.

## Rules for new screens

1. Lists are rows split by thin lines: title bold, up to two lines of text
   under it, date and tags small at the bottom. Labels such as "Pinned" sit
   above their group in small bold grey.
2. One main action per screen. On the notes list it is New note: a "+" button
   centered at the bottom (Tim, 2026-12-14).
3. Dark mode is the same page at night: green-black, never pure black.
4. Buttons side by side are the same width and height; stacked buttons are
   full width.
5. Text is centered wherever its block is centered (sheet titles, empty
   states, button labels); icon and label share one line.
6. Every tap buzzes: one listener (`src/ui/ipc.js`) sends `shell:haptic`.
   `data-haptic="success"` on completing actions, `data-haptic="warn"` on
   destructive ones.
7. Icon: the folded page with the pear (`design/icon/`).
8. Text follows the phone's text size up to 140% (`src/textSize.ts`), is never
   smaller than 12 px, and the page can be zoomed with two fingers. Names of
   notes, folders and vaults wrap to a second line.
9. On a phone everything you tap is at least 44 x 44; buttons in a computer's
   toolbars at least 28.
10. Nothing is shown by color alone: the open note has a bar at its left,
    picked notes a check mark.
11. A phone turned on its side keeps one column. The list stands beside the
    note on a computer and on a tablet (smaller side 600 or more), when the
    window is at least 900 wide. With the keyboard open on its side the top
    bar makes room for the note, and on a small phone the formatting bar too.
12. Questions, errors and results are a centered card; menus and forms are
    sheets. Esc, Back and Cancel do the same.
