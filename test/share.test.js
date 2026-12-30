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

test('a device with a shared note cannot join another one; a note it stopped sharing comes along as its own', { timeout: 120000 }, async (t) => {
  const [a, b, c] = await people(t, 3)
  const { id: mine } = await a.call('note:create')
  await a.call('note:update', { id: mine, data: write(null, ['On A']) })
  // Shared from a vault of its own.
  await b.call('vault:create', { name: 'Work' })
  const { id } = await b.call('note:create')
  await b.call('note:update', { id, data: write(null, ['Trip', 'from B']) })
  await b.call('note:share', { id })
  const inv = await b.call('note:invite', { id, role: 'editor' })
  await c.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => c.events.some((e) => e.event === 'note:joined')), true)
  const { url } = await a.call('device:startPairing')
  assert.equal(await waitFor(async () => (await b.call('notebook:toBring')).why === 'shared'), true)
  await assert.rejects(b.call('device:consumePairLink', { url, bring: true }), /share with someone/)
  assert.deepEqual(await b.call('notebook:toBring'), { notes: 1, trash: 0, why: 'shared', shared: 'Trip' })
  assert.equal((await c.call('notebook:toBring')).why, 'shared')

  await b.call('note:stopSharing', { id })
  assert.deepEqual(await b.call('notebook:toBring'), { notes: 1, trash: 0, why: null })
  await b.call('device:consumePairLink', { url, bring: true })
  await assert.rejects(b.call('note:share', { id }), /still being added/)
  assert.equal(await waitFor(async () => { await b.call('note:list'); return !(await b.call('notebook:status')).bringing }), true)
  for (const d of [a, b]) {
    assert.equal(await waitFor(async () => (await d.call('vault:list')).some((v) => v.name === 'Work')), true)
    await d.call('vault:open', { vault: (await d.call('vault:list')).find((v) => v.name === 'Work').id })
    assert.equal(await waitFor(async () => (await titleOf(d, id)) === 'from B'), true)
    assert.equal((await d.call('note:list')).find((n) => n.id === id).shared, null)
  }
  // It is an ordinary note now, so the other device can share it.
  await a.call('note:share', { id })
  assert.equal((await a.call('note:members', { id }))[0].you, true)
})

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
  // Either of them can rename it, for both.
  const named = async (d) => ((await d.call('note:list')).find((n) => n.id === id) || {}).title
  await b.call('note:rename', { id, title: 'Our trip' })
  assert.equal(await waitFor(async () => (await named(a)) === 'Our trip'), true)
  await a.call('note:rename', { id, title: '' })
  assert.equal(await waitFor(async () => (await named(b)) === 'Trip'), true)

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
  await assert.rejects(b.call('note:rename', { id, title: 'Mine' }), /view this note but not edit/)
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

test('a viewer who leaves while nobody is online is taken off once the owner is back', { timeout: 240000 }, async (t) => {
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
  await a.call('note:update', { id, data: write(null, ['Away', 'x']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'viewer' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined')), true)
  assert.equal(await waitFor(async () => (await a.call('note:members', { id })).length === 2), true)
  const words = (await a.call('device:phrase')).words.join(' ')
  let baseId = null
  for (const [gid, base] of b.engine.bases) if ((await base.view.get('note'))?.value?.noteId === id) baseId = gid

  await a.engine.close()
  await b.call('note:leave', { id })
  assert.equal(!!b.engine.bases.get(baseId), true, 'B keeps it open until a writer takes the leave')
  assert.equal((await b.call('note:list')).some((n) => n.id === id), false)

  a = driver(dirs[0], testnet.bootstrap)
  await a.call('init', { dataDir: dirs[0] })
  await a.call('device:provisionMnemonic', { mnemonic: words })
  assert.equal(await waitFor(async () => { await b.call('note:list'); await a.call('note:list'); return (await a.call('note:members', { id })).length === 1 }, 90000), true, 'A sees B go')
  assert.equal(await waitFor(async () => { await b.call('note:list'); return !b.engine.bases.get(baseId) }), true, 'B closes the note base')
  assert.equal(!!(await b.engine.localDb.get('groups:joined:' + baseId)), false)
})

// Slice 5 step 2: people on a shared note.

async function sharedWith (t, roles) {
  const ds = await people(t, roles.length + 1)
  const a = ds[0]
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['People', 'start']) })
  await a.call('note:share', { id })
  for (let i = 0; i < roles.length; i++) {
    const inv = await a.call('note:invite', { id, role: roles[i] })
    await ds[i + 1].call('note:join', { url: inv.url })
    assert.equal(await waitFor(async () => ds[i + 1].events.some((e) => e.event === 'note:joined' && e.data.id === id)), true)
  }
  return { ds, id }
}

const roleOf = async (d, id) => ((await d.call('note:list')).find((n) => n.id === id) || {}).shared
const idOf = async (d) => (await d.call('note:members', { id: d._id })).find((m) => m.you).identity
const edit = async (d, id, lines) => { const { state } = await d.call('note:open', { id }); await d.call('note:update', { id, data: write(state, lines) }) }

test('the owner changes an editor to a viewer and back', { timeout: 180000 }, async (t) => {
  const { ds: [a, b], id } = await sharedWith(t, ['editor'])
  b._id = id
  const who = await idOf(b)
  await a.call('note:setRole', { id, identity: who, role: 'viewer' })
  assert.equal(await waitFor(async () => (await roleOf(b, id)) === 'viewer'), true, 'B becomes a viewer')
  assert.equal((await b.call('note:open', { id })).editable, false)
  await assert.rejects(edit(b, id, ['People', 'nope']), /not edit/)
  await a.call('note:setRole', { id, identity: who, role: 'editor' })
  assert.equal(await waitFor(async () => (await roleOf(b, id)) === 'editor'), true, 'B is an editor again')
  await edit(b, id, ['People', 'start', 'B is back'])
  assert.equal(await waitFor(async () => (await titleOf(a, id) || '').includes('B is back')), true)
})

test('removing someone moves the note: the others carry on, they get nothing new', { timeout: 240000 }, async (t) => {
  const { ds: [a, b, c], id } = await sharedWith(t, ['editor', 'editor'])
  b._id = id
  const who = await idOf(b)
  await a.call('note:removeMember', { id, identity: who })
  assert.deepEqual((await a.call('note:members', { id })).map((m) => m.role), ['owner', 'editor'])
  assert.equal(await waitFor(async () => (await roleOf(b, id)) === 'removed'), true, 'B is told')
  assert.equal((await b.call('note:open', { id })).editable, false)
  await assert.rejects(edit(b, id, ['People', 'from B']), /removed/)
  assert.equal(await waitFor(async () => { await c.call('note:list'); return (await c.call('note:members', { id })).length === 2 }, 60000), true, 'C follows the move')
  await edit(c, id, ['People', 'start', 'C after the move'])
  assert.equal(await waitFor(async () => { await c.call('note:list'); return (await titleOf(a, id) || '').includes('C after the move') }, 60000), true, 'A sees C')
  await edit(a, id, ['People', 'start', 'C after the move', 'A after the move'])
  assert.equal(await waitFor(async () => (await titleOf(c, id) || '').includes('A after the move')), true, 'C sees A')
  await new Promise((resolve) => setTimeout(resolve, 3000))
  assert.equal((await titleOf(b, id) || '').includes('A after the move'), false, 'B gets nothing new')
})

test('stopping sharing leaves the note with the owner alone', { timeout: 180000 }, async (t) => {
  const { ds: [a, b], id } = await sharedWith(t, ['viewer'])
  await edit(a, id, ['People', 'while shared'])
  await new Promise((resolve) => setTimeout(resolve, 20))
  const shared = Date.now()
  await new Promise((resolve) => setTimeout(resolve, 20))
  await a.call('note:stopSharing', { id })
  const mine = (await a.call('note:list')).find((n) => n.id === id)
  assert.equal(mine.shared, 'owner')
  assert.equal(mine.alone, true)
  assert.equal(await waitFor(async () => (await roleOf(b, id)) === 'removed'), true)
  await edit(a, id, ['People', 'mine again'])
  assert.equal((await titleOf(a, id) || '').includes('mine again'), true)
  // Version history still has the edit made in the note base before the move.
  const { state } = await a.call('note:version', { id, at: shared })
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  assert.match(notes._internal.summary(doc).text, /while shared/)
})

test('an editor and a viewer leave and the owner sees them go', { timeout: 240000 }, async (t) => {
  const { ds: [a, b, c], id } = await sharedWith(t, ['editor', 'viewer'])
  await assert.rejects(a.call('note:leave', { id }), /Stop sharing/)
  await b.call('note:leave', { id })
  assert.equal((await b.call('note:list')).some((n) => n.id === id), false)
  assert.equal(await waitFor(async () => (await a.call('note:members', { id })).length === 2), true, 'A sees B go')
  await c.call('note:leave', { id })
  assert.equal((await c.call('note:list')).some((n) => n.id === id), false)
  assert.equal(await waitFor(async () => (await a.call('note:members', { id })).length === 1), true, 'A sees C go')
})

test('leaving a note closes its base on your other devices', { timeout: 240000 }, async (t) => {
  const [a, b, b2] = await people(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Left', 'one']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined')), true)
  const { url } = await b.call('device:startPairing')
  await b2.call('device:consumePairLink', { url })
  assert.equal(await waitFor(async () => (await b2.call('note:list')).some((n) => n.id === id)), true, 'B2 lists the shared note')
  let baseId = null
  const find = async () => { for (const [gid, base] of b2.engine.bases) if ((await base.view.get('note'))?.value?.noteId === id) baseId = gid; return !!baseId }
  assert.equal(await waitFor(find), true, 'B2 opened the note base')
  await b.call('note:leave', { id })
  assert.equal(await waitFor(async () => !(await b2.call('note:list')).some((n) => n.id === id), 90000), true, 'B2 drops the note')
  assert.equal(!!b2.engine.bases.get(baseId), false, 'B2 closed its base')
  assert.equal(!!(await b2.engine.localDb.get('groups:joined:' + baseId)), false, 'and will not mount it again')
})

test('removing one of your devices moves the notes you shared',{ timeout: 300000 }, async (t) => {
  const [a, a2, b] = await people(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Moves', 'one']) })
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined')), true)
  const { url } = await a.call('device:startPairing')
  await a2.call('device:consumePairLink', { url })
  assert.equal(await waitFor(async () => (await a2.call('note:list')).some((n) => n.id === id)), true, 'A2 has the note')
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 2), true, 'A lists A2')
  const before = (await a.call('device:list')).find((d) => !d.self)
  await a.call('device:remove', { writerKey: before.writerKey })
    await edit(a, id, ['Moves', 'one', 'after removing A2'])
  assert.equal(await waitFor(async () => (await titleOf(b, id) || '').includes('after removing A2'), 90000), true, 'B follows the move')
  await edit(b, id, ['Moves', 'one', 'after removing A2', 'B too'])
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await titleOf(a, id) || '').includes('B too') }, 60000), true, 'A sees B')
  await new Promise((resolve) => setTimeout(resolve, 3000))
  assert.equal((await titleOf(a2, id) || '').includes('B too'), false, 'A2 gets nothing new')
})

// Slice 5 step 3: pictures in shared notes.

// The note as `lines` followed by one picture.
function withPicture (state, lines, pic) {
  const doc = new Y.Doc()
  if (state) Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  const before = Y.encodeStateVector(doc)
  const body = doc.getXmlFragment('body')
  doc.transact(() => {
    const img = new Y.XmlElement('image')
    img.setAttribute('src', pic.src)
    img.setAttribute('hash', pic.hash)
    img.setAttribute('mime', 'image/png')
    body.insert(body.length, [img])
    if (lines) body.insert(body.length, lines.map((line) => { const el = new Y.XmlElement('paragraph'); el.insert(0, [new Y.XmlText(line)]); return el }))
  })
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64')
}

const srcsOf = async (d, id) => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from((await d.call('note:open', { id })).state, 'base64'))
  return pictures.images(doc).map((p) => ({ src: p.src, hash: p.hash }))
}

test('pictures in a shared note open for the other person, also after a move', { timeout: 300000 }, async (t) => {
  const [a, b, c] = await people(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Photos']) })
  const bytesA = Buffer.from('picture from A, before sharing')
  const picA = await a.call('picture:add', { base64: bytesA.toString('base64'), note: id })
  await a.call('note:update', { id, data: withPicture((await a.call('note:open', { id })).state, null, picA) })
  await a.call('note:share', { id })
  // Sharing stored the picture again under the note's own base.
  const after = await srcsOf(a, id)
  assert.equal(after.length, 1)
  assert.notEqual(after[0].src, picA.src)
  for (const [d, role] of [[b, 'editor'], [c, 'viewer']]) {
    const inv = await a.call('note:invite', { id, role })
    await d.call('note:join', { url: inv.url })
    assert.equal(await waitFor(async () => d.events.some((e) => e.event === 'note:joined' && e.data.id === id)), true)
  }
  const getsAll = async (d) => {
    await d.call('note:list')
    const pics = await srcsOf(d, id)
    for (const p of pics) await d.call('picture:get', p)
    return pics.length
  }
  assert.equal(await waitFor(async () => (await getsAll(b)) === 1, 60000), true, 'B opens A\'s picture')
  // B adds one; it goes under the note base, and A and C open it.
  const picB = await b.call('picture:add', { base64: Buffer.from('picture from B').toString('base64'), note: id })
  await b.call('note:update', { id, data: withPicture((await b.call('note:open', { id })).state, ['from B'], picB) })
  assert.equal(await waitFor(async () => (await getsAll(a)) === 2, 60000), true, 'A opens B\'s picture')
  assert.equal(await waitFor(async () => (await getsAll(c)) === 2, 60000), true, 'C opens both')
  // Removing B moves the note; C still opens both pictures in the new base.
  b._id = id
  await a.call('note:removeMember', { id, identity: await idOf(b) })
  assert.equal(await waitFor(async () => { await c.call('note:list'); return (await c.call('note:members', { id })).length === 2 }, 60000), true, 'C follows')
  assert.equal(await waitFor(async () => (await getsAll(c)) === 2, 60000), true, 'C opens both after the move')
})

test('a shared note\'s picture opens as soon as the note does, before the list is read', { timeout: 120000 }, async (t) => {
  const [a, b] = await people(t, 2)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Photos']) })
  await a.call('note:share', { id })
  const pic = await a.call('picture:add', { base64: Buffer.from('picture from A').toString('base64'), note: id })
  await a.call('note:update', { id, data: withPicture((await a.call('note:open', { id })).state, null, pic) })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  let pics = []
  assert.equal(await waitFor(async () => (pics = await srcsOf(b, id)).length === 1, 60000), true, 'B has the note\'s text')
  assert.ok((await b.call('picture:get', pics[0])).base64.length > 0)
})

test('a version from before sharing and a template copy get pictures the note\'s people can open', { timeout: 240000 }, async (t) => {
  const [a, b] = await people(t, 2)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Before']) })
  const pic = await a.call('picture:add', { base64: Buffer.from('picture before sharing').toString('base64'), note: id })
  await a.call('note:update', { id, data: withPicture((await a.call('note:open', { id })).state, null, pic) })
  const before = (await a.call('note:open', { id })).state
  await a.call('note:share', { id })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined' && e.data.id === id)), true)
  // Restoring the old version: its picture still points at A's notebook
  // until it is stored again under the note base.
  const { state } = await a.call('picture:rehome', { note: id, state: before })
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  const [restored] = pictures.images(doc).map((p) => ({ src: p.src, hash: p.hash }))
  assert.notEqual(restored.src, pic.src)
  assert.equal(restored.src.split(':')[0], (await srcsOf(a, id))[0].src.split(':')[0], 'stored in the note base\'s core')
  await assert.rejects(b.call('picture:get', { src: pic.src, hash: pic.hash }), 'B cannot open the notebook\'s copy')
  // Restore puts it in the note as an edit; B then opens it.
  await a.call('note:update', { id, data: withPicture((await a.call('note:open', { id })).state, null, restored) })
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await b.call('picture:get', restored)).base64.length > 0 }, 60000), true, 'B opens the restored picture')
  // A template copy of the shared note goes back under A's notebook.
  const { id: copy } = await a.call('note:create')
  const shared = (await srcsOf(a, id))[0]
  const back = new Y.Doc()
  Y.applyUpdate(back, Buffer.from((await a.call('picture:rehome', { note: copy, state: (await a.call('note:open', { id })).state })).state, 'base64'))
  const [copied] = pictures.images(back).map((p) => ({ src: p.src, hash: p.hash }))
  assert.equal(copied.src.split(':')[0], pic.src.split(':')[0], 'stored in the notebook\'s core')
  assert.notEqual(copied.src, shared.src)
  assert.equal(copied.hash, shared.hash)
  assert.ok((await a.call('picture:get', copied)).base64.length > 0)
})

// proposals/2026-12-14-removed-device-shared-notes.md

for (const role of ['editor', 'viewer']) {
  test('a ' + role + ' removes a device: the owner moves the note and the removed device gets nothing new', { timeout: 300000 }, async (t) => {
    const [a, b, b2] = await people(t, 3)
    const { id } = await a.call('note:create')
    await a.call('note:update', { id, data: write(null, ['Rekey', 'one']) })
    const { baseId: first } = await a.call('note:share', { id })
    const inv = await a.call('note:invite', { id, role })
    await b.call('note:join', { url: inv.url })
    assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined')), true)
    const { url } = await b.call('device:startPairing')
    await b2.call('device:consumePairLink', { url })
    assert.equal(await waitFor(async () => (await b2.call('note:list')).some((n) => n.id === id)), true, 'B2 has the note')
    assert.equal(await waitFor(async () => (await b.call('device:list')).length === 2), true, 'B lists B2')
    await b.call('device:remove', { writerKey: (await b.call('device:list')).find((d) => !d.self).writerKey })
    // note:share answers with the note's current base: a new one once A moved it.
    assert.equal(await waitFor(async () => {
      await b.call('note:list')
      await a.call('note:list')
      return (await a.call('note:share', { id })).baseId !== first
    }, 120000), true, 'A moved the note')
    await edit(a, id, ['Rekey', 'one', 'after B removed B2'])
    assert.equal(await waitFor(async () => { await b.call('note:list'); return (await titleOf(b, id) || '').includes('after B removed B2') }, 90000), true, 'B follows the move')
    await new Promise((resolve) => setTimeout(resolve, 3000))
    await b2.call('note:list')
    assert.equal((await titleOf(b2, id) || '').includes('after B removed B2'), false, 'B2 gets nothing new')
  })
}

test('names and pictures: everyone sees everyone, a viewer\'s goes through a writer, and they come back after a move', { timeout: 300000 }, async (t) => {
  const { ds: [a, b, c], id } = await sharedWith(t, ['viewer', 'editor'])
  const sodium = require('sodium-universal')
  const bytes = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)])
  const hash = Buffer.alloc(32)
  sodium.crypto_generichash(hash, bytes)
  const avatar = { data: bytes.toString('base64'), mime: 'image/jpeg', hash: hash.toString('hex') }
  await a.call('profile:set', { name: 'Ann', avatar })
  await b.call('profile:set', { name: 'Bob' })
  await c.call('profile:set', { name: 'Cat' })
  const names = async (d) => { await d.call('note:list'); return (await d.call('note:members', { id })).map((m) => m.name).sort().join(',') }
  for (const [d, who] of [[a, 'A'], [b, 'B (viewer)'], [c, 'C']]) {
    const ok = await waitFor(async () => (await names(d)) === 'Ann,Bob,Cat', 60000)
    assert.equal(ok, true, who + ' sees all three names, saw ' + JSON.stringify((await d.call('note:members', { id })).map((m) => [m.role, m.name])))
  }
  const owner = (await b.call('note:members', { id })).find((m) => m.role === 'owner')
  assert.equal(owner.avatarHash, avatar.hash)
  assert.deepEqual(await b.call('note:avatar', { id, identity: owner.identity }), avatar)

  // Removing C moves the note to new keys: A's and B's names are added again.
  c._id = id
  await a.call('note:removeMember', { id, identity: await idOf(c) })
  // B's app is open too, so it follows the move (note:list) and adds its name.
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await names(a)) === 'Ann,Bob' }, 60000), true, 'A sees both names after the move, saw ' + JSON.stringify((await a.call('note:members', { id })).map((m) => [m.role, m.name])) + ' B sees ' + JSON.stringify((await b.call('note:members', { id })).map((m) => [m.role, m.name])))
  assert.equal(await waitFor(async () => (await names(b)) === 'Ann,Bob', 60000), true, 'B sees both names after the move')
})

// Vaults (proposals/2026-12-16-vaults.md): a note shared from a vault stays
// in it, one joined lands in the vault open at the time, and a shared note
// moves between vaults by filing.
test('shared notes in vaults: shared from one, joined into one, moved between them', { timeout: 180000 }, async (t) => {
  const [a, b] = await people(t, 2)
  const { id: work } = await a.call('vault:create', { name: 'Work' })
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Plan', 'from A']) })
  await a.call('note:share', { id })
  const inA = (await a.call('note:list')).find((n) => n.id === id)
  assert.equal(inA.shared, 'owner')
  await a.call('note:pin', { id, on: true })
  assert.equal((await a.call('note:list')).find((n) => n.id === id).pinned, true)
  await a.call('vault:open', { vault: 'main' })
  assert.equal((await a.call('note:list')).some((n) => n.id === id), false)
  assert.equal((await a.call('note:open', { id })).vault, work)

  const { id: club } = await b.call('vault:create', { name: 'Club' })
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => b.events.some((e) => e.event === 'note:joined' && e.data.id === id)), true)
  assert.equal(await waitFor(async () => (await b.call('note:list')).some((n) => n.id === id && n.title === 'Plan')), true)
  await b.call('vault:open', { vault: 'main' })
  assert.equal((await b.call('note:list')).some((n) => n.id === id), false)

  // A files it back in Notes; the note keeps syncing.
  await a.call('note:move', { id, vault: 'main' })
  assert.equal((await a.call('note:list')).some((n) => n.id === id), true)
  await a.call('vault:open', { vault: work })
  assert.equal((await a.call('note:list')).some((n) => n.id === id), false)
  await b.call('vault:open', { vault: club })
  const { state } = await b.call('note:open', { id })
  await b.call('note:update', { id, data: write(state, ['Plan', 'from A', 'and B']) })
  await a.call('vault:open', { vault: 'main' })
  assert.equal(await waitFor(async () => (await titleOf(a, id) || '').includes('and B')), true)
})

// Opens an invite from `a` for note `id` on `d` and waits for the answer.
const answerTo = async (a, d, id) => {
  const from = d.events.length
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await d.call('note:join', { url: inv.url })
  let e = null
  await waitFor(() => { e = d.events.slice(from).find((x) => x.event === 'note:joined' || (x.event === 'join:progress' && x.data.stage === 'refused')); return e }, 45000)
  return e
}

test('an invite only adds a note: your own stay as they are, in every vault', { timeout: 240000 }, async (t) => {
  const [a, b] = await people(t, 2)
  const { id: work } = await b.call('vault:create', { name: 'Work' })
  for (const vault of ['main', work]) {
    await b.call('vault:open', { vault })
    const { id } = await b.call('note:create')
    await b.call('note:update', { id, data: write(null, ['Mine', 'as it was']) })
    await a.call('note:import', { folders: [], notes: [{ id, folder: null, data: write(null, ['Theirs']) }] })
    await a.call('note:share', { id })
    const e = await answerTo(a, b, id)
    assert.match(e.data.reason, /already have/)
    const n = (await b.call('note:list')).find((x) => x.id === id)
    assert.deepEqual([n.title, n.snippet, n.shared], ['Mine', 'as it was', null])
    assert.equal(b.engine.bases.has(e.data.baseId), false, 'the note base is closed')
    assert.deepEqual(await b.call('note:joins'), [])
    assert.deepEqual((await a.call('note:list')).map((x) => x.snippet).filter(Boolean), [])
  }
})

test('invited again after being removed, and after sharing stopped', { timeout: 240000 }, async (t) => {
  const { ds: [a, b], id } = await sharedWith(t, ['editor'])
  b._id = id
  await a.call('note:removeMember', { id, identity: await idOf(b) })
  assert.equal(await waitFor(async () => (await roleOf(b, id)) === 'removed'), true)
  await edit(a, id, ['People', 'while away'])
  assert.equal((await answerTo(a, b, id)).event, 'note:joined')
  assert.equal(await waitFor(async () => (await titleOf(b, id) || '').includes('while away')), true)
  await a.call('note:stopSharing', { id })
  assert.equal(await waitFor(async () => (await roleOf(b, id)) === 'removed'), true)
  assert.equal((await answerTo(a, b, id)).event, 'note:joined')
  assert.equal(await waitFor(async () => { await edit(b, id, ['People', 'back again']); return true }), true)
  assert.equal(await waitFor(async () => (await titleOf(a, id) || '').includes('back again')), true)
})

test('a note shared with you starts from what is in it', { timeout: 240000 }, async (t) => {
  const [a, b, b2] = await people(t, 3)
  const { id } = await b.call('note:create')
  await b.call('note:update', { id, data: write(null, ['Old', 'deleted since']) })
  const { url } = await b.call('device:startPairing')
  await b2.call('device:consumePairLink', { url })
  assert.equal(await waitFor(async () => (await titleOf(b2, id) || '').includes('deleted since')), true)
  await new Promise((resolve) => setTimeout(resolve, 3000)) // b2 keeps its copy
  await b.call('note:purge', { id })
  assert.equal(await waitFor(async () => !(await b2.call('note:list')).some((n) => n.id === id)), true)
  await a.call('note:import', { folders: [], notes: [{ id, folder: null, data: write(null, ['New', 'text']) }] })
  await a.call('note:share', { id })
  assert.equal((await answerTo(a, b2, id)).event, 'note:joined')
  for (const d of [b2, b]) {
    assert.equal(await waitFor(async () => (await titleOf(d, id)) === 'text'), true)
    await new Promise((resolve) => setTimeout(resolve, 2000))
    assert.equal(await titleOf(d, id), 'text')
  }
  assert.equal(await titleOf(a, id), 'text')
})

// One person's two devices. The second types while offline, the first moves
// the note to another vault, then the second comes back.
test('typing on a device that was offline while the note moved is kept', { timeout: 180000 }, async (t) => {
  const testnet = await createTestnet(3)
  const nowhere = await createTestnet(1)
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-late-')))
  const start = async (dir, bootstrap) => {
    const d = driver(dir, bootstrap)
    await d.call('init', { dataDir: dir })
    return d
  }
  const a = await start(dirs[0], testnet.bootstrap)
  let b = await start(dirs[1], testnet.bootstrap)
  t.after(async () => {
    for (const d of [a, b]) await d.engine.close().catch(() => {})
    await testnet.destroy()
    await nowhere.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  for (const d of [a, b]) await d.call('device:provisionMnemonic', { mnemonic: null })
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Trip', 'one']) })
  const pic = Buffer.from('a picture added offline')
  const { id: vault } = await a.call('vault:create', { name: 'Work' })
  await a.call('vault:open', { vault: 'main' })
  const { url } = await a.call('device:startPairing')
  await b.call('device:consumePairLink', { url })
  const stateOf = async (d) => (await d.call('note:open', { id })).state
  assert.equal(await waitFor(async () => (await b.call('vault:list')).length === 2 && await titleOf(b, id) === 'one'), true, 'B has both vaults and the note')
  assert.equal(await waitFor(async () => (await b.call('notebook:status')).writable !== false), true)

  await b.engine.close()
  b = await start(dirs[1], nowhere.bootstrap)
  await edit(b, id, ['Trip', 'one', 'typed offline'])
  const src = await b.call('picture:add', { base64: pic.toString('base64'), note: id })
  await b.call('note:update', { id, data: withPicture(await stateOf(b), null, src) })
  await a.call('note:move', { id, vault })
  await b.engine.close()
  b = await start(dirs[1], testnet.bootstrap)
  const movedOn = async (d) => { await d.call('note:list'); const r = await d.call('note:open', { id }); return r.vault === vault && r.state }
  const has = (d, text) => async () => { const s = await movedOn(d); if (!s) return false; const doc = new Y.Doc(); Y.applyUpdate(doc, Buffer.from(s, 'base64')); return notes._internal.summary(doc).text.includes(text) }
  assert.equal(await waitFor(has(a, 'typed offline'), 60000), true, 'A gets what B typed')
  assert.equal(await waitFor(async () => (await srcsOf(a, id)).length === 1), true, 'and its picture')
  const [got] = await srcsOf(a, id)
  assert.equal(await waitFor(async () => Buffer.from((await a.call('picture:get', got)).base64, 'base64').equals(pic)), true, 'which opens')
  assert.equal(await waitFor(has(b, 'typed offline')), true)
  await edit(b, id, ['Trip', 'one', 'typed offline', 'typed after'])
  assert.equal(await waitFor(has(a, 'typed after')), true, 'A gets what B types after that')
})

test('a very big note is still there after a device is removed', { timeout: 180000 }, async (t) => {
  const [a, a2] = await people(t, 2)
  const { id } = await a.call('note:create')
  for (let i = 0; i < 2; i++) await a.call('note:update', { id, data: write((await a.call('note:open', { id })).state, ['Big', 'x'.repeat(2e6 * (i + 1))]) })
  const { url } = await a.call('device:startPairing')
  await a2.call('device:consumePairLink', { url })
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 2), true)
  const other = (await a.call('device:list')).find((d) => !d.self)
  await a.call('device:remove', { writerKey: other.writerKey })
  // What the new notebook holds, not this device's own copy of the note.
  const base = a.engine.bases.get((await a.engine.localDb.get('notebook:group')).value.groupId)
  const doc = new Y.Doc()
  for await (const e of base.view.createReadStream({ gte: 'y/' + id + '/', lt: 'y/' + id + '0' })) Y.applyUpdate(doc, Buffer.from(e.value.data, 'base64'))
  assert.equal(notes._internal.summary(doc).text.length, 4 + 4e6)
})
