// PearNote desktop shell (Electron), cut down from PearOffice's. Starts the
// Bare worklet (desktop/worklet.js), loads the same web UI the phones use and
// answers its calls the way the phone shell (app/index.tsx) does: shell:*
// here, everything else to the worklet.

const { app, BrowserWindow, Menu, Tray, ipcMain, shell, dialog, nativeTheme, nativeImage, safeStorage, systemPreferences, clipboard } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { Worklet } = require('./worklet')
const { resolvePaths } = require('./paths')
const spelling = require('./spellcheck')
const { createLoginItem } = require('./login')
const { startUpdates } = require('./updates')
const { installMenuEntry, shouldInstallMenuEntry } = require('./appimage')
const { nextZoomLevel } = require('./zoom')
const { portableRoot, usePortableRoot } = require('./portable')
const dataFolder = require('./data-folder')
const moving = require('./moving')

// A copy given its own data folder (npm run desktop) keeps Electron's files
// there too, so it runs beside an installed PearNote.
if (process.env.PEARNOTE_DATA) app.setPath('userData', path.join(process.env.PEARNOTE_DATA, 'electron'))

// The packaged check (desktop/smoke-run.js): hidden window, own data folder.
const SMOKE = !!process.env.PEARNOTE_SMOKE

// A portable copy (desktop/portable.js) keeps everything beside its exe.
const PORTABLE = !SMOKE && !process.env.PEARNOTE_DATA ? portableRoot({ app }) : null
if (PORTABLE) usePortableRoot(app, PORTABLE)

// An installed copy on Windows can keep its data in a folder you choose
// (desktop/data-folder.js). A waiting move runs in a start of its own
// (desktop/moving.js), before anything opens the old folder, with Electron's
// files kept in a temporary folder; that start then starts PearNote again.
// PEARNOTE_DATA_FOLDER_ANY=1 turns it on elsewhere, for testing.
const DATA_FOLDER_ON = !SMOKE && !process.env.PEARNOTE_DATA && !PORTABLE &&
  ((process.platform === 'win32' && app.isPackaged) || process.env.PEARNOTE_DATA_FOLDER_ANY === '1')
const DEFAULT_ROOT = app.getPath('userData')
const POINTER = DATA_FOLDER_ON ? dataFolder.pointerPath(app.getPath('appData')) : null
const DATA_ROOT = DATA_FOLDER_ON ? dataFolder.resolveDataRoot({ pointerFile: POINTER, defaultRoot: DEFAULT_ROOT }) : { root: DEFAULT_ROOT }
const MOVING = DATA_ROOT.pending ? DATA_ROOT : null
if (MOVING) dataFolder.useDataRoot(app, path.join(require('node:os').tmpdir(), 'pearnote-moving'))
else if (DATA_FOLDER_ON && !DATA_ROOT.missing && !dataFolder.same(DATA_ROOT.root, DEFAULT_ROOT)) dataFolder.useDataRoot(app, DATA_ROOT.root)
// How the move the start before this one ran went (This computer shows it).
if (DATA_FOLDER_ON && !MOVING) Object.assign(DATA_ROOT, moving.moveResult(process.argv) || {})

// One running copy per data folder: the worklet holds a lock on its store. A
// start that moves holds the move lock instead.
if (!SMOKE && !MOVING && !app.requestSingleInstanceLock()) app.exit(0)

const paths = resolvePaths({ packaged: app.isPackaged, resourcesPath: process.resourcesPath })
const dataDir = process.env.PEARNOTE_DATA || (PORTABLE ? path.join(PORTABLE, 'data') : path.join(app.getPath('userData'), 'data'))
if (MOVING) moving.run({ app, BrowserWindow, move: MOVING.pending, unlock: MOVING.unlock, pointerFile: POINTER, defaultRoot: DEFAULT_ROOT, icon: paths.icon, finishMove: dataFolder.finishMove })
const BG = { light: '#f7f6f1', dark: '#151813' }

let win = null
let worklet = null
let quitting = false
let canBack = false
let tray = null
let updates = null

// An AppImage installs nothing: give it a menu entry and icon.
if (shouldInstallMenuEntry({ portable: !!PORTABLE, moving: !!MOVING })) {
  try { installMenuEntry({ appImage: process.env.APPIMAGE, image: nativeImage.createFromPath(paths.icon) }) } catch (err) { console.error('[pearnote] menu entry', err.message) }
}

// pearnote://join#... invite links open the app (the website forwards its
// https links there). Registered only by an installed copy; a dev run still
// takes a link on the command line. The page takes it with shell:link:take,
// as on the phones.
if (app.isPackaged && !PORTABLE && !SMOKE) app.setAsDefaultProtocolClient('pearnote')
// Windows hands a clicked link over as pearnote://join/#..., with a slash.
const linkIn = (argv) => {
  const a = (argv || []).find((x) => typeof x === 'string' && /^pearnote:\/\/join\/?#/i.test(x))
  return a ? a.replace(/^pearnote:\/\/join\/#/i, 'pearnote://join#') : null
}
let pendingLink = SMOKE ? null : linkIn(process.argv)
function sendLink (url) {
  if (!url) return
  pendingLink = url
  if (win && !win.isDestroyed() && !win.webContents.isLoading()) emitEvent('link:invite', { url })
}

// Desktop-only settings, kept next to the data (not in the notebook).
// keepOnline: closing the window hides it to the tray and notes keep syncing.
// startAtLogin: start hidden in the tray when the computer starts (needs
// keepOnline).
const loginItem = createLoginItem({ app, autostartDir: SMOKE ? path.join(dataDir, 'autostart') : null, fake: SMOKE })
const settingsFile = path.join(dataDir, 'desktop-settings.json')
const unsavedFile = path.join(dataDir, 'unsaved.json')
const DEFAULTS = { keepOnline: false, startAtLogin: false }
function readSettings () {
  try { return { ...DEFAULTS, ...JSON.parse(fs.readFileSync(settingsFile, 'utf8')) } } catch { return { ...DEFAULTS } }
}
let settings = readSettings()
// Make the system's login entry match the setting. Runs on every start too,
// so a reinstalled or moved app points the entry at itself again.
function syncLoginItem () {
  if (!settings.keepOnline || PORTABLE) settings.startAtLogin = false
  try {
    if (settings.startAtLogin) loginItem.setEnabled(true)
    else if (loginItem.isEnabled()) loginItem.setEnabled(false)
  } catch (err) {
    log('login item failed:', err.message)
    settings.startAtLogin = loginItem.isEnabled()
  }
}
function writeSettings (patch) {
  settings = { ...settings, ...patch }
  syncLoginItem()
  fs.mkdirSync(path.dirname(settingsFile), { recursive: true })
  fs.writeFileSync(settingsFile, JSON.stringify(settings, null, 2))
  if (settings.keepOnline) createTray()
  else if (tray) { tray.destroy(); tray = null }
}

function showWindow () {
  if (!win || win.isDestroyed()) return
  win.show()
  win.focus()
}

function createTray () {
  if (tray && !tray.isDestroyed()) return
  try {
    tray = new Tray(nativeImage.createFromPath(paths.icon).resize({ width: 22, height: 22, quality: 'best' }))
  } catch (err) {
    log('tray failed:', err.message)
    return
  }
  tray.setToolTip('PearNote is keeping your notes in sync')
  setTrayMenu()
  tray.on('click', showWindow)
}

// "Update to 0.2.0" appears when a newer release is out.
function setTrayMenu () {
  if (!tray || tray.isDestroyed()) return
  const u = updates && updates.state().update
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'Open PearNote', click: showWindow },
    ...(u && u.available ? [{ label: (PORTABLE ? 'Download ' : 'Update to ') + u.latest, click: () => { if (PORTABLE) { if (u.htmlUrl) shell.openExternal(u.htmlUrl) } else updates.apply(); showWindow() } }] : []),
    { type: 'separator' },
    { label: 'Quit PearNote', click: () => app.quit() }
  ]))
}

function log (...args) {
  if (!app.isPackaged || process.env.PEARNOTE_DEBUG) console.log('[pearnote]', ...args)
}

// The recovery phrase, kept in a file in Electron's folder, encrypted with
// the system keystore when there is one (safeStorage: Keychain, DPAPI,
// libsecret). A file that exists but cannot be read is reported as
// unreadable, so the worklet does not make a new identity (as on phones).
const phraseFile = () => path.join(app.getPath('userData'), 'phrase')
function loadPhrase () {
  let raw
  try { raw = fs.readFileSync(phraseFile()) } catch (err) {
    if (err.code === 'ENOENT') return { readable: true, mnemonic: null }
    return { readable: false, mnemonic: null }
  }
  try {
    const text = raw.toString('utf8')
    if (text.startsWith('plain:')) return { readable: true, mnemonic: text.slice(6) }
    return { readable: true, mnemonic: safeStorage.decryptString(raw) }
  } catch (err) {
    log('recovery phrase not readable:', err.message)
    return { readable: false, mnemonic: null }
  }
}
function storePhrase (mnemonic) {
  try {
    // A portable copy runs on other computers, whose keystore could not read
    // it, so it keeps the phrase as plain text beside the notes.
    const data = !PORTABLE && safeStorage.isEncryptionAvailable() ? safeStorage.encryptString(mnemonic) : Buffer.from('plain:' + mnemonic)
    fs.mkdirSync(path.dirname(phraseFile()), { recursive: true })
    fs.writeFileSync(phraseFile(), data, { mode: 0o600 })
  } catch (err) {
    log('recovery phrase not stored:', err.message)
  }
}

function toPage (script) {
  if (win && !win.isDestroyed()) win.webContents.executeJavaScript(script + '; 0').catch(() => {})
}
const reply = (id, result) => toPage(`window.__pearResponse(${JSON.stringify({ id, result: result ?? null })})`)
const replyError = (id, error) => toPage(`window.__pearResponse(${JSON.stringify({ id, error: String(error) })})`)
const emitEvent = (name, data) => toPage(`window.__pearEvent(${JSON.stringify(name)}, ${JSON.stringify(data ?? null)})`)

async function startWorklet () {
  worklet = new Worklet({ barePath: paths.bare, bundlePath: paths.bundle, dataDir, onLog: (kind, text) => log(kind, text.trimEnd()) })
  worklet.on('event', ({ name, data }) => {
    // Never sent to the page.
    if (name === 'deviceLink:mnemonic') { if (typeof data?.mnemonic === 'string') storePhrase(data.mnemonic); return }
    emitEvent(name, data)
  })
  worklet.on('exit', ({ code, signal }) => log('worklet exited', code, signal))
  await worklet.start()
  const stored = loadPhrase()
  try {
    await worklet.call('device:provisionMnemonic', { mnemonic: stored.mnemonic, storeReadable: stored.readable })
  } catch (err) { log('recovery phrase not provisioned:', err.message) }
}

// The same limits as the phone shell.
const SLOW = new Set(['init', 'notebook:status', 'device:startPairing', 'device:answerPairing', 'device:remove', 'restore:answer', 'restore:editHere'])
// Pairing with a seeder waits up to its 5-minute pairing window (core's
// PAIR_WINDOW_MS), as in PearCare.
// Linking waits for a tap on the other device. A code lasts 10 minutes.
const timeoutFor = (method) => method === 'device:consumePairLink' ? 660000 : method === 'seeder:pair' ? 330000 : method === 'device:restore' ? 240000 : SLOW.has(method) ? 120000 : 20000

// What the page may ask the worklet for. The recovery phrase is not in it: the
// shell shows the words itself (shell:phrase). app/index.tsx has the same list.
const ALLOWED = /^((note|notebook|vault|folder|tag|word|picture|profile|relay|seeder|restore):[A-Za-z]+|device:(list|remove|restore|setNickname|startPairing|cancelPairing|consumePairLink|pairingStatus|answerPairing))$/

const safeName = (name) => String(name || 'PearNote').replace(/[\\/:*?"<>|]/g, ' ')
const PICTURE_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp' }

// This computer's name until the person renames it (Your devices), also in the
// question on the other device while linking.
const COMPUTER = { darwin: 'Mac', win32: 'Windows computer' }[process.platform] || 'Linux computer'

// Touch ID on a Mac that has it, as in PearCal. Other computers have no prompt an app
// can rely on, so there the page's explanation and its button come first.
async function confirmPerson (reason) {
  if (process.platform !== 'darwin' || !systemPreferences.canPromptTouchID()) return true
  try { await systemPreferences.promptTouchID(reason); return true } catch { return false }
}

// The folder last picked for an import, and its files.
let pickedFolder = { root: null, files: [] }
async function shellCall (method, args) {
  switch (method) {
    case 'shell:haptic': return { ok: true }
    case 'shell:link:take': { const url = pendingLink; pendingLink = null; return { url } }
    case 'shell:desktopSettings': return { ...settings, startAtLogin: settings.startAtLogin && loginItem.isEnabled(), portable: !!PORTABLE }
    // Data folder (desktop/data-folder.js): where it is, picking a new one, moving.
    case 'shell:dataFolder': {
      if (!DATA_FOLDER_ON) return { available: false }
      const here = app.getPath('userData')
      return { available: true, path: here, isDefault: dataFolder.same(here, DEFAULT_ROOT), defaultPath: DEFAULT_ROOT, size: dataFolder.sizeOf(here, [POINTER]), moved: !!DATA_ROOT.moved, moveError: DATA_ROOT.moveError || null }
    }
    case 'shell:dataFolderPick': {
      if (!DATA_FOLDER_ON) return { error: 'Not available here.' }
      const here = app.getPath('userData')
      const r = await dialog.showOpenDialog(win, { title: 'Choose a folder for PearNote\'s data', properties: ['openDirectory', 'createDirectory', 'promptToCreate'] })
      if (r.canceled || !r.filePaths[0]) return { canceled: true }
      const to = r.filePaths[0]
      const rel = path.relative(here, to)
      if (dataFolder.same(to, here) || (rel && !rel.startsWith('..') && !path.isAbsolute(rel))) return { error: 'Choose a folder outside the one PearNote uses now.' }
      if (!dataFolder.usable(to)) return { error: 'Choose an empty folder. ' + to + ' already has files in it.' }
      const size = dataFolder.sizeOf(here, [POINTER])
      try {
        let probe = to
        while (!fs.existsSync(probe)) probe = path.dirname(probe)
        const st = fs.statfsSync(probe)
        if (st.bavail * st.bsize < size * 1.1) return { error: 'That drive does not have room. PearNote needs ' + Math.ceil(size * 1.1 / 1048576) + ' MB.' }
      } catch {}
      return { path: to, size }
    }
    case 'shell:dataFolderMove': {
      if (!DATA_FOLDER_ON) return { error: 'Not available here.' }
      const here = app.getPath('userData')
      const to = args && args.toDefault ? DEFAULT_ROOT : String((args && args.path) || '')
      if (!to || dataFolder.same(to, here)) return { error: 'Nothing to move.' }
      if (!dataFolder.usable(to)) return { error: 'Choose an empty folder.' }
      dataFolder.writePointer(POINTER, { path: to, moveFrom: here })
      log('data folder: moving to', to, 'on restart')
      // Close the stores properly, then start again to move.
      setTimeout(() => { app.relaunch(); app.quit() }, 300)
      return { ok: true }
    }
    case 'shell:setDesktopSettings': {
      const patch = {}
      for (const k of Object.keys(DEFAULTS)) if (args && typeof args[k] === 'boolean') patch[k] = args[k]
      writeSettings(patch)
      return settings
    }
    case 'shell:update': return updates ? updates.state() : { update: null, apply: { status: 'idle' } }
    case 'shell:updateApply':
      if (!updates) throw new Error('Update checks are off')
      return updates.apply()
    case 'shell:openUrl':
      if (/^(https:\/\/|mailto:|lightning:)/i.test(String(args?.url))) shell.openExternal(String(args.url))
      return { ok: true }
    case 'shell:phrase': {
      if (!(await confirmPerson('show your 12 words'))) return { cancelled: true }
      const { words } = await worklet.call('device:phrase', {}, { timeoutMs: timeoutFor('device:phrase') })
      dialog.showMessageBox(win, { title: 'PearNote', message: 'Your 12 words', detail: words.map((w, i) => (i + 1) + '. ' + w).join('\n'), buttons: ['Close'] })
      return { ok: true }
    }
    case 'shell:camera:allow': return { granted: true }
    // Typing the worklet could not save (src/ui/unsaved.js). Written beside the
    // old file first, so a full disk does not leave half of one.
    case 'shell:unsaved': { try { return { text: fs.readFileSync(unsavedFile, 'utf8') } } catch { return { text: '' } } }
    case 'shell:keepUnsaved':
      if (args?.text) {
        fs.writeFileSync(unsavedFile + '.new', String(args.text), { flush: true })
        fs.renameSync(unsavedFile + '.new', unsavedFile)
      } else {
        fs.rmSync(unsavedFile, { force: true })
        fs.rmSync(unsavedFile + '.new', { force: true })
      }
      return { ok: true }
    // The notes' store is shut (src/ui/unsaved.js): a new worklet opens it.
    case 'shell:restart':
      await worklet.stop().catch(() => {})
      await startWorklet()
      emitEvent('group:updated', {})
      return { ok: true }
    case 'shell:canBack': canBack = !!args?.can; return { ok: true }
    case 'shell:theme': return { ok: true }
    case 'shell:spellingMenu': spellingMenu({ word: String(args?.word), suggestions: (args?.suggestions || []).map(String) }); return { ok: true }
    case 'shell:deviceModel': return { model: COMPUTER }
    // Share as Markdown: save the note as a .md file.
    case 'shell:share': {
      const r = await dialog.showSaveDialog(win, { defaultPath: safeName(args?.title || 'Note') + '.md', filters: [{ name: 'Markdown', extensions: ['md'] }] })
      if (r.canceled || !r.filePath) return { ok: false }
      fs.writeFileSync(r.filePath, String(args?.text ?? ''))
      return { ok: true }
    }
    case 'shell:shareFile': {
      const ext = path.extname(safeName(args?.name)).slice(1)
      const r = await dialog.showSaveDialog(win, { defaultPath: safeName(args?.name), filters: ext ? [{ name: ext.toUpperCase(), extensions: [ext] }] : [] })
      if (r.canceled || !r.filePath) return { ok: false }
      fs.writeFileSync(r.filePath, Buffer.from(String(args?.base64 || ''), 'base64'))
      return { ok: true }
    }
    // A note's printable page (src/ui/transfer.js), laid out in a hidden
    // window with scripts off.
    case 'shell:savePdf': {
      const page = new BrowserWindow({ show: false, webPreferences: { javascript: false } })
      const tmp = path.join(app.getPath('temp'), 'pearnote-' + process.pid + '-' + Date.now() + '.html')
      try {
        fs.writeFileSync(tmp, String(args?.html || ''), { mode: 0o600 })
        await page.loadFile(tmp)
        const pdf = await page.webContents.printToPDF({ printBackground: true, pageSize: args?.paper === 'letter' ? 'Letter' : 'A4', margins: { top: 0.79, bottom: 0.79, left: 0.79, right: 0.79 } })
        const r = await dialog.showSaveDialog(win, { defaultPath: safeName(args?.name), filters: [{ name: 'PDF', extensions: ['pdf'] }] })
        if (r.canceled || !r.filePath) return { ok: false }
        fs.writeFileSync(r.filePath, pdf)
        return { ok: true }
      } finally {
        page.destroy()
        fs.rmSync(tmp, { force: true })
      }
    }
    case 'shell:pickPicture': {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Pictures', extensions: Object.keys(PICTURE_TYPES) }] })
      if (r.canceled || !r.filePaths[0]) return { canceled: true }
      const file = r.filePaths[0]
      const mime = PICTURE_TYPES[path.extname(file).slice(1).toLowerCase()] || 'image/jpeg'
      return { mime, base64: fs.readFileSync(file).toString('base64') }
    }
    // A folder to import: its name, then the paths of its files, then each
    // file's bytes as asked for. Hidden files and folders are left out.
    case 'shell:pickFolder': {
      const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] })
      if (r.canceled || !r.filePaths[0]) return { canceled: true }
      pickedFolder = { root: r.filePaths[0], files: [] }
      return { name: path.basename(pickedFolder.root) }
    }
    case 'shell:listFolder': {
      const { root } = pickedFolder
      if (!root) return { files: [] }
      pickedFolder.files = fs.readdirSync(root, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile())
        .map((e) => path.join(e.parentPath, e.name))
        .filter((f) => !path.relative(root, f).split(path.sep).some((part) => part.startsWith('.')))
      return { files: pickedFolder.files.map((f) => path.relative(root, f).split(path.sep).join('/')) }
    }
    case 'shell:folderFile': {
      if (!pickedFolder.files[args?.index]) throw new Error('no such file')
      return { base64: (await fs.promises.readFile(pickedFolder.files[args.index])).toString('base64') }
    }
    case 'shell:pickFiles': {
      const r = await dialog.showOpenDialog(win, { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Markdown, text or zip', extensions: ['md', 'markdown', 'txt', 'zip'] }, { name: 'All files', extensions: ['*'] }] })
      if (r.canceled || !r.filePaths.length) return { canceled: true }
      return { files: r.filePaths.map((f) => ({ name: path.basename(f), base64: fs.readFileSync(f).toString('base64') })) }
    }
  }
  return undefined
}

ipcMain.on('pear:message', async (e, text) => {
  if (!win || e.sender !== win.webContents) return
  let msg
  try { msg = JSON.parse(text) } catch { return }
  const { id, method, args } = msg || {}
  try {
    if (String(method).startsWith('shell:')) return reply(id, await shellCall(method, args))
    if (!ALLOWED.test(String(method))) throw new Error('not available')
    if (!worklet) throw new Error('the engine is not running yet')
    // The code for another device hands over the notes and the 12 words.
    if (method === 'device:startPairing' && !(await confirmPerson('show the code for your other device'))) return reply(id, { cancelled: true })
    reply(id, await worklet.call(method, method === 'device:consumePairLink' ? { ...args, phoneName: COMPUTER } : args || {}, { timeoutMs: timeoutFor(method) }))
  } catch (err) {
    replyError(id, err?.message ?? String(err))
  }
})

// Cut, copy and paste on right-click, as in PearOffice.
function editMenu (contents, params) {
  const items = []
  if (params.isEditable) items.push({ role: 'cut', enabled: params.editFlags.canCut }, { role: 'copy', enabled: params.editFlags.canCopy }, { role: 'paste', enabled: params.editFlags.canPaste }, { type: 'separator' }, { role: 'selectAll' })
  else if (params.selectionText) items.push({ role: 'copy' })
  if (params.linkURL && /^https?:/i.test(params.linkURL)) items.push({ label: 'Copy link', click: () => clipboard.writeText(params.linkURL) })
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win })
}

// Right-click on an underlined word in a note: the page (src/ui/spelling.jsx)
// asks for this menu and does what is picked.
function spellingMenu ({ word, suggestions }) {
  const pick = (what) => () => emitEvent('spelling:pick', { word, ...what })
  const items = suggestions.map((s) => ({ label: s, click: pick({ replace: s }) }))
  if (items.length) items.push({ type: 'separator' })
  items.push(
    { label: "Add to this vault's dictionary", click: pick({ where: 'vault' }) },
    { label: 'Add to dictionary of all vaults', click: pick({ where: 'all' }) },
    { label: 'Add to selected vaults...', click: pick({ where: 'pick' }) },
    { label: 'Ignore in this note', click: pick({ where: 'note' }) },
    { type: 'separator' }, { role: 'cut' }, { role: 'copy' }, { role: 'paste' }
  )
  Menu.buildFromTemplate(items).popup({ window: win })
}

// Not Electron's own View menu, which has the developer tools.
const MAC_MENU = [
  { role: 'appMenu' },
  { role: 'editMenu' },
  { label: 'View', submenu: [{ role: 'reload' }, { role: 'forceReload' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }, { type: 'separator' }, { role: 'togglefullscreen' }] },
  { role: 'windowMenu' }
]

function createWindow () {
  win = new BrowserWindow({
    width: 1100,
    height: 800,
    minWidth: 360,
    minHeight: 480,
    title: 'PearNote',
    // Started at login with the tray on: stay hidden until opened.
    show: !SMOKE && !(settings.keepOnline && loginItem.launchedAtLogin()),
    icon: paths.icon,
    backgroundColor: BG[nativeTheme.shouldUseDarkColors ? 'dark' : 'light'],
    autoHideMenuBar: true,
    // The desktop smoke test types with real key events, which need an offscreen window.
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true, offscreen: !!(SMOKE && process.env.PEARNOTE_SMOKE_PART) }
  })
  // Web links open in the browser; nothing else navigates the window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e, url) => {
    if (url !== win.webContents.getURL()) e.preventDefault()
    if (/^https?:/i.test(url)) shell.openExternal(url)
  })
  win.webContents.on('context-menu', editMenu)
  // Alt+Left and the mouse's back button go back, like the phone's Back.
  // Windows and Linux have no View menu, so handle Ctrl with +, -, = and 0 here.
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type === 'keyDown' && input.alt && input.key === 'ArrowLeft' && canBack) { e.preventDefault(); emitEvent('back'); return }
    if (process.platform !== 'darwin') {
      const next = nextZoomLevel(input, win.webContents.getZoomLevel())
      if (next !== null) { e.preventDefault(); win.webContents.setZoomLevel(next) }
    }
  })
  win.on('app-command', (_e, cmd) => { if (cmd === 'browser-backward' && canBack) emitEvent('back') })
  win.loadFile(paths.ui)
  if (SMOKE) require('./smoke-run').run({ app, win, worklet: () => worklet, dataDir, getTray: () => tray })
  // With the tray on, closing the window hides it and syncing goes on. Else
  // it stays until the typing in it is saved (before-quit).
  win.on('close', (e) => {
    if (quitting) return
    e.preventDefault()
    if (settings.keepOnline) win.hide()
    else app.quit()
  })
  win.on('closed', () => { win = null })
}

app.on('second-instance', (_e, argv) => {
  if (MOVING) return
  if (!win) return
  if (win.isMinimized()) win.restore()
  win.show()
  win.focus()
  sendLink(linkIn(argv))
})

app.on('open-url', (e, url) => { e.preventDefault(); sendLink(linkIn([url])) }) // macOS

app.whenReady().then(async () => {
  if (process.platform !== 'darwin') spelling.neverFetch()
  if (MOVING) return // desktop/moving.js
  // The chosen data folder is not there (a drive unplugged): never start
  // fresh, which would make a new identity. Ask instead.
  if (DATA_ROOT.missing) {
    const pick = dialog.showMessageBoxSync({
      type: 'warning',
      title: 'PearNote',
      message: 'PearNote cannot find its data folder',
      detail: DATA_ROOT.missing + '\n\nIf it is on a drive that is not plugged in, plug it in and try again.',
      buttons: ['Try again', 'Use the default folder', 'Quit'],
      defaultId: 0,
      cancelId: 2
    })
    if (pick === 1) {
      const sure = dialog.showMessageBoxSync({
        type: 'warning',
        title: 'PearNote',
        message: 'Use the default folder instead?',
        detail: 'PearNote will start with what is in ' + DEFAULT_ROOT + ', which is not the same as your notes in ' + DATA_ROOT.missing + '. Nothing in that folder is changed.',
        buttons: ['Use the default folder', 'Cancel'],
        defaultId: 1,
        cancelId: 1
      })
      if (sure === 0) dataFolder.clearPointer(POINTER)
    }
    if (pick !== 2) app.relaunch()
    app.exit(0)
    return
  }
  Menu.setApplicationMenu(process.platform === 'darwin' ? Menu.buildFromTemplate(MAC_MENU) : null)
  if (process.platform !== 'darwin') try { spelling.useOwnLists(paths.spelling) } catch (err) { log('spellcheck:', err.message) }
  // The page waits for the engine: its first calls need init to have run.
  try {
    await startWorklet()
  } catch (err) {
    log('worklet failed to start:', err.message)
    dialog.showErrorBox('PearNote could not start', err.message)
  }
  syncLoginItem()
  createWindow()
  if (settings.keepOnline) createTray()
  updates = startUpdates({ app, log, portable: !!PORTABLE, onChange: () => { setTrayMenu(); emitEvent('app:updateChanged', {}) } })
  app.on('activate', () => { if (!win) createWindow(); else showWindow() }) // macOS: the dock icon
})

app.on('window-all-closed', () => { if (!MOVING) app.quit() })

let leaving = false
app.on('before-quit', async (e) => {
  if (quitting || MOVING) return
  if (!worklet) { quitting = true; return }
  e.preventDefault()
  if (leaving) return
  leaving = true
  if (await typingSafe() || await quitAnyway()) {
    quitting = true
    await worklet.stop().catch(() => {})
    app.quit()
  }
  leaving = false
})

// The page saves what was typed, or keeps it for the next start.
async function typingSafe () {
  if (!win || win.isDestroyed() || win.webContents.isCrashed()) return true
  const asked = win.webContents.executeJavaScript('window.__pearLeave ? window.__pearLeave() : true').catch(() => true)
  return await Promise.race([asked, new Promise((resolve) => setTimeout(resolve, 10000))]) === true
}

async function quitAnyway () {
  showWindow()
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'PearNote',
    message: 'Your last changes are not saved',
    detail: 'PearNote could not save what you typed last. It is lost if you quit now. The disk may be full.',
    buttons: ['Keep PearNote open', 'Quit anyway'],
    defaultId: 0,
    cancelId: 0
  })
  return response === 1
}
