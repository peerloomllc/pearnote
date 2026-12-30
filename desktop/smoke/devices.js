// Smoke test part "devices": Your devices says only this computer has the
// notes, Link another shows a code, linking asks first, and the recovery
// phrase is kept and shown by the shell, not the page. Until it is shown, a
// dot on Menu reminds you to write it down.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function devices (t) {
  const { js, step, waitFor, click, type, boxes, dataDir, newNote } = t
  const dot = "!!document.querySelector('[aria-label=\"Menu\"] .nudge-dot')"

  await newNote('Keep\nthis one')
  await waitFor('reminder dot', dot)
  await click('Menu')
  await click('Settings')
  await waitFor('reminder line', "document.querySelector('.pane-main').textContent.includes('Write down your recovery phrase')")
  await click('Your devices')
  await waitFor('only this device', "document.querySelector('.pane-main').textContent.includes('Only this device has your notes.')")
  step('device list')

  await click('Link another')
  await waitFor('QR code', "!!document.querySelector('.sheet img[src^=\"data:image/svg+xml\"]')", 60000)
  await click('Close')
  await waitFor('sheet closed', "!document.querySelector('.sheet')")
  step('link code')

  await click('Link this one')
  await js("document.querySelector('.sheet textarea').focus()")
  await type('hello')
  await click('Link')
  await waitFor('the question', "document.querySelector('.scrim.center .sheet')?.textContent.includes('Link this computer to another device?')")
  await click('Cancel')
  await waitFor('nothing was linked', "!!document.querySelector('.sheet textarea') && !document.querySelector('.sheet .error')")
  await js("document.querySelector('.sheet textarea').focus()")
  await type('hello')
  await click('Link')
  await waitFor('the question again', "!!document.querySelector('.scrim.center')")
  await js("[...document.querySelectorAll('.scrim.center button')].find((b) => b.textContent === 'Link').click()")
  await waitFor('bad link refused', "document.querySelector('.sheet .error')?.textContent.includes('not a PearNote link')")
  await click('Cancel')
  step('linking asks first')

  // The worklet hands the phrase to the shell, which keeps it (main.js storePhrase).
  if (!fs.existsSync(path.join(dataDir, 'electron', 'phrase'))) throw new Error('recovery phrase not stored')
  await click('Recovery phrase')
  await click('Show the words')
  for (let i = 0; i < 100 && !boxes.length; i++) await t.sleep(100)
  if (!/^(\d+\. [a-z]+(\n|$)){12}$/.test(boxes[0]?.detail || '')) throw new Error('the phrase is not 12 words')
  const answer = await js("new Promise((resolve) => { const was = window.__pearResponse; window.__pearResponse = (m) => { if (m.id !== -1) return was(m); window.__pearResponse = was; resolve(m) }; window.ReactNativeWebView.postMessage(JSON.stringify({ id: -1, method: 'device:phrase' })) })")
  if (answer.result || answer.error !== 'not available') throw new Error('the page got an answer: ' + answer.error)
  await waitFor('reminder gone', "!document.querySelector('.sheet') && !document.querySelector('.nudge-dot')")
  await click('Back')
  await click('Back')
  await waitFor('back on the list, no dot', "!!document.querySelector('[aria-label=\"Menu\"]') && !" + dot)
  step('recovery phrase')

  // A link that reads well but leads nowhere: it stops at this device's notes.
  const nowhere = 'pearnote://pair?topic=' + 'a'.repeat(64) + '&handshake=' + 'b'.repeat(64) + '&identity=' + 'c'.repeat(64) + '&expires=' + (Date.now() + 600000)
  const tryLink = async () => {
    await click('Menu')
    await click('Settings')
    await click('Your devices')
    await click('Link this one')
    await js("document.querySelector('.sheet textarea').focus()")
    await js('document.execCommand("insertText", false, ' + JSON.stringify(nowhere) + ')')
    await click('Link')
    await waitFor('the question for this link', "!!document.querySelector('.scrim.center')")
    await js("[...document.querySelectorAll('.scrim.center button')].find((b) => b.textContent === 'Link').click()")
  }
  await tryLink()
  await waitFor('refused, naming the vault', "document.querySelector('.sheet .error')?.textContent.includes('already has notes in the vault \"Notes\"')")
  await click('Cancel')
  await click('Back')
  await click('Back')
  await t.openNote('Keep')
  await click('More')
  await click('Move to trash')
  await waitFor('the list empty', "!document.querySelector('.pane-list .card-title')")
  await tryLink()
  await waitFor('asked about the trash', "document.querySelector('.scrim.center .sheet')?.textContent.includes('Delete the notes in the Trash?')")
  await js("[...document.querySelectorAll('.scrim.center button')].find((b) => b.textContent === 'Cancel').click()")
  await waitFor('back on the sheet', "!document.querySelector('.scrim.center') && !!document.querySelector('.sheet textarea')")
  await click('Cancel')
  await click('Back')
  await click('Back')
  await click('Menu')
  await click('Trash')
  await waitFor('the note still in the trash', "document.querySelector('.pane-main').textContent.includes('Keep')")
  step('notes in the trash: linking asks first')
  return true
}
