// Copy the parts of @peerloom/host that PearNote uses into
// desktop/vendor/peerloom-host/, from the sibling checkout ../peerloom-host.
// They use only Node built-ins, so the desktop app carries these files and
// not the whole package. Committed, so the Mac and Windows builds need no
// sibling checkout. From PearOffice.
//
// Usage: node scripts/vendor-peerloom-host.js
const fs = require('fs')
const path = require('path')

const root = path.join(__dirname, '..')
const from = path.join(root, '..', 'peerloom-host')
const to = path.join(root, 'desktop', 'vendor', 'peerloom-host')
const FILES = ['update-check.js', 'update-apply.js']

function vendor () {
  fs.rmSync(to, { recursive: true, force: true })
  fs.mkdirSync(to, { recursive: true })
  for (const f of FILES) fs.copyFileSync(path.join(from, 'src', f), path.join(to, f))
  fs.copyFileSync(path.join(from, 'LICENSE'), path.join(to, 'LICENSE'))
  const commit = (() => { try { return require('child_process').execFileSync('git', ['-C', from, 'rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim() } catch { return 'unknown' } })()
  fs.writeFileSync(path.join(to, 'README.md'), 'Copied from peerloom-host (' + commit + ') by scripts/vendor-peerloom-host.js. Do not edit here.\n')
}

if (require.main === module) { vendor(); console.log('vendored ' + FILES.join(', ') + ' from ' + from) }

module.exports = { FILES, from, to }
