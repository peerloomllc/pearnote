// Build the UI and worklet, then start the desktop app from the checkout.
// Uses its own data folder, ~/.pearnote-dev (PEARNOTE_DATA to override).
const { execFileSync, spawn } = require('child_process')
const fs = require('fs')
const path = require('path')
const os = require('os')

const root = path.join(__dirname, '..')
execFileSync(process.execPath, [path.join(root, 'scripts', 'build-ui.mjs')], { cwd: root, stdio: 'inherit' })
execFileSync(process.execPath, [path.join(root, 'scripts', 'build-worklet.js')], { cwd: root, stdio: 'inherit' })
if (process.platform !== 'darwin') execFileSync(process.execPath, [path.join(root, 'scripts', 'spelling-lists.js')], { cwd: root, stdio: 'inherit' })
// npm sometimes installs the Bare binary without the execute bit.
const bare = path.join(root, 'node_modules', `bare-runtime-${process.platform}-${process.arch}`, 'bin', process.platform === 'win32' ? 'bare.exe' : 'bare')
if (process.platform !== 'win32') fs.chmodSync(bare, 0o755)

const electron = require(path.join(root, 'desktop', 'node_modules', 'electron'))
const args = [path.join(root, 'desktop'), ...process.argv.slice(2)]
// Fedora's packaged Electron sandbox helper is not set up for a dev checkout.
if (process.platform === 'linux') args.unshift('--no-sandbox')
const env = { ...process.env, PEARNOTE_DATA: process.env.PEARNOTE_DATA || path.join(os.homedir(), '.pearnote-dev') }
spawn(electron, args, { stdio: 'inherit', env }).on('exit', (code) => process.exit(code || 0))
