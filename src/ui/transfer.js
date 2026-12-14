// Export every note as a zip of Markdown files, and import Markdown files or
// a zip of them (PLAN.md, version 1). Runs in the WebView: the shell only
// writes the zip for the share sheet and hands over picked files.

import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { marked } from 'marked'
import * as Y from 'yjs'
import { getSchema } from '@tiptap/core'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import { prosemirrorToYDoc, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { call } from './ipc.js'
import { toMarkdown, taskify, fileName } from './markdown.js'
import { baseExtensions, toB64, fromB64 } from './Editor.jsx'

// The note's text as Markdown, from its saved state.
// titleOf(noteId) names the notes its links point to.
export function markdownOf (state, titleOf) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, fromB64(state))
  return toMarkdown(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('body')), titleOf)
}

export async function exportAll () {
  const notes = await call('note:list')
  const files = {}
  const taken = new Set()
  const titles = new Map(notes.map((n) => [n.id, n.title || 'Untitled']))
  for (const n of notes) {
    const { state } = await call('note:open', { id: n.id })
    files['PearNote/' + fileName(n.title, taken)] = strToU8(markdownOf(state, (id) => titles.get(id)))
  }
  const zip = zipSync(files, { level: 6 })
  await call('shell:shareFile', { name: 'PearNote notes.zip', mime: 'application/zip', base64: toB64(zip) })
  return notes.length
}

const TEXT = /\.(md|markdown|txt)$/i

const fileTitle = (name) => String(name || '').replace(/^.*\//, '').replace(TEXT, '').trim()
const firstLine = (text) => (String(text).split('\n').find((l) => l.trim()) || '').replace(/^#{1,6}\s+/, '').trim()
// The title a file gets as a note: its file name, else its first line.
const importTitle = (text, name) => fileTitle(name) || firstLine(text)

// Markdown text as a note's first Yjs state. A file whose first line is not
// already its title gets the file name as a heading, as Obsidian keeps a
// note's title only in its file name. [[Title]] (or [[Title|shown text]])
// becomes a link when ids (title -> note id) has that exact title, and stays
// text otherwise (wire protocol §5).
export function noteState (text, name, ids) {
  const title = fileTitle(name)
  let md = title && firstLine(text) !== title ? '# ' + title + '\n\n' + text : text
  if (ids) md = md.replace(/\[\[([^\]|\n]+)(\|[^\]\n]*)?\]\]/g, (m, t) => ids.has(t.trim()) ? '<span data-note-link="' + ids.get(t.trim()) + '"></span>' : m)
  const dom = document.createElement('div')
  dom.innerHTML = marked.parse(md, { gfm: true, async: false })
  const pm = PMDOMParser.fromSchema(getSchema(baseExtensions())).parse(taskify(dom))
  return Y.encodeStateAsUpdate(prosemirrorToYDoc(pm, 'body'))
}

// Picked files ([{ name, base64 }]) -> how many notes were made.
export async function importFiles (files) {
  const texts = []
  for (const f of files) {
    const bytes = fromB64(f.base64)
    if (/\.zip$/i.test(f.name)) {
      for (const [path, data] of Object.entries(unzipSync(bytes))) {
        if (TEXT.test(path) && !/(^|\/)(__MACOSX|\.)/.test(path)) texts.push({ name: path, text: strFromU8(data) })
      }
    } else if (TEXT.test(f.name)) texts.push({ name: f.name, text: strFromU8(bytes) })
  }
  // Every note is made first, so links between the imported files work.
  const ids = new Map((await call('note:list')).map((n) => [n.title, n.id]))
  for (const t of texts) {
    t.text = t.text.replace(/^﻿/, '')
    t.id = (await call('note:create')).id
    ids.set(importTitle(t.text, t.name), t.id)
  }
  for (const t of texts) await call('note:update', { id: t.id, data: toB64(noteState(t.text, t.name, ids)) })
  return texts.length
}
