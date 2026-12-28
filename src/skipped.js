// Rows an older version skipped. Autobase runs each entry through `apply`
// once, so a device whose version did not know an op yet never gets its row,
// not even after it updates: a vault made while this device was on 1.0.0
// stays missing here. Once per base, this device reads what it already
// applied and adds the ops whose row is missing again.
//
// These four ops came after 1.0.0. Do not add more: store new data in an op
// every released version already keeps as it is (DECISIONS.md, 2026-12-28).

const b4a = require('b4a')
const wire = require('./notebookWire')

const DONE = 'skipped:checked:' // + groupId, in localDb
const running = new WeakMap() // base -> true

function rowKey (op) {
  switch (op.type) {
    case 'vault': return 'vault/' + op.vault
    case 'filed': return 'filed/' + op.note
    case 'settings': return 'settings'
    case 'word': return wire.isWord(op.word) ? wire.wordPrefix(op) + wire.wordKey(op.word) : null
    default: return null
  }
}

// Each row's last op per writer: row key -> [op].
async function readOps (base) {
  const found = new Map()
  for await (const { key, value } of base.system.list()) {
    const core = base._makeWriterCore(key)
    try {
      await core.ready()
      const mine = new Map()
      for (let i = 0; i < value.length; i++) {
        const block = await core.get(i, { timeout: 10000 })
        const bytes = block && block.node && block.node.value
        if (!bytes) continue
        let op
        try { op = JSON.parse(b4a.toString(bytes)) } catch { continue }
        const row = op && op.v === wire.WIRE_VERSION ? rowKey(op) : null
        // A vault's keys are in its first op only; deleting it is a later one.
        if (row) mine.set(row, op.type === 'vault' ? { ...mine.get(row), ...op } : op)
      }
      for (const [row, op] of mine) found.set(row, [...(found.get(row) || []), op])
    } finally {
      await core.close().catch(() => {})
    }
  }
  return found
}

// The op that gives the missing row, or null when it was taken away since.
// Entries of different devices have no order here, so a word any device
// removed stays removed and a vault any device restored stays.
function missingOp (ops) {
  const last = ops[ops.length - 1]
  if (last.type === 'word') return ops.every((o) => o.on) ? last : null
  if (last.type !== 'vault') return last
  const op = Object.assign({}, ...ops)
  if (ops.some((o) => o.deleted === null)) op.deleted = null
  return op
}

async function addSkipped (ctx, groupId, base) {
  if (!base.writable || running.has(base)) return
  if ((await ctx.localDb.get(DONE + groupId).catch(() => null))?.value) return
  running.set(base, true)
  try {
    for (const [row, ops] of await readOps(base)) {
      if (await base.view.get(row)) continue
      const op = missingOp(ops)
      if (op) await ctx.append(groupId, op)
    }
    await base.update()
    await ctx.localDb.put(DONE + groupId, { at: Date.now() })
    try { ctx.emit('group:updated', { groupId }) } catch {}
  } finally {
    running.delete(base) // a failed read is tried again with the next list
  }
}

module.exports = { addSkipped, missingOp }
