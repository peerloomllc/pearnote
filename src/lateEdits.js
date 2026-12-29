// Typing that reached a vault after its note had moved to another one. The
// vault it left no longer has the note, so the entry shows nowhere. Each
// device reads what is new in its vaults' logs, and adds typing of a note that
// left to that note where it is now, as ordinary typing (DECISIONS.md,
// 2026-12-29). A note that was deleted for good stays deleted.

const Y = require('yjs')
const b4a = require('b4a')
const wire = require('./notebookWire')
const pictures = require('./pictures')
const { yParts, applyAll } = require('./yParts')

// In localDb, both + groupId. How far each writer's log was read:
const READ = 'late:read:' // { writer: length }
// Notes that left: `gone` are in no other vault here (deleted, or that vault
// has not synced yet), `again` could not be finished.
const LEFT = 'late:left:' // { gone: [id], again: [id] }
// `again` reads the whole log, so not at every change.
const AGAIN_MS = 60000

// Calls onOp for each entry after `from`. -> { read, whole }: how far it got,
// and whether that is all of it (a block may not have synced yet).
async function readLog (base, from, onOp) {
  const read = {}
  let whole = true
  for await (const { key, value } of base.system.list()) {
    const writer = b4a.toString(key, 'hex')
    let i = from[writer] || 0
    if (i < value.length) {
      const core = base._makeWriterCore(key)
      try {
        await core.ready()
        for (; i < value.length; i++) {
          const block = await core.get(i, { timeout: 10000 })
          const bytes = block && block.node && block.node.value
          if (!bytes) continue
          let op
          try { op = JSON.parse(b4a.toString(bytes)) } catch { continue }
          if (op && op.v === wire.WIRE_VERSION && wire.isId(op.note)) onOp(op)
        }
      } catch { whole = false } finally {
        await core.close().catch(() => {})
      }
    }
    read[writer] = i
  }
  return { read, whole }
}

const runs = new WeakMap() // engine -> { on, again }
// spaces(): every vault open here, [{ groupId, base }].
async function addLateEdits (ctx, spaces, notebook) {
  const s = runs.get(ctx.engine) || {}
  runs.set(ctx.engine, s)
  if (s.on) { s.again = true; return }
  s.on = true
  try {
    do {
      s.again = false
      const retry = Date.now() - (s.tried || 0) > AGAIN_MS
      if (retry) s.tried = Date.now()
      await run(ctx, await spaces(), notebook, retry)
    } while (s.again)
  } finally { s.on = false }
}

async function run (ctx, spaces, notebook, retry) {
  const get = async (key) => (await ctx.localDb.get(key).catch(() => null))?.value
  const made = new Set()
  const seen = []
  for (const sp of spaces) {
    const from = await get(READ + sp.groupId) || {}
    const left = await get(LEFT + sp.groupId) || { gone: [], again: [] }
    const ids = new Set(retry ? left.again : [])
    const { read } = await readLog(sp.base, from, (op) => {
      if (op.type === 'note') made.add(op.note)
      else if (op.type === 'purge' || op.type === 'y') ids.add(op.note)
    })
    seen.push({ sp, from, read, left, ids })
  }
  for (const { sp, from, read, left, ids } of seen) {
    const gone = new Set(left.gone)
    for (const id of gone) if (made.has(id)) ids.add(id)
    const again = new Set(left.again)
    const moved = new Map() // id -> the vaults it is in now
    for (const id of ids) {
      gone.delete(id)
      again.delete(id)
      const key = wire.noteKey(id)
      if (await sp.base.view.get(key)) continue
      const to = []
      for (const other of spaces) if (other !== sp && await other.base.view.get(key)) to.push(other)
      if (to.length) moved.set(id, to)
      else gone.add(id)
    }
    if (moved.size) {
      const edits = new Map([...moved.keys()].map((id) => [id, []]))
      const { whole } = await readLog(sp.base, {}, (op) => {
        if (edits.has(op.note) && wire.notebookDecision(op, { noteExists: true }) === 'accept' && op.type === 'y') edits.get(op.note).push(op)
      })
      for (const [id, to] of moved) {
        let done = whole
        for (const other of to) if (!await carry(ctx, notebook, id, edits.get(id), sp, other).catch(() => false)) done = false
        if (!done) again.add(id)
      }
    }
    // Before how far it was read: a stop in between only reads it again.
    const next = { gone: [...gone], again: [...again] }
    if (JSON.stringify(next) !== JSON.stringify(left)) await ctx.localDb.put(LEFT + sp.groupId, next)
    if (JSON.stringify(read) !== JSON.stringify(from)) await ctx.localDb.put(READ + sp.groupId, read)
  }
}

// Adds what `edits` have and the note in the vault `to` lacks, with its
// pictures. false: not possible on this device yet.
async function carry (ctx, notebook, id, edits, from, to) {
  if (!edits.length) return true
  let { groupId, base } = to
  let prefix = wire.yPrefix(id)
  const shared = (await (await notebook()).base.view.get('shared/' + id))?.value
  // A note you shared lives in its note base. One somebody shared with you
  // keeps to what is in it (src/notes.js, replay).
  if (shared) {
    if (shared.role !== 'owner') return true
    groupId = shared.baseId
    base = ctx.bases.get(groupId)
    prefix = 'y/'
    if (!base || await base.view.get('moved')) return false
  }
  const rows = []
  for await (const e of base.view.createReadStream(wire.range(prefix))) rows.push(e.value.data)
  const doc = new Y.Doc()
  applyAll(doc, rows)
  const had = Y.encodeStateVector(doc)
  const known = new Set(pictures.images(doc).map((p) => p.hash))
  let more = false
  doc.on('update', () => { more = true })
  applyAll(doc, edits.map((op) => op.data))
  if (!more) return true
  if (!base.writable) return false
  await pictures.rehome(ctx, from.groupId, groupId, doc, known)
  // Version history shows it at the time the last of it was typed.
  const clocks = Y.decodeStateVector(had)
  const late = edits.filter((op) => { try { return [...Y.parseUpdateMeta(b4a.from(op.data, 'base64')).to].some(([client, clock]) => clock > (clocks.get(client) || 0)) } catch { return false } })
  const at = Math.max(...(late.length ? late : edits).map((op) => op.at || 0))
  await ctx.append(groupId, yParts(doc, had).map((data) => ({ type: 'y', ...(shared ? {} : { note: id }), data, ...(at ? { at } : {}), v: wire.WIRE_VERSION })))
  return true
}

module.exports = { addLateEdits }
