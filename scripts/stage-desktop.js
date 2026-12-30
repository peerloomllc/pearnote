// Stage what the packaged desktop app needs next to Electron, for one target
// (from PearOffice):
//   desktop/build/resources/bare/bare(.exe)       the Bare runtime
//   desktop/build/resources/worklet/              worklet bundle + its addons
//   desktop/build/resources/ui/index.html         the web UI, one file
//   desktop/build/resources/spelling/             every language's spelling list (not on a Mac)
//   desktop/build/resources/LICENSE.txt, THIRD-PARTY-NOTICES.txt
// electron-builder copies that folder into the app's resources (see
// desktop/package.json "build.extraResources" and desktop/paths.js).
//
// Usage: node scripts/stage-desktop.js [--platform darwin] [--arch arm64]
// Defaults to this machine. The bundle can be built for another platform from
// here, because the addon packages ship prebuilds for every platform.

const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const root = path.join(__dirname, '..')
const arg = (name, fallback) => { const i = process.argv.indexOf('--' + name); return i === -1 ? fallback : process.argv[i + 1] }
const platform = arg('platform', process.platform)
const arch = arg('arch', process.arch)
const host = platform + '-' + arch
const out = path.join(root, 'desktop', 'build', 'resources')

fs.rmSync(out, { recursive: true, force: true })
fs.mkdirSync(path.join(out, 'bare'), { recursive: true })

// 1. The Bare runtime for the target. npm only installs this machine's
//    binary, so fetch another platform's on demand.
const runtimeVersion = require(path.join(root, 'node_modules', 'bare-runtime', 'package.json')).version
const runtimeDir = path.join(root, 'node_modules', 'bare-runtime-' + host)
if (!fs.existsSync(runtimeDir)) {
  execFileSync('npm', ['install', '--no-save', '--force', 'bare-runtime-' + host + '@' + runtimeVersion], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  // That install unpacks this machine's runtime again without its run
  // permission, which breaks the dev run (spawn EACCES).
  const own = path.join(root, 'node_modules', 'bare-runtime-' + process.platform + '-' + process.arch, 'bin', 'bare')
  if (process.platform !== 'win32' && fs.existsSync(own)) fs.chmodSync(own, 0o755)
}
const bareName = platform === 'win32' ? 'bare.exe' : 'bare'
fs.copyFileSync(path.join(runtimeDir, 'bin', bareName), path.join(out, 'bare', bareName))
if (platform !== 'win32') fs.chmodSync(path.join(out, 'bare', bareName), 0o755)
// The Linux binary ships with debug info (93 MB); stripping saves ~25 MB.
if (platform === 'linux' && process.platform === 'linux') {
  try { execFileSync('strip', ['--strip-unneeded', path.join(out, 'bare', bareName)]) } catch { console.log('strip not available, shipping unstripped') }
}

// 2. The worklet bundle with the target's native addons beside it. Every
//    addon it loads must be there, or the app fails only on the user's
//    machine.
execFileSync(process.execPath, [path.join(root, 'scripts', 'build-worklet.js')], { cwd: root, stdio: 'inherit', env: { ...process.env, BARE_HOST: host, WORKLET_OUT: path.join(out, 'worklet', 'worklet.bundle') } })
require('./check-addons').assertAddons(path.join(out, 'worklet', 'worklet.bundle'), host)

// 3. The UI, minified, as one file.
execFileSync(process.execPath, [path.join(root, 'scripts', 'build-ui.mjs'), '--minify'], { cwd: root, stdio: 'inherit' })
fs.mkdirSync(path.join(out, 'ui'))
fs.copyFileSync(path.join(root, 'assets', 'index.html'), path.join(out, 'ui', 'index.html'))

// 4. The spelling lists. A Mac checks spelling itself.
if (platform !== 'darwin') {
  execFileSync(process.execPath, [path.join(root, 'scripts', 'spelling-lists.js')], { cwd: root, stdio: 'inherit' })
  fs.cpSync(path.join(root, 'desktop', 'build', 'spelling'), path.join(out, 'spelling'), { recursive: true })
}

// 5. Licences: PearNote's own and every bundled package's.
const { notices } = require('./third-party-notices')
const n = notices([path.join(out, 'worklet', 'worklet.bundle'), path.join(root, 'dist', 'ui-meta.json')], {
  extraDirs: [runtimeDir, path.join(root, 'node_modules', 'bare-runtime')]
})
const lists = platform === 'darwin' ? '' : "\n\nThe spelling lists in the folder spelling are Chromium's, from https://chromium.googlesource.com/chromium/deps/hunspell_dictionaries. Their licences (COPYING and LICENSE) are in that folder.\n"
fs.writeFileSync(path.join(out, 'THIRD-PARTY-NOTICES.txt'), n.text + lists)
fs.copyFileSync(path.join(root, 'LICENSE'), path.join(out, 'LICENSE.txt'))
console.log('third-party notices: ' + n.count + ' packages' + (n.missing.length ? ', no licence file in ' + n.missing.join(', ') : ''))

console.log('staged desktop resources for ' + host)
