// IPC bridge to the shell and worklet, the suite's window.pear shape. The UI
// posts { id, method, args } through ReactNativeWebView; the shell answers
// with window.__pearResponse and pushes events with window.__pearEvent.

import { SCENE, sceneCall, installScreenshotEnv } from './screenshot.js'

// Store screenshot mode (screenshot.js): made-up answers instead of the
// worklet and the shell.
if (SCENE != null) installScreenshotEnv()

const pending = new Map()
// Not from 1: a late answer to the page before a reload would match a call of
// this one.
let nextId = Date.now()
const listeners = new Map()

if (typeof window !== 'undefined') {
  window.__pearResponse = (msg) => {
    const p = pending.get(msg.id)
    if (!p) return
    pending.delete(msg.id)
    if (msg.error) p.reject(new Error(msg.error))
    else p.resolve(msg.result)
  }
  window.__pearEvent = (name, data) => {
    for (const fn of listeners.get(name) || []) { try { fn(data) } catch {} }
  }
}

const CALL_TIMEOUT_MS = 30_000
// These wait on a system screen (the file picker, the share sheet, the unlock).
const UNBOUNDED = new Set(['shell:pickFiles', 'shell:pickFolder', 'shell:listFolder', 'shell:pickPicture', 'shell:shareFile', 'shell:savePdf', 'shell:share', 'shell:phrase', 'shell:lock:set', 'device:startPairing', 'device:consumePairLink', 'device:answerPairing', 'device:restore', 'device:remove', 'seeder:pair', 'restore:editHere', 'shell:restart'])

export function call (method, args) {
  if (SCENE != null) return sceneCall(method, args || {})
  if (typeof window === 'undefined' || !window.ReactNativeWebView) return Promise.reject(new Error('not running inside the app'))
  return new Promise((resolve, reject) => {
    const id = nextId++
    const timer = UNBOUNDED.has(method) ? null : setTimeout(() => { if (pending.delete(id)) reject(new Error('PearNote is taking too long. Try again in a moment.')) }, CALL_TIMEOUT_MS)
    pending.set(id, {
      resolve: (r) => { clearTimeout(timer); resolve(r) },
      reject: (e) => { clearTimeout(timer); reject(e) },
    })
    window.ReactNativeWebView.postMessage(JSON.stringify({ id, method, args: args || {} }))
  })
}

export function on (event, fn) {
  if (!listeners.has(event)) listeners.set(event, new Set())
  listeners.get(event).add(fn)
  return () => listeners.get(event).delete(fn)
}

// Every tap on a button buzzes (suite design rule). A button can ask for
// another kind with data-haptic="warn" or "success".
export function installHaptics () {
  document.addEventListener('click', (e) => {
    const el = e.target && e.target.closest && e.target.closest('button, [role=button], input[type=checkbox]')
    if (!el) return
    call('shell:haptic', { kind: el.getAttribute('data-haptic') || 'light' }).catch(() => {})
  }, true)
}
