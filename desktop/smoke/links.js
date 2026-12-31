// Smoke test part "links": typing [[ links to another note, the link opens
// it, and that note lists the one linking to it. Enter on a new name makes
// that note. Then the / insert menu,
// ==highlight==, Mentioned in, the Outline, Ctrl+O / Ctrl+N and Ctrl+F /
// Ctrl+H.

module.exports = async function links (t) {
  const { js, step, waitFor, type, key, newNote, openNote, sleep, click } = t

  await newNote('Target\nthe linked note')
  await newNote('Source\nsee ')
  await type('[[')
  await waitFor('link picker, typed into', "!!document.querySelector('.sheet[aria-label=\"Link to a note\"]') && document.activeElement && document.activeElement.getAttribute('aria-label') === 'Search notes'")
  await type('targ')
  await waitFor('Target marked', "(() => { const c = document.querySelector('.sheet .card[aria-current]'); return !!c && c.textContent === 'Target' })()")
  // The cursor is behind the text as soon as the note has the focus again.
  await js("(() => { const e = document.querySelector('.pane-main .ProseMirror'); const focus = e.focus; e.focus = (o) => { delete e.focus; focus.call(e, o); queueMicrotask(() => { const r = getSelection().getRangeAt(0).cloneRange(); r.setStart(e, 0); window.__beforeCursor = r.toString() }) } })()")
  await key('Enter')
  await waitFor('link in the note', "(() => { const l = document.querySelector('.pane-main .ProseMirror .note-link'); return !!l && l.textContent.includes('Target') && !document.querySelector('.pane-main .ProseMirror').textContent.includes('[[') })()")
  await waitFor('the focus back in the note', "typeof window.__beforeCursor === 'string'")
  if (!(await js('window.__beforeCursor')).includes('see')) throw new Error('the cursor was put at the start of the note')
  step('[[ makes a link')

  // No note has the typed name: Enter makes one and links to it.
  await type('[[')
  await waitFor('link picker again', "document.activeElement && document.activeElement.getAttribute('aria-label') === 'Search notes'")
  await type('Brand new')
  await waitFor('New note marked', "(() => { const c = document.querySelector('.sheet .card[aria-current]'); return !!c && c.textContent.includes('New note') && c.textContent.includes('Brand new') })()")
  await key('Enter')
  await waitFor('link to the new note', "!document.querySelector('.sheet') && [...document.querySelectorAll('.pane-main .ProseMirror .note-link')].some((l) => l.textContent.includes('Brand new')) && [...document.querySelectorAll('.pane-list .card-title')].some((c) => c.textContent === 'Brand new')")
  step('[[ + Enter makes the note')

  // A note made this way keeps what is typed in it (the editor's own first
  // change, an empty line after the title, must be saved too).
  await openNote('Brand new')
  await js("document.querySelector('.pane-main .ProseMirror').focus()")
  await type('My ')
  await waitFor('typed text saved', "[...document.querySelectorAll('.pane-list .card-title')].some((c) => c.textContent === 'My Brand new')")
  await openNote('Source')
  step('typing in the made note')

  await js("document.querySelector('.pane-main .ProseMirror .note-link').click()")
  await waitFor('Target open from the link', "!!document.querySelector('.pane-main .ProseMirror') && document.querySelector('.pane-main .ProseMirror').textContent.startsWith('Target')")
  step('link opens the note')

  // The links to a note show under the bar while its link button is on.
  await waitFor('link button, links not shown', "!!document.querySelector('.pane-main .bar [aria-label=\"Links to this note\"]') && !document.querySelector('.pane-main .backlinks')")
  await click('Links to this note')
  await waitFor('Linked from Source', "(() => { const b = document.querySelector('.pane-main .backlinks'); return !!b && b.textContent.includes('Linked from') && b.textContent.includes('Source') })()")
  await click('Links to this note')
  await waitFor('links hidden', "!document.querySelector('.pane-main .backlinks')")
  step('linked from')

  // Eye buttons: hide the formatting bar and the list, then show them.
  await click('Hide formatting bar')
  const op = (sel) => `getComputedStyle(document.querySelector('${sel}').firstElementChild).opacity`
  await waitFor('toolbar hidden', `document.querySelector('.pane-main .toolbar').classList.contains('pane-hidden') && ${op('.pane-main .toolbar')} === '0'`)
  await click('Hide notes list')
  // Gone at once, with no strip or border left, even with the pointer still on it.
  const ev = (sel, type) => js(`document.querySelector('${sel}').dispatchEvent(new PointerEvent('${type}', { bubbles: true, pointerType: 'mouse' }))`)
  await ev('.pane-list .bar', 'pointerover')
  if ((await js(op('.pane-list'))) !== '0') throw new Error('the list did not hide at once')
  if ((await js("getComputedStyle(document.querySelector('.pane-list')).borderRightColor")) !== 'rgba(0, 0, 0, 0)') throw new Error('the hidden list left a border')
  // The pointer over a hidden part shows it once it has left it, pushing the note over.
  await ev('.pane-main .ProseMirror', 'pointerover')
  await ev('.pane-list', 'pointerover')
  await waitFor('list slides in', `${op('.pane-list')} === '1' && getComputedStyle(document.querySelector('.pane-main')).marginLeft === '340px'`)
  // A click in the note hides it at once.
  await ev('.pane-main .ProseMirror', 'pointerdown')
  if (!(await js("!document.querySelector('.pane-list').classList.contains('revealed')"))) throw new Error('a click in the note did not hide the list')
  await waitFor('list slides out', `${op('.pane-list')} === '0' && getComputedStyle(document.querySelector('.pane-main')).marginLeft === '16px'`)
  await js("document.querySelector('.pane-main .toolbar').dispatchEvent(new PointerEvent('pointerover', { bubbles: true, pointerType: 'mouse' }))")
  await waitFor('toolbar shows', `${op('.pane-main .toolbar')} === '1'`)
  await click('Show notes list')
  await click('Show formatting bar')
  await waitFor('all shown', "!document.querySelector('.pane-list').classList.contains('pane-hidden') && !document.querySelector('.pane-main .toolbar').classList.contains('pane-hidden')")
  step('hide and show')
  await openNote('Source')

  // Typing / on a new line opens the insert menu; a pick replaces the /.
  await js("(() => { const pm = document.querySelector('.pane-main .ProseMirror'); pm.focus(); const r = document.createRange(); r.selectNodeContents(pm); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })()")
  await sleep(200)
  await type('\n/')
  await waitFor('insert menu', "!!document.querySelector('.sheet[aria-label=\"Insert\"]')")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent.trim() === 'Checklist').click()")
  await waitFor('checklist added, / gone', "(() => { const pm = document.querySelector('.pane-main .ProseMirror'); return !!pm.querySelector('ul[data-type=taskList]') && !pm.textContent.includes('/') && !document.querySelector('.sheet') })()")
  step('slash menu')

  await sleep(300)
  await type('==marked==')
  await waitFor('highlight', "(() => { const m = document.querySelector('.pane-main .ProseMirror mark'); return !!m && m.textContent === 'marked' })()")
  step('highlight')

  // A note naming Target without a link shows under Mentioned in.
  await newNote('Diary\nread the target again')
  await openNote('Target')
  await click('Links to this note')
  await waitFor('Mentioned in Diary', "(() => { const b = document.querySelector('.pane-main .backlinks'); return !!b && b.textContent.includes('Mentioned in') && b.textContent.includes('Diary') })()")
  step('mentioned in')

  // Outline: the word count and the headings.
  await js("(() => { const pm = document.querySelector('.pane-main .ProseMirror'); pm.focus(); const r = document.createRange(); r.selectNodeContents(pm); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })()")
  await sleep(200)
  await type('\n## Steps')
  await waitFor('a heading', "!!document.querySelector('.pane-main .ProseMirror h2')")
  await t.click('More')
  await t.click('Outline')
  await waitFor('outline', "(() => { const s = document.querySelector('.sheet[aria-label=\"Outline\"]'); return !!s && s.textContent.includes('5 words') && [...s.querySelectorAll('.menu-item')].some((b) => b.textContent === 'Steps') })()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Steps').click()")
  await waitFor('outline closed', "!document.querySelector('.sheet')")
  step('outline')

  // Ctrl+O finds a note by typing, Enter opens it; Ctrl+N makes a note.
  const ctrl = (k) => { t.wc.sendInputEvent({ type: 'keyDown', keyCode: k, modifiers: ['control'] }); t.wc.sendInputEvent({ type: 'keyUp', keyCode: k, modifiers: ['control'] }) }
  t.wc.focus()
  ctrl('O')
  await waitFor('switcher', "!!document.querySelector('.sheet[aria-label=\"Go to a note\"]') && document.activeElement && document.activeElement.getAttribute('aria-label') === 'Search notes'")
  await type('diar')
  await waitFor('one match', "document.querySelectorAll('.sheet .card').length === 1")
  await t.key('Enter')
  await waitFor('Diary open', "!document.querySelector('.sheet') && document.querySelector('.pane-main .ProseMirror').textContent.startsWith('Diary')")
  // Enter straight after typing opens what was typed, not the first note of
  // an earlier search still on screen. Longer note lists are answered later
  // here, so replies to earlier searches arrive late and out of order.
  await js("(() => { const r = window.__pearResponse; window.__smokeResponse = r; window.__pearResponse = (m) => Array.isArray(m.result) && m.result.length && 'snippet' in m.result[0] ? setTimeout(() => r(m), m.result.length * 150) : r(m) })()")
  ctrl('O')
  await waitFor('switcher again', "!!document.querySelector('.sheet[aria-label=\"Go to a note\"]') && document.activeElement && document.activeElement.getAttribute('aria-label') === 'Search notes'")
  await type('sour')
  await t.key('Enter')
  await waitFor('Source open', "!document.querySelector('.sheet') && document.querySelector('.pane-main .ProseMirror').textContent.startsWith('Source')")
  await js("{ window.__pearResponse = window.__smokeResponse; true }")
  const before = await js("document.querySelectorAll('.pane-list .card').length")
  ctrl('N')
  await waitFor('a new note', "!!document.querySelector('.pane-main .ProseMirror') && document.querySelector('.pane-main .ProseMirror').textContent === ''")
  await waitFor('one more in the list', "document.querySelectorAll('.pane-list .card').length === " + (before + 1))
  step('ctrl+o and ctrl+n')

  // Ctrl+F finds in the note, case ignored; Ctrl+H replaces.
  await type('Fruit\napple and Apple and pear')
  await waitFor('fruit typed', "document.querySelector('.pane-main .ProseMirror').textContent.endsWith('pear')")
  ctrl('F')
  await waitFor('find box', "document.activeElement && document.activeElement.getAttribute('aria-label') === 'Find in note'")
  await type('apple')
  await waitFor('two matches', "document.querySelectorAll('.pane-main .find-hit').length === 2 && document.querySelector('.find-count').textContent === '1 of 2'")
  await t.key('Enter')
  await waitFor('second match', "document.querySelector('.find-count').textContent === '2 of 2'")
  await t.key('Escape')
  await waitFor('find closed', "!document.querySelector('.find-bar') && !document.querySelector('.find-hit')")
  ctrl('H')
  await waitFor('replace box', "!!document.querySelector('input[aria-label=\"Replace with\"]') && document.activeElement.getAttribute('aria-label') === 'Find in note'")
  await type('apple')
  await js("document.querySelector('input[aria-label=\"Replace with\"]').focus()")
  await type('plum')
  await click('Replace all')
  await waitFor('replaced', "(() => { const x = document.querySelector('.pane-main .ProseMirror').textContent; return x.includes('plum and plum and pear') && !/apple/i.test(x) && document.querySelector('.find-count').textContent === 'No matches' })()")
  step('find and replace')
  return true
}
