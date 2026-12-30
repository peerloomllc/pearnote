// Typing on its way to the worklet. It stays here until the worklet has saved
// it: a save that fails is tried again, and meanwhile the notes are also kept
// in a file in PearNote's own folder (shell:keepUnsaved), which the next start
// reads and saves.

import { useEffect, useState } from 'react'
import * as Y from 'yjs'
import { call } from './ipc.js'

const SAVE_DELAY_MS = 400
const RETRY_MS = [1000, 2000, 4000, 8000, 15000, 30000]
// Shown as not saved, and kept in the file, once a save takes this long.
const SAY_AFTER_MS = 4000
const KEEP_AFTER_MS = 1500
// What note:update says when trying again will not help (src/notes.js). The
// first can also mean the vault it moved to has not synced yet.
const LOST = /^(This note is not here any more|You can view this note|You were removed from this note)/
const LOST_AFTER = 5
// The notes' store is shut (a full disk does that) and only opens again when
// the worklet starts afresh.
const SHUT = /clos(ed|ing)|exited|not running/i
const RESTART_MS = 30000

export const toB64 = (u8) => { let s = ''; for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return btoa(s) }
export const fromB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))

const notes = new Map() // id -> { doc, queue: [update], timer, sending, fails, error, since }
const listeners = new Set()
const changed = () => { for (const fn of listeners) fn() }

function entryFor (id, doc) {
  if (!notes.has(id)) notes.set(id, { queue: [], timer: null, sending: null, fails: 0, error: null, since: Date.now() })
  const n = notes.get(id)
  n.doc = doc
  return n
}

// An edit made in the note's document.
export function edited (id, doc, update) {
  const n = entryFor(id, doc)
  n.queue.push(update)
  if (!n.timer) n.timer = setTimeout(() => flush(id), SAVE_DELAY_MS)
  if (n.fails) keepSoon()
}

// The whole note with what is not saved yet, or null when all of it is.
export const unsavedOf = (id) => notes.has(id) ? Y.encodeStateAsUpdate(notes.get(id).doc) : null

// Saves what waits for this note. -> false: it did not work, and is tried
// again by itself.
export async function flush (id) {
  const n = notes.get(id)
  if (!n) return true
  clearTimeout(n.timer)
  n.timer = null
  if (n.sending) return await n.sending ? flush(id) : false
  n.sending = send(id, n)
  const ok = await n.sending
  n.sending = null
  return ok
}

async function send (id, n) {
  const count = n.queue.length
  const slow = [setTimeout(keep, KEEP_AFTER_MS), setTimeout(changed, SAY_AFTER_MS)]
  try {
    await call('note:update', { id, data: toB64(Y.mergeUpdates(n.queue)) })
    n.queue.splice(0, count)
    n.fails = 0
    n.error = null
    n.since = Date.now()
    if (!n.queue.length && notes.get(id) === n) notes.delete(id)
    if (inFile) keep()
    return true
  } catch (e) {
    n.fails++
    n.error = e.message
    clearTimeout(n.timer)
    n.timer = setTimeout(() => flush(id), RETRY_MS[Math.min(n.fails, RETRY_MS.length) - 1])
    // Only with the typing on the disk: then there is room again too.
    keep().then((ok) => { if (ok && SHUT.test(e.message)) restart() })
    return false
  } finally {
    slow.forEach(clearTimeout)
    changed()
  }
}

let restarted = 0
function restart () {
  if (Date.now() - restarted < RESTART_MS) return
  restarted = Date.now()
  call('shell:restart').then(flushAll).catch(() => {})
}

const flushAll = () => Promise.all([...notes.keys()].map(flush))

// --- the file ---------------------------------------------------------------

let inFile = false
let cannotKeep = false
let read = null
let writing = null
let writeAgain = false
let soon = null
const keepSoon = () => { if (!soon) soon = setTimeout(keep, 500) }

// Writes the notes that are not saved yet to the file, or removes it when
// there are none. -> whether that worked.
function keep () {
  clearTimeout(soon)
  soon = null
  writeAgain = true
  if (!writing) writing = write()
  return writing
}
async function write () {
  await readKept()
  let ok = true
  while (writeAgain) {
    writeAgain = false
    const text = notes.size ? JSON.stringify(Object.fromEntries([...notes].map(([id, n]) => [id, toB64(Y.encodeStateAsUpdate(n.doc))]))) : ''
    try { await call('shell:keepUnsaved', { text }); inFile = !!text; ok = true } catch { ok = false }
  }
  writing = null
  cannotKeep = !ok
  changed()
  return ok
}

// What the last run could not save; asked for once, when the page starts.
export function readKept () {
  if (!read) read = call('shell:unsaved').then(({ text }) => { if (text) saveKept(text) }).catch(() => {})
  return read
}
function saveKept (text) {
  inFile = true
  for (const [id, state] of Object.entries(JSON.parse(text))) {
    const update = fromB64(state)
    const doc = notes.has(id) ? notes.get(id).doc : new Y.Doc()
    Y.applyUpdate(doc, update, 'remote')
    entryFor(id, doc).queue.push(update)
    flush(id)
  }
}

// Before the page goes: the computer's shell asks when quitting, and a phone
// may stop the app any time after it is put away.
if (typeof window !== 'undefined') {
  // -> false: something is neither saved nor kept.
  window.__pearLeave = async () => {
    await Promise.race([flushAll(), new Promise((resolve) => setTimeout(resolve, 4000))])
    return !notes.size || keep()
  }
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden || !notes.size) return
    flushAll()
    keep()
  })
}

// --- what the screens show --------------------------------------------------

// { late: some typing is not saved after a while,
//   cannotKeep: nor could it be written to the file,
//   lost: { id, state, error } a note that cannot take it any more }
export function useUnsaved () {
  const [, redraw] = useState(0)
  useEffect(() => {
    const fn = () => redraw((n) => n + 1)
    listeners.add(fn)
    return () => listeners.delete(fn)
  }, [])
  const all = [...notes]
  const lost = all.find(([, n]) => n.fails >= LOST_AFTER && LOST.test(n.error))
  return {
    late: all.some(([, n]) => n.fails >= 3 || Date.now() - n.since >= SAY_AFTER_MS),
    cannotKeep,
    lost: lost ? { id: lost[0], error: lost[1].error, state: () => Y.encodeStateAsUpdate(lost[1].doc) } : null,
  }
}

// The person kept this text another way, or does not want it.
export function forget (id) {
  const n = notes.get(id)
  if (!n) return
  clearTimeout(n.timer)
  notes.delete(id)
  keep()
  changed()
}
