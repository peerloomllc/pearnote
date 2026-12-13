// Import overrides for bare-pack (--imports), as in PearOffice. Keep this map
// small: a key here replaces that specifier anywhere in the module graph.
// Targets are file: URLs (plain paths fail on Windows).
const path = require('path')
const { pathToFileURL } = require('url')

module.exports = {
  // lib0 (used by Yjs) requires node:crypto for getRandomValues. Bare has no
  // node:crypto.
  'node:crypto': pathToFileURL(path.join(__dirname, '..', 'src', 'shims', 'node-crypto.js')).href
}
