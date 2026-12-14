// Smoke test part "devices": Your devices says only this computer has the
// notes, Link another shows a code, and the recovery phrase is kept by the
// shell and shown.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function devices (t) {
  const { js, step, waitFor, click, dataDir } = t

  await click('Menu')
  await click('Settings')
  await click('Your devices')
  await waitFor('only this device', "document.querySelector('.pane-main').textContent.includes('Only this device has your notes.')")
  step('device list')

  await click('Link another')
  await waitFor('QR code', "!!document.querySelector('.sheet img[src^=\"data:image/svg+xml\"]')", 60000)
  await click('Close')
  await waitFor('sheet closed', "!document.querySelector('.sheet')")
  step('link code')

  // The worklet hands the phrase to the shell, which keeps it (main.js storePhrase).
  if (!fs.existsSync(path.join(dataDir, 'electron', 'phrase'))) throw new Error('recovery phrase not stored')
  await click('Recovery phrase')
  await click('Show the words')
  await waitFor('12 words', "document.querySelectorAll('.sheet ol li').length === 12")
  const words = await js("[...document.querySelectorAll('.sheet ol li')].every((li) => /^[a-z]+$/.test(li.textContent))")
  if (!words) throw new Error('the phrase is not 12 words')
  step('recovery phrase')
  return true
}
