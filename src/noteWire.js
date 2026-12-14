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
const { applyNotebookOp, isId, WIRE_VERSION } = require('./notebookWire')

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
  request: 'pearnote/join-request/v1'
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

const admitOp = ({ device }) => ({ type: 'admit', device, v: WIRE_VERSION })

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

module.exports = {
  P,
  INVITE_HOURS,
  inviteKeyPair,
  deviceProof,
  foundingOps,
  inviteOp,
  claimFor,
  admitOp,
  inviteLink,
  parseInviteLink,
  applyNoteOp,
  applyOps,
  mintAddWriter,
  authorizeWriter,
  actorOf
}
