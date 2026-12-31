// PearNote's React Native shell: starts the Bare worklet (src/bare.js),
// hosts the WebView UI (src/ui/) and relays IPC between them. Cut down from
// PearCare's shell to what slice 1 needs: no reminders, links or phrase yet.

import { useEffect, useRef, useState } from 'react'
import { View, Platform, StatusBar, BackHandler, Share, Appearance, Keyboard, KeyboardAvoidingView, PermissionsAndroid, Linking, AppState, DeviceEventEmitter, NativeModules, PixelRatio, useWindowDimensions } from 'react-native'
import { WebView } from 'react-native-webview'
import { useSafeAreaInsets } from 'react-native-safe-area-context'
import { Worklet } from 'react-native-bare-kit'
import b4a from 'b4a'
import { Asset } from 'expo-asset'
import * as FileSystem from 'expo-file-system/legacy'
import { Directory, File } from 'expo-file-system'
import * as Haptics from 'expo-haptics'
import * as Print from 'expo-print'
import * as DocumentPicker from 'expo-document-picker'
import * as ImagePicker from 'expo-image-picker'
import * as SecureStore from 'expo-secure-store'
import { uuid } from 'expo-modules-core'
import PhraseWindow from '../src/PhraseWindow'
import { textPercent } from '../src/textSize'
import { lockIsOn, saveLock, canAuthenticate, promptUnlock, LockCover, LOCK_GRACE_MS, type Unlocked } from '../src/AppLock'
import { newShareFile, shareFile, dropCopy, clearOldShared, clearLeftovers } from '../src/shareFile'
import { excludeFromBackup } from '../modules/backup-exclusion'
import { noScreenshots } from '../modules/no-screenshots'
import { takeSiriNotes, onSiriNote } from '../modules/siri-note'
import { requestLocalNetworkPermission } from '../modules/local-network'

// The worklet keeps everything under <documents>/pearnote (appId in src/bare.js).
const APP_STORE_DIR = 'pearnote'
const UNSAVED = FileSystem.documentDirectory! + APP_STORE_DIR + '/unsaved.json'

// The recovery phrase lives in the OS keystore, as in PearCare: handed to the
// worklet at boot, and written here when the worklet makes or receives one.
// A read that fails is reported as unreadable, so the worklet does not mint a
// replacement identity.
const MNEMONIC_STORE_KEY = 'pearnote.deviceLink.mnemonic'
async function loadStoredMnemonic (): Promise<{ readable: boolean, mnemonic: string | null }> {
  try {
    return { readable: true, mnemonic: await SecureStore.getItemAsync(MNEMONIC_STORE_KEY) }
  } catch (e: any) {
    console.warn('[pearnote] recovery phrase not readable: ' + (e?.message ?? String(e)))
    return { readable: false, mnemonic: null }
  }
}
async function storeMnemonic (mnemonic: string) {
  try {
    await SecureStore.setItemAsync(MNEMONIC_STORE_KEY, mnemonic, { keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY })
  } catch (e: any) {
    console.warn('[pearnote] recovery phrase not stored: ' + (e?.message ?? String(e)))
  }
}

// What the page may ask the worklet for. The recovery phrase is not in it: the
// shell shows the words itself (shell:phrase). desktop/main.js has the same list.
const ALLOWED = /^((note|notebook|vault|folder|tag|word|picture|profile|relay|seeder|restore):[A-Za-z]+|device:(list|remove|restore|setNickname|startPairing|cancelPairing|consumePairLink|pairingStatus|answerPairing))$/

// The WebView only ever shows the app's own page (from PearOffice). Android
// reports a message's sender as an origin, with no trailing slash.
const PAGE_URL = 'https://localhost/'
const isOwnPage = (url: any) => url === 'about:blank' || /^https:\/\/localhost(\/|$)/.test(String(url))
// A web link opens in the phone's browser; anything else is dropped.
const onShouldStartLoad = (req: any) => {
  if (isOwnPage(req.url)) return true
  if (req.isTopFrame !== false && /^(https?|mailto|tel):/i.test(req.url)) Linking.openURL(req.url).catch(() => {})
  return false
}

const NOT_UNLOCKED = 'Your phone did not accept the unlock.'

const BG = { light: '#f7f6f1', dark: '#151813' } as const
type Theme = keyof typeof BG
const phoneTheme = (): Theme => (Appearance.getColorScheme() === 'dark' ? 'dark' : 'light')

// --- worklet + IPC (module-scoped so it survives remounts) -----------------
let _worklet: any = null
let _startPromise: Promise<string | null> | null = null
let _webViewRef: { current: any } | null = null
const _pending = new Map<number, (msg: any) => void>()
let _nextId = 1

function sendToWorklet (msg: any) {
  if (!_worklet) {
    const done = msg && msg.id != null ? _pending.get(msg.id) : null
    if (done) { _pending.delete(msg.id); done({ id: msg.id, error: 'the engine is not running yet' }) }
    return
  }
  try {
    _worklet.IPC.write(b4a.from(JSON.stringify(msg) + '\n'))
  } catch (e: any) {
    const done = msg && msg.id != null ? _pending.get(msg.id) : null
    if (done) { _pending.delete(msg.id); done({ id: msg.id, error: e?.message ?? String(e) }) }
  }
}

// Every worklet call is bounded, so a stalled worklet shows an error instead
// of a screen that never loads.
const IPC_TIMEOUT_MS = 20_000
const IPC_TIMEOUT_SLOW_MS = 120_000
const SLOW_METHODS = new Set(['init', 'notebook:status', 'device:startPairing', 'device:answerPairing', 'device:remove', 'restore:answer', 'restore:editHere'])
// Restoring waits for the person to tap Allow on another device, then links.
const IPC_TIMEOUT_RESTORE_MS = 240_000
// The person has to tap Link on the other device first. A code lasts 10 minutes.
const IPC_TIMEOUT_LINK_MS = 11 * 60_000
// Pairing with a seeder waits up to its 5-minute pairing window (core's
// PAIR_WINDOW_MS), as in PearCare.
const IPC_TIMEOUT_PAIR_MS = 330_000
function callRaw (method: string, args: any = {}): Promise<any> {
  return new Promise((resolve) => {
    const id = _nextId++
    const ms = method === 'device:consumePairLink' ? IPC_TIMEOUT_LINK_MS : method === 'seeder:pair' ? IPC_TIMEOUT_PAIR_MS : method === 'device:restore' ? IPC_TIMEOUT_RESTORE_MS : SLOW_METHODS.has(method) ? IPC_TIMEOUT_SLOW_MS : IPC_TIMEOUT_MS
    const timer = setTimeout(() => {
      if (!_pending.delete(id)) return
      resolve({ id, error: `the engine did not answer ${method} within ${Math.round(ms / 1000)}s` })
    }, ms)
    _pending.set(id, (msg) => { clearTimeout(timer); resolve(msg) })
    sendToWorklet({ id, method, args })
  })
}
// A plain name for this device until the person renames it (Your devices): the
// model on Android, iPhone or iPad on iOS. Also in the question on the other
// device while linking. From PearCare.
function deviceModel (): string {
  const k: any = (Platform as any).constants || {}
  if (Platform.OS !== 'android') return (Platform as any).isPad ? 'iPad' : 'iPhone'
  const model = [k.Manufacturer, k.Model].filter(Boolean).join(' ').trim() || 'Android phone'
  return model.charAt(0).toUpperCase() + model.slice(1)
}
function emitEvent (event: string, data?: any) {
  _webViewRef?.current?.injectJavaScript(`window.__pearEvent(${JSON.stringify(event)}, ${JSON.stringify(data ?? null)}); true;`)
}

function startWorklet (): Promise<string | null> {
  if (!_startPromise) _startPromise = startWorkletOnce().catch((e) => { _startPromise = null; throw e })
  return _startPromise
}

async function startWorkletOnce (): Promise<string | null> {
  const asset = Asset.fromModule(
    Platform.OS === 'ios' ? require('../assets/bare-ios.bundle') : require('../assets/bare-universal.bundle')
  )
  await asset.downloadAsync()
  const bundle = await FileSystem.readAsStringAsync(asset.localUri!, { encoding: FileSystem.EncodingType.Base64 })

  _worklet = new Worklet()
  await _worklet.start('/app.bundle', b4a.from(bundle, 'base64'))

  let buf = b4a.alloc(0)
  _worklet.IPC.on('data', (chunk: any) => {
    const bytes = typeof chunk === 'string' ? b4a.from(chunk) : chunk
    buf = buf.length ? b4a.concat([buf, bytes]) : bytes
    let nl
    while ((nl = b4a.indexOf(buf, 0x0a)) !== -1) {
      const line = b4a.toString(buf.subarray(0, nl))
      buf = buf.subarray(nl + 1)
      if (!line) continue
      try {
        const msg = JSON.parse(line)
        if (msg.id != null && _pending.has(msg.id)) { _pending.get(msg.id)!(msg); _pending.delete(msg.id) }
        // Never forwarded to the WebView.
        else if (msg.event === 'deviceLink:mnemonic') { if (typeof msg.data?.mnemonic === 'string') storeMnemonic(msg.data.mnemonic) }
        else if (msg.event) emitEvent(msg.event, msg.data)
      } catch {}
    }
  })

  const dataDir = FileSystem.documentDirectory!.replace(/^file:\/\//, '').replace(/\/$/, '')
  // Keep the notes out of iCloud Backup (Android does this declaratively, see
  // plugins/with-android-backup-exclusion.js). Create the folder first so the flag
  // is set before any data lands in it.
  try { await FileSystem.makeDirectoryAsync(FileSystem.documentDirectory! + APP_STORE_DIR, { intermediates: true }) } catch {}
  await excludeFromBackup(`${dataDir}/${APP_STORE_DIR}`)
  // Have iOS show the Local Network prompt, so your devices on the same Wi-Fi
  // connect directly; without it first connects took minutes in PearList
  // (modules/local-network, from PearPetal). Fire-and-forget; no-op off iOS.
  requestLocalNetworkPermission()
  const initRes = await callRaw('init', { dataDir })
  try {
    const stored = await loadStoredMnemonic()
    await callRaw('device:provisionMnemonic', { mnemonic: stored.mnemonic, storeReadable: stored.readable })
  } catch (e: any) {
    console.warn('[pearnote] recovery phrase not provisioned: ' + (e?.message ?? String(e)))
  }
  return initRes?.error ? `dataDir=${dataDir}\n${String(initRes.error)}` : null
}

// Throw the worklet away and start a clean one (from PearCare).
async function restartWorklet (): Promise<string | null> {
  try { _worklet?.terminate() } catch {}
  _worklet = null
  _startPromise = null
  for (const resolve of [..._pending.values()]) { try { resolve({ error: 'PearNote is starting again' }) } catch {} }
  _pending.clear()
  return startWorklet()
}

const escapeHtml = (s: string) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' } as any)[c])
function errorHtml (err: string, bg: string) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /></head><body style="margin:0;background:${bg};color:#1f2419;font:18px/1.5 -apple-system,BlinkMacSystemFont,system-ui,sans-serif;padding:32px 24px"><h2 style="margin:0 0 12px">PearNote could not start</h2><p>Your notes are still on this device. Close the app completely and open it again. If it keeps happening, send us the text below.</p><pre style="white-space:pre-wrap;word-break:break-word;background:#eee;border-radius:12px;padding:12px;font:13px/1.5 ui-monospace,monospace">${escapeHtml(err)}</pre></body></html>`
}

async function loadUiHtml (bg: string, scene: number | null = null) {
  const asset = Asset.fromModule(require('../assets/app-ui.bundle'))
  await asset.downloadAsync()
  const js = await FileSystem.readAsStringAsync(asset.localUri!, { encoding: FileSystem.EncodingType.UTF8 })
  // Only these two scripts run, and the page loads nothing from the internet
  // (scripts/build-ui.mjs has the same policy for computers).
  const nonce = uuid.v4()
  const text = textPercent(PixelRatio.getFontScale())
  const csp = `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; base-uri 'none'; form-action 'none'`
  return `<!DOCTYPE html><html><head><meta charset="utf-8" /><meta http-equiv="Content-Security-Policy" content="${csp}" /><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" /><style>html,body,#root{height:100%;margin:0;padding:0;background:${bg}}:root{--text-scale:${text / 100}}body{-webkit-text-size-adjust:${Platform.OS === 'ios' ? text : 100}%;-webkit-tap-highlight-color:transparent;overscroll-behavior:none}</style><script nonce="${nonce}">window.__pearPlatform=${JSON.stringify(Platform.OS)};${scene != null ? `window.__PEARNOTE_SCREENSHOT_SCENE=${scene};` : ''}</script></head><body><div id="root"></div><script nonce="${nonce}">${js}</script></body></html>`
}

// Store screenshot mode (src/ui/screenshot.js): a file named
// screenshot-scene in the documents folder holds a scene number. Only the
// capture scripts write it, through `adb shell run-as` (debug builds only) or
// `xcrun simctl` (Simulator). The UI then runs on made-up notes, and the
// shell starts no worklet.
async function readScreenshotScene (): Promise<number | null> {
  try {
    const txt = await FileSystem.readAsStringAsync(FileSystem.documentDirectory + 'screenshot-scene')
    const n = parseInt(String(txt).trim(), 10)
    return Number.isInteger(n) ? n : null
  } catch { return null }
}

// Invite links to a shared note (wire protocol §9): https://peerloomllc.com/note/join#...
// (an app link) or pearnote://join#.... The UI takes the link when it is ready
// ('shell:link:take'), so a link from a cold start waits for the UI to load,
// and one that arrives while the app runs is also announced with a
// 'link:invite' event.
const JOIN_LINK_RE = /^(https:\/\/peerloomllc\.com\/note\/join|pearnote:\/\/join)#/i
let _pendingLink: string | null = null
// Read once per process: after a remount getInitialURL returns the same link,
// which must not reopen the join sheet once the UI took it.
let _initialLink: Promise<void> | null = null
function readInitialLink () {
  if (!_initialLink) {
    _initialLink = Linking.getInitialURL()
      .then((url) => { if (url && JOIN_LINK_RE.test(url)) _pendingLink = url })
      .catch(() => {})
  }
  return _initialLink
}

// A picked file or folder's name. Android's address ends in its path, such as
// primary:Documents/Recipes, or in an id that has no name in it (null).
function nameOf (uri: string): string | null {
  const last = decodeURIComponent(uri.replace(/\/+$/, '').split('/').pop() || '')
  if (Platform.OS === 'ios') return last
  const at = Math.max(last.lastIndexOf('/'), last.startsWith('primary:') || /^[0-9A-F]{4}-[0-9A-F]{4}:/i.test(last) ? last.indexOf(':') : -1)
  return at < 0 ? null : last.slice(at + 1)
}

// Every file in a folder and its subfolders. Hidden ones are left out.
function listFolder (dir: Directory, prefix: string, out: { path: string, file: File }[]) {
  const items = dir.list()
  // Android asks for each name by itself here, which is slow.
  const names = items.some((x) => !nameOf(x.uri)) ? dir.info().files || [] : items.map((x) => nameOf(x.uri) as string)
  if (names.length !== items.length) throw new Error('This folder could not be read.')
  for (const [i, item] of items.entries()) {
    if (names[i].startsWith('.')) continue
    if (item instanceof Directory) listFolder(item, prefix + names[i] + '/', out)
    else out.push({ path: prefix + names[i], file: item })
  }
}

export default function Shell () {
  const webViewRef = useRef<any>(null)
  const [webViewGen, setWebViewGen] = useState(0)
  const [html, setHtml] = useState<string | null>(null)
  const webViewLoaded = useRef(false)
  const canBackRef = useRef(false)
  // The folder last picked for an import, and its files.
  const pickedFolder = useRef<{ dir: Directory | null, files: File[] }>({ dir: null, files: [] })
  const insets = useSafeAreaInsets()
  const [theme, setTheme] = useState<Theme>(phoneTheme)
  const [keyboardPad, setKeyboardPad] = useState(0)
  // The recovery phrase while its window is open.
  const [words, setWords] = useState<string[] | null>(null)
  // "Lock PearNote" (src/AppLock.tsx). `locked`: the cover is up. needsAuth: the person
  // still has to unlock; without it the cover goes again when the app is back in front.
  const [locked, setLocked] = useState(false)
  const [away, setAway] = useState(false) // not in front, so covered, lock or no lock
  const [unlocking, setUnlocking] = useState(false)
  const lockOnRef = useRef(false)
  const lockedRef = useRef(false)
  const needsAuthRef = useRef(false)
  const unlockingRef = useRef(false)
  const leftAt = useRef(0)

  // Android draws edge to edge, so the keyboard does not resize the window.
  // Pad the WebView by the keyboard's height above the navigation bar; the
  // page already keeps clear of the navigation bar itself.
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const show = Keyboard.addListener('keyboardDidShow', (e) => setKeyboardPad(e.endCoordinates.height))
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboardPad(0))
    return () => { show.remove(); hide.remove() }
  }, [])

  useEffect(() => { _webViewRef = webViewRef })

  const cover = (v: boolean) => { lockedRef.current = v; setLocked(v) }
  // The page itself is hidden too, also for screen readers and keyboards.
  const hidePage = () => {
    webViewRef.current?.injectJavaScript(`document.documentElement.style.visibility='${needsAuthRef.current ? 'hidden' : ''}'; true;`)
  }
  const setNeedsAuth = (v: boolean) => { needsAuthRef.current = v; if (v) Keyboard.dismiss(); hidePage() }
  const lockOff = () => { lockOnRef.current = false; setNeedsAuth(false); cover(false) }
  const tryUnlock = async () => {
    if (unlockingRef.current) return
    unlockingRef.current = true
    setUnlocking(true)
    try {
      if (!(await canAuthenticate())) { await saveLock(false); lockOff() } // nothing left to ask for
      else if (await promptUnlock() === 'yes') { leftAt.current = 0; setNeedsAuth(false); cover(false) } // typing the code may take minutes
    } finally { unlockingRef.current = false; setUnlocking(false) }
  }
  // The phone's unlock before something that hands over everything, lock or no lock.
  // A phone without a screen lock has nothing to ask.
  const confirmPerson = async (message: string): Promise<Unlocked> => {
    if (!(await canAuthenticate())) return 'yes'
    if (unlockingRef.current) return 'cancelled'
    unlockingRef.current = true
    try {
      const r = await promptUnlock(message)
      if (r === 'yes') { leftAt.current = 0; setNeedsAuth(false); cover(false) }
      return r
    } finally { unlockingRef.current = false }
  }

  // The cover goes up before the page has drawn anything, and as soon as the app is no
  // longer in front: iPhone then takes the picture for the app switcher.
  useEffect(() => {
    lockIsOn().then((on) => {
      if (!on) return
      lockOnRef.current = true
      setNeedsAuth(true)
      cover(true)
      return tryUnlock()
    }).catch(() => {})
    clearLeftovers().then(clearOldShared).catch(() => {})
    const onFront = (front: boolean) => {
      setAway(!front)
      if (!front) {
        setWords(null)
        if (!lockOnRef.current) return
        if (!leftAt.current) leftAt.current = Date.now()
        cover(true)
        return
      }
      clearOldShared().catch(() => {})
      if (!lockOnRef.current) return
      const awayMs = leftAt.current ? Date.now() - leftAt.current : 0
      leftAt.current = 0
      if (awayMs >= LOCK_GRACE_MS) { setNeedsAuth(true); tryUnlock() } else if (!needsAuthRef.current) cover(false)
    }
    const sub = AppState.addEventListener('change', (s) => onFront(s === 'active'))
    // Android does not say so there when the app switcher opens
    // (plugins/with-android-no-recents-picture.js).
    const front = DeviceEventEmitter.addListener('pearnote:front', onFront)
    return () => { sub.remove(); front.remove() }
  }, [])
  useEffect(() => { if (words) return () => { noScreenshots(false).catch(() => {}) } }, [words])

  // GrapheneOS: Vanadium's renderer, frozen while the app is in the
  // background, does not paint again after a resume (PearPetal, 2026-07-19).
  // After 20 s away, end it and let onRenderProcessGone load a fresh one
  // (plugins/with-android-webview-recovery.js; it does nothing on other
  // WebViews). Short trips to the share sheet or a picker stay under 20 s.
  useEffect(() => {
    if (Platform.OS !== 'android' || !NativeModules.WebViewRecovery) return
    let leftAt = 0
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') { if (!leftAt) leftAt = Date.now(); return }
      const away = leftAt ? Date.now() - leftAt : 0
      leftAt = 0
      if (away >= 20000) NativeModules.WebViewRecovery.terminateRenderer().catch(() => {})
    })
    return () => sub.remove()
  }, [])

  useEffect(() => {
    let cancelled = false
    ;(async () => {
      const bg = BG[phoneTheme()]
      const scene = await readScreenshotScene()
      if (scene != null) {
        if (!cancelled) { setTheme('light'); setHtml(await loadUiHtml(BG.light, scene)) }
        return
      }
      try {
        const err = await startWorklet()
        const page = err ? errorHtml(err, bg) : await loadUiHtml(bg)
        if (!cancelled) setHtml(page)
      } catch (e: any) {
        if (!cancelled) setHtml(errorHtml(e?.message ?? String(e), bg))
      }
    })()
    return () => { cancelled = true }
  }, [])

  // Notes made with Siri while the app runs (plugins/with-ios-siri-note.js);
  // the UI takes them with shell:siri:take, also when it first loads.
  useEffect(() => onSiriNote(() => { if (webViewLoaded.current) emitEvent('note:siri', {}) }), [])

  // Invite links: from a cold start and while the app runs.
  useEffect(() => {
    readInitialLink()
    const sub = Linking.addEventListener('url', ({ url }) => {
      if (!url || !JOIN_LINK_RE.test(url)) return
      _pendingLink = url
      if (webViewLoaded.current) emitEvent('link:invite', { url })
    })
    return () => sub.remove()
  }, [])

  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      if (lockedRef.current) return false
      if (canBackRef.current) { emitEvent('back'); return true }
      return false
    })
    return () => sub.remove()
  }, [])

  // The phone's setting until the page says which theme it shows
  // (shell:theme), so the status bar icons match the open vault's theme.
  const pageTheme = useRef(false)
  useEffect(() => {
    const sub = Appearance.addChangeListener(({ colorScheme }) => { if (!pageTheme.current) setTheme(colorScheme === 'dark' ? 'dark' : 'light') })
    return () => sub.remove()
  }, [])

  const injectInsets = () => {
    webViewRef.current?.injectJavaScript(
      `(function(){var d=document.documentElement.style;` +
      `d.setProperty('--pear-safe-top','${insets.top}px');` +
      `d.setProperty('--pear-safe-bottom','${insets.bottom}px');` +
      `d.setProperty('--pear-safe-left','${insets.left}px');` +
      `d.setProperty('--pear-safe-right','${insets.right}px');})(); true;`
    )
  }
  useEffect(() => { if (webViewLoaded.current) injectInsets() }, [insets.top, insets.bottom, insets.left, insets.right])

  const { width, height, fontScale } = useWindowDimensions()
  // Android gives the keyboard's height only when it opens, so turning the
  // phone closes it.
  useEffect(() => { if (Platform.OS === 'android' && keyboardPad) webViewRef.current?.injectJavaScript('document.activeElement?.blur();true;') }, [width > height])

  const textSize = textPercent(fontScale)
  useEffect(() => {
    if (!webViewLoaded.current) return
    webViewRef.current?.injectJavaScript(`document.documentElement.style.setProperty('--text-scale',${textSize / 100});${Platform.OS === 'ios' ? `document.body.style.webkitTextSizeAdjust='${textSize}%';` : ''}true;`)
  }, [textSize])

  const reply = (id: number, result: any) =>
    webViewRef.current?.injectJavaScript(`window.__pearResponse(${JSON.stringify({ id, result: result ?? null })}); true;`)
  const replyError = (id: number, error: any) =>
    webViewRef.current?.injectJavaScript(`window.__pearResponse(${JSON.stringify({ id, error: String(error) })}); true;`)

  const onMessage = async (e: any) => {
    if (!isOwnPage(e.nativeEvent.url)) return
    let msg: any
    try { msg = JSON.parse(e.nativeEvent.data) } catch { return }
    const { id, method, args } = msg
    try {
      switch (method) {
        case 'shell:deviceModel': return reply(id, { model: deviceModel() })
        case 'shell:haptic': {
          const k = args?.kind
          try {
            if (k === 'success') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success)
            else if (k === 'warn') await Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning)
            else await Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light)
          } catch {}
          return reply(id, { ok: true })
        }
        // The QR scanner uses the WebView's camera. Android needs the app's
        // CAMERA permission first; on iOS the WebView asks itself.
        case 'shell:camera:allow': {
          if (Platform.OS !== 'android') return reply(id, { granted: true })
          try {
            const perm = PermissionsAndroid.PERMISSIONS.CAMERA
            if (await PermissionsAndroid.check(perm)) return reply(id, { granted: true })
            return reply(id, { granted: (await PermissionsAndroid.request(perm)) === PermissionsAndroid.RESULTS.GRANTED })
          } catch { return reply(id, { granted: false }) }
        }
        // The About page's links (website, GitHub, email, donations).
        case 'shell:openUrl': {
          if (!/^(https|mailto|lightning):/i.test(String(args?.url))) return replyError(id, 'this link cannot be opened')
          await Linking.openURL(String(args.url)); return reply(id, { ok: true })
        }
        // The donation sheet asks whether a Lightning wallet is installed
        // (lightning: is declared in plugins/with-android-queries.js).
        case 'shell:canOpenURL': {
          try { return reply(id, { can: !!(await Linking.canOpenURL(String(args?.url ?? ''))) }) } catch { return reply(id, { can: false }) }
        }
        case 'shell:phrase': {
          const who = await confirmPerson('Show your 12 words')
          if (who === 'cancelled') return reply(id, { cancelled: true })
          if (who === 'refused') return replyError(id, NOT_UNLOCKED)
          const wm = await callRaw('device:phrase')
          if (wm?.error) return replyError(id, wm.error)
          await noScreenshots(true)
          setWords(wm.result.words)
          return reply(id, { ok: true })
        }
        // `available`: this phone has a code, fingerprint or face to ask for.
        case 'shell:lock:get':
          return reply(id, { on: lockOnRef.current, available: await canAuthenticate() })
        case 'shell:lock:set': {
          const want = !!args?.on
          if (!(await canAuthenticate())) {
            await saveLock(false); lockOff()
            return reply(id, { on: false, available: false })
          }
          // On: first see that they can get back in. Off: only for who can unlock.
          const who = await confirmPerson(want ? 'Lock PearNote' : 'Turn off the lock')
          if (who === 'refused') return replyError(id, NOT_UNLOCKED)
          if (who === 'yes') {
            await saveLock(want)
            if (want) lockOnRef.current = true
            else lockOff()
          }
          return reply(id, { on: lockOnRef.current, available: true })
        }
        case 'shell:link:take': {
          await readInitialLink()
          const url = _pendingLink
          _pendingLink = null
          return reply(id, { url })
        }
        case 'shell:siri:take':
          return reply(id, { texts: takeSiriNotes() })
        // Typing the worklet could not save (src/ui/unsaved.js). Written beside
        // the old file first, so a full phone does not leave half of one.
        case 'shell:unsaved': {
          const read = (uri: string) => FileSystem.readAsStringAsync(uri).catch(() => '')
          return reply(id, { text: await read(UNSAVED) || await read(UNSAVED + '.new') })
        }
        case 'shell:keepUnsaved': {
          if (args?.text) {
            await FileSystem.writeAsStringAsync(UNSAVED + '.new', String(args.text))
            await FileSystem.deleteAsync(UNSAVED, { idempotent: true })
            await FileSystem.moveAsync({ from: UNSAVED + '.new', to: UNSAVED })
          } else {
            await FileSystem.deleteAsync(UNSAVED, { idempotent: true })
            await FileSystem.deleteAsync(UNSAVED + '.new', { idempotent: true })
          }
          return reply(id, { ok: true })
        }
        // The notes' store is shut (src/ui/unsaved.js): a new worklet opens it.
        case 'shell:restart': {
          const err = await restartWorklet()
          if (err) return replyError(id, err)
          emitEvent('group:updated', {})
          return reply(id, { ok: true })
        }
        case 'shell:canBack':
          canBackRef.current = !!args?.can
          return reply(id, { ok: true })
        case 'shell:theme':
          pageTheme.current = true
          setTheme(args?.dark ? 'dark' : 'light')
          return reply(id, { ok: true })
        case 'shell:share': {
          const res = await Share.share({ message: args?.text ?? '', title: args?.title ?? '' })
          return reply(id, { ok: res.action !== Share.dismissedAction })
        }
        // Export: write the file to the cache and open the share sheet (save
        // to Files or Drive, send it). A WebView cannot download a file itself.
        case 'shell:shareFile': {
          const uri = await newShareFile(args?.name)
          await FileSystem.writeAsStringAsync(uri, String(args?.base64 || ''), { encoding: FileSystem.EncodingType.Base64 })
          await shareFile(uri, { mimeType: args?.mime, dialogTitle: args?.name, UTI: args?.mime === 'application/zip' ? 'public.zip-archive' : 'public.data' })
          return reply(id, { ok: true })
        }
        // A note's printable page (src/ui/transfer.js) as a PDF. The margins
        // are for iOS; Android takes them from the page's CSS.
        case 'shell:savePdf': {
          const size = args?.paper === 'letter' ? { width: 612, height: 792 } : { width: 595, height: 842 }
          const { uri: tmp } = await Print.printToFileAsync({ html: String(args?.html || ''), ...size, margins: { top: 57, bottom: 57, left: 57, right: 57 } })
          const uri = await newShareFile(args?.name || 'Note.pdf')
          await FileSystem.moveAsync({ from: tmp, to: uri })
          await shareFile(uri, { mimeType: 'application/pdf', dialogTitle: args?.name, UTI: 'com.adobe.pdf' })
          return reply(id, { ok: true })
        }
        // Import: Markdown or text files, or a zip of them.
        case 'shell:pickPicture': {
          // A photo from the library through the system photo picker, which
          // needs no permission. 'Compatible' has iOS hand over JPEG in place
          // of HEIC (PearOffice's picker).
          const res = await ImagePicker.launchImageLibraryAsync({
            mediaTypes: ['images'],
            quality: 1,
            base64: true,
            exif: false,
            preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
          })
          if (res.canceled || !res.assets || !res.assets[0]) return reply(id, { canceled: true })
          const photo = res.assets[0]
          const base64 = photo.base64 || await FileSystem.readAsStringAsync(photo.uri, { encoding: FileSystem.EncodingType.Base64 })
          await dropCopy(photo.uri)
          return reply(id, { mime: photo.mimeType || 'image/jpeg', base64 })
        }
        // A folder to import: its name, then the paths of its files (slow for
        // a big folder on Android), then each file's bytes as asked for.
        case 'shell:pickFolder': {
          let dir
          try { dir = await Directory.pickDirectoryAsync() } catch (e: any) {
            if (/cancel/i.test(String(e?.code) + String(e?.message))) return reply(id, { canceled: true })
            throw e
          }
          pickedFolder.current = { dir: dir as Directory, files: [] }
          return reply(id, { name: nameOf(dir.uri) || 'Imported' })
        }
        case 'shell:listFolder': {
          const found: { path: string, file: File }[] = []
          if (pickedFolder.current.dir) listFolder(pickedFolder.current.dir, '', found)
          pickedFolder.current.files = found.map((f) => f.file)
          return reply(id, { files: found.map((f) => f.path) })
        }
        case 'shell:folderFile': {
          const file = pickedFolder.current.files[args?.index]
          if (!file) return replyError(id, 'no such file')
          return reply(id, { base64: await file.base64() })
        }
        case 'shell:pickFiles': {
          const res = await DocumentPicker.getDocumentAsync({ type: ['text/markdown', 'text/x-markdown', 'text/plain', 'application/zip', 'application/x-zip-compressed', 'application/octet-stream'], multiple: true, copyToCacheDirectory: true })
          if (res.canceled || !res.assets) return reply(id, { canceled: true })
          const files = []
          for (const f of res.assets) {
            files.push({ name: f.name, base64: await FileSystem.readAsStringAsync(f.uri, { encoding: FileSystem.EncodingType.Base64 }) })
            await dropCopy(f.uri)
          }
          return reply(id, { files })
        }
        default: {
          if (!ALLOWED.test(String(method))) return replyError(id, 'not available')
          // The code for another device hands over the notes and the 12 words.
          if (method === 'device:startPairing') {
            const who = await confirmPerson('Show the code for your other device')
            if (who === 'cancelled') return reply(id, { cancelled: true })
            if (who === 'refused') return replyError(id, NOT_UNLOCKED)
          }
          const wm = await callRaw(method, method === 'device:consumePairLink' ? { ...args, phoneName: deviceModel() } : args)
          if (wm?.error) return replyError(id, wm.error)
          return reply(id, wm?.result)
        }
      }
    } catch (err: any) {
      replyError(id, err?.message ?? String(err))
    }
  }

  const bg = BG[theme]
  const barStyle = theme === 'dark' ? 'light-content' : 'dark-content'
  const covered = locked || away
  const lockCover = covered && <LockCover dark={theme === 'dark'} bg={bg} locked={locked} busy={unlocking} onUnlock={tryUnlock} onTouch={() => setAway(false)} />
  if (!html) return <View style={{ flex: 1, backgroundColor: bg }}><StatusBar barStyle={barStyle} translucent backgroundColor='transparent' />{lockCover}</View>
  // iOS does not resize a WebView for the keyboard, so the WebView itself
  // shrinks. Android is padded by keyboardPad above.
  return (
    <View style={{ flex: 1, backgroundColor: bg }}>
    {/* collapsable false: otherwise React Native moves the WebView to another parent when
        the cover comes and goes, and the keyboard closes. */}
    <KeyboardAvoidingView collapsable={false} style={{ flex: 1, backgroundColor: bg, paddingBottom: keyboardPad }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} enabled={Platform.OS === 'ios'} pointerEvents={covered ? 'none' : 'auto'} importantForAccessibility={covered ? 'no-hide-descendants' : 'auto'} accessibilityElementsHidden={covered}>
      <StatusBar barStyle={barStyle} translucent backgroundColor='transparent' />
      <WebView
        key={webViewGen}
        ref={webViewRef}
        importantForAccessibility={words ? 'no-hide-descendants' : 'auto'}
        source={{ html, baseUrl: PAGE_URL }}
        onShouldStartLoadWithRequest={onShouldStartLoad}
        setSupportMultipleWindows={false}
        onMessage={onMessage}
        onLoad={() => { webViewLoaded.current = true; injectInsets(); if (needsAuthRef.current) hidePage() }}
        onRenderProcessGone={() => { webViewLoaded.current = false; webViewRef.current?.reload() }}
        // iOS: reload() would ask for PAGE_URL itself, which never loads, so a new
        // WebView gets the page again (as in PearPetal).
        onContentProcessDidTerminate={() => { webViewLoaded.current = false; setWebViewGen((n) => n + 1) }}
        textZoom={textSize}
        style={{ flex: 1, backgroundColor: bg }}
        originWhitelist={['*']}
        javaScriptEnabled
        domStorageEnabled
        webviewDebuggingEnabled={__DEV__}
        hideKeyboardAccessoryView
        allowsInlineMediaPlayback
        mediaCapturePermissionGrantType='grant'
        automaticallyAdjustContentInsets={false}
        contentInsetAdjustmentBehavior='never'
      />
      {words && <PhraseWindow words={words} dark={theme === 'dark'} onClose={() => setWords(null)} />}
    </KeyboardAvoidingView>
    {lockCover}
    </View>
  )
}
