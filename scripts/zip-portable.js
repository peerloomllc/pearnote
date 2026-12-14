// The portable Windows copy: desktop/dist/win-unpacked zipped as a folder
// named PearNote, with a file named "portable" beside PearNote.exe. That file
// makes the app keep its notes, settings and cache in "PearNote Data" beside
// it and write nothing to AppData or the registry (desktop/portable.js).
// Unzip anywhere, a USB drive included, and run PearNote.exe. From
// PearOffice, with fflate in place of JSZip.
const fs = require('fs')
const path = require('path')
const { zipSync, strToU8 } = require('fflate')

const root = path.join(__dirname, '..')
const dist = path.join(root, 'desktop', 'dist')
const unpacked = path.join(dist, 'win-unpacked')
if (!fs.existsSync(path.join(unpacked, 'PearNote.exe'))) throw new Error('no desktop/dist/win-unpacked/PearNote.exe to zip')
const version = require(path.join(root, 'desktop', 'package.json')).version
const out = path.join(dist, 'PearNote-' + version + '-win-portable.zip')

const files = {}
function add (dir, into) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) add(p, into + e.name + '/')
    else files[into + e.name] = fs.readFileSync(p)
  }
}
add(unpacked, 'PearNote/')
files['PearNote/portable'] = strToU8('This copy of PearNote is portable: it keeps everything in the PearNote Data folder beside it.\r\n')
fs.writeFileSync(out, zipSync(files, { level: 6 }))
console.log('ok - built desktop/dist/' + path.basename(out))
