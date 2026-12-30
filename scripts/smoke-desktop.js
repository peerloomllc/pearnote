// Desktop smoke test: builds the UI and the worklet, then runs each part of
// desktop/smoke-run.js in its own Electron launch with an offscreen window
// and a throwaway data folder. Prints one ok or not ok line per part.
//   node scripts/smoke-desktop.js [--part notes,links,files,devices,computer,share,first,vaults,folders,spelling,saving]
const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')
const { PARTS } = require('../desktop/smoke-run')

const root = path.join(__dirname, '..')
// Electron's offscreen window still needs a display on Linux.
if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
  console.log('skip - desktop smoke: no display')
  process.exit(0)
}
const i = process.argv.indexOf('--part')
const parts = i > 0 ? process.argv[i + 1].split(',') : PARTS
const bad = parts.filter((p) => !PARTS.includes(p))
if (bad.length) { console.error('unknown part ' + bad.join(', ') + ' (parts: ' + PARTS.join(', ') + ')'); process.exit(2) }

execFileSync(process.execPath, [path.join(root, 'scripts', 'build-ui.mjs')], { cwd: root, stdio: 'inherit' })
execFileSync(process.execPath, [path.join(root, 'scripts', 'build-worklet.js')], { cwd: root, stdio: 'inherit' })
if (process.platform !== 'darwin') execFileSync(process.execPath, [path.join(root, 'scripts', 'spelling-lists.js')], { cwd: root, stdio: 'inherit' })
// npm sometimes installs the Bare binary without the execute bit.
const bare = path.join(root, 'node_modules', `bare-runtime-${process.platform}-${process.arch}`, 'bin', process.platform === 'win32' ? 'bare.exe' : 'bare')
if (process.platform !== 'win32') fs.chmodSync(bare, 0o755)

const electron = require(path.join(root, 'desktop', 'node_modules', 'electron'))
const args = [path.join(root, 'desktop')]
if (process.platform === 'linux') args.unshift('--no-sandbox', '--disable-gpu')
const TIMEOUT = 90000

function runPart (part) {
  return new Promise((resolve) => {
    const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-smoke-' + part + '-'))
    const started = Date.now()
    const child = spawn(electron, args, { env: { ...process.env, PEARNOTE_SMOKE: '1', PEARNOTE_SMOKE_PART: part, PEARNOTE_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] })
    let out = ''
    child.stdout.on('data', (d) => { out += d })
    child.stderr.on('data', (d) => { out += d })
    const timer = setTimeout(() => { out += '\ntimed out after ' + TIMEOUT / 1000 + ' s'; child.kill('SIGKILL') }, TIMEOUT)
    child.on('exit', () => {
      clearTimeout(timer)
      fs.rmSync(data, { recursive: true, force: true })
      const seconds = ((Date.now() - started) / 1000).toFixed(1)
      const line = out.split('\n').find((l) => l.startsWith('SMOKE_RESULT '))
      const result = line ? JSON.parse(line.slice(13)) : { ok: false, error: 'no result line', tail: out.slice(-1500) }
      resolve({ seconds, result })
    })
  })
}

;(async () => {
  const failed = []
  for (const part of parts) {
    const { seconds, result } = await runPart(part)
    if (result.ok) console.log('ok - desktop smoke ' + part + ' (' + seconds + ' s): ' + result.steps.join(', '))
    else { failed.push(part); console.error('not ok - desktop smoke ' + part + ' (' + seconds + ' s) ' + JSON.stringify(result)) }
  }
  if (failed.length) console.error('not ok - desktop smoke: ' + failed.length + ' of ' + parts.length + ' parts failed (' + failed.join(', ') + ')')
  else console.log('ok - desktop smoke: ' + parts.length + ' of ' + parts.length + ' parts passed')
  process.exit(failed.length ? 1 : 0)
})()
