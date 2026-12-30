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
const own = require('../src/own')
const seeders = require('../src/seeders')
const keyring = require('../src/keyring')
const { linkDevice } = require('./support/linkDevice')
const { generateMnemonic } = require('@peerloom/device-link/identity')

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
    mintAddWriter: own.mintAddWriter,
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

test('the keyring seals with the 12 words and only they open it', () => {
  const words = generateMnemonic()
  const keys = keyring.deriveKeys(words)
  const k = { v: 1, notebook: { groupId: 'A'.repeat(43), groupKey: 'b'.repeat(64), encryptionKey: 'c'.repeat(64), bootstrap: 'd'.repeat(64), since: 5 } }
  const rec = keyring.seal(k, keys, 7)
  assert.equal(rec.seq, 7)
  assert.equal(JSON.stringify(rec).includes('c'.repeat(64)), false, 'the encryption key is not in the clear')
  assert.deepEqual(keyring.open(rec, keys), k)
  assert.equal(keyring.open(rec, keyring.deriveKeys(generateMnemonic())), null, 'other words cannot open it')
  assert.equal(keyring.open({ ...rec, seq: 8 }, keys), null, 'a changed seq breaks the signature')
  assert.deepEqual(keyring.open(keyring.seal({ v: 1, off: true }, keys, 9), keys), { v: 1, off: true })
  assert.throws(() => keyring.deriveKeys('not twelve words'))

  const other = { v: 1, notebook: { ...k.notebook, groupId: 'E'.repeat(43), since: 9 } }
  assert.equal(keyring.shouldWrite(null, k), true)
  assert.equal(keyring.shouldWrite(k, k), false, 'same notebook: nothing to write')
  assert.equal(keyring.shouldWrite(other, k), false, 'a later copy wins over an old device')
  assert.equal(keyring.shouldWrite(k, other), true)
  assert.equal(keyring.shouldWrite({ v: 1, off: true }, other), false, 'off stays off')
  assert.equal(keyring.shouldWrite(k, { v: 1, off: true }), true)
  assert.equal(keyring.shouldWrite({ v: 1, off: true }, { v: 1, off: true }), false)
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

test('with no own device online, the 12 words restore the notes from the seeder; Edit here copies them; off wipes the keyring', { skip: !haveSeeder && 'no ../peerloom-seeder install here', timeout: 300000 }, async (t) => {
  const { createSeeder } = require(SEEDER)
  const testnet = await createTestnet(3)
  const dirs = []
  const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-seed-')); dirs.push(d); return d }
  const seeder = await createSeeder({ dataDir: tmp(), bootstrap: testnet.bootstrap })
  const open = []
  const start = async () => {
    const dir = tmp()
    const d = driver(dir, testnet.bootstrap)
    open.push(d)
    await d.call('init', { dataDir: dir })
    await d.call('device:provisionMnemonic', { mnemonic: null })
    seeders.getSeeding(d.engine).start()
    return d
  }
  const stop = async (d) => {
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
  const stored = async (words) => {
    const keys = keyring.deriveKeys(words)
    const got = await seeders.getSeeding(open[0].engine).ask(hex(seeder.seederKey), { t: 'keyring-get', locator: hex(keys.locator) })
    return got.rec ? keyring.open(got.rec, keys) : null
  }

  // A pairs and writes the keyring, then goes away for good.
  const a = await start()
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Kept on the seeder']) })
  // A vault, backed up too (proposals/2026-12-16-vaults.md §5).
  const { id: work } = await a.call('vault:create', { name: 'Work' })
  const { id: wid } = await a.call('note:create')
  await a.call('note:update', { id: wid, data: write(null, ['Work note on the seeder']) })
  await a.call('vault:open', { vault: 'main' })
  await a.call('note:list')
  const words = a.events.filter((e) => e.event === 'deviceLink:mnemonic').pop().data.mnemonic
  const nbA = await notes.own.notebookId(a.engine)
  await a.call('seeder:pair', { link: seeder.openPairing().link })
  assert.equal(await waitFor(async () => (await stored(words))?.notebook?.groupId === nbA), true, 'the keyring names A\'s notebook')
  const baseA = a.engine.bases.get(nbA)
  assert.equal(await waitFor(async () => {
    const core = seeder.peer.store.get({ key: baseA.local.key })
    await core.ready()
    const ok = core.contiguousLength >= baseA.local.length
    await core.close()
    return ok
  }), true, 'the seeder holds the notebook')
  const vaultA = a.engine.bases.get((await a.call('vault:list')).find((v) => v.id === work).baseId)
  assert.equal(await waitFor(async () => {
    const core = seeder.peer.store.get({ key: vaultA.local.key })
    await core.ready()
    const ok = core.contiguousLength >= vaultA.local.length
    await core.close()
    return ok
  }), true, 'the seeder holds the vault')
  await stop(a)

  // R: a new device with the 12 words and no own device online.
  const r = await start()
  const res = await r.call('device:restore', { words })
  assert.equal(res.fromSeeder, true)
  assert.equal(await waitFor(async () => ((await r.call('note:list')).find((n) => n.id === id) || {}).title === 'Kept on the seeder'), true, 'the note came back from the seeder')
  assert.equal((await r.call('notebook:status')).restored, true)
  assert.equal((await r.call('note:open', { id })).editable, false, 'read-only until let in or copied')
  assert.equal(r.events.filter((e) => e.event === 'deviceLink:mnemonic').pop().data.mnemonic, words, 'the 12 words are now this device\'s')
  assert.equal(await waitFor(async () => { await r.call('note:list'); return (await r.call('vault:list')).some((v) => v.id === work && v.name === 'Work') }), true, 'the vault came back')
  await r.call('vault:open', { vault: work })
  assert.equal(await waitFor(async () => (await r.call('note:list')).some((n) => n.id === wid)), true, 'its note came back')
  await r.call('vault:open', { vault: 'main' })

  // Edit here: a new notebook R can write, and the keyring follows it.
  const { groupId: nbR } = await r.call('restore:editHere')
  assert.notEqual(nbR, nbA)
  assert.equal((await r.call('notebook:status')).restored, false)
  const opened = await r.call('note:open', { id })
  assert.equal(opened.editable, true)
  await r.call('note:update', { id, data: write(opened.state, ['Kept on the seeder', 'edited after the restore']) })
  assert.match((await r.call('note:list')).find((n) => n.id === id).snippet, /edited after the restore/)
  assert.equal(await waitFor(async () => (await stored(words))?.notebook?.groupId === nbR), true, 'the keyring names the copy')
  // The vault was copied too, and can be written here.
  await r.call('note:list')
  await r.call('vault:open', { vault: work })
  const w = await r.call('note:open', { id: wid })
  assert.equal(w.editable, true)
  await r.call('note:update', { id: wid, data: write(w.state, ['Work note on the seeder', 'and edited']) })
  assert.match((await r.call('note:list')).find((n) => n.id === wid).snippet, /and edited/)
  await r.call('vault:open', { vault: 'main' })

  // Q restores while R is online, and nobody taps Allow there. It holds the key
  // from the keyring, so R lets it write (src/own.js), in the vault too.
  const q = await start()
  assert.equal((await q.call('device:restore', { words })).fromSeeder, true)
  assert.equal(await waitFor(async () => { await q.call('note:list'); return (await q.call('note:open', { id })).editable }), true, 'let in by R')
  assert.equal(await waitFor(async () => { await q.call('note:list'); await q.call('vault:open', { vault: work }); return (await q.call('note:open', { id: wid })).editable }), true, 'let into the vault')

  // Turning it off (as removing a device does) wipes the keys on the seeder.
  await notes.own.append({ engine: r.engine, localDb: r.engine.localDb, bases: r.engine.bases, append: r.engine.append }, { type: 'keyring', off: true })
  await seeders.pokeKeyring(r.engine)
  assert.equal(await waitFor(async () => (await stored(words))?.off === true), true, 'the keyring is off')
})

test('while a linked device adds its notes, the keyring of the 12 words stays the other device\'s', { skip: !haveSeeder && 'no ../peerloom-seeder install here', timeout: 180000 }, async (t) => {
  const { createSeeder } = require(SEEDER)
  const move = require('../src/move')
  const testnet = await createTestnet(3)
  const dirs = [0, 1, 2].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-bring-')))
  const seeder = await createSeeder({ dataDir: dirs[2], bootstrap: testnet.bootstrap })
  const vaultRows = move.vaultRows
  const ds = []
  t.after(async () => {
    move.vaultRows = vaultRows
    for (const d of ds) { await seeders.getSeeding(d.engine).close().catch(() => {}); await d.engine.close().catch(() => {}) }
    await seeder.close().catch(() => {})
    await testnet.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  for (const [i, text] of [[0, 'On A'], [1, 'On B']]) {
    const d = driver(dirs[i], testnet.bootstrap)
    ds.push(d)
    await d.call('init', { dataDir: dirs[i] })
    await d.call('device:provisionMnemonic', { mnemonic: null })
    seeders.getSeeding(d.engine).start()
    const { id } = await d.call('note:create')
    await d.call('note:update', { id, data: write(null, [text]) })
    await d.call('seeder:pair', { link: seeder.openPairing().link })
  }
  const [a, b0] = ds
  const words = a.events.filter((e) => e.event === 'deviceLink:mnemonic').pop().data.mnemonic
  const keys = keyring.deriveKeys(words)
  const named = async () => {
    const got = await seeders.getSeeding(a.engine).ask(hex(seeder.seederKey), { t: 'keyring-get', locator: hex(keys.locator) })
    return got.rec ? keyring.open(got.rec, keys)?.notebook?.groupId : null
  }
  const nbA = await notes.own.notebookId(a.engine)
  assert.equal(await waitFor(async () => (await named()) === nbA), true)
  // B has A's words now, and cannot add its notes yet.
  move.vaultRows = () => { throw new Error('not yet') }
  await linkDevice(a, b0, { bring: true })
  // Started again meanwhile.
  await seeders.getSeeding(b0.engine).close()
  await b0.engine.close()
  const b = driver(dirs[1], testnet.bootstrap)
  ds[1] = b
  await b.call('init', { dataDir: dirs[1] })
  await b.call('device:provisionMnemonic', { mnemonic: words })
  seeders.getSeeding(b.engine).start()
  assert.equal((await b.call('notebook:status')).bringing, true)
  await seeders.pokeKeyring(b.engine)
  assert.equal(await named(), nbA)
  move.vaultRows = vaultRows
  assert.equal(await waitFor(async () => { await b.call('note:list'); return !(await b.call('notebook:status')).bringing }), true)
  await seeders.pokeKeyring(b.engine)
  assert.equal(await named(), nbA)
  assert.equal(await waitFor(async () => (await a.call('note:list')).length === 2), true)
})
