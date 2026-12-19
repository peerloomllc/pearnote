// Export every note as a zip of Markdown files, pictures as files in
// PearNote/attachments/ (as Obsidian lays out a vault), and import Markdown
// files or a zip of them, pictures included (PLAN.md, version 1). Runs in the WebView: the shell only
// writes the zip for the share sheet and hands over picked files.

import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate'
import { marked } from 'marked'
import * as Y from 'yjs'
import { getSchema, generateHTML } from '@tiptap/core'
import { DOMParser as PMDOMParser } from '@tiptap/pm/model'
import { prosemirrorToYDoc, yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { call } from './ipc.js'
import { toMarkdown, taskify, fileName } from './markdown.js'
import { baseExtensions, toB64, fromB64 } from './Editor.jsx'
import { pictureBytes, storePicture, decode } from './pictures.js'
import { toDocx, toOdt } from './office.js'
import { FONT_CSS } from './fonts.js'

// The note's text as Markdown, from note:open's answer.
// titleOf(noteId) names the notes its links point to; pictureOf(attrs) gives
// a picture's path in an export (none: the picture is left out).
export function markdownOf (note, titleOf, pictureOf) {
  return toMarkdown(contentOf(note), titleOf, pictureOf)
}
// What an export holds, from note:open's answer: the note's text, under the
// note's own title when it has one.
function contentOf ({ state, ownTitle }) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, fromB64(state))
  const json = yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('body'))
  return ownTitle ? { ...json, content: [{ type: 'heading', attrs: { level: 1 }, content: [{ type: 'text', text: ownTitle }] }, ...(json.content || [])] } : json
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
    const note = await call('note:open', { id: n.id })
    const wanted = []
    markdownOf(note, titleOf, (a) => { wanted.push(a); return pictureName(a) })
    for (const a of wanted) {
      const path = pictureName(a)
      if (!pics.has(path)) pics.set(path, await pictureBytes(a).catch(() => null))
    }
    files['PearNote/' + fileName(n.title, taken)] = strToU8(markdownOf(note, titleOf, (a) => (pics.get(pictureName(a)) ? pictureName(a) : undefined)))
  }
  for (const [path, bytes] of pics) if (bytes) files['PearNote/' + path] = bytes
  const zip = zipSync(files, { level: 6 })
  await call('shell:shareFile', { name: 'PearNote notes.zip', mime: 'application/zip', base64: toB64(zip) })
  return notes.length
}

// Word has no WebP: such a picture is written again, as PNG when it has
// see-through parts and as JPEG otherwise.
async function plainPicture (bytes, mime) {
  if (mime !== 'image/webp') return { bytes, ext: EXT[mime] || 'jpg' }
  const img = await decode(new Blob([bytes], { type: mime }))
  const canvas = document.createElement('canvas')
  canvas.width = img.naturalWidth || img.width
  canvas.height = img.naturalHeight || img.height
  const g = canvas.getContext('2d')
  g.drawImage(img, 0, 0)
  const { data } = g.getImageData(0, 0, canvas.width, canvas.height)
  let clear = false
  for (let i = 3; i < data.length && !clear; i += 4) clear = data[i] < 255
  const url = canvas.toDataURL(clear ? 'image/png' : 'image/jpeg', 0.9)
  return { bytes: fromB64(url.slice(url.indexOf(',') + 1)), ext: clear ? 'png' : 'jpg' }
}

const PDF_CSS = FONT_CSS + `@page{margin:20mm}
body{margin:0;font:11pt/1.5 Manrope,sans-serif;color:#1c1c1a;overflow-wrap:anywhere}
h1,h2,h3,h4,h5,h6{line-height:1.25;margin:14pt 0 5pt;break-after:avoid}h1{font-size:20pt}h2{font-size:16pt}h3{font-size:14pt}h4{font-size:12pt}h5,h6{font-size:11pt}
body>:first-child{margin-top:0}p{margin:0 0 7pt}ul,ol{margin:0 0 7pt;padding-left:20pt}li>p{margin:0 0 2pt}
ul[data-type=taskList]{list-style:none;padding-left:0}li[data-type=taskItem]{display:flex;gap:7pt}li[data-type=taskItem]>div{flex:1;min-width:0}
blockquote{margin:0 0 7pt;padding-left:10pt;border-left:2pt solid #bbb;color:#555}
code,pre{font-family:ui-monospace,Menlo,Consolas,monospace;font-size:10pt}pre{background:#f2f2f2;padding:7pt;white-space:pre-wrap;margin:0 0 7pt;-webkit-print-color-adjust:exact}
mark{background:#fff176;-webkit-print-color-adjust:exact}a{color:#0563c1}hr{border:0;border-top:1px solid #999;margin:10pt 0}
img{display:block;max-width:100%;max-height:240mm;margin:0 0 7pt;break-inside:avoid}`

// The note as a printable page. Nothing in it is fetched: pictures are put in.
function printPage (json, title, titleOf, pictures) {
  const doc = new DOMParser().parseFromString(generateHTML(json, baseExtensions()), 'text/html')
  for (const el of doc.querySelectorAll('[data-note-link]')) el.textContent = titleOf(el.getAttribute('data-note-link')) || ''
  for (const el of doc.querySelectorAll('img')) {
    const p = pictures.get(el.getAttribute('data-src'))
    if (p) { el.src = 'data:' + p.mime + ';base64,' + toB64(p.bytes); el.width = p.width } else el.remove()
  }
  doc.title = title
  const css = doc.createElement('style')
  css.textContent = PDF_CSS
  doc.head.append(css)
  return '<!DOCTYPE html>' + doc.documentElement.outerHTML
}

const MIMES = { docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', odt: 'application/vnd.oasis.opendocument.text' }

// One note as a 'pdf', 'docx' or 'odt' file, saved or shared by the shell.
// -> how many of its pictures are not on this device yet and were left out.
export async function exportNote (id, format) {
  const json = contentOf(await call('note:open', { id }))
  const titles = new Map((await call('note:titles')).map((n) => [n.id, n.title || 'Untitled']))
  const titleOf = (x) => titles.get(x)
  const title = titleOf(id) || 'Untitled'
  const pictures = new Map()
  let missing = 0
  const walk = async (n) => {
    if (n.type === 'image' && !pictures.has(n.attrs.src)) {
      const { src, mime, width, height } = n.attrs
      try {
        const bytes = await pictureBytes(n.attrs)
        pictures.set(src, { mime, width, height, ...(format === 'pdf' ? { bytes } : await plainPicture(bytes, mime)) })
      } catch { missing++; pictures.set(src, null) }
    }
    for (const c of n.content || []) await walk(c)
  }
  await walk(json)
  // Letter where it is the usual paper, A4 everywhere else.
  const paper = /-(US|CA|MX|CO|VE|CL|PH|GT|CR|PA|DO|SV|NI|PR)\b/i.test(navigator.language || '') ? 'letter' : 'a4'
  const name = fileName(title, new Set()).replace(/md$/, format)
  if (format === 'pdf') await call('shell:savePdf', { name, html: printPage(json, title, titleOf, pictures), paper })
  else await call('shell:shareFile', { name, mime: MIMES[format], base64: toB64((format === 'docx' ? toDocx : toOdt)(json, { title, titleOf, pictures, paper })) })
  return missing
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
