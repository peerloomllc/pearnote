// Store and website screenshots of the desktop app, from store screenshot mode
// (src/ui/screenshot.js). Builds the UI and worklet, opens the desktop app
// with a throwaway data folder, and for each scene sets
// window.__PEARNOTE_SCREENSHOT_SCENE before the page loads (Chrome DevTools
// Protocol), reloads and captures the page at 1440 x 900.
//
//   node scripts/desktop-screenshots.js [scenes]   (default 2,3,5)
//
// A window opens on the screen while it runs. Output:
// metadata/desktop/screenshots/scene-N.png
const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const root = path.join(__dirname, '..')
const scenes = (process.argv[2] || '2,3,5').split(',').map(Number)
const out = path.join(root, 'metadata', 'desktop', 'screenshots')
const PORT = 9333
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function main () {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-ui.mjs')], { cwd: root, stdio: 'inherit' })
  execFileSync(process.execPath, [path.join(root, 'scripts', 'build-worklet.js')], { cwd: root, stdio: 'inherit' })
  fs.mkdirSync(out, { recursive: true })
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-shots-'))
  const electron = require(path.join(root, 'desktop', 'node_modules', 'electron'))
  const args = ['--remote-debugging-port=' + PORT, path.join(root, 'desktop')]
  if (process.platform === 'linux') args.unshift('--no-sandbox')
  const child = spawn(electron, args, { env: { ...process.env, PEARNOTE_DATA: data, PEARNOTE_NO_UPDATE_CHECK: '1' }, stdio: 'ignore' })
  try {
    let target
    for (let i = 0; i < 60 && !target; i++) {
      await sleep(500)
      try { target = (await (await fetch(`http://127.0.0.1:${PORT}/json`)).json()).find((t) => t.type === 'page') } catch {}
    }
    if (!target) throw new Error('the desktop app did not start')
    const ws = new WebSocket(target.webSocketDebuggerUrl)
    await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject })
    let next = 1
    const waiting = new Map()
    ws.onmessage = (m) => { const msg = JSON.parse(m.data); if (waiting.has(msg.id)) { waiting.get(msg.id)(msg); waiting.delete(msg.id) } }
    const send = (method, params = {}) => new Promise((resolve, reject) => {
      const id = next++
      waiting.set(id, (msg) => (msg.error ? reject(new Error(method + ': ' + msg.error.message)) : resolve(msg.result)))
      ws.send(JSON.stringify({ id, method, params }))
    })
    await send('Page.enable')
    await send('Emulation.setDeviceMetricsOverride', { width: 1440, height: 900, deviceScaleFactor: 1, mobile: false })
    let script = null
    for (const n of scenes) {
      if (script) await send('Page.removeScriptToEvaluateOnNewDocument', { identifier: script })
      script = (await send('Page.addScriptToEvaluateOnNewDocument', { source: `window.__PEARNOTE_SCREENSHOT_SCENE=${n}` })).identifier
      await send('Page.reload')
      await sleep(4000)
      const { data: png } = await send('Page.captureScreenshot', { format: 'png' })
      fs.writeFileSync(path.join(out, `scene-${n}.png`), Buffer.from(png, 'base64'))
      console.log('scene ' + n)
    }
    ws.close()
  } finally {
    child.kill()
    await sleep(1000)
    fs.rmSync(data, { recursive: true, force: true })
  }
  console.log('Done: ' + out)
}

main().catch((e) => { console.error(e.message); process.exit(1) })
