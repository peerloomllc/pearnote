// Smoke test part "links": typing [[ links to another note, the link opens
// it, and that note lists the one linking to it.

module.exports = async function links (t) {
  const { js, step, waitFor, type, newNote, openNote } = t

  await newNote('Target\nthe linked note')
  await newNote('Source\nsee ')
  await type('[[')
  await waitFor('link picker', "!!document.querySelector('.sheet[aria-label=\"Link to a note\"]') && [...document.querySelectorAll('.sheet .card-title')].some((c) => c.textContent === 'Target')")
  await js("[...document.querySelectorAll('.sheet .card')].find((c) => c.textContent === 'Target').click()")
  await waitFor('link in the note', "(() => { const l = document.querySelector('.pane-main .ProseMirror .note-link'); return !!l && l.textContent.includes('Target') && !document.querySelector('.pane-main .ProseMirror').textContent.includes('[[') })()")
  step('[[ makes a link')

  await js("document.querySelector('.pane-main .ProseMirror .note-link').click()")
  await waitFor('Target open from the link', "!!document.querySelector('.pane-main .ProseMirror') && document.querySelector('.pane-main .ProseMirror').textContent.startsWith('Target')")
  step('link opens the note')

  await waitFor('Linked from Source', "(() => { const b = document.querySelector('.pane-main .backlinks'); return !!b && b.textContent.includes('Linked from') && b.textContent.includes('Source') })()")
  await openNote('Source')
  step('linked from')
  return true
}
