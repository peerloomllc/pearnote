const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const notes = require('../src/notes')
const { sweepSnaps, stateFor } = notes._internal

const makeCtx = (localDb, bases, extra = {}) => ({
  engine: { close: async () => {} },
  identity: {},
  swarm: Object.assign(new EventEmitter(), { connections: new Set() }),
  localDb,
  bases,
  ...extra,
})

function fakeView (entries) {
  return {
    createReadStream ({ gte, lt }) {
      const out = entries.filter((e) => e.key >= gte && e.key < lt)
      return (async function * () { for (const e of out) yield e })()
    },
    async get (k) {
      return entries.find((e) => e.key === k) || null
    },
  }
}

function fakeLocalDb (initial) {
  const map = new Map(Object.entries(initial))
  const deleted = []
  return {
    map,
    deleted,
    async get (k) { return map.has(k) ? { key: k, value: map.get(k) } : null },
    async del (k) { deleted.push(k); map.delete(k) },
    createReadStream ({ gt, lt }) {
      const out = [...map.entries()].filter(([k]) => k > gt && k < lt).map(([key, value]) => ({ key, value }))
      return (async function * () { for (const e of out) yield e })()
    },
  }
}

test('sweepSnaps removes leftover snapshots and keeps main, shared, vault and in-memory notes', async (t) => {
  const mainView = fakeView([
    { key: 'note/liveMain', value: { created: 1 } },
    { key: 'shared/liveShared', value: { baseId: 'sb' } },
    { key: 'vault/work', value: { baseId: 'vb1' } },
  ])
  const workView = fakeView([
    { key: 'note/liveVault', value: { created: 1 } },
  ])
  const localDb = fakeLocalDb({
    'notebook:group': { groupId: 'main' },
    'snap:leftover': { state: 'old' },
    'snap:liveMain': { state: 'ok' },
    'snap:liveShared': { state: 'ok' },
    'snap:liveVault': { state: 'ok' },
    'snap:inDocs': { state: 'ok' },
    'snap:inDirty': { state: 'ok' },
    'other:key': { keep: true },
  })
  const ctx = makeCtx(localDb, new Map([
    ['main', { view: mainView }],
    ['vb1', { view: workView }],
  ]))
  t.after(() => ctx.engine.close())
  const s = stateFor(ctx)
  s.docs.set('inDocs', {})
  s.dirty.add('inDirty')
  assert.equal(await sweepSnaps(ctx, { base: { view: mainView } }, s), true)
  assert.deepEqual(localDb.deleted, ['snap:leftover'])
  assert.equal(localDb.map.has('snap:liveMain'), true)
  assert.equal(localDb.map.has('snap:liveShared'), true)
  assert.equal(localDb.map.has('snap:liveVault'), true)
  assert.equal(localDb.map.has('snap:inDocs'), true)
  assert.equal(localDb.map.has('snap:inDirty'), true)
  assert.equal(localDb.map.has('other:key'), true)
  assert.equal(s.snapsSwept, true)
})

test('sweepSnaps skips without deleting while bringing notes', async () => {
  const mainView = fakeView([])
  const localDb = fakeLocalDb({
    'notebook:group': { groupId: 'main' },
    'bring:now': { from: 'old', to: 'new' },
    'snap:maybeKeep': { state: 'ok' },
  })
  const ctx = {
    engine: {},
    localDb,
    bases: new Map([['main', { view: mainView }]]),
  }
  const s = stateFor(ctx)
  assert.equal(await sweepSnaps(ctx, { base: { view: mainView } }, s), false)
  assert.deepEqual(localDb.deleted, [])
  assert.equal(s.snapsSwept, false)
})

test('sweepSnaps skips without deleting if a non-gone vault cannot be opened', async (t) => {
  const mainView = fakeView([
    { key: 'vault/work', value: { baseId: 'vb1' } },
  ])
  const localDb = fakeLocalDb({
    'notebook:group': { groupId: 'main' },
    'snap:maybeVault': { state: 'ok' },
  })
  const ctx = makeCtx(localDb, new Map([['main', { view: mainView }]]), {
    async joinGroup () { throw new Error('offline') },
  })
  t.after(() => ctx.engine.close())
  const s = stateFor(ctx)
  assert.equal(await sweepSnaps(ctx, { base: { view: mainView } }, s), false)
  assert.deepEqual(localDb.deleted, [])
  assert.equal(s.snapsSwept, false)
})
