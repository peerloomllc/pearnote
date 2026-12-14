// Smoke test part "notes": the list beside the open note, typing, search,
// pins, tags and the trash.

module.exports = async function notes (t) {
  const { js, step, waitFor, click, type, newNote, openNote } = t

  if (!await js("!!document.querySelector('.split .pane-list') && !!document.querySelector('.split .pane-main')")) throw new Error('the list is not beside the note in a wide window')
  await newNote('Groceries\nmilk and eggs')
  await newNote('Ideas\na garden shed')
  step('two notes typed, listed beside the open one')

  // Search finds a note by its body.
  await js("document.querySelector('.pane-list .search input').focus()")
  await type('eggs')
  await waitFor('search for eggs', "(() => { const t = [...document.querySelectorAll('.pane-list .card-title')].map((x) => x.textContent); return t.length === 1 && t[0] === 'Groceries' })()")
  await click('Clear search')
  await waitFor('both notes again', "document.querySelectorAll('.pane-list .card').length === 2")
  step('search')

  // A pinned note goes to the top, under Pinned.
  await openNote('Groceries')
  await click('Pin')
  await waitFor('Pinned section', "(() => { const s = document.querySelector('.pane-list .section'); const c = document.querySelector('.pane-list .card-title'); return s && s.textContent === 'Pinned' && c.textContent === 'Groceries' })()")
  step('pin')

  // A new tag from the note's Tags sheet shows as a chip that filters.
  await click('Tags')
  await waitFor('tags sheet', "!!document.querySelector('.sheet input.field')")
  await js("document.querySelector('.sheet input.field').focus()")
  await type('Home\n')
  await waitFor('tag on the note', "[...document.querySelectorAll('.sheet .menu-item')].some((b) => b.textContent.includes('Home') && b.getAttribute('aria-pressed') === 'true')")
  await js("document.querySelector('.scrim').click()")
  await click('Home')
  await waitFor('tag filter', "(() => { const t = [...document.querySelectorAll('.pane-list .card-title')].map((x) => x.textContent); return t.length === 1 && t[0] === 'Groceries' })()")
  await click('All')
  await waitFor('both notes again', "document.querySelectorAll('.pane-list .card').length === 2")
  step('tag')

  // Move to trash, then restore it from the Trash.
  await click('More')
  await click('Move to trash')
  await waitFor('note gone from the list', "!document.querySelector('.pane-list .section') && document.querySelectorAll('.pane-list .card').length === 1")
  await click('Menu')
  await click('Trash')
  await waitFor('note in the trash', "[...document.querySelectorAll('.pane-main .card-title')].some((t) => t.textContent === 'Groceries')")
  await click('Restore')
  await waitFor('trash empty', "document.querySelector('.pane-main').textContent.includes('The trash is empty.')")
  await waitFor('restored note in the list', "[...document.querySelectorAll('.pane-list .card-title')].some((t) => t.textContent === 'Groceries')")
  step('trash and restore')
  return true
}
