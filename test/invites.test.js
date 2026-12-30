// Letting someone in to a shared note (src/join.js): they are in the list of
// people before they get the key, and a link that ended gives nothing. Real
// engines on a local Hyperswarm testnet, and a joiner of its own
// (support/rawJoiner.js).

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
const w = require('../src/noteWire')
const notes = require('../src/notes')
const devices = require('../src/devices')
const pictures = require('../src/pictures')
const share = require('../src/share')
const own = require('../src/own')
const { linkDevice } = require('./support/linkDevice')
const { rawJoiner, keyPair } = require('./support/rawJoiner')

const hex = (buf) => Buffer.from(buf).toString('hex')

function driver (dir, bootstrap) {
  const responses = []
  const events = []
  const read = new EventEmitter()
  const engine = createGroupEngine({
    appId: 'pearnote',
    corestore: new Corestore(dir),
    createSwarm: ({ keyPair }) => new Hyperswarm({ keyPair, bootstrap }),
    applyOps: w.applyOps,
    mintAddWriter: own.mintAddWriter,
    authorizeWriter: w.authorizeWriter,
    methods: { ...notes, ...devices.methods, ...pictures.methods, ...share.methods, 'test:identity': async (args, ctx) => { const id = await share.identity(ctx); return { publicKey: hex(id.publicKey), secretKey: hex(id.secretKey) } } }
  })
  engine.start({
    read,
    write: (buf) => {
      for (const l of buf.toString().split('\n')) {
        if (!l.trim()) continue
        const m = JSON.parse(l)
        if (m.id != null) responses.push(m); else events.push(m)
      }
    }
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

const waitFor = async (fn, ms = 45000) => {
  const t0 = Date.now()
  while (Date.now() - t0 < ms) { try { if (await fn()) return true } catch {} await new Promise((resolve) => setTimeout(resolve, 200)) }
  return false
}

// n people; open(i, words) starts one again after its engine was closed.
async function people (t, n) {
  const testnet = await createTestnet(3)
  const dirs = Array.from({ length: n }, () => fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-invites-')))
  const ds = []
  const open = async (i, words = null) => {
    ds[i] = driver(dirs[i], testnet.bootstrap)
    await ds[i].call('init', { dataDir: dirs[i] })
    await ds[i].call('device:provisionMnemonic', { mnemonic: words })
    return ds[i]
  }
  t.after(async () => {
    for (const d of ds) await d.engine.close().catch(() => {})
    await testnet.destroy()
    for (const d of dirs) fs.rmSync(d, { recursive: true, force: true })
  })
  for (let i = 0; i < n; i++) await open(i)
  return { ds, open, bootstrap: testnet.bootstrap }
}

function text (line) {
  const doc = new Y.Doc()
  const el = new Y.XmlElement('paragraph')
  el.insert(0, [new Y.XmlText(line)])
  doc.getXmlFragment('body').insert(0, [el])
  return Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64')
}

async function sharedNote (d) {
  const { id } = await d.call('note:create')
  await d.call('note:update', { id, data: text('Trip') })
  const { baseId } = await d.call('note:share', { id })
  return { id, baseId }
}

const invite = async (d, id, role = 'viewer') => (await d.call('note:invite', { id, role })).url
const listed = async (d, id) => (await d.call('note:members', { id })).filter((m) => !m.you).map((m) => m.identity).sort()
const joined = (d) => waitFor(() => d.events.some((e) => e.event === 'note:joined'))
const words = async (d) => (await d.call('device:phrase')).words.join(' ')

for (const old of [false, true]) {
  test('someone who gets the key is listed before they have it' + (old ? ', also with a version that does not say who asks for the device' : ''), { timeout: 60000 }, async (t) => {
    const { ds, open, bootstrap } = await people(t, 1)
    const { id, baseId } = await sharedNote(ds[0])
    const phrase = await words(ds[0])
    const x = rawJoiner(t, await invite(ds[0], id), bootstrap)
    const answer = await x.ask(x.request({ old }))
    assert.equal(answer.t, 'welcome')
    assert.deepEqual(await listed(ds[0], id), [x.identity])
    assert.deepEqual(await ds[0].call('note:openInvites', { id }), [])
    // The same person may ask again, for when the answer got lost. Also after
    // the owner's device restarted.
    assert.equal((await x.ask(x.request({ old }))).t, 'welcome')
    await ds[0].engine.close()
    await open(0, phrase)
    const [a] = ds
    assert.equal(await waitFor(async () => (await a.call('note:list')).some((n) => n.id === id) && x.channels.size > 0), true)
    assert.equal(await waitFor(async () => (await x.ask(x.request({ old }))).t === 'welcome'), true)
    assert.deepEqual(await listed(a, id), [x.identity])
    // An app up to 1.1.4 sends its claim now, and its device is added with it.
    const { claim, device } = x.request()
    if (old) x.send({ t: 'claim', claim, device })
    assert.equal(await waitFor(async () => !!(await a.engine.bases.get(baseId).view.get('device/' + device.writerKey)), 5000), true)
    // Taken out, they get nothing any more.
    await a.call('note:removeMember', { id, identity: x.identity })
    assert.deepEqual(await listed(a, id), [])
    assert.match((await x.ask(x.request({ old }))).reason, /does not work any more/)
  })
}

test('only a person\'s own request over their own connection counts', { timeout: 90000 }, async (t) => {
  const { ds: [a], bootstrap } = await people(t, 1)
  const { id } = await sharedNote(a)
  const url = await invite(a, id)
  const [x, y] = [rawJoiner(t, url, bootstrap), rawJoiner(t, url, bootstrap)]
  const good = x.request()
  const other = keyPair()
  const owner = await a.call('test:identity')
  const wrong = {
    'sent on by someone else': [y, good],
    'signed for another connection': [x, x.request({ node: hex(other.publicKey) })],
    'no connection named': [x, { ...good, here: undefined }],
    'the claim changed': [x, { ...good, claim: { ...good.claim, writerKey: hex(other.publicKey) } }],
    'the claim of one and the device of another': [x, { ...good, device: x.request({ identity: other }).device }],
    'the connection of one and the claim of another': [x, { ...good, here: x.request({ identity: other }).here }],
    'an empty claim': [x, { ...good, claim: {} }],
    'the owner\'s name, from an older version': [x, x.request({ old: true, identity: { publicKey: Buffer.from(owner.publicKey, 'hex') } })],
    'a name that is no key, from an older version': [x, x.request({ old: true, identity: { publicKey: Buffer.alloc(32, 255) } })]
  }
  for (const [what, [from, msg]] of Object.entries(wrong)) {
    const answer = await from.ask(msg, 1500)
    assert.equal(answer && answer.t, 'reject', what)
    assert.deepEqual(await listed(a, id), [], what)
  }
  // The link itself is still good.
  assert.equal((await x.ask(good)).t, 'welcome')
  assert.deepEqual(await listed(a, id), [x.identity])
})

test('used, expired and cancelled links, and links from before the note moved, give nothing', { timeout: 120000 }, async (t) => {
  const { ds: [a, b], bootstrap } = await people(t, 2)
  const { id, baseId } = await sharedNote(a)
  const refused = async (url, why, who) => {
    for (const old of [false, true]) {
      const x = rawJoiner(t, url, bootstrap)
      await x.ask(x.request({ old }))
      assert.equal(await waitFor(() => x.got.some((m) => why.test(m.reason)), 5000), true, String(why))
      assert.equal(x.got.some((m) => m.t === 'welcome'), false)
    }
    assert.deepEqual(await listed(a, id), who)
  }
  const used = await invite(a, id, 'editor')
  await b.call('note:join', { url: used })
  assert.equal(await joined(b), true)
  const who = await listed(a, id)
  assert.equal(who.length, 1)
  await refused(used, /already been used/, who)

  const o = await a.call('test:identity')
  const owner = { publicKey: Buffer.from(o.publicKey, 'hex'), secretKey: Buffer.from(o.secretKey, 'hex') }
  const late = w.inviteOp({ baseId, owner, role: 'viewer', now: Date.now() - 25 * 3600 * 1000 })
  await a.engine.append(baseId, late.op)
  const { groupKey } = (await a.engine.localDb.get('groups:joined:' + baseId)).value
  await refused(w.inviteLink({ baseId, groupKey, inviteId: late.inviteId, seed: late.seed, owner: o.publicKey }).url, /expired/, who)

  const open = await invite(a, id)
  assert.deepEqual((await a.call('note:openInvites', { id })).map((i) => i.role), ['viewer'])
  await assert.rejects(b.call('note:cancelInvites', { id }), /Only the person who shared/)
  await a.call('note:cancelInvites', { id })
  assert.deepEqual(await a.call('note:openInvites', { id }), [])
  await refused(open, /does not work any more/, who)
  // Everyone in the note stays in it and follows to the new keys.
  await a.call('note:update', { id, data: text('after cancelling') })
  assert.equal(await waitFor(async () => { const n = (await b.call('note:list')).find((x) => x.id === id); return n.shared === 'editor' && (n.title + n.snippet).includes('after cancelling') }), true)

  const before = await invite(a, id)
  await a.call('note:stopSharing', { id })
  await refused(before, /does not work any more/, [])
})

test('two people with one link at once: one gets in', { timeout: 60000 }, async (t) => {
  const { ds: [a], bootstrap } = await people(t, 1)
  const { id } = await sharedNote(a)
  const url = await invite(a, id)
  const xs = [false, false, true, true].map((old) => ({ old, x: rawJoiner(t, url, bootstrap) }))
  for (const { x } of xs) assert.equal(await waitFor(() => x.channels.size > 0), true)
  const answers = await Promise.all(xs.map(({ x, old }) => x.ask(x.request({ old }), 10000)))
  assert.deepEqual(answers.map((m) => m.t).sort(), ['reject', 'reject', 'reject', 'welcome'])
  assert.deepEqual(await listed(a, id), [xs[answers.findIndex((m) => m.t === 'welcome')].x.identity])
})

test('two of the owner\'s devices let someone in with one link while apart: both are listed', { timeout: 180000 }, async (t) => {
  const { ds, open, bootstrap } = await people(t, 2)
  const { id, baseId } = await sharedNote(ds[0])
  const url = await invite(ds[0], id, 'editor')
  const { inviteId } = w.parseInviteLink(url)
  await linkDevice(ds[0], ds[1])
  assert.equal(await waitFor(async () => { await ds[1].call('note:list'); const base = ds[1].engine.bases.get(baseId); return base.writable && !!(await base.view.get('invite/' + inviteId)) }, 60000), true)
  const phrase = await words(ds[0])
  const [x, y] = [rawJoiner(t, url, bootstrap), rawJoiner(t, url, bootstrap)]

  await ds[0].engine.close()
  assert.equal((await x.ask(x.request())).t, 'welcome')
  await ds[1].engine.close()
  await open(0, phrase)
  assert.equal(await waitFor(async () => (await ds[0].call('note:list')).some((n) => n.id === id)), true)
  assert.equal(await waitFor(async () => (await y.ask(y.request())).t === 'welcome'), true)
  assert.deepEqual(await listed(ds[0], id), [y.identity])
  await open(1, phrase)
  const both = [x.identity, y.identity].sort()
  for (const d of ds) assert.equal(await waitFor(async () => { for (const each of ds) await each.call('note:list'); return (await listed(d, id)).join() === both.join() }, 60000), true)
  // Both devices may write in the note, as editors.
  for (const r of [x, y]) assert.equal(await waitFor(async () => !!(await ds[0].engine.bases.get(baseId).view.get('device/' + hex(r.writer.publicKey)))), true)
  // Taken out, they stay out.
  await ds[0].call('note:removeMember', { id, identity: x.identity })
  for (let i = 0; i < 3; i++) for (const d of ds) await d.call('note:list')
  assert.deepEqual(await listed(ds[0], id), [y.identity])
})

test('only the owner\'s devices let people in; a newcomer waits for them, also over a restart', { timeout: 180000 }, async (t) => {
  const { ds, open, bootstrap } = await people(t, 3)
  const { id } = await sharedNote(ds[0])
  await ds[1].call('note:join', { url: await invite(ds[0], id, 'editor') })
  assert.equal(await joined(ds[1]), true)
  const url = await invite(ds[0], id, 'editor')
  const { inviteId } = w.parseInviteLink(url)
  const baseId = w.parseInviteLink(url).baseId
  assert.equal(await waitFor(async () => !!(await ds[1].engine.bases.get(baseId).view.get('invite/' + inviteId))), true)
  const [phrase, phrase2] = [await words(ds[0]), await words(ds[2])]
  await ds[0].engine.close()

  const x = rawJoiner(t, url, bootstrap)
  assert.equal(await x.ask(x.request(), 2000), null)
  assert.match((await x.ask(x.request({ old: true }))).reason, /needs PearNote open/)
  assert.equal((await listed(ds[1], id)).length, 1)

  await ds[2].call('note:join', { url })
  await ds[2].engine.close()
  await open(2, phrase2)
  await ds[2].call('note:list')
  await open(0, phrase)
  assert.equal(await waitFor(async () => { await ds[0].call('note:list'); return ds[2].events.some((e) => e.event === 'note:joined') }, 60000), true)
  assert.equal((await listed(ds[0], id)).length, 2)
  // Its own writer key was in the claim, so it can write right away.
  assert.equal(await waitFor(() => ds[2].engine.bases.get(baseId).writable), true)
})
