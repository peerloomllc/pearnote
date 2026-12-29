// One entry holds at most MAX_Y of a note (src/notebookWire.js). What is
// bigger is written as several ordinary entries, one after the other, which
// every version reads as it reads typing.

const Y = require('yjs')
const b4a = require('b4a')
const { MAX_Y } = require('./notebookWire')

const b64 = (update) => b4a.toString(update, 'base64')

// What `doc` has beyond the state vector `sv` (everything without one), as
// base64 updates that each fit in one entry.
function yParts (doc, sv, max = MAX_Y) {
  const whole = b64(Y.encodeStateAsUpdate(doc, sv))
  if (whole.length <= max) return [whole]
  const all = new Y.Doc({ gc: false })
  Y.applyUpdate(all, Y.encodeStateAsUpdate(doc))
  const { ds, sv: to } = Y.snapshot(all)
  const from = sv ? Y.decodeStateVector(sv) : new Map()
  const clients = [...to.keys()]
  const start = (c) => Math.min(from.get(c) || 0, to.get(c))
  // The state with the first `n` new characters and nodes, client by client.
  const upTo = (n) => new Map(clients.map((c) => {
    const take = Math.max(0, Math.min(n, to.get(c) - start(c)))
    n -= take
    return [c, start(c) + take]
  }))
  const cut = (a, b) => {
    const part = b64(Y.encodeStateAsUpdate(Y.createDocFromSnapshot(all, Y.createSnapshot(ds, upTo(b))), Y.encodeStateVector(upTo(a))))
    if (part.length <= max || b - a < 2) return [part]
    const mid = Math.floor((a + b) / 2)
    return [...cut(a, mid), ...cut(mid, b)]
  }
  const parts = cut(0, clients.reduce((n, c) => n + to.get(c) - start(c), 0))
  // Updates that wait for one this device does not have yet.
  const waiting = all.store.pendingStructs
  if (waiting) parts.push(b64(Y.convertUpdateFormatV2ToV1(waiting.update)))
  return parts
}

// Puts updates (base64) into a document. One that throws is left out, the
// same way on every device (wire protocol §2, bad updates).
function applyAll (doc, list) {
  const updates = list.map((data) => b4a.from(data, 'base64'))
  const tryOn = (us) => {
    const scratch = new Y.Doc()
    Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc))
    for (const u of us) Y.applyUpdate(scratch, u)
  }
  let good = updates
  try { tryOn(updates) } catch { good = updates.filter((u) => { try { tryOn([u]); return true } catch { return false } }) }
  for (const u of good) Y.applyUpdate(doc, u)
}

module.exports = { yParts, applyAll }
