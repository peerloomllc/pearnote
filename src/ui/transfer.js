// Export every note as a zip of Markdown files, pictures as files in
// PearNote/attachments/ (as Obsidian lays out a vault), and import Markdown
// files or a zip of them, pictures included (PLAN.md, version 1). Runs in the WebView: the shell only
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
import { pictureBytes, storePicture } from './pictures.js'

// The note's text as Markdown, from its saved state.
// titleOf(noteId) names the notes its links point to; pictureOf(attrs) gives
// a picture's path in an export (none: the picture is left out).
export function markdownOf (state, titleOf, pictureOf) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, fromB64(state))
  return toMarkdown(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('body')), titleOf, pictureOf)
}

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
// A picture's file in an export, named by its hash so a picture used twice
// is written once.
const pictureName = (attrs) => 'attachments/' + String(attrs.hash).slice(0, 16) + '.' + (EXT[attrs.mime] || 'jpg')

export async function exportAll () {
  const notes = await call('note:list')
  const files = {}
  const taken = new Set()
  // A link into another vault is written [[Vault name:Title]].
  const titles = new Map((await call('note:titles')).map((n) => [n.id, n.here ? n.title || 'Untitled' : n.vaultName + ':' + (n.title || 'Untitled')]))
  const titleOf = (id) => titles.get(id)
  const pics = new Map() // path -> bytes, or null when this device cannot get them
  for (const n of notes) {
    const { state } = await call('note:open', { id: n.id })
    const wanted = []
    markdownOf(state, titleOf, (a) => { wanted.push(a); return pictureName(a) })
    for (const a of wanted) {
      const path = pictureName(a)
      if (!pics.has(path)) pics.set(path, await pictureBytes(a).catch(() => null))
    }
    files['PearNote/' + fileName(n.title, taken)] = strToU8(markdownOf(state, titleOf, (a) => (pics.get(pictureName(a)) ? pictureName(a) : undefined)))
  }
  for (const [path, bytes] of pics) if (bytes) files['PearNote/' + path] = bytes
  const zip = zipSync(files, { level: 6 })
  await call('shell:shareFile', { name: 'PearNote notes.zip', mime: 'application/zip', base64: toB64(zip) })
  return notes.length
}

const TEXT = /\.(md|markdown|txt)$/i
const PIC = /\.(png|jpe?g|webp|gif)$/i
const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }
const escAttr = (s) => String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// The bytes and type of a picture a note at `from` names: a path relative to
// it in the zip, a file name anywhere in it (Obsidian's ![[name]]) or a
// data: URL. Pictures at web addresses are never fetched.
function findPicture (pics, from, target) {
  const data = /^data:(image\/(?:png|jpeg|webp|gif));base64,([A-Za-z0-9+/=]+)$/.exec(target)
  if (data) return { bytes: fromB64(data[2]), mime: data[1] }
  let t
  try { t = decodeURI(target) } catch { t = target }
  if (/^[a-z]+:/i.test(t) || !PIC.test(t)) return null
  const parts = from.split('/').slice(0, -1)
  for (const p of t.replace(/^\.\//, '').split('/')) { if (p === '..') parts.pop(); else if (p && p !== '.') parts.push(p) }
  const path = parts.join('/')
  const base = t.split('/').pop().toLowerCase()
  const hit = pics.has(path) ? path : [...pics.keys()].find((k) => k.split('/').pop().toLowerCase() === base)
  return hit ? { bytes: pics.get(hit), mime: MIME[hit.split('.').pop().toLowerCase()] } : null
}

// The note's Markdown with each picture stored and put in as the editor's
// <img>; a picture that cannot be found or added becomes its alt text, and
// one at a web address a plain link.
async function withPictures (text, from, pics) {
  const re = /!\[\[([^\]|\n]+)(?:\|[^\]\n]*)?\]\]|!\[([^\]\n]*)\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)/g
  let out = ''
  let last = 0
  for (const m of text.matchAll(re)) {
    const target = m[1] || m[3]
    const alt = m[1] ? '' : m[2]
    let put = alt
    if (/^https?:/i.test(target)) put = '[' + (alt || target) + '](' + target + ')'
    else {
      const found = findPicture(pics, from, target.trim())
      if (found) {
        try {
          const a = await storePicture(new Blob([found.bytes], { type: found.mime }), found.mime, alt)
          put = '\n\n<img data-src="' + a.src + '" data-hash="' + a.hash + '" data-mime="' + a.mime + '" data-width="' + a.width + '" data-height="' + a.height + '" alt="' + escAttr(alt) + '">\n\n'
        } catch {}
      }
    }
    out += text.slice(last, m.index) + put
    last = m.index + m[0].length
  }
  return out + text.slice(last)
}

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

// A template note's saved state as the start of a new note: the same
// content, written again so the new note shares no Yjs history with it.
export function copyState (state) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, fromB64(state))
  const pm = getSchema(baseExtensions()).nodeFromJSON(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('body')))
  return Y.encodeStateAsUpdate(prosemirrorToYDoc(pm, 'body'))
}

// Picked files ([{ name, base64 }]) -> how many notes were made.
export async function importFiles (files) {
  const texts = []
  const pics = new Map() // path in a zip -> bytes
  for (const f of files) {
    const bytes = fromB64(f.base64)
    if (/\.zip$/i.test(f.name)) {
      for (const [path, data] of Object.entries(unzipSync(bytes))) {
        if (/(^|\/)(__MACOSX|\.)/.test(path)) continue
        if (TEXT.test(path)) texts.push({ name: path, text: strFromU8(data) })
        else if (PIC.test(path)) pics.set(path, data)
      }
    } else if (TEXT.test(f.name)) texts.push({ name: f.name, text: strFromU8(bytes) })
  }
  // Every note is made first, so links between the imported files work.
  // [[Vault name:Title]] links into another vault; [[Title]] into this one.
  const ids = new Map((await call('note:titles')).map((n) => [n.here ? n.title : n.vaultName + ':' + n.title, n.id]))
  for (const t of texts) {
    t.text = t.text.replace(/^﻿/, '')
    t.id = (await call('note:create')).id
    ids.set(importTitle(t.text, t.name), t.id)
  }
  for (const t of texts) await call('note:update', { id: t.id, data: toB64(noteState(await withPictures(t.text, t.name, pics), t.name, ids)) })
  return texts.length
}
