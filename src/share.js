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
// A leave no writer has taken yet is given up after this long.
const LEFT_GIVE_UP_MS = 30 * 24 * 60 * 60 * 1000

const notesOwn = () => require('./notes').own
const pictures = require('./pictures')
const bringing = require('./bring')
const { yParts } = require('./yParts')

// The note with its pictures stored again under `toId` (the note's own
// base), so the people it is shared with can read them (wire protocol §6), as
// the entries that write it there.
async function entriesFor (ctx, doc, fromId, toId) {
  const scratch = new Y.Doc()
  Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc))
  await pictures.rehome(ctx, fromId, toId, scratch)
  return yParts(scratch).map((data) => ({ type: 'y', data, at: Date.now(), v: wire.WIRE_VERSION }))
}
const devices = () => require('./devices')
const seeders = () => require('./seeders')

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
  s = { join, deviceSent: new Map(), rekeySent: new Map(), leftSent: new Map(), profileSent: new Map() }
  services.set(ctx.engine, s)
  ctx.swarm.on('connection', (conn) => join.onConnection(conn))
  for (const conn of ctx.swarm.connections || []) join.onConnection(conn)
  join.resume().catch(() => {})
  return s
}

async function sharedRow (view, id) {
  return (await view.get('shared/' + id))?.value || null
}

// The person who shared the note in this note base, or null when it is not
// open here.
async function ownerOf (ctx, baseId) {
  const base = ctx.bases.get(baseId)
  return base ? (await base.view.get('note'))?.value?.owner || null : null
}

// The joiner is in: the note goes into its notebook like any other, filed
// in the vault open here (proposals/2026-12-16-vaults.md). An invite only
// adds a note: one for a note already here is refused, unless the same
// person shared it with you before. Returns why it was refused, or null.
async function onJoined (ctx, baseId, welcome) {
  const notes = notesOwn()
  const { base } = await notes.notebook(ctx)
  const id = welcome.noteId
  const note = (await ctx.bases.get(baseId).view.get('note'))?.value
  if (!note || note.noteId !== id) return 'This invite does not check out, so it was not opened.'
  const row = await sharedRow(base.view, id)
  // Already here from another of your devices.
  if (row && row.baseId === baseId) return null
  if (await notes.hasNote(ctx, id)) {
    if (!row || row.role === 'owner' || await ownerOf(ctx, row.baseId) !== note.owner) return 'This invite is for a note you already have, so it was not opened.'
  }
  if (!(await base.view.get(wire.noteKey(id)))) await notes.append(ctx, { type: 'note', note: id, created: Date.now() })
  await notes.append(ctx, { type: 'shared', note: id, baseId, topicKey: welcome.groupKey, bootstrap: welcome.bootstrap, encryptionKey: welcome.encryptionKey, role: welcome.role })
  const sp = await notes.space(ctx)
  if (sp.vault !== 'main') await fileIn(ctx, sp, id, Date.now())
  return null
}

// A shared note filed in a vault other than Notes: a row there for its pin,
// tags and trash, and `filed` in the notebook.
async function fileIn (ctx, sp, id, created) {
  if (!(await sp.base.view.get(wire.noteKey(id)))) {
    await ctx.append(sp.groupId, { type: 'note', note: id, created, v: wire.WIRE_VERSION })
    await sp.base.update()
  }
  await notesOwn().append(ctx, { type: 'filed', note: id, vault: sp.vault })
}

// Every shared note's base open on this device, and this device admitted to
// it (it sends its device proof until a writer adds it). A note that moved
// to new keys is followed. Run from note:list.
async function ensureShared (ctx, view) {
  const s = service(ctx)
  const list = []
  for await (const e of view.createReadStream(wire.range('shared/'))) list.push({ id: e.key.slice('shared/'.length), row: e.value })
  // A note left on another device loses its `shared/` row here: close its
  // base so it is not mounted again at every start.
  const ids = new Set(list.map((x) => x.id))
  for await (const { key, value } of ctx.localDb.createReadStream({ gt: 'shared:seen:', lt: 'shared:seen:~' })) {
    if (ids.has(key.slice('shared:seen:'.length))) continue
    await ctx.localDb.del(key)
    // Left here, and still telling a writer (resendLefts closes it).
    if ((await ctx.localDb.get('left:pending:' + value.baseId))?.value) continue
    await ctx.localDb.del('groups:joined:' + value.baseId).catch(() => {})
    if (ctx.bases.get(value.baseId)) { try { await ctx.destroyGroup(value.baseId) } catch {} }
  }
  await resendLefts(ctx, s)
  await s.join.listLetIn().catch(() => {})
  for (let { id, row } of list) {
    const seen = (await ctx.localDb.get('shared:seen:' + id))?.value
    if (!seen || seen.baseId !== row.baseId) await ctx.localDb.put('shared:seen:' + id, { baseId: row.baseId })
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
    if (row.role === 'owner') await answerRekeys(ctx, id, row).catch(() => {})
    else await askRekey(ctx, s, id, row).catch(() => {})
    row = await followRole(ctx, id, row)
    await syncProfile(ctx, s, view, row).catch(() => {})
    if (row.role === 'viewer') continue
    const base = ctx.bases.get(row.baseId)
    // List this person's seeders on the note base (wire protocol §10).
    if (base) await seeders().listOnBase(ctx, row.baseId, base, await seeders().ownSeeders(ctx), true).catch(() => {})
    if (!base || base.writable) continue
    const last = s.deviceSent.get(row.baseId)
    if (last && Date.now() - last < DEVICE_RESEND_MS) continue
    s.deviceSent.set(row.baseId, Date.now())
    const ident = await identity(ctx).catch(() => null)
    if (ident) s.join.sendDevice(row.baseId, w.deviceProof({ baseId: row.baseId, identity: ident, writerKey: hex(base.local.key) }))
  }
}

// Your name and picture in a shared note (proposals/2026-12-14-profiles.md):
// when the note's copy differs from the notebook's, sign the next one and
// append it, or hand it to a writer when this device cannot write. Also
// fills in a note that moved to new keys, which starts without profiles.
async function syncProfile (ctx, s, view, row) {
  const base = ctx.bases.get(row.baseId)
  const mine = (await view.get('profile'))?.value
  if (!base || !mine) return
  const ident = await identity(ctx)
  const me = hex(ident.publicKey)
  if (!(await base.view.get('member/' + me))) return
  const had = (await base.view.get('profile/' + me))?.value
  const hash = mine.avatar ? mine.avatar.hash : null
  if (had && had.name === mine.name && had.avatarHash === hash) { s.join.doneProfile(row.baseId); return }
  const key = row.baseId + ':' + mine.name + ':' + hash + ':' + (had ? had.n : 0)
  const last = s.profileSent.get(row.baseId)
  if (last && last.key === key && Date.now() - last.at < REKEY_RESEND_MS) return
  s.profileSent.set(row.baseId, { key, at: Date.now() })
  const op = w.profileOp({ baseId: row.baseId, identity: ident, name: mine.name, avatar: mine.avatar, n: (had ? had.n : 0) + 1 })
  if (base.writable) await ctx.append(row.baseId, op)
  else s.join.sendProfile(row.baseId, op.profile)
}

// A viewer (or an editor not yet admitted) who left: their device keeps the
// note base open and sends `left` until a writer has appended it, then
// closes the base.
async function resendLefts (ctx, s) {
  for await (const { key, value } of ctx.localDb.createReadStream({ gt: 'left:pending:', lt: 'left:pending:~' })) {
    const baseId = key.slice('left:pending:'.length)
    const base = ctx.bases.get(baseId)
    const member = base && (await base.view.get('member/' + value.left.identity))?.value
    if (!member || (member.v || 1) !== value.left.v || (await base.view.get('moved')) || Date.now() - value.at > LEFT_GIVE_UP_MS) {
      await ctx.localDb.del(key)
      await ctx.localDb.del('groups:joined:' + baseId).catch(() => {})
      if (base) { try { await ctx.destroyGroup(baseId) } catch {} }
      continue
    }
    const last = s.leftSent.get(baseId)
    if (last && Date.now() - last < REKEY_RESEND_MS) continue
    s.leftSent.set(baseId, Date.now())
    s.join.sendLeft(baseId, value.left)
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
  // Sealed to the person, or to this device when they asked with `rekey`.
  const dev = hex(ctx.identity.publicKey)
  const target = moved.sealed && moved.sealed[me]
    ? w.unsealFrom(moved.sealed[me], ident)
    : (moved.sealed && moved.sealed[dev] ? w.unsealFrom(moved.sealed[dev], ctx.identity) : null)
  const notes = notesOwn()
  seeders().dropBase(ctx, row.bootstrap).catch(() => {})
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

// Owner: someone in the note removed a device and asked for new keys. The
// device that founded the current base moves it (only one device, so two
// owner devices never move it at once), keeping everyone.
const answering = new Set()
async function answerRekeys (ctx, id, row) {
  const base = ctx.bases.get(row.baseId)
  if (!base || !base.writable || !b4a.equals(base.key, base.local.key) || answering.has(row.baseId)) return
  if (await base.view.get('moved')) return
  let pending = false
  for await (const e of base.view.createReadStream(wire.range('rekey/'))) if (e.value.pending) pending = true
  if (!pending) return
  answering.add(row.baseId)
  try { await moveNote(ctx, id, await membersOf(base)) } finally { answering.delete(row.baseId) }
}

// A note someone else shared with you, after you removed a device: send the
// request until the note base holds it (an editor's device appends it, a
// viewer's asks a writer). Kept in localDb as 'rekey:pending:<noteId>'.
const REKEY_RESEND_MS = 5000
async function askRekey (ctx, s, id, row) {
  const pend = (await ctx.localDb.get('rekey:pending:' + id).catch(() => null))?.value
  if (!pend) return
  const base = ctx.bases.get(row.baseId)
  if (!base || row.role === 'removed') return
  const had = (await base.view.get('rekey/' + pend.rekey.identity))?.value
  if (had && had.rekey.at >= pend.rekey.at) {
    // Asked. Done once the owner has moved the note to keys only the kept
    // devices can open: the request then sits in the new base, not pending.
    if (!had.pending) await ctx.localDb.del('rekey:pending:' + id).catch(() => {})
    return
  }
  if (await base.view.get('moved')) return
  const last = s.rekeySent.get(id)
  if (last && Date.now() - last < REKEY_RESEND_MS) return
  s.rekeySent.set(id, Date.now())
  if (row.role === 'editor' && base.writable) await ctx.append(row.baseId, { type: 'rekey', rekey: pend.rekey, v: wire.WIRE_VERSION })
  else s.join.sendRekey(row.baseId, pend.rekey)
}

// After removing one of your devices: ask the owner of every note shared
// with you to move it, sealed to `devices` (core keys of the devices that
// stay). proposals/2026-12-14-removed-device-shared-notes.md.
async function requestRekeys (ctx, devices) {
  const { base: nb } = await notesOwn().notebook(ctx)
  const ident = await identity(ctx)
  const keep = [...new Set([hex(ctx.identity.publicKey), ...devices])].slice(0, 16)
  const { rekey } = w.rekeyOp({ identity: ident, devices: keep })
  for await (const e of nb.view.createReadStream(wire.range('shared/'))) {
    if (e.value.role !== 'editor' && e.value.role !== 'viewer') continue
    await ctx.localDb.put('rekey:pending:' + e.key.slice('shared/'.length), { rekey })
  }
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
  const entries = await entriesFor(ctx, doc, row.baseId, g.groupId)
  for (const op of w.foundingOps({ baseId: g.groupId, noteId: id, identity: ident, writerKey: hex(g.base.local.key) })) await ctx.append(g.groupId, op)
  const others = keep.filter((m) => m.identity !== me)
  for (const m of others) await ctx.append(g.groupId, w.memberOp({ baseId: g.groupId, owner: ident, identity: m.identity, role: m.role }))
  // Someone who removed a device gets their keys sealed to the devices they
  // kept, and their request goes along for later moves.
  const rekeys = new Map()
  for await (const e of base.view.createReadStream(wire.range('rekey/'))) rekeys.set(e.value.rekey.identity, e.value.rekey)
  for (const m of others) if (rekeys.has(m.identity)) await ctx.append(g.groupId, { type: 'rekey', rekey: rekeys.get(m.identity), carried: true, v: wire.WIRE_VERSION })
  await ctx.append(g.groupId, entries)
  service(ctx).join.addBase(g.groupId)
  const rec = (await ctx.localDb.get('groups:joined:' + g.groupId))?.value
  const target = { groupId: g.groupId, groupKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey }
  const recipients = others.flatMap((m) => rekeys.has(m.identity) ? rekeys.get(m.identity).devices : [m.identity])
  await ctx.append(row.baseId, w.moveOp({ baseId: row.baseId, owner: ident, target, recipients }))
  await notes.append(ctx, { type: 'shared', note: id, baseId: g.groupId, topicKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey, role: 'owner' })
  seeders().dropBase(ctx, row.bootstrap).catch(() => {})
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
    await bringing.refuseWhileBringing(ctx)
    const { base: nb } = await notes.notebook(ctx)
    const had = await sharedRow(nb.view, id)
    if (had) return { baseId: had.baseId }
    // The note may be in any vault; its keys go in the notebook.
    const sp = await notes.spaceOf(ctx, id)
    const row = (await sp.base.view.get(wire.noteKey(id)))?.value
    if (!row) throw new Error('no such note')
    const ident = await identity(ctx)
    const doc = (await notes.noteDoc(ctx, sp.base.view, id)).doc
    if (Y.encodeStateAsUpdate(doc).length * 4 / 3 > 4 * 1024 * 1024) throw new Error('This note is too big to share')
    const g = await ctx.createGroup({ name: 'note' })
    const entries = await entriesFor(ctx, doc, sp.groupId, g.groupId)
    for (const op of w.foundingOps({ baseId: g.groupId, noteId: id, identity: ident, writerKey: hex(g.base.local.key) })) await ctx.append(g.groupId, op)
    await ctx.append(g.groupId, entries)
    service(ctx).join.addBase(g.groupId)
    const rec = (await ctx.localDb.get('groups:joined:' + g.groupId))?.value
    if (sp.vault !== 'main' && !(await nb.view.get(wire.noteKey(id)))) await notes.append(ctx, { type: 'note', note: id, created: row.created })
    await notes.append(ctx, { type: 'shared', note: id, baseId: g.groupId, topicKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey, role: 'owner' })
    if (sp.vault !== 'main') await notes.append(ctx, { type: 'filed', note: id, vault: sp.vault })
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

  // Owner: the invite links nobody has used yet.
  'note:openInvites': async ({ id }, ctx) => {
    const { row, base } = await ownerBase(ctx, id)
    const out = []
    for await (const { value: i } of base.view.createReadStream(wire.range('invite/'))) {
      if (i.expiresAt > Date.now() && !(await service(ctx).join.inviteUsed(row.baseId, i.inviteId))) out.push({ role: i.role, expiresAt: i.expiresAt })
    }
    return out
  },

  // Owner: end them. The note moves to new keys and everyone in it stays.
  'note:cancelInvites': async ({ id }, ctx) => {
    const { base } = await ownerBase(ctx, id)
    return moveNote(ctx, id, await membersOf(base))
  },

  'note:join': async ({ url }, ctx) => {
    await bringing.refuseWhileBringing(ctx)
    return service(ctx).join.start(url)
  },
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
    let waiting = false
    if (base && row.role !== 'removed') {
      const ident = await identity(ctx)
      const member = (await base.view.get('member/' + hex(ident.publicKey)))?.value
      if (member) {
        const op = w.leftOp({ baseId: row.baseId, identity: ident, member })
        // An editor's device appends it; a viewer's asks a writer online now.
        if (base.writable && row.role === 'editor') await ctx.append(row.baseId, op)
        else {
          for (let i = 0; i < 15 && !service(ctx).join.sendLeft(row.baseId, op.left); i++) await new Promise((resolve) => setTimeout(resolve, 200))
          // Sent again from note:list until a writer has appended it.
          await ctx.localDb.put('left:pending:' + row.baseId, { left: op.left, at: Date.now() })
          waiting = true
        }
      }
    }
    await notes.purge(ctx, id)
    seeders().dropBase(ctx, row.bootstrap).catch(() => {})
    if (base && !waiting) {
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
    for await (const e of base.view.createReadStream(wire.range('member/'))) {
      const p = (await base.view.get('profile/' + e.value.identity))?.value
      out.push({ identity: e.value.identity, role: e.value.role, you: e.value.identity === me, name: p ? p.name : '', avatarHash: p ? p.avatarHash : null })
    }
    const order = { owner: 0, editor: 1, viewer: 2 }
    out.sort((a, b) => order[a.role] - order[b.role])
    return out
  },

  // A person's picture in a shared note, fetched by the People list.
  'note:avatar': async ({ id, identity: who }, ctx) => {
    const { base } = await noteBaseFor(ctx, id)
    return (await base.view.get('avatar/' + String(who)))?.value || null
  }
}

module.exports = { methods, ensureShared, sharedRow, moveOwnedNotes, requestRekeys, identity }
