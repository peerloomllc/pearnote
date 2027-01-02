// Which devices may write in this person's notebook and vaults (wire protocol
// amendment "own devices prove the key"). A device proves that it holds the
// base's encryption key, which the person's own devices get by linking, in the
// sealed entry of a move, or from the keyring with the 12 words.
//
// Protomux channel `pearnote/own/1`. Its id is made from the key, so a base is
// not named to anyone who does not have it.
//
//   hello { writerKey, node, by, ask, mac }
//
// node: the sender's public key on the network, which has to be the other end of
// this connection. by: its app key, as in the device list. ask: it cannot write
// yet and wants to. Every device also says hello for the notebook when it can
// write already, so the others know that it proves the key.
//
// PearNote 1.1.4 and older cannot. While a device in the list has not said
// hello, core's pair hello still admits devices (mintAddWriter).

const Protomux = require('protomux')
const c = require('compact-encoding')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const { isNoteBase } = require('./noteWire')

const PROTOCOL = 'pearnote/own/1'
const ASK_EVERY_MS = 3000
// Asking goes on until the answer has synced; one entry is enough.
const AGAIN_MS = 30000
const PROVED = 'own:proved:'
const HEX64 = /^[0-9a-f]{64}$/
const hex = (b) => b4a.toString(b, 'hex')

function keyed (keyHex, parts) {
  const out = b4a.alloc(32)
  sodium.crypto_generichash(out, b4a.from(JSON.stringify([PROTOCOL, ...parts])), b4a.from(keyHex, 'hex'))
  return out
}
const channelId = (keyHex, baseId) => keyed(keyHex, ['channel', baseId])
const macOf = (keyHex, baseId, m) => hex(keyed(keyHex, ['hello', baseId, m.writerKey, m.node, m.by, m.ask]))

// Is this the hello of a device that holds the key, over this connection?
function validHello (m, { baseId, keyHex, node }) {
  return !!m && HEX64.test(m.writerKey || '') && HEX64.test(m.by || '') && typeof m.ask === 'boolean' &&
    !!node && m.node === node && m.mac === macOf(keyHex, baseId, m)
}

const services = new WeakMap() // engine -> service
const byIdentity = new WeakMap() // the engine's identity, which core gives mintAddWriter -> service

// Started once per engine, with the notebook. note:list then looks at what it
// has just opened (a new vault, a notebook that moved).
function start (ctx) {
  let s = services.get(ctx.engine)
  if (!s) {
    s = createService(ctx)
    services.set(ctx.engine, s)
    byIdentity.set(ctx.identity, s)
  }
  return s
}

function createService (ctx) {
  const muxes = new Map() // mux -> the notebooks said hello for on it
  const known = new Map() // baseId -> { keyHex, id }
  const admitted = new Map() // baseId/writerKey -> when

  // The notebook and the vaults; a shared note's base has rules of its own.
  async function ownBase (baseId) {
    const base = ctx.bases.get(baseId)
    if (!base || await isNoteBase(base.view)) return null
    if (!known.has(baseId)) {
      const keyHex = (await ctx.localDb.get('groups:joined:' + baseId))?.value?.encryptionKey
      if (!HEX64.test(keyHex || '')) return null
      known.set(baseId, { keyHex, id: channelId(keyHex, baseId) })
    }
    return { base, ...known.get(baseId) }
  }

  function onConnection (conn) {
    const mux = Protomux.from(conn)
    if (muxes.has(mux)) return
    muxes.set(mux, new Set())
    conn.on('close', () => muxes.delete(mux))
    mux.pair({ protocol: PROTOCOL }, async (id) => {
      for (const baseId of ctx.bases.keys()) {
        const own = await ownBase(baseId).catch(() => null)
        if (own && b4a.equals(own.id, id)) return open(mux, baseId, own)
      }
    })
    look().catch(() => {})
  }

  function open (mux, baseId, own) {
    if (mux.opened({ protocol: PROTOCOL, id: own.id })) return
    let timer = null
    const ch = mux.createChannel({
      protocol: PROTOCOL,
      id: own.id,
      onopen: () => {
        hello()
        timer = setInterval(() => { if (!own.base.writable) hello() }, ASK_EVERY_MS)
        if (timer.unref) timer.unref()
      },
      onclose: () => clearInterval(timer)
    })
    if (!ch) return
    const message = ch.addMessage({ encoding: c.json, onmessage: (m) => onHello(mux, baseId, own, m).catch(() => {}) })
    function hello () {
      const m = { writerKey: hex(own.base.local.key), node: hex(ctx.swarm.keyPair.publicKey), by: hex(ctx.identity.publicKey), ask: !own.base.writable }
      message.send({ ...m, mac: macOf(own.keyHex, baseId, m) })
    }
    ch.open()
  }

  async function onHello (mux, baseId, own, m) {
    if (!validHello(m, { baseId, keyHex: own.keyHex, node: hex(mux.stream.remotePublicKey) })) return
    if (!(await ctx.localDb.get(PROVED + m.by))) await ctx.localDb.put(PROVED + m.by, { at: Date.now() })
    if (!m.ask || !own.base.writable || ctx.bases.get(baseId) !== own.base) return
    const key = baseId + '/' + m.writerKey
    if (Date.now() - (admitted.get(key) || 0) < AGAIN_MS) return
    admitted.set(key, Date.now())
    await ctx.append(baseId, { type: 'addWriter', pubkey: m.writerKey }).catch((e) => { admitted.delete(key); throw e })
  }

  // Open the channel where this device wants to write, and once per connection
  // for the notebook.
  async function look () {
    const notebookId = await require('./notes').own.notebookId(ctx)
    for (const baseId of [...ctx.bases.keys()]) {
      const own = await ownBase(baseId).catch(() => null)
      if (!own) continue
      for (const [mux, said] of muxes) {
        if (own.base.writable && (baseId !== notebookId || said.has(baseId))) continue
        said.add(baseId)
        open(mux, baseId, own)
      }
    }
  }

  // Has every other device in the list proved the key? Right after a removal the
  // list is empty for a moment; an older device then gets in at its next try.
  async function allProve () {
    const dl = await require('./devices').getDeviceLink(ctx)
    for (const d of await dl.listLinkedDevices()) {
      if (!d.self && !(d.appPubkey && await ctx.localDb.get(PROVED + d.appPubkey))) return false
    }
    return true
  }

  ctx.swarm.on('connection', onConnection)
  for (const conn of ctx.swarm.connections || []) onConnection(conn)
  const timer = setInterval(() => look().catch(() => {}), ASK_EVERY_MS)
  if (timer.unref) timer.unref()
  const engine = ctx.engine
  if (engine && typeof engine.close === 'function') {
    const close = engine.close
    engine.close = async (...args) => {
      clearInterval(timer)
      return close(...args)
    }
  }
  return { look, allProve }
}

// Core's pair hello: never on a shared note's base, where devices get in only
// through inviteUse and admit, and on the others only while a device in the
// list is too old to prove the key.
async function mintAddWriter (writerKey, { base, identity }) {
  if (await isNoteBase(base.view)) return null
  const s = byIdentity.get(identity)
  return s && !(await s.allProve()) ? { type: 'addWriter', pubkey: writerKey } : null
}

module.exports = { start, mintAddWriter, channelId, macOf, PROTOCOL, PROVED }
