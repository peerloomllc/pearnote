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
const pictures = require('../src/pictures')
const own = require('../src/own')
const { linkDevice } = require('./support/linkDevice')

// `flags.old`: this device runs 1.0.0, which skips the ops added since.
const NEWER = ['vault', 'filed', 'settings', 'word']
function driver (dir, bootstrap, flags = {}) {
  const responses = []
  const events = []
  const read = new EventEmitter()
  const engine = createGroupEngine({
    appId: 'pearnote',
    corestore: new Corestore(dir),
    createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap }),
    applyOps: (op, ctx) => flags.old && NEWER.includes(op && op.type) ? undefined : applyNotebookOp(op, ctx),
    mintAddWriter: own.mintAddWriter,
    methods: { ...notes, ...devices.methods, ...pictures.methods },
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

function picturesIn (state) {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  return pictures.images(doc)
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
  await linkDevice(a, b, { url })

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

  // A name set on one device reaches the other (proposals/2026-12-14-profiles.md).
  await b.call('profile:set', { name: 'Sam' })
  assert.equal(await waitFor(async () => { await a.call('note:list'); return (await a.call('profile:get')).name === 'Sam' }), true)

  // A vault made on one device reaches the other, which can write in it
  // (proposals/2026-12-16-vaults.md).
  const { id: work } = await a.call('vault:create', { name: 'Work' })
  const { id: w1 } = await a.call('note:create')
  await a.call('note:update', { id: w1, data: write(null, ['Work note']) })
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await b.call('vault:list')).some((v) => v.id === work && v.name === 'Work') }), true)
  await b.call('vault:open', { vault: work })
  assert.equal(await waitFor(async () => (await b.call('note:list')).some((n) => n.title === 'Work note')), true)
  const { id: w2 } = await b.call('note:create')
  await b.call('note:update', { id: w2, data: write(null, ['Written on B']) })
  assert.equal(await waitFor(async () => (await a.call('note:list')).some((n) => n.title === 'Written on B')), true)
  assert.equal((await b.call('vault:list')).find((v) => v.current).id, work)
  await b.call('vault:open', { vault: 'main' })
  assert.equal((await b.call('note:list')).some((n) => n.title === 'Written on B'), false)
})

test('a device that updates gets the vaults, names and words its old version skipped', { timeout: 120000 }, async (t) => {
  const testnet = await createTestnet(3)
  const dirs = [0, 1].map(() => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-dev-')))
  const flags = { old: true }
  const a = driver(dirs[0], testnet.bootstrap)
  let b = driver(dirs[1], testnet.bootstrap, flags)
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
  await b.call('note:list')
  await link(a, b)

  const { id: work } = await a.call('vault:create', { name: 'Work' })
  const { id: w1 } = await a.call('note:create')
  await a.call('note:update', { id: w1, data: write(null, ['Work note']) })
  const { id: gone } = await a.call('vault:create', { name: 'Gone' })
  await a.call('vault:delete', { vault: gone })
  await a.call('vault:open', { vault: 'main' })
  await a.call('vault:set', { vault: 'main', name: 'Home' })
  await a.call('word:set', { word: 'umbrel', all: true })
  await a.call('word:set', { word: 'typo', all: true })
  await a.call('word:set', { word: 'typo', all: true, on: false })
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Last']) })
  assert.equal(await waitFor(async () => (await b.call('note:list')).some((n) => n.title === 'Last')), true)
  assert.deepEqual((await b.call('vault:list')).map((v) => v.name), ['Notes'])

  // 1.0.0 did not have the check, so it left no mark.
  const nb = [...b.engine.bases.keys()]
  for (const g of nb) await b.engine.localDb.del('skipped:checked:' + g)
  await b.engine.close()
  flags.old = false
  b = driver(dirs[1], testnet.bootstrap, flags)
  await b.call('init', { dataDir: dirs[1] })
  const names = async (d) => { await d.call('note:list'); return (await d.call('vault:list')).map((v) => v.name).join() }
  assert.equal(await waitFor(async () => (await names(b)) === 'Home,Work'), true)
  await b.call('vault:open', { vault: work })
  assert.equal(await waitFor(async () => (await b.call('note:list')).some((n) => n.title === 'Work note')), true)
  assert.deepEqual((await b.call('word:list', {})).all, ['umbrel'])
  // Called "Vault" until its name has synced.
  assert.equal(await waitFor(async () => (await b.call('vault:trash')).map((v) => v.name).join() === 'Gone'), true)

  // What B writes there reaches A, and A is unchanged.
  const { id: w2 } = await b.call('note:create')
  await b.call('note:update', { id: w2, data: write(null, ['From B']) })
  await a.call('vault:open', { vault: work })
  assert.equal(await waitFor(async () => (await a.call('note:list')).some((n) => n.title === 'From B')), true)
  assert.equal(await names(a), 'Home,Work')
  assert.deepEqual((await a.call('word:list', {})).all, ['umbrel'])
})

const titles = async (d, args) => (await d.call('note:list', args)).map((n) => n.title).sort()
const make = async (d, ...lines) => { const { id } = await d.call('note:create'); await d.call('note:update', { id, data: write(null, lines) }); return id }
const brought = (d) => waitFor(async () => { await d.call('note:list'); return !(await status(d)).bringing }, 60000)

test('linking a device that has notes adds them to the other device', { timeout: 120000 }, async (t) => {
  const [a, b] = await linkedPair(t, 2)
  await make(a, 'From A')
  await a.call('word:set', { word: 'pearloom' })
  const plain = await make(b, 'From B', 'with a line')
  const pinned = await make(b, 'Pinned')
  await b.call('note:pin', { id: pinned, on: true })
  const { id: tag } = await b.call('tag:create', { name: 'Home' })
  await b.call('note:tag', { id: plain, tag, on: true })
  const { id: folder } = await b.call('folder:create', { name: 'Recipes' })
  await b.call('note:folder', { ids: [pinned], folder })
  await b.call('note:trash', { id: await make(b, 'Trashed') })
  await b.call('word:set', { word: 'umami' })
  const pic = await b.call('picture:add', { base64: Buffer.from('a picture').toString('base64'), note: plain })
  await b.call('note:update', { id: plain, data: addPicture((await b.call('note:open', { id: plain })).state, pic) })
  const { id: work } = await b.call('vault:create', { name: 'Work' })
  await make(b, 'In Work')
  await b.call('vault:open', { vault: 'main' })

  assert.deepEqual(await b.call('notebook:toBring'), { notes: 3, trash: 1, why: null })
  const { url } = await a.call('device:startPairing')
  await assert.rejects(b.call('device:consumePairLink', { url }), /already has notes/)
  await linkDevice(a, b, { url, bring: true })
  assert.equal(await brought(b), true)

  const all = ['From A', 'From B', 'Pinned']
  for (const [name, d] of [['A', a], ['B', b]]) {
    assert.equal(await waitFor(async () => (await titles(d)).join() === all.join()), true, name + ' has every note')
    const list = await d.call('note:list')
    assert.equal(list.find((n) => n.id === pinned).pinned, true)
    assert.equal(list.find((n) => n.id === pinned).folder, folder)
    assert.deepEqual(list.find((n) => n.id === plain).tags, [tag])
    assert.deepEqual(await titles(d, { trash: true }), ['Trashed'])
    assert.deepEqual((await d.call('word:list')).vault.sort(), ['pearloom', 'umami'])
    const { src, hash } = picturesIn((await d.call('note:open', { id: plain })).state)[0]
    assert.equal(await waitFor(async () => Buffer.from((await d.call('picture:get', { src, hash })).base64, 'base64').toString() === 'a picture'), true, name + ' has the picture')
    await d.call('vault:open', { vault: work })
    assert.equal(await waitFor(async () => (await titles(d)).join() === 'In Work'), true, name + ' has the vault')
    await d.call('vault:open', { vault: 'main' })
  }
  assert.equal((await status(a)).groupId, (await status(b)).groupId)
  // Both write on in it, and it is a linked device now.
  await b.call('note:update', { id: plain, data: write((await b.call('note:open', { id: plain })).state, ['Changed on B']) })
  assert.equal(await waitFor(async () => (await titles(a)).includes('Changed on B')), true)
  assert.equal((await b.call('notebook:toBring')).why, 'linked')
  await assert.rejects(b.call('device:consumePairLink', { url, bring: true }), /already linked/)
})

test('notes written, changed or deleted while they are being added come out right', { timeout: 120000 }, async (t) => {
  const [a, b] = await linkedPair(t, 2)
  await make(a, 'From A')
  const kept = await make(b, 'Kept'), gone = await make(b, 'Gone')
  await linkDevice(a, b, { bring: true })
  await make(b, 'Late')
  await b.call('note:update', { id: kept, data: write((await b.call('note:open', { id: kept })).state, ['Kept and changed']) })
  await b.call('note:pin', { id: kept, on: true })
  await b.call('note:purge', { id: gone })
  assert.equal((await b.call('notebook:toBring')).why, 'pending')
  assert.equal(await brought(b), true)
  for (const d of [a, b]) {
    assert.equal(await waitFor(async () => (await titles(d)).join() === 'From A,Kept and changed,Late'), true)
    assert.equal((await d.call('note:list')).find((n) => n.id === kept).pinned, true)
  }
})

test('adding the notes goes on after the app was closed halfway, without doubles', { timeout: 120000 }, async (t) => {
  const pictures = require('../src/pictures')
  const ds = await linkedPair(t, 2)
  const [a, b] = ds
  await make(a, 'From A')
  for (let i = 0; i < 60; i++) await make(b, 'Note ' + String(i).padStart(2, '0'))
  // Closed when the first notes are in: it gets no further than 30.
  const rehome = pictures.rehome
  t.after(() => { pictures.rehome = rehome })
  let n = 0
  pictures.rehome = (...args) => { if (++n > 30) throw new Error('not yet'); return rehome(...args) }
  await linkDevice(a, b, { bring: true })
  assert.equal(await waitFor(async () => (await a.call('note:list')).length > 5), true)
  await b.engine.close()
  pictures.rehome = rehome
  assert.equal((await a.call('note:list')).length < 61, true)
  // Its own notebook is slow to open: nothing is given up.
  const b2 = await ds.again(1)
  const own = (await status(b2)).groupId
  const base = b2.engine.bases.get(own)
  b2.engine.bases.delete(own)
  await b2.call('note:list').catch(() => {})
  await new Promise((resolve) => setTimeout(resolve, 2500))
  assert.equal((await b2.engine.localDb.get('bring:now'))?.value.from, own)
  b2.engine.bases.set(own, base)
  assert.equal((await b2.call('note:list')).length >= 60, true)
  assert.equal(await brought(b2), true)
  assert.equal(await waitFor(async () => (await a.call('note:list')).length === 61), true)
  assert.equal(new Set(await titles(a)).size, 61)
})

test('the other device goes offline while the notes are being added', { timeout: 120000 }, async (t) => {
  const pictures = require('../src/pictures')
  const ds = await linkedPair(t, 2)
  const [a, b] = ds
  await make(a, 'From A')
  for (let i = 0; i < 30; i++) await make(b, 'Note ' + String(i).padStart(2, '0'))
  const rehome = pictures.rehome
  t.after(() => { pictures.rehome = rehome })
  let n = 0
  pictures.rehome = (...args) => { if (++n > 26) throw new Error('not yet'); return rehome(...args) }
  await linkDevice(a, b, { bring: true })
  assert.equal(await waitFor(async () => (await a.call('note:list')).length > 5), true)
  // Not all of them: no more can be added until rehome works again.
  assert.equal((await a.call('note:list')).length < 31, true)
  await a.engine.close()
  pictures.rehome = rehome
  assert.equal(await brought(b), true)
  assert.equal((await b.call('note:list')).length, 31)
  const a2 = await ds.again(0)
  assert.equal(await waitFor(async () => (await titles(a2)).join() === (await titles(b)).join()), true)
})

test('another device is removed, or this one is, before its notes are added', { timeout: 120000 }, async (t) => {
  const move = require('../src/move')
  const [a, b, c] = await linkedPair(t, 3)
  await make(a, 'From A')
  await link(a, c)
  await make(b, 'From B')
  // B cannot add anything yet.
  const vaultRows = move.vaultRows
  const { url } = await a.call('device:startPairing')
  const wait = () => { throw new Error('not yet') }
  t.after(() => { move.vaultRows = vaultRows })
  move.vaultRows = wait
  await linkDevice(a, b, { url, bring: true })
  const others = async () => (await a.call('device:list')).filter((d) => !d.self)
  assert.equal(await waitFor(async () => (await others()).length === 2), true)
  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  move.vaultRows = vaultRows
  const removing = a.call('device:remove', { writerKey: cSelf })
  await removing
  assert.equal(await brought(b), true)
  assert.equal((await status(b)).groupId, (await status(a)).groupId, 'B is in the notebook A moved to')
  for (const d of [a, b]) assert.equal(await waitFor(async () => (await titles(d)).join() === 'From A,From B'), true)
})

test('a device removed again before its notes are added keeps its own notebook', { timeout: 120000 }, async (t) => {
  const pictures = require('../src/pictures')
  const [a, b] = await linkedPair(t, 2)
  await make(a, 'From A')
  await make(b, 'From B')
  const mine = (await status(b)).groupId
  // Adding B's notes fails until B has been removed.
  const images = pictures.images
  t.after(() => { pictures.images = images })
  pictures.images = () => { throw new Error('not yet') }
  await linkDevice(a, b, { bring: true })
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 2), true)
  await a.call('device:remove', { writerKey: (await a.call('device:list')).find((d) => !d.self).writerKey })
  // Only once B has heard of its removal: before that, the adding could still
  // be done. Not with brought(), listing the notes needs pictures.images too.
  assert.equal(await waitFor(async () => !(await status(b)).bringing, 60000), true)
  pictures.images = images
  assert.equal((await status(b)).groupId, mine)
  assert.deepEqual(await titles(b), ['From B'])
  await make(b, 'Still works')
  assert.deepEqual(await titles(b), ['From B', 'Still works'])
})

test('a removed device with notes only in the trash can be linked again once the trash may go', { timeout: 120000 }, async (t) => {
  const [a, b] = await linkedPair(t, 2)
  const id = await make(a, 'Old')
  await a.call('note:trash', { id })
  await link(a, b)
  assert.equal(await waitFor(async () => (await b.call('note:list', { trash: true })).length === 1), true)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 2), true)
  await a.call('device:remove', { writerKey: (await a.call('device:list')).find((d) => !d.self).writerKey })
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).removed === true }, 60000), true)
  await b.call('note:list')
  assert.equal((await status(b)).removed, true, 'still removed the next time')
  assert.deepEqual(await b.call('notebook:toBring'), { notes: 0, trash: 1, why: 'trash' })
  const { url } = await a.call('device:startPairing')
  await assert.rejects(b.call('device:consumePairLink', { url, bring: true }), /in its Trash/)
  await linkDevice(a, b, { url, bring: true, dropTrash: true })
  assert.equal((await status(b)).groupId, (await status(a)).groupId)
  await make(a, 'New')
  assert.equal(await waitFor(async () => (await titles(b)).includes('New')), true)
  assert.equal((await status(b)).removed, false, 'linked again, so not removed any more')
  assert.equal((await b.call('notebook:toBring')).why, 'linked')
})

test('restoring needs a device without notes, and asks before its trash goes', { timeout: 60000 }, async (t) => {
  const [a, b] = await linkedPair(t, 2)
  const words = (await a.call('device:phrase')).words.join(' ')
  const { id: vault } = await b.call('vault:create', { name: 'Work' })
  const id = await make(b, 'Mine')
  await b.call('vault:open', { vault: 'main' })
  await assert.rejects(b.call('device:restore', { words }), /already has notes in the vault "Work"/)
  await b.call('vault:open', { vault })
  await b.call('note:trash', { id })
  assert.deepEqual(await b.call('device:restore', { words }), { ok: false, trash: true })
  assert.equal((await b.call('note:list', { trash: true })).length, 1)
})

async function linkedPair (t, n) {
  const testnet = await createTestnet(3)
  const dirs = []
  const ds = []
  for (let i = 0; i < n; i++) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-dev-'))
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
  // The app opened again on a device that was closed.
  ds.again = async (i) => {
    const d = driver(dirs[i], testnet.bootstrap)
    await d.call('init', { dataDir: dirs[i] })
    await d.call('device:provisionMnemonic', { mnemonic: ds[i].events.filter((e) => e.event === 'deviceLink:mnemonic').pop().data.mnemonic })
    ds[i] = d
    return d
  }
  return ds
}

async function link (a, b) {
  await linkDevice(a, b)
}

const status = (d) => d.call('notebook:status')

test('removing a device moves the notebook; the others follow, the removed one does not', { timeout: 240000 }, async (t) => {
  const [a, b, c] = await linkedPair(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Shared', 'one']) })
  await a.call('note:pin', { id, on: true })
  await link(a, b)
  await link(a, c)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 3, 60000), true)
  assert.equal(await waitFor(async () => (await c.call('note:list')).length === 1, 60000), true)
  const before = (await status(a)).groupId
  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  // B is open on the old notebook and writes before it has followed.
  const { state } = await b.call('note:open', { id })
  await a.call('device:remove', { writerKey: cSelf })
  await b.call('note:update', { id, data: write(state, ['Shared', 'one', 'from B before following']) })
  const after = (await status(a)).groupId
  assert.notEqual(after, before)
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).groupId === after }, 90000), true)
  assert.equal(await waitFor(async () => (await a.call('note:list'))[0]?.snippet.includes('from B before following'), 60000), true)
  assert.equal((await a.call('note:list'))[0].pinned, true)
  assert.equal(await waitFor(async () => { await c.call('note:list'); return (await status(c)).removed === true }, 60000), true)
  assert.equal((await status(c)).groupId, before)
})

// Folders (proposals/2026-12-28-folders.md).
test('folders: two devices move one note at once and agree; removing a device keeps them', { timeout: 240000 }, async (t) => {
  const [a, b, c] = await linkedPair(t, 3)
  const top = (await a.call('folder:create', { name: 'Recipes' })).id
  const sub = (await a.call('folder:create', { name: 'Soups', parent: top })).id
  const other = (await a.call('folder:create', { name: 'Garden' })).id
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Leek']) })
  await link(a, b)
  await link(a, c)
  assert.equal(await waitFor(async () => (await b.call('folder:list')).length === 3, 60000), true)
  await Promise.all([a.call('note:folder', { ids: [id], folder: sub }), b.call('note:folder', { ids: [id], folder: other })])
  const where = async (d) => (await d.call('note:list')).find((n) => n.id === id)?.folder
  assert.equal(await waitFor(async () => { const [x, y] = [await where(a), await where(b)]; return !!x && x === y }, 60000), true)
  await b.call('note:folder', { ids: [id], folder: sub })
  assert.equal(await waitFor(async () => (await where(a)) === sub, 60000), true)

  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 3, 60000), true)
  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  await a.call('device:remove', { writerKey: cSelf })
  const after = (await status(a)).groupId
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).groupId === after }, 90000), true)
  const want = [['Garden', null], ['Recipes', null], ['Soups', top]]
  for (const d of [a, b]) {
    assert.deepEqual((await d.call('folder:list')).map((f) => [f.name, f.parent]), want)
    assert.equal(await waitFor(async () => (await where(d)) === sub, 60000), true)
  }
})

// Vaults (proposals/2026-12-16-vaults.md §5): each vault moves to new keys
// with the notebook; the removed device keeps only the old ones, and what a
// staying device wrote to the old vault before following is carried over.
test('removing a device moves every vault too', { timeout: 300000 }, async (t) => {
  const [a, b, c] = await linkedPair(t, 3)
  const { id: work } = await a.call('vault:create', { name: 'Work' })
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Budget', 'one']) })
  // Spelling words (proposals/2026-12-18-spelling-dictionaries.md).
  await a.call('word:set', { word: 'workword' })
  await a.call('word:set', { word: 'everyword', all: true })
  await a.call('word:set', { word: 'noteword', note: id })
  await link(a, b)
  await link(a, c)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 3, 60000), true)
  for (const d of [b, c]) {
    assert.equal(await waitFor(async () => { await d.call('note:list'); return (await d.call('vault:list')).some((v) => v.id === work && v.name === 'Work') }, 90000), true)
    await d.call('vault:open', { vault: work })
    assert.equal(await waitFor(async () => (await d.call('note:list')).some((n) => n.title === 'Budget'), 90000), true)
  }
  const oldBase = (await a.call('vault:list')).find((v) => v.id === work).baseId
  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  const { state } = await b.call('note:open', { id })
  await a.call('device:remove', { writerKey: cSelf })
  await b.call('note:update', { id, data: write(state, ['Budget', 'one', 'from B before following']) })
  await b.call('word:set', { word: 'lateword', id })

  const newBase = (await a.call('vault:list')).find((v) => v.id === work).baseId
  assert.notEqual(newBase, oldBase)
  assert.equal((await a.call('vault:list')).find((v) => v.id === work).name, 'Work')
  const after = (await status(a)).groupId
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).groupId === after }, 90000), true)
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await b.call('vault:list')).find((v) => v.id === work).baseId === newBase }, 90000), true)
  assert.equal(await waitFor(async () => (await a.call('note:list')).find((n) => n.id === id)?.snippet.includes('from B before following'), 90000), true)
  for (const d of [a, b]) {
    assert.equal(await waitFor(async () => { const w = await d.call('word:list', { id }); return [w.vault, w.all, w.note].join('|') === 'lateword,workword|everyword|noteword' }, 90000), true)
  }
  const { id: later } = await b.call('note:create')
  await b.call('note:update', { id: later, data: write(null, ['After the move']) })
  assert.equal(await waitFor(async () => (await a.call('note:list')).some((n) => n.title === 'After the move'), 90000), true)

  assert.equal(await waitFor(async () => { await c.call('note:list'); return (await status(c)).removed === true }, 60000), true)
  assert.equal((await c.call('vault:list')).find((v) => v.id === work).baseId, oldBase)
})

// A 1.0.0 build that removes a device moves only the notebook; the vault
// rows are lost from the new one. The next new build to follow moves them.
test('a vault lost in an old build\'s move is moved again by a device that follows', { timeout: 300000 }, async (t) => {
  const move = require('../src/move')
  const [a, b, c] = await linkedPair(t, 3)
  const { id: work } = await b.call('vault:create', { name: 'Work' })
  const { id } = await b.call('note:create')
  await b.call('note:update', { id, data: write(null, ['Kept', 'in Work']) })
  await link(b, a)
  await link(b, c)
  assert.equal(await waitFor(async () => (await b.call('device:list')).length === 3, 60000), true)
  assert.equal(await waitFor(async () => { await a.call('note:list'); return (await a.call('vault:list')).some((v) => v.id === work) }, 90000), true)
  const oldBase = (await b.call('vault:list')).find((v) => v.id === work).baseId
  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  const real = move.moveVaults
  move.moveVaults = async () => {}
  try { await a.call('device:remove', { writerKey: cSelf }) } finally { move.moveVaults = real }
  assert.equal((await a.call('vault:list')).some((v) => v.id === work), false)

  const after = (await status(a)).groupId
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).groupId === after }, 90000), true)
  assert.equal(await waitFor(async () => { await b.call('note:list'); const v = (await b.call('vault:list')).find((x) => x.id === work); return !!v && v.baseId !== oldBase }, 90000), true)
  assert.equal(await waitFor(async () => { await a.call('note:list'); const v = (await a.call('vault:list')).find((x) => x.id === work); return !!v && v.baseId !== oldBase && v.name === 'Work' }, 90000), true)
  await a.call('vault:open', { vault: work })
  assert.equal(await waitFor(async () => (await a.call('note:list')).some((n) => n.title === 'Kept'), 90000), true)
})

test('pins, trash and tags changed before following a move are carried, later changes kept', { timeout: 240000 }, async (t) => {
  const [a, b, c] = await linkedPair(t, 3)
  const ids = []
  for (const w of ['One', 'Two', 'Three']) {
    const { id } = await a.call('note:create')
    await a.call('note:update', { id, data: write(null, [w]) })
    ids.push(id)
  }
  const [n1, n2, n3] = ids
  await a.call('note:pin', { id: n1, on: true })
  await link(a, b)
  await link(a, c)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 3, 60000), true)
  assert.equal(await waitFor(async () => (await b.call('note:list')).length === 3, 60000), true)
  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  await a.call('device:remove', { writerKey: cSelf })
  const after = (await status(a)).groupId
  // B changes marks on the old notebook before it follows; A pins a note
  // on the new one.
  await b.call('note:pin', { id: n1, on: false })
  await b.call('note:trash', { id: n2 })
  const { id: tag } = await b.call('tag:create', { name: 'Late' })
  await b.call('note:tag', { id: n3, tag, on: true })
  await a.call('note:pin', { id: n3, on: true })
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).groupId === after }, 90000), true)
  const get = async (id) => (await a.call('note:list')).find((n) => n.id === id)
  assert.equal(await waitFor(async () => (await get(n1))?.pinned === false, 60000), true, 'B unpinned One')
  assert.equal(await waitFor(async () => !(await get(n2)) && (await a.call('note:list', { trash: true })).some((n) => n.id === n2), 60000), true, 'B trashed Two')
  assert.equal(await waitFor(async () => (await get(n3))?.tags.includes(tag), 60000), true, 'B tagged Three')
  assert.equal((await get(n3)).pinned, true, 'A\'s pin on the new notebook stays')
})

// `device` opens a code. Resolves with the question on `old`; `end` holds how
// linking ended.
async function scanned (old, device, url) {
  const end = { result: null, error: null }
  device.call('device:consumePairLink', { url, phoneName: 'Pixel 9' }).then((r) => { end.result = r }, (e) => { end.error = e.message })
  let q = null
  assert.equal(await waitFor(async () => { q = (await old.call('device:pairingStatus')).confirm; return q }, 60000), true, 'the device with the notes asks')
  return { q, end }
}

test('linking asks on the device with the notes, both show the same number and Cancel shares nothing', { timeout: 120000 }, async (t) => {
  const [a, b] = await linkedPair(t, 2)
  await make(a, 'From A')
  const wordsB = (await b.call('device:phrase')).words
  assert.deepEqual(await b.call('device:pairingStatus'), { confirm: null, number: null })
  const { url } = await a.call('device:startPairing')
  assert.match(url, /&v=2$/)
  await assert.rejects(b.call('device:consumePairLink', { url: url.replace('&v=2', '') }), /Update the app on your other device first/)

  // Cancel on the new device. The code still works.
  const one = await scanned(a, b, url)
  await b.call('device:cancelPairing')
  assert.equal(await waitFor(() => one.end.result), true)
  assert.deepEqual(one.end.result, { cancelled: true })
  assert.equal(await waitFor(async () => (await a.call('device:pairingStatus')).confirm === null), true, 'the question goes away')

  // Cancel on the device with the notes. The code is closed.
  const two = await scanned(a, b, url)
  assert.deepEqual(await a.call('device:answerPairing', { id: two.q.id, yes: false }), { ok: true })
  assert.equal(await waitFor(() => two.end.error), true)
  assert.match(two.end.error, /did not link/)
  assert.deepEqual((await b.call('device:phrase')).words, wordsB, 'still its own words')
  assert.deepEqual(await titles(b), [])
  const next = (await a.call('device:startPairing')).url
  assert.notEqual(next, url)

  // Link.
  const three = await scanned(a, b, next)
  assert.equal(three.q.name, 'Pixel 9')
  assert.match(three.q.number, /^\d{6}$/)
  assert.equal((await b.call('device:pairingStatus')).number, three.q.number)
  assert.deepEqual((await b.call('device:phrase')).words, wordsB, 'nothing before the tap')
  await a.call('device:answerPairing', { id: three.q.id, yes: true })
  assert.equal(await waitFor(() => three.end.result?.ok), true)
  assert.equal(await waitFor(async () => (await titles(b)).join() === 'From A'), true, 'the note arrives')
  assert.deepEqual(await b.call('device:pairingStatus'), { confirm: null, number: null })
})

test('restoring with the phrase needs a tap on another device', { timeout: 240000 }, async (t) => {
  const [a, d, e] = await linkedPair(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Kept', 'safe']) })
  const words = (await a.call('device:phrase')).words.join(' ')
  await a.call('note:list') // device-link up and listening

  // Refused.
  const refused = d.call('device:restore', { words }).then(() => null, (err) => err)
  assert.equal(await waitFor(() => a.events.some((x) => x.event === 'restore:request'), 60000), true)
  const first = a.events.find((x) => x.event === 'restore:request').data.id
  await a.call('restore:answer', { id: first, allow: false })
  assert.match(String((await refused)?.message), /did not allow/)
  assert.equal((await d.call('note:list')).length, 0)

  // Allowed.
  const allowed = e.call('device:restore', { words })
  assert.equal(await waitFor(() => a.events.filter((x) => x.event === 'restore:request').length === 2, 60000), true)
  const second = a.events.filter((x) => x.event === 'restore:request')[1].data.id
  await a.call('restore:answer', { id: second, allow: true })
  await allowed
  assert.equal(await waitFor(async () => (await e.call('note:list')).some((n) => n.title === 'Kept'), 60000), true)
  assert.equal([...a.events, ...e.events].some((x) => x.event === 'pairingConfirm' || x.event === 'pairingNumber'), false, 'one tap is enough')

  await assert.rejects(d.call('device:restore', { words: 'not a real phrase at all' }), /not a PearNote recovery phrase/)
})

test('a refused restore can be asked again from the same device', { timeout: 120000 }, async (t) => {
  const [a, d] = await linkedPair(t, 2)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Kept', 'safe']) })
  const words = (await a.call('device:phrase')).words.join(' ')
  await a.call('note:list')
  const asks = () => a.events.filter((x) => x.event === 'restore:request')

  const refused = d.call('device:restore', { words }).then(() => null, (err) => err)
  assert.equal(await waitFor(() => asks().length === 1, 40000), true, 'first ask arrives')
  await a.call('restore:answer', { id: asks()[0].data.id, allow: false })
  assert.match(String((await refused)?.message), /did not allow/)

  const allowed = d.call('device:restore', { words }).then(() => true, () => false)
  assert.equal(await waitFor(() => asks().length === 2, 20000), true, 'second ask arrives')
  await a.call('restore:answer', { id: asks()[1].data.id, allow: true })
  assert.equal(await allowed, true)
})

// An update adding a paragraph with a picture to a note (wire protocol §6).
function addPicture (state, pic) {
  const doc = new Y.Doc()
  if (state) Y.applyUpdate(doc, Buffer.from(state, 'base64'))
  const before = Y.encodeStateVector(doc)
  const img = new Y.XmlElement('image')
  img.setAttribute('src', pic.src)
  img.setAttribute('hash', pic.hash)
  doc.getXmlFragment('body').push([img])
  return Buffer.from(Y.encodeStateAsUpdate(doc, before)).toString('base64')
}

const srcs = async (d, id) => {
  const doc = new Y.Doc()
  Y.applyUpdate(doc, Buffer.from((await d.call('note:open', { id })).state, 'base64'))
  return pictures.images(doc).map((p) => ({ src: p.src, hash: p.hash }))
}

test('pictures reach linked devices and move with the notebook; a removed device cannot read the new copies', { timeout: 240000 }, async (t) => {
  const [a, b, c] = await linkedPair(t, 3)
  const { id } = await a.call('note:create')
  await a.call('note:update', { id, data: write(null, ['Photos']) })
  const bytesA = Buffer.from('picture from A '.repeat(5000))
  const picA = await a.call('picture:add', { base64: bytesA.toString('base64') })
  const { state } = await a.call('note:open', { id })
  await a.call('note:update', { id, data: addPicture(state, picA) })
  await link(a, b)
  await link(a, c)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 3, 60000), true)
  assert.equal(await waitFor(async () => (await c.call('note:list')).length === 1, 60000), true)
  // B adds one of its own: its own picture core.
  const bytesB = Buffer.from('picture from B '.repeat(3000))
  const picB = await b.call('picture:add', { base64: bytesB.toString('base64') })
  assert.notEqual(picB.src.split(':')[0], picA.src.split(':')[0])
  await b.call('note:update', { id, data: addPicture((await b.call('note:open', { id })).state, picB) })
  assert.equal(await waitFor(async () => (await srcs(c, id)).length === 2, 60000), true)
  const got = await c.call('picture:get', picA)
  assert.equal(Buffer.from(got.base64, 'base64').equals(bytesA), true)
  await assert.rejects(c.call('picture:get', { src: picA.src, hash: 'ab'.repeat(32) }), /does not match/)

  const cSelf = (await c.call('device:list')).find((d) => d.self).writerKey
  const oldKeys = new Set((await srcs(a, id)).map((p) => p.src.split(':')[0]))
  await a.call('device:remove', { writerKey: cSelf })
  const after = (await status(a)).groupId
  assert.equal(await waitFor(async () => { await b.call('note:list'); return (await status(b)).groupId === after }, 90000), true)
  const moved = await srcs(b, id)
  assert.equal(moved.length, 2)
  for (const p of moved) assert.equal(oldKeys.has(p.src.split(':')[0]), false)
  const want = new Map([[picA.hash, bytesA], [picB.hash, bytesB]])
  for (const p of moved) {
    const ok = await waitFor(async () => { try { return Buffer.from((await b.call('picture:get', p)).base64, 'base64').equals(want.get(p.hash)) } catch { return false } }, 60000)
    assert.equal(ok, true)
  }
  // C keeps the old notebook and cannot read the copies under the new key.
  assert.equal(await waitFor(async () => { await c.call('note:list'); return (await status(c)).removed === true }, 60000), true)
  await assert.rejects(c.call('picture:get', moved[0]))
})

test('the notes list keeps up while two devices edit at once and the view is reordered', { timeout: 180000 }, async (t) => {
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
  const ids = []
  for (let i = 0; i < 10; i++) {
    const { id } = await a.call('note:create')
    ids.push(id)
    await a.call('note:update', { id, data: write(null, ['N' + i]) })
  }
  await linkDevice(a, b)
  assert.equal(await waitFor(async () => (await b.call('note:list')).length === 10), true)
  // The notes can be here a moment before B may write (src/own.js).
  assert.equal(await waitFor(async () => b.engine.bases.get((await status(b)).groupId).writable), true)
  // Both write and list at once, so Autobase reorders and cuts the view back.
  const go = async (d, k) => {
    for (let r = 0; r < 40; r++) {
      await d.call('note:update', { id: ids[r % 10], data: write(null, [k + r]) })
      if (r % 5 === 0) await d.call('note:list')
    }
  }
  await Promise.all([go(a, 'a'), go(b, 'b')])
  const titles = async (d) => (await d.call('note:list')).map((n) => n.title).sort().join()
  assert.equal(await waitFor(async () => (await titles(a)) === (await titles(b))), true, 'both lists agree')
  for (const d of [a, b]) {
    for (const n of await d.call('note:list')) {
      const { state } = await d.call('note:open', { id: n.id })
      const doc = new Y.Doc()
      Y.applyUpdate(doc, Buffer.from(state, 'base64'))
      assert.equal(n.title, notes._internal.summary(doc).title, 'the list matches the note')
    }
  }
})

test('search finds what another device just changed, and nothing it deleted for good', { timeout: 120000 }, async (t) => {
  const [a, b] = await linkedPair(t, 2)
  const keep = await make(a, 'Keep', 'an apple')
  const gone = await make(a, 'Gone', 'a pear')
  await link(a, b)
  const found = async (q) => (await b.call('note:list', { q })).map((n) => n.id)
  assert.equal(await waitFor(async () => (await found('pear')).includes(gone) && (await found('apple')).includes(keep)), true)

  await a.call('note:update', { id: keep, data: write((await a.call('note:open', { id: keep })).state, ['Keep', 'a cherry']) })
  assert.equal(await waitFor(async () => (await found('cherry')).includes(keep)), true, 'B finds the new text')
  assert.deepEqual(await found('apple'), [], 'and not the old one')

  const kept = () => notes._internal.stateFor({ engine: b.engine }).docs
  const saved = async () => !!(await b.engine.localDb.get('snap:' + gone))
  assert.equal(kept().has(gone), true)
  assert.equal(await waitFor(saved), true)
  await a.call('note:trash', { id: gone })
  assert.equal(await waitFor(async () => !(await found('pear')).length), true, 'not found once in the trash')
  await a.call('note:purge', { id: gone })
  assert.equal(await waitFor(async () => { await b.call('note:list'); return !kept().has(gone) }), true, 'B keeps no copy in memory')
  assert.equal(await waitFor(async () => !(await saved())), true, 'nor in its storage')
  assert.deepEqual(await found('cherry'), [keep])
})

// A device that speaks both channels by hand, with `d`.
async function stranger (t, d, baseId) {
  const Protomux = require('protomux')
  const c = require('compact-encoding')
  const { topicForKey } = require('@peerloom/core/swarm')
  const rec = async (id) => (await d.engine.localDb.get('groups:joined:' + id)).value
  const swarm = new Hyperswarm({ bootstrap: d.engine.swarm.dht.toArray() })
  t.after(() => swarm.destroy())
  let conn = null
  swarm.on('connection', (it) => { it.on('error', () => {}); if (it.remotePublicKey.equals(d.engine.swarm.keyPair.publicKey)) conn = it })
  swarm.join(topicForKey((await rec(baseId)).groupKey), { server: false, client: true })
  assert.equal(await waitFor(() => !!conn), true)
  const newKey = () => require('node:crypto').randomBytes(32).toString('hex')
  const say = (protocol, id, msg) => new Promise((resolve) => {
    const ch = Protomux.from(conn).createChannel({ protocol, id, onopen: () => { m.send(msg); setTimeout(() => { resolve(true); ch.close() }, 1500) }, onclose: () => resolve(false) })
    const m = ch.addMessage({ encoding: c.json, onmessage () {} })
    ch.open()
  })
  return {
    // Core's pair hello.
    pair: (id) => say('peerloom/pair/1', Buffer.from(id), { writerKey: newKey() }),
    // PearNote's hello. `key`: the encryption key it is made with; `room`: the
    // one the channel's id is made from; `node`: the connection it names.
    hello: async (id, { key, room = key, node = swarm.keyPair.publicKey.toString('hex'), change = {} }) => {
      const m = { writerKey: newKey(), node, by: newKey(), ask: true }
      return say(own.PROTOCOL, own.channelId(room, id), { ...m, mac: own.macOf(key, id, m), ...change })
    },
    keyOf: async (id) => (await rec(id)).encryptionKey,
    newKey
  }
}
const writers = async (d, id) => { const base = d.engine.bases.get(id); await base.update(); return base.system.members }

test('only a device that has the key gets into the notebook and the vaults', { timeout: 120000 }, async (t) => {
  const [a] = await linkedPair(t, 1)
  await make(a, 'Mine')
  const notebook = (await status(a)).groupId
  await a.call('vault:create', { name: 'Work' })
  await a.call('note:list')
  const vault = [...a.engine.bases.keys()].find((id) => id !== notebook)
  const x = await stranger(t, a, notebook)
  for (const id of [notebook, vault]) {
    const key = await x.keyOf(id)
    const wrong = x.newKey()
    await x.pair(id)
    assert.equal(await x.hello(id, { key: wrong }), false, 'the channel does not even open')
    await x.hello(id, { key: wrong, room: key })
    await x.hello(id, { key, node: x.newKey() })
    await x.hello(id, { key, change: { writerKey: x.newKey() } })
    assert.equal(await writers(a, id), 1)
    await x.hello(id, { key })
    assert.equal(await writers(a, id), 2)
  }
})

test('a removed device does not get into the new notebook; one that cannot prove the key yet still does', { timeout: 180000 }, async (t) => {
  const [a, b, c] = await linkedPair(t, 3)
  await make(a, 'Mine')
  await link(a, b)
  await link(a, c)
  assert.equal(await waitFor(async () => (await a.call('device:list')).length === 3 && (await b.call('device:list')).length === 3), true)
  const old = (await status(a)).groupId
  await a.call('device:remove', { writerKey: (await c.call('device:list')).find((d) => d.self).writerKey })
  assert.equal(await waitFor(async () => { await b.call('note:list'); const id = (await status(b)).groupId; return id !== old && b.engine.bases.get(id).writable }, 60000), true)
  const id = (await status(a)).groupId
  const x = await stranger(t, a, id)
  // The device list is empty for a moment after a removal, and nobody gets in
  // then: ask while B is in it.
  const listed = async () => (await a.call('device:list')).length === 2
  assert.equal(await waitFor(async () => await listed() && await x.pair(id) && await listed()), true)
  await x.hello(id, { key: await x.keyOf(old), room: await x.keyOf(id) })
  assert.equal(await writers(a, id), 2)
  // B never said hello, like a device with 1.1.4: core's pair hello still works.
  for await (const { key } of a.engine.localDb.createReadStream({ gt: own.PROVED, lt: own.PROVED + '~' })) await a.engine.localDb.del(key)
  assert.equal(await waitFor(async () => { await x.pair(id); return await writers(a, id) === 3 }), true)
})
