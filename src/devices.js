// Own devices (wire protocol §1 and §7): the recovery phrase and linking a
// second phone or a computer, on @peerloom/device-link.
//
// device-link keeps the person's identity (the 12-word recovery phrase) and a
// small personal base holding only the device roster. Linking hands the new
// device the phrase and, through the group plugin, the notebook's keys, once
// the person taps Link and both devices show the same number (confirmLink). The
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
const bringing = require('./bring')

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

// The phrase in memory, per engine (tests run two devices in one process), this
// device's name for the question on the other one and whether the person is
// linking with a code here (`scanned`, no number while restoring).
const phrases = new WeakMap()
function phraseFor (ctx) {
  let st = phrases.get(ctx.engine)
  if (!st) { st = { mnemonic: null, provisioned: false, unreadable: false, name: '', scanned: false }; phrases.set(ctx.engine, st) }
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
      const id = await bringing.notebookToShare(ctx)
      const rec = id ? (await ctx.localDb.get('groups:joined:' + id).catch(() => null))?.value : null
      if (!rec || !rec.groupKey) return []
      return [{ groupId: rec.groupId, groupKey: rec.groupKey, encryptionKey: rec.encryptionKey, bootstrap: rec.bootstrap, name: rec.name || '', notebook: true }]
    },
    // The new device: open that notebook in place of its own empty one, or
    // add its own notes to it first (src/bring.js).
    async seedGroups (groups) {
      const g = (groups || []).find((x) => x && x.notebook && x.groupId && x.groupKey)
      if (!g) return
      if (!ctx.bases.get(g.groupId)) {
        await ctx.joinGroup({ inviteKey: defaultEncodeInvite({ groupId: g.groupId, groupKey: g.groupKey, encryptionKey: g.encryptionKey, bootstrap: g.bootstrap, name: g.name }), announce: true })
      }
      const has = await notes.holding(ctx)
      if (has.notes || (!bringing.dropsTrash(ctx) && (has.trash || has.vaults))) await bringing.begin(ctx, g.groupId)
      else await notes.useNotebook(ctx, g.groupId)
    },
    // Core's pair hello admits the new device on the notebook.
    grantGroupWriter () {},
  }
}

// device-link events the page gets (src/ui/LinkConfirm.jsx).
const TO_PAGE = new Set(['pairingConfirm', 'pairingConfirmGone', 'pairingFailed', 'paired'])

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
      confirmLink: true,
      deviceName: () => st.name,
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
        if (TO_PAGE.has(event) || (event === 'pairingNumber' && st.scanned)) { try { ctx.emit(event, data) } catch {} }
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
  try { restore.listen(ctx, phraseFor(ctx).mnemonic, dl.identityPublicKeyHex, () => makeCode(ctx, { confirmed: true })) } catch {}
}

const pairings = new WeakMap()

// A link for one device that works for ten minutes. `confirmed`: for a restore
// allowed here, so it links without asking again and is never shown.
async function makeCode (ctx, { confirmed = false } = {}) {
  await notes.notebook(ctx)
  const dl = await getDeviceLink(ctx)
  if (!dl.isEnabled) await dl.enable()
  const inv = await dl.startPairing({ confirmed })
  const expiresMs = Math.min(Number(inv.expiresAt) || Infinity, Date.now() + PAIR_TTL_MS)
  const old = pairings.get(ctx.engine)
  if (old) clearTimeout(old)
  const timer = setTimeout(() => { try { if (dl.getPairingStatus().active) dl.cancelPairing() } catch {} }, Math.max(0, expiresMs - Date.now()))
  if (typeof timer.unref === 'function') timer.unref()
  pairings.set(ctx.engine, timer)
  return { url: encodePairLink({ topic: inv.topicHex, handshake: inv.handshakeHex, identity: inv.identityHex, expiresMs, v: inv.v }), expiresAt: expiresMs }
}

const NO_LINK = {
  pending: 'This device is still adding its notes to your other device. Try again when that is done.',
  linked: 'This device is already linked to another one. Tap Link another here, and scan the code with your new device.',
  shared: 'This device has a note you share with someone. Tap Link another here, and scan the code with your other device.',
  old: 'This device has notes from a notebook it is not part of any more, so it cannot be linked.',
  trash: 'This device still has notes in its Trash.',
}

// Its notebook is one it cannot write in (any more).
const isOld = async (ctx) => !(await notes.notebook(ctx)).base.writable || await move.isRemoved(ctx)

// Why a device with these notes cannot join another one's notebook, or null.
async function noLink (ctx, has) {
  if (await bringing.pending(ctx)) return 'pending'
  if (!has.notes && !has.trash && !has.vaults) return null
  if (await isOld(ctx)) return has.notes ? 'old' : has.trash ? 'trash' : null
  const { base } = await notes.notebook(ctx)
  if (base.system.members > 1 && (await (await getDeviceLink(ctx)).listLinkedDevices()).some((d) => !d.self)) return 'linked'
  return has.shared ? 'shared' : null
}

function readLink (url) {
  let parsed
  try { parsed = parsePairLink(url) } catch { throw new Error('This is not a PearNote link from your other device.') }
  if (pairLinkExpired(parsed)) throw new Error('This code has run out. Make a new one on your other device.')
  return parsed
}

// What this device has goes to the other device's notebook (seedGroups).
// `dropTrash`: not its trash and empty vaults, when restoring or when its
// notebook is an old one. { cancelled: true } when the person cancels here.
async function linkTo (ctx, parsed, dropTrash = false) {
  const dl = await getDeviceLink(ctx)
  let timer = null
  const timeout = new Promise((_resolve, reject) => {
    const check = () => {
      // While the number shows, the other device waits for the person.
      if (dl.getPairingStatus().number) { timer = setTimeout(check, CONSUME_TIMEOUT_MS); return }
      reject(new Error('Could not reach your other device. Check PearNote is open on both and both are online, then try again.'))
      try { dl.cancelPairing() } catch {}
    }
    timer = setTimeout(check, CONSUME_TIMEOUT_MS)
  })
  bringing.setLinking(ctx, { dropTrash })
  try { await Promise.race([dl.consumePairLink(parsed), timeout]) } catch (e) {
    if (e?.code === 'stopped') return { cancelled: true }
    if (/expired/.test(e?.message)) throw new Error('This code has run out. Make a new one on your other device.')
    throw e
  } finally {
    clearTimeout(timer)
    bringing.setLinking(ctx, null)
  }
  return { ok: true }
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

  // The device that has the notebook: a link to show as a QR. This device
  // asks before it links: 'pairingConfirm', answered with device:answerPairing.
  'device:startPairing': async (_args, ctx) => makeCode(ctx),

  // What LinkConfirm shows when the page was loaded again: the open question
  // (this device has the notes) or the number (this is the new device).
  'device:pairingStatus': async (_args, ctx) => {
    const { confirm = null, number = null } = links.has(ctx.engine) ? (await getDeviceLink(ctx)).getPairingStatus() : {}
    return { confirm, number: phraseFor(ctx).scanned ? number : null }
  },

  // The person's answer to 'pairingConfirm'. No closes the code for good.
  'device:answerPairing': async ({ id, yes } = {}, ctx) => {
    const ok = await (await getDeviceLink(ctx)).answerPairing(id, yes === true)
    if (yes !== true) ctx.emit('pairingFailed', { code: 'cancelled' })
    return { ok }
  },

  'device:cancelPairing': async (_args, ctx) => {
    try { const dl = await getDeviceLink(ctx); if (dl.getPairingStatus().active) dl.cancelPairing() } catch {}
    const t = pairings.get(ctx.engine)
    if (t) clearTimeout(t)
    pairings.delete(ctx.engine)
    return { ok: true }
  },

  // What linking this device would take along, for the question before it:
  // { notes, trash, why }, `why` when it cannot be linked (NO_LINK). With
  // 'trash' it can, once the person says the trash can go (`dropTrash`).
  // With 'shared', `shared` is that note's title.
  'notebook:toBring': async (_args, ctx) => {
    const has = await notes.holding(ctx)
    const why = await noLink(ctx, has)
    const shared = why === 'shared' ? (await notes.noteDoc(ctx, (await notes.spaceOf(ctx, has.shared)).base.view, has.shared)).sum.title : null
    return { notes: has.notes, trash: has.trash, why, ...(why === 'shared' ? { shared } : {}) }
  },

  // The new device reads the link. Its own notes are added to the other
  // device's, which the person has to agree to (`bring`). The other device asks
  // first and shows `phoneName` there.
  'device:consumePairLink': async ({ url, bring, dropTrash, phoneName } = {}, ctx) => {
    const parsed = readLink(url)
    const has = await notes.holding(ctx)
    const why = await noLink(ctx, has)
    if (why && !(why === 'trash' && dropTrash === true)) throw new Error(NO_LINK[why])
    if ((has.notes || has.trash) && bring !== true) throw new Error('This device already has notes.')
    const st = phraseFor(ctx)
    st.name = typeof phoneName === 'string' ? phoneName : ''
    st.scanned = true
    try { return await linkTo(ctx, parsed, await isOld(ctx)) } finally {
      st.scanned = false
      ctx.emit('pairingNumber', { number: null })
    }
  },

  // A new device with the recovery phrase: ask one of the person's other
  // devices, which must allow it, then link as with a scanned code.
  // At the same time, look for the notes on a seeder (src/restoring.js):
  // whichever answers first. From a seeder they are read-only until another
  // own device is online or the person taps Edit here.
  'device:restore': async ({ words, dropTrash } = {}, ctx) => {
    // Restoring replaces this device's notebook. With notes only in the trash
    // the page asks first, then calls again with `dropTrash`.
    const has = await notes.holding(ctx)
    if (await bringing.pending(ctx)) throw new Error(NO_LINK.pending)
    if (has.notes) throw new Error('This device already has notes in the vault "' + has.vault + '". Only a device with no notes can be restored.')
    if (has.trash && dropTrash !== true) return { ok: false, trash: true }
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
    return linkTo(ctx, readLink(first.url), true)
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
    await bringing.refuseWhileBringing(ctx)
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
