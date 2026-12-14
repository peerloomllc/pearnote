// PearNote Bare worklet entry. The P2P plumbing lives in @peerloom/core; this
// wires the notebook's apply rules (src/notebookWire.js) and the note methods
// (src/notes.js) into the engine and starts the IPC loop. The RN shell sends
// { id, method, args } over BareKit IPC.

// Fix hypercore's crash after a flush before any core opens
// (see hypercoreSnapshotPatch.js, from PearCare).
require('./hypercoreSnapshotPatch').applySnapshotFlushFix(require('hypercore/lib/session-state'))

const { createGroupEngine } = require('@peerloom/core/engine')
const { applyNotebookOp } = require('./notebookWire')
const notes = require('./notes')
const devices = require('./devices')
const pictures = require('./pictures')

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

const engine = createGroupEngine({
  mark,
  appId: 'pearnote',
  applyOps: applyNotebookOp,
  methods: { ...notes, ...devices.methods, ...pictures.methods },
})

engine.start()
