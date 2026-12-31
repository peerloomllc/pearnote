// The AppImage's own menu entry and icon (desktop/appimage.js).

const test = require('node:test')
const assert = require('node:assert')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { installMenuEntry, shouldInstallMenuEntry, menuEntry } = require('../desktop/appimage')

const image = { resize: ({ width }) => ({ toPNG: () => Buffer.from('png' + width) }) }

test('an AppImage adds a menu entry named for its window, with an icon', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-appimage-'))
  assert.equal(installMenuEntry({ appImage: '/apps/Pear Note.AppImage', image, dataHome: home, refresh: false, desktopIntegration: '' }), true)
  const entry = fs.readFileSync(path.join(home, 'applications', 'pearnote-desktop.desktop'), 'utf8')
  assert.match(entry, /^Exec="\/apps\/Pear Note\.AppImage" %U$/m)
  assert.match(entry, /^Icon=pearnote-desktop$/m)
  assert.match(entry, /^StartupWMClass=pearnote-desktop$/m)
  assert.match(entry, /^MimeType=x-scheme-handler\/pearnote;$/m)
  assert.equal(fs.readFileSync(path.join(home, 'icons', 'hicolor', '512x512', 'apps', 'pearnote-desktop.png'), 'utf8'), 'png512')
  assert.equal(installMenuEntry({ appImage: '/apps/Pear Note.AppImage', image, dataHome: home, refresh: false, desktopIntegration: '' }), false, 'nothing to change the second time')
  assert.equal(installMenuEntry({ appImage: '/elsewhere/PearNote.AppImage', image, dataHome: home, refresh: false, desktopIntegration: '' }), true, 'moved: rewritten')
  assert.equal(fs.readFileSync(path.join(home, 'applications', 'pearnote-desktop.desktop'), 'utf8'), menuEntry('/elsewhere/PearNote.AppImage'))
  assert.equal(installMenuEntry({ appImage: '/managed/PearNote.AppImage', image, dataHome: home, refresh: false, desktopIntegration: '1' }), false, 'launcher-managed: untouched')
  assert.equal(fs.readFileSync(path.join(home, 'applications', 'pearnote-desktop.desktop'), 'utf8'), menuEntry('/elsewhere/PearNote.AppImage'))
  assert.equal(installMenuEntry({ appImage: undefined, image, dataHome: home, refresh: false, desktopIntegration: '' }), false, 'not an AppImage: nothing')
  fs.rmSync(home, { recursive: true })
})

test('skips writing a menu entry for test runs and launcher-managed AppImages', () => {
  const base = { env: { APPIMAGE: '/apps/PearNote.AppImage' }, argv: ['pearnote'], platform: 'linux' }
  assert.equal(shouldInstallMenuEntry(base), true)
  assert.equal(shouldInstallMenuEntry({ ...base, env: { ...base.env, DESKTOPINTEGRATION: '1' } }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, env: { ...base.env, DESKTOPINTEGRATION: '0' } }), true)
  assert.equal(shouldInstallMenuEntry({ ...base, env: { ...base.env, PEARNOTE_SMOKE: '1' } }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, env: { ...base.env, PEARNOTE_DATA: '/tmp/test' } }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, argv: ['pearnote', '--user-data-dir=/tmp/test'] }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, argv: ['pearnote', '--user-data-dir', '/tmp/test'] }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, portable: true }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, moving: true }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, platform: 'darwin' }), false)
  assert.equal(shouldInstallMenuEntry({ ...base, env: {} }), false)
})
