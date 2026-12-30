// Opt-in backup to a PeerLoom Seeder (proposals/2026-12-13-wire-protocol.md
// §10; port of PearCare's src/seeders.js). Off until the person pairs a
// seeder in Menu > Connection.
//
// Which seeders back up which base on this device:
//   - The notebook: the seeders in its `seeder/` rows, so every own device
//     uses the seeders any of them paired.
//   - A shared note's base: those same seeders, plus the seeders any member
//     listed in the note base's `seeder/` rows, so a member catches up from
//     them while the others are offline. Owner and editor devices list their
//     own seeders there; a viewer cannot write, so its seeders back the note
//     up without being listed.
//   - Nothing else (an old base after a move, a note you were removed from).
// Each base's picture cores go to the same seeders as the base.
//
// A seeder only gets core keys and encrypted blocks: the bootstrap and core
// keys, never encryptionKey or topicKey.

const b4a = require('b4a')
const { createSeeding } = require('@peerloom/core/seeding')
const { relayingDht } = require('./relay')
const keyring = require('./keyring')

const HEX64 = /^[0-9a-f]{64}$/
const PICTURES_MS = 10000
const instances = new WeakMap() // engine -> { seeding, ... }
const hex = (b) => b4a.toString(b, 'hex')
const notesOwn = () => require('./notes').own
const pictures = () => require('./pictures')

function cleanKeys (list) {
  return [...new Set((list || []).filter((k) => typeof k === 'string' && HEX64.test(k)))].sort()
}

async function rowKeys (view, prefix) {
  const out = []
  for await (const e of view.createReadStream({ gte: prefix, lt: prefix + '\xff' })) out.push(e.key.slice(prefix.length))
  return cleanKeys(out)
}

// The seeders this person uses: the notebook's `seeder/` rows, and the
// seeders this device paired (a device restored from a seeder pairs it before
// the notebook's rows arrive).
async function ownSeeders (ctx) {
  const id = await notesOwn().notebookId(ctx)
  const base = id && ctx.bases.get(id)
  const listed = base ? await rowKeys(base.view, 'seeder/') : []
  const paired = (await getSeeding(ctx.engine || ctx).paired().catch(() => [])).map((p) => p.seederKey)
  return cleanKeys([...listed, ...paired])
}

async function seedersFor (ctx, id, base) {
  const nbId = await notesOwn().notebookId(ctx)
  if (id === nbId) return ownSeeders(ctx)
  // A vault's base (proposals/2026-12-16-vaults.md): backed up like the notebook.
  const nbBase = nbId && ctx.bases.get(nbId)
  if (nbBase) for await (const e of nbBase.view.createReadStream({ gte: 'vault/', lt: 'vault/\xff' })) if (e.value.baseId === id) return ownSeeders(ctx)
  const note = (await base.view.get('note').catch(() => null))?.value
  if (!note || (await base.view.get('moved').catch(() => null))) return []
  const nb = nbId && ctx.bases.get(nbId)
  const row = nb && (await nb.view.get('shared/' + note.noteId).catch(() => null))?.value
  if (!row || row.baseId !== id || row.role === 'removed') return []
  return cleanKeys([...(await ownSeeders(ctx)), ...(await rowKeys(base.view, 'seeder/'))])
}

// Picture cores ride along with their base, registered again when one grows.
// Core seeding starts over (a new peering) when a seeder is taken off a base,
// so this does too.
async function registerPictures (inst) {
  const { engine, seeding } = inst
  const peering = seeding.peering
  if (!peering) return
  if (inst.peering !== peering) { inst.peering = peering; inst.done.clear() }
  for (const [groupId, base] of engine.bases) {
    const keys = await seedersFor(engine, groupId, base).catch(() => [])
    if (!keys.length) continue
    for (const core of await pictures().coresOf({ engine }, groupId)) {
      const mark = keys.join(',') + '@' + core.length
      const k = hex(core.key)
      if (inst.done.get(k) === mark) continue
      inst.done.set(k, mark)
      peering.addCoreBackground(core, { referrer: base.key, keys: keys.map((x) => b4a.from(x, 'hex')), pick: keys.length })
    }
  }
}

// The keyring (src/keyring.js, proposals/2026-12-14-restore-from-seeder.md)
// on each paired seeder: written when it would change, checked once a minute
// and when poked. `done` remembers what each seeder got this run.
const KEYRING_MS = 60 * 1000
async function syncKeyring (inst) {
  const { engine, seeding } = inst
  const ctx = { engine, localDb: engine.localDb, bases: engine.bases }
  // While a device with notes is being linked, its notebook does not belong
  // with its words (src/bring.js).
  if (await require('./bring').between(ctx)) return
  const mnemonic = require('./devices').phraseFor(ctx).mnemonic
  const paired = await seeding.paired()
  const id = await notesOwn().notebookId(ctx)
  const base = id && engine.bases.get(id)
  if (!mnemonic || !paired.length || !base) return
  const keys = keyring.deriveKeys(mnemonic)
  let mine
  if ((await base.view.get('keyring').catch(() => null))?.value?.off) mine = { v: 1, off: true }
  else {
    const rec = await require('./move').joinedRecord(ctx, id)
    if (!rec || !rec.encryptionKey) return
    mine = keyring.clean({ v: 1, notebook: { groupId: id, groupKey: rec.groupKey, encryptionKey: rec.encryptionKey, bootstrap: rec.bootstrap, since: await notesOwn().notebookSince(ctx) } })
  }
  const mark = JSON.stringify(mine)
  const locator = hex(keys.locator)
  for (const { seederKey } of paired) {
    if (inst.keyrings.get(seederKey) === mark) continue
    try {
      const got = await seeding.ask(seederKey, { t: 'keyring-get', locator }, 15000)
      if (keyring.shouldWrite(got.rec ? keyring.open(got.rec, keys) : null, mine)) {
        const seq = Math.max(Date.now(), ((got.rec && got.rec.seq) || 0) + 1)
        await seeding.ask(seederKey, { t: 'keyring-put', rec: keyring.seal(mine, keys, seq) }, 15000)
      }
      inst.keyrings.set(seederKey, mark)
    } catch {}
  }
}

function runKeyring (inst) {
  if (!inst.keyringRun) inst.keyringRun = syncKeyring(inst).catch(() => {}).finally(() => { inst.keyringRun = null })
  return inst.keyringRun
}

// Check the keyring now (after pairing, a notebook change or turning it off).
function pokeKeyring (engine) {
  const inst = instances.get(engine)
  return inst ? runKeyring(inst) : Promise.resolve()
}

function getSeeding (engine) {
  let inst = instances.get(engine)
  if (!inst) {
    // Seeder dials go direct first, then through the relay (src/relay.js).
    const wrapped = new WeakMap()
    const dhtOf = (dht) => { if (!wrapped.has(dht)) wrapped.set(dht, relayingDht(dht)); return wrapped.get(dht) }
    const seeding = createSeeding({ ctx: engine, app: null, dhtOf, seedersFor: (id, base) => seedersFor(engine, id, base) })
    inst = { engine, seeding, peering: null, done: new Map(), timer: null, keyringTimer: null, keyrings: new Map(), keyringRun: null }
    const start = seeding.start
    seeding.start = () => {
      start()
      if (inst.timer) return
      inst.timer = setInterval(() => registerPictures(inst).catch(() => {}), PICTURES_MS)
      if (inst.timer.unref) inst.timer.unref()
      inst.keyringTimer = setInterval(() => runKeyring(inst), KEYRING_MS)
      if (inst.keyringTimer.unref) inst.keyringTimer.unref()
      setTimeout(() => runKeyring(inst), 0)
    }
    const close = seeding.close
    seeding.close = async () => { clearInterval(inst.timer); clearInterval(inst.keyringTimer); inst.timer = null; await (inst.keyringRun || Promise.resolve()); await close() }
    instances.set(engine, inst)
  }
  return inst.seeding
}

// A base this device stops using (it moved, or this person left or was
// removed): ask each paired seeder to drop it after its 7-day wait.
async function dropBase (ctx, bootstrap) {
  if (!bootstrap) return
  const b = typeof bootstrap === 'string' ? bootstrap : hex(bootstrap)
  const s = getSeeding(ctx.engine || ctx)
  for (const p of await s.paired().catch(() => [])) s.drop(p.seederKey, b).catch(() => {})
}

// Every base this device backs up, for Stop using.
async function seededBootstraps (ctx) {
  const out = []
  for (const [id, base] of ctx.bases) {
    if ((await seedersFor(ctx, id, base).catch(() => [])).length) out.push(hex(base.key))
  }
  return out
}

// List or unlist a seeder on the notebook, and on every note base this device
// can write.
async function listOn (ctx, seederKey, on) {
  const own = notesOwn()
  await own.append(ctx, { type: 'seeder', seederKey, on })
  await listOnNotes(ctx, [seederKey], on)
}

async function listOnNotes (ctx, keys, on) {
  for (const [id, base] of ctx.bases) await listOnBase(ctx, id, base, keys, on)
}

// On one note base, if this device can write it. Off only takes rows this
// person listed.
async function listOnBase (ctx, id, base, keys, on) {
  const note = (await base.view.get('note').catch(() => null))?.value
  if (!note || !base.writable || (await base.view.get('moved').catch(() => null))) return
  const me = hex((await require('./share').identity(ctx)).publicKey)
  for (const seederKey of keys) {
    const row = (await base.view.get('seeder/' + seederKey).catch(() => null))?.value
    if (on ? row : !(row && row.addedBy === me)) continue
    await ctx.append(id, require('./noteWire').seederOp(seederKey, on)).catch(() => {})
  }
}

const methods = {
  // Seeders paired on this device plus any another own device added.
  'seeder:list': async (_args, ctx) => {
    const s = getSeeding(ctx.engine)
    const paired = new Map((await s.paired()).map((p) => [p.seederKey, p]))
    const own = await ownSeeders(ctx)
    return [...new Set([...paired.keys(), ...own])].map((k) => ({ seederKey: k, paired: paired.has(k), inUse: own.includes(k) }))
  },

  // Pair with a seeder from its link, then back up everything to it on all
  // own devices.
  'seeder:pair': async ({ link } = {}, ctx) => {
    if (typeof link !== 'string' || !link.trim()) throw new Error('Paste the link the seeder shows')
    const s = getSeeding(ctx.engine)
    s.start()
    const { seederKey } = await s.pair(link.trim(), { app: null })
    await listOn(ctx, seederKey, true)
    s.sweep().catch(() => {})
    pokeKeyring(ctx.engine)
    return { seederKey }
  },

  // Stop using a seeder on every own device, and ask it to drop what it
  // holds after its 7-day wait.
  'seeder:stop': async ({ seederKey } = {}, ctx) => {
    if (typeof seederKey !== 'string' || !HEX64.test(seederKey)) throw new Error('seederKey required')
    const s = getSeeding(ctx.engine)
    const wasPaired = (await s.paired()).some((p) => p.seederKey === seederKey)
    const bootstraps = await seededBootstraps(ctx)
    await listOn(ctx, seederKey, false)
    if (wasPaired) {
      for (const b of bootstraps) s.drop(seederKey, b).catch(() => {})
      await s.forget(seederKey)
    } else s.sweep().catch(() => {})
    return { stopped: true, dropping: wasPaired ? bootstraps.length : 0 }
  },
}

module.exports = { methods, getSeeding, ownSeeders, seedersFor, dropBase, listOnNotes, listOnBase, cleanKeys, pokeKeyring }
