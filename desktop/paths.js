// Where the Bare binary, the worklet bundle and the UI live in development
// (the repo checkout). Packaged paths come with the installers.

const path = require('node:path')

function resolvePaths () {
  const bareName = process.platform === 'win32' ? 'bare.exe' : 'bare'
  const root = path.join(__dirname, '..')
  return {
    bare: path.join(root, 'node_modules', `bare-runtime-${process.platform}-${process.arch}`, 'bin', bareName),
    bundle: path.join(root, 'dist', 'worklet', 'worklet.bundle'),
    ui: path.join(root, 'assets', 'index.html'),
    icon: path.join(root, 'assets', 'images', 'icon.png')
  }
}

module.exports = { resolvePaths }
