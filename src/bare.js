// PearNote Bare worklet entry. The P2P plumbing lives in @peerloom/core; this
// wires the apply rules (src/noteWire.js: note bases, else src/notebookWire.js) and the note methods
// (src/notes.js) into the engine and starts the IPC loop. The RN shell sends
// { id, method, args } over BareKit IPC.

const { createGroupEngine } = require('@peerloom/core/engine')
const noteWire = require('./noteWire')
const own = require('./own')
const notes = require('./notes')
const devices = require('./devices')
const pictures = require('./pictures')
const share = require('./share')
const relay = require('./relay')
const seeders = require('./seeders')
const Hyperswarm = require('hyperswarm')

// Bare aborts the whole worklet on an unhandled rejection or uncaught
// exception. Log it and keep going (PearList, 2026-07-30).
function guard (kind) {
  try {
    Bare.on(kind, (err) => { try { console.warn('[pearnote worklet] ' + kind + ': ' + ((err && err.message) || String(err))) } catch {} })
  } catch {}
}
if (typeof Bare !== 'undefined') { guard('unhandledRejection'); guard('uncaughtException') }

function mark (name, extra) {
  try { console.warn('[pearnote trace] ' + name + (extra ? ' ' + JSON.stringify(extra) : '')) } catch {}
}

// Autobase 7.28.x spins for ever on an append it cannot flush. Fixed before
// any base opens; see src/autobaseAppendPatch.js (from PearCare).
try {
  const fixed = require('./autobaseAppendPatch').applyAppendSpinFix(require('autobase'), require('autobase/node_modules/compact-encoding'), require('b4a'))
  mark('autobase:appendSpinFix', { applied: fixed })
} catch (e) { mark('autobase:appendSpinFix', { applied: false, err: (e && e.message) || String(e) }) }

// Hyperswarm can swap a working connection for a dead one; see
// src/hyperswarmDupPatch.js.
try {
  mark('hyperswarm:dupFix', { applied: require('./hyperswarmDupPatch').applyDupFix(Hyperswarm) })
} catch (e) { mark('hyperswarm:dupFix', { applied: false, err: (e && e.message) || String(e) }) }

const engine = createGroupEngine({
  mark,
  // The relay backstop (wire protocol §10, src/relay.js, as in PearCare):
  // direct first always, the relay only after the punch fails, and only while
  // "Connect anywhere" is on. createSwarm is sync, so the switch is read in
  // the background; until then nothing is relayed.
  createSwarm: ({ keyPair }) => {
    relay.hydrate(engine.localDb).catch(() => {})
    const swarm = new Hyperswarm({ keyPair, relayThrough: relay.swarmRelayThrough })
    swarm.dht = relay.relayingDht(swarm.dht)
    return swarm
  },
  appId: 'pearnote',
  applyOps: noteWire.applyOps,
  mintAddWriter: own.mintAddWriter,
  authorizeWriter: noteWire.authorizeWriter,
  methods: { ...notes, ...devices.methods, ...pictures.methods, ...share.methods, ...relay.methods, ...seeders.methods },
})

engine.start()
// iPhones: go to sleep with the app, so iOS does not end it (src/iosSleep.js).
if (typeof Bare !== 'undefined' && Bare.platform === 'ios') require('./iosSleep').sleepWithApp(Bare, () => engine.swarm, { log: mark })
// Backup to the person's seeders, if they paired any (src/seeders.js).
// Started once the engine has its swarm, which arrives with `init` (as in
// PearCare).
const seedingTimer = setInterval(() => {
  if (!engine.swarm || !engine.localDb) return
  clearInterval(seedingTimer)
  try { seeders.getSeeding(engine).start() } catch {}
}, 1000)
if (typeof seedingTimer.unref === 'function') seedingTimer.unref()

// On the desktop the worklet is a child of Electron, talking over stdin. When
// Electron goes away for any reason the pipe closes; close the stores and
// exit, so the data folder is not left locked (as in PearOffice). Phones talk
// over BareKit IPC and never get here.
if (typeof BareKit === 'undefined') {
  let closing = false
  const shutdown = () => {
    if (closing) return
    closing = true
    setTimeout(() => Bare.exit(0), 5000)
    engine.close().catch(() => {}).then(() => Bare.exit(0))
  }
  const stdin = require('bare-process').stdin
  stdin.on('end', shutdown)
  stdin.on('close', shutdown)
}
