// Smoke test part "share": share a note, make Can edit and Can view links
// (QR and link shown), cancel them, the People list, no shared mark or Stop sharing while
// nobody else is in it, Open a shared note refusing a link that is not one, and
// a link opened from outside asking first.

const { app } = require('electron')

module.exports = async function share (t) {
  const { js, step, waitFor, click, type, newNote } = t

  await newNote('Trip plan\nday one')
  await click('More')
  await click('Share with someone')
  await click('Share this note')
  await waitFor('shared', "[...document.querySelectorAll('.sheet button')].some((b) => b.textContent === 'Can edit')", 30000)
  // Nobody else is in it yet, so the list shows no shared mark.
  if (await js("!!document.querySelector('.pane-list .card [aria-label=\"Shared\"]')")) throw new Error('shared mark with nobody else in the note')
  step('share')

  await click('Can edit')
  await waitFor('invite QR', "!!document.querySelector('.sheet img[src^=\"data:image/svg+xml\"]') && document.querySelector('.sheet').textContent.includes('https://peerloomllc.com/note/join#')", 30000)
  if (!await js("document.querySelector('.sheet').textContent.includes('can edit the note')")) throw new Error('editor link text missing')
  await click('Done')
  await click('Can view')
  await waitFor('viewer link', "document.querySelector('.sheet') && document.querySelector('.sheet').textContent.includes('can read the note')", 30000)
  await click('Done')
  step('invite links')

  await waitFor('two open links', "document.querySelector('.sheet').textContent.includes('2 links are still open')")
  await click('Close open links')
  await waitFor('asks first', t.card('Close the open links?', 'Nobody can use the open links any more.'))
  await click('Close links')
  await waitFor('no open links', "!/links? (is|are) still open|Closing/.test(document.querySelector('.sheet').textContent)", 30000)
  step('cancel links')

  await waitFor('people list', "(() => { const s = document.querySelector('.sheet'); return !!s && s.textContent.includes('People') && s.textContent.includes('You') && s.textContent.includes('Owner') })()")
  if (await js("document.querySelector('.sheet').textContent.includes('Stop sharing')")) throw new Error('Stop sharing shown with nobody else in the note')
  await js("document.querySelector('.scrim').click()")
  step('people')

  await click('Menu')
  await click('Open a shared note')
  await js("document.querySelector('.sheet textarea').focus()")
  await type('hello')
  await click('Open')
  await waitFor('bad link refused', t.card('That did not work', 'not a PearNote invite link'))
  await click('Close')
  await click('Cancel')
  step('open a shared note')

  const openLink = () => app.emit('second-instance', {}, ['pearnote://join#v=1'])
  const question = "document.querySelector('.scrim.center .sheet')?.textContent.includes('Join this note?')"
  openLink()
  await waitFor('the question', question)
  await click('Cancel')
  await waitFor('nothing opened', "!document.querySelector('.sheet')")
  openLink()
  await waitFor('the question again', question)
  await click('Join')
  await waitFor('damaged link refused', t.card('That did not work', 'This invite link is damaged'))
  await click('Close')
  await click('Cancel')
  step('a link asks first')
  return true
}
