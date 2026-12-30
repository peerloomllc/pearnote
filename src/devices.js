// Own devices (wire protocol §1 and §7): the recovery phrase and linking a
// second phone or a computer, on @peerloom/device-link.
//
// device-link keeps the person's identity (the 12-word recovery phrase) and a
// small personal base holding only the device roster. Linking hands the new
// device the phrase and, through the group plugin, the notebook's keys. The
// new device joins the notebook and core's pair hello makes it a writer.
//
// The phrase lives in the OS keystore, owned by the shell, as in PearCare and
// PearList: the shell hands it in at boot ('device:provisionMnemonic') and
// stores a new one when the worklet sends 'deviceLink:mnemonic'.

const b4a = require('b4a')
const { createDeviceLink } = require('@peerloom/device-link/personal')
const { defaultEncodeInvite } = require('@peerloom/core/engine')
const { encodePairLink, parsePairLink, pairLinkExpired, PAIR_TTL_MS } = require('./pairLink')
const notes = require('./notes').own
const move = require('./move')
const restore = require('./restore')
const restoring = require('./restoring')

const PAIR_CHANNEL = {
  protocol: 'pearnote/device-link/1',
  id: b4a.from('pearnote-device-link-v1'),
  linkScheme: 'pearnote',
}
const CONSUME_TIMEOUT_MS = 90_000
// Extra lookups of the pair topic while linking, about every 10 s until
// CONSUME_TIMEOUT_MS. device-link's default (3, 10, 25, 55, 115 s) left a
// slow first lookup with one retry after 55 s: a link that took 55 s on the
// TCL found the other device on that retry, and one that needed the 115 s
// retry timed out at 90 s.
const PAIR_LOOK_AGAIN_MS = [3000, 4000, 5000, 8000, 10000, 10000, 10000, 10000, 10000, 10000]

// The phrase in memory, per engine (tests run two devices in one process).
const phrases = new WeakMap()
function phraseFor (ctx) {
  let st = phrases.get(ctx.engine)
  if (!st) { st = { mnemonic: null, provisioned: false, unreadable: false }; phrases.set(ctx.engine, st) }
  return st
}

function makeKeystore (ctx) {
  const st = phraseFor(ctx)
  return {
    hasMnemonic: async () => !!st.mnemonic,
    getMnemonic: async () => st.mnemonic,
    setMnemonic: async (m) => { st.mnemonic = m; try { ctx.emit('deviceLink:mnemonic', { mnemonic: m }) } catch {} },
  }
}

// `storeReadable: false` means the shell could not read secure storage. Then
// device-link must not start: starting with no phrase mints a new identity.
function provisionMnemonic (ctx, m, storeReadable = true) {
  const st = phraseFor(ctx)
  st.mnemonic = (typeof m === 'string' && m.trim()) ? m.trim() : null
  st.unreadable = storeReadable === false && !st.mnemonic
  st.provisioned = true
  return !!st.mnemonic
}

function makeGroupPlugin (ctx) {
  return {
    // The device that shows the QR: the notebook's keys, which ride the
    // authenticated pair channel with the recovery phrase.
    async collectGroups () {
      const id = await notes.notebookId(ctx)
      const rec = id ? (await ctx.localDb.get('groups:joined:' + id).catch(() => null))?.value : null
      if (!rec || !rec.groupKey) return []
      return [{ groupId: rec.groupId, groupKey: rec.groupKey, encryptionKey: rec.encryptionKey, bootstrap: rec.bootstrap, name: rec.name || '', notebook: true }]
    },
    // The new device: open that notebook in place of its own empty one.
    async seedGroups (groups) {
      const g = (groups || []).find((x) => x && x.notebook && x.groupId && x.groupKey)
      if (!g) return
      if (!ctx.bases.get(g.groupId)) {
        await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: g.groupId, groupKey: g.groupKey, encryptionKey: g.encryptionKey, bootstrap: g.bootstrap, name: g.name }), announce: true })
      }
      await notes.useNotebook(ctx, g.groupId)
    },
    // Core's pair hello admits the new device on the notebook.
    grantGroupWriter () {},
  }
}

// One device-link per engine, started on first use.
const links = new WeakMap()
function getDeviceLink (ctx) {
  if (!ctx || !ctx.store || !ctx.swarm || !ctx.localDb) return Promise.reject(new Error('PearNote is still starting'))
  const st = phraseFor(ctx)
  if (!st.provisioned) return Promise.reject(new Error('the recovery phrase is not loaded yet'))
  if (st.unreadable) return Promise.reject(new Error('secure storage is unavailable, so linking devices is off for now. Close PearNote and open it again.'))
  let p = links.get(ctx.engine)
  if (p) return p
  let dl = null
  let closed = false
  p = (async () => {
    dl = createDeviceLink({
      store: ctx.store,
      swarm: ctx.swarm,
      localDb: ctx.localDb,
      keystore: makeKeystore(ctx),
      channel: PAIR_CHANNEL,
      platform: '',
      moveLegacyBases: false,
      pairLookAgainDelays: PAIR_LOOK_AGAIN_MS,
      // No personal records: the roster is device-link's own. Needed so
      // removeDevice can move the personal base.
      listRecords: async () => [],
      appPubkey: () => { try { return ctx.identity?.publicKey ? b4a.toString(ctx.identity.publicKey, 'hex') : null } catch { return null } },
      groupPlugin: makeGroupPlugin(ctx),
      onEvent: (event, data) => {
        // Event names only: some events carry keys.
        try { console.warn('[pearnote trace] dl:' + event) } catch {}
        if (event === 'linkedDevicesChanged' || event === 'paired') { try { ctx.emit('devices:changed', {}) } catch {} }
        // A linked device now holds the other device's phrase: listen on its topic.
        if (event === 'paired' && dl) listenForRestore(ctx, dl)
      },
    })
    await dl.start()
    if (closed) { try { await dl.stop() } catch {} throw new Error('the engine closed') }
    listenForRestore(ctx, dl)
    return dl
  })()
  links.set(ctx.engine, p)
  p.catch(() => { if (links.get(ctx.engine) === p) links.delete(ctx.engine) })
  // Stop device-link before the engine closes the store it shares.
  const engine = ctx.engine
  if (engine && typeof engine.close === 'function') {
    const close = engine.close
    engine.close = async (...args) => {
      engine.close = close
      closed = true
      links.delete(engine)
      if (dl) { try { await dl.stop() } catch {} }
      return close(...args)
    }
  }
  return p
}

// Make `words` this device's identity (a restore from a seeder,
// src/restoring.js): device-link starts again with them. Its personal base
// stays this device's own; device-link's identity is only used when linking.
async function useIdentity (ctx, words) {
  const { normaliseMnemonic } = require('@peerloom/device-link/identity')
  const mnemonic = normaliseMnemonic(String(words || ''))
  const p = links.get(ctx.engine)
  links.delete(ctx.engine)
  if (p) { try { const dl = await p; await dl.stop() } catch {} }
  const st = phraseFor(ctx)
  st.mnemonic = mnemonic
  st.unreadable = false
  st.provisioned = true
  try { ctx.emit('deviceLink:mnemonic', { mnemonic }) } catch {}
  await getDeviceLink(ctx)
}

function listenForRestore (ctx, dl) {
  try { restore.listen(ctx, phraseFor(ctx).mnemonic, dl.identityPublicKeyHex, () => methods['device:startPairing']({}, ctx)) } catch {}
}

const pairings = new WeakMap()

// Linking and restoring replace this device's notebook, so one with notes is
// refused. True when its only notes are in the trash and the person has not
// said they can go (`dropTrash`): the page asks, then calls again.
async function askTrash (ctx, dropTrash, rule) {
  const has = await notes.holding(ctx)
  if (has && has.vault) throw new Error('This device already has notes in the vault "' + has.vault + '". ' + rule)
  return !!has && dropTrash !== true
}

const methods = {
  // At boot, from the shell: what secure storage holds (null on a new phone).
  'device:provisionMnemonic': async ({ mnemonic, storeReadable = true } = {}, ctx) => {
    const had = provisionMnemonic(ctx, mnemonic, storeReadable)
    // Start device-link now, so a new phone mints its phrase and a linked one
    // opens its personal base and joins the pair channel.
    getDeviceLink(ctx).catch(() => {})
    return { had }
  },

  // The recovery phrase, for Settings.
  'device:phrase': async (_args, ctx) => {
    await getDeviceLink(ctx)
    const m = phraseFor(ctx).mnemonic
    return { words: m ? m.split(/\s+/) : [] }
  },

  // The device that has the notebook: a link to show as a QR. Ten minutes,
  // one device.
  'device:startPairing': async (_args, ctx) => {
    await notes.notebook(ctx)
    const dl = await getDeviceLink(ctx)
    if (!dl.isEnabled) await dl.enable()
    const inv = await dl.startPairing()
    const expiresMs = Math.min(Number(inv.expiresAt) || Infinity, Date.now() + PAIR_TTL_MS)
    const old = pairings.get(ctx.engine)
    if (old) clearTimeout(old)
    const timer = setTimeout(() => { try { if (dl.getPairingStatus().active) dl.cancelPairing() } catch {} }, Math.max(0, expiresMs - Date.now()))
    if (typeof timer.unref === 'function') timer.unref()
    pairings.set(ctx.engine, timer)
    return { url: encodePairLink({ topic: inv.topicHex, handshake: inv.handshakeHex, identity: inv.identityHex, expiresMs }), expiresAt: expiresMs }
  },

  'device:cancelPairing': async (_args, ctx) => {
    try { const dl = await getDeviceLink(ctx); if (dl.getPairingStatus().active) dl.cancelPairing() } catch {}
    const t = pairings.get(ctx.engine)
    if (t) clearTimeout(t)
    pairings.delete(ctx.engine)
    return { ok: true }
  },

  // The new device reads the link. Only a device with no notes of its own can
  // be linked: its notebook is replaced by the other device's.
  'device:consumePairLink': async ({ url, dropTrash } = {}, ctx) => {
    let parsed
    try { parsed = parsePairLink(url) } catch { throw new Error('This is not a PearNote link from your other device.') }
    if (pairLinkExpired(parsed)) throw new Error('This code has run out. Make a new one on your other device.')
    if (await askTrash(ctx, dropTrash, 'Only a device with no notes can be linked. Export them first, then clear PearNote\'s data.')) return { ok: false, trash: true }
    const dl = await getDeviceLink(ctx)
    let timer = null
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        try { dl.cancelPairing() } catch {}
        reject(new Error('Could not reach your other device. Check PearNote is open on both and both are online, then try again.'))
      }, CONSUME_TIMEOUT_MS)
    })
    try { await Promise.race([dl.consumePairLink(parsed), timeout]) } finally { clearTimeout(timer) }
    return { ok: true }
  },

  // A new device with the recovery phrase: ask one of the person's other
  // devices, which must allow it, then link as with a scanned code.
  // At the same time, look for the notes on a seeder (src/restoring.js):
  // whichever answers first. From a seeder they are read-only until another
  // own device is online or the person taps Edit here.
  'device:restore': async ({ words, dropTrash } = {}, ctx) => {
    if (await askTrash(ctx, dropTrash, 'Only a device with no notes can be restored.')) return { ok: false, trash: true }
    await getDeviceLink(ctx)
    let done = false
    let stopAsk = null
    const stopped = new Promise((resolve) => { stopAsk = resolve })
    const asking = restore.ask(ctx, words, { stopped }).then((url) => { done = true; return { url } })
    const seeding = restoring.fromSeeder(ctx, words, { stopped: () => done }).then((r) => {
      if (!r) return new Promise(() => {})
      done = true
      stopAsk()
      return { seeder: true }
    }, () => new Promise(() => {}))
    const first = await Promise.race([asking, seeding])
    if (first.seeder) return { ok: true, fromSeeder: true }
    return methods['device:consumePairLink']({ url: first.url, dropTrash }, ctx)
  },

  // Restored from a seeder and lost the other devices: copy the notes into a
  // notebook this device can write.
  'restore:editHere': async (_args, ctx) => restoring.editHere(ctx),

  // The person's answer on an own device to a 'restore:request' event.
  'restore:answer': async ({ id, allow } = {}, ctx) => restore.answer(ctx, Number(id), allow === true),

  // Linked devices, this one included.
  'device:list': async (_args, ctx) => {
    const dl = await getDeviceLink(ctx)
    return (await dl.listLinkedDevices()).map((d) => ({ writerKey: d.writerKey, nickname: d.nickname || '', platform: d.platform || '', self: !!d.self }))
  },

  // Remove another device: revoke it on the personal base, then move the
  // notebook to a base only the devices that stay can open (src/move.js),
  // and every note you shared to new keys (src/share.js).
  'device:remove': async ({ writerKey } = {}, ctx) => {
    const dl = await getDeviceLink(ctx)
    const all = await dl.listLinkedDevices()
    const target = all.find((d) => d.writerKey === writerKey)
    if (!target || target.self) throw new Error('That device is not one you can remove here.')
    const stay = all.filter((d) => d.writerKey !== writerKey).map((d) => d.appPubkey).filter((k) => typeof k === 'string' && /^[0-9a-f]{64}$/.test(k))
    const r = await dl.removeDevice(writerKey, { move: true })
    if (!r.revoked && !r.hidden) throw new Error('Could not remove that device. Try again.')
    await move.moveNotebook(ctx, notes, stay)
    // The removed device holds the 12 words: wipe the keyring on the
    // seeders and keep it off (proposals/2026-12-14-restore-from-seeder.md).
    await notes.append(ctx, { type: 'keyring', off: true })
    require('./seeders').pokeKeyring(ctx.engine)
    // Notes you shared move too: the removed device holds your 12 words and
    // could otherwise add itself back to them.
    await require('./share').moveOwnedNotes(ctx)
    // Notes others shared with you: ask their owners to move them, with your
    // new keys sealed to the devices that stay.
    await require('./share').requestRekeys(ctx, stay)
    try { ctx.emit('devices:changed', {}) } catch {}
    return { ok: true }
  },

  // Names this device (device-link only lets a device name itself).
  'device:setNickname': async ({ nickname } = {}, ctx) => {
    const dl = await getDeviceLink(ctx)
    return { ok: !!(await dl.setDeviceNickname(String(nickname || '').trim().slice(0, 40))) }
  },
}

module.exports = { methods, getDeviceLink, phraseFor, useIdentity }
