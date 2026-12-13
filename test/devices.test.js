// Linking a second device (wire protocol §7): two real engines on a local
// Hyperswarm testnet. The new device gets the recovery phrase and the
// notebook, sees the first device's notes and can write to them.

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
const { applyNotebookOp } = require('../src/notebookWire')
const notes = require('../src/notes')
const devices = require('../src/devices')

function driver (dir, bootstrap) {
  const responses = []
  const events = []
  const read = new EventEmitter()
  const engine = createGroupEngine({
    appId: 'pearnote',
    corestore: new Corestore(dir),
    createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap }),
    applyOps: applyNotebookOp,
    methods: { ...notes, ...devices.methods },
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

const waitFor = async (fn, ms = 30000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await new Promise((r) => setTimeout(r, 200)) }
  return false
}

test('a second device links, gets the phrase and the notes, and can write', { timeout: 120000 }, async (t) => {
  const testnet = await createTestnet(3)
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-dev-')))
  const a = driver(dirs[0], testnet.bootstrap)
  const b = driver(dirs[1], testnet.bootstrap)
  t.after(async () => {
    await a.engine.close().catch(() => {})
    await b.engine.close().catch(() => {})
    await testnet.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  await a.call('init', { dataDir: dirs[0] })
  await b.call('init', { dataDir: dirs[1] })
  await a.call('device:provisionMnemonic', { mnemonic: null })
  await b.call('device:provisionMnemonic', { mnemonic: null })

  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['From A', 'first line']) })
  // B opened the app once, so it has its own empty notebook.
  assert.equal((await b.call('note:list')).length, 0)

  const wordsA = (await a.call('device:phrase')).words
  assert.equal(wordsA.length >= 12, true)
  const { url } = await a.call('device:startPairing')
  assert.equal(url.startsWith('pearnote://pair?'), true)
  await b.call('device:consumePairLink', { url })

  assert.deepEqual((await b.call('device:phrase')).words, wordsA)
  assert.equal(b.events.some((e) => e.event === 'deviceLink:mnemonic'), true)
  assert.equal(await waitFor(async () => (await b.call('note:list')).some((n) => n.title === 'From A')), true)

  const { state } = await b.call('note:open', { id })
  assert.equal(await waitFor(async () => {
    await b.call('note:update', { id, data: write(state, ['From A', 'first line', 'added on B']) })
    return true
  }), true)
  assert.equal(await waitFor(async () => (await a.call('note:list'))[0].snippet.includes('added on B')), true)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 2), true)
})

test('a device that has notes cannot be linked', { timeout: 60000 }, async (t) => {
  const testnet = await createTestnet(3)
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-dev-'))
  const b = driver(dir, testnet.bootstrap)
  t.after(async () => { await b.engine.close().catch(() => {}); await testnet.destroy(); fs.rmSync(dir, { recursive: true, force: true }) })
  await b.call('init', { dataDir: dir })
  await b.call('device:provisionMnemonic', { mnemonic: null })
  await b.call('note:create')
  const url = 'pearnote://pair?topic=' + 'a'.repeat(64) + '&handshake=' + 'b'.repeat(64) + '&identity=' + 'c'.repeat(64) + '&expires=' + (Date.now() + 60000)
  await assert.rejects(b.call('device:consumePairLink', { url }), /already has notes/)
})
