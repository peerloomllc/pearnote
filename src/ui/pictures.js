// Pictures in notes (wire protocol §6): shrinking before they are stored, a
// cache of fetched pictures and the `image` node that shows one. Shrinking
// is PearOffice's (pearoffice/src/ui/doc/pictures.js). The node holds only
// src (where the bytes are), hash, mime, width, height and alt.

import { Node, mergeAttributes } from '@tiptap/core'
import { call } from './ipc.js'

const MAX_BYTES = 1024 * 1024 // src/pictures.js
export const TOO_BIG = 'This picture is too big to add, even after shrinking it. Try a smaller one.'
const LONG_SIDE = 1600
const QUALITY = 0.8
const MIMES = ['image/jpeg', 'image/png', 'image/webp', 'image/gif']
const RETRY_MS = 15000

const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s) }
const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

// SVG is never added (it can carry scripts).
export const isPicture = (type) => /^image\//.test(type || '') && !/svg/.test(type)

export async function decode (blob) {
  if (typeof window.createImageBitmap === 'function') {
    try { return await window.createImageBitmap(blob) } catch {}
  }
  const url = URL.createObjectURL(blob)
  try {
    return await new Promise((resolve, reject) => {
      const i = new window.Image()
      i.onload = () => resolve(i)
      i.onerror = () => reject(new Error('That file is not a picture PearNote can read.'))
      i.src = url
    })
  } finally { URL.revokeObjectURL(url) }
}

const encode = (canvas, type, q) => new Promise((resolve) => canvas.toBlob(resolve, type, q))

// A picture made ready to store: at most 1600 pixels on the long side, the
// smallest of WebP and JPEG at 0.8 (and PNG for a PNG). Drawing through a
// canvas applies the EXIF orientation and drops the EXIF, location included.
// -> { bytes, mime, width, height }
export async function preparePicture (blob, type = blob.type) {
  if (!isPicture(type)) throw new Error('This kind of picture cannot be added.')
  const img = await decode(blob)
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  if (!iw || !ih) throw new Error('That file is not a picture PearNote can read.')
  const scale = Math.min(1, LONG_SIDE / Math.max(iw, ih))
  const w = Math.max(1, Math.round(iw * scale))
  const h = Math.max(1, Math.round(ih * scale))
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  canvas.getContext('2d').drawImage(img, 0, 0, w, h)
  if (img.close) img.close()
  const out = []
  const webp = await encode(canvas, 'image/webp', QUALITY)
  if (webp && webp.type === 'image/webp') out.push(webp)
  if (type === 'image/png') {
    const png = await encode(canvas, 'image/png')
    if (png) out.push(png)
  }
  // JPEG has no transparency: put the picture on white.
  const flat = document.createElement('canvas')
  flat.width = w
  flat.height = h
  const fg = flat.getContext('2d')
  fg.fillStyle = '#ffffff'
  fg.fillRect(0, 0, w, h)
  fg.drawImage(canvas, 0, 0)
  const jpeg = await encode(flat, 'image/jpeg', QUALITY)
  if (jpeg) out.push(jpeg)
  if (!out.length) throw new Error('That file is not a picture PearNote can read.')
  const best = out.reduce((a, b) => (b.size < a.size ? b : a))
  if (best.size > MAX_BYTES) throw new Error(TOO_BIG)
  return { bytes: new Uint8Array(await best.arrayBuffer()), mime: best.type, width: w, height: h }
}

// Fetched pictures for this session: src -> Promise<Blob>.
const blobs = new Map()
const urls = new Map()
const blobOf = (bytes, mime) => new Blob([bytes], { type: MIMES.includes(mime) ? mime : 'application/octet-stream' })
function keep (src, b) {
  const u = b.then((x) => URL.createObjectURL(x))
  blobs.set(src, b)
  urls.set(src, u)
  u.catch(() => { if (urls.get(src) === u) { urls.delete(src); blobs.delete(src) } })
}
export function pictureUrl (attrs) {
  if (!urls.has(attrs.src)) keep(attrs.src, call('picture:get', { src: attrs.src, hash: attrs.hash }).then((r) => blobOf(fromB64(r.base64), attrs.mime)))
  return urls.get(attrs.src)
}
// The picture's bytes, for export.
export async function pictureBytes (attrs) {
  pictureUrl(attrs)
  return new Uint8Array(await (await blobs.get(attrs.src)).arrayBuffer())
}

// Store a picture (a Blob from the photo picker, the clipboard or an import)
// and give the attributes of its node. `note`: the note it goes in, so a
// shared note's pictures are stored where the people in it can read them.
export async function storePicture (blob, type = blob.type, alt = '', note = null) {
  const p = await preparePicture(blob, type)
  const { src, hash } = await call('picture:add', { base64: toB64(p.bytes), note })
  keep(src, Promise.resolve(blobOf(p.bytes, p.mime)))
  return { src, hash, mime: p.mime, width: p.width, height: p.height, alt }
}

const attr = (name, parse = (v) => v) => ({ default: null, parseHTML: (el) => { const v = el.getAttribute('data-' + name); return v == null ? null : parse(v) }, renderHTML: (a) => (a[name] == null ? {} : { ['data-' + name]: a[name] }) })
const num = (v) => (Number.isFinite(Number(v)) ? Number(v) : null)

export const Picture = Node.create({
  name: 'image',
  group: 'block',
  atom: true,
  draggable: false,
  selectable: true,
  addAttributes () {
    return {
      src: attr('src'),
      hash: attr('hash'),
      mime: attr('mime'),
      width: attr('width', num),
      height: attr('height', num),
      alt: { default: '', parseHTML: (el) => el.getAttribute('alt') || '', renderHTML: (a) => (a.alt ? { alt: a.alt } : {}) },
    }
  },
  // No src on the <img>: a copy pasted elsewhere fetches nothing.
  parseHTML () { return [{ tag: 'img[data-src]' }] },
  renderHTML ({ HTMLAttributes }) { return ['img', mergeAttributes(HTMLAttributes)] },
  addNodeView () {
    return ({ node }) => {
      const a = node.attrs
      const dom = document.createElement('div')
      dom.className = 'picture'
      if (a.width && a.height) dom.style.aspectRatio = a.width + ' / ' + a.height
      if (a.width) dom.style.maxWidth = a.width + 'px'
      const label = document.createElement('span')
      label.textContent = 'Picture loading'
      dom.appendChild(label)
      let gone = false
      let timer = null
      const show = () => {
        pictureUrl(a).then((url) => {
          if (gone) return
          const img = document.createElement('img')
          img.src = url
          img.alt = a.alt || ''
          dom.replaceChildren(img)
          dom.classList.add('loaded')
        }, () => {
          if (gone) return
          label.textContent = 'This picture is not available yet'
          timer = setTimeout(show, RETRY_MS)
        })
      }
      show()
      return { dom, update: (n) => n.type.name === 'image' && n.attrs.src === a.src, destroy: () => { gone = true; clearTimeout(timer) } }
    }
  },
})
