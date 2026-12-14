// Smoke test part "computer": This computer's Keep syncing (the tray) and
// Start at login (a smoke run fakes the system's login entry, desktop/login.js).

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function computer (t) {
  const { step, waitFor, click, dataDir, getTray } = t
  const settings = () => JSON.parse(fs.readFileSync(path.join(dataDir, 'desktop-settings.json'), 'utf8'))
  const KEEP = 'Keep syncing when the window is closed'
  const LOGIN = 'Start when the computer starts'
  const pressed = (label, on) => `[...document.querySelectorAll('.sheet .menu-item')].some((b) => b.textContent === ${JSON.stringify(label)} && b.getAttribute('aria-pressed') === ${JSON.stringify(String(on))})`

  await click('Menu')
  await click('This computer')
  await waitFor('This computer settings', pressed(KEEP, false))
  if (await t.js("document.querySelector('.data-folder') !== null")) throw new Error('Data folder shown outside an installed Windows copy')

  await click(KEEP)
  await waitFor('keep syncing on', pressed(KEEP, true))
  if (!getTray() || !settings().keepOnline) throw new Error('no tray after Keep syncing')
  step('keep syncing')

  await click(LOGIN)
  await waitFor('start at login on', pressed(LOGIN, true))
  if (!settings().startAtLogin) throw new Error('start at login not saved')
  step('start at login')

  // Turning Keep syncing off turns Start at login off too.
  await click(KEEP)
  await waitFor('both off', pressed(KEEP, false) + ' && ' + pressed(LOGIN, false))
  if (getTray() || settings().startAtLogin) throw new Error('tray or login entry left after turning off')
  step('both off')
  return true
}
