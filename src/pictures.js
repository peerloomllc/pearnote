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
//
// A shared note's pictures live under its note base instead (wire protocol
// §6), so the other people can read them and never get a notebook key. Each
// device remembers which base a picture core belongs to (`where`), from the
// cores it made and the notes it lists.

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

// How deep lists and quotes in a note may be nested. Nobody nests them this
// deep; a note that does is listed as one that cannot be shown.
const MAX_DEPTH = 200
function checkDepth (depth) { if (depth > MAX_DEPTH) throw new Error('nested too deeply') }

// The pictures in a note's Y.Doc: [{ node, src, hash }].
function images (doc) {
  const out = []
  const walk = (node, depth) => {
    checkDepth(depth)
    if (node instanceof Y.XmlElement && node.nodeName === 'image') {
      const src = node.getAttribute('src')
      if (parseRef(src)) out.push({ node, src, hash: node.getAttribute('hash') || '' })
    }
    if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) for (const child of node.toArray()) walk(child, depth + 1)
  }
  walk(doc.getXmlFragment('body'), 0)
  return out
}

// One state per engine (tests run several engines in one process).
const states = new WeakMap()
function stateFor (ctx) {
  let s = states.get(ctx.engine)
  if (!s) { s = { open: new Map(), own: new Map(), fetched: new Set(), queue: [], running: 0, where: new Map() }; states.set(ctx.engine, s) }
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
      s.where.set(hex(core.key), groupId)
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

// The picture cores open for a base, for the seeder (src/seeders.js).
async function coresOf (ctx, groupId) {
  const m = stateFor(ctx).open.get(groupId)
  if (!m) return []
  const out = []
  for (const p of m.values()) { const e = await p.catch(() => null); if (e) out.push(e.core) }
  return out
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
    if (!r) continue
    if (!s.where.has(r.key)) s.where.set(r.key, groupId)
    if (s.fetched.has(k) || !sizeOk(r)) continue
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

// The base a picture core belongs to, as far as this device knows.
function baseOf (ctx, src, fallback) {
  const r = parseRef(src)
  return (r && stateFor(ctx).where.get(r.key)) || fallback
}

// Copy the pictures of a note's doc from one base into this device's core
// for another, and point the nodes there (a notebook move, sharing a note or
// moving a note base). Each picture is read from the base it is known to
// belong to, else `fromId`. Pictures already under `toId` or whose hash is in
// `skip` are left alone. A picture this device cannot get keeps its old
// reference.
async function rehome (ctx, fromId, toId, doc, skip = new Set()) {
  const done = new Map() // old src -> new src
  for (const { node, src, hash } of images(doc)) {
    if (skip.has(hash)) continue
    const from = baseOf(ctx, src, fromId)
    if (from === toId) continue
    if (!done.has(src)) {
      try { done.set(src, (await put(ctx, toId, await get(ctx, from, src, hash))).src) } catch { done.set(src, null) }
    }
    const to = done.get(src)
    if (to) doc.transact(() => node.setAttribute('src', to))
  }
}

const methods = {
  // { base64, note } -> { src, hash, size }: store a picture the UI has
  // shrunk, under the note's own base when the note is shared, else under
  // the vault the note is in.
  'picture:add': async ({ base64, note }, ctx) => {
    if (typeof base64 !== 'string' || !base64) throw new Error('No picture')
    const { groupId } = await require('./notes').own.spaceOf(ctx, note)
    const { base } = await require('./notes').own.notebook(ctx)
    const row = note ? (await base.view.get('shared/' + note))?.value : null
    const to = row && (row.role === 'owner' || row.role === 'editor') && ctx.bases.get(row.baseId) ? row.baseId : groupId
    return put(ctx, to, b4a.from(base64, 'base64'))
  },
  // { note, state } -> { state }: a note state (an earlier version, or a
  // template) with its pictures stored again under the base `note` lives in,
  // so everyone who can open the note can open them (wire protocol §6).
  'picture:rehome': async ({ note, state }, ctx) => {
    if (typeof state !== 'string') throw new Error('bad state')
    const { groupId } = await require('./notes').own.spaceOf(ctx, note)
    const { base } = await require('./notes').own.notebook(ctx)
    const row = note ? (await base.view.get('shared/' + note))?.value : null
    const to = row && (row.role === 'owner' || row.role === 'editor') && ctx.bases.get(row.baseId) ? row.baseId : groupId
    const doc = new Y.Doc()
    Y.applyUpdate(doc, b4a.from(state, 'base64'))
    await rehome(ctx, groupId, to, doc)
    return { state: b4a.toString(Y.encodeStateAsUpdate(doc), 'base64') }
  },
  // { src, hash } -> { base64 }
  'picture:get': async ({ src, hash }, ctx) => {
    const { groupId } = await require('./notes').own.space(ctx)
    return { base64: b4a.toString(await get(ctx, baseOf(ctx, src, groupId), src, hash), 'base64') }
  },
}

module.exports = { methods, coresOf, put, get, fetchAll, rehome, baseOf, images, checkDepth, parseRef, hashOf, pictureKey, MAX_BYTES, TOO_BIG }
