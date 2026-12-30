// One note in the editor. The note is a Y.Doc (wire protocol §2): the editor
// writes into it through TipTap's Collaboration extension, local changes go
// to the worklet as Yjs updates (note:update) in short batches, and changes
// from the worklet (another device, later) come back through note:open.

import { useEffect, useMemo, useRef, useState } from 'react'
import * as Y from 'yjs'
import { useEditor, useEditorState, EditorContent } from '@tiptap/react'
import StarterKit from '@tiptap/starter-kit'
import { TaskList, TaskItem } from '@tiptap/extension-list'
import Placeholder from '@tiptap/extension-placeholder'
import Highlight from '@tiptap/extension-highlight'
import Collaboration from '@tiptap/extension-collaboration'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import { ArrowCounterClockwise, ArrowClockwise, BracketsSquare, CheckSquare, Image, ListBullets, ListNumbers, TextHTwo, TextB, TextItalic, Code, Quotes, Highlighter, CodeBlock, Minus, Eye, EyeSlash, CaretUp, CaretDown, X } from '@phosphor-icons/react'
import { useHidden, setHidden } from './hidden.js'
import { call, on } from './ipc.js'
import { markdownToHtml, readHtml } from './markdown.js'
import { NoteLink, setTitles } from './noteLink.js'
import { Picture, isPicture, storePicture } from './pictures.js'
import { Sheet } from './Devices.jsx'
import { isDesktop } from './Desktop.jsx'
import { Find, findKey } from './find.js'
import { edited, flush, unsavedOf, toB64, fromB64 } from './unsaved.js'
import { tell } from './Failed.jsx'
import { Spelling, SpellingMenu, speller } from './spelling.jsx'

export { toB64, fromB64 }

// A note bigger than this cannot be shared or moved to another vault, so a
// paste or an imported file that would make one is refused.
export const MAX_NOTE = 3 * 1024 * 1024

// The note schema's extensions (wire protocol §2). Import builds notes with
// the same ones, without the editor's placeholder and Collaboration.
export const baseExtensions = () => [
  StarterKit.configure({ undoRedo: false, link: { openOnClick: false, autolink: true } }),
  TaskList,
  TaskItem.configure({ nested: true }),
  Highlight,
  NoteLink,
  Picture,
]

export function noteExtensions (doc) {
  return [
    ...baseExtensions(),
    Placeholder.configure({ placeholder: 'Start typing. The first line is the title.' }),
    Collaboration.configure({ document: doc, field: 'body' }),
    Find,
    ...(speller ? [Spelling] : []),
  ]
}

// onLinkPicker({ from, to }) asks for a note to link to, replacing that range
// (the typed [[, or the selection when the toolbar button is used).
// onNotice(text) shows a short message (a picture that could not be added).
// editable false: a note shared with you to read only (no toolbar, no edits).
export default function Editor ({ id, state, editable = true, editorRef, onLinkPicker, onNotice }) {
  const canEdit = useRef(editable)
  canEdit.current = editable
  // Listened to from the start: the editor's own first change (the empty
  // line it adds after a lone heading) comes before any effect runs, and
  // every later edit builds on it, so without it the saved note keeps only
  // what was deleted.
  const doc = useMemo(() => {
    const d = new Y.Doc()
    Y.applyUpdate(d, fromB64(state), 'remote')
    // Typed here before and not saved yet.
    const unsaved = unsavedOf(id)
    if (unsaved) Y.applyUpdate(d, unsaved, 'remote')
    // Local edits are saved after a short pause, and on leaving (unsaved.js).
    // The editor's own change to a note you can only read is not; if you may
    // edit it later, it goes along with your first edit.
    let left = false
    d.on('update', (update, origin) => {
      if (origin === 'remote') return
      if (!canEdit.current) { left = true; return }
      edited(id, d, left ? Y.encodeStateAsUpdate(d) : update)
      left = false
    })
    return d
  }, [id])

  useEffect(() => {
    // Changes that reached the notebook from elsewhere.
    const offUpdated = on('group:updated', () => {
      call('note:open', { id }).then((r) => Y.applyUpdate(doc, fromB64(r.state), 'remote')).catch(() => {})
    })
    return () => { offUpdated(); flush(id) }
  }, [doc])

  // Pasted or dropped text is looked at before the editor reads it.
  const refuseBig = (view, event) => {
    const from = event.clipboardData || event.dataTransfer
    const text = from?.getData('text/plain') || from?.getData('text/html') || ''
    if (text.length < 100000 || new Blob([text]).size + Y.encodeStateAsUpdate(doc).length <= MAX_NOTE) return false
    event.preventDefault()
    tell('Too big for one note', 'A note can hold about 3 MB of text. Nothing was added. Split the text over several notes.')
    return true
  }

  const editor = useEditor({
    editable,
    extensions: noteExtensions(doc),
    editorProps: {
      handleDOMEvents: { paste: refuseBig, drop: refuseBig },
      attributes: { class: 'note-body', 'aria-label': 'Note', ...(speller ? { spellcheck: 'false' } : {}) },
      // Plain text that looks like Markdown comes in formatted. Shift paste
      // (plain) keeps the text as typed.
      clipboardTextParser: (text, $context, plain, view) => {
        const html = plain ? null : markdownToHtml(text)
        if (!html) return null
        return PMDOMParser.fromSchema(view.state.schema).parseSlice(readHtml(html), { context: $context })
      },
      // A pasted picture (a screenshot) is stored and added.
      handlePaste: (view, event) => {
        const files = [...(event.clipboardData?.files || [])].filter((f) => isPicture(f.type))
        if (!files.length) return false
        event.preventDefault()
        addPictures(files.map((f) => [f, f.type]))
        return true
      },
    },
  }, [doc])
  useEffect(() => { if (editor && editor.isEditable !== editable) editor.setEditable(editable) }, [editor, editable])

  // Titles for the links in this note, kept up to date.
  useEffect(() => {
    // A link into another vault shows that vault's name too.
    const load = () => call('note:titles').then((list) => setTitles(list.map((n) => ({ id: n.id, title: n.here ? n.title : n.vaultName + ': ' + (n.title || 'Untitled') })))).catch(() => {})
    load()
    return on('group:updated', load)
  }, [])

  // Pictures ([[blob, type]]) stored, then added where the cursor is.
  const addPictures = async (list) => {
    for (const [blob, type] of list) {
      try {
        const attrs = await storePicture(blob, type, '', id)
        editorRef.current?.editor?.chain().focus().insertContent({ type: 'image', attrs }).run()
      } catch (e) { onNotice?.(e.message) }
    }
  }
  const pickPicture = async () => {
    const r = await call('shell:pickPicture').catch((e) => ({ error: e.message }))
    if (!r || r.canceled) return
    if (r.error) return onNotice?.(r.error)
    const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0))
    addPictures([[new Blob([bytes], { type: r.mime }), r.mime]])
  }

  // On a phone the keyboard closes while the list of notes is open, so it
  // does not cover the list. A computer types into the list's search.
  const askLink = (range) => { if (!isDesktop()) setTimeout(() => editor.commands.blur(), 0); onLinkPicker?.(range) }

  // Typing [[ asks for a note to link to. Typing / at the start of a line
  // or after a space opens the insert menu (Obsidian's slash commands).
  const [slash, setSlash] = useState(null)
  useEffect(() => {
    if (!editor) return
    const check = ({ transaction }) => {
      if (!transaction.docChanged || transaction.doc.content.size <= transaction.before.content.size) return
      const { from, empty, $from } = editor.state.selection
      if (!empty) return
      if (from >= 2 && editor.state.doc.textBetween(from - 2, from, '\n', '\ufffc') === '[[') return askLink({ from: from - 2, to: from })
      if (from >= 1 && editor.state.doc.textBetween(from - 1, from, '\n', '\ufffc') === '/' && (from - 1 === $from.start() || /\s/.test(editor.state.doc.textBetween(from - 2, from - 1, '\n', '\ufffc')))) {
        setTimeout(() => editor.commands.blur(), 0)
        setSlash({ from: from - 1, to: from })
      }
    }
    editor.on('update', check)
    return () => editor.off('update', check)
  }, [editor])

  const insertLink = (range, noteId) => {
    editor.chain().focus().insertContentAt(range, [{ type: 'noteLink', attrs: { noteId } }, { type: 'text', text: ' ' }]).run()
  }
  // Find (Ctrl+F) and find and replace (Ctrl+H) in this note.
  const [find, setFind] = useState(null) // { replace, at }
  const openFind = (replace) => setFind({ replace: replace && editable, at: Date.now() })
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return
      const k = e.key.toLowerCase()
      if (k === 'f' || k === 'h') { e.preventDefault(); e.stopPropagation(); openFind(k === 'h') }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [editable])
  useEffect(() => { if (editorRef) editorRef.current = { editor, flush: () => flush(id), insertLink, openFind } }, [editor, editable])
  // A new, empty note opens ready to type.
  useEffect(() => { if (editor && editor.isEmpty) editor.commands.focus('end') }, [editor])

  const s = useEditorState({
    editor,
    selector: ({ editor: e }) => e ? {
      task: e.isActive('taskList'), bullet: e.isActive('bulletList'), ordered: e.isActive('orderedList'),
      h2: e.isActive('heading', { level: 2 }), bold: e.isActive('bold'), italic: e.isActive('italic'),
      code: e.isActive('code'), quote: e.isActive('blockquote'), mark: e.isActive('highlight'),
    } : {},
  }) || {}

  if (!editor) return null
  const run = (fn) => () => fn(editor.chain().focus()).run()
  const tools = [
    ['Checklist', CheckSquare, s.task, run((c) => c.toggleTaskList())],
    ['Bullets', ListBullets, s.bullet, run((c) => c.toggleBulletList())],
    ['Numbers', ListNumbers, s.ordered, run((c) => c.toggleOrderedList())],
    ['Heading', TextHTwo, s.h2, run((c) => c.toggleHeading({ level: 2 }))],
    ['Bold', TextB, s.bold, run((c) => c.toggleBold())],
    ['Italic', TextItalic, s.italic, run((c) => c.toggleItalic())],
    ['Highlight', Highlighter, s.mark, run((c) => c.toggleHighlight())],
    ['Code', Code, s.code, run((c) => c.toggleCode())],
    ['Quote', Quotes, s.quote, run((c) => c.toggleBlockquote())],
    ['Picture', Image, false, pickPicture],
    ['Link to a note', BracketsSquare, false, () => { const { from, to } = editor.state.selection; askLink({ from, to }) }],
    ['Undo', ArrowCounterClockwise, false, run((c) => c.undo())],
    ['Redo', ArrowClockwise, false, run((c) => c.redo())],
  ]
  // The slash menu: the typed / is replaced by what is picked. focus() needs the
  // position: without one it does nothing while the blur above is still to come.
  const blocks = [
    ['Heading', TextHTwo, (c) => c.setHeading({ level: 2 })],
    ['Checklist', CheckSquare, (c) => c.toggleTaskList()],
    ['Bullets', ListBullets, (c) => c.toggleBulletList()],
    ['Numbers', ListNumbers, (c) => c.toggleOrderedList()],
    ['Quote', Quotes, (c) => c.toggleBlockquote()],
    ['Code block', CodeBlock, (c) => c.toggleCodeBlock()],
    ['Divider', Minus, (c) => c.setHorizontalRule()],
    ['Highlight', Highlighter, (c) => c.toggleHighlight()],
  ]
  const pick = (fn) => { const r = slash; setSlash(null); fn(editor.chain().focus(r.to).deleteRange(r)).run() }
  const slashMenu = slash && (
    <Sheet title='Insert' onClose={() => { const r = slash; setSlash(null); editor.commands.focus(r.to) }}>
      {blocks.map(([label, Icon, fn]) => <button key={label} className='menu-item' onClick={() => pick(fn)}><Icon size={22} /> {label}</button>)}
      <button className='menu-item' onClick={() => { const r = slash; setSlash(null); editor.chain().focus(r.to).deleteRange(r).run(); pickPicture() }}><Image size={22} /> Picture</button>
      <button className='menu-item' onClick={() => { const r = slash; setSlash(null); askLink(r) }}><BracketsSquare size={22} /> Link to a note</button>
    </Sheet>
  )
  const toolbarHidden = useHidden('toolbar')
  return (
    <>
      {slashMenu}
      {speller && <SpellingMenu id={id} editor={editor} onNotice={onNotice} />}
      {find && <FindBar at={find.at} editor={editor} replace={find.replace} onClose={() => setFind(null)} />}
      <div className='scroll'><EditorContent editor={editor} /></div>
      {editable && <div className={'toolbar' + (toolbarHidden ? ' pane-hidden' : '')} role='toolbar' aria-label='Formatting'>
        {tools.map(([label, Icon, active, onClick]) => (
          <button key={label} className={'icon-btn' + (active ? ' on' : '')} aria-label={label} aria-pressed={!!active} onMouseDown={(e) => e.preventDefault()} onClick={onClick}>
            <Icon size={22} weight={active ? 'bold' : 'regular'} />
          </button>
        ))}
        {toolbarHidden
          ? <button className='icon-btn' aria-label='Show formatting bar' onMouseDown={(e) => e.preventDefault()} onClick={() => setHidden('toolbar', false)} style={{ marginLeft: 'auto', position: 'sticky', right: 0, flexShrink: 0, background: 'var(--color-surface-base)' }}><Eye size={22} /></button>
          : <button className='icon-btn' aria-label='Hide formatting bar' onMouseDown={(e) => e.preventDefault()} onClick={(e) => { const z = e.currentTarget.closest('.toolbar'); z.dataset.quiet = '1'; z.classList.remove('revealed'); setHidden('toolbar', true) }} style={{ marginLeft: 'auto', position: 'sticky', right: 0, flexShrink: 0, background: 'var(--color-surface-base)' }}><EyeSlash size={22} /></button>}
      </div>}
    </>
  )
}

// `at` changes each time Ctrl+F or Ctrl+H is pressed again: back to the box.
function FindBar ({ editor, replace, at, onClose }) {
  const box = useRef(null)
  useEffect(() => { box.current?.focus(); box.current?.select() }, [at])
  // Starts with the selected words, when they are short and on one line.
  const [q, setQ] = useState(() => { const { from, to } = editor.state.selection; const t = editor.state.doc.textBetween(from, to, '\n'); return t.length <= 100 && !t.includes('\n') ? t : '' })
  const [r, setR] = useState('')
  const f = useEditorState({ editor, selector: ({ editor: e }) => { const st = findKey.getState(e.state); return { n: st.matches.length, current: st.current } } })
  const set = (meta) => { if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(findKey, meta)) }
  useEffect(() => { set({ query: q, current: 0 }) }, [q])
  useEffect(() => () => set({ query: '' }), [])
  useEffect(() => { requestAnimationFrame(() => document.querySelector('.find-hit.current')?.scrollIntoView({ block: 'nearest' })) }, [f.current, f.n, q])
  const go = (d) => set({ current: f.current + d })
  const now = () => { const st = findKey.getState(editor.state); return st.matches[st.current] }
  const replaceOne = () => { const m = now(); if (m) editor.view.dispatch(editor.state.tr.insertText(r, m.from, m.to)) }
  const replaceAll = () => {
    const tr = editor.state.tr
    for (const m of [...findKey.getState(editor.state).matches].reverse()) tr.insertText(r, m.from, m.to)
    editor.view.dispatch(tr)
  }
  // Closing puts the cursor on the match that was shown.
  const close = () => { const m = now(); onClose(); m ? editor.chain().focus().setTextSelection(m).run() : editor.commands.focus() }
  const keys = (e) => { if (e.key === 'Escape') { e.preventDefault(); close() } }
  return (
    <div className='find-bar' role='search' onKeyDown={keys}>
      <div className='find-row'>
        <input ref={box} className='field' aria-label='Find in note' placeholder='Find in note' value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); go(e.shiftKey ? -1 : 1) } }} />
        {/* As wide as Replace and Replace all, so both boxes end at the same place. */}
        <div className='find-end'>
          <span className='find-count'>{q ? (f.n ? (f.current + 1) + ' of ' + f.n : 'No matches') : ''}</span>
          <button className='icon-btn' aria-label='Previous match' disabled={!f.n} onClick={() => go(-1)}><CaretUp size={20} /></button>
          <button className='icon-btn' aria-label='Next match' disabled={!f.n} onClick={() => go(1)}><CaretDown size={20} /></button>
          <button className='icon-btn' aria-label='Close find' onClick={close}><X size={20} /></button>
        </div>
      </div>
      {replace && (
        <div className='find-row'>
          <input className='field' aria-label='Replace with' placeholder='Replace with' value={r} onChange={(e) => setR(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); replaceOne() } }} />
          <button className='btn secondary' disabled={!f.n} onClick={replaceOne}>Replace</button>
          <button className='btn secondary' disabled={!f.n} onClick={replaceAll}>Replace all</button>
        </div>
      )}
    </div>
  )
}
