// Smoke test part "notes": the list beside the open note, typing, search,
// pins, tags and the trash.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async function notes (t) {
  const { js, step, waitFor, click, type, newNote, openNote, sleep } = t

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

  // The list's right-click menu, on one note, then on two picked with Ctrl+click.
  const card = (title) => `[...document.querySelectorAll('.pane-list .card')].find((c) => c.querySelector('.card-title').textContent === ${JSON.stringify(title)})`
  await js(card('Ideas') + ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 200 }))")
  await waitFor('context menu', "!!document.querySelector('.ctx-menu')")
  await click('Pin')
  await waitFor('Ideas pinned', "(() => { const s = document.querySelector('.pane-list .section'); const c = document.querySelector('.pane-list .card-title'); return s && s.textContent === 'Pinned' && c.textContent === 'Ideas' && !document.querySelector('.ctx-menu') })()")
  await js(card('Ideas') + ".dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))")
  await js(card('Groceries') + ".dispatchEvent(new MouseEvent('click', { bubbles: true, ctrlKey: true }))")
  await waitFor('two picked', "document.querySelectorAll('.pane-list .card.picked').length === 2 && document.querySelector('.pick-bar').textContent.includes('2 selected')")
  await click('Actions')
  await waitFor('menu for two', "document.querySelector('.ctx-menu').textContent.includes('2 notes')")
  await click('Move to trash')
  await waitFor('both in the trash', "document.querySelectorAll('.pane-list .card').length === 0 && !document.querySelector('.pick-bar')")
  await click('Undo')
  await waitFor('both back', "document.querySelectorAll('.pane-list .card').length === 2")
  await js(card('Ideas') + ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 200 }))")
  await click('Unpin')
  await waitFor('Ideas unpinned', "(() => { const s = [...document.querySelectorAll('.pane-list .section')].map((x) => x.textContent); const c = [...document.querySelectorAll('.pane-list .card-title')].map((x) => x.textContent); return s.join() === 'Pinned,Other notes' && c.join() === 'Groceries,Ideas' })()")
  step('right-click menu and picking several')

  // Rename: the list and the open note's bar show the note's own title, its
  // text stays, and an empty title goes back to the first line.
  const menuOn = async (title) => { await js(card(title) + ".dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 200 }))"); await waitFor('the menu on ' + title, "!!document.querySelector('.ctx-menu')") }
  const field = "document.activeElement === document.querySelector('.sheet .field')"
  await menuOn('Ideas')
  await click('Rename')
  await waitFor('the title to edit', field + " && document.querySelector('.sheet .field').value === 'Ideas'")
  await type('Plans')
  await click('Save')
  await waitFor('Plans in the list', '!!' + card('Plans') + ' && !' + card('Ideas') + ' && ' + card('Plans') + ".textContent.includes('Ideas')")
  await js(card('Plans') + '.click()')
  await waitFor('Plans in the bar, Ideas in the text', "document.querySelector('.pane-main .own-title')?.textContent === 'Plans' && document.querySelector('.pane-main .ProseMirror').textContent.startsWith('Ideas')")
  await menuOn('Plans')
  await click('Export')
  await click('Word (.docx)')
  const docx = path.join(t.out, 'Plans.docx')
  for (let i = 0; i < 50 && !fs.existsSync(docx); i++) await t.sleep(100)
  if (!fs.existsSync(docx)) throw new Error('the export is not named Plans')
  await menuOn('Plans')
  await click('Rename')
  await waitFor('the title to clear', field)
  await t.key('Backspace')
  await click('Save')
  await waitFor('Ideas again', '!!' + card('Ideas') + " && document.querySelector('.pane-main .own-title').textContent === ''")
  step('rename')

  // Today's note: made once with today's date as its title, opened again after.
  const d = new Date()
  const date = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0')
  const count = (title) => `[...document.querySelectorAll('.pane-list .card-title')].filter((t) => t.textContent === ${JSON.stringify(title)}).length`
  await click('Menu')
  await click("Today's note")
  await waitFor("today's note open", `!!document.querySelector('.pane-main .ProseMirror') && document.querySelector('.pane-main .ProseMirror').textContent === ${JSON.stringify(date)}`)
  await waitFor("today's note in the list", count(date) + ' === 1')
  await click('Menu')
  await click("Today's note")
  await t.sleep(500)
  if (await js(count(date)) !== 1) throw new Error("Today's note made twice")
  step("today's note")

  // A note tagged Template is copied, without its tags, into a new note.
  await newNote('Meeting\nAgenda and actions')
  await click('Tags')
  await waitFor('tags sheet', "!!document.querySelector('.sheet input.field')")
  await js("document.querySelector('.sheet input.field').focus()")
  await type('Template\n')
  await waitFor('Template tag on the note', "[...document.querySelectorAll('.sheet .menu-item')].some((b) => b.textContent.includes('Template') && b.getAttribute('aria-pressed') === 'true')")
  await js("document.querySelector('.scrim').click()")
  await click('Menu')
  await click('New from template')
  await click('Meeting')
  await waitFor('the copy in the list', count('Meeting') + ' === 2')
  await waitFor('the copy open', "!!document.querySelector('.pane-main .ProseMirror') && document.querySelector('.pane-main .ProseMirror').textContent === 'MeetingAgenda and actions'")
  await click('Template')
  await waitFor('only the template tagged', count('Meeting') + ' === 1')
  await click('All')
  // A copy whose content cannot be saved leaves no empty note and says so.
  // Every { ok: true } reply is answered with an error for this one copy.
  await js("(() => { const r = window.__pearResponse; window.__smokeResponse = r; window.__pearResponse = (m) => r(m.result && m.result.ok === true ? { id: m.id, error: 'disk full' } : m); return true })()")
  const notes = await js("document.querySelectorAll('.pane-list .card').length")
  await click('Menu')
  await click('New from template')
  await click('Meeting')
  await waitFor('the copy failed', t.card('That did not work', 'Could not copy the template. disk full'))
  await js("{ window.__pearResponse = window.__smokeResponse; true }")
  await t.sleep(500)
  if (await js("document.querySelectorAll('.pane-list .card').length") !== notes) throw new Error('a failed copy left a note')
  await click('Close')
  step('new from template')

  // Pop-ups: the focus goes in, Tab stays in, Esc closes the top one and the
  // focus goes back to the button that opened it.
  const at = async (what, want) => { const is = await js("(document.activeElement?.getAttribute('aria-label') || document.activeElement?.textContent || '').trim()"); if (is !== want) throw new Error(what + ': the focus is on ' + is) }
  const enter = async (button) => { if (button) await js(`document.querySelector('${button}').focus()`); for (const type of ['keyDown', 'char', 'keyUp']) t.wc.sendInputEvent({ type, keyCode: 'Enter' }); await t.sleep(200) }
  const tab = async (modifiers = []) => { for (const type of ['keyDown', 'keyUp']) t.wc.sendInputEvent({ type, keyCode: 'Tab', modifiers }); await t.sleep(80) }
  t.wc.focus()
  await enter('.pane-main [aria-label="More"]')
  await at('the menu open', 'More')
  if (!await js("document.activeElement.matches('.sheet[role=dialog][aria-modal=true]')")) throw new Error('the pop-up did not take the focus')
  await tab(['shift'])
  await at('Shift+Tab', 'Move to trash')
  await tab()
  await at('Tab at the end', 'Share with someone')
  await enter()
  await waitFor('the share sheet', "!!document.querySelector('.sheet[aria-label=\"Share\"]')")
  await t.key('Escape')
  await waitFor('Esc closed it', "!document.querySelector('.sheet')")
  if (!await js("document.activeElement.matches('.pane-main .icon-btn[aria-label=\"More\"]')")) throw new Error('the focus did not go back')
  // A question over a sheet: Esc leaves the sheet open.
  await click('Menu')
  await click('Tags')
  await enter('.sheet [aria-label="Delete Template"]')
  await waitFor('the question', t.card('Delete the tag Template?', 'It comes off every note. The notes stay.'))
  await t.key('Escape')
  await waitFor('only the question closed', "document.querySelectorAll('.sheet').length === 1")
  await at('back in the sheet', 'Delete Template')
  await t.key('Escape')
  await waitFor('all closed', "!document.querySelector('.sheet')")
  step('pop-ups with the keyboard')

  // Version history opens; one editing session has no earlier version yet.
  await click('More')
  await click('Version history')
  await waitFor('version history', "document.querySelector('.sheet') && document.querySelector('.sheet').textContent.includes('No earlier versions yet')")
  await click('Close')
  step('version history')

  // Focus mode: with a note open the list and the bars hide, and the
  // pointer over the list brings it back.
  await click('Menu')
  await click('Settings')
  await click('Focus mode')
  await js("document.querySelector('.pane-list .card').click()")
  await waitFor('a note open', "!!document.querySelector('.pane-main .ProseMirror')")
  const op = (sel) => `getComputedStyle(document.querySelector('${sel}').firstElementChild).opacity`
  await waitFor('hidden', `document.documentElement.classList.contains('focus-mode') && ${op('.pane-list')} === '0' && ${op('.pane-main .bar')} === '0'`)
  await js("document.querySelector('.pane-list').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))")
  // A clicked note keeps focus in the list; it must still slide away.
  await js("document.querySelector('.pane-list .card').focus()")
  await waitFor('list shown', `${op('.pane-list')} === '1' && ${op('.pane-list .bar')} === '1' && ${op('.pane-main .bar')} === '0'`)
  await js("document.querySelector('.pane-main .ProseMirror').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))")
  await sleep(600)
  if ((await js(op('.pane-list'))) !== '1') throw new Error('the list hid before 1.5 s')
  await waitFor('list hidden again', `${op('.pane-list')} === '0'`)
  await js("document.querySelector('.pane-list').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))")
  await click('Menu')
  await click('Settings')
  await click('Focus mode')
  await waitFor('focus off', "!document.documentElement.classList.contains('focus-mode')")
  step('focus mode')
  return true
}
