// The join handshake, Protomux channel `pearnote/join/1` (wire protocol §9,
// as amended 2026-12-13), ported from PearOffice's join.js. The invite link
// never contains the encryption key. A device of the person who shared the note
// first writes down who uses the invite, and hands over the key once its own
// copy of the note shows them.
//
//   joiner -> member   request  { inviteId, identity, proof, claim, device, here }
//   owner's device     appends  inviteUse { claim, device }
//   it -> joiner       welcome  { bootstrap, encryptionKey, noteId, role }
//                      or reject { reason }
//   joiner opens the base and is done when it shows them as a member
//
// PearNote 1.1.4 and older hand over the key first, and wait for
//   joiner -> members  claim    { claim, device }      repeated until applied
// which any writer appends as inviteUse. They ask with { inviteId, identity,
// proof } only.
//
// The same channel carries `device`: one of a member's own devices asking to
// be admitted (it saw the note's shared/ row in the notebook), and `left`:
// a member leaving, which any writer appends (a viewer cannot append), and
// `rekey`, a member asking the owner to move the note, appended the same way.

const Autobase = require('autobase')
const Protomux = require('protomux')
const c = require('compact-encoding')
const b4a = require('b4a')
const { signValue, verifyValueWithSigner } = require('@peerloom/core/records')
const { topicForKey } = require('@peerloom/core/swarm')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const w = require('./noteWire')

const PROTOCOL = 'pearnote/join/1'
const CLAIM_RESEND_MS = 3000
// Hyperswarm looks a topic up once and then waits minutes before looking
// again, so look again on a short timer while the join is pending.
const LOOKUP_EVERY_MS = [3000, 5000, 10000, 15000]
// Invites last 24 hours; a join that has found nobody stops after 25.
const GIVE_UP_MS = 25 * 3600 * 1000
const hex = (buf) => b4a.toString(buf, 'hex')

// ctx: the worklet's method context (bases, localDb, swarm, append,
// joinGroup). identity(): the person's identity key pair (device-link).
// onJoined(baseId, welcome): the joiner got in (share.js writes the notebook
// rows, or answers why the note was not taken).
function createJoinService ({ ctx, identity, onJoined = async () => {}, log = () => {}, now = () => Date.now() }) {
  const muxes = new Set()
  const joins = new Map() // baseId -> { link, welcome, channels, timer, done }
  const recentlyAppended = new Map()
  const answering = new Map() // baseId/inviteId -> the answer being worked on

  async function get (baseId, key) {
    const base = ctx.bases.get(baseId)
    if (!base) return null
    await base.ready()
    const node = await base.view.get(key)
    return node ? node.value : null
  }

  // --- connections -------------------------------------------------------------

  function onConnection (conn) {
    const mux = Protomux.from(conn)
    muxes.add(mux)
    conn.on('close', () => muxes.delete(mux))
    for (const baseId of ctx.bases.keys()) listen(mux, baseId)
    for (const [baseId, j] of joins) if (!j.done) openChannel(mux, baseId)
  }

  function listen (mux, baseId) {
    mux.pair({ protocol: PROTOCOL, id: b4a.from(baseId) }, () => openChannel(mux, baseId))
  }

  function addBase (baseId) {
    for (const mux of muxes) listen(mux, baseId)
  }

  function openChannel (mux, baseId) {
    const id = b4a.from(baseId)
    if (mux.opened({ protocol: PROTOCOL, id })) return null
    const ch = mux.createChannel({
      protocol: PROTOCOL,
      id,
      onopen: () => {
        // A viewer's profile waiting for a writer goes out on every new channel.
        if (profiles.has(baseId)) ch.msg.send({ t: 'profile', profile: profiles.get(baseId) })
        const j = joins.get(baseId)
        if (!j || j.done) return
        j.channels.add(ch)
        if (j.claimMsg) ch.msg.send(j.claimMsg)
        else if (!j.welcome && j.request) ch.msg.send(j.request)
      },
      onclose: () => {
        const j = joins.get(baseId)
        if (j) j.channels.delete(ch)
      }
    })
    if (!ch) return null
    ch.msg = ch.addMessage({ encoding: c.json, onmessage: (msg) => onMessage(ch, mux, baseId, msg).catch((e) => log('join message failed: ' + e.message)) })
    ch.open()
    return ch
  }

  async function onMessage (ch, mux, baseId, msg) {
    if (!msg || typeof msg.t !== 'string') return
    if (msg.t === 'request') return answerRequest(ch, mux, baseId, msg)
    if (msg.t === 'claim') return takeClaim(baseId, msg)
    if (msg.t === 'device') return takeDevice(baseId, msg)
    if (msg.t === 'left') return takeLeft(baseId, msg)
    if (msg.t === 'rekey') return takeRekey(baseId, msg)
    if (msg.t === 'profile') return takeProfile(baseId, msg)
    const j = joins.get(baseId)
    if (!j || j.done) return
    if (msg.t === 'welcome' && !j.welcome) {
      if (!/^[0-9a-f]{64}$/.test(msg.bootstrap || '') || !/^[0-9a-f]{64}$/.test(msg.encryptionKey || '') || !/^[0-9a-f]{32}$/.test(msg.noteId || '')) return
      j.welcome = { bootstrap: msg.bootstrap, encryptionKey: msg.encryptionKey, noteId: msg.noteId, role: msg.role === 'editor' ? 'editor' : 'viewer' }
      await persist(baseId, j)
      ctx.emit('join:progress', { baseId, stage: 'welcomed' })
      await openBase(baseId, j)
    } else if (msg.t === 'reject' && !j.welcome) {
      j.reason = String(msg.reason || '').slice(0, 200)
      ctx.emit('join:progress', { baseId, stage: 'waiting', reason: j.reason })
    }
  }

  // --- member side -------------------------------------------------------------

  // One at a time per invite, so it lets in one person.
  async function answerRequest (ch, mux, baseId, msg) {
    if (typeof msg.inviteId !== 'string') return
    const key = baseId + '/' + msg.inviteId
    const turn = (answering.get(key) || Promise.resolve()).then(() => answer(baseId, msg, hex(mux.stream.remotePublicKey)))
    const settled = turn.catch(() => {}).then(() => { if (answering.get(key) === settled) answering.delete(key) })
    answering.set(key, settled)
    const reply = await turn
    if (reply && !ch.closed) ch.msg.send(reply)
  }

  async function answer (baseId, msg, node) {
    const reject = (reason) => ({ t: 'reject', reason })
    const note = await get(baseId, 'note')
    if (!note) return null
    if (await get(baseId, 'moved')) return reject('This link does not work any more. Ask for a new one')
    const invite = await get(baseId, 'invite/' + msg.inviteId)
    if (!invite) return reject('This device has not seen that invite yet')
    const p = msg.proof
    if (!p || p.purpose !== w.P.request || p.baseId !== baseId || p.inviteId !== msg.inviteId || p.invitePub !== invite.invitePub || !verifyValueWithSigner(p, 'invitePub')) {
      return reject('This invite does not check out')
    }
    // Only the devices of the person who shared the note let people in. The
    // newcomer's screen says so by itself, before this version it did not.
    if (await myRole(baseId) !== 'owner' || !ctx.bases.get(baseId).writable) return msg.claim ? null : reject('The person who shared this note needs PearNote open to let you in')
    const mine = (await ctx.localDb.get('groups:joined:' + baseId))?.value
    if (!mine || !mine.encryptionKey) return reject('This device cannot share that note')
    const refused = msg.claim ? await letIn(baseId, invite, msg, node) : await letInOld(baseId, invite, p, node)
    if (refused) return reject(refused)
    return { t: 'welcome', bootstrap: mine.bootstrap, encryptionKey: mine.encryptionKey, noteId: note.noteId, role: invite.role }
  }

  const USED = 'This invite has already been used'
  const EXPIRED = 'This invite has expired'
  const isListed = async (baseId, who) => !!(await get(baseId, 'member/' + who))

  // Write down who uses the invite. Returns why they do not get the key, or
  // null once this device's own copy of the note lists them. Someone listed
  // already may ask again.
  async function letIn (baseId, invite, { claim, device, here }, node) {
    if (!w.validAsk({ claim, device, here }, { baseId, invite, node })) return 'This invite does not check out'
    if (await isListed(baseId, claim.identity)) return null
    if (await inviteUsed(baseId, invite.inviteId)) return USED
    if (now() > invite.expiresAt) return EXPIRED
    await ctx.localDb.put('let-in:' + baseId + ':' + invite.inviteId, { identity: claim.identity, device, role: invite.role })
    await ctx.append(baseId, { type: 'inviteUse', claim, device, v: 1 })
    await ctx.bases.get(baseId).update()
    return await isListed(baseId, claim.identity) ? null : USED
  }

  // For people with PearNote 1.1.4 or older, whose request has no claim: this
  // device lists them itself, and their own devices are added with `admit`
  // later. Goes in the release after the first one with letIn (TODO.md); such a
  // request is then answered with "This link needs a newer PearNote. Update the
  // app, then open the link again".
  async function letInOld (baseId, invite, { identity: who }, node) {
    const key = 'let-in-old:' + baseId + ':' + invite.inviteId
    const had = (await ctx.localDb.get(key))?.value
    if (had) return had.identity === who && had.node === node && await isListed(baseId, who) ? null : USED
    if (await inviteUsed(baseId, invite.inviteId)) return USED
    if (now() > invite.expiresAt) return EXPIRED
    if (await isListed(baseId, who)) return 'You already have this note'
    if (!w.canSealTo(who)) return 'This invite does not check out'
    await ctx.localDb.put(key, { identity: who, node })
    await ctx.append(baseId, w.memberOp({ baseId, owner: await identity(), identity: who, role: invite.role }))
    await ctx.bases.get(baseId).update()
    return await isListed(baseId, who) ? null : USED
  }

  // Used by someone, as far as this device knows.
  async function inviteUsed (baseId, inviteId) {
    return !!(await get(baseId, 'invite-used/' + inviteId)) || !!(await ctx.localDb.get('let-in-old:' + baseId + ':' + inviteId))
  }

  // Two devices of the owner that could not reach each other may both have let
  // someone in with the same invite, and the note then lists only one of them.
  // The device that let in the other one lists them again. Run from note:list.
  async function listLetIn () {
    for await (const { key, value } of ctx.localDb.createReadStream({ gt: 'let-in:', lt: 'let-in:~' })) {
      const [, baseId, inviteId] = key.split(':')
      const base = ctx.bases.get(baseId)
      if (!base || !base.writable || answering.has(baseId + '/' + inviteId) || await isListed(baseId, value.identity)) continue
      const used = await get(baseId, 'invite-used/' + inviteId)
      // Not listed because they left, or the note moved to new keys.
      const again = used && used.identity !== value.identity && !(await get(baseId, 'moved'))
      if (again) await ctx.append(baseId, [w.memberOp({ baseId, owner: await identity(), identity: value.identity, role: value.role }), w.admitOp({ device: value.device })])
      await ctx.localDb.del(key)
    }
  }

  async function myRole (baseId) {
    const id = await identity()
    const me = id ? await get(baseId, 'member/' + hex(id.publicKey)) : null
    return me ? me.role : null
  }

  async function takeClaim (baseId, msg) {
    const base = ctx.bases.get(baseId)
    if (!base || !base.writable) return
    const { claim, device } = msg
    if (!claim || !device || typeof claim.inviteId !== 'string') return
    const last = recentlyAppended.get(claim.inviteId)
    if (last && now() - last < 30000) return
    const invite = await get(baseId, 'invite/' + claim.inviteId)
    if (!invite || invite.invitePub !== claim.invitePub) return
    if (await get(baseId, 'invite-used/' + claim.inviteId)) return
    // Listed by letInOld: only their device is still to be added.
    if (await isListed(baseId, claim.identity)) return takeDevice(baseId, { device })
    if (now() > invite.expiresAt) return
    if (!verifyValueWithSigner(claim, 'invitePub') || !verifyValueWithSigner(device, 'identity')) return
    const role = await myRole(baseId)
    if (role !== 'owner' && role !== 'editor') return
    recentlyAppended.set(claim.inviteId, now())
    await ctx.append(baseId, { type: 'inviteUse', claim, device, v: 1 })
  }

  // One of a member's devices asks to be admitted.
  async function takeDevice (baseId, msg) {
    const base = ctx.bases.get(baseId)
    if (!base || !base.writable) return
    const d = msg.device
    if (!d || d.purpose !== w.P.device || d.baseId !== baseId || !verifyValueWithSigner(d, 'identity')) return
    const key = 'device:' + d.writerKey
    const last = recentlyAppended.get(key)
    if (last && now() - last < 30000) return
    if (await get(baseId, 'device/' + d.writerKey)) return
    if (!(await get(baseId, 'member/' + d.identity))) return
    const role = await myRole(baseId)
    if (role !== 'owner' && role !== 'editor') return
    recentlyAppended.set(key, now())
    await ctx.append(baseId, w.admitOp({ device: d }))
  }

  // A member leaving, signed by them.
  async function takeLeft (baseId, msg) {
    const base = ctx.bases.get(baseId)
    if (!base || !base.writable) return
    const l = msg.left
    if (!l || l.purpose !== w.P.left || l.baseId !== baseId || !verifyValueWithSigner(l, 'identity')) return
    const key = 'left:' + l.identity
    const last = recentlyAppended.get(key)
    if (last && now() - last < 30000) return
    if (!(await get(baseId, 'member/' + l.identity))) return
    const role = await myRole(baseId)
    if (role !== 'owner' && role !== 'editor') return
    recentlyAppended.set(key, now())
    await ctx.append(baseId, { type: 'left', left: l, v: 1 })
  }

  // A member asking the owner to move the note (they removed a device).
  async function takeRekey (baseId, msg) {
    const base = ctx.bases.get(baseId)
    if (!base || !base.writable) return
    const r = msg.rekey
    if (!w.validRekey(r)) return
    const key = 'rekey:' + r.identity + ':' + r.at
    if (recentlyAppended.has(key)) return
    if (!(await get(baseId, 'member/' + r.identity))) return
    const had = await get(baseId, 'rekey/' + r.identity)
    if (had && had.rekey.at >= r.at) return
    const role = await myRole(baseId)
    if (role !== 'owner' && role !== 'editor') return
    recentlyAppended.set(key, now())
    await ctx.append(baseId, { type: 'rekey', rekey: r, v: 1 })
  }

  // A viewer's name and picture (proposals/2026-12-14-profiles.md): viewers
  // cannot write, so a writer adds it for them.
  async function takeProfile (baseId, msg) {
    const base = ctx.bases.get(baseId)
    if (!base || !base.writable) return
    const p = msg.profile
    if (!w.validProfile(p, baseId)) return
    const key = 'profile:' + baseId + ':' + p.identity + ':' + p.n
    if (recentlyAppended.has(key)) return
    if (!(await get(baseId, 'member/' + p.identity))) return
    const had = await get(baseId, 'profile/' + p.identity)
    if (p.n !== (had ? had.n : 0) + 1) return
    const role = await myRole(baseId)
    if (role !== 'owner' && role !== 'editor') return
    recentlyAppended.set(key, now())
    await ctx.append(baseId, { type: 'profile', profile: p, v: 1 })
  }

  // How many open channels it went out on (a channel opened here is not
  // open until the other side answers).
  function send (baseId, msg) {
    const id = b4a.from(baseId)
    let n = 0
    for (const mux of muxes) {
      let ch = null
      for (const x of mux) if (x.protocol === PROTOCOL && b4a.equals(x.id, id)) ch = x
      if (!ch) ch = openChannel(mux, baseId)
      if (ch && ch.opened && ch.msg) { ch.msg.send(msg); n++ }
    }
    return n
  }
  const sendDevice = (baseId, device) => send(baseId, { t: 'device', device })
  const sendLeft = (baseId, left) => send(baseId, { t: 'left', left })
  const sendRekey = (baseId, rekey) => send(baseId, { t: 'rekey', rekey })
  // Kept until the note shows it (doneProfile), and sent on each new channel.
  const profiles = new Map()
  const sendProfile = (baseId, profile) => { profiles.set(baseId, profile); return send(baseId, { t: 'profile', profile }) }
  const doneProfile = (baseId) => profiles.delete(baseId)

  // --- joiner side -------------------------------------------------------------

  // The claim names this device's writer key, so the note's local data goes
  // under a name that is known before the note is open.
  const namespaceOf = (j) => 'invite:' + j.link.inviteId

  async function requestFor (baseId, j, id) {
    const { inviteId, seed } = j.link
    const kp = w.inviteKeyPair(seed)
    const proof = signValue({ purpose: w.P.request, baseId, inviteId, identity: j.identityHex, invitePub: hex(kp.publicKey) }, kp.secretKey)
    const writerKey = hex(await Autobase.getLocalKey(ctx.store.namespace(namespaceOf(j))))
    const here = w.hereFor({ baseId, inviteId, identity: id, node: hex(ctx.swarm.keyPair.publicKey) })
    return { t: 'request', inviteId, identity: j.identityHex, proof, ...w.claimFor({ baseId, inviteId, seed, identity: id, writerKey }), here }
  }

  async function persist (baseId, j) {
    await ctx.localDb.put('joins:pending:' + baseId, { link: j.raw, welcome: j.welcome, startedAt: j.startedAt })
  }

  async function begin (baseId, j) {
    const id = await identity()
    j.identityHex = hex(id.publicKey)
    j.request = await requestFor(baseId, j, id)
    joins.set(baseId, j)
    lookFor(baseId, j)
    for (const mux of muxes) openChannel(mux, baseId)
  }

  async function start (rawLink) {
    const link = w.parseInviteLink(rawLink)
    const baseId = link.baseId
    if (await ctx.localDb.get('groups:joined:' + baseId) && !(await ctx.localDb.get('joins:pending:' + baseId))) {
      throw new Error('You already have this note')
    }
    if (joins.has(baseId)) return { baseId }
    const j = { raw: rawLink, link, welcome: null, channels: new Set(), timer: null, done: false, claimMsg: null, startedAt: now() }
    await persist(baseId, j)
    await begin(baseId, j)
    ctx.emit('join:progress', { baseId, stage: 'looking' })
    return { baseId }
  }

  // Joins in flight when the app last stopped.
  async function resume () {
    for await (const { key, value } of ctx.localDb.createReadStream({ gt: 'joins:pending:', lt: 'joins:pending:~' })) {
      const baseId = key.slice('joins:pending:'.length)
      if (joins.has(baseId) || !value || !value.link) continue
      let link
      try { link = w.parseInviteLink(value.link) } catch { await ctx.localDb.del(key); continue }
      const j = { raw: value.link, link, welcome: value.welcome || null, channels: new Set(), timer: null, done: false, claimMsg: null, startedAt: value.startedAt || now() }
      if (!j.welcome && now() - j.startedAt > GIVE_UP_MS) { await ctx.localDb.del(key); continue }
      await begin(baseId, j)
      if (j.welcome) await openBase(baseId, j)
    }
  }

  function lookFor (baseId, j) {
    const discovery = ctx.swarm.join(topicForKey(j.link.groupKey), { server: false, client: true })
    let n = 0
    const again = () => {
      if (j.done || j.claimMsg) return
      discovery.refresh({ server: false, client: true }).catch(() => {})
      // A member that had not set up its listener yet rejected our channel.
      if (!j.welcome) for (const mux of muxes) openChannel(mux, baseId)
      if (!j.welcome) for (const ch of j.channels) ch.msg.send(j.request)
      j.lookup = setTimeout(again, LOOKUP_EVERY_MS[Math.min(n++, LOOKUP_EVERY_MS.length - 1)])
      if (j.lookup.unref) j.lookup.unref()
    }
    j.lookup = setTimeout(again, LOOKUP_EVERY_MS[n++])
    if (j.lookup.unref) j.lookup.unref()
  }

  async function openBase (baseId, j) {
    if (!ctx.bases.get(baseId)) {
      const wel = j.welcome
      await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: baseId, groupKey: j.link.groupKey, encryptionKey: wel.encryptionKey, bootstrap: wel.bootstrap, name: 'note' }), namespace: await ctx.localDb.get('groups:joined:' + baseId) ? null : namespaceOf(j) })
    }
    addBase(baseId)
    startClaiming(baseId, j)
  }

  async function startClaiming (baseId, j) {
    const base = ctx.bases.get(baseId)
    const id = await identity()
    const { claim, device } = w.claimFor({ baseId, inviteId: j.link.inviteId, seed: j.link.seed, identity: id, writerKey: hex(base.local.key) })
    j.claimMsg = { t: 'claim', claim, device }
    const tick = async () => {
      if (j.done) return
      try {
        await base.update()
        if (await get(baseId, 'member/' + hex(id.publicKey))) return finish(baseId, j)
      } catch {}
      for (const ch of j.channels) ch.msg.send(j.claimMsg)
      for (const mux of muxes) openChannel(mux, baseId)
    }
    j.timer = setInterval(tick, CLAIM_RESEND_MS)
    if (j.timer.unref) j.timer.unref()
    tick()
  }

  async function finish (baseId, j) {
    if (j.done) return
    j.done = true
    clearInterval(j.timer)
    clearTimeout(j.lookup)
    for (const ch of j.channels) { try { ch.close() } catch {} }
    joins.delete(baseId)
    const refused = await onJoined(baseId, { ...j.welcome, groupKey: j.link.groupKey })
    await ctx.localDb.del('joins:pending:' + baseId)
    if (refused) {
      await ctx.localDb.del('groups:joined:' + baseId).catch(() => {})
      try { await ctx.destroyGroup(baseId) } catch {}
      ctx.emit('join:progress', { baseId, stage: 'refused', reason: refused })
      return
    }
    ctx.emit('note:joined', { baseId, id: j.welcome.noteId })
  }

  function pending () {
    return [...joins.entries()].map(([baseId, j]) => ({ baseId, stage: j.welcome ? 'claiming' : 'looking', reason: j.reason || undefined, startedAt: j.startedAt }))
  }

  async function cancel (baseId) {
    const j = joins.get(baseId)
    if (j) {
      j.done = true
      clearInterval(j.timer)
      clearTimeout(j.lookup)
      for (const ch of j.channels) { try { ch.close() } catch {} }
      joins.delete(baseId)
      if (!ctx.bases.get(baseId)) { try { await ctx.swarm.leave(topicForKey(j.link.groupKey)) } catch {} }
    }
    await ctx.localDb.del('joins:pending:' + baseId)
    return { welcomed: !!(j && j.welcome) }
  }

  return { onConnection, addBase, listLetIn, inviteUsed, start, resume, pending, cancel, sendDevice, sendLeft, sendRekey, sendProfile, doneProfile }
}

module.exports = { createJoinService, PROTOCOL }
