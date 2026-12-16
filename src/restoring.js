// Restoring notes from a seeder with the 12 words, and "Edit here"
// (proposals/2026-12-14-restore-from-seeder.md). Ported in outline from
// PearCal's src/lib/restoring.js.
//
// fromSeeder: look up the seeders announcing the keyring's topic and ask each
// for the keyring, for up to 90 s. With one that opens and is not off: make
// the 12 words this device's identity, claim and pair each seeder that had
// it, and open the notebook with its keys. It is read-only here
// (`restore:readonly`) until an own device is online (core's pair hello then
// lets this one write, as for any device with the notebook's keys), or the
// person taps Edit here.
//
// editHere: copy the read-only notebook into a new one on this device, switch
// to it and write the keyring with it.

const b4a = require('b4a')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const keyring = require('./keyring')

const LOOK_MS = 90 * 1000
const LOOK_GAP_MS = 5000
const READONLY = 'restore:readonly'
const hex = (b) => b4a.toString(b, 'hex')
const seeders = () => require('./seeders')
const notesOwn = () => require('./notes').own

// The seeders announcing a topic.
async function lookup (ctx, topic) {
  const out = new Set()
  for await (const data of ctx.swarm.dht.lookup(topic)) {
    for (const p of data.peers || []) if (p.publicKey) out.add(hex(p.publicKey))
  }
  return [...out]
}

// The newest keyring that opens, and the seeders that had it; null after
// LOOK_MS with none, or when `stopped()`.
async function find (ctx, keys, stopped) {
  const s = seeders().getSeeding(ctx.engine)
  const locator = hex(keys.locator)
  const until = Date.now() + LOOK_MS
  while (Date.now() < until && !stopped()) {
    let best = null
    const holders = []
    for (const seederKey of await lookup(ctx, keys.topic).catch(() => [])) {
      if (stopped()) return null
      const got = await s.ask(seederKey, { t: 'keyring-get', locator }, 15000).catch(() => null)
      const k = got && got.rec ? keyring.open(got.rec, keys) : null
      if (!k) continue
      holders.push(seederKey)
      if (!best || got.rec.seq > best.seq) best = { seq: got.rec.seq, keyring: k }
    }
    if (best) return { keyring: best.keyring, holders }
    await new Promise((resolve) => setTimeout(resolve, LOOK_GAP_MS))
  }
  return null
}

// Resolves { notebook } once the notebook is open read-only, or null when no
// seeder has a keyring for these words (or it is off).
async function fromSeeder (ctx, words, { stopped = () => false } = {}) {
  const keys = keyring.deriveKeys(words)
  const found = await find(ctx, keys, stopped)
  if (!found || stopped() || found.keyring.off) return null
  const nb = found.keyring.notebook
  await require('./devices').useIdentity(ctx, words)
  // Claim each seeder that had it, so it treats this device as paired.
  const s = seeders().getSeeding(ctx.engine)
  const deviceKey = hex(ctx.swarm.keyPair.publicKey)
  for (const seederKey of found.holders) {
    try {
      await s.ask(seederKey, { t: 'keyring-claim', locator: hex(keys.locator), sig: keyring.signClaim(keys.signKeyPair, hex(keys.locator), seederKey, deviceKey) }, 15000)
      await ctx.localDb.put('seeders:' + seederKey, { seederKey, style: 'peerloom', pairedAt: Date.now(), via: 'keyring' })
    } catch {}
  }
  s.start()
  await ctx.localDb.put(READONLY, { groupId: nb.groupId, at: Date.now() })
  if (!ctx.bases.get(nb.groupId)) {
    await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: nb.groupId, groupKey: nb.groupKey, encryptionKey: nb.encryptionKey, bootstrap: nb.bootstrap, name: 'notebook' }), announce: true })
  }
  await notesOwn().useNotebook(ctx, nb.groupId, { since: nb.since })
  s.sweep().catch(() => {})
  return { notebook: nb.groupId }
}

// "Edit here": a new notebook with a copy of every note, as a notebook move
// does (src/move.js), without the `move` op this device cannot append.
async function editHere (ctx) {
  const notes = notesOwn()
  const { groupId: oldId, base: oldBase } = await notes.notebook(ctx)
  if (oldBase.writable) { await ctx.localDb.del(READONLY).catch(() => {}); return { groupId: oldId } }
  await oldBase.update()
  const g = await ctx.createGroup({ name: 'notebook' })
  const move = require('./move')
  await move.copyInto(ctx, oldBase.view, g.groupId, oldId)
  // Vaults are read-only here too: each is copied into a new one.
  await move.moveVaults(ctx, await move.vaultRows(oldBase.view), g.groupId)
  await notes.useNotebook(ctx, g.groupId, { since: Date.now() })
  await ctx.localDb.del(READONLY).catch(() => {})
  seeders().pokeKeyring(ctx.engine)
  return { groupId: g.groupId }
}

module.exports = { fromSeeder, editHere, READONLY }
