const test = require('node:test')
const assert = require('node:assert/strict')
const EventEmitter = require('node:events')
const restore = require('../src/restore')
const own = require('../src/own')

test('restore.listen clears its announce timer on engine.close and calls prior close', async () => {
  const realSetTimeout = global.setTimeout
  const realClearTimeout = global.clearTimeout
  const made = []
  const cleared = []
  global.setTimeout = () => {
    const handle = { id: made.length + 1, unref () {} }
    made.push(handle)
    return handle
  }
  global.clearTimeout = (handle) => cleared.push(handle)
  let baseClosed = 0
  const engine = { close: async () => { baseClosed++ } }
  const swarm = Object.assign(new EventEmitter(), {
    connections: new Set(),
    join () {},
    leave () {},
    status () { return null },
  })
  try {
    restore.listen({ engine, swarm }, 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', 'ab'.repeat(32), async () => ({ url: '' }))
    assert.equal(made.length, 1)
    await engine.close()
    assert.deepEqual(cleared, [made[0]])
    assert.equal(baseClosed, 1)
  } finally {
    global.setTimeout = realSetTimeout
    global.clearTimeout = realClearTimeout
  }
})

test('own.start clears its interval on engine.close and calls prior close', async () => {
  const realSetInterval = global.setInterval
  const realClearInterval = global.clearInterval
  const made = []
  const cleared = []
  global.setInterval = () => {
    const handle = { id: made.length + 1, unref () {} }
    made.push(handle)
    return handle
  }
  global.clearInterval = (handle) => cleared.push(handle)
  let baseClosed = 0
  const engine = { close: async () => { baseClosed++ } }
  const swarm = Object.assign(new EventEmitter(), { connections: new Set() })
  try {
    own.start({
      engine,
      identity: {},
      swarm,
      bases: new Map(),
      localDb: { async get () { return null } },
    })
    assert.equal(made.length, 1)
    await engine.close()
    assert.deepEqual(cleared, [made[0]])
    assert.equal(baseClosed, 1)
  } finally {
    global.setInterval = realSetInterval
    global.clearInterval = realClearInterval
  }
})
