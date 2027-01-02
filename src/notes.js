// The worklet's note methods (slice 1: one person, one device). The notebook
// is one core group (proposals/2026-12-13-wire-protocol.md §3), created on
// first use and remembered in localDb. Each note is a Yjs document whose
// updates are `y/` rows; this file keeps a decoded copy of each note in
// memory so the list can show titles and search can read the text.

const Y = require('yjs')
const b4a = require('b4a')
const sodium = require('sodium-universal')
const wire = require('./notebookWire')
const move = require('./move')
const bringing = require('./bring')
const pictures = require('./pictures')
const { isFolder, colourOf, foldersOf, isInside } = require('./folders')
const { addSkipped } = require('./skipped')
const { addLateEdits } = require('./lateEdits')
const { yParts } = require('./yParts')
const { defaultEncodeInvite } = require('@peerloom/core/engine')

const NOTEBOOK = 'notebook:group'
const TRASH_DAYS = 30
const DAY = 24 * 60 * 60 * 1000
const SNIPPET = 140

function newId () {
  const buf = b4a.alloc(16)
  sodium.randombytes_buf(buf)
  return b4a.toString(buf, 'hex')
}

// One state per engine (tests run several engines in one process).
const states = new WeakMap()
function stateFor (ctx) {
  let s = states.get(ctx.engine)
  if (!s) { s = { creating: null, docs: new Map(), dirty: new Set(), stale: new Set(), listSeen: null, saveTimer: null, snapsSwept: false }; states.set(ctx.engine, s) }
  return s
}

async function notebookId (ctx) {
  const row = (await ctx.localDb.get(NOTEBOOK).catch(() => null))?.value
  return row && row.groupId ? row.groupId : null
}

// When this device's notebook became current (0 on notebooks from before
// this was kept), for the keyring (src/keyring.js).
async function notebookSince (ctx) {
  const row = (await ctx.localDb.get(NOTEBOOK).catch(() => null))?.value
  return row && Number.isSafeInteger(row.since) ? row.since : 0
}

// The notebook's base, made on first use. Concurrent first calls share one.
async function notebook (ctx) {
  const s = stateFor(ctx)
  require('./own').start(ctx)
  const id = await notebookId(ctx)
  if (id) {
    const base = ctx.bases.get(id)
    if (!base) throw new Error('notebook not open yet')
    return { groupId: id, base }
  }
  if (!s.creating) {
    s.creating = (async () => {
      const g = await ctx.createGroup({ name: 'notebook' })
      await ctx.localDb.put(NOTEBOOK, { groupId: g.groupId, since: Date.now() })
      return { groupId: g.groupId, base: g.base }
    })().finally(() => { s.creating = null })
  }
  return s.creating
}

const blake2b = (bytes) => { const h = b4a.alloc(32); sodium.crypto_generichash(h, bytes); return b4a.toString(h, 'hex') }

async function append (ctx, op) {
  await appendIn(ctx, await notebook(ctx), op)
}
async function appendIn (ctx, { groupId, base }, op) {
  await ctx.append(groupId, { ...op, v: wire.WIRE_VERSION })
  await base.update()
}

// Vaults (proposals/2026-12-16-vaults.md). The notebook is the vault `main`;
// each other vault is a base of its own whose keys are a `vault/` row in the
// notebook. The vault open on this device is kept in its localDb.
const CURRENT = 'vault:current'
async function vaultRows (ctx) {
  const { base } = await notebook(ctx)
  return (await rows(base.view, 'vault/')).map((e) => ({ id: e.key.slice('vault/'.length), ...e.value }))
}
// { groupId, base, vault } for a vault, joining its base here the first time.
async function vaultSpace (ctx, vault) {
  const nb = await notebook(ctx)
  if (!vault || vault === 'main') return { ...nb, vault: 'main' }
  const row = (await nb.base.view.get('vault/' + vault))?.value
  if (!row || gone(row)) throw new Error('no such vault')
  if (!ctx.bases.get(row.baseId)) {
    await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: row.baseId, groupKey: row.topicKey, encryptionKey: row.encryptionKey, bootstrap: row.bootstrap, name: 'vault' }) })
  }
  const base = ctx.bases.get(row.baseId)
  if (!base) throw new Error('vault not open yet')
  return { groupId: row.baseId, base, vault }
}
// A deleted vault stays in the Trash for 30 days, then is closed for good.
const gone = (row) => !!row.deleted && Date.now() - row.deleted.at > TRASH_DAYS * DAY
async function currentVault (ctx) {
  return (await ctx.localDb.get(CURRENT).catch(() => null))?.value?.vault || 'main'
}
// The vault open on this device; Notes when that one cannot be opened or
// was deleted.
async function space (ctx) {
  const v = await currentVault(ctx)
  if (v !== 'main') {
    const row = (await (await notebook(ctx)).base.view.get('vault/' + v))?.value
    if (row && !row.deleted) { try { return await vaultSpace(ctx, v) } catch {} }
  }
  return vaultSpace(ctx, 'main')
}
// The vault a note is in: a shared note's is its `filed/` row in the
// notebook (Notes without one); else the open vault, else whichever holds it.
async function spaceOf (ctx, id) {
  if (wire.isId(id)) {
    const nb = await notebook(ctx)
    if (await nb.base.view.get('shared/' + id)) {
      const filed = (await nb.base.view.get('filed/' + id))?.value
      return (filed && await vaultSpace(ctx, filed.vault).catch(() => null)) || { ...nb, vault: 'main' }
    }
  }
  const cur = await space(ctx)
  if (!wire.isId(id) || await cur.base.view.get(wire.noteKey(id))) return cur
  for (const v of ['main', ...(await vaultRows(ctx)).map((r) => r.id)]) {
    if (v === cur.vault) continue
    const sp = await vaultSpace(ctx, v).catch(() => null)
    if (sp && await sp.base.view.get(wire.noteKey(id))) return sp
  }
  return cur
}
// Every vault's base open here, so each syncs while the app is open. A vault
// deleted over 30 days ago is closed and dropped from the seeders, and the
// shared notes filed in it go to Notes.
async function ensureVaults (ctx) {
  const nb = await notebook(ctx)
  for (const r of await vaultRows(ctx)) {
    if (!gone(r)) { await vaultSpace(ctx, r.id).catch(() => {}); continue }
    for (const f of await rows(nb.base.view, 'filed/')) {
      if (f.value.vault === r.id) await append(ctx, { type: 'filed', note: f.key.slice('filed/'.length), vault: 'main' }).catch(() => {})
    }
    const base = ctx.bases.get(r.baseId)
    if (base) {
      require('./seeders').dropBase(ctx, base.key).catch(() => {})
      try { await ctx.destroyGroup(r.baseId) } catch {}
    }
  }
}

// In the background: the list does not wait for it (src/skipped.js).
async function addSkippedRows (ctx) {
  const nb = await notebook(ctx)
  await addSkipped(ctx, nb.groupId, nb.base)
  for (const r of await vaultRows(ctx)) {
    const base = ctx.bases.get(r.baseId)
    if (base) await addSkipped(ctx, r.baseId, base)
  }
}

// Every vault open here, for src/lateEdits.js.
async function openSpaces (ctx) {
  const out = []
  for (const v of ['main', ...(await vaultRows(ctx)).map((r) => r.id)]) {
    const sp = await vaultSpace(ctx, v).catch(() => null)
    if (sp) out.push(sp)
  }
  return out
}

async function rows (view, prefix) {
  const out = []
  for await (const e of view.createReadStream(wire.range(prefix))) out.push(e)
  return out
}

async function wordsIn (view, where) {
  return (await rows(view, wire.wordPrefix(where))).map((e) => e.value.word).sort((a, b) => a.localeCompare(b))
}

// The `y/` rows of a note this device has not applied yet. Rows are keyed
// y/<note>/<writer>/<seq> and a writer's seq only grows, so `marks` (the
// highest seq applied per writer) says where each writer's new rows start.
// One seek finds each writer; the rows before its mark are never read.
// A shared note's rows in its note base are y/<writer>/<seq>, read the same way.
async function newRows (view, prefix, marks) {
  const out = []
  let after = null
  for (;;) {
    let first = null
    for await (const e of view.createReadStream({ ...(after ? { gt: after } : { gte: prefix }), lt: prefix + '\xff', limit: 1 })) first = e
    if (!first) break
    const writer = first.key.slice(prefix.length).split('/')[0]
    const wp = prefix + writer + '/'
    const mark = marks[writer]
    for await (const e of view.createReadStream(mark != null ? { gt: wp + seqKey(mark), lt: wp + '\xff' } : { gte: wp, lt: wp + '\xff' })) out.push(e)
    after = wp + '\xff'
  }
  return out
}
const seqKey = (n) => String(n).padStart(12, '0')

// Each update is tried on a scratch copy first: one that throws is skipped,
// the same way on every device (wire protocol §2, bad updates). The new rows
// are tried together first, and one by one only if that throws.
function applyRows (entry, id, list, prefix, marks) {
  const updates = list.map((e) => b4a.from(e.value.data, 'base64'))
  const tryOn = (us) => {
    const scratch = new Y.Doc()
    Y.applyUpdate(scratch, Y.encodeStateAsUpdate(entry.doc))
    for (const u of us) Y.applyUpdate(scratch, u)
  }
  let good = updates
  try { tryOn(updates) } catch {
    good = updates.filter((u) => {
      try { tryOn([u]); return true } catch (err) {
        try { console.warn('[pearnote] skipped a bad update in ' + id.slice(0, 8) + ': ' + (err && err.message)) } catch {}
        return false
      }
    })
  }
  for (const u of good) Y.applyUpdate(entry.doc, u, 'remote')
  for (const e of list) {
    const [writer, seq] = e.key.slice(prefix.length).split('/')
    const n = Number(seq)
    if (!(marks[writer] >= n)) marks[writer] = n
    if (e.value.at > entry.updated) entry.updated = e.value.at
  }
}
// Changes whenever a note gets a new saved edit, whatever its clock says, so
// the UI can tell which notes changed (Linked from and Mentioned in are only
// asked for again then).
function rev (entry) {
  let n = 0
  for (const v of Object.values(entry.marks)) n += v
  for (const v of Object.values(entry.baseMarks)) n += v
  return n + ':' + (entry.baseId || '')
}

// Each device keeps a copy of every note in its localDb (never synced):
// the note's state, the marks it covers and its summary, so opening the app
// reads only edits made since (wire protocol §2, local snapshot).
const SNAP = 'snap:'
const SAVE_DELAY_MS = 2000

function scheduleSave (ctx, s, id, entry) {
  s.dirty.add(id)
  if (s.saveTimer) return
  s.saveTimer = setTimeout(() => {
    s.saveTimer = null
    const ids = [...s.dirty]
    s.dirty.clear()
    for (const nid of ids) {
      const e = s.docs.get(nid)
      if (!e) continue
      ctx.localDb.put(SNAP + nid, { state: b4a.toString(Y.encodeStateAsUpdate(e.doc), 'base64'), marks: e.marks, baseMarks: e.baseMarks, baseId: e.baseId, updated: e.updated, sum: e.sum }).catch(() => {})
    }
  }, SAVE_DELAY_MS)
  if (typeof s.saveTimer.unref === 'function') s.saveTimer.unref()
}

// A summary stored by an older build lacks what was added since, or was made
// another way (`v`).
const SUMMARY = 2
const complete = (sum) => !!(sum && sum.v === SUMMARY)

const emptyEntry = () => ({ doc: new Y.Doc(), marks: {}, baseMarks: {}, updated: 0, sum: null })

// A note's Y.Doc and summary, brought up to date with its new `y/` rows. A
// shared note reads its note base and any notebook rows for it too (edits
// made before sharing, or before this device was added to the note base):
// merging an update twice changes nothing.
async function noteDoc (ctx, view, id) {
  const s = stateFor(ctx)
  s.stale.delete(id)
  let entry = s.docs.get(id)
  if (!entry) {
    entry = emptyEntry()
    const snap = (await ctx.localDb.get(SNAP + id).catch(() => null))?.value
    if (snap) {
      try {
        Y.applyUpdate(entry.doc, b4a.from(snap.state, 'base64'), 'remote')
        entry.marks = snap.marks || {}
        entry.baseMarks = snap.baseMarks || {}
        entry.baseId = snap.baseId || null
        entry.updated = snap.updated || 0
        entry.sum = snap.sum || null
      } catch { entry = emptyEntry() }
    }
    s.docs.set(id, entry)
  }
  let nb = await noteBase(ctx, view, id)
  const same = nb ? await continues(ctx, entry, nb) : true
  if (same === null) nb = null
  else if (!same) {
    entry = emptyEntry()
    s.docs.set(id, entry)
  }
  entry.view = view
  let changed = false
  const fresh = await newRows(view, wire.yPrefix(id), entry.marks)
  if (fresh.length) { applyRows(entry, id, fresh, wire.yPrefix(id), entry.marks); changed = true }
  if (nb) {
    // The note moved to a new base (someone was removed): its writer keys
    // and seqs start over there.
    if (entry.baseId && entry.baseId !== nb.row.baseId) entry.baseMarks = {}
    if (entry.baseId !== nb.row.baseId) { entry.baseId = nb.row.baseId; changed = true }
    const more = await newRows(nb.base.view, 'y/', entry.baseMarks)
    if (more.length) { applyRows(entry, id, more, 'y/', entry.baseMarks); changed = true }
  }
  if (changed) {
    entry.sum = null
    scheduleSave(ctx, s, id, entry)
  }
  if (!complete(entry.sum)) entry.sum = safeSummary(entry.doc, id)
  return entry
}

// Does this device's copy of a note belong to the note base it is in now? A
// note someone else shared starts from the synced rows, and its copy is kept
// when the note moves to a new base of the same person. null: not known until
// the new base has synced.
async function continues (ctx, entry, nb) {
  if (nb.row.role === 'owner' || entry.baseId === nb.row.baseId) return true
  const owner = async (base) => base ? (await base.view.get('note'))?.value?.owner : null
  const was = entry.baseId ? await owner(ctx.bases.get(entry.baseId)) : null
  if (!was) return false
  const now = await owner(nb.base)
  return now ? was === now : null
}

// Notes with notebook rows added since the last list, or null when that
// cannot be told (the first list, another notebook, a failed read). Autobase
// truncates the view when it reorders, so the diff starts from the lowest
// length the view was cut back to since then; every cut is counted and must
// match the change in the core's fork, or every note is read again.
const cuts = new WeakMap()
async function changedNotes (s, view) {
  const core = view.core
  let log = cuts.get(core)
  if (!log) {
    log = { start: 0, tos: [] }
    core.on('truncate', (to) => log.tos.push(to))
    cuts.set(core, log)
  }
  const seen = s.listSeen
  const since = log.tos
  const now = { view, version: view.version, fork: core.fork, cut: log.start + since.length }
  s.listSeen = now
  log.start = now.cut
  log.tos = []
  if (!seen || seen.view !== view || seen.cut !== now.cut - since.length || now.fork - seen.fork !== since.length) return null
  const from = Math.min(seen.version, ...since)
  if (from > now.version) return null
  const ids = new Set()
  try {
    for await (const d of view.createDiffStream(from, wire.range('y/'))) {
      ids.add((d.left || d.right).key.slice(2).split('/')[0])
    }
  } catch { return null }
  return ids
}

// Version history: a note's saved updates with the time each was made,
// oldest first (its notebook rows and, once shared, the rows of every note
// base it has been in that is still open here, so edits from before a move
// to new keys are kept).
async function timedUpdates (ctx, view, id) {
  const list = await rows(view, wire.yPrefix(id))
  for (const base of ctx.bases.values()) {
    if (base.view === view) continue
    const note = (await base.view.get('note').catch(() => null))?.value
    if (note && note.noteId === id) list.push(...await rows(base.view, 'y/'))
  }
  return list.filter((e) => e.value && typeof e.value.data === 'string')
    .map((e) => ({ at: Number(e.value.at) || 0, data: e.value.data }))
    .sort((a, b) => a.at - b.at)
}

// Edits with less than this between them count as one version.
const VERSION_GAP = 5 * 60 * 1000
const MAX_VERSIONS = 100

// The end of each editing session, newest first, without the last one
// (that is the note as it is now).
function versionTimes (updates) {
  const ends = []
  for (let i = 0; i < updates.length; i++) {
    const next = updates[i + 1]
    if (!next || next.at - updates[i].at > VERSION_GAP) ends.push(updates[i].at)
  }
  return ends.slice(0, -1).reverse().slice(0, MAX_VERSIONS)
}

// The note as it was at `at`: every update made by then. A device whose clock
// is behind can stamp an edit earlier than an edit it was made on top of;
// Yjs then holds the early one back and its text would be missing, so the
// later updates it needs are brought in too.
function versionAt (updates, at) {
  const doc = new Y.Doc()
  const apply = (u) => { try { Y.applyUpdate(doc, b4a.from(u.data, 'base64')) } catch {} }
  const rest = []
  for (const u of updates) {
    if (u.at <= at) apply(u)
    else rest.push(u)
  }
  while (doc.store.pendingStructs && rest.length) {
    const missing = [...doc.store.pendingStructs.missing]
    const i = rest.findIndex((u) => {
      let meta
      try { meta = Y.parseUpdateMeta(b4a.from(u.data, 'base64')) } catch { return false }
      return missing.some(([client, clock]) => meta.from.has(client) && meta.from.get(client) <= clock && clock < meta.to.get(client))
    })
    if (i === -1) break
    apply(rest.splice(i, 1)[0])
  }
  return doc
}

// A shared note's note base, when it is open on this device. Its keys are
// in the notebook, whichever vault the note is filed in.
async function noteBase (ctx, view, id) {
  const row = (await (await notebook(ctx)).base.view.get('shared/' + id))?.value
  if (!row) return null
  const base = ctx.bases.get(row.baseId)
  return base ? { row, base } : null
}

// Edits this device holds in the notebook for a shared note that its note
// base lacks (made before sharing reached it, or before it was added) are
// written to the note base once this device can (wire protocol §9).
async function replay (ctx, id, entry, nb) {
  if (!nb.base.writable || nb.row.role === 'viewer' || nb.row.role === 'removed' || entry.baseId !== nb.row.baseId) return
  if (await nb.base.view.get('moved')) return
  const key = nb.row.baseId + JSON.stringify(entry.marks)
  if (entry.replayed === key) return
  const baseDoc = new Y.Doc()
  for (const e of await rows(nb.base.view, 'y/')) { try { Y.applyUpdate(baseDoc, b4a.from(e.value.data, 'base64')) } catch {} }
  // Pictures this device added in the notebook (or in the note's old base,
  // before it moved) are stored again under the note base first.
  const scratch = new Y.Doc()
  Y.applyUpdate(scratch, Y.encodeStateAsUpdate(entry.doc))
  const { groupId: nbId } = await notebook(ctx)
  await pictures.rehome(ctx, nbId, nb.row.baseId, scratch, new Set(pictures.images(baseDoc).map((p) => p.hash)))
  const had = Y.encodeStateVector(baseDoc)
  if (Y.encodeStateAsUpdate(scratch, had).length > 2) await ctx.append(nb.row.baseId, yParts(scratch, had).map((data) => ({ type: 'y', data, at: Date.now(), v: wire.WIRE_VERSION })))
  entry.replayed = key
}

// The note's text as blocks (paragraphs, headings, list items), in order.
function blocks (doc) {
  const out = []
  const walk = (node, depth) => {
    pictures.checkDepth(depth)
    // Not toString(), which puts <bold> and the like around formatted text.
    if (node instanceof Y.XmlText) return node.toDelta().map((d) => (typeof d.insert === 'string' ? d.insert : '')).join('')
    if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) {
      let own = ''
      for (const child of node.toArray()) {
        const t = walk(child, depth + 1)
        if (child instanceof Y.XmlText) own += t
      }
      if (node instanceof Y.XmlElement && own.trim()) out.push(own.trim())
      return own
    }
    return ''
  }
  walk(doc.getXmlFragment('body'), 0)
  return out
}

// The notes a note links to (wire protocol §5): its noteLink nodes' ids.
function links (doc) {
  const out = new Set()
  const walk = (node, depth) => {
    pictures.checkDepth(depth)
    if (node instanceof Y.XmlElement && node.nodeName === 'noteLink') {
      const id = node.getAttribute('noteId')
      if (wire.isId(id)) out.add(id)
    }
    if (node instanceof Y.XmlElement || node instanceof Y.XmlFragment) for (const child of node.toArray()) walk(child, depth + 1)
  }
  walk(doc.getXmlFragment('body'), 0)
  return [...out]
}

// A title as one line of at most 200 characters.
const MAX_TITLE = 200
const cleanTitle = (t) => (typeof t === 'string' ? [...t.replace(/\s+/g, ' ').trim()].slice(0, MAX_TITLE).join('').trim() : '')

// The title is the first line until the person gives the note their own
// (proposals/2026-12-18-note-titles.md).
function summary (doc) {
  const b = blocks(doc)
  const own = cleanTitle(doc.getMap('meta').get('title'))
  return { v: SUMMARY, title: own || b[0] || '', own: !!own, snippet: b.slice(own ? 0 : 1).join(' ').slice(0, SNIPPET), text: b.join('\n'), links: links(doc), pics: pictures.images(doc).map(({ src, hash }) => ({ src, hash })) }
}

// A note that cannot be read is listed as such; the others are not affected.
function safeSummary (doc, id) {
  try { return summary(doc) } catch (err) {
    try { console.warn('[pearnote] cannot show ' + id.slice(0, 8) + ': ' + (err && err.message)) } catch {}
    return { v: SUMMARY, title: "This note can't be shown", own: false, snippet: '', text: '', links: [], pics: [], broken: true }
  }
}

async function tagsOf (view, id) {
  return (await rows(view, wire.taggedPrefix(id))).filter((e) => e.value.on).map((e) => e.key.slice(wire.taggedPrefix(id).length))
}

async function purge (ctx, id, sp) {
  await appendIn(ctx, sp || await spaceOf(ctx, id), { type: 'purge', note: id })
  await forget(ctx, id)
}

// This device's copy of a note that was deleted for good.
async function forget (ctx, id) {
  const s = stateFor(ctx)
  s.docs.delete(id)
  s.dirty.delete(id)
  await ctx.localDb.del(SNAP + id).catch(() => {})
}

// Remove local copies (snap:) left behind by notes purged while closed.
async function sweepSnaps (ctx, nb, s) {
  if (s.snapsSwept || await bringing.pending(ctx)) return false
  const keep = new Set()
  for (const e of await rows(nb.base.view, 'note/')) keep.add(e.key.slice('note/'.length))
  for (const e of await rows(nb.base.view, 'shared/')) keep.add(e.key.slice('shared/'.length))
  for (const r of await vaultRows(ctx)) {
    if (gone(r)) continue
    let sp
    try { sp = await vaultSpace(ctx, r.id) } catch { return false }
    if (!sp || !sp.base) return false
    for (const e of await rows(sp.base.view, 'note/')) keep.add(e.key.slice('note/'.length))
  }
  const keys = []
  for await (const e of ctx.localDb.createReadStream({ gt: SNAP, lt: SNAP + '~' })) keys.push(e.key)
  for (const key of keys) {
    const id = key.slice(SNAP.length)
    if (keep.has(id) || s.docs.has(id) || s.dirty.has(id)) continue
    await ctx.localDb.del(key).catch(() => {})
  }
  s.snapsSwept = true
  return true
}

// Notes trashed more than 30 days ago (by this device's clock) are purged.
// Shared notes stay: leaving a note comes in a later step.
async function sweepTrash (ctx, sp, now) {
  const view = sp.base.view
  const nbView = (await notebook(ctx)).base.view
  for (const e of await rows(view, 'trash/')) {
    if (await nbView.get('shared/' + e.key.slice('trash/'.length))) continue
    if (now - e.value.at > TRASH_DAYS * DAY) await purge(ctx, e.key.slice('trash/'.length), sp)
  }
}

// Folders (src/folders.js).
const foldersIn = async (view) => foldersOf((await rows(view, 'tag/')).map((e) => ({ id: e.key.slice('tag/'.length), ...e.value })))
function folderName (name) {
  const clean = String(name || '').trim().slice(0, 80).trim()
  if (!clean) throw new Error('Give the folder a name')
  return clean
}
// Takes notes out of every folder and puts them in `folder`.
async function putIn (ctx, { groupId, base }, notes, folder) {
  const all = new Set((await foldersIn(base.view)).map((f) => f.id))
  for (const note of notes) {
    if (!wire.isId(note)) throw new Error('bad note id')
    const was = (await rows(base.view, wire.taggedPrefix(note))).filter((r) => r.value.on).map((r) => r.key.slice(wire.taggedPrefix(note).length))
    if (folder && !was.includes(folder)) await ctx.append(groupId, { type: 'tagged', note, tag: folder, on: true, v: wire.WIRE_VERSION })
    for (const tag of was) if (all.has(tag) && tag !== folder) await ctx.append(groupId, { type: 'tagged', note, tag, on: false, v: wire.WIRE_VERSION })
  }
  await base.update()
}

// The page knows this one by its text (src/ui/unsaved.js): deleted, or moved
// to a vault that has not synced yet.
const NOT_HERE = 'This note is not here any more'

// An update to `doc` too big for one entry, as several (src/yParts.js). The
// document may have the update already, so its own start says what is new.
function inParts (doc, data) {
  const update = b4a.from(data, 'base64')
  const all = new Y.Doc()
  Y.applyUpdate(all, Y.encodeStateAsUpdate(doc))
  Y.applyUpdate(all, update)
  const { from } = Y.parseUpdateMeta(update)
  const had = Y.decodeStateVector(Y.encodeStateVector(all))
  for (const [client, clock] of from) if (had.has(client)) had.set(client, Math.min(clock, had.get(client)))
  return yParts(all, Y.encodeStateVector(had))
}

const methods = {
  'notebook:status': async (args, ctx) => {
    const { groupId, base } = await notebook(ctx)
    // Restored from a seeder and not let in yet (src/restoring.js).
    const restored = !base.writable && !!(await ctx.localDb.get('restore:readonly').catch(() => null))?.value
    return { groupId, removed: await move.isRemoved(ctx), restored, bringing: !!(await bringing.pending(ctx)) }
  },

  // { trash, tag, q } -> notes, pinned first, then most recently changed.
  'note:list': async ({ trash = false, tag = null, q = '', vault = null } = {}, ctx) => {
    await move.followMove(ctx, module.exports.own).catch(() => {})
    await move.carryVaults(ctx, module.exports.own).catch(() => {})
    bringing.goOn(ctx)
    const nb = await notebook(ctx)
    await nb.base.update()
    await require('./share').ensureShared(ctx, nb.base.view).catch(() => {})
    await ensureVaults(ctx)
    await sweepSnaps(ctx, nb, stateFor(ctx)).catch(() => {})
    require('./own').start(ctx).look().catch(() => {})
    addSkippedRows(ctx).catch(() => {})
    addLateEdits(ctx, () => openSpaces(ctx), () => notebook(ctx)).catch(() => {})
    // `vault`: another vault's notes (the `Vault name:` search in the [[ picker).
    const sp = vault ? await vaultSpace(ctx, vault) : await space(ctx)
    const { groupId, base } = sp
    if (base !== nb.base) await base.update()
    await sweepTrash(ctx, sp, Date.now())
    const pics = []
    const readOnly = !base.writable && !!(await ctx.localDb.get('restore:readonly').catch(() => null))?.value
    const query = String(q || '').trim().toLowerCase()
    const out = []
    // One read each of trash, pins, shared and tags, rather than four per note.
    const byNote = async (prefix, view = base.view) => new Map((await rows(view, prefix)).map((r) => [r.key.slice(prefix.length), r.value]))
    const trashRows = await byNote('trash/')
    const pinRows = await byNote('pin/')
    // Shared notes' keys are all in the notebook; one filed in another vault
    // is listed there, not in Notes.
    const sharedRows = await byNote('shared/', nb.base.view)
    const filedRows = await byNote('filed/', nb.base.view)
    const folders = new Set((await foldersIn(base.view)).map((f) => f.id))
    const tagRows = new Map()
    for (const r of await rows(base.view, 'tagged/')) {
      if (!r.value.on) continue
      const [id, t] = r.key.slice('tagged/'.length).split('/')
      if (!tagRows.has(id)) tagRows.set(id, [])
      tagRows.get(id).push(t)
    }
    // Only notes with new rows are read again (each read is about 1 ms).
    const s = stateFor(ctx)
    const noteRows = await rows(base.view, 'note/')
    const changed = await changedNotes(s, base.view)
    for (const e of changed ? [] : noteRows) s.stale.add(e.key.slice('note/'.length))
    for (const id of changed || []) s.stale.add(id)
    // Deleted for good on another device, or moved to another vault there.
    const listed = new Set(noteRows.map((e) => e.key.slice('note/'.length)))
    for (const [id, entry] of [...s.docs]) if (entry.view === base.view && !listed.has(id) && !sharedRows.has(id)) await forget(ctx, id)
    for (const e of noteRows) {
      const id = e.key.slice('note/'.length)
      if (sp.vault === 'main' && sharedRows.has(id) && (filedRows.get(id)?.vault || 'main') !== 'main') continue
      const trashed = trashRows.get(id)
      if (!!trashed !== !!trash) continue
      const tags = (tagRows.get(id) || []).filter((t) => !folders.has(t))
      // In two folders after two devices moved it at once: the first id.
      const folder = (tagRows.get(id) || []).find((t) => folders.has(t)) || null
      if (tag && !tags.includes(tag)) continue
      const cached = s.docs.get(id)
      const fresh = cached && complete(cached.sum) && !s.stale.has(id) && !sharedRows.has(id)
      const entry = fresh ? cached : await noteDoc(ctx, base.view, id)
      const shared = sharedRows.get(id)
      const nb = shared && ctx.bases.get(shared.baseId) ? { row: shared, base: ctx.bases.get(shared.baseId) } : null
      if (nb) await replay(ctx, id, entry, nb).catch(() => {})
      const sum = entry.sum
      if (nb) pictures.fetchAll(ctx, nb.row.baseId, sum.pics)
      else pics.push(...sum.pics)
      if (query && !(sum.title + '\n' + sum.text).toLowerCase().includes(query)) continue
      const pinned = !!pinRows.get(id)?.on
      // A note you shared that nobody else is in now (you stopped sharing).
      let alone = false
      if (shared && shared.role === 'owner' && nb) {
        let n = 0
        for await (const m of nb.base.view.createReadStream({ ...wire.range('member/'), limit: 2 })) if (m) n++
        alone = n < 2
      }
      out.push({ id, title: sum.title, own: sum.own, snippet: sum.snippet, created: e.value.created, updated: Math.max(entry.updated, e.value.created), rev: rev(entry), pinned, tags, folder, trashedAt: trashed ? trashed.at : null, shared: shared ? shared.role : null, alone, ...(sum.broken ? { broken: true } : {}), ...(readOnly ? { readOnly } : {}) })
    }
    out.sort((a, b) => (b.pinned - a.pinned) || (b.updated - a.updated))
    // Every own device keeps every picture, for offline use (wire protocol §6).
    pictures.fetchAll(ctx, groupId, pics)
    return out
  },

  // Notes in the list that link to this one ("linked from"), computed on
  // this device and never stored (wire protocol §5).
  'note:backlinks': async ({ id }, ctx) => {
    const { base } = await space(ctx)
    const out = []
    for (const e of await rows(base.view, 'note/')) {
      const from = e.key.slice('note/'.length)
      if (from === id || (await base.view.get('trash/' + from))) continue
      const entry = await noteDoc(ctx, base.view, from)
      if (entry.sum.links.includes(id)) out.push({ id: from, title: entry.sum.title, updated: Math.max(entry.updated, e.value.created) })
    }
    out.sort((a, b) => b.updated - a.updated)
    return out
  },

  // { id } -> notes whose text names this note's title (as a whole word,
  // any case) but do not link to it, newest first. Titles under 3 letters
  // would match too much and are skipped.
  'note:mentions': async ({ id }, ctx) => {
    if (!wire.isId(id)) throw new Error('bad note id')
    const { base } = await space(ctx)
    const title = (await noteDoc(ctx, (await spaceOf(ctx, id)).base.view, id)).sum.title.trim().toLowerCase()
    if (title.length < 3) return []
    const esc = title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    const re = new RegExp('(^|[^\\p{L}\\p{N}])' + esc + '($|[^\\p{L}\\p{N}])', 'u')
    const out = []
    for (const e of await rows(base.view, 'note/')) {
      const from = e.key.slice('note/'.length)
      if (from === id || (await base.view.get('trash/' + from))) continue
      const entry = await noteDoc(ctx, base.view, from)
      if (entry.sum.links.includes(id) || !re.test(entry.sum.text.toLowerCase())) continue
      out.push({ id: from, title: entry.sum.title, updated: Math.max(entry.updated, e.value.created) })
    }
    out.sort((a, b) => b.updated - a.updated)
    return out
  },

  // folder: the folder it starts in; one that is gone or in another vault is
  // left out.
  'note:create': async ({ vault = null, folder = null } = {}, ctx) => {
    const id = newId()
    const sp = vault ? await vaultSpace(ctx, vault) : await space(ctx)
    await appendIn(ctx, sp, { type: 'note', note: id, created: Date.now() })
    if (folder && isFolder((await sp.base.view.get(wire.tagKey(folder)))?.value)) await appendIn(ctx, sp, { type: 'tagged', note: id, tag: folder, on: true })
    return { id }
  },

  // The note's whole state, for the editor to start from.
  'note:open': async ({ id }, ctx) => {
    if (!wire.isId(id)) throw new Error('bad note id')
    const { base, groupId, vault } = await spaceOf(ctx, id)
    if (!(await base.view.get(wire.noteKey(id)))) throw new Error('no such note')
    const entry = await noteDoc(ctx, base.view, id)
    if (entry.sum.broken) throw new Error('What is in it cannot be shown.')
    // Before the editor asks for them: this is how picture:get knows their base.
    const nb = await noteBase(ctx, base.view, id)
    pictures.fetchAll(ctx, nb ? nb.row.baseId : groupId, entry.sum.pics)
    const shared = (await (await notebook(ctx)).base.view.get('shared/' + id))?.value
    // A notebook restored from a seeder is read-only until this device is let
    // in or copies it (src/restoring.js).
    const restored = !base.writable && !!(await ctx.localDb.get('restore:readonly').catch(() => null))?.value
    return { id, vault, ownTitle: entry.sum.own ? entry.sum.title : null, state: b4a.toString(Y.encodeStateAsUpdate(entry.doc), 'base64'), shared: shared ? shared.role : null, editable: !restored && (!shared || (shared.role !== 'viewer' && shared.role !== 'removed')) }
  },

  // { id } -> [{ at }]: earlier versions, newest first.
  'note:versions': async ({ id }, ctx) => {
    if (!wire.isId(id)) throw new Error('bad note id')
    const { base } = await spaceOf(ctx, id)
    return versionTimes(await timedUpdates(ctx, base.view, id)).map((at) => ({ at }))
  },

  // { id, at } -> { state }: the note as it was at `at` (every update made
  // by then). Restoring is done by the editor, as an ordinary edit.
  'note:version': async ({ id, at }, ctx) => {
    if (!wire.isId(id) || typeof at !== 'number') throw new Error('bad version')
    const { base } = await spaceOf(ctx, id)
    const doc = versionAt(await timedUpdates(ctx, base.view, id), at)
    return { state: b4a.toString(Y.encodeStateAsUpdate(doc), 'base64') }
  },

  // { id, data }: one Yjs update (base64) from the editor.
  'note:update': async ({ id, data }, ctx) => {
    if (!wire.isId(id) || typeof data !== 'string' || !data) throw new Error('bad update')
    const sp = await spaceOf(ctx, id)
    const { base } = sp
    const nb = await noteBase(ctx, base.view, id)
    if (nb && nb.row.role === 'viewer') throw new Error('You can view this note but not edit it')
    if (nb && nb.row.role === 'removed') throw new Error('You were removed from this note')
    // Kept in this device's copy too: an edit that lands in a note base just
    // as it moves is not lost, replay() carries it to the new base.
    const entry = stateFor(ctx).docs.get(id)
    if (entry && nb) { try { Y.applyUpdate(entry.doc, b4a.from(data, 'base64'), 'remote'); entry.sum = null; scheduleSave(ctx, stateFor(ctx), id, entry) } catch {} }
    const op = { type: 'y', at: Date.now(), v: wire.WIRE_VERSION }
    const ops = (data.length <= wire.MAX_Y ? [data] : inParts((await noteDoc(ctx, base.view, id)).doc, data)).map((d) => ({ ...op, data: d }))
    // Until this device is added to the note base, edits wait in the
    // notebook; replay() carries them over.
    if (nb && nb.base.writable) await ctx.append(nb.row.baseId, ops)
    else {
      if (!(await base.view.get(wire.noteKey(id)))) throw new Error(NOT_HERE)
      await ctx.append(sp.groupId, ops.map((o) => ({ ...o, note: id })))
      await base.update()
    }
    return { ok: true }
  },

  // { id, title }: the note's own title; empty, or the same as the first
  // line, goes back to following the first line.
  'note:rename': async ({ id, title }, ctx) => {
    if (!wire.isId(id)) throw new Error('bad note id')
    const { base } = await spaceOf(ctx, id)
    const { doc } = await noteDoc(ctx, base.view, id)
    const next = cleanTitle(title)
    const scratch = new Y.Doc()
    Y.applyUpdate(scratch, Y.encodeStateAsUpdate(doc))
    const meta = scratch.getMap('meta')
    if (next && next !== cleanTitle(blocks(doc)[0])) meta.set('title', next)
    else if (meta.has('title')) meta.delete('title')
    else return { ok: true }
    return module.exports['note:update']({ id, data: b4a.toString(Y.encodeStateAsUpdate(scratch, Y.encodeStateVector(doc)), 'base64') }, ctx)
  },

  'note:pin': async ({ id, on }, ctx) => { await appendIn(ctx, await spaceOf(ctx, id), { type: 'pin', note: id, on: !!on }); return { ok: true } },
  'note:trash': async ({ id }, ctx) => { await appendIn(ctx, await spaceOf(ctx, id), { type: 'trash', note: id, at: Date.now() }); return { ok: true } },
  'note:restore': async ({ id }, ctx) => { await appendIn(ctx, await spaceOf(ctx, id), { type: 'trash', note: id, at: null }); return { ok: true } },
  'note:purge': async ({ id }, ctx) => { await purge(ctx, id); return { ok: true } },

  'tag:list': async (args, ctx) => {
    const { base } = await space(ctx)
    return (await rows(base.view, 'tag/')).filter((e) => !e.value.deleted && !isFolder(e.value)).map((e) => ({ id: e.key.slice('tag/'.length), name: e.value.name, colour: e.value.colour }))
  },
  // Your name and picture (proposals/2026-12-14-profiles.md), kept in the
  // notebook so all your devices have them, then added to shared notes.
  'profile:get': async (_args, ctx) => {
    const { base } = await notebook(ctx)
    const p = (await base.view.get('profile'))?.value
    return { name: p ? p.name : '', avatar: p ? p.avatar : null }
  },
  'profile:set': async ({ name, avatar } = {}, ctx) => {
    const { base } = await notebook(ctx)
    const had = (await base.view.get('profile'))?.value || { name: '', avatar: null }
    const next = {
      name: name === undefined ? had.name : String(name || '').trim().slice(0, wire.MAX_PROFILE_NAME),
      avatar: avatar === undefined ? had.avatar : (avatar && avatar.data ? { data: String(avatar.data), mime: String(avatar.mime || ''), hash: blake2b(b4a.from(String(avatar.data), 'base64')) } : null),
    }
    if (next.avatar && !wire.validAvatar(next.avatar)) throw new Error('That picture could not be used. Try another one.')
    await append(ctx, { type: 'profile', name: next.name, avatar: next.avatar, at: Date.now() })
    await require('./share').ensureShared(ctx, base.view).catch(() => {})
    return { ok: true }
  },
  'tag:create': async ({ name, colour = 'grey' }, ctx) => {
    const id = newId()
    await appendIn(ctx, await space(ctx), { type: 'tag', tag: id, name: String(name || '').trim(), colour })
    return { id }
  },
  'tag:rename': async ({ id, name, colour }, ctx) => {
    const sp = await space(ctx)
    const cur = (await sp.base.view.get(wire.tagKey(id)))?.value
    if (!cur || cur.deleted) throw new Error('no such tag')
    await appendIn(ctx, sp, { type: 'tag', tag: id, name: String(name ?? cur.name).trim(), colour: colour || cur.colour })
    return { ok: true }
  },
  'tag:delete': async ({ id }, ctx) => { await appendIn(ctx, await space(ctx), { type: 'tag', tag: id, deleted: true }); return { ok: true } },
  'note:tag': async ({ id, tag, on }, ctx) => { await appendIn(ctx, await spaceOf(ctx, id), { type: 'tagged', note: id, tag, on: !!on }); return { ok: true } },

  // Folders in the open vault (src/folders.js): [{ id, name, parent }].
  'folder:list': async (_args, ctx) => foldersIn((await space(ctx)).base.view),
  'folder:create': async ({ name, parent = null } = {}, ctx) => {
    const sp = await space(ctx)
    const id = newId()
    if (parent && !(await foldersIn(sp.base.view)).some((f) => f.id === parent)) throw new Error('That folder is gone')
    await appendIn(ctx, sp, { type: 'tag', tag: id, name: folderName(name), colour: colourOf(parent) })
    return { id }
  },
  // { id, name?, parent? }: rename a folder or put it in another one (null:
  // the top level).
  'folder:set': async ({ id, name, parent } = {}, ctx) => {
    const sp = await space(ctx)
    const folders = await foldersIn(sp.base.view)
    const cur = folders.find((f) => f.id === id)
    const up = parent === undefined ? cur?.parent : parent
    if (!cur || (up && !folders.some((f) => f.id === up))) throw new Error('That folder is gone')
    if (parent && isInside(folders, parent, id)) throw new Error('A folder cannot go inside itself')
    await appendIn(ctx, sp, { type: 'tag', tag: id, name: name === undefined ? cur.name : folderName(name), colour: colourOf(up) })
    return { ok: true }
  },
  // Its notes and folders move up to the folder it was in.
  'folder:delete': async ({ id } = {}, ctx) => {
    const sp = await space(ctx)
    const folders = await foldersIn(sp.base.view)
    const cur = folders.find((f) => f.id === id)
    if (!cur) return { ok: true }
    for (const f of folders) if (f.parent === id) await ctx.append(sp.groupId, { type: 'tag', tag: f.id, name: f.name, colour: colourOf(cur.parent), v: wire.WIRE_VERSION })
    const inside = []
    for (const r of await rows(sp.base.view, 'tagged/')) {
      const [note, tag] = r.key.slice('tagged/'.length).split('/')
      if (r.value.on && tag === id) inside.push(note)
    }
    await putIn(ctx, sp, inside, cur.parent)
    await appendIn(ctx, sp, { type: 'tag', tag: id, deleted: true })
    return { ok: true }
  },
  // { ids, folder }: put notes of the open vault in a folder (null: in none).
  'note:folder': async ({ ids, folder = null } = {}, ctx) => {
    const sp = await space(ctx)
    if (folder && !(await foldersIn(sp.base.view)).some((f) => f.id === folder)) throw new Error('That folder is gone')
    await putIn(ctx, sp, ids, folder)
    return { ok: true }
  },

  // { folders: [{ id, name, parent }], notes: [{ id, folder, data }] }: a part
  // of an import, with ids the page made so links between the notes work. All
  // in one append: on a phone each append takes about 40 ms.
  'note:import': async ({ folders = [], notes = [] } = {}, ctx) => {
    const v = wire.WIRE_VERSION
    const at = Date.now()
    if (![...folders, ...notes].every((x) => wire.isId(x.id))) throw new Error('bad id')
    const ops = folders.map((f) => ({ type: 'tag', tag: f.id, name: folderName(f.name), colour: colourOf(f.parent), v }))
    for (const n of notes) {
      ops.push({ type: 'note', note: n.id, created: at, v })
      for (const data of n.data.length <= wire.MAX_Y ? [n.data] : inParts(new Y.Doc(), n.data)) ops.push({ type: 'y', note: n.id, data, at, v })
      if (n.folder) ops.push({ type: 'tagged', note: n.id, tag: n.folder, on: true, v })
    }
    const { groupId, base } = await space(ctx)
    if (ops.length) await ctx.append(groupId, ops)
    await base.update()
    return { ok: true }
  },

  // { id, vault }: move a note to another vault (proposals/2026-12-16-vaults.md
  // §3). A private note is copied there with its pictures and pin, keeping
  // its id so links still work, then purged where it was; its version
  // history and tags stay behind. A shared note is filed there: its content
  // is in its note base, and the vault gets a row for its pin, tags and trash.
  'note:move': async ({ id, vault } = {}, ctx) => {
    if (!wire.isId(id)) throw new Error('bad note id')
    const from = await spaceOf(ctx, id)
    const to = await vaultSpace(ctx, vault)
    if (from.vault === to.vault) return { ok: true }
    const row = (await from.base.view.get(wire.noteKey(id)))?.value
    if (!row) throw new Error('no such note')
    const nb = await notebook(ctx)
    const shared = await nb.base.view.get('shared/' + id)
    const ignored = await wordsIn(from.base.view, { note: id })
    if (!shared) {
      const scratch = new Y.Doc()
      Y.applyUpdate(scratch, Y.encodeStateAsUpdate((await noteDoc(ctx, from.base.view, id)).doc))
      await pictures.rehome(ctx, from.groupId, to.groupId, scratch)
      const data = b4a.toString(Y.encodeStateAsUpdate(scratch), 'base64')
      if (data.length > 4 * 1024 * 1024) throw new Error('This note is too big to move')
      if (!(await to.base.view.get(wire.noteKey(id)))) await appendIn(ctx, to, { type: 'note', note: id, created: row.created })
      await appendIn(ctx, to, { type: 'y', note: id, data, at: Date.now() })
      if ((await from.base.view.get('pin/' + id))?.value?.on) await appendIn(ctx, to, { type: 'pin', note: id, on: true })
      await purge(ctx, id, from)
    } else {
      if (to.vault !== 'main' && !(await to.base.view.get(wire.noteKey(id)))) await appendIn(ctx, to, { type: 'note', note: id, created: row.created })
      await append(ctx, { type: 'filed', note: id, vault: to.vault })
      if (from.vault !== 'main') await purge(ctx, id, from)
    }
    for (const word of ignored) await appendIn(ctx, to, { type: 'word', word, on: true, note: id })
    try { ctx.emit('group:updated', { groupId: to.groupId }) } catch {}
    return { ok: true }
  },

  // Vaults (proposals/2026-12-16-vaults.md): [{ id, name, theme, current }],
  // Notes first. A vault whose base has not synced its name yet has name '',
  // and theme is null until one is chosen for the vault.
  'vault:list': async (_args, ctx) => {
    const cur = (await space(ctx)).vault
    const out = []
    for (const id of ['main', ...(await vaultRows(ctx)).filter((r) => !r.deleted).map((r) => r.id)]) {
      const sp = await vaultSpace(ctx, id).catch(() => null)
      const st = sp ? (await sp.base.view.get('settings'))?.value : null
      out.push({ id, name: st ? st.name : (id === 'main' ? 'Notes' : ''), theme: st ? st.theme : null, look: (st && st.look) || 'pear', current: id === cur, baseId: sp ? sp.groupId : null })
    }
    return out
  },
  // { name, theme } -> { id }: a new vault, opened here.
  'vault:create': async ({ name, theme = 'phone' } = {}, ctx) => {
    const clean = String(name || '').trim().slice(0, wire.MAX_VAULT_NAME).trim()
    if (!wire.isVaultName(clean)) throw new Error('Give the vault a name')
    const g = await ctx.createGroup({ name: 'vault' })
    await appendIn(ctx, g, { type: 'settings', name: clean, theme })
    const rec = (await ctx.localDb.get('groups:joined:' + g.groupId))?.value
    const id = newId()
    await append(ctx, { type: 'vault', vault: id, baseId: g.groupId, topicKey: rec.groupKey, bootstrap: rec.bootstrap, encryptionKey: rec.encryptionKey })
    await ctx.localDb.put(CURRENT, { vault: id })
    return { id }
  },
  'vault:open': async ({ vault } = {}, ctx) => {
    await vaultSpace(ctx, vault)
    await ctx.localDb.put(CURRENT, { vault: vault || 'main' })
    // Every open screen (Settings beside the list) follows the switch.
    try { ctx.emit('group:updated', {}) } catch {}
    return { ok: true }
  },
  // { vault, name?, theme? }: rename a vault or change its theme.
  'vault:set': async ({ vault, name, theme, look } = {}, ctx) => {
    const sp = await vaultSpace(ctx, vault)
    const st = (await sp.base.view.get('settings'))?.value || { name: sp.vault === 'main' ? 'Notes' : 'Vault', theme: 'phone' }
    const next = { name: name === undefined ? st.name : String(name).trim().slice(0, wire.MAX_VAULT_NAME).trim(), theme: theme === undefined ? st.theme : theme, ...(look !== undefined ? { look } : {}) }
    if (look !== undefined && !wire.LOOKS.includes(look)) throw new Error('No such look')
    if (!wire.isVaultName(next.name)) throw new Error('Give the vault a name')
    await appendIn(ctx, sp, { type: 'settings', ...next })
    try { ctx.emit('group:updated', { groupId: sp.groupId }) } catch {}
    return { ok: true }
  },
  // Delete a vault (§4): it leaves the switcher and its notes show in the
  // Trash for 30 days. Restoring it within them brings it all back.
  'vault:delete': async ({ vault } = {}, ctx) => {
    if (!wire.isId(vault)) throw new Error('Notes cannot be deleted')
    await vaultSpace(ctx, vault)
    await append(ctx, { type: 'vault', vault, deleted: { at: Date.now() } })
    if ((await currentVault(ctx)) === vault) await ctx.localDb.put(CURRENT, { vault: 'main' })
    try { ctx.emit('group:updated', {}) } catch {}
    return { ok: true }
  },
  'vault:restore': async ({ vault } = {}, ctx) => {
    if (!wire.isId(vault)) throw new Error('bad vault')
    await vaultSpace(ctx, vault)
    await append(ctx, { type: 'vault', vault, deleted: null })
    try { ctx.emit('group:updated', {}) } catch {}
    return { ok: true }
  },
  // Deleted vaults still in the Trash: [{ id, name, at, notes: [{ id, title, snippet }] }].
  'vault:trash': async (_args, ctx) => {
    const out = []
    for (const r of await vaultRows(ctx)) {
      if (!r.deleted || gone(r)) continue
      const sp = await vaultSpace(ctx, r.id).catch(() => null)
      if (!sp) continue
      const st = (await sp.base.view.get('settings'))?.value
      const list = []
      for (const e of await rows(sp.base.view, 'note/')) {
        const id = e.key.slice('note/'.length)
        const sum = (await noteDoc(ctx, sp.base.view, id)).sum
        list.push({ id, title: sum.title, snippet: sum.snippet })
      }
      out.push({ id: r.id, name: st ? st.name : 'Vault', at: r.deleted.at, notes: list })
    }
    return out
  },
  // Spelling dictionaries (proposals/2026-12-18-spelling-dictionaries.md).
  // { id? } -> { in, vault, all, note }: the words of the note's vault, `in`
  // (the open one without an id), of every vault, and those ignored in the note.
  'word:list': async ({ id } = {}, ctx) => {
    const sp = await spaceOf(ctx, id)
    return {
      in: sp.vault,
      vault: await wordsIn(sp.base.view),
      all: await wordsIn((await notebook(ctx)).base.view, { all: true }),
      note: wire.isId(id) ? await wordsIn(sp.base.view, { note: id }) : [],
    }
  },
  // { word, on, vaults? | all? | note? | id? }: add or remove a word in those
  // vaults, in every vault, in one note or in the vault note `id` is in; with
  // none, in the open vault.
  'word:set': async ({ word, on = true, vaults, all, note, id } = {}, ctx) => {
    const clean = wire.cleanWord(word)
    if (!wire.isWord(clean)) throw new Error('That word cannot be added')
    const op = { type: 'word', word: clean, on: !!on }
    if (all) await append(ctx, { ...op, all: true })
    else if (note) await appendIn(ctx, await spaceOf(ctx, note), { ...op, note })
    else if (vaults) for (const v of vaults) await appendIn(ctx, await vaultSpace(ctx, v), op)
    else await appendIn(ctx, await spaceOf(ctx, id), op)
    try { ctx.emit('group:updated', {}) } catch {}
    return { ok: true }
  },
  // Every note's title in every vault, for links (wire protocol §5): a link
  // into another vault shows that vault's name too. [{ id, title, vault,
  // vaultName, here }]
  'note:titles': async (_args, ctx) => {
    const cur = (await space(ctx)).vault
    const nb = await notebook(ctx)
    const out = []
    for (const id of ['main', ...(await vaultRows(ctx)).filter((r) => !r.deleted).map((r) => r.id)]) {
      const sp = await vaultSpace(ctx, id).catch(() => null)
      if (!sp) continue
      const name = (await sp.base.view.get('settings'))?.value?.name || (id === 'main' ? 'Notes' : 'Vault')
      for (const e of await rows(sp.base.view, 'note/')) {
        const note = e.key.slice('note/'.length)
        if (id === 'main' && await nb.base.view.get('shared/' + note) && ((await nb.base.view.get('filed/' + note))?.value?.vault || 'main') !== 'main') continue
        out.push({ id: note, title: (await noteDoc(ctx, sp.base.view, note)).sum.title, vault: id, vaultName: name, here: id === cur })
      }
    }
    return out
  },
}

// Is this note in any vault, a deleted one or the trash included?
async function hasNote (ctx, id) {
  if (await (await notebook(ctx)).base.view.get(wire.noteKey(id))) return true
  for (const r of await vaultRows(ctx)) {
    if (!gone(r) && await (await vaultSpace(ctx, r.id)).base.view.get(wire.noteKey(id))) return true
  }
  return false
}

// What this device holds, in every vault: how many notes, `vault` the name of
// one that has any, how many in the trash (those of a deleted vault are), how
// many vaults besides Notes, and the id of a note shared with someone.
async function holding (ctx) {
  const out = { notes: 0, vault: null, trash: 0, vaults: 0, shared: null }
  const nbId = await notebookId(ctx)
  const nb = nbId ? ctx.bases.get(nbId) : null
  if (!nb) return out
  const vaults = (await vaultRows(ctx)).filter((r) => !gone(r))
  out.vaults = vaults.length
  for (const { key, value } of await rows(nb.view, 'shared/')) if (!(await alone(ctx, value))) out.shared = key.slice('shared/'.length)
  for (const r of [{ id: 'main' }, ...vaults]) {
    const { base } = await vaultSpace(ctx, r.id)
    for (const e of await rows(base.view, 'note/')) {
      const id = e.key.slice('note/'.length)
      // A shared note filed in another vault counts there (see note:list).
      if (r.id === 'main' && await nb.view.get('shared/' + id)) {
        const filed = (await nb.view.get('filed/' + id))?.value?.vault
        if (vaults.some((v) => v.id === filed)) continue
      }
      if (r.deleted || await base.view.get('trash/' + id)) out.trash++
      else {
        out.notes++
        if (!out.vault) out.vault = (await base.view.get('settings'))?.value?.name || (r.id === 'main' ? 'Notes' : 'Vault')
      }
    }
  }
  return out
}

// Is nobody else in this shared note (you stopped sharing it, or were
// removed)? Not known until its base is open here.
async function alone (ctx, row) {
  if (row.role === 'removed') return true
  const base = ctx.bases.get(row.baseId)
  return !!base && row.role === 'owner' && (await rows(base.view, 'member/')).length < 2
}

// Switch this device to another notebook: the one a linked device was handed
// (src/devices.js), whose own empty one is dropped, or the base a move went to
// (src/move.js), where the old one stays open so the move reaches the others.
async function useNotebook (ctx, groupId, { keepOld = false, since = Date.now() } = {}) {
  const old = await notebookId(ctx)
  if (old === groupId) return
  await ctx.localDb.put(NOTEBOOK, { groupId, since })
  const s = stateFor(ctx)
  s.docs.clear()
  s.dirty.clear()
  if (old && !keepOld) { try { await ctx.destroyGroup(old) } catch {} }
  try { ctx.emit('group:updated', { groupId }) } catch {}
}

module.exports = methods
module.exports.own = { notebookId, notebookSince, hasNote, holding, useNotebook, notebook, append, noteDoc, purge, space, spaceOf }
module.exports._internal = { blocks, links, summary, stateFor, versionTimes, versionAt, sweepSnaps, TRASH_DAYS }
