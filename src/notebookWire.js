// The notebook base's apply rules (proposals/2026-12-13-wire-protocol.md §3).
// One notebook per person, written only by their own devices. Every op is
// JSON with `type` and `v`. `apply` never reads the clock: `created` and `at`
// are the writer's clock, used for sorting and the 30-day trash only.
//
// The decision (`notebookDecision`) is pure so it unit-tests without a base;
// `applyNotebookOp` turns an accepted op into view writes.

const b4a = require('b4a')
const sodium = require('sodium-universal')

const WIRE_VERSION = 1
const ID = /^[0-9a-f]{32}$/
const MAX_NAME = 80
const MAX_Y = 4 * 1024 * 1024 // base64 chars of one Yjs update

const isId = (s) => typeof s === 'string' && ID.test(s)
const isTime = (n) => Number.isSafeInteger(n) && n > 0

// 'accept', 'skip' or 'future' (a newer wire version this build cannot read).
const HEX64 = /^[0-9a-f]{64}$/
const isHex64 = (s) => typeof s === 'string' && HEX64.test(s)
// Core's group ids are 32 random bytes as base64url.
const isGroupId = (s) => typeof s === 'string' && /^[A-Za-z0-9_-]{43}$/.test(s)
const MAX_SEALED = 64

// A profile (proposals/2026-12-14-profiles.md): a name of up to 60
// characters and a picture of at most 16 KB, JPEG or PNG, with its
// BLAKE2b-256 hash.
const MAX_PROFILE_NAME = 60
const MAX_AVATAR = 16 * 1024
const isProfileName = (s) => typeof s === 'string' && s.length <= MAX_PROFILE_NAME && s === s.trim()
function validAvatar (a) {
  if (a === null) return true
  if (!a || typeof a !== 'object' || !['image/jpeg', 'image/png'].includes(a.mime) || !isHex64(a.hash) || typeof a.data !== 'string' || a.data.length > Math.ceil(MAX_AVATAR / 3) * 4) return false
  const bytes = b4a.from(a.data, 'base64')
  if (!bytes.length || bytes.length > MAX_AVATAR) return false
  const jpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff
  const png = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  if (a.mime === 'image/jpeg' ? !jpeg : !png) return false
  const hash = b4a.alloc(32)
  sodium.crypto_generichash(hash, bytes)
  return b4a.toString(hash, 'hex') === a.hash
}

// A move to a new base (amendment 2026-12-13): where it is, and its
// encryption key sealed to each device that stays, keyed by core identity.
function validMove (op) {
  const nb = op.newBase
  if (!nb || typeof nb !== 'object' || !isGroupId(nb.groupId) || !isHex64(nb.groupKey) || !isHex64(nb.bootstrap)) return false
  if (!op.sealed || typeof op.sealed !== 'object') return false
  const keys = Object.keys(op.sealed)
  if (keys.length > MAX_SEALED) return false
  if (op.copied !== undefined && !(Number.isSafeInteger(op.copied) && op.copied > 0)) return false
  return keys.every((k) => isHex64(k) && typeof op.sealed[k] === 'string' && op.sealed[k].length > 0 && op.sealed[k].length <= 200) && isTime(op.at)
}

// A vault's name and theme (proposals/2026-12-16-vaults.md §2).
const MAX_VAULT_NAME = 60
const THEMES = ['phone', 'light', 'dark']
// A vault's look (proposals/2026-12-16-vault-looks.md); none means pear.
const LOOKS = ['pear', 'sea', 'paper', 'slate']
const isVaultName = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_VAULT_NAME && s === s.trim()

// A word the spellchecker leaves alone (proposals/2026-12-18-spelling-dictionaries.md):
// in this base's vault, in every vault (`all`) or in one note. Rows are keyed
// by the encoded word: range() stops at U+00FF, so a Cyrillic word as it is
// would be missed.
const MAX_WORD = 60
const cleanWord = (s) => String(s || '').normalize('NFC').replace(/\u2019/g, "'").toLowerCase()
function wordKey (word) {
  try { return encodeURIComponent(word) } catch { return null } // half a surrogate pair
}
const isWord = (s) => typeof s === 'string' && s.length > 0 && s.length <= MAX_WORD && !/\s/.test(s) && s === cleanWord(s) && wordKey(s) !== null
const wordPrefix = ({ all, note } = {}) => note ? 'word-note/' + note + '/' : all ? 'word-all/' : 'word/'

function notebookDecision (op, { noteExists = false, tagExists = false, moved = false, vaultExists = false } = {}) {
  if (!op || typeof op !== 'object' || typeof op.type !== 'string') return 'skip'
  if (op.v !== WIRE_VERSION) return Number.isSafeInteger(op.v) && op.v > WIRE_VERSION ? 'future' : 'skip'
  switch (op.type) {
    case 'note':
      return isId(op.note) && isTime(op.created) && !noteExists ? 'accept' : 'skip'
    case 'y':
      return isId(op.note) && noteExists && typeof op.data === 'string' && op.data.length > 0 && op.data.length <= MAX_Y && (op.at === undefined || isTime(op.at)) ? 'accept' : 'skip'
    case 'pin':
      return isId(op.note) && noteExists && typeof op.on === 'boolean' ? 'accept' : 'skip'
    case 'trash':
      return isId(op.note) && noteExists && (op.at === null || isTime(op.at)) ? 'accept' : 'skip'
    case 'purge':
      return isId(op.note) && noteExists ? 'accept' : 'skip'
    case 'tag':
      if (!isId(op.tag)) return 'skip'
      if (op.deleted === true) return tagExists ? 'accept' : 'skip'
      return typeof op.name === 'string' && op.name.trim() && op.name.length <= MAX_NAME && typeof op.colour === 'string' && op.colour.length <= 20 ? 'accept' : 'skip'
    case 'tagged':
      return isId(op.note) && isId(op.tag) && noteExists && tagExists && typeof op.on === 'boolean' ? 'accept' : 'skip'
    case 'move':
      return !moved && validMove(op) ? 'accept' : 'skip'
    case 'shared':
      return isId(op.note) && noteExists && isGroupId(op.baseId) && isHex64(op.topicKey) && isHex64(op.bootstrap) && isHex64(op.encryptionKey) && ['owner', 'editor', 'viewer', 'removed'].includes(op.role) ? 'accept' : 'skip'
    case 'seeder':
      return isHex64(op.seederKey) && typeof op.on === 'boolean' ? 'accept' : 'skip'
    case 'keyring':
      return op.off === true ? 'accept' : 'skip'
    case 'profile':
      return isProfileName(op.name) && validAvatar(op.avatar) && isTime(op.at) ? 'accept' : 'skip'
    case 'vault':
      // Made once with its keys; after that only `deleted` changes ({ at },
      // or null to restore it).
      if (!isId(op.vault)) return 'skip'
      if (op.deleted !== undefined && op.deleted !== null && !(op.deleted && typeof op.deleted === 'object' && isTime(op.deleted.at))) return 'skip'
      if (vaultExists) return op.deleted !== undefined ? 'accept' : 'skip'
      return isGroupId(op.baseId) && isHex64(op.topicKey) && isHex64(op.bootstrap) && isHex64(op.encryptionKey) ? 'accept' : 'skip'
    case 'settings':
      return isVaultName(op.name) && THEMES.includes(op.theme) && (op.look === undefined || LOOKS.includes(op.look)) ? 'accept' : 'skip'
    case 'word':
      if (!isWord(op.word) || typeof op.on !== 'boolean' || (op.all !== undefined && op.all !== true)) return 'skip'
      if (op.note === undefined) return 'accept'
      return op.all === undefined && isId(op.note) && noteExists ? 'accept' : 'skip'
    case 'filed':
      return isId(op.note) && noteExists && (op.vault === 'main' || isId(op.vault)) ? 'accept' : 'skip'
    default:
      return 'skip'
  }
}

const noteKey = (id) => 'note/' + id
const tagKey = (id) => 'tag/' + id
const yPrefix = (id) => 'y/' + id + '/'
const taggedPrefix = (id) => 'tagged/' + id + '/'
const range = (prefix) => ({ gte: prefix, lt: prefix + '\xff' })

async function deleteRange (view, prefix) {
  const keys = []
  for await (const e of view.createReadStream(range(prefix))) keys.push(e.key)
  for (const k of keys) await view.del(k)
}

async function applyNotebookOp (op, ctx) {
  const { view, node, emit } = ctx
  const note = op && isId(op.note) ? op.note : null
  const tag = op && isId(op.tag) ? op.tag : null
  const noteExists = note ? !!(await view.get(noteKey(note))) : false
  const tagRow = tag ? (await view.get(tagKey(tag)))?.value : null
  const tagExists = !!tagRow && !tagRow.deleted
  const moved = op && op.type === 'move' ? !!(await view.get('moved')) : false
  const vaultRow = op && op.type === 'vault' && isId(op.vault) ? (await view.get('vault/' + op.vault))?.value : null
  const vaultExists = !!vaultRow
  const decision = notebookDecision(op, { noteExists, tagExists, moved, vaultExists })
  if (decision === 'future') { if (emit) emit('notebook:future', { type: op.type, v: op.v }); return }
  if (decision !== 'accept') return

  switch (op.type) {
    case 'note':
      await view.put(noteKey(note), { created: op.created, v: WIRE_VERSION })
      break
    case 'y': {
      const writer = node && node.from && node.from.key ? b4a.toString(node.from.key, 'hex') : 'local'
      const seq = node && Number.isSafeInteger(node.length) ? node.length : 0
      await view.put(yPrefix(note) + writer + '/' + String(seq).padStart(12, '0'), op.at ? { data: op.data, at: op.at } : { data: op.data })
      break
    }
    case 'pin':
      await view.put('pin/' + note, { on: op.on })
      break
    case 'trash':
      if (op.at === null) await view.del('trash/' + note)
      else await view.put('trash/' + note, { at: op.at })
      break
    case 'purge':
      await view.del(noteKey(note))
      await view.del('pin/' + note)
      await view.del('trash/' + note)
      await deleteRange(view, taggedPrefix(note))
      await deleteRange(view, yPrefix(note))
      await view.del('shared/' + note)
      await view.del('filed/' + note)
      await deleteRange(view, wordPrefix({ note }))
      break
    case 'tag':
      await view.put(tagKey(tag), op.deleted ? { deleted: true } : { name: op.name.trim(), colour: op.colour })
      break
    case 'tagged':
      await view.put(taggedPrefix(note) + tag, { on: op.on })
      break
    case 'move':
      await view.put('moved', { newBase: op.newBase, sealed: op.sealed, at: op.at, ...(op.copied ? { copied: op.copied } : {}) })
      break
    case 'shared':
      await view.put('shared/' + note, { baseId: op.baseId, topicKey: op.topicKey, bootstrap: op.bootstrap, encryptionKey: op.encryptionKey, role: op.role })
      break
    case 'seeder':
      if (op.on) await view.put('seeder/' + op.seederKey, { on: true })
      else await view.del('seeder/' + op.seederKey)
      break
    case 'keyring':
      await view.put('keyring', { off: true })
      break
    case 'profile':
      await view.put('profile', { name: op.name, avatar: op.avatar, at: op.at })
      break
    case 'vault': {
      const k = vaultRow || op
      const deleted = op.deleted !== undefined ? op.deleted : vaultRow && vaultRow.deleted
      await view.put('vault/' + op.vault, { baseId: k.baseId, topicKey: k.topicKey, bootstrap: k.bootstrap, encryptionKey: k.encryptionKey, ...(deleted ? { deleted: { at: deleted.at } } : {}) })
      break
    }
    case 'settings':
      {
        // An op without a look keeps the one stored.
        const look = op.look || (await view.get('settings'))?.value?.look
        await view.put('settings', { name: op.name, theme: op.theme, ...(look ? { look } : {}) })
      }
      break
    case 'word': {
      const key = wordPrefix(op) + wordKey(op.word)
      if (op.on) await view.put(key, { word: op.word })
      else await view.del(key)
      break
    }
    case 'filed':
      await view.put('filed/' + note, { vault: op.vault })
      break
  }
}

module.exports = {
  WIRE_VERSION,
  LOOKS,
  MAX_Y,
  notebookDecision,
  applyNotebookOp,
  isId,
  isProfileName,
  validAvatar,
  MAX_PROFILE_NAME,
  isVaultName,
  MAX_VAULT_NAME,
  noteKey,
  tagKey,
  yPrefix,
  taggedPrefix,
  isWord,
  cleanWord,
  wordKey,
  wordPrefix,
  range,
}
