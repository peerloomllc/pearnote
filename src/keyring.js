// The keyring: the notebook's keys, sealed with keys from the recovery phrase
// and kept on the person's seeders, so the 12 words bring notes back with no
// own device online (proposals/2026-12-14-restore-from-seeder.md; sealing
// ported from PearCal's src/lib/keyring.js).
//
//   { v: 1, notebook: { groupId, groupKey, encryptionKey, bootstrap, since }, off?: true }
//
// Sealed as a seeder stores it: { locator, seq, nonce, ciphertext, signKey, sig }.
// The signature covers locator, seq, nonce and ciphertext, and the locator is
// the AEAD's additional data, so a ciphertext cannot be moved to another
// address.

const b4a = require('b4a')
const sodium = require('sodium-universal')
const { normaliseMnemonic, validateMnemonic } = require('@peerloom/device-link/identity')
const { hash, signed, checkSealed, topicOf, signClaim, MAX_BYTES } = require('./keyringRecord')

const NS = {
  root: 'pearnote/keyring/root/1',
  locator: 'pearnote/keyring/locator/1',
  sign: 'pearnote/keyring/sign/1',
  box: 'pearnote/keyring/box/1'
}
const KEY = /^[0-9a-f]{64}$/
const GROUP_ID = /^[A-Za-z0-9_-]{43}$/
const hex = (buf) => b4a.toString(buf, 'hex')

function deriveKeys (mnemonic) {
  const words = normaliseMnemonic(String(mnemonic || ''))
  if (!validateMnemonic(words)) throw new Error('Not a valid recovery phrase')
  const seed = b4a.alloc(32)
  sodium.crypto_generichash(seed, b4a.from(words))
  const root = hash(seed, NS.root)
  const locator = hash(root, NS.locator)
  const signKeyPair = { publicKey: b4a.alloc(sodium.crypto_sign_PUBLICKEYBYTES), secretKey: b4a.alloc(sodium.crypto_sign_SECRETKEYBYTES) }
  sodium.crypto_sign_seed_keypair(signKeyPair.publicKey, signKeyPair.secretKey, hash(root, NS.sign))
  return { locator, topic: topicOf(locator), signKeyPair, boxKey: hash(root, NS.box) }
}

// Only the fields above, checked; null when it is neither a notebook nor off.
function clean (k) {
  if (!k || typeof k !== 'object' || k.v !== 1) return null
  if (k.off === true) return { v: 1, off: true }
  const n = k.notebook
  if (!n || typeof n !== 'object' || !GROUP_ID.test(n.groupId || '') || !KEY.test(n.groupKey || '') || !KEY.test(n.encryptionKey || '') || !KEY.test(n.bootstrap || '') || !Number.isSafeInteger(n.since)) return null
  return { v: 1, notebook: { groupId: n.groupId, groupKey: n.groupKey, encryptionKey: n.encryptionKey, bootstrap: n.bootstrap, since: n.since } }
}

function seal (keyring, keys, seq) {
  const value = clean(keyring)
  if (!value) throw new Error('not a keyring')
  if (!Number.isSafeInteger(seq) || seq < 1) throw new Error('seq must be a positive integer')
  const plain = b4a.from(JSON.stringify(value))
  const nonce = b4a.alloc(sodium.crypto_aead_xchacha20poly1305_ietf_NPUBBYTES)
  sodium.randombytes_buf(nonce)
  const ciphertext = b4a.alloc(plain.length + sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES)
  sodium.crypto_aead_xchacha20poly1305_ietf_encrypt(ciphertext, plain, keys.locator, null, nonce, keys.boxKey)
  if (ciphertext.length > MAX_BYTES) throw new Error('Too large to back up')
  const sig = b4a.alloc(sodium.crypto_sign_BYTES)
  sodium.crypto_sign_detached(sig, signed(keys.locator, seq, nonce, ciphertext), keys.signKeyPair.secretKey)
  return { locator: hex(keys.locator), seq, nonce: b4a.toString(nonce, 'base64'), ciphertext: b4a.toString(ciphertext, 'base64'), signKey: hex(keys.signKeyPair.publicKey), sig: hex(sig) }
}

// The keyring in a sealed version, or null when it does not open with these
// keys.
function open (rec, keys) {
  const bytes = checkSealed(rec)
  if (!bytes) return null
  if (!b4a.equals(bytes.locator, keys.locator) || !b4a.equals(bytes.signKey, keys.signKeyPair.publicKey)) return null
  const plain = b4a.alloc(bytes.ciphertext.length - sodium.crypto_aead_xchacha20poly1305_ietf_ABYTES)
  try {
    sodium.crypto_aead_xchacha20poly1305_ietf_decrypt(plain, null, bytes.ciphertext, keys.locator, bytes.nonce, keys.boxKey)
  } catch { return null }
  try { return clean(JSON.parse(b4a.toString(plain))) } catch { return null }
}

// Should this device write `mine` over `stored`? Not when it is off, not when
// it already names this notebook, and not when it names another notebook that
// became current later (this device did not follow an "Edit here" copy).
// Turning it off always writes, unless it is off already.
function shouldWrite (stored, mine) {
  if (mine.off) return !(stored && stored.off)
  if (!stored) return true
  if (stored.off) return false
  if (stored.notebook.groupId === mine.notebook.groupId) return false
  return stored.notebook.since <= mine.notebook.since
}

module.exports = { deriveKeys, seal, open, clean, shouldWrite, signClaim, topicOf }
