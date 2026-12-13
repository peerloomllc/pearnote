// The notebook's apply decisions (src/notebookWire.js), without a base.

const test = require('node:test')
const assert = require('node:assert/strict')
const { notebookDecision: d } = require('../src/notebookWire')

const N = 'a'.repeat(32)
const T = 'b'.repeat(32)

test('a note is made once', () => {
  assert.equal(d({ type: 'note', note: N, created: 1, v: 1 }), 'accept')
  assert.equal(d({ type: 'note', note: N, created: 1, v: 1 }, { noteExists: true }), 'skip')
  assert.equal(d({ type: 'note', note: 'xyz', created: 1, v: 1 }), 'skip')
  assert.equal(d({ type: 'note', note: N, v: 1 }), 'skip')
})

test('edits, pins and trash need the note', () => {
  for (const op of [{ type: 'y', note: N, data: 'AA==' }, { type: 'pin', note: N, on: true }, { type: 'trash', note: N, at: 5 }, { type: 'trash', note: N, at: null }, { type: 'purge', note: N }]) {
    assert.equal(d({ ...op, v: 1 }), 'skip', op.type)
    assert.equal(d({ ...op, v: 1 }, { noteExists: true }), 'accept', op.type)
  }
  assert.equal(d({ type: 'y', note: N, data: '', v: 1 }, { noteExists: true }), 'skip')
  assert.equal(d({ type: 'y', note: N, data: 'AA==', at: -1, v: 1 }, { noteExists: true }), 'skip')
  assert.equal(d({ type: 'pin', note: N, on: 'yes', v: 1 }, { noteExists: true }), 'skip')
})

test('tags: named, deleted only if there, tagging needs both', () => {
  assert.equal(d({ type: 'tag', tag: T, name: 'Work', colour: 'blue', v: 1 }), 'accept')
  assert.equal(d({ type: 'tag', tag: T, name: '  ', colour: 'blue', v: 1 }), 'skip')
  assert.equal(d({ type: 'tag', tag: T, name: 'x'.repeat(81), colour: 'blue', v: 1 }), 'skip')
  assert.equal(d({ type: 'tag', tag: T, deleted: true, v: 1 }), 'skip')
  assert.equal(d({ type: 'tag', tag: T, deleted: true, v: 1 }, { tagExists: true }), 'accept')
  assert.equal(d({ type: 'tagged', note: N, tag: T, on: true, v: 1 }, { noteExists: true }), 'skip')
  assert.equal(d({ type: 'tagged', note: N, tag: T, on: true, v: 1 }, { noteExists: true, tagExists: true }), 'accept')
})

test('wire versions: a newer one is "future", anything else skipped', () => {
  assert.equal(d({ type: 'note', note: N, created: 1, v: 2 }), 'future')
  assert.equal(d({ type: 'note', note: N, created: 1 }), 'skip')
  assert.equal(d({ type: 'mystery', v: 1 }), 'skip')
  assert.equal(d(null), 'skip')
})
