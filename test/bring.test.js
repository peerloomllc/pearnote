const test = require('node:test')
const assert = require('node:assert/strict')
const bring = require('../src/bring')

const tick = () => new Promise((resolve) => setImmediate(resolve))

async function withStubs (fn) {
  const realSetTimeout = global.setTimeout
  const realWarn = console.warn
  let timers = 0
  const warnings = []
  global.setTimeout = () => {
    timers++
    return { unref () {} }
  }
  console.warn = (...args) => warnings.push(args.join(' '))
  try {
    await fn(() => ({ timers, warnings }))
  } finally {
    global.setTimeout = realSetTimeout
    console.warn = realWarn
  }
}

test('pending returns null and goOn stops when localDb.get throws synchronously', async () => {
  const ctx = {
    engine: {},
    localDb: {
      closed: false,
      core: { closed: true, closing: null },
      get () { throw new Error('SESSION_CLOSED') },
    },
  }
  assert.equal(await bring.pending(ctx), null)
  await withStubs(async (seen) => {
    bring.goOn(ctx)
    await tick()
    assert.deepEqual(seen(), { timers: 0, warnings: [] })
  })
})

test('goOn stops retrying when a step fails while localDb.core is closing', async () => {
  const ctx = {
    engine: {},
    localDb: {
      closed: false,
      core: { closed: false, closing: null },
      async get () { return { value: { from: 'a', to: 'b' } } },
    },
    bases: new Map([
      ['a', {}],
      ['b', {
        async update () {
          ctx.localDb.core.closing = Promise.resolve()
          throw new Error('SESSION_CLOSED')
        },
      }],
    ]),
  }
  await withStubs(async (seen) => {
    bring.goOn(ctx)
    await tick()
    const out = seen()
    assert.equal(out.timers, 0)
    assert.equal(out.warnings.length, 1)
  })
})

test('goOn still retries when a step fails while localDb is open', async () => {
  const ctx = {
    engine: {},
    localDb: {
      closed: false,
      core: { closed: false, closing: null },
      async get () { return { value: { from: 'a', to: 'b' } } },
    },
    bases: new Map([
      ['a', {}],
      ['b', {
        async update () {
          throw new Error('temporary error')
        },
      }],
    ]),
  }
  await withStubs(async (seen) => {
    bring.goOn(ctx)
    await tick()
    const out = seen()
    assert.equal(out.timers, 1)
    assert.equal(out.warnings.length, 1)
  })
})
