// Sharing one note (wire protocol §9, as amended 2026-12-13). Sharing moves
// the note into a note base of its own; the notebook keeps a `shared/` row
// with its keys, so it reaches all the person's devices. Invites and joining
// run over join.js.

const Y = require('yjs')
const b4a = require('b4a')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const w = require('./noteWire')
const wire = require('./notebookWire')
const { createJoinService } = require('./join')

const hex = (buf) => b4a.toString(buf, 'hex')
const DEVICE_RESEND_MS = 5000

const notesOwn = () => require('./notes').own
const pictures = require('./pictures')

// The note's state with its pictures stored again under `toId` (the note's
// own base), so the people it is shared with can read them (wire protocol §6).
async function stateFor (ctx, doc, fromId, toId) {
  const scratch = new Y.Doc()
  Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc))
  await pictures.rehome(ctx, fromId, toId, scratch)
  return Y.encodeStateAsUpdate(scratch)
}
const devices = () => require('./devices')

// The person's identity key pair (the recovery phrase's), from device-link.
async function identity (ctx) {
  const dl = await devices().getDeviceLink(ctx)
  return dl.identity.identityKeyPair
}

// One join service per engine, started on first use.
const services = new WeakMap()
function service (ctx) {
  let s = services.get(ctx.engine)
  if (s) return s
  const join = createJoinService({
    ctx,
    identity: () => identity(ctx),
    onJoined: (baseId, welcome) => onJoined(ctx, baseId, welcome),
    log: (t) => { try { console.warn('[pearnote trace] join: ' + t) } catch {} }
  })
  s = { join, deviceSent: new Map() }
  services.set(ctx.engine, s)
  ctx.swarm.on('connection', (conn) => join.onConnection(conn))
  for (const conn of ctx.swarm.connections || []) join.onConnection(conn)
  join.resume().catch(() => {})
  return s
}

async function sharedRow (view, id) {
  return (await view.get('shared/' + id))?.value || null
}

// The joiner is in: the note goes into its notebook like any other.
async function onJoined (ctx, baseId, welcome) {
  const notes = notesOwn()
  const { base } = await notes.notebook(ctx)
  const id = welcome.noteId
  if (!(await base.view.get(wire.noteKey(id)))) await notes.append(ctx, { type: 'note', note: id, created: Date.now() })
  await notes.append(ctx, { type: 'shared', note: id, baseId, topicKey: welcome.groupKey, bootstrap: welcome.bootstrap, encryptionKey: welcome.encryptionKey, role: welcome.role })
}

// Every shared note's base open on this device, and this device admitted to
// it (it sends its device proof until a writer adds it). A note that moved
// to new keys is followed. Run from note:list.
async function ensureShared (ctx, view) {
  const s = service(ctx)
  const list = []
  for await (const e of view.createReadStream(wire.range('shared/'))) list.push({ id: e.key.slice('shared/'.length), row: e.value })
  for (let { id, row } of list) {
    if (row.role === 'removed') continue
    const moved = await followMove(ctx, id, row).catch(() => null)
    if (moved) row = moved
    if (row.role === 'removed') continue
    if (!ctx.bases.get(row.baseId)) {
      try {
        await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: row.baseId, groupKey: row.topicKey, encryptionKey: row.encryptionKey, bootstrap: row.bootstrap, name: 'note' }) })
      } catch { continue }
    }
    s.join.addBase(row.baseId)
    row = await followRole(ctx, id, row)
    if (row.role === 'viewer') continue
    const base = ctx.bases.get(row.baseId)
    if (!base || base.writable) continue
    const last = s.deviceSent.get(row.baseId)
    if (last && Date.now() - last < DEVICE_RESEND_MS) continue
    s.deviceSent.set(row.baseId, Date.now())
    const ident = await identity(ctx).catch(() => null)
    if (ident) s.join.sendDevice(row.baseId, w.deviceProof({ baseId: row.baseId, identity: ident, writerKey: hex(base.local.key) }))
  }
}

// Someone else's note moved to new keys (the owner removed a person or
// stopped sharing): open this person's sealed entry and point the notebook
// at the new base, or mark the note removed when there is none. The owner's
// own devices are never in `sealed`; they get the new row from the device
// that moved it. Returns the new row, or null when nothing moved.
async function followMove (ctx, id, row) {
  const base = ctx.bases.get(row.baseId)
  if (!base) return null
  const moved = (await base.view.get('moved'))?.value
  if (!moved) return null
  const ident = await identity(ctx)
  const me = hex(ident.publicKey)
  const note = (await base.view.get('note'))?.value
  if (!note || note.owner === me) return null
  const entry = moved.sealed && moved.sealed[me]
  const target = entry ? w.unsealFrom(entry, ident) : null
  const notes = notesOwn()
  if (!target) {
    const next = { ...row, role: 'removed' }
    await notes.append(ctx, { type: 'shared', note: id, ...next })
    return next
  }
  const next = { baseId: target.groupId, topicKey: target.groupKey, bootstrap: target.bootstrap, encryptionKey: target.encryptionKey, role: row.role }
  await notes.append(ctx, { type: 'shared', note: id, ...next })
  return next
}

// The owner changed this person's role: the notebook row follows, so all
// their devices show the note as editable or read-only.
async function followRole (ctx, id, row) {
  if (row.role === 'owner') return row
  const base = ctx.bases.get(row.baseId)
  if (!base) return row
  const ident = await identity(ctx).catch(() => null)
  const member = ident ? (await base.view.get('member/' + hex(ident.publicKey)))?.value : null
  if (!member || member.role === row.role || !['editor', 'viewer'].includes(member.role)) return row
  const next = { ...row, role: member.role }
  await notesOwn().append(ctx, { type: 'shared', note: id, ...next })
  return next
}

async function membersOf (base) {
  const out = []
  for await (const e of base.view.createReadStream(wire.range('member/'))) out.push(e.value)
  return out
}

// The owner moves a note to a new base whose keys only `keep` (member rows)
// get: the others' sealed in `move`, the owner's own devices through the
// notebook's new `shared/` row (wire protocol §9, removing someone).
async function moveNote (ctx, id, keep) {
  const notes = notesOwn()
  const { base: nb } = await notes.notebook(ctx)
  const { row, base } = await noteBaseFor(ctx, id)
  const ident = await identity(ctx)
  const me = hex(ident.publicKey)
  const note = (await base.view.get('note'))?.value
  if (!note || note.owner !== me) throw new Error('Only the person who shared this note can do that')
  if (await base.view.get('moved')) throw new Error('This note is moving. Try again in a moment.')
  if (!base.writable) throw new Error('This device is still being added to the note. Try again in a moment.')
  const doc = (await notes.noteDoc(ctx, nb.view, id)).doc
  const g = await ctx.createGroup({ name: 'note' })
  const state = await stateFor(ctx, doc, row.baseId, g.groupId)
  for (const op of w.foundingOps({ baseId: g.groupId, noteId: id, identity: ident, writerKey: hex(g.base.local.key) })) await ctx.append(g.groupId, op)
  const others = keep.filter((m) => m.identity !== me)
  for (const m of others) await ctx.append(g.groupId, w.memberOp({ baseId: g.groupId, owner: ident, identity: m.identity, role: m.role }))
  await ctx.append(g.groupId, { type: 'y', data: b4a.toString(state, 'base64'), at: Date.now(), v: wire.WIRE_VERSION })
  service(ctx).join.addBase(g.groupId)
  const rec = (await ctx.localDb.get('groups:joined:' + g.groupId))?.value
  const target = { groupId: g.groupId, groupKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey }
  await ctx.append(row.baseId, w.moveOp({ baseId: row.baseId, owner: ident, target, recipients: others.map((m) => m.identity) }))
  await notes.append(ctx, { type: 'shared', note: id, baseId: g.groupId, topicKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey, role: 'owner' })
  return { baseId: g.groupId }
}

// After removing one of your devices: every note you shared moves to new
// keys, so the removed device (which holds your 12 words) cannot add itself
// back. Run once the notebook has moved, so the new rows go to the new one.
async function moveOwnedNotes (ctx) {
  const { base: nb } = await notesOwn().notebook(ctx)
  const ids = []
  for await (const e of nb.view.createReadStream(wire.range('shared/'))) if (e.value.role === 'owner') ids.push(e.key.slice('shared/'.length))
  let failed = 0
  for (const id of ids) {
    try {
      const { base } = await noteBaseFor(ctx, id)
      await moveNote(ctx, id, await membersOf(base))
    } catch (e) {
      failed++
      try { console.warn('[pearnote] could not move a shared note: ' + (e && e.message)) } catch {}
    }
  }
  return { moved: ids.length - failed, failed }
}

async function ownerBase (ctx, id) {
  const { row, base } = await noteBaseFor(ctx, id)
  const ident = await identity(ctx)
  const note = (await base.view.get('note'))?.value
  if (!note || note.owner !== hex(ident.publicKey)) throw new Error('Only the person who shared this note can do that')
  return { row, base, ident }
}

async function noteBaseFor (ctx, id) {
  const { base: nb } = await notesOwn().notebook(ctx)
  const row = await sharedRow(nb.view, id)
  if (!row) throw new Error('This note is not shared')
  const base = ctx.bases.get(row.baseId)
  if (!base) throw new Error('This note is still opening')
  await base.update()
  return { row, base }
}

const methods = {
  // Move the note into a note base of its own.
  'note:share': async ({ id }, ctx) => {
    const notes = notesOwn()
    if (!wire.isId(id)) throw new Error('bad note id')
    const { base: nb } = await notes.notebook(ctx)
    if (!(await nb.view.get(wire.noteKey(id)))) throw new Error('no such note')
    const had = await sharedRow(nb.view, id)
    if (had) return { baseId: had.baseId }
    const ident = await identity(ctx)
    const doc = (await notes.noteDoc(ctx, nb.view, id)).doc
    if (Y.encodeStateAsUpdate(doc).length * 4 / 3 > 4 * 1024 * 1024) throw new Error('This note is too big to share')
    const g = await ctx.createGroup({ name: 'note' })
    const { groupId: nbId } = await notes.notebook(ctx)
    const state = await stateFor(ctx, doc, nbId, g.groupId)
    for (const op of w.foundingOps({ baseId: g.groupId, noteId: id, identity: ident, writerKey: hex(g.base.local.key) })) await ctx.append(g.groupId, op)
    await ctx.append(g.groupId, { type: 'y', data: b4a.toString(state, 'base64'), at: Date.now(), v: wire.WIRE_VERSION })
    service(ctx).join.addBase(g.groupId)
    const rec = (await ctx.localDb.get('groups:joined:' + g.groupId))?.value
    await notes.append(ctx, { type: 'shared', note: id, baseId: g.groupId, topicKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey, role: 'owner' })
    return { baseId: g.groupId }
  },

  // A single-use link for 24 hours. Owner only.
  'note:invite': async ({ id, role }, ctx) => {
    const { row, base } = await noteBaseFor(ctx, id)
    const ident = await identity(ctx)
    const note = (await base.view.get('note'))?.value
    if (!note || note.owner !== hex(ident.publicKey)) throw new Error('Only the person who shared this note can invite others')
    if (!base.writable) throw new Error('This device is still being added to the note. Try again in a moment.')
    const { op, inviteId, seed, expiresAt } = w.inviteOp({ baseId: row.baseId, owner: ident, role })
    await ctx.append(row.baseId, op)
    return { ...w.inviteLink({ baseId: row.baseId, groupKey: row.topicKey, inviteId, seed, owner: hex(ident.publicKey) }), expiresAt, role }
  },

  'note:join': async ({ url }, ctx) => service(ctx).join.start(url),
  'note:joins': async (args, ctx) => service(ctx).join.pending(),
  'note:cancelJoin': async ({ baseId }, ctx) => service(ctx).join.cancel(baseId),

  // Owner: make someone an editor or a viewer.
  'note:setRole': async ({ id, identity: who, role }, ctx) => {
    const { row, base, ident } = await ownerBase(ctx, id)
    if (!['editor', 'viewer'].includes(role)) throw new Error('role must be editor or viewer')
    if (!base.writable) throw new Error('This device is still being added to the note. Try again in a moment.')
    const member = (await base.view.get('member/' + who))?.value
    if (!member || member.role === 'owner') throw new Error('That person is not in this note')
    if (member.role === role) return { ok: true }
    await ctx.append(row.baseId, w.roleOp({ baseId: row.baseId, owner: ident, identity: who, role, v: (member.v || 1) + 1 }))
    return { ok: true }
  },

  // Owner: take someone out. The note moves to new keys they do not get.
  'note:removeMember': async ({ id, identity: who }, ctx) => {
    const { base, ident } = await ownerBase(ctx, id)
    const members = await membersOf(base)
    if (who === hex(ident.publicKey) || !members.some((m) => m.identity === who)) throw new Error('That person is not in this note')
    return moveNote(ctx, id, members.filter((m) => m.identity !== who))
  },

  // Owner: take everyone else out. The note stays in its own base with only
  // your devices in it.
  'note:stopSharing': async ({ id }, ctx) => {
    const { base, ident } = await ownerBase(ctx, id)
    const me = hex(ident.publicKey)
    return moveNote(ctx, id, (await membersOf(base)).filter((m) => m.identity === me))
  },

  // Someone else's note: leave it and take it off all your devices. An
  // owner cannot leave; they stop sharing instead.
  'note:leave': async ({ id }, ctx) => {
    const notes = notesOwn()
    const { base: nb } = await notes.notebook(ctx)
    const row = await sharedRow(nb.view, id)
    if (!row) throw new Error('This note is not shared')
    if (row.role === 'owner') throw new Error('You shared this note. Stop sharing it instead.')
    const base = ctx.bases.get(row.baseId)
    if (base && row.role !== 'removed') {
      const ident = await identity(ctx)
      const member = (await base.view.get('member/' + hex(ident.publicKey)))?.value
      if (member) {
        const op = w.leftOp({ baseId: row.baseId, identity: ident, member })
        // An editor's device appends it; a viewer's asks a writer online now.
        if (base.writable && row.role === 'editor') await ctx.append(row.baseId, op)
        else {
          // Tried for a few seconds; with nobody online the owner still
          // lists them until they remove them.
          for (let i = 0; i < 15 && !service(ctx).join.sendLeft(row.baseId, op.left); i++) await new Promise((resolve) => setTimeout(resolve, 200))
          await new Promise((resolve) => setTimeout(resolve, 300))
        }
      }
    }
    await notes.purge(ctx, id)
    if (base) {
      await ctx.localDb.del('groups:joined:' + row.baseId).catch(() => {})
      try { await ctx.destroyGroup(row.baseId) } catch {}
    }
    return { ok: true }
  },

  // The people in a shared note, the owner first.
  'note:members': async ({ id }, ctx) => {
    const { base } = await noteBaseFor(ctx, id)
    const ident = await identity(ctx)
    const me = hex(ident.publicKey)
    const out = []
    for await (const e of base.view.createReadStream(wire.range('member/'))) out.push({ identity: e.value.identity, role: e.value.role, you: e.value.identity === me })
    const order = { owner: 0, editor: 1, viewer: 2 }
    out.sort((a, b) => order[a.role] - order[b.role])
    return out
  }
}

module.exports = { methods, ensureShared, sharedRow, moveOwnedNotes }
