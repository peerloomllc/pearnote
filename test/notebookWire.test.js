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

test('a move is taken once and must be well formed', () => {
  const H = 'c'.repeat(64)
  const move = { type: 'move', v: 1, at: 5, newBase: { groupId: 'A'.repeat(43), groupKey: H, bootstrap: H }, sealed: { [H]: 'c2VhbGVk' } }
  assert.equal(d(move), 'accept')
  assert.equal(d(move, { moved: true }), 'skip')
  assert.equal(d({ ...move, sealed: {} }), 'accept')
  assert.equal(d({ ...move, sealed: null }), 'skip')
  assert.equal(d({ ...move, newBase: { ...move.newBase, groupId: H } }), 'skip')
  assert.equal(d({ ...move, sealed: { nothex: 'x' } }), 'skip')
  assert.equal(d({ ...move, at: undefined }), 'skip')
})

test('sealed keys open only for the device they were sealed to', () => {
  const sodium = require('sodium-universal')
  const b4a = require('b4a')
  const { seal, unseal } = require('../src/move')
  const kp = () => { const publicKey = b4a.alloc(32); const secretKey = b4a.alloc(64); sodium.crypto_sign_keypair(publicKey, secretKey); return { publicKey, secretKey } }
  const me = kp()
  const other = kp()
  const key = 'd'.repeat(64)
  const box = seal(key, b4a.toString(me.publicKey, 'hex'))
  assert.equal(unseal(box, me), key)
  assert.equal(unseal(box, other), null)
})

test('a profile: a short trimmed name, and a small JPEG or PNG matching its hash', () => {
  const sodium = require('sodium-universal')
  const pic = (bytes, mime = 'image/jpeg') => {
    const h = Buffer.alloc(32)
    sodium.crypto_generichash(h, bytes)
    return { data: bytes.toString('base64'), mime, hash: h.toString('hex') }
  }
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(100, 1)])
  const op = (o) => ({ type: 'profile', name: 'Sam', avatar: null, at: 1, v: 1, ...o })
  assert.equal(d(op()), 'accept')
  assert.equal(d(op({ name: '' })), 'accept')
  assert.equal(d(op({ name: 'x'.repeat(61) })), 'skip')
  assert.equal(d(op({ name: ' Sam' })), 'skip')
  assert.equal(d(op({ avatar: pic(jpeg) })), 'accept')
  assert.equal(d(op({ avatar: { ...pic(jpeg), hash: 'c'.repeat(64) } })), 'skip')
  assert.equal(d(op({ avatar: pic(jpeg, 'image/png') })), 'skip')
  assert.equal(d(op({ avatar: pic(Buffer.concat([jpeg, Buffer.alloc(16 * 1024)])) })), 'skip')
  assert.equal(d(op({ avatar: pic(Buffer.from('not a picture at all')) })), 'skip')
})

test('vaults: a vault row is taken once and must carry its keys; settings need a name and a theme', () => {
  const vault = { type: 'vault', vault: N, baseId: 'A'.repeat(43), topicKey: 'c'.repeat(64), bootstrap: 'd'.repeat(64), encryptionKey: 'e'.repeat(64), v: 1 }
  assert.equal(d(vault), 'accept')
  assert.equal(d(vault, { vaultExists: true }), 'skip')
  assert.equal(d({ ...vault, encryptionKey: 'nope' }), 'skip')
  assert.equal(d({ ...vault, vault: 'main' }), 'skip')
  assert.equal(d({ type: 'settings', name: 'Work', theme: 'dark', v: 1 }), 'accept')
  assert.equal(d({ type: 'settings', name: ' Work', theme: 'dark', v: 1 }), 'skip')
  assert.equal(d({ type: 'settings', name: '', theme: 'dark', v: 1 }), 'skip')
  assert.equal(d({ type: 'settings', name: 'x'.repeat(61), theme: 'dark', v: 1 }), 'skip')
  assert.equal(d({ type: 'settings', name: 'Work', theme: 'pink', v: 1 }), 'skip')
})

test('vaults: once made, a vault row only takes deleted (a time, or null)', () => {
  assert.equal(d({ type: 'vault', vault: N, deleted: { at: 5 }, v: 1 }, { vaultExists: true }), 'accept')
  assert.equal(d({ type: 'vault', vault: N, deleted: null, v: 1 }, { vaultExists: true }), 'accept')
  assert.equal(d({ type: 'vault', vault: N, deleted: { at: 'soon' }, v: 1 }, { vaultExists: true }), 'skip')
  assert.equal(d({ type: 'vault', vault: N, deleted: { at: 5 }, v: 1 }), 'skip')
  assert.equal(d({ type: 'filed', note: N, vault: 'main', v: 1 }, { noteExists: true }), 'accept')
  assert.equal(d({ type: 'filed', note: N, vault: 'nope', v: 1 }, { noteExists: true }), 'skip')
})

test('vault looks: settings take pear, sea, paper or slate', () => {
  assert.equal(d({ type: 'settings', name: 'Work', theme: 'dark', look: 'sea', v: 1 }), 'accept')
  assert.equal(d({ type: 'settings', name: 'Work', theme: 'dark', v: 1 }), 'accept')
  assert.equal(d({ type: 'settings', name: 'Work', theme: 'dark', look: 'neon', v: 1 }), 'skip')
})

test('spelling words: for a vault, every vault or one note', () => {
  const note = 'a'.repeat(32)
  const w = (o, ctx) => d({ type: 'word', word: 'zorbify', on: true, v: 1, ...o }, ctx)
  assert.equal(w({}), 'accept')
  assert.equal(w({ all: true }), 'accept')
  assert.equal(w({ on: false }), 'accept')
  assert.equal(w({ word: 'слово' }), 'accept')
  assert.equal(w({ note }, { noteExists: true }), 'accept')
  assert.equal(w({ note }), 'skip')
  assert.equal(w({ note, all: true }, { noteExists: true }), 'skip')
  assert.equal(w({ all: false }), 'skip')
  assert.equal(w({ on: 1 }), 'skip')
  for (const word of ['', 'Zorbify', 'two words', 'x'.repeat(61), '\ud800', 'don\u2019t', 7]) assert.equal(w({ word }), 'skip')
})
