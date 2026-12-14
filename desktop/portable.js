// A portable copy on Windows (scripts/zip-portable.js): a file named "portable"
// beside PearNote.exe. Everything Electron and the worklet would keep in
// AppData then goes in "PearNote Data" beside it, and the copy does not
// start at login, so it leaves nothing on the computer it ran on. Updates
// point at the download instead of installing (desktop/updates.js). From
// PearOffice.
const fs = require('fs')
const path = require('path')

function portableRoot ({ app, platform = process.platform, execPath = process.execPath }) {
  if (platform !== 'win32' || !app.isPackaged) return null
  const dir = path.dirname(execPath)
  return fs.existsSync(path.join(dir, 'portable')) ? path.join(dir, 'PearNote Data') : null
}

// Point every folder Electron writes to inside root. Call before app is ready.
function usePortableRoot (app, root) {
  for (const [name, sub] of [['userData', 'electron'], ['sessionData', 'electron'], ['crashDumps', 'crash'], ['logs', 'logs'], ['temp', 'temp']]) {
    const dir = path.join(root, sub)
    fs.mkdirSync(dir, { recursive: true })
    app.setPath(name, dir)
  }
}

module.exports = { portableRoot, usePortableRoot }
