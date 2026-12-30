// The note base (a shared note): building its ops and checking them in
// apply. Wire protocol §4 and §9, as amended 2026-12-13 ("sharing one note,
// as built"), ported from PearOffice's membership.js and sheetWire.js.
//
// Every signed object carries a `purpose` and the `baseId`, so a signature
// made for one action or one base cannot be replayed as another. Identities
// are the person's device-link key (the recovery phrase), the same on all
// their devices. Roles: owner, editor, viewer. Only the owner signs `member`
// and `invite`. Owners' and editors' devices are writers; viewers' devices
// hold the keys and replicate but never write.

const b4a = require('b4a')
const sodium = require('sodium-universal')
const { signValue, verifyValueWithSigner } = require('@peerloom/core/records')
const { applyNotebookOp, isId, isProfileName, validAvatar, WIRE_VERSION } = require('./notebookWire')

const INVITE_ROLES = ['editor', 'viewer']
const INVITE_HOURS = 24
const HEX64 = /^[0-9a-f]{64}$/
const HEX32 = /^[0-9a-f]{32}$/
const MAX_Y = 4 * 1024 * 1024

const P = {
  member: 'pearnote/member/v1',
  device: 'pearnote/device/v1',
  invite: 'pearnote/invite/v1',
  join: 'pearnote/join/v1',
  request: 'pearnote/join-request/v1',
  here: 'pearnote/join-here/v1',
  role: 'pearnote/role/v1',
  move: 'pearnote/move/v1',
  left: 'pearnote/left/v1',
  rekey: 'pearnote/rekey/v1',
  profile: 'pearnote/profile/v1'
}

const hex = (buf) => b4a.toString(buf, 'hex')

function randomHex (bytes) {
  const buf = b4a.alloc(bytes)
  sodium.randombytes_buf(buf)
  return hex(buf)
}

const b64url = (buf) => b4a.toString(buf, 'base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const fromB64url = (s) => b4a.from(s.replace(/-/g, '+').replace(/_/g, '/'), 'base64')

// The invite secret is a 32-byte Ed25519 seed. The invite record publishes its
// public key; the joiner proves it holds the secret by signing with it.
function inviteKeyPair (seed) {
  const publicKey = b4a.alloc(32)
  const secretKey = b4a.alloc(64)
  sodium.crypto_sign_seed_keypair(publicKey, secretKey, seed)
  return { publicKey, secretKey }
}

// --- append side -------------------------------------------------------------

function deviceProof ({ baseId, identity, writerKey }) {
  return signValue({ purpose: P.device, baseId, writerKey, identity: hex(identity.publicKey) }, identity.secretKey)
}

// The first entries of a new note base: the founding op, this device and the
// owner's member row. The note's text follows as one `y` op.
function foundingOps ({ baseId, noteId, identity, writerKey }) {
  const me = hex(identity.publicKey)
  return [
    { type: 'noteBase', noteId, owner: me, v: WIRE_VERSION },
    { type: 'device', device: deviceProof({ baseId, identity, writerKey }), v: WIRE_VERSION },
    { type: 'member', member: signValue({ purpose: P.member, baseId, identity: me, role: 'owner', v: 1, by: me }, identity.secretKey), v: WIRE_VERSION }
  ]
}

function inviteOp ({ baseId, owner, role, now = Date.now() }) {
  if (!INVITE_ROLES.includes(role)) throw new Error('role must be editor or viewer')
  const seed = b4a.alloc(32)
  sodium.randombytes_buf(seed)
  const inviteId = randomHex(16)
  const kp = inviteKeyPair(seed)
  const expiresAt = now + INVITE_HOURS * 3600 * 1000
  const invite = signValue({ purpose: P.invite, baseId, inviteId, role, invitePub: hex(kp.publicKey), expiresAt, by: hex(owner.publicKey) }, owner.secretKey)
  return { op: { type: 'invite', invite, v: WIRE_VERSION }, inviteId, seed, expiresAt }
}

// The joiner's half of an inviteUse: proof of the invite secret, and proof
// that this identity owns the device's writer key.
function claimFor ({ baseId, inviteId, seed, identity, writerKey }) {
  const kp = inviteKeyPair(seed)
  const claim = signValue({ purpose: P.join, baseId, inviteId, identity: hex(identity.publicKey), writerKey, invitePub: hex(kp.publicKey) }, kp.secretKey)
  return { claim, device: deviceProof({ baseId, identity, writerKey }) }
}

// Names the connection a request goes out on (`node`, this device's public key
// on the network), signed by the person who asks.
function hereFor ({ baseId, inviteId, identity, node }) {
  return signValue({ purpose: P.here, baseId, inviteId, identity: hex(identity.publicKey), node }, identity.secretKey)
}

// Is this a person's own claim on this invite, sent by them over this
// connection? The claim and the device proof pass the checks apply makes.
function validAsk ({ claim, device, here }, { baseId, invite, node }) {
  return signedBy(claim, 'invitePub', P.join, baseId) && signedBy(device, 'identity', P.device, baseId) && signedBy(here, 'identity', P.here, baseId) &&
    claim.inviteId === invite.inviteId && claim.invitePub === invite.invitePub && here.inviteId === invite.inviteId && !!node && here.node === node &&
    HEX64.test(claim.identity || '') && claim.identity === device.identity && claim.identity === here.identity &&
    HEX64.test(claim.writerKey || '') && claim.writerKey === device.writerKey
}

const admitOp = ({ device }) => ({ type: 'admit', device, v: WIRE_VERSION })

function memberOp ({ baseId, owner, identity, role }) {
  const by = hex(owner.publicKey)
  return { type: 'member', member: signValue({ purpose: P.member, baseId, identity, role, v: 1, by }, owner.secretKey), v: WIRE_VERSION }
}

// `v` names the version of the member row it replaces (one more than it), so
// an old signed change cannot be appended again to undo a newer one.
function roleOp ({ baseId, owner, identity, role, v }) {
  const by = hex(owner.publicKey)
  return { type: 'role', role: signValue({ purpose: P.role, baseId, identity, role, v, by }, owner.secretKey), v: WIRE_VERSION }
}

// A member leaving, signed by them. `v` and `via` name the member row it
// ends, so it cannot be appended again after they are invited back. Any
// writer may append it, so a viewer's leaving is recorded too.
function leftOp ({ baseId, identity, member }) {
  return { type: 'left', left: signValue({ purpose: P.left, baseId, identity: hex(identity.publicKey), v: member.v || 1, via: member.via || null }, identity.secretKey), v: WIRE_VERSION }
}

// A member's name and picture in this note, signed by them
// (proposals/2026-12-14-profiles.md). `n` is one more than the last one the
// note took, so an old one cannot be added again. Any writer may append it.
function profileOp ({ baseId, identity, name, avatar, n }) {
  return { type: 'profile', profile: signValue({ purpose: P.profile, baseId, identity: hex(identity.publicKey), name, avatar, n }, identity.secretKey), v: WIRE_VERSION }
}

// The check apply makes, also used before a writer appends a viewer's one.
function validProfile (p, baseId) {
  return signedBy(p, 'identity', P.profile, baseId) && isProfileName(p.name) && validAvatar(p.avatar) && Number.isSafeInteger(p.n) && p.n > 0
}

// A member who removed one of their devices asks the owner to move the note
// and seal their new keys to `devices` (core keys of the devices that stay)
// instead of to their identity, which the removed device holds too
// (proposals/2026-12-14-removed-device-shared-notes.md). Not tied to one
// base: the owner carries it into each new base, and only its holder could
// sign it anyway. A newer `at` replaces an older one.
function rekeyOp ({ identity, devices, at = Date.now() }) {
  return { type: 'rekey', rekey: signValue({ purpose: P.rekey, identity: hex(identity.publicKey), devices, at }, identity.secretKey), v: WIRE_VERSION }
}

function validRekey (r) {
  return !!(r && typeof r === 'object' && r.purpose === P.rekey && HEX64.test(r.identity || '') && Array.isArray(r.devices) && r.devices.length >= 1 && r.devices.length <= 16 &&
    r.devices.every((k) => HEX64.test(k || '')) && Number.isSafeInteger(r.at) && r.at > 0 && verifyValueWithSigner(r, 'identity'))
}

// --- sealing a moved note's keys to a person (§9 removal) ---------------------

function x25519 (identityHex) {
  const pk = b4a.alloc(32)
  sodium.crypto_sign_ed25519_pk_to_curve25519(pk, b4a.from(identityHex, 'hex'))
  return pk
}

// Can keys be sealed to this identity when the note moves?
function canSealTo (identityHex) {
  try { return HEX64.test(identityHex || '') && !!x25519(identityHex) } catch { return false }
}

function sealTo (obj, identityHex) {
  const m = b4a.from(JSON.stringify(obj))
  const c = b4a.alloc(m.length + sodium.crypto_box_SEALBYTES)
  sodium.crypto_box_seal(c, m, x25519(identityHex))
  return b4a.toString(c, 'base64')
}

function unsealFrom (sealedB64, identity) {
  try {
    const c = b4a.from(sealedB64, 'base64')
    if (c.length <= sodium.crypto_box_SEALBYTES) return null
    const sk = b4a.alloc(32)
    sodium.crypto_sign_ed25519_sk_to_curve25519(sk, identity.secretKey)
    const m = b4a.alloc(c.length - sodium.crypto_box_SEALBYTES)
    if (!sodium.crypto_box_seal_open(m, c, x25519(hex(identity.publicKey)), sk)) return null
    return JSON.parse(b4a.toString(m))
  } catch { return null }
}

// The owner moves the note to a new base: the new keys sealed to each other
// person who stays, keyed by their identity. Never to the owner's own
// identity: a removed device of the owner holds it too. The owner's devices
// find the new base through the notebook's `shared/` row instead.
// `recipients`: identities, or for someone who asked with `rekey`, their
// device keys.
function moveOp ({ baseId, owner, target, recipients }) {
  const sealed = {}
  for (const identity of recipients) sealed[identity] = sealTo(target, identity)
  return { type: 'move', move: signValue({ purpose: P.move, baseId, sealed, by: hex(owner.publicKey) }, owner.secretKey), v: WIRE_VERSION }
}

// --- links ---------------------------------------------------------------------

// The fields ride in the #fragment, so a browser that opens the https form
// never sends them to peerloomllc.com.
function inviteLink ({ baseId, groupKey, inviteId, seed, owner }) {
  const q = new URLSearchParams({ b: baseId, t: groupKey, i: inviteId, k: b64url(seed), o: owner, v: '1' })
  return { url: 'pearnote://join#' + q.toString(), webUrl: 'https://peerloomllc.com/note/join#' + q.toString() }
}

function parseInviteLink (link) {
  const m = /^(?:pearnote:\/\/join|https:\/\/peerloomllc\.com\/note\/join)#(.+)$/.exec(String(link).trim())
  if (!m) throw new Error('That is not a PearNote invite link')
  const q = new URLSearchParams(m[1])
  const out = { baseId: q.get('b'), groupKey: q.get('t'), inviteId: q.get('i'), seed: q.get('k') ? fromB64url(q.get('k')) : null, owner: q.get('o'), v: q.get('v') }
  if (out.v !== '1') throw new Error('This invite needs a newer version of PearNote')
  if (!/^[A-Za-z0-9_-]{43}$/.test(out.baseId || '') || !HEX64.test(out.groupKey || '') || !HEX32.test(out.inviteId || '') || !out.seed || out.seed.length !== 32 || !HEX64.test(out.owner || '')) {
    throw new Error('This invite link is damaged')
  }
  return out
}

// --- apply side ------------------------------------------------------------------

async function get (view, key) {
  const node = await view.get(key)
  return node ? node.value : null
}

// Who appended this node: the identity mapped to its writer key, and its role.
async function actorOf (view, node) {
  const dev = await get(view, 'device/' + hex(node.from.key))
  if (!dev) return null
  const member = await get(view, 'member/' + dev.identity)
  return { identity: dev.identity, role: member ? member.role : null }
}

function signedBy (obj, signerField, purpose, baseId) {
  return !!(obj && typeof obj === 'object' && obj.purpose === purpose && obj.baseId === baseId && verifyValueWithSigner(obj, signerField))
}

const writes = (role) => role === 'owner' || role === 'editor'

async function devicesOf (view, identity) {
  const out = []
  for await (const { value } of view.createReadStream({ gt: 'device/', lt: 'device/~' })) {
    if (value && value.identity === identity) out.push(value.writerKey)
  }
  return out
}

async function dropWriter (base, writerKey) {
  const key = b4a.from(writerKey, 'hex')
  if (typeof base.removeable === 'function' && !base.removeable(key)) return
  try { await base.removeWriter(key) } catch {}
}

async function applyNoteOp (op, { view, base, groupId, node }) {
  const baseId = groupId
  if (!op || typeof op !== 'object' || op.v !== WIRE_VERSION) return

  if (op.type === 'noteBase') {
    if (await get(view, 'note')) return
    // Only the founding writer (whose core is the bootstrap) can found.
    if (!b4a.equals(node.from.key, base.key)) return
    if (!isId(op.noteId) || !HEX64.test(op.owner || '')) return
    await view.put('note', { baseId, noteId: op.noteId, owner: op.owner, v: WIRE_VERSION })
    return
  }

  const note = await get(view, 'note')
  if (!note) return
  // A moved note is frozen: nothing after the move counts.
  if (await get(view, 'moved')) return

  if (op.type === 'device') {
    // The founder registers itself before its member row exists. Everyone
    // else arrives through inviteUse or admit.
    const d = op.device
    if (!signedBy(d, 'identity', P.device, baseId) || d.writerKey !== hex(node.from.key) || d.identity !== note.owner) return
    if (await get(view, 'device/' + d.writerKey)) return
    await view.put('device/' + d.writerKey, { identity: d.identity, writerKey: d.writerKey })
    return
  }

  if (op.type === 'member') {
    const m = op.member
    if (!signedBy(m, 'by', P.member, baseId) || m.by !== note.owner) return
    const actor = await actorOf(view, node)
    if (!actor || actor.identity !== note.owner) return
    if (await get(view, 'member/' + m.identity)) return
    if (m.identity === note.owner ? m.role !== 'owner' : !INVITE_ROLES.includes(m.role)) return
    await view.put('member/' + m.identity, { identity: m.identity, role: m.role, v: 1 })
    return
  }

  if (op.type === 'invite') {
    const i = op.invite
    if (!signedBy(i, 'by', P.invite, baseId) || i.by !== note.owner) return
    if (!HEX32.test(i.inviteId || '') || !INVITE_ROLES.includes(i.role) || !HEX64.test(i.invitePub || '') || typeof i.expiresAt !== 'number') return
    const actor = await actorOf(view, node)
    if (!actor || actor.identity !== note.owner) return
    if (await get(view, 'invite/' + i.inviteId)) return
    await view.put('invite/' + i.inviteId, { inviteId: i.inviteId, role: i.role, invitePub: i.invitePub, expiresAt: i.expiresAt })
    return
  }

  if (op.type === 'inviteUse') {
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    const { claim, device } = op
    if (!signedBy(claim, 'invitePub', P.join, baseId) || !signedBy(device, 'identity', P.device, baseId)) return
    if (claim.identity !== device.identity || claim.writerKey !== device.writerKey || !HEX64.test(claim.writerKey || '')) return
    const invite = await get(view, 'invite/' + claim.inviteId)
    if (!invite || invite.invitePub !== claim.invitePub) return
    if (await get(view, 'invite-used/' + claim.inviteId)) return
    if (await get(view, 'member/' + claim.identity)) return
    if (await get(view, 'device/' + claim.writerKey)) return
    await view.put('invite-used/' + claim.inviteId, { identity: claim.identity, writerKey: claim.writerKey })
    await view.put('member/' + claim.identity, { identity: claim.identity, role: invite.role, v: 1, via: claim.inviteId })
    await view.put('device/' + claim.writerKey, { identity: claim.identity, writerKey: claim.writerKey })
    if (invite.role === 'editor') await base.addWriter(b4a.from(claim.writerKey, 'hex'), { indexer: true })
    return
  }

  if (op.type === 'admit') {
    // A writer adds another device of a member (one of the person's own
    // devices, which asked with its device proof).
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    const d = op.device
    if (!signedBy(d, 'identity', P.device, baseId) || !HEX64.test(d.writerKey || '')) return
    const member = await get(view, 'member/' + d.identity)
    if (!member) return
    if (await get(view, 'device/' + d.writerKey)) return
    await view.put('device/' + d.writerKey, { identity: d.identity, writerKey: d.writerKey })
    if (writes(member.role)) await base.addWriter(b4a.from(d.writerKey, 'hex'), { indexer: true })
    return
  }

  if (op.type === 'role') {
    const r = op.role
    if (!signedBy(r, 'by', P.role, baseId) || r.by !== note.owner || !INVITE_ROLES.includes(r.role)) return
    const actor = await actorOf(view, node)
    if (!actor || actor.identity !== note.owner) return
    const member = await get(view, 'member/' + r.identity)
    if (!member || member.role === 'owner' || r.v !== (member.v || 1) + 1) return
    await view.put('member/' + r.identity, { ...member, role: r.role, v: r.v })
    for (const writerKey of await devicesOf(view, r.identity)) {
      if (r.role === 'editor') await base.addWriter(b4a.from(writerKey, 'hex'), { indexer: true })
      else await dropWriter(base, writerKey)
    }
    return
  }

  if (op.type === 'left') {
    const l = op.left
    if (!signedBy(l, 'identity', P.left, baseId)) return
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    const member = await get(view, 'member/' + l.identity)
    if (!member || member.role === 'owner' || l.v !== (member.v || 1) || (l.via || null) !== (member.via || null)) return
    await view.del('member/' + l.identity)
    for (const writerKey of await devicesOf(view, l.identity)) {
      await view.del('device/' + writerKey)
      if (writes(member.role)) await dropWriter(base, writerKey)
    }
    return
  }

  if (op.type === 'rekey') {
    const r = op.rekey
    if (!validRekey(r)) return
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    const member = await get(view, 'member/' + r.identity)
    if (!member || member.role === 'owner') return
    const had = await get(view, 'rekey/' + r.identity)
    if (had && had.rekey.at >= r.at) return
    // Pending until the owner moves the note. The copy an owner device
    // carries into the new base while moving (`carried`) is already handled.
    await view.put('rekey/' + r.identity, { rekey: r, pending: !(op.carried === true && actor.identity === note.owner) })
    return
  }

  if (op.type === 'profile') {
    const p = op.profile
    if (!validProfile(p, baseId)) return
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    if (!await get(view, 'member/' + p.identity)) return
    const had = await get(view, 'profile/' + p.identity)
    if (p.n !== (had ? had.n : 0) + 1) return
    await view.put('profile/' + p.identity, { name: p.name, avatarHash: p.avatar ? p.avatar.hash : null, n: p.n })
    if (p.avatar) await view.put('avatar/' + p.identity, p.avatar)
    else await view.del('avatar/' + p.identity)
    return
  }

  // A member's own seeder (wire protocol §10), so the others fetch from it
  // too. Only the member who listed one can take it off.
  if (op.type === 'seeder') {
    if (!HEX64.test(op.seederKey || '') || typeof op.on !== 'boolean') return
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    const had = await get(view, 'seeder/' + op.seederKey)
    if (op.on) { if (!had) await view.put('seeder/' + op.seederKey, { addedBy: actor.identity }) } else if (had && had.addedBy === actor.identity) await view.del('seeder/' + op.seederKey)
    return
  }

  if (op.type === 'move') {
    const mv = op.move
    if (!signedBy(mv, 'by', P.move, baseId) || mv.by !== note.owner) return
    const actor = await actorOf(view, node)
    if (!actor || actor.identity !== note.owner) return
    if (!mv.sealed || typeof mv.sealed !== 'object') return
    const keys = Object.keys(mv.sealed)
    if (keys.length > 64 || !keys.every((k) => HEX64.test(k) && typeof mv.sealed[k] === 'string' && mv.sealed[k].length <= 1000)) return
    await view.put('moved', { sealed: mv.sealed, by: mv.by })
    return
  }

  if (op.type === 'y') {
    if (typeof op.data !== 'string' || !op.data || op.data.length > MAX_Y || (op.at !== undefined && !(Number.isSafeInteger(op.at) && op.at > 0))) return
    const actor = await actorOf(view, node)
    if (!actor || !writes(actor.role)) return
    const writer = hex(node.from.key)
    const seq = Number.isSafeInteger(node.length) ? node.length : 0
    await view.put('y/' + writer + '/' + String(seq).padStart(12, '0'), op.at ? { data: op.data, at: op.at } : { data: op.data })
  }
}

// One apply for every base: a note base has its `note` row (or is being
// founded); anything else is the notebook.
async function isNoteBase (view) { return !!(await view.get('note')) }

async function applyOps (op, ctx) {
  if ((op && op.type === 'noteBase') || await isNoteBase(ctx.view)) return applyNoteOp(op, ctx)
  return applyNotebookOp(op, ctx)
}

// Core's pair hello admits any device that asks on the notebook (own
// devices, amendment "removing a device"). On a note base it must not: devices
// get in only through inviteUse and admit.
async function mintAddWriter (writerKey, { base }) {
  if (await isNoteBase(base.view)) return null
  return { type: 'addWriter', pubkey: writerKey }
}
async function authorizeWriter (op, { view }) { return !(await isNoteBase(view)) }

const seederOp = (seederKey, on) => ({ type: 'seeder', seederKey, on, v: WIRE_VERSION })

module.exports = {
  seederOp,
  P,
  INVITE_HOURS,
  inviteKeyPair,
  deviceProof,
  foundingOps,
  inviteOp,
  claimFor,
  hereFor,
  validAsk,
  canSealTo,
  admitOp,
  memberOp,
  roleOp,
  leftOp,
  moveOp,
  rekeyOp,
  validRekey,
  profileOp,
  validProfile,
  unsealFrom,
  inviteLink,
  parseInviteLink,
  applyNoteOp,
  applyOps,
  mintAddWriter,
  authorizeWriter,
  actorOf
}
