const test = require('node:test')
const assert = require('node:assert/strict')
const move = require('../src/move')

test('followMove reads moved without waiting on the network and keeps removed on BLOCK_NOT_AVAILABLE', async () => {
  const seen = []
  let deleted = 0
  const ctx = {
    engine: {},
    localDb: {
      async get (k) { return k === 'local:removed' ? { value: { at: 1 } } : null },
      async del () { deleted++ },
    },
    bases: new Map([
      ['old', {
        view: {
          async get (k, opts) {
            seen.push([k, opts])
            throw Object.assign(new Error('Block is not available'), { code: 'BLOCK_NOT_AVAILABLE' })
          },
        },
      }],
    ]),
  }
  const notes = { async notebookId () { return 'old' } }
  assert.equal(await move.followMove(ctx, notes), 'waiting')
  assert.deepEqual(seen, [['moved', { update: false, wait: false }]])
  assert.equal(deleted, 0)
})

test('followMove clears removed when local view confirms there is no moved row', async () => {
  const seen = []
  let deleted = 0
  const ctx = {
    engine: {},
    localDb: {
      async get (k) { return k === 'local:removed' ? { value: { at: 1 } } : null },
      async del () { deleted++ },
    },
    bases: new Map([
      ['old', {
        view: {
          async get (k, opts) {
            seen.push([k, opts])
            return null
          },
        },
      }],
    ]),
  }
  const notes = { async notebookId () { return 'old' } }
  assert.equal(await move.followMove(ctx, notes), 'none')
  assert.deepEqual(seen, [['moved', { update: false, wait: false }]])
  assert.equal(deleted, 1)
})
