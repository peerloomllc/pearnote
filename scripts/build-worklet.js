// Build the desktop worklet bundle for this machine: dist/worklet/worklet.bundle
// plus its native addons. Electron starts it with the bare-runtime binary.
// (Phones use build:bare and build:bare:ios.) From PearOffice.
const fs = require('fs')
const path = require('path')
const { execFileSync } = require('child_process')

const root = path.join(__dirname, '..')
const host = process.env.BARE_HOST || (process.platform + '-' + process.arch)
// WORKLET_OUT: stage-desktop.js builds another target's bundle straight into
// the installer's resources, so the dev run's bundle stays this machine's.
const out = process.env.WORKLET_OUT || path.join(root, 'dist', 'worklet', 'worklet.bundle')

fs.rmSync(path.dirname(out), { recursive: true, force: true })
execFileSync(process.execPath, [
  path.join(root, 'node_modules', 'bare-pack', 'bin.js'),
  '--host', host,
  '--offload-addons',
  '--defer', 'fs',
  '--imports', path.join(root, 'scripts', 'bare-imports.js'),
  '-o', out,
  path.join(root, 'src', 'bare.js')
], { cwd: root, stdio: 'inherit' })
console.log('built ' + path.relative(root, out) + ' for ' + host)
