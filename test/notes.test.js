// Note methods round trip through a real @peerloom/core engine (Corestore on
// a temp dir, a do-nothing swarm), the way the worklet runs them.

const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Y = require('yjs')
const Corestore = require('corestore')
const { createGroupEngine } = require('@peerloom/core/engine')
const { applyNotebookOp } = require('../src/notebookWire')
const notes = require('../src/notes')
const { foldersOf, isInside } = require('../src/folders')

function fakeSwarm () {
  const ee = new EventEmitter()
  ee.join = () => ({ flushed: async () => {}, destroy: async () => {} })
  ee.leave = async () => {}
  ee.flush = async () => {}
  ee.destroy = async () => {}
  ee.connections = new Set()
  return ee
}

function driver (dir) {
  const responses = []
  const read = new EventEmitter()
  const engine = createGroupEngine({ appId: 'pearnote', corestore: new Corestore(dir), createSwarm: fakeSwarm, applyOps: applyNotebookOp, methods: { ...notes, ...require('../src/pictures').methods } })
  engine.start({ read, write: (buf) => { for (const l of buf.toString().split('\n')) if (l.trim()) responses.push(JSON.parse(l)) } })
  let nextId = 1
  const call = async (method, args) => {
    const id = nextId++
    read.emit('data', Buffer.from(JSON.stringify({ id, method, args }) + '\n'))
    for (let i = 0; i < 1000; i++) {
      const r = responses.find((x) => x.id === id)
      if (r) { if (r.error) throw new Error(r.error); return r.result }
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    throw new Error('timed out: ' + method)
  }
  return { engine, call }
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-notes-'))

// A Yjs update that writes the given lines into a note, as the editor does
// (TipTap's body fragment, one paragraph per line). `from` is the note's
// state so the update applies on top of it.
function write (state, lines) {
  const doc = new Y.Doc()
  if (state) Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  const before = Y.encodeStateVector(doc)
  const body = doc.getXmlFragment('body')
  doc.transact(() => {
    body.delete(0, body.length)
    body.insert(0, lines.map((line, i) => {
      const el = new Y.XmlElement(i === 0 ? 'heading' : 'paragraph')
      el.insert(0, [new Y.XmlText(line)])
      return el
    }))
  })
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64')
}

async function setup (t) {
  const dir = tmp()
  const { engine, call } = driver(dir)
  await call('init', { dataDir: dir })
  t.after(async () => { await engine.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }) })
  return { call, engine }
}

test('a note is made, written, listed with its title and reopened', async (t) => {
  const { call } = await setup(t)
  const { id } = await call('note:create')
  const { state } = await call('note:open', { id })
  await call('note:update', { id, data: write(state, ['Shopping', 'milk and eggs']) })
  const list = await call('note:list')
  assert.equal(list.length, 1)
  assert.equal(list[0].title, 'Shopping')
  assert.equal(list[0].snippet, 'milk and eggs')
  const again = await call('note:open', { id })
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from(again.state, 'base64'))
  assert.equal(notes._internal.summary(doc).text, 'Shopping\nmilk and eggs')
})

test('pinned first, then newest; search finds text in the body', async (t) => {
  const { call } = await setup(t)
  const a = (await call('note:create')).id
  await call('note:update', { id: a, data: write(null, ['Alpha', 'the red fox']) })
  const b = (await call('note:create')).id
  await call('note:update', { id: b, data: write(null, ['Beta', 'a blue bird']) })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['Beta', 'Alpha'])
  await call('note:pin', { id: a, on: true })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['Alpha', 'Beta'])
  assert.deepEqual((await call('note:list', { q: 'BLUE' })).map((n) => n.title), ['Beta'])
  assert.deepEqual((await call('note:list', { q: 'nothing' })).length, 0)
})

test('trash hides a note, restore brings it back, purge removes it', async (t) => {
  const { call } = await setup(t)
  const { id } = await call('note:create')
  await call('note:update', { id, data: write(null, ['Old']) })
  await call('note:trash', { id })
  assert.equal((await call('note:list')).length, 0)
  assert.equal((await call('note:list', { trash: true }))[0].title, 'Old')
  await call('note:restore', { id })
  assert.equal((await call('note:list')).length, 1)
  await call('note:trash', { id })
  await call('note:purge', { id })
  assert.equal((await call('note:list', { trash: true })).length, 0)
  await assert.rejects(call('note:open', { id }), /no such note/)
})

test('tags: make, tag a note, filter, rename, delete', async (t) => {
  const { call } = await setup(t)
  const { id } = await call('note:create')
  await call('note:update', { id, data: write(null, ['Tagged']) })
  const other = (await call('note:create')).id
  await call('note:update', { id: other, data: write(null, ['Plain']) })
  const tag = (await call('tag:create', { name: 'Work', colour: 'blue' })).id
  await call('note:tag', { id, tag, on: true })
  assert.deepEqual((await call('note:list', { tag })).map((n) => n.title), ['Tagged'])
  await call('tag:rename', { id: tag, name: 'Job' })
  assert.deepEqual((await call('tag:list')).map((x) => x.name), ['Job'])
  await call('tag:delete', { id: tag })
  assert.equal((await call('tag:list')).length, 0)
})

test('the notebook and its notes are still there after a restart', async (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = driver(dir)
  await first.call('init', { dataDir: dir })
  const { id } = await first.call('note:create')
  await first.call('note:update', { id, data: write(null, ['Kept']) })
  const { groupId } = await first.call('notebook:status')
  await first.engine.close()
  const second = driver(dir)
  await second.call('init', { dataDir: dir })
  t.after(() => second.engine.close().catch(() => {}))
  assert.equal((await second.call('notebook:status')).groupId, groupId)
  assert.equal((await second.call('note:list'))[0].title, 'Kept')
})

test('a note in the trash for over 30 days is purged', async (t) => {
  const { call } = await setup(t)
  const { id } = await call('note:create')
  await call('note:trash', { id })
  const realNow = Date.now
  t.after(() => { Date.now = realNow })
  Date.now = () => realNow() + 29 * 24 * 3600 * 1000
  assert.equal((await call('note:list', { trash: true })).length, 1)
  Date.now = () => realNow() + 31 * 24 * 3600 * 1000
  assert.equal((await call('note:list', { trash: true })).length, 0)
  Date.now = realNow
  await assert.rejects(call('note:open', { id }), /no such note/)
})

test('a saved copy plus edits made after it give the whole note', async (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = driver(dir)
  await first.call('init', { dataDir: dir })
  const { id } = await first.call('note:create')
  await first.call('note:update', { id, data: write(null, ['Saved', 'part one']) })
  await first.call('note:list')
  await new Promise((resolve) => setTimeout(resolve, 2500)) // the copy is saved
  assert.ok((await first.engine.localDb.get('snap:' + id))?.value?.state)
  const { state } = await first.call('note:open', { id })
  await first.call('note:update', { id, data: write(state, ['Saved', 'part one', 'part two']) })
  await first.engine.close()
  const second = driver(dir)
  await second.call('init', { dataDir: dir })
  t.after(() => second.engine.close().catch(() => {}))
  assert.equal((await second.call('note:list'))[0].snippet, 'part one part two')
})

// A note titled `title` whose second line links to each of `to` (noteLink
// nodes, wire protocol §5).
function writeLinks (title, to) {
  const doc = new Y.Doc()
  const body = doc.getXmlFragment('body')
  const head = new Y.XmlElement('heading')
  head.insert(0, [new Y.XmlText(title)])
  const para = new Y.XmlElement('paragraph')
  para.insert(0, [new Y.XmlText('see '), ...to.map((id) => { const l = new Y.XmlElement('noteLink'); l.setAttribute('noteId', id); return l })])
  body.insert(0, [head, para])
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
}

test('links: a note lists the notes that link to it, not trashed ones', async (t) => {
  const { call } = await setup(t)
  const target = (await call('note:create')).id
  await call('note:update', { id: target, data: write(null, ['Target', 'linked to']) })
  const a = (await call('note:create')).id
  await call('note:update', { id: a, data: writeLinks('From A', [target]) })
  const b = (await call('note:create')).id
  await call('note:update', { id: b, data: writeLinks('From B', [target, a]) })
  const c = (await call('note:create')).id
  await call('note:update', { id: c, data: writeLinks('Self only', [c]) })
  assert.deepEqual((await call('note:backlinks', { id: target })).map((n) => n.title).sort(), ['From A', 'From B'])
  assert.deepEqual((await call('note:backlinks', { id: a })).map((n) => n.title), ['From B'])
  assert.deepEqual((await call('note:backlinks', { id: c })).length, 0)
  await call('note:trash', { id: b })
  assert.deepEqual((await call('note:backlinks', { id: target })).map((n) => n.title), ['From A'])
  // The link adds no text to the title or snippet.
  assert.equal((await call('note:list')).find((n) => n.id === a).snippet, 'see')
})

test('pictures: stored, read back by hash, too big refused, listed in the summary', async (t) => {
  const { call } = await setup(t)
  const bytes = Buffer.alloc(200000, 7)
  const pic = await call('picture:add', { base64: bytes.toString('base64') })
  assert.match(pic.src, /^[0-9a-f]{64}:\d+\.\d+\.\d+\.\d+$/)
  assert.equal(Buffer.from((await call('picture:get', pic)).base64, 'base64').equals(bytes), true)
  await assert.rejects(call('picture:get', { src: pic.src, hash: '00'.repeat(32) }), /does not match/)
  await assert.rejects(call('picture:add', { base64: Buffer.alloc(1024 * 1024 + 1).toString('base64') }), /too big/)
  const doc = new Y.Doc()
  const img = new Y.XmlElement('image')
  img.setAttribute('src', pic.src)
  img.setAttribute('hash', pic.hash)
  doc.getXmlFragment('body').insert(0, [img])
  assert.deepEqual(notes._internal.summary(doc).pics, [{ src: pic.src, hash: pic.hash }])
})

test('version history: editing sessions, newest first, not the current one', () => {
  const at = (ms) => ({ at: ms, data: 'x' })
  const MIN = 60 * 1000
  // Three sessions: 0-2 min, 20-21 min and 60 min (the note as it is now).
  const times = notes._internal.versionTimes([at(0), at(MIN), at(2 * MIN), at(20 * MIN), at(21 * MIN), at(60 * MIN)])
  assert.deepEqual(times, [21 * MIN, 2 * MIN])
  assert.deepEqual(notes._internal.versionTimes([at(0), at(MIN)]), [])
})

test('version history: an edit stamped early by a slow clock keeps the text it was made on', () => {
  // A's clock is ahead: it stamps its edit at 30 min. B's is right: it adds
  // to A's text at 10 min, so B's edit sorts first but needs A's.
  const a = new Y.Doc()
  a.clientID = 1
  a.getText('t').insert(0, 'from A')
  const fromA = Y.encodeStateAsUpdate(a)
  const b = new Y.Doc()
  b.clientID = 2
  Y.applyUpdate(b, fromA)
  const before = Y.encodeStateVector(b)
  b.getText('t').insert(6, ' and B')
  const fromB = Y.encodeStateAsUpdate(b, before)
  const later = new Y.Doc()
  later.clientID = 3
  later.getText('x').insert(0, 'unrelated')
  const MIN = 60 * 1000
  const u = (at, bytes) => ({ at, data: Buffer.from(bytes).toString('base64') })
  const updates = [u(10 * MIN, fromB), u(30 * MIN, fromA), u(40 * MIN, Y.encodeStateAsUpdate(later))]
  const doc = notes._internal.versionAt(updates, 10 * MIN)
  assert.equal(doc.getText('t').toString(), 'from A and B')
  assert.equal(doc.getText('x').toString(), '', 'updates it does not need stay out')
})

test('version history: the note as it was at a given time', async (t) => {
  const { call } = await setup(t)
  const { id } = await call('note:create')
  const { state } = await call('note:open', { id })
  await call('note:update', { id, data: write(state, ['Plan', 'first draft']) })
  await new Promise((resolve) => setTimeout(resolve, 20))
  const then = Date.now()
  await new Promise((resolve) => setTimeout(resolve, 20))
  const now = await call('note:open', { id })
  await call('note:update', { id, data: write(now.state, ['Plan', 'second draft']) })
  const text = async (at) => {
    const { state: s } = await call('note:version', { id, at })
    const doc = new Y.Doc()
    Y.applyUpdate(doc, Buffer.from(s, 'base64'))
    return notes._internal.summary(doc).text
  }
  assert.equal(await text(then), 'Plan\nfirst draft')
  assert.equal(await text(Date.now()), 'Plan\nsecond draft')
  assert.ok(Array.isArray(await call('note:versions', { id })))
})

test('mentions: notes naming the title as a whole word, not the note itself', async (t) => {
  const { call } = await setup(t)
  const make = async (lines) => { const { id } = await call('note:create'); await call('note:update', { id, data: write(null, lines) }); return id }
  const garden = await make(['Garden', 'beds and paths'])
  await make(['Saturday', 'work in the garden'])
  await make(['Shopping', 'gardening gloves'])
  const titles = (await call('note:mentions', { id: garden })).map((n) => n.title)
  assert.deepEqual(titles, ['Saturday'])
  const short = await make(['Ox', 'x'])
  assert.equal((await call('note:mentions', { id: short })).length, 0)
})

test('a note\'s rev changes with each saved edit, and only that note\'s', async (t) => {
  const { call } = await setup(t)
  const { id: a } = await call('note:create')
  const { id: b } = await call('note:create')
  await call('note:update', { id: a, data: write(null, ['A']) })
  await call('note:update', { id: b, data: write(null, ['B']) })
  const revs = async () => Object.fromEntries((await call('note:list')).map((n) => [n.id, n.rev]))
  const before = await revs()
  await call('note:update', { id: a, data: write((await call('note:open', { id: a })).state, ['A', 'more']) })
  const after = await revs()
  assert.notEqual(after[a], before[a])
  assert.equal(after[b], before[b])
})

// Your own title (proposals/2026-12-18-note-titles.md).
test('rename: the note keeps its text, the title is used everywhere, empty goes back', async (t) => {
  const { call } = await setup(t)
  const { id } = await call('note:create')
  await call('note:update', { id, data: write(null, ['First line', 'body']) })
  const { id: other } = await call('note:create')
  await call('note:update', { id: other, data: writeLinks('Other', [id]) })
  const get = async () => (await call('note:list')).find((n) => n.id === id)
  assert.equal((await get()).own, false)

  await call('note:rename', { id, title: '  My\n  title ' })
  let n = await get()
  assert.deepEqual([n.title, n.own, n.snippet], ['My title', true, 'First line body'])
  assert.equal((await call('note:open', { id })).ownTitle, 'My title')
  assert.equal((await call('note:list', { q: 'my title' })).length, 1)
  assert.equal((await call('note:list', { q: 'first line' })).length, 1)
  assert.equal((await call('note:titles')).find((x) => x.id === id).title, 'My title')

  // Editing the text, as any build does, leaves the title; so does a move.
  await call('note:update', { id, data: write((await call('note:open', { id })).state, ['New first line', 'body']) })
  assert.equal((await get()).title, 'My title')
  const { id: vault } = await call('vault:create', { name: 'Trips' })
  await call('note:move', { id, vault })
  await call('vault:open', { vault })
  assert.equal((await get()).title, 'My title')

  await call('note:rename', { id, title: 'x'.repeat(500) })
  assert.equal((await get()).title.length, 200)
  await call('note:rename', { id, title: ' ' })
  n = await get()
  assert.deepEqual([n.title, n.own, n.snippet], ['New first line', false, 'body'])
  await assert.rejects(call('note:rename', { id: 'nope', title: 'x' }), /bad note id/)
})

test('rename: a title that came under an older build shows after the update', async (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = driver(dir)
  await first.call('init', { dataDir: dir })
  const { id } = await first.call('note:create')
  await first.call('note:update', { id, data: write(null, ['First line', 'body']) })
  await first.call('note:rename', { id, title: 'Mine' })
  await first.call('note:list')
  await new Promise((resolve) => setTimeout(resolve, 2500)) // the copy is saved
  // What an older build stores: the same note, with the first line as title.
  const { value } = await first.engine.localDb.get('snap:' + id)
  await first.engine.localDb.put('snap:' + id, { ...value, sum: { title: 'First line', snippet: 'body', text: 'First line\nbody', links: [], pics: [] } })
  await first.engine.close()
  const second = driver(dir)
  await second.call('init', { dataDir: dir })
  t.after(() => second.engine.close().catch(() => {}))
  assert.equal((await second.call('note:list'))[0].title, 'Mine')
})

test('text between < and > stays in titles, search and mentions, formatted or not', async (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = driver(dir)
  await first.call('init', { dataDir: dir })
  const { id } = await first.call('note:create')
  const doc = new Y.Doc()
  const line = new Y.XmlText()
  const p = new Y.XmlElement('paragraph')
  p.insert(0, [line])
  doc.getXmlFragment('body').insert(0, [p])
  line.insert(0, 'When to use <section>, 1 < 2 > 0', {})
  line.format(0, 4, { bold: true })
  line.format(5, 10, { link: { href: 'https://example.com' } })
  await first.call('note:update', { id, data: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') })
  const title = 'When to use <section>, 1 < 2 > 0'
  assert.equal((await first.call('note:list'))[0].title, title)
  assert.deepEqual((await first.call('note:list', { q: '<Section>' })).map((n) => n.id), [id])
  assert.equal((await first.call('note:list', { q: 'bold' })).length, 0, 'only what was typed is found')
  const other = (await first.call('note:create')).id
  await first.call('note:update', { id: other, data: write(null, ['Other', 'see ' + title]) })
  assert.deepEqual((await first.call('note:mentions', { id })).map((n) => n.id), [other])
  await first.call('note:list')
  await new Promise((resolve) => setTimeout(resolve, 2500)) // the copy is saved
  // What 1.1.4 stored for it.
  const { value } = await first.engine.localDb.get('snap:' + id)
  await first.engine.localDb.put('snap:' + id, { ...value, sum: { title: 'When to use , 1  0', own: false, snippet: '', text: 'When to use , 1  0', links: [], pics: [] } })
  await first.engine.close()
  const second = driver(dir)
  await second.call('init', { dataDir: dir })
  t.after(() => second.engine.close().catch(() => {}))
  assert.equal((await second.call('note:list', { q: '<section>' })).find((n) => n.id === id)?.title, title, 'also after an update')
})

// Vaults (proposals/2026-12-16-vaults.md).
test('vaults: each has its own notes and tags, a name and a theme', async (t) => {
  const { call } = await setup(t)
  const a = await call('note:create')
  await call('note:update', { id: a.id, data: write(null, ['In Notes']) })
  await call('tag:create', { name: 'home' })
  assert.deepEqual((await call('vault:list')).map((v) => [v.id, v.name, v.current]), [['main', 'Notes', true]])

  const { id: work } = await call('vault:create', { name: '  Work ', theme: 'dark' })
  assert.equal((await call('note:list')).length, 0)
  assert.equal((await call('tag:list')).length, 0)
  const b = await call('note:create')
  await call('note:update', { id: b.id, data: write(null, ['In Work']) })
  const t1 = await call('tag:create', { name: 'job' })
  await call('note:tag', { id: b.id, tag: t1.id, on: true })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['In Work'])
  assert.deepEqual((await call('tag:list')).map((x) => x.name), ['job'])
  const vs = await call('vault:list')
  assert.deepEqual(vs.map((v) => [v.name, v.theme, v.current]), [['Notes', null, false], ['Work', 'dark', true]])

  // A note opens and saves from any vault.
  await call('vault:open', { vault: 'main' })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['In Notes'])
  assert.deepEqual((await call('tag:list')).map((x) => x.name), ['home'])
  const opened = await call('note:open', { id: b.id })
  assert.equal(opened.vault, work)
  await call('note:update', { id: b.id, data: write(opened.state, ['In Work', 'edited from Notes']) })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['In Notes'])

  await call('vault:set', { vault: work, name: 'Job', theme: 'light' })
  await call('vault:set', { vault: 'main', theme: 'dark' })
  assert.deepEqual((await call('vault:list')).map((v) => [v.name, v.theme]), [['Notes', 'dark'], ['Job', 'light']])
  await call('vault:open', { vault: work })
  assert.equal((await call('note:list'))[0].snippet, 'edited from Notes')
  await assert.rejects(call('vault:create', { name: '   ' }), /name/)
  await assert.rejects(call('vault:open', { vault: 'f'.repeat(32) }), /no such vault/)
})

test('vaults: the open vault and its notes are still there after a restart', async (t) => {
  const dir = tmp()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const first = driver(dir)
  await first.call('init', { dataDir: dir })
  await first.call('vault:create', { name: 'Trips' })
  const { id } = await first.call('note:create')
  await first.call('note:update', { id, data: write(null, ['Lisbon']) })
  await first.engine.close()
  const second = driver(dir)
  await second.call('init', { dataDir: dir })
  t.after(() => second.engine.close().catch(() => {}))
  assert.deepEqual((await second.call('note:list')).map((n) => n.title), ['Lisbon'])
  assert.equal((await second.call('vault:list')).find((v) => v.current).name, 'Trips')
})

test('vaults: a note moves to another vault with its pin and id; its tags stay behind', async (t) => {
  const { call } = await setup(t)
  const a = await call('note:create')
  await call('note:update', { id: a.id, data: write(null, ['Packing list', 'socks']) })
  await call('note:pin', { id: a.id, on: true })
  const tag = await call('tag:create', { name: 'home' })
  await call('note:tag', { id: a.id, tag: tag.id, on: true })
  const { id: trips } = await call('vault:create', { name: 'Trips' })
  await call('vault:open', { vault: 'main' })

  await call('note:move', { id: a.id, vault: trips })
  assert.equal((await call('note:list')).length, 0)
  await call('vault:open', { vault: trips })
  const [n] = await call('note:list')
  assert.equal(n.id, a.id)
  assert.equal(n.title, 'Packing list')
  assert.equal(n.snippet, 'socks')
  assert.equal(n.pinned, true)
  assert.deepEqual(n.tags, [])
  assert.equal((await call('note:open', { id: a.id })).vault, trips)

  // And back again, edited on the way.
  const { state } = await call('note:open', { id: a.id })
  await call('note:update', { id: a.id, data: write(state, ['Packing list', 'socks and a hat']) })
  await call('note:move', { id: a.id, vault: 'main' })
  assert.equal((await call('note:list')).length, 0)
  await call('vault:open', { vault: 'main' })
  assert.equal((await call('note:list'))[0].snippet, 'socks and a hat')
})

test('vaults: deleting one puts its notes in the Trash, restoring brings it back, after 30 days it is closed', async (t) => {
  const dir = tmp()
  const { engine, call } = driver(dir)
  await call('init', { dataDir: dir })
  t.after(async () => { await engine.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }) })
  const { id: work } = await call('vault:create', { name: 'Work' })
  const a = await call('note:create')
  await call('note:update', { id: a.id, data: write(null, ['Budget']) })
  const b = await call('note:create')
  await call('note:update', { id: b.id, data: write(null, ['Rota']) })
  await assert.rejects(call('vault:delete', { vault: 'main' }), /cannot be deleted/)

  await call('vault:delete', { vault: work })
  assert.deepEqual((await call('vault:list')).map((v) => [v.id, v.current]), [['main', true]])
  assert.equal((await call('note:list')).length, 0)
  const [gone] = await call('vault:trash')
  assert.equal(gone.name, 'Work')
  assert.deepEqual(gone.notes.map((n) => n.title).sort(), ['Budget', 'Rota'])

  // One note is restored into Notes; then the whole vault comes back.
  await call('note:move', { id: a.id, vault: 'main' })
  await call('note:restore', { id: a.id })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['Budget'])
  await call('vault:restore', { vault: work })
  await call('vault:open', { vault: work })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['Rota'])
  assert.equal((await call('vault:trash')).length, 0)

  // Deleted over 30 days ago: closed, not listed anywhere.
  const baseId = (await call('vault:list')).find((v) => v.id === work).baseId
  const ctx = { engine, localDb: engine.localDb, bases: engine.bases, append: engine.append }
  await notes.own.append(ctx, { type: 'vault', vault: work, deleted: { at: Date.now() - 31 * 24 * 60 * 60 * 1000 } })
  await call('note:list')
  assert.equal((await call('vault:trash')).length, 0)
  assert.deepEqual((await call('vault:list')).map((v) => v.id), ['main'])
  assert.equal(engine.bases.has(baseId), false)
})

test('vaults: titles for links cover every vault', async (t) => {
  const { call } = await setup(t)
  const a = await call('note:create')
  await call('note:update', { id: a.id, data: write(null, ['Home note']) })
  const { id: work } = await call('vault:create', { name: 'Work' })
  const b = await call('note:create')
  await call('note:update', { id: b.id, data: write(null, ['Work note']) })
  const list = await call('note:titles')
  assert.deepEqual(list.map((n) => [n.title, n.vaultName, n.here]).sort(), [['Home note', 'Notes', false], ['Work note', 'Work', true]])
  assert.deepEqual((await call('note:list', { vault: 'main' })).map((n) => n.title), ['Home note'])
  const c = await call('note:create', { vault: 'main' })
  await call('note:update', { id: c.id, data: write(null, ['Made from Work']) })
  assert.deepEqual((await call('note:list')).map((n) => n.title), ['Work note'])
  assert.equal((await call('note:open', { id: c.id })).vault, 'main')
  assert.equal(work.length, 32)
})

test('vault looks: each vault keeps its own look, and renaming keeps it', async (t) => {
  const { call } = await setup(t)
  assert.equal((await call('vault:list'))[0].look, 'pear')
  const { id: work } = await call('vault:create', { name: 'Work' })
  await call('vault:set', { vault: work, look: 'paper' })
  await call('vault:set', { vault: work, name: 'Job' })
  await call('vault:set', { vault: 'main', look: 'sea' })
  await assert.rejects(call('vault:set', { vault: work, look: 'neon' }), /No such look/)
  const list = await call('vault:list')
  assert.deepEqual(list.map((v) => [v.name, v.look]), [['Notes', 'sea'], ['Job', 'paper']])
})

test('spelling dictionaries: this vault, all vaults, chosen vaults and one note', async (t) => {
  const { call } = await setup(t)
  const home = await call('note:create')
  await call('note:update', { id: home.id, data: write(null, ['Home note']) })
  const { id: work } = await call('vault:create', { name: 'Work' })
  const { id: trip } = await call('vault:create', { name: 'Trip' })
  await call('vault:open', { vault: 'main' })
  const words = async (args) => { const r = await call('word:list', args); return [r.in, r.vault, r.all, r.note] }

  await call('word:set', { word: 'Zorbify' })
  await call('word:set', { word: 'слово' })
  await call('word:set', { word: 'PearNote', all: true })
  await call('word:set', { word: 'helo', note: home.id })
  await call('word:set', { word: 'wrld', vaults: [work, trip] })
  assert.deepEqual(await words({ id: home.id }), ['main', ['zorbify', 'слово'], ['pearnote'], ['helo']])
  await call('vault:open', { vault: work })
  assert.deepEqual(await words(), [work, ['wrld'], ['pearnote'], []])
  // A note in another vault than the open one uses its own vault.
  await call('word:set', { word: 'fromwork', id: home.id })
  assert.deepEqual(await words({ id: home.id }), ['main', ['fromwork', 'zorbify', 'слово'], ['pearnote'], ['helo']])

  // Ignored words go with the note; its old vault keeps none of them.
  await call('note:move', { id: home.id, vault: trip })
  assert.deepEqual(await words({ id: home.id }), [trip, ['wrld'], ['pearnote'], ['helo']])
  await call('word:set', { word: 'WRLD', on: false, vaults: [trip] })
  await call('word:set', { word: 'pearnote', on: false, all: true })
  assert.deepEqual(await words({ id: home.id }), [trip, [], [], ['helo']])
  assert.deepEqual(await words(), [work, ['wrld'], [], []])
  await assert.rejects(call('word:set', { word: 'two words' }), /cannot be added/)
})

test('folders: a missing parent, or a folder inside itself, shows at the top', () => {
  const id = (c) => c.repeat(32)
  const f = (c, up, more) => ({ id: id(c), name: c, colour: 'folder:' + (up ? id(up).slice(0, 12) : ''), ...more })
  const at = (tags) => foldersOf(tags).map((x) => x.name + '>' + (x.parent ? x.parent[0] : '')).join(' ')
  assert.equal(at([f('b', 'a'), f('a'), f('c', 'b'), { id: id('d'), name: 'd', colour: 'grey' }]), 'a> b>a c>b')
  assert.equal(at([f('a', 'e'), f('b', 'a', { deleted: true })]), 'a>')
  // Two devices moved a into b and b into a; c is in b.
  assert.equal(at([f('a', 'b'), f('b', 'a'), f('c', 'b')]), 'a> b> c>b')
  assert.equal(isInside(foldersOf([f('b', 'a'), f('a'), f('c', 'b')]), id('c'), id('a')), true)
})

test('folders: make, nest, put notes in, move, rename, delete', async (t) => {
  const { call } = await setup(t)
  const tag = (await call('tag:create', { name: 'Work' })).id
  const top = (await call('folder:create', { name: ' Recipes ' })).id
  const sub = (await call('folder:create', { name: 'Soups', parent: top })).id
  const other = (await call('folder:create', { name: 'Garden' })).id
  assert.deepEqual((await call('tag:list')).map((x) => x.name), ['Work'])
  assert.deepEqual(await call('folder:list'), [{ id: other, name: 'Garden', parent: null }, { id: top, name: 'Recipes', parent: null }, { id: sub, name: 'Soups', parent: top }])
  const a = (await call('note:create', { folder: sub })).id
  const b = (await call('note:create')).id
  await call('note:tag', { id: a, tag, on: true })
  const where = async () => { const l = await call('note:list'); return [a, b].map((id) => l.find((n) => n.id === id).folder) }
  assert.deepEqual(await where(), [sub, null])
  assert.deepEqual((await call('note:list')).find((n) => n.id === a).tags, [tag])

  await call('note:folder', { ids: [a, b], folder: other })
  assert.deepEqual(await where(), [other, other])
  await call('note:folder', { ids: [b], folder: null })
  assert.deepEqual(await where(), [other, null])
  await call('note:folder', { ids: [a, b], folder: sub })

  await assert.rejects(call('folder:set', { id: top, parent: sub }), /inside itself/)
  await assert.rejects(call('folder:set', { id: top, parent: top }), /inside itself/)
  await assert.rejects(call('folder:create', { name: '  ' }), /name/)
  await assert.rejects(call('note:folder', { ids: [a], folder: tag }), /gone/)
  await call('folder:set', { id: sub, name: 'Soup' })
  await call('folder:set', { id: other, parent: sub })
  assert.deepEqual((await call('folder:list')).map((f) => [f.name, f.parent]), [['Garden', sub], ['Recipes', null], ['Soup', top]])

  // Its notes and folders move up one.
  await call('note:trash', { id: b })
  await call('folder:delete', { id: sub })
  await call('note:restore', { id: b })
  assert.deepEqual(await where(), [top, top])
  assert.deepEqual((await call('folder:list')).map((f) => [f.name, f.parent]), [['Garden', top], ['Recipes', null]])
  await call('folder:delete', { id: top })
  assert.deepEqual(await where(), [null, null])
  assert.deepEqual((await call('note:list')).find((n) => n.id === a).tags, [tag])
  // An older version deletes the folder as a tag: the note is in none.
  await call('note:folder', { ids: [a], folder: other })
  await call('tag:delete', { id: other })
  assert.deepEqual(await where(), [null, null])
})

test('folders: an import part makes its folders and notes at once', async (t) => {
  const { call } = await setup(t)
  const [top, sub, a, b] = ['a', 'b', 'c', 'd'].map((c) => c.repeat(32))
  await call('note:import', { folders: [{ id: top, name: 'Top', parent: null }, { id: sub, name: 'Sub', parent: top }], notes: [{ id: a, folder: sub, data: write(null, ['One']) }] })
  await call('note:import', { notes: [{ id: b, folder: null, data: write(null, ['Two', 'more']) }] })
  assert.deepEqual(await call('folder:list'), [{ id: sub, name: 'Sub', parent: top }, { id: top, name: 'Top', parent: null }])
  assert.deepEqual((await call('note:list')).map((n) => [n.title, n.folder]).sort(), [['One', sub], ['Two', null]])
  await assert.rejects(call('note:import', { notes: [{ id: 'x', data: '' }] }), /bad id/)
})

test('a note that cannot be read is listed as such, and the others still open', async (t) => {
  const { call } = await setup(t)
  const { id: good } = await call('note:create')
  const nested = (n) => {
    const doc = new Y.Doc()
    doc.transact(() => {
      let at = doc.getXmlFragment('body')
      for (let i = 0; i < n; i++) { const el = new Y.XmlElement('blockquote'); at.insert(0, [el]); at = el }
      at.insert(0, [new Y.XmlText('inside')])
    })
    return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
  }
  await call('note:update', { id: good, data: nested(100) })
  const { id: bad } = await call('note:create')
  await call('note:update', { id: bad, data: nested(20000) })
  const list = await call('note:list')
  assert.equal(list.length, 2)
  assert.equal(list.find((n) => n.id === good).title, 'inside')
  assert.equal(list.find((n) => n.id === bad).broken, true)
  await assert.rejects(call('note:open', { id: bad }), /cannot be shown/)
  assert.equal((await call('note:titles')).length, 2)
  await call('note:backlinks', { id: good })
  await call('note:purge', { id: bad })
  assert.equal((await call('note:list')).length, 1)
})

// Typing that comes in after its note moved to another vault (src/lateEdits.js).
const bodyOf = async (call, id) => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from((await call('note:open', { id })).state, 'base64'))
  return notes._internal.summary(doc).text
}
const until = async (fn) => { for (let i = 0; i < 100; i++) { if (await fn()) return true; await new Promise((resolve) => setTimeout(resolve, 50)) } return false }
// `state` with one more line at the end, as an update.
function addLine (state, line) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  const before = Y.encodeStateVector(doc)
  const el = new Y.XmlElement('paragraph')
  doc.getXmlFragment('body').push([el])
  el.insert(0, [new Y.XmlText(line)])
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64')
}
const mainOf = async (engine) => (await engine.localDb.get('notebook:group')).value.groupId

test('typing that comes in after a note moved is added to it, once', async (t) => {
  const { call, engine } = await setup(t)
  const { id } = await call('note:create')
  await call('note:update', { id, data: write(null, ['Trip', 'one']) })
  const { state } = await call('note:open', { id })
  const { id: vault } = await call('vault:create', { name: 'Work' })
  await call('note:move', { id, vault })
  await call('note:list')
  const main = await mainOf(engine)
  const at = Date.now() - 60000
  await engine.append(main, { type: 'y', note: id, data: addLine(state, 'typed offline'), at, v: 1 })
  assert.equal(await until(async () => { await call('note:list'); return (await bodyOf(call, id)).includes('typed offline') }), true)
  assert.equal(await bodyOf(call, id), 'Trip\none\ntyped offline')
  // Read once more from the start: there is nothing left to add.
  const to = [...engine.bases].find(([gid]) => gid !== main)[1]
  const had = to.local.length
  await engine.localDb.del('late:read:' + main)
  await call('note:list')
  assert.equal(await until(async () => await engine.localDb.get('late:read:' + main)), true)
  assert.equal(to.local.length, had)
  const rows = []
  for await (const e of to.view.createReadStream({ gte: 'y/' + id + '/', lt: 'y/' + id + '0' })) rows.push(e.value.at)
  assert.equal(rows.includes(at), true, 'version history has the time it was typed')
})

test('a note deleted for good stays deleted when typing for it comes in', async (t) => {
  const { call, engine } = await setup(t)
  const { id } = await call('note:create')
  await call('note:update', { id, data: write(null, ['Gone', 'one']) })
  const { state } = await call('note:open', { id })
  await call('note:purge', { id })
  await call('note:list')
  const main = await mainOf(engine)
  await engine.append(main, { type: 'y', note: id, data: addLine(state, 'late'), at: Date.now(), v: 1 })
  const length = engine.bases.get(main).local.length
  await call('note:list')
  assert.equal(await until(async () => Object.values((await engine.localDb.get('late:read:' + main))?.value || {})[0] === length), true)
  assert.deepEqual(await call('note:list'), [])
  assert.deepEqual(await call('note:list', { trash: true }), [])
  assert.equal(engine.bases.get(main).local.length, length)
})

test('a note keeps typing too big for one entry, and says when it is not here', async (t) => {
  const { call } = await setup(t)
  const big = 'x'.repeat(4 * 1024 * 1024)
  const { id } = await call('note:create')
  await call('note:update', { id, data: write(null, ['Big', big]) })
  assert.equal((await bodyOf(call, id)).length, 4 + big.length)
  await call('note:update', { id, data: addLine((await call('note:open', { id })).state, 'after') })
  assert.equal((await bodyOf(call, id)).endsWith('xx\nafter'), true)
  const one = 'a'.repeat(32)
  await call('note:import', { notes: [{ id: one, data: write(null, ['Imported', big]) }] })
  assert.equal((await bodyOf(call, one)).length, 9 + big.length)
  await assert.rejects(call('note:update', { id: 'b'.repeat(32), data: write(null, ['x']) }), /not here any more/)
})
