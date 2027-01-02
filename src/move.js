// Removing a device moves the notebook to a new base whose key only the
// devices that stay can open (wire protocol, amendment 2026-12-13).
//
// The removing device copies the notebook's current state into a new base
// and appends `move` to the old one, with the new base's encryption key
// sealed to each staying device's core identity key. A staying device follows
// once it can write to the new base: until then it keeps using the old one,
// and anything it wrote there that the copy missed is carried across when it
// switches. A device with no sealed entry was removed.

const Y = require('yjs')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const wire = require('./notebookWire')
const pictures = require('./pictures')
const { yParts } = require('./yParts')

const REMOVED = 'local:removed'

function seal (encryptionKeyHex, ed25519PubHex) {
  const pk = b4a.alloc(sodium.crypto_box_PUBLICKEYBYTES)
  sodium.crypto_sign_ed25519_pk_to_curve25519(pk, b4a.from(ed25519PubHex, 'hex'))
  const msg = b4a.from(encryptionKeyHex, 'hex')
  const out = b4a.alloc(msg.length + sodium.crypto_box_SEALBYTES)
  sodium.crypto_box_seal(out, msg, pk)
  return b4a.toString(out, 'base64')
}

function unseal (sealedB64, identity) {
  try {
    const pk = b4a.alloc(sodium.crypto_box_PUBLICKEYBYTES)
    const sk = b4a.alloc(sodium.crypto_box_SECRETKEYBYTES)
    sodium.crypto_sign_ed25519_pk_to_curve25519(pk, identity.publicKey)
    sodium.crypto_sign_ed25519_sk_to_curve25519(sk, identity.secretKey)
    const box = b4a.from(sealedB64, 'base64')
    if (box.length <= sodium.crypto_box_SEALBYTES) return null
    const out = b4a.alloc(box.length - sodium.crypto_box_SEALBYTES)
    return sodium.crypto_box_seal_open(out, box, pk, sk) ? b4a.toString(out, 'hex') : null
  } catch { return null }
}

const hex = (buf) => b4a.toString(buf, 'hex')

async function rows (view, prefix) {
  const out = []
  for await (const e of view.createReadStream(wire.range(prefix))) out.push(e)
  return out
}

async function joinedRecord (ctx, groupId) {
  return (await ctx.localDb.get('groups:joined:' + groupId).catch(() => null))?.value || null
}

// A note's text as one Yjs document, built from its `y/` rows in a view.
async function docOf (view, id) {
  const doc = new Y.Doc()
  let at = 0
  for (const e of await rows(view, wire.yPrefix(id))) {
    try {
      const scratch = new Y.Doc()
      Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc))
      Y.applyUpdate(scratch, b4a.from(e.value.data, 'base64'))
      Y.applyUpdate(doc, b4a.from(e.value.data, 'base64'))
    } catch {}
    if (e.value.at > at) at = e.value.at
  }
  return { doc, at }
}

const op = (o) => ({ ...o, v: wire.WIRE_VERSION })

// Copy every note, pin, trash, tag and tagged row from one view into a group,
// with each note's pictures stored again under the new base's key.
async function copyInto (ctx, fromView, groupId, fromId) {
  for (const t of await rows(fromView, 'tag/')) {
    const tag = t.key.slice(4)
    if (t.value.deleted) continue
    await ctx.append(groupId, op({ type: 'tag', tag, name: t.value.name, colour: t.value.colour }))
  }
  for (const n of await rows(fromView, 'note/')) {
    const note = n.key.slice(5)
    await ctx.append(groupId, op({ type: 'note', note, created: n.value.created }))
    const { doc, at } = await docOf(fromView, note)
    // A shared note's pictures stay under its note base.
    if (fromId && !(await fromView.get('shared/' + note))) await pictures.rehome(ctx, fromId, groupId, doc)
    for (const data of yParts(doc)) await ctx.append(groupId, op({ type: 'y', note, data, ...(at ? { at } : {}) }))
    const pin = (await fromView.get('pin/' + note))?.value
    if (pin && pin.on) await ctx.append(groupId, op({ type: 'pin', note, on: true }))
    const trash = (await fromView.get('trash/' + note))?.value
    if (trash) await ctx.append(groupId, op({ type: 'trash', note, at: trash.at }))
    for (const g of await rows(fromView, wire.taggedPrefix(note))) {
      if (g.value.on) await ctx.append(groupId, op({ type: 'tagged', note, tag: g.key.slice(wire.taggedPrefix(note).length), on: true }))
    }
    await copyShared(ctx, fromView, groupId, note)
  }
  await copySeeders(ctx, fromView, groupId)
}

// The seeders this person uses (wire protocol §10), whether the keyring is
// off (proposals/2026-12-14-restore-from-seeder.md) and their profile.
async function copySeeders (ctx, fromView, groupId, toView = null) {
  for (const r of await rows(fromView, 'seeder/')) {
    const seederKey = r.key.slice(7)
    if (!toView || !(await toView.get('seeder/' + seederKey))) await ctx.append(groupId, op({ type: 'seeder', seederKey, on: true }))
  }
  if ((await fromView.get('keyring'))?.value?.off && !(toView && await toView.get('keyring'))) await ctx.append(groupId, op({ type: 'keyring', off: true }))
  // Your name and picture (proposals/2026-12-14-profiles.md).
  const profile = (await fromView.get('profile'))?.value
  if (profile && !(toView && await toView.get('profile'))) await ctx.append(groupId, op({ type: 'profile', name: profile.name, avatar: profile.avatar, at: profile.at }))
  // A vault's name and theme, and the vault each shared note is filed in
  // (proposals/2026-12-16-vaults.md).
  const settings = (await fromView.get('settings'))?.value
  if (settings && !(toView && await toView.get('settings'))) await ctx.append(groupId, op({ type: 'settings', name: settings.name, theme: settings.theme, ...(settings.look ? { look: settings.look } : {}) }))
  for (const r of await rows(fromView, 'filed/')) {
    if (!toView || !(await toView.get(r.key))) await ctx.append(groupId, op({ type: 'filed', note: r.key.slice('filed/'.length), vault: r.value.vault }))
  }
  // Spelling dictionaries (proposals/2026-12-18-spelling-dictionaries.md).
  for (const prefix of ['word/', 'word-all/', 'word-note/']) {
    for (const r of await rows(fromView, prefix)) {
      if (toView && await toView.get(r.key)) continue
      await ctx.append(groupId, op({ type: 'word', word: r.value.word, on: true, ...(prefix === 'word-all/' ? { all: true } : {}), ...(prefix === 'word-note/' ? { note: r.key.split('/')[1] } : {}) }))
    }
  }
}

// A shared note's keys (its note base stays as it is).
async function copyShared (ctx, fromView, groupId, note, toView = null) {
  const s = (await fromView.get('shared/' + note))?.value
  if (!s || (toView && await toView.get('shared/' + note))) return
  await ctx.append(groupId, op({ type: 'shared', note, ...s }))
}

// What a device wrote to the old base that the new one lacks: text edits and
// whole notes, with pictures the new base does not have yet stored again
// under its key.
async function carryOver (ctx, fromView, groupId, toView, fromId) {
  for (const n of await rows(fromView, 'note/')) {
    const note = n.key.slice(5)
    const { doc: oldDoc, at } = await docOf(fromView, note)
    const exists = !!(await toView.get(wire.noteKey(note)))
    if (!exists) await ctx.append(groupId, op({ type: 'note', note, created: n.value.created }))
    const { doc: newDoc } = exists ? await docOf(toView, note) : { doc: new Y.Doc() }
    if (fromId && !(await fromView.get('shared/' + note))) await pictures.rehome(ctx, fromId, groupId, oldDoc, new Set(pictures.images(newDoc).map((p) => p.hash)))
    const diff = Y.encodeStateAsUpdate(oldDoc, Y.encodeStateVector(newDoc))
    const empty = Y.encodeStateAsUpdate(new Y.Doc())
    if (!b4a.equals(diff, empty) && diff.length > 2) {
      for (const data of yParts(oldDoc, Y.encodeStateVector(newDoc))) await ctx.append(groupId, op({ type: 'y', note, data, ...(at ? { at } : {}) }))
    }
    await copyShared(ctx, fromView, groupId, note, toView)
  }
  await copySeeders(ctx, fromView, groupId, toView)
  const copied = (await fromView.get('moved'))?.value?.copied
  if (copied) await carryMarks(ctx, fromView, groupId, toView, copied)
}

// Pins, trash and tags changed in the old base that the copy missed:
// carried where the old base differs from the new one as copied (its view
// at version `copied`) and the new one has not changed them since.
const MARKS = ['tag/', 'pin/', 'trash/', 'tagged/']
function mark (key, value) {
  if (!value) return null
  if (key.startsWith('tag/')) return value.deleted ? null : value
  if (key.startsWith('pin/') || key.startsWith('tagged/')) return value.on ? value : null
  return value
}
async function carryMarks (ctx, fromView, groupId, toView, copied) {
  const then = toView.checkout(copied)
  try {
    for (const prefix of MARKS) {
      const keys = new Set()
      for (const e of await rows(fromView, prefix)) keys.add(e.key)
      for (const e of await rows(then, prefix)) keys.add(e.key)
      for (const key of keys) {
        const old = mark(key, (await fromView.get(key))?.value)
        const was = JSON.stringify(mark(key, (await then.get(key))?.value))
        if (JSON.stringify(old) === was || JSON.stringify(mark(key, (await toView.get(key))?.value)) !== was) continue
        const [, a, b] = key.split('/')
        // A note purged in the old base stays gone (its trash row carries).
        if (prefix !== 'tag/' && !(await fromView.get(wire.noteKey(a)))) continue
        if (prefix === 'tag/') await ctx.append(groupId, op(old ? { type: 'tag', tag: a, name: old.name, colour: old.colour } : { type: 'tag', tag: a, deleted: true }))
        else if (prefix === 'pin/') await ctx.append(groupId, op({ type: 'pin', note: a, on: !!old }))
        else if (prefix === 'trash/') await ctx.append(groupId, op({ type: 'trash', note: a, at: old ? old.at : null }))
        else await ctx.append(groupId, op({ type: 'tagged', note: a, tag: b, on: !!old }))
      }
    }
  } finally {
    await then.close().catch(() => {})
  }
}

// The removing device: new base, copy, `move` sealed to `stay` (core
// identity keys of the devices that stay), then switch to it.
async function moveNotebook (ctx, notes, stay) {
  const { groupId: oldId, base: oldBase } = await notes.notebook(ctx)
  await oldBase.update()
  const g = await ctx.createGroup({ name: 'notebook' })
  await copyInto(ctx, oldBase.view, g.groupId, oldId)
  // Every vault moves too, its new keys only in the new notebook. (Called
  // through the exports so a test can play a 1.0.0 build, which does not.)
  await module.exports.moveVaults(ctx, await vaultRows(oldBase.view), g.groupId)
  // How far the copy got, so a device that follows can tell what it missed.
  await g.base.update()
  const copied = g.base.view.version
  const rec = await joinedRecord(ctx, g.groupId)
  if (!rec || !rec.encryptionKey || !rec.bootstrap || !rec.groupKey) throw new Error('the new notebook has no keys')
  const me = hex(ctx.identity.publicKey)
  const sealed = {}
  for (const pk of stay) if (pk && pk !== me) sealed[pk] = seal(rec.encryptionKey, pk)
  // Appended even with no entries (the last other device was removed), so the
  // removed device learns it was removed.
  await ctx.append(oldId, op({ type: 'move', newBase: { groupId: rec.groupId, groupKey: rec.groupKey, bootstrap: rec.bootstrap }, sealed, at: Date.now(), copied }))
  await notes.useNotebook(ctx, g.groupId, { keepOld: true })
  require('./seeders').dropBase(ctx, oldBase.key).catch(() => {})
  return { from: oldId, to: g.groupId }
}

// A staying device: has the notebook moved? Follow it once this device can
// write there. Returns 'none', 'waiting', 'moved' or 'removed'.
const following = new WeakMap()
async function followMove (ctx, notes) {
  if (following.get(ctx.engine)) return 'waiting'
  const oldId = await notes.notebookId(ctx)
  const oldBase = oldId ? ctx.bases.get(oldId) : null
  if (!oldBase) return 'none'
  let moved
  try {
    moved = (await oldBase.view.get('moved', { update: false, wait: false }))?.value
  } catch (err) {
    if (err && err.code === 'BLOCK_NOT_AVAILABLE') return 'waiting'
    throw err
  }
  if (!moved) {
    // Removed before and linked again since.
    if (await isRemoved(ctx)) await ctx.localDb.del(REMOVED).catch(() => {})
    return 'none'
  }
  const entry = moved.sealed && moved.sealed[hex(ctx.identity.publicKey)]
  if (!entry) {
    await ctx.localDb.put(REMOVED, { at: moved.at }).catch(() => {})
    return 'removed'
  }
  const encryptionKey = unseal(entry, ctx.identity)
  if (!encryptionKey) return 'removed'
  const nb = moved.newBase
  following.set(ctx.engine, true)
  try {
    if (!ctx.bases.get(nb.groupId)) {
      await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: nb.groupId, groupKey: nb.groupKey, encryptionKey, bootstrap: nb.bootstrap, name: 'notebook' }), announce: true })
    }
    const base = ctx.bases.get(nb.groupId)
    if (!base) return 'waiting'
    await base.update()
    if (!base.writable) return 'waiting'
    await carryOver(ctx, oldBase.view, nb.groupId, base.view, oldId)
    await notes.useNotebook(ctx, nb.groupId, { keepOld: true })
    require('./seeders').dropBase(ctx, oldBase.key).catch(() => {})
    await followVaults(ctx, oldBase.view, nb.groupId, base)
    return 'moved'
  } finally {
    following.delete(ctx.engine)
  }
}

// Vaults (proposals/2026-12-16-vaults.md §5). Each vault moves to new keys
// with the notebook; the new keys are only in the new notebook. A device
// carries what it wrote to an old vault into the new one once it can write
// there, then closes the old one.
const CARRY = 'vault:carry:'

async function vaultRows (view) {
  return (await rows(view, 'vault/')).map((e) => ({ vault: e.key.slice('vault/'.length), row: e.value }))
}

async function openVault (ctx, row) {
  if (!ctx.bases.get(row.baseId)) {
    await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: row.baseId, groupKey: row.topicKey, encryptionKey: row.encryptionKey, bootstrap: row.bootstrap, name: 'vault' }) }).catch(() => {})
  }
  return ctx.bases.get(row.baseId) || null
}

// Copy each vault into a new base and add its keys to the notebook
// `groupId`. A vault this device cannot open keeps its keys. When another
// device already moved the same vault (both repairing an old build's move),
// the first `vault` op stands and this copy is dropped.
const GONE_MS = 30 * 24 * 60 * 60 * 1000 // a deleted vault past its 30 days in the Trash
async function moveVaults (ctx, list, groupId) {
  for (const { vault, row } of list) {
    const old = row.deleted && Date.now() - row.deleted.at > GONE_MS ? null : await openVault(ctx, row)
    if (!old) { await ctx.append(groupId, op({ type: 'vault', vault, ...row })); continue }
    await old.update()
    const g = await ctx.createGroup({ name: 'vault' })
    await copyInto(ctx, old.view, g.groupId, row.baseId)
    const rec = await joinedRecord(ctx, g.groupId)
    await ctx.append(groupId, op({ type: 'vault', vault, baseId: g.groupId, topicKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey }))
    await ctx.localDb.put(CARRY + vault, { from: row.baseId })
    const nb = ctx.bases.get(groupId)
    if (nb) {
      await nb.update()
      const won = (await nb.view.get('vault/' + vault))?.value
      if (won && won.baseId !== g.groupId) { try { await ctx.destroyGroup(g.groupId) } catch {} }
    }
  }
}

// After following a notebook move: the vaults that moved with it are carried
// over; any the new notebook lacks (an old build moved it, or a vault made
// in the old one after the copy) are moved here.
async function followVaults (ctx, oldView, groupId, base) {
  const missing = []
  for (const v of await vaultRows(oldView)) {
    const now = (await base.view.get('vault/' + v.vault))?.value
    if (!now) missing.push(v)
    else if (now.baseId !== v.row.baseId && ctx.bases.get(v.row.baseId)) await ctx.localDb.put(CARRY + v.vault, { from: v.row.baseId })
  }
  if (missing.length) await moveVaults(ctx, missing, groupId)
}

async function carryVaults (ctx, notes) {
  const { base: nb } = await notes.notebook(ctx)
  const pending = []
  for await (const e of ctx.localDb.createReadStream({ gt: CARRY, lt: CARRY + '~' })) pending.push(e)
  for (const e of pending) {
    const vault = e.key.slice(CARRY.length)
    const row = (await nb.view.get('vault/' + vault))?.value
    const old = ctx.bases.get(e.value.from)
    if (!row || row.baseId === e.value.from || !old) { await ctx.localDb.del(e.key); continue }
    const to = await openVault(ctx, row)
    if (!to) continue
    await to.update()
    if (!to.writable) continue
    await old.update()
    await carryOver(ctx, old.view, row.baseId, to.view, e.value.from)
    await ctx.localDb.del(e.key)
    require('./seeders').dropBase(ctx, old.key).catch(() => {})
    try { await ctx.destroyGroup(e.value.from) } catch {}
  }
}

async function isRemoved (ctx) {
  return !!(await ctx.localDb.get(REMOVED).catch(() => null))?.value
}

module.exports = { seal, unseal, moveNotebook, followMove, isRemoved, copyInto, carryOver, joinedRecord, moveVaults, vaultRows, carryVaults }
