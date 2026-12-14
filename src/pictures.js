// Pictures in notes (wire protocol §6), PearOffice's design per notebook
// instead of per file (pearoffice/src/worklet/pictures.js).
//
// Each device has one picture core per notebook base: a Hyperblobs core named
// pictures/<groupId>, encrypted with a key derived from the base's encryption
// key, so only the person's own devices can read it. A note's `image` node
// holds only `src` ("<core key hex>:<blockOffset>.<blockLength>.<byteOffset>.<byteLength>")
// and the BLAKE2b hash of the bytes, checked on every read.
//
// Every own device downloads every picture its notes reference, for offline
// use, 4 at a time, each given up after 60 s.

const Y = require('yjs')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const Hyperblobs = require('hyperblobs')

const MAX_BYTES = 1024 * 1024 // per picture, after the UI shrank it
const MAX_FETCH = 2 * 1024 * 1024 // a reference to more than this is not downloaded
const BLOCK = 64 * 1024 // Hyperblobs' block size
const GET_TIMEOUT_MS = 20000
const FETCH_AT_ONCE = 4
const FETCH_TIMEOUT_MS = 60000
const TOO_BIG = 'This picture is too big to add, even after shrinking it. Try a smaller one.'

const hex = (buf) => b4a.toString(buf, 'hex')

function pictureKey (encryptionKey) {
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, b4a.from('pearnote/pictures/1'), encryptionKey)
  return out
}

function hashOf (bytes) {
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, bytes)
  return hex(out)
}

function formatRef (key, id) {
  return hex(key) + ':' + [id.blockOffset, id.blockLength, id.byteOffset, id.byteLength].join('.')
}

function parseRef (src) {
  const m = /^([0-9a-f]{64}):(\d{1,12})\.(\d{1,12})\.(\d{1,15})\.(\d{1,12})$/.exec(String(src || ''))
  if (!m) return null
  return { key: m[1], id: { blockOffset: Number(m[2]), blockLength: Number(m[3]), byteOffset: Number(m[4]), byteLength: Number(m[5]) } }
}

// A reference within the size limit whose blocks fit its size.
function sizeOk (r) {
  const len = r.id.byteLength
  return len >= 1 && len <= MAX_FETCH && r.id.blockLength >= 1 && r.id.blockLength <= Math.ceil(len / BLOCK) + 1
}

// The pictures in a note's Y.Doc: [{ node, src, hash }].
function images (doc) {
  const out = []
  const walk = (node) => {
    if (node instanceof Y.XmlElement && node.nodeName === 'image') {
      const src = node.getAttribute('src')
      if (parseRef(src)) out.push({ node, src, hash: node.getAttribute('hash') || '' })
    }
    if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) for (const child of node.toArray()) walk(child)
  }
  walk(doc.getXmlFragment('body'))
  return out
}

// One state per engine (tests run several engines in one process).
const states = new WeakMap()
function stateFor (ctx) {
  let s = states.get(ctx.engine)
  if (!s) { s = { open: new Map(), own: new Map(), fetched: new Set(), queue: [], running: 0 }; states.set(ctx.engine, s) }
  return s
}

function encryptionOf (ctx, groupId) {
  const base = ctx.bases.get(groupId)
  if (!base || !base.encryptionKey) throw new Error('This notebook is not open')
  return { key: pictureKey(base.encryptionKey) }
}

function coresFor (s, groupId) {
  let m = s.open.get(groupId)
  if (!m) s.open.set(groupId, (m = new Map()))
  return m
}

// This device's picture core for a notebook base, made on first use.
function own (ctx, groupId) {
  const s = stateFor(ctx)
  if (!s.own.has(groupId)) {
    const p = (async () => {
      const core = ctx.store.get({ name: 'pictures/' + groupId, encryption: encryptionOf(ctx, groupId) })
      await core.ready()
      const entry = { core, blobs: new Hyperblobs(core) }
      coresFor(s, groupId).set(hex(core.key), Promise.resolve(entry))
      return entry
    })()
    p.catch(() => s.own.delete(groupId))
    s.own.set(groupId, p)
  }
  return s.own.get(groupId)
}

// Any own device's picture core for a notebook base, opened by key.
async function byKey (ctx, groupId, keyHex) {
  const s = stateFor(ctx)
  const m = coresFor(s, groupId)
  if (!m.has(keyHex)) {
    const mine = await own(ctx, groupId)
    if (hex(mine.core.key) === keyHex) return mine
    const core = ctx.store.get({ key: b4a.from(keyHex, 'hex'), encryption: encryptionOf(ctx, groupId) })
    const p = core.ready().then(() => ({ core, blobs: new Hyperblobs(core) }))
    p.catch(() => m.delete(keyHex))
    m.set(keyHex, p)
  }
  return m.get(keyHex)
}

// Store a picture in this device's core for the notebook base.
async function put (ctx, groupId, bytes) {
  if (!bytes.byteLength || bytes.byteLength > MAX_BYTES) throw new Error(TOO_BIG)
  const { core, blobs } = await own(ctx, groupId)
  const id = await blobs.put(bytes)
  return { src: formatRef(core.key, id), hash: hashOf(bytes), size: bytes.byteLength }
}

// A picture's bytes, checked against its hash.
async function get (ctx, groupId, src, hash, { timeout = GET_TIMEOUT_MS } = {}) {
  const r = parseRef(src)
  if (!r) throw new Error('This picture reference is not valid')
  if (!sizeOk(r)) throw new Error('This picture is too big to show')
  const { blobs } = await byKey(ctx, groupId, r.key)
  const bytes = await blobs.get(r.id, { timeout }).catch(() => null)
  if (!bytes) throw new Error('This picture is not available yet')
  if (bytes.byteLength !== r.id.byteLength || hashOf(bytes) !== String(hash || '')) throw new Error('This picture does not match its note and was not shown')
  return bytes
}

// Download every picture in `pics` ([{ src }]) in the background.
function fetchAll (ctx, groupId, pics) {
  const s = stateFor(ctx)
  for (const { src } of pics) {
    const k = groupId + ' ' + src
    const r = parseRef(src)
    if (s.fetched.has(k) || !r || !sizeOk(r)) continue
    s.fetched.add(k)
    s.queue.push({ groupId, r })
  }
  pump(ctx, s)
}

function pump (ctx, s) {
  while (s.running < FETCH_AT_ONCE && s.queue.length) {
    const { groupId, r } = s.queue.shift()
    s.running++
    fetchOne(ctx, groupId, r).catch(() => {}).finally(() => { s.running--; pump(ctx, s) })
  }
}

async function fetchOne (ctx, groupId, r) {
  if (!ctx.bases.get(groupId)) return
  const { core } = await byKey(ctx, groupId, r.key)
  const range = core.download({ start: r.id.blockOffset, end: r.id.blockOffset + r.id.blockLength })
  let timer = null
  const gaveUp = new Promise((resolve) => { timer = setTimeout(() => resolve(false), FETCH_TIMEOUT_MS); if (timer.unref) timer.unref() })
  const ok = await Promise.race([range.done().then(() => true, () => false), gaveUp])
  clearTimeout(timer)
  if (!ok) { try { range.destroy() } catch {} }
}

// Copy the pictures of a note's doc from one notebook base into this
// device's core for another, and point the nodes there (a move, wire
// protocol amendment 2026-12-13). Pictures whose hash is in `skip` are left
// alone. A picture this device cannot get keeps its old reference.
async function rehome (ctx, fromId, toId, doc, skip = new Set()) {
  const done = new Map() // old src -> new src
  for (const { node, src, hash } of images(doc)) {
    if (skip.has(hash)) continue
    if (!done.has(src)) {
      try { done.set(src, (await put(ctx, toId, await get(ctx, fromId, src, hash))).src) } catch { done.set(src, null) }
    }
    const to = done.get(src)
    if (to) doc.transact(() => node.setAttribute('src', to))
  }
}

const methods = {
  // { base64 } -> { src, hash, size }: store a picture the UI has shrunk.
  'picture:add': async ({ base64 }, ctx) => {
    if (typeof base64 !== 'string' || !base64) throw new Error('No picture')
    const { groupId } = await require('./notes').own.notebook(ctx)
    return put(ctx, groupId, b4a.from(base64, 'base64'))
  },
  // { src, hash } -> { base64 }
  'picture:get': async ({ src, hash }, ctx) => {
    const { groupId } = await require('./notes').own.notebook(ctx)
    return { base64: b4a.toString(await get(ctx, groupId, src, hash), 'base64') }
  },
}

module.exports = { methods, put, get, fetchAll, rehome, images, parseRef, hashOf, pictureKey, MAX_BYTES, TOO_BIG }
