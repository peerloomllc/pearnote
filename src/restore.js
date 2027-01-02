// Restoring from the recovery phrase (wire protocol, amendment 2026-12-13).
//
// Every own device listens on `ownTopic`, which only holders of the phrase can
// work out. A restoring device joins it and asks; an own device checks that
// the asker holds the identity (it signs a fresh nonce and this connection's
// hash), then asks the person to allow it. On Allow it sends a pair link that
// links without asking again, which the restoring device consumes like a
// scanned code. Nothing is handed over without a tap.

const b4a = require('b4a')
const sodium = require('sodium-universal')
const Protomux = require('protomux')
const c = require('compact-encoding')
const { deriveIdentity, validateMnemonic, normaliseMnemonic } = require('@peerloom/device-link/identity')
const { randomHex32, signChallenge, verifyChallenge } = require('@peerloom/device-link/handshake')
const { parsePairLink } = require('./pairLink')

const PROTOCOL = 'pearnote/restore/1'

// What the restoring device signs. An answer counts only on the connection it
// was made for.
function proofFor (nonce, conn) {
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, b4a.concat([b4a.from('pearnote/restore/2'), b4a.from(nonce, 'hex'), conn.handshakeHash]))
  return b4a.toString(out, 'hex')
}

// Topic prefixes and steps only, never keys or words.
function trace (name, extra) { try { console.warn('[pearnote trace] restore:' + name + (extra ? ' ' + JSON.stringify(extra) : '')) } catch {} }
const ASK_TIMEOUT_MS = 110_000
// Look the topic up again after these gaps: one lookup can miss (device-link
// does the same for its pair topic).
const LOOK_AGAIN_MS = [3000, 7000, 15000, 30000, 30000]
// The listening side announces again after these gaps, then every 5 minutes:
// an announce made while the app is still starting can be lost.
const ANNOUNCE_AGAIN_MS = [10000, 20000, 30000]
const ANNOUNCE_EVERY_MS = 5 * 60 * 1000

function ownTopic (mnemonic) {
  const key = b4a.alloc(32)
  sodium.crypto_generichash(key, b4a.from(normaliseMnemonic(mnemonic)))
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, b4a.from('pearnote/own-devices/1'), key)
  return out
}

const identityOf = (url) => { try { return parsePairLink(url).identity } catch { return null } }

// Per engine: the topic it listens on, open channels and requests waiting
// for the person's answer.
const states = new WeakMap()
function stateFor (ctx) {
  let s = states.get(ctx.engine)
  if (!s) { s = { topicHex: null, identityHex: null, handlers: new Set(), pending: new Map(), next: 1, onConn: null, closed: false, announceTimer: null }; states.set(ctx.engine, s) }
  return s
}

// Per connection: the restore channel of each topic and who handles it now.
const channels = new WeakMap()

// Open the restore channel for a topic on a connection; `onMessage(msg,
// send)` handles it. The channel id is the topic, so it only opens with a peer
// on the same topic. A channel still open from an earlier ask is used again,
// and pair() answers a peer that opens its side later.
function openChannel (conn, topic, onMessage) {
  const mux = Protomux.from(conn)
  const key = b4a.toString(topic, 'hex')
  if (!channels.has(mux)) channels.set(mux, new Map())
  const recs = channels.get(mux)
  let rec = recs.get(key)
  if (rec) {
    rec.onMessage = onMessage
    if (rec.send) return onMessage({ t: 'open' }, rec.send)
  } else {
    rec = { onMessage, send: null }
    recs.set(key, rec)
    mux.pair({ protocol: PROTOCOL, id: topic }, () => createChannel(mux, topic, rec))
  }
  createChannel(mux, topic, rec)
}

function createChannel (mux, topic, rec) {
  const ch = mux.createChannel({
    protocol: PROTOCOL,
    id: topic,
    onopen () { trace('open', { topic: b4a.toString(topic, 'hex').slice(0, 8) }); rec.send = send; rec.onMessage({ t: 'open' }, send) },
    onclose () { rec.send = null }
  })
  if (!ch) return
  const m = ch.addMessage({ encoding: c.json, onmessage (msg) { try { rec.onMessage(msg, send) } catch {} } })
  function send (msg) { try { m.send(msg) } catch {} }
  ch.open()
}

// Run `handler` on every connection, open now or later.
function addHandler (ctx, handler) {
  const s = stateFor(ctx)
  s.handlers.add(handler)
  if (!s.onConn) {
    s.onConn = (conn) => { for (const h of s.handlers) h(conn) }
    ctx.swarm.on('connection', s.onConn)
  }
  for (const conn of ctx.swarm.connections || []) handler(conn)
}

// An own device: listen on ownTopic for the phrase this device holds.
// `startPairing()` makes a pair link when the person allows.
function listen (ctx, mnemonic, identityHex, startPairing) {
  if (!mnemonic || !identityHex || !ctx.swarm) return
  const s = stateFor(ctx)
  const topic = ownTopic(mnemonic)
  const topicHex = b4a.toString(topic, 'hex')
  if (s.topicHex === topicHex) return
  if (s.topicHex) { try { ctx.swarm.leave(b4a.from(s.topicHex, 'hex')) } catch {} }
  s.topicHex = topicHex
  s.identityHex = identityHex
  trace('listen', { topic: topicHex.slice(0, 8), conns: ctx.swarm.connections ? ctx.swarm.connections.size : null })
  s.startPairing = startPairing
  if (!s.listener) {
    s.listener = (conn) => {
      let nonce = null
      openChannel(conn, b4a.from(s.topicHex, 'hex'), (msg, send) => {
        if (msg.t !== 'open') trace('got', { t: msg.t })
        if (msg.t === 'ask' && msg.identity === s.identityHex) {
          nonce = randomHex32()
          send({ t: 'challenge', nonce, v: 2 })
        } else if (msg.t === 'proof' && nonce && verifyChallenge(nonce, String(msg.sig || ''), s.identityHex)) {
          // From before the connection was signed too.
          nonce = null
          send({ t: 'no' })
          try { ctx.emit('pairingFailed', { code: 'update' }) } catch {}
        } else if (msg.t === 'proof' && nonce && verifyChallenge(proofFor(nonce, conn), String(msg.sig || ''), s.identityHex)) {
          nonce = null
          const id = s.next++
          s.pending.set(id, send)
          try { ctx.emit('restore:request', { id }) } catch {}
        }
      })
    }
    try { ctx.swarm.join(topic, { server: true, client: true }) } catch {}
    addHandler(ctx, s.listener)
    let i = 0
    const again = () => {
      if (s.closed) return
      const t = setTimeout(() => {
        if (s.closed) return
        try { const d = ctx.swarm.status(b4a.from(s.topicHex, 'hex')); if (d && d.refresh) d.refresh().catch(() => {}) } catch {}
        trace('announce', { conns: ctx.swarm.connections ? ctx.swarm.connections.size : null })
        again()
      }, i < ANNOUNCE_AGAIN_MS.length ? ANNOUNCE_AGAIN_MS[i++] : ANNOUNCE_EVERY_MS)
      if (t.unref) t.unref()
      s.announceTimer = t
    }
    const engine = ctx.engine
    if (engine && typeof engine.close === 'function') {
      const close = engine.close
      engine.close = async (...args) => {
        s.closed = true
        if (s.announceTimer) { clearTimeout(s.announceTimer); s.announceTimer = null }
        return close(...args)
      }
    }
    again()
    return
  }
  try { ctx.swarm.join(topic, { server: true, client: true }) } catch {}
  for (const conn of ctx.swarm.connections || []) s.listener(conn)
}

// The person's answer to a 'restore:request'.
async function answer (ctx, id, allow) {
  const s = stateFor(ctx)
  const send = s.pending.get(id)
  if (!send) throw new Error('That request has gone. Ask again from the other device.')
  s.pending.delete(id)
  if (!allow) { send({ t: 'no' }); return { ok: true } }
  const { url } = await s.startPairing()
  send({ t: 'link', url })
  return { ok: true }
}

// The restoring device: ask own devices on ownTopic. Resolves with a pair
// link of the words' own identity once one of them allows it.
// `stopped`: a promise that ends the asking early (the notes were found on a
// seeder instead, src/restoring.js).
async function ask (ctx, words, { stopped = null } = {}) {
  const mnemonic = normaliseMnemonic(String(words || ''))
  if (!validateMnemonic(mnemonic)) throw new Error('Those words are not a PearNote recovery phrase. Check each word and the order.')
  const id = await deriveIdentity(mnemonic)
  const identityHex = b4a.toString(id.identityKeyPair.publicKey, 'hex')
  const secretKey = id.identityKeyPair.secretKey
  const topic = ownTopic(mnemonic)
  const s = stateFor(ctx)
  trace('ask', { topic: b4a.toString(topic, 'hex').slice(0, 8), conns: ctx.swarm.connections ? ctx.swarm.connections.size : null })
  return new Promise((resolve, reject) => {
    let done = false
    let look = null
    let old = false
    const finish = (err, url) => {
      if (done) return
      done = true
      clearTimeout(timer)
      clearTimeout(look)
      s.handlers.delete(handler)
      try { ctx.swarm.leave(topic) } catch {}
      err ? reject(err) : resolve(url)
    }
    const timer = setTimeout(() => finish(new Error(old ? 'Update PearNote on your other device, then try again.' : 'None of your other devices answered. Open PearNote on one of them, then try again.')), ASK_TIMEOUT_MS)
    if (stopped) stopped.then(() => finish(new Error('stopped')))
    const handler = (conn) => {
      openChannel(conn, topic, (msg, send) => {
        if (done) return
        if (msg.t !== 'open') trace('got', { t: msg.t })
        if (msg.t === 'open') send({ t: 'ask', identity: identityHex })
        else if (msg.t === 'challenge' && msg.v !== 2) old = true
        else if (msg.t === 'challenge' && typeof msg.nonce === 'string' && /^[0-9a-f]{64}$/.test(msg.nonce)) send({ t: 'proof', sig: signChallenge(proofFor(msg.nonce, conn), secretKey) })
        else if (msg.t === 'link' && identityOf(msg.url) === identityHex) finish(null, msg.url)
        else if (msg.t === 'no') finish(new Error('Your other device did not allow it.'))
      })
    }
    try { ctx.swarm.join(topic, { server: true, client: true }) } catch {}
    addHandler(ctx, handler)
    let i = 0
    const again = () => {
      if (done || i >= LOOK_AGAIN_MS.length) return
      look = setTimeout(() => {
        if (done) return
        trace('look', { conns: ctx.swarm.connections ? ctx.swarm.connections.size : null })
        try { const d = ctx.swarm.status(topic); if (d && d.refresh) d.refresh().catch(() => {}) } catch {}
        again()
      }, LOOK_AGAIN_MS[i++])
    }
    again()
  })
}

module.exports = { ownTopic, listen, answer, ask }
