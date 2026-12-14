// Build the Windows installer (NSIS, x64) and the portable zip on this Linux
// machine. Needs Wine
// (electron-builder runs NSIS and edits the exe's resources through it).
// Staging checks that every native addon has its Windows file. From
// PearOffice. The installer is unsigned (no Windows code-signing
// certificate); it is not started here, so check it on Windows before a
// release.
const { execFileSync } = require('child_process')
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
execFileSync(process.execPath, [path.join(root, 'scripts', 'stage-desktop.js'), '--platform', 'win32', '--arch', 'x64'], { stdio: 'inherit' })
const dist = path.join(root, 'desktop', 'dist')
if (fs.existsSync(dist)) {
  for (const f of fs.readdirSync(dist)) {
    if (/^PearNote-Setup-|^PearNote-.*-win-portable\.zip$|^win-unpacked$/.test(f)) fs.rmSync(path.join(dist, f), { recursive: true, force: true })
  }
}
execFileSync('npx', ['electron-builder', '--win', '--x64', '--publish', 'never'], { cwd: path.join(root, 'desktop'), stdio: 'inherit' })

// The packaged app must hold the Windows runtime, the bundle and the UI.
const res = path.join(dist, 'win-unpacked', 'resources')
for (const f of ['bare/bare.exe', 'worklet/worklet.bundle', 'ui/index.html']) {
  if (!fs.existsSync(path.join(res, f))) throw new Error('packaged app is missing ' + f)
}
require('./check-addons').assertAddons(path.join(res, 'worklet', 'worklet.bundle'), 'win32-x64')
const setup = fs.readdirSync(dist).find((f) => /^PearNote-Setup-.*\.exe$/.test(f))
if (!setup) throw new Error('no installer in desktop/dist')
console.log('ok - built desktop/dist/' + setup)

// The portable copy, from the same unpacked app.
execFileSync(process.execPath, [path.join(root, 'scripts', 'zip-portable.js')], { stdio: 'inherit' })
