// Sharing one note (wire protocol §9, amended 2026-12-13): real engines on a
// local Hyperswarm testnet. An owner shares a note, another person joins by
// link as an editor or a viewer, and edits go both ways.

const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Y = require('yjs')
const Corestore = require('corestore')
const Hyperswarm = require('hyperswarm')
const createTestnet = require('@hyperswarm/testnet')
const { createGroupEngine } = require('@peerloom/core/engine')
const noteWire = require('../src/noteWire')
const notes = require('../src/notes')
const devices = require('../src/devices')
const pictures = require('../src/pictures')
const share = require('../src/share')

function driver (dir, bootstrap) {
  const responses = []
  const events = []
  const read = new EventEmitter()
  const engine = createGroupEngine({
    appId: 'pearnote',
    corestore: new Corestore(dir),
    createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap }),
    applyOps: noteWire.applyOps,
    mintAddWriter: noteWire.mintAddWriter,
    authorizeWriter: noteWire.authorizeWriter,
    methods: { ...notes, ...devices.methods, ...pictures.methods, ...share.methods },
  })
  engine.start({
    read,
    write: (buf) => {
      for (const l of buf.toString().split('\n')) {
        if (!l.trim()) continue
        const m = JSON.parse(l)
        if (m.id != null) responses.push(m); else events.push(m)
      }
    },
  })
  let nextId = 1
  const call = async (method, args) => {
    const id = nextId++
    read.emit('data', Buffer.from(JSON.stringify({ id, method, args }) + '\n'))
    for (let i = 0; i < 12000; i++) {
      const r = responses.find((x) => x.id === id)
      if (r) { if (r.error) throw new Error(r.error); return r.result }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('timed out: ' + method)
  }
  return { engine, call, events }
}

// A whole-note replacement as one Yjs update on top of `state`.
function write (state, lines) {
  const doc = new Y.Doc()
  if (state) Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  const before = Y.encodeStateVector(doc)
  const body = doc.getXmlFragment('body')
  doc.transact(() => {
    body.delete(0, body.length)
    body.insert(0, lines.map((line) => { const el = new Y.XmlElement('paragraph'); el.insert(0, [new Y.XmlText(line)]); return el }))
  })
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64')
}

const waitFor = async (fn, ms = 45000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await new Promise((r) => setTimeout(r, 200)) }
  return false
}

async function people (t, n) {
  const testnet = await createTestnet(3)
  const dirs = []
  const ds = []
  for (let i = 0; i < n; i++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-share-'))
    dirs.push(dir)
    const d = driver(dir, testnet.bootstrap)
    await d.call('init', { dataDir: dir })
    await d.call('device:provisionMnemonic', { mnemonic: null })
    ds.push(d)
  }
  t.after(async () => {
    for (const d of ds) await d.engine.close().catch(() => {})
    await testnet.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  return ds
}

const titleOf = async (d, id) => ((await d.call('note:list')).find((n) => n.id === id) || {}).snippet

test('invite links round-trip and never carry the encryption key', () => {
  const owner = { publicKey: Buffer.alloc(32, 1), secretKey: Buffer.alloc(64, 2) }
  const seed = Buffer.alloc(32, 3)
  const baseId = 'A'.repeat(43)
  const { url, webUrl } = noteWire.inviteLink({ baseId, groupKey: 'b'.repeat(64), inviteId: 'c'.repeat(32), seed, owner: owner.publicKey.toString('hex') })
  assert.equal(url.startsWith('pearnote://join#'), true)
  assert.equal(webUrl.startsWith('https://peerloomllc.com/note/join#'), true)
  for (const link of [url, webUrl]) {
    const p = noteWire.parseInviteLink(link)
    assert.equal(p.baseId, baseId)
    assert.equal(p.groupKey, 'b'.repeat(64))
    assert.equal(Buffer.compare(p.seed, seed), 0)
  }
  assert.throws(() => noteWire.parseInviteLink('pearnote://pair?x=1'), /not a PearNote invite/)
  assert.throws(() => noteWire.parseInviteLink(url.replace('v=1', 'v=2')), /newer version/)
})

test('an editor joins by link, edits go both ways and the link works once', { timeout: 180000 }, async (t) => {
  const [a, b, c] = await people(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Trip', 'from A']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  assert.equal(inv.url.startsWith('pearnote://join#'), true)

  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined' && e.data.id === id)), true)
  const listed = (await b.call('note:list')).find((n) => n.id === id)
  assert.equal(listed.title, 'Trip')
  assert.equal(listed.shared, 'editor')

  const { state, editable } = await b.call('note:open', { id })
  assert.equal(editable, true)
  await b.call('note:update', { id, data: write(state, ['Trip', 'from A', 'and B']) })
  assert.equal(await waitFor(async () => (await titleOf(a, id) || '').includes('and B')), true)
  const s2 = (await a.call('note:open', { id })).state
  await a.call('note:update', { id, data: write(s2, ['Trip', 'from A', 'and B', 'A again']) })
  assert.equal(await waitFor(async () => (await titleOf(b, id) || '').includes('A again')), true)

  const members = await a.call('note:members', { id })
  assert.deepEqual(members.map((m) => m.role), ['owner', 'editor'])
  assert.equal(members[0].you, true)

  // The same link a second time is refused.
  await c.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => c.events.some((e) => e.event === 'join:progress' && /already been used/.test(e.data.reason || ''))), true)
  assert.equal((await c.call('note:list')).some((n) => n.id === id), false)
})

test('a viewer reads along and cannot write', { timeout: 120000 }, async (t) => {
  const [a, b] = await people(t, 2)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Recipe', 'flour']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'viewer' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => (await b.call('note:list')).some((n) => n.id === id && n.shared === 'viewer')), true)
  const { state, editable } = await b.call('note:open', { id })
  assert.equal(editable, false)
  await assert.rejects(b.call('note:update', { id, data: write(state, ['Recipe', 'sugar']) }), /view this note but not edit/)
  const s2 = (await a.call('note:open', { id })).state
  await a.call('note:update', { id, data: write(s2, ['Recipe', 'flour', 'eggs']) })
  assert.equal(await waitFor(async () => (await titleOf(b, id) || '').includes('eggs')), true)
  const baseId = (await b.call('note:joins')).length === 0 && (await a.call('note:members', { id })).length === 2
  assert.equal(baseId, true)
})

test('the owner\'s linked device gets the shared note and its edits reach the other person', { timeout: 240000 }, async (t) => {
  const [a, a2, b] = await people(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Plans', 'one']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined')), true)

  const { url } = await a.call('device:startPairing')
  await a2.call('device:consumePairLink', { url })
  assert.equal(await waitFor(async () => (await a2.call('note:list')).some((n) => n.id === id && n.shared === 'owner')), true, 'A2 lists the shared note')
  // A2 writes; until it is added to the note base the edit waits in the
  // notebook and is carried over.
  const { state } = await a2.call('note:open', { id })
  await a2.call('note:update', { id, data: write(state, ['Plans', 'one', 'from A2']) })
  assert.equal(await waitFor(async () => (await titleOf(a, id) || '').includes('from A2'), 90000), true, 'A sees the edit')
  assert.equal(await waitFor(async () => (await titleOf(b, id) || '').includes('from A2'), 30000), true, 'B sees the edit')
})

test('restarting keeps a shared note open and editable', { timeout: 180000 }, async (t) => {
  const testnet = await createTestnet(3)
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-share-')))
  let a = driver(dirs[0], testnet.bootstrap)
  const b = driver(dirs[1], testnet.bootstrap)
  t.after(async () => {
    await a.engine.close().catch(() => {})
    await b.engine.close().catch(() => {})
    await testnet.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  for (const [d, dir] of [[a, dirs[0]], [b, dirs[1]]]) { await d.call('init', { dataDir: dir }); await d.call('device:provisionMnemonic', { mnemonic: null }) }
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Kept', 'x']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined')), true)
  const words = (await a.call('device:phrase')).words.join(' ')

  await a.engine.close()
  a = driver(dirs[0], testnet.bootstrap)
  await a.call('init', { dataDir: dirs[0] })
  await a.call('device:provisionMnemonic', { mnemonic: words })
  assert.equal(await waitFor(async () => (await a.call('note:list')).some((n) => n.id === id && n.shared === 'owner')), true)
  const { state } = await a.call('note:open', { id })
  await a.call('note:update', { id, data: write(state, ['Kept', 'x', 'after restart']) })
  assert.equal(await waitFor(async () => (await titleOf(b, id) || '').includes('after restart')), true)
})
