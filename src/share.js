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
// it (it sends its device proof until a writer adds it). Run from note:list.
async function ensureShared (ctx, view) {
  const s = service(ctx)
  for await (const e of view.createReadStream(wire.range('shared/'))) {
    const row = e.value
    if (!ctx.bases.get(row.baseId)) {
      try {
        await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: row.baseId, groupKey: row.topicKey, encryptionKey: row.encryptionKey, bootstrap: row.bootstrap, name: 'note' }) })
      } catch { continue }
    }
    s.join.addBase(row.baseId)
    if (row.role === 'viewer') continue
    const base = ctx.bases.get(row.baseId)
    if (!base || base.writable) continue
    const last = s.deviceSent.get(row.baseId)
    if (last && Date.now() - last < DEVICE_RESEND_MS) continue
    s.deviceSent.set(row.baseId, Date.now())
    const id = await identity(ctx).catch(() => null)
    if (id) s.join.sendDevice(row.baseId, w.deviceProof({ baseId: row.baseId, identity: id, writerKey: hex(base.local.key) }))
  }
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
    const state = Y.encodeStateAsUpdate((await notes.noteDoc(ctx, nb.view, id)).doc)
    if (state.length * 4 / 3 > 4 * 1024 * 1024) throw new Error('This note is too big to share')
    const g = await ctx.createGroup({ name: 'note' })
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

module.exports = { methods, ensureShared, sharedRow }
