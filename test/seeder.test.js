// Opt-in PeerLoom Seeder (wire protocol §10, src/seeders.js), with the real
// seeder from ../peerloom-seeder over a local DHT testnet: pairing lists the
// seeder in the notebook and backs it up, a shared note's base and its
// picture core follow, an editor catches up from the seeder alone, and moving
// a note or stopping the seeder asks for drops 7 days out.

const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const Y = require('yjs')
const b4a = require('b4a')
const Corestore = require('corestore')
const Hyperswarm = require('hyperswarm')
const createTestnet = require('@hyperswarm/testnet')
const { createGroupEngine } = require('@peerloom/core/engine')
const noteWire = require('../src/noteWire')
const notebookWire = require('../src/notebookWire')
const notes = require('../src/notes')
const devices = require('../src/devices')
const pictures = require('../src/pictures')
const share = require('../src/share')
const seeders = require('../src/seeders')

const SEEDER = path.join(__dirname, '..', '..', 'peerloom-seeder', 'src', 'seeder.js')
const haveSeeder = fs.existsSync(SEEDER) && fs.existsSync(path.join(__dirname, '..', '..', 'peerloom-seeder', 'node_modules', 'blind-peer'))
const hex = (b) => b4a.toString(b, 'hex')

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
    methods: { ...notes, ...devices.methods, ...pictures.methods, ...share.methods, ...seeders.methods },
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

const waitFor = async (fn, ms = 60000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await new Promise((r) => setTimeout(r, 200)) }
  return false
}

test('seeder rows: the notebook takes on and off, a note base only from a writer', () => {
  const K = 'a'.repeat(64)
  assert.equal(notebookWire.notebookDecision({ type: 'seeder', seederKey: K, on: true, v: 1 }), 'accept')
  assert.equal(notebookWire.notebookDecision({ type: 'seeder', seederKey: K, on: false, v: 1 }), 'accept')
  assert.equal(notebookWire.notebookDecision({ type: 'seeder', seederKey: 'xyz', on: true, v: 1 }), 'skip')
  assert.equal(notebookWire.notebookDecision({ type: 'seeder', seederKey: K, v: 1 }), 'skip')
  assert.deepEqual(noteWire.seederOp(K, true), { type: 'seeder', seederKey: K, on: true, v: 1 })
})

test('a seeder backs up the notebook, a shared note and its pictures; an editor catches up from it alone', { skip: !haveSeeder && 'no ../peerloom-seeder install here', timeout: 300000 }, async (t) => {
  const { createSeeder } = require(SEEDER)
  const testnet = await createTestnet(3)
  const dirs = []
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-seed-')); dirs.push(d); return d }
  const seeder = await createSeeder({ dataDir: tmp(), bootstrap: testnet.bootstrap })
  const open = []
  const phrases = new Map() // dir -> the phrase the shell would keep
  const start = async (dir) => {
    const d = driver(dir, testnet.bootstrap)
    d.dir = dir
    open.push(d)
    await d.call('init', { dataDir: dir })
    await d.call('device:provisionMnemonic', { mnemonic: phrases.get(dir) || null })
    seeders.getSeeding(d.engine).start()
    return d
  }
  const stop = async (d) => {
    const m = d.events.filter((e) => e.event === 'deviceLink:mnemonic').pop()
    if (m) phrases.set(d.dir, m.data.mnemonic)
    await seeders.getSeeding(d.engine).close().catch(() => {})
    await d.engine.close().catch(() => {})
    open.splice(open.indexOf(d), 1)
  }
  t.after(async () => {
    for (const d of [...open]) await stop(d)
    await seeder.close().catch(() => {})
    await testnet.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  const held = async (key, length) => {
    const core = seeder.peer.store.get({ key })
    await core.ready()
    const ok = core.contiguousLength >= length
    await core.close()
    return ok
  }

  const aDir = tmp()
  let a = await start(aDir)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Trip', 'from A']) })
  const nbKey = hex(a.engine.bases.get(await notes.own.notebookId(a.engine)).key)

  const { seederKey } = await a.call('seeder:pair', { link: seeder.openPairing().link })
  assert.equal(seederKey, hex(seeder.seederKey))
  assert.deepEqual((await a.call('seeder:list')).map((s) => [s.seederKey, s.paired, s.inUse]), [[seederKey, true, true]])
  assert.equal(await waitFor(() => seeder.allowedSpaces().includes(nbKey)), true, 'the seeder allows the notebook')

  // Shared: the note base lists A's seeder and goes to it with its picture core.
  const { baseId } = await a.call('note:share', { id })
  const pic = await a.call('picture:add', { base64: Buffer.from('a picture for the seeder').toString('base64'), note: id })
  await a.call('note:list')
  const nb = a.engine.bases.get(baseId)
  const noteKey = hex(nb.key)
  assert.equal(await waitFor(async () => !!(await nb.view.get('seeder/' + seederKey))), true, 'the note base lists the seeder')
  assert.equal(await waitFor(() => seeder.allowedSpaces().includes(noteKey)), true, 'the seeder allows the note base')
  const picCore = (await pictures.coresOf({ engine: a.engine }, baseId))[0]
  assert.ok(picCore, 'a picture core under the note base')
  assert.equal(pictures.parseRef(pic.src).key, hex(picCore.key))
  assert.equal(await waitFor(() => held(picCore.key, picCore.length)), true, 'the seeder holds the picture core')

  // B joins as an editor, then goes away. A edits; the seeder takes it; A
  // goes away; B comes back and reads the edit from the seeder alone.
  const bDir = tmp()
  let b = await start(bDir)
  const inv = await a.call('note:invite', { id, role: 'editor' })
  await b.call('note:join', { url: inv.url })
  assert.equal(await waitFor(async () => ((await b.call('note:list')).find((n) => n.id === id) || {}).title === 'Trip'), true)
  await stop(b)

  const state = (await a.call('note:open', { id })).state
  await a.call('note:update', { id, data: write(state, ['Trip', 'from A', 'while B was away']) })
  await a.call('note:list')
  await nb.update()
  assert.equal(await waitFor(() => held(nb.local.key, nb.local.length)), true, 'the seeder holds the new edit')
  await stop(a)

  b = await start(bDir)
  assert.equal(await waitFor(async () => ((await b.call('note:list')).find((n) => n.id === id) || {}).snippet?.includes('while B was away')), true, 'B caught up from the seeder')
  await stop(b)

  // A is back: stopping sharing moves the note, and the old base is dropped
  // 7 days out; Stop using drops the rest.
  a = await start(aDir)
  await waitFor(async () => !!a.engine.bases.get(baseId))
  await a.call('note:stopSharing', { id })
  assert.equal(await waitFor(async () => ((await seeder.drops()).find((x) => x.space === noteKey)?.due || 0) > Date.now() + 6 * 86400000, 20000), true, 'the moved note base is dropped later')
  const r = await a.call('seeder:stop', { seederKey })
  assert.equal(r.stopped, true)
  assert.equal(await waitFor(async () => ((await seeder.drops()).find((x) => x.space === nbKey)?.due || 0) > Date.now() + 6 * 86400000, 20000), true, 'the notebook is dropped later')
  assert.deepEqual(await a.call('seeder:list'), [])
})
