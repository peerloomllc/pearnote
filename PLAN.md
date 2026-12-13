# PearNote - first plan

Status: first plan (2026-12-13). No code yet. Name: **PearNote**
(Tim, 2026-12-13). Background and competitors:
the PearNote entry in `../APP-IDEAS.md`.

## What it is

A private notes app for phones and computers. Open it, type, close it. Notes
appear on all your devices, anywhere, with no account and no server. Built on
`@peerloom/core` and `@peerloom/device-link` like PearList, PearPetal and
PearCare.

PearOffice documents stay the place for formatted writing (pages, columns,
comments, Word and PDF). This app is for quick capture: many small notes,
fast search, checklists.

## Rules proposed

1. **One person first.** Works fully on one phone from the first open. Nothing
   asks the person to invite anyone or link a device.
2. **Your own devices next.** Linking a second phone or a computer is the
   first kind of sharing, through device-link, with the 12-word recovery
   phrase bringing notes back.
3. **Sharing with other people is optional.** A person can share one note
   to read or edit (Tim put this in version 1, 2026-12-13). It is never a
   setup step.
4. **Phones and computers together.** Android, iOS and desktop ship in
   version 1.
5. **Markdown in and out.** Typing shortcuts, pasted Markdown and a Markdown
   folder export from version 1, so nobody's notes are locked in.

## Version 1

- Notes list, newest first, with pinned notes on top
- New note in one tap; the first line is the title
- Editor: headings, bold, italic, lists, checklists, links, code, quotes;
  Markdown typing shortcuts and pasted Markdown (PearOffice's code)
- Search across all notes as you type
- Tags
- Trash with restore (30 days)
- Link your own devices; recovery phrase
- Optional PeerLoom Seeder backup and the blind relay, as in the other apps
- Export all notes as a folder of Markdown files; import a folder or `.md`
  files (Obsidian, Joplin, Bear exports)
- Pictures in notes (PearOffice's shrinking, cache and picture cores)
- Links between notes: type `[[` to pick a note, and each note lists the
  notes that link to it
- Share one note with someone to read or edit, by single-use invite link
- Android, iOS and desktop (Electron) in the same release

## Not in version 1

- Sharing a whole notebook or tag, live cursors
- Attachments other than pictures
- Web clipper, publishing, AI features
- Keeping a Markdown folder on disk in step with the app (Obsidian style)

## What it reuses

| Piece | From |
| --- | --- |
| Pairing, sync, roles | `@peerloom/core` |
| Own devices, recovery phrase | `@peerloom/device-link` |
| Editor (TipTap + Yjs), Markdown shortcuts, paste and export | PearOffice `src/ui/doc/` (`docFiles.js` `markdownPaste`, `toMarkdown`, `fileToJson`) |
| Backups | PeerLoom Seeder |
| Connecting anywhere | PearList's blind relay |
| Releases | `peerloom-release` |

## How notes are stored (for the wire proposal)

Notes are many and small, so one core or base per note (PearOffice's file
model) would cost too much to open and sync. The likely shape is one personal
base holding every note, each note's text a Yjs document stored as updates
under `note:{id}`, plus `tag:` and `trash:` rows. A shared note in a later
slice would move to a base of its own.

Plain Markdown files on disk as the stored form (Obsidian's model) was
considered. It is the stronger "you own your notes" pitch, but merging two
devices' edits to the same file without a server is much harder. Version 1
keeps notes in the base and offers the Markdown folder export instead.

## Open questions

- Whether the editor becomes a shared package used by PearOffice and this app,
  or is copied into the new repo.
- How a link to a shared note looks to someone who cannot open it.
- Whether a shared note keeps its links to private notes.

## Next steps

1. Name and version 1 settled 2026-12-13 (above).
2. Private repo created 2026-12-13 with this plan as `PLAN.md`.
3. Write the T3 wire proposal (data shape, device linking, seeder).
4. Build slice 1: one person, one phone, notes, search, tags, Markdown.
   Then own devices, pictures and links, desktop, then sharing one note.
