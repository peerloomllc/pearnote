// Spelling on a computer (proposals/2026-12-18-spelling-dictionaries.md). A
// ProseMirror plugin underlines the words Electron's spellchecker does not
// know, except those in the dictionaries. The browser's own underlines are
// off in notes: it would only draw them on lines being edited, and cannot
// leave out a word in one vault. Phones underline words in the keyboard.

import { useEffect, useRef, useState } from 'react'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'
import { Check, Trash } from '@phosphor-icons/react'
import { call, on } from './ipc.js'
import { Sheet } from './Devices.jsx'
import { tell } from './Failed.jsx'

// { misspelled(word), suggest(word) } from desktop/preload.js.
export const speller = typeof window !== 'undefined' ? window.__pearSpelling : null

const spellingKey = new PluginKey('spelling')
const clean = (s) => s.normalize('NFC').replace(/\u2019/g, "'").toLowerCase()
const WORD = /[\p{L}\p{M}]+(?:['\u2019][\p{L}\p{M}]+)*/gu
// Web and email addresses, file names and anything with a digit or a _.
const NOT_WORDS = /:\/\/|@|[\p{L}\p{N}]\.[\p{L}\p{N}]|[\p{N}_]/u

// word -> misspelled? New words wait their turn and are asked about a few
// milliseconds at a time: a Mac takes over 1 ms for each one.
const known = new Map()
const waiting = new Set()
const refresh = new Set() // called when there are answers to show
let timer = null
let shown = 0
function ask () {
  const start = performance.now()
  for (const word of waiting) {
    known.set(word, speller.misspelled(word))
    waiting.delete(word)
    if (performance.now() - start > 8) break
  }
  timer = waiting.size ? setTimeout(ask, 0) : null
  if (!timer || start - shown > 300) { shown = start; for (const fn of refresh) fn() }
}

// The flagged words of one textblock, as [from, to] inside it; `done` is
// false while some of its words are still waiting.
function flags (block, words) {
  const out = []
  let done = true
  let s = ''
  block.forEach((child) => { s += child.isText ? child.text : ' '.repeat(child.nodeSize) })
  for (const part of s.matchAll(/\S+/g)) {
    if (NOT_WORDS.test(part[0])) continue
    for (const m of part[0].matchAll(WORD)) {
      if (words.has(clean(m[0]))) continue
      const word = m[0].replace(/\u2019/g, "'")
      const at = part.index + m.index
      if (!known.has(word)) { done = false; waiting.add(word); timer ||= setTimeout(ask, 0) }
      else if (known.get(word)) out.push([at, at + m[0].length])
    }
  }
  return { out, done }
}

// `seen` keeps the flags of each textblock: typing only checks its own line.
function marks (doc, { words, seen }) {
  const out = []
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let found = seen.get(node)
    if (!found) {
      const f = flags(node, words)
      found = f.out
      if (f.done) seen.set(node, found)
    }
    for (const [from, to] of found) out.push(Decoration.inline(pos + 1 + from, pos + 1 + to, { class: 'misspelled' }))
    return false
  })
  return DecorationSet.create(doc, out)
}

export const Spelling = Extension.create({
  name: 'spelling',
  addProseMirrorPlugins () {
    const editor = this.editor
    return [new Plugin({
      key: spellingKey,
      state: {
        // No words until they are loaded and the spellchecker is ready.
        init: () => ({ words: null, set: DecorationSet.empty }),
        apply (tr, old, _, state) {
          const { words, answers } = tr.getMeta(spellingKey) || {}
          if (!words && (!old.words || !(tr.docChanged || answers))) return old
          const st = words ? { words, seen: new WeakMap() } : { words: old.words, seen: old.seen }
          return { ...st, set: marks(state.doc, st) }
        },
      },
      props: {
        decorations (state) {
          if (!editor.isEditable) return null
          const { set } = spellingKey.getState(state)
          // A word that ends at the cursor is still being typed.
          const { empty, from } = state.selection
          return empty ? set.remove(set.find(from, from).filter((d) => d.to === from)) : set
        },
        handleDOMEvents: {
          contextmenu (view, e) {
            const at = view.posAtCoords({ left: e.clientX, top: e.clientY })
            const hit = e.target.closest?.('.misspelled') && at && spellingKey.getState(view.state).set.find(at.pos, at.pos)[0]
            if (!hit) return false
            e.preventDefault()
            editor.chain().focus().setTextSelection({ from: hit.from, to: hit.to }).run()
            const word = view.state.doc.textBetween(hit.from, hit.to)
            call('shell:spellingMenu', { word, suggestions: speller.suggest(word).slice(0, 3) }).catch(() => {})
            return true
          },
        },
      },
    })]
  },
})

// The spellchecker loads its word list on first use and calls every word
// right until then.
// One made-up word per alphabet: a language only checks its own.
const NONSENSE = ['zxqvk', 'щъыэщ', 'ςχψωςχ', 'קקצץקק', 'ضظغضظ', 'ख़ठढखठ', '쀍뛟쀍', 'ծծձձծծ', 'ஞஞஙஙஞ']
let ready = null
const whenReady = () => ready || (ready = new Promise((resolve) => {
  const check = () => NONSENSE.some((w) => speller.misspelled(w)) ? resolve() : setTimeout(check, 500)
  check()
}))

// Keeps the editor's words up to date, and does what the right-click menu
// (desktop/main.js) asks for.
export function SpellingMenu ({ id, editor }) {
  const [pick, setPick] = useState(null) // the word, while choosing vaults
  const vaultRef = useRef(null) // the vault this note is in
  useEffect(() => {
    let had = null
    const load = () => Promise.all([call('word:list', { id }), whenReady()]).then(([{ in: v, vault, all, note }]) => {
      vaultRef.current = v
      const list = [...vault, ...all, ...note]
      if (editor.isDestroyed || list.join(' ') === had) return
      had = list.join(' ')
      editor.view.dispatch(editor.state.tr.setMeta(spellingKey, { words: new Set(list) }))
    }).catch(() => {})
    load()
    const answers = () => { if (!editor.isDestroyed) editor.view.dispatch(editor.state.tr.setMeta(spellingKey, { answers: true })) }
    refresh.add(answers)
    const off = on('group:updated', load)
    return () => { refresh.delete(answers); off() }
  }, [id, editor])
  const save = (args) => call('word:set', args).catch((e) => tell('That did not work', e.message))
  useEffect(() => on('spelling:pick', ({ word, where, replace }) => {
    if (replace) {
      const { from, to } = editor.state.selection
      if (editor.state.doc.textBetween(from, to) === word) editor.view.dispatch(editor.state.tr.insertText(replace, from, to))
    } else if (where === 'pick') setPick(word)
    else if (where === 'all') save({ word, all: true })
    else if (where === 'note') save({ word, note: id })
    else save({ word, id })
  }), [id, editor])
  return pick && <PickVaults word={pick} first={vaultRef.current} onClose={() => setPick(null)} onAdd={(vaults) => { setPick(null); save({ word: pick, vaults }) }} />
}

function PickVaults ({ word, first, onAdd, onClose }) {
  const [vaults, setVaults] = useState([])
  const [picked, setPicked] = useState([first])
  useEffect(() => { call('vault:list').then(setVaults).catch(() => {}) }, [])
  const toggle = (v) => setPicked((p) => p.includes(v) ? p.filter((x) => x !== v) : [...p, v])
  return (
    <Sheet title={'Add "' + word + '" to'} onClose={onClose}>
      {vaults.map((v) => (
        <button key={v.id} className='menu-item' role='checkbox' aria-checked={picked.includes(v.id)} onClick={() => toggle(v.id)}>
          <span style={{ flex: 1 }}>{v.name || 'Vault'}</span>{picked.includes(v.id) && <Check size={20} />}
        </button>
      ))}
      <div className='btn-pair'>
        <button className='btn secondary' onClick={onClose}>Cancel</button>
        <button className='btn' disabled={!picked.length} onClick={() => onAdd(picked)}>Add</button>
      </div>
    </Sheet>
  )
}

// Settings > Dictionary: the open vault's words and those for every vault.
export function DictionarySheet ({ vault, onClose }) {
  const [words, setWords] = useState(null)
  const load = () => call('word:list').then(setWords).catch(() => {})
  useEffect(() => { load(); return on('group:updated', load) }, [])
  const list = (title, items, where) => items.length > 0 && (
    <>
      <div className='section'>{title}</div>
      {items.map((w) => (
        <div key={w} className='tag-row'>
          <span className='name' style={{ padding: '0 8px' }}>{w}</span>
          <button className='icon-btn' aria-label={'Remove ' + w} onClick={() => call('word:set', { word: w, on: false, ...where }).then(load).catch(() => {})}><Trash size={20} /></button>
        </div>
      ))}
    </>
  )
  return (
    <Sheet title='Dictionary' onClose={onClose}>
      {words && !words.vault.length && !words.all.length && <p className='empty' style={{ padding: 16 }}>No words yet. Right-click an underlined word in a note to add it.</p>}
      {words && list((vault && vault.name) || 'This vault', words.vault, {})}
      {words && list('All vaults', words.all, { all: true })}
    </Sheet>
  )
}
