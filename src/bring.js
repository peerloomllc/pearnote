// Linking a device that has notes of its own: they are added to the other
// device's notebook. Linking hands over that notebook's keys (seedGroups in
// src/devices.js). This device keeps using its own notebook until it can
// write to the other one and everything is copied there, then it switches.
// `bring:now` in localDb says where the copying is, so one that was cut short
// goes on when the app opens again.

const b4a = require('b4a')
const sodium = require('sodium-universal')
const Y = require('yjs')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const wire = require('./notebookWire')
const pictures = require('./pictures')
const move = require('./move')
const { yParts, applyAll } = require('./yParts')

const NOW = 'bring:now' // { from, to, switched: when }
const DID = 'bring:note:' // + note id -> { text, marks }: what was copied of it
const AGAIN_MS = 2000
// On a phone each append takes about 40 ms, so notes go in together.
const BATCH_NOTES = 25
const BATCH_CHARS = 1000000
const BUSY = 'Your notes are still being added to your other device. Try again when that is done.'

const own = () => require('./notes').own
const hex = (buf) => b4a.toString(buf, 'hex')
const op = (o) => ({ ...o, v: wire.WIRE_VERSION })

const states = new WeakMap() // engine -> { linking: { dropTrash }, on, timer }
function stateFor (ctx) {
  if (!states.has(ctx.engine)) states.set(ctx.engine, { linking: null, on: false, timer: null })
  return states.get(ctx.engine)
}

const pending = async (ctx) => {
  try {
    return (await ctx.localDb.get(NOW))?.value || null
  } catch {
    return null
  }
}

// From the moment this device takes the other one's words until it has
// switched, its notebook does not belong with them.
const between = async (ctx) => !!stateFor(ctx).linking || !!(await pending(ctx))

async function refuseWhileBringing (ctx) {
  if (await pending(ctx)) throw new Error(BUSY)
}

// The notebook to hand to another device: the one this device is going to.
async function notebookToShare (ctx) {
  return (await pending(ctx))?.to || own().notebookId(ctx)
}

// The other notebook is open here (called while linking).
async function begin (ctx, to) {
  const from = await own().notebookId(ctx)
  if (!from || from === to) return
  await ctx.localDb.put(NOW, { from, to })
  try { ctx.emit('group:updated', {}) } catch {}
  goOn(ctx)
}

// Run from note:list, and by itself until it is done.
function goOn (ctx) {
  const s = stateFor(ctx)
  if (s.on) return
  s.on = true
  step(ctx).catch((err) => {
    try { console.warn('[pearnote] adding notes to the other device: ' + (err && err.message)) } catch {}
    return !ctx.localDb.closed && !ctx.localDb.core?.closed && !ctx.localDb.core?.closing
  }).then((again) => {
    s.on = false
    if (!again || s.timer) return
    s.timer = setTimeout(() => { s.timer = null; goOn(ctx) }, AGAIN_MS)
    if (typeof s.timer.unref === 'function') s.timer.unref()
  })
}

// Resolves true to be run again.
async function step (ctx) {
  const now = await pending(ctx)
  if (!now) return false
  if (now.switched && await own().notebookId(ctx) === now.from) await own().useNotebook(ctx, now.to, { keepOld: true })
  // Switched: the notebook may have moved on since (src/move.js).
  const toId = now.switched ? await own().notebookId(ctx) : now.to
  const from = ctx.bases.get(now.from)
  const to = ctx.bases.get(toId)
  // Not open yet, unless it was closed because this was done.
  if (!from) return now.switched && !(await move.joinedRecord(ctx, now.from)) ? finish(ctx, now) : true
  if (now.switched && await move.isRemoved(ctx)) return finish(ctx, now, from)
  if (!to) return true
  await to.update()
  const moved = (await to.view.get('moved'))?.value
  if (moved) return now.switched ? true : follow(ctx, now, moved)
  if (!to.writable) return true
  // Typing that was being saved during the switch still went to the old one.
  if (now.switched && Math.abs(Date.now() - now.switched) < AGAIN_MS) return true
  // Notes written meanwhile come along in the next round.
  for (let i = 0; i < 5 && await copy(ctx, now.from, from, toId, to, false); i++);
  if (!now.switched) {
    await ctx.localDb.put(NOW, { ...now, switched: Date.now() })
    await own().useNotebook(ctx, now.to, { keepOld: true })
    return true
  }
  if (await copy(ctx, now.from, from, toId, to, true)) return true
  return finish(ctx, now, from)
}

// The other notebook moved to new keys before this device switched to it.
async function follow (ctx, now, moved) {
  const sealed = moved.sealed && moved.sealed[hex(ctx.identity.publicKey)]
  const encryptionKey = sealed && move.unseal(sealed, ctx.identity)
  if (encryptionKey) {
    const nb = moved.newBase
    if (!ctx.bases.get(nb.groupId)) await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: nb.groupId, groupKey: nb.groupKey, encryptionKey, bootstrap: nb.bootstrap, name: 'notebook' }), announce: true })
    await ctx.localDb.put(NOW, { ...now, to: nb.groupId })
  }
  await close(ctx, now.to)
  if (encryptionKey) return true
  // Removed again already: this device goes on with its own notebook.
  await clear(ctx)
  return false
}

async function close (ctx, groupId) {
  await ctx.localDb.del('groups:joined:' + groupId).catch(() => {})
  if (ctx.bases.get(groupId)) await ctx.destroyGroup(groupId).catch(() => {})
}

async function clear (ctx) {
  const keys = []
  for await (const e of ctx.localDb.createReadStream({ gt: DID, lt: DID + '~' })) keys.push(e.key)
  for (const key of keys) await ctx.localDb.del(key)
  await ctx.localDb.del(NOW)
  try { ctx.emit('group:updated', {}) } catch {}
}

async function finish (ctx, now, from) {
  if (from) require('./seeders').dropBase(ctx, from.key).catch(() => {})
  await close(ctx, now.from)
  await clear(ctx)
  require('./seeders').pokeKeyring(ctx.engine)
  return false
}

async function rows (view, prefix) {
  const out = []
  for await (const e of view.createReadStream(wire.range(prefix))) out.push(e)
  return out
}

// A note's text, from its rows in these views ([view, prefix]).
async function textOf (...from) {
  const doc = new Y.Doc()
  let at = 0
  const list = []
  for (const [view, prefix] of from) {
    for (const e of await rows(view, prefix)) {
      list.push(e.value.data)
      if (e.value.at > at) at = e.value.at
    }
  }
  applyAll(doc, list)
  return { doc, at }
}

// Does `doc` hold anything `into` lacks? (Deletions do not show in a state
// vector.)
function adds (into, doc) {
  const both = new Y.Doc()
  Y.applyUpdate(both, Y.encodeStateAsUpdate(into))
  const before = Y.encodeStateAsUpdate(both)
  Y.applyUpdate(both, Y.encodeStateAsUpdate(doc))
  return !b4a.equals(before, Y.encodeStateAsUpdate(both))
}

function hashOf (doc) {
  const out = b4a.alloc(16)
  sodium.crypto_generichash(out, b4a.from(Y.encodeStateAsUpdate(doc)))
  return hex(out)
}

const NO_MARKS = { pin: false, trash: null, tags: [] }
async function marksOf (view, note) {
  const prefix = wire.taggedPrefix(note)
  return {
    pin: !!(await view.get('pin/' + note))?.value?.on,
    trash: (await view.get('trash/' + note))?.value?.at || null,
    tags: (await rows(view, prefix)).filter((r) => r.value.on).map((r) => r.key.slice(prefix.length)),
  }
}
function markOps (note, was, is) {
  const out = []
  if (was.pin !== is.pin) out.push(op({ type: 'pin', note, on: is.pin }))
  if (was.trash !== is.trash) out.push(op({ type: 'trash', note, at: is.trash }))
  for (const tag of is.tags) if (!was.tags.includes(tag)) out.push(op({ type: 'tagged', note, tag, on: true }))
  for (const tag of was.tags) if (!is.tags.includes(tag)) out.push(op({ type: 'tagged', note, tag, on: false }))
  return out
}

// Copy what the notebook `to` does not have yet. `all`: compare every note
// with what is there, also one that did not change since it was copied.
// Resolves how many entries it added.
async function copy (ctx, fromId, from, toId, to, all) {
  let added = 0
  let ops = []
  let chars = 0
  let did = []
  const flush = async () => {
    if (ops.length) await ctx.append(toId, ops)
    for (const [note, value] of did) await ctx.localDb.put(DID + note, value)
    added += ops.length
    ops = []
    did = []
    chars = 0
  }

  // Tags, folders, vaults and the rest first: notes point at them.
  for (const r of await rows(from.view, 'tag/')) {
    if (!r.value.deleted && !(await to.view.get(r.key))) ops.push(op({ type: 'tag', tag: r.key.slice('tag/'.length), name: r.value.name, colour: r.value.colour }))
  }
  const vaults = new Map((await move.vaultRows(from.view)).map((v) => [v.vault, v.row]))
  for (const [vault, row] of vaults) if (!(await to.view.get('vault/' + vault))) ops.push(op({ type: 'vault', vault, ...row }))
  for (const r of await rows(from.view, 'seeder/')) if (!(await to.view.get(r.key))) ops.push(op({ type: 'seeder', seederKey: r.key.slice('seeder/'.length), on: true }))
  for (const prefix of ['word/', 'word-all/']) {
    for (const r of await rows(from.view, prefix)) if (!(await to.view.get(r.key))) ops.push(op({ type: 'word', word: r.value.word, on: true, ...(prefix === 'word-all/' ? { all: true } : {}) }))
  }
  const profile = (await from.view.get('profile'))?.value
  if (profile && !(await to.view.get('profile'))) ops.push(op({ type: 'profile', name: profile.name, avatar: profile.avatar, at: profile.at }))
  await flush()
  await to.update()

  const here = new Set()
  for (const n of await rows(from.view, 'note/')) {
    const note = n.key.slice('note/'.length)
    here.add(note)
    const was = (await ctx.localDb.get(DID + note))?.value
    // A note nobody else is in (you stopped sharing it) becomes an ordinary
    // one, in the vault it is filed in: the other device has other words.
    const shared = (await from.view.get('shared/' + note))?.value
    const sharedBase = shared && ctx.bases.get(shared.baseId)
    if (shared && !sharedBase) {
      if (was) continue // closed after the switch (ensureShared in src/share.js)
      throw new Error('a note is not open yet')
    }
    const filed = shared && vaults.get((await from.view.get('filed/' + note))?.value?.vault)
    const target = filed ? ctx.bases.get(filed.baseId) : to
    if (!target) throw new Error('a vault is not open yet')
    const there = !!(await target.view.get(wire.noteKey(note)))
    if (was && !there) continue // deleted for good there since
    const { doc, at } = await textOf([from.view, wire.yPrefix(note)], ...(shared ? [[sharedBase.view, 'y/']] : []))
    const text = hashOf(doc)
    const marks = filed ? NO_MARKS : await marksOf(from.view, note)
    const same = was && was.text === text
    if (same && !all && JSON.stringify(was.marks) === JSON.stringify(marks)) continue
    const mine = []
    if (!there) mine.push(op({ type: 'note', note, created: n.value.created }))
    const had = there ? (await textOf([target.view, wire.yPrefix(note)])).doc : new Y.Doc()
    if (adds(had, doc)) {
      await pictures.rehome(ctx, shared ? shared.baseId : fromId, filed ? filed.baseId : toId, doc, new Set(pictures.images(had).map((p) => p.hash)))
      for (const data of yParts(doc, Y.encodeStateVector(had))) mine.push(op({ type: 'y', note, data, ...(at ? { at } : {}) }))
    }
    mine.push(...markOps(note, was ? was.marks : NO_MARKS, marks))
    if (!was) for (const r of await rows(from.view, 'word-note/' + note + '/')) mine.push(op({ type: 'word', word: r.value.word, on: true, note }))
    if (filed) {
      if (mine.length) await ctx.append(filed.baseId, mine)
      added += mine.length
    } else {
      ops.push(...mine)
      chars += mine.reduce((sum, o) => sum + (o.data ? o.data.length : 0), 0)
    }
    did.push([note, { text, marks }])
    if (did.length >= BATCH_NOTES || chars >= BATCH_CHARS) await flush()
  }
  // Deleted for good, or moved to a vault, after it was copied.
  const gone = []
  for await (const e of ctx.localDb.createReadStream({ gt: DID, lt: DID + '~' })) if (!here.has(e.key.slice(DID.length))) gone.push(e.key)
  for (const key of gone) {
    const note = key.slice(DID.length)
    if (await to.view.get(wire.noteKey(note))) ops.push(op({ type: 'purge', note }))
    await ctx.localDb.del(key)
  }
  await flush()
  await to.update()
  return added
}

module.exports = { begin, goOn, pending, between, refuseWhileBringing, notebookToShare, dropsTrash: (ctx) => !!stateFor(ctx).linking?.dropTrash, setLinking: (ctx, how) => { stateFor(ctx).linking = how } }
