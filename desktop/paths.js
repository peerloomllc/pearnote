// Where the Bare binary, the worklet bundle and the UI live, in development
// (the repo checkout) and in a packaged app (process.resourcesPath, staged by
// scripts/stage-desktop.js).

const path = require('node:path')

function resolvePaths ({ packaged, resourcesPath }) {
  const bareName = process.platform === 'win32' ? 'bare.exe' : 'bare'
  if (packaged) {
    return {
      bare: path.join(resourcesPath, 'bare', bareName),
      bundle: path.join(resourcesPath, 'worklet', 'worklet.bundle'),
      ui: path.join(resourcesPath, 'ui', 'index.html'),
      spelling: path.join(resourcesPath, 'spelling'),
      icon: path.join(__dirname, 'build', 'icon.png')
    }
  }
  const root = path.join(__dirname, '..')
  return {
    bare: path.join(root, 'node_modules', `bare-runtime-${process.platform}-${process.arch}`, 'bin', bareName),
    bundle: path.join(root, 'dist', 'worklet', 'worklet.bundle'),
    ui: path.join(root, 'assets', 'index.html'),
    spelling: path.join(__dirname, 'build', 'spelling'),
    icon: path.join(root, 'assets', 'images', 'icon.png')
  }
}

module.exports = { resolvePaths }
