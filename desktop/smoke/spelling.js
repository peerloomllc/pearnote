// Smoke test part "spelling" (proposals/2026-12-18-spelling-dictionaries.md):
// right-clicks words the spellchecker flags and takes each choice of the menu.
// Before that: the app has every language's list, and none is fetched.

const { app, Menu, session } = require('electron')
const { putLists } = require('../spellcheck')
const { resolvePaths } = require('../paths')

module.exports = async function spelling (t) {
  const { wc, js, step, waitFor, click, type, newNote, openNote, sleep } = t
  // The menu is kept instead of shown.
  let menu = null
  Menu.buildFromTemplate = (items) => { menu = items; return { popup () {} } }
  const ses = session.defaultSession
  if (process.platform !== 'darwin') {
    await waitFor('spelling on the first start', "window.__pearSpelling.misspelled('hellllo')")
    const was = ses.getSpellCheckerLanguages()
    const all = ses.availableSpellCheckerLanguages
    const ready = new Set()
    const fetched = []
    ses.on('spellcheck-dictionary-initialized', (_e, code) => ready.add(code))
    ses.on('spellcheck-dictionary-download-begin', (_e, code) => fetched.push(code))
    putLists(resolvePaths({ packaged: app.isPackaged, resourcesPath: process.resourcesPath }).spelling, all)
    ses.setSpellCheckerLanguages([])
    ses.setSpellCheckerLanguages(all)
    for (let i = 0; i < 200 && ready.size + fetched.length < all.length; i++) await sleep(100)
    const missing = all.filter((code) => !ready.has(code))
    if (fetched.length || missing.length) throw new Error('no list in the app for ' + (fetched.join(', ') || missing.join(', ')))
    ses.setSpellCheckerLanguages(was)
    step('first start, ' + all.length + ' languages, none fetched')
  }
  // Windows uses the language of desktop/spellcheck.js.
  if (process.platform !== 'win32') ses.setSpellCheckerLanguages(['en-US'])

  // Right-click the nth `word` in the note: the labels of the menu shown.
  async function rightClick (word, nth = 0) {
    menu = null
    const at = await js(`(() => { let k = ${nth}; const w = document.createTreeWalker(document.querySelector('.pane-main .ProseMirror'), 4); let n; while ((n = w.nextNode())) { let i = -1; while ((i = n.data.indexOf(${JSON.stringify(word)}, i + 1)) >= 0) { if (k--) continue; const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${word.length}); const b = r.getBoundingClientRect(); return { x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2) } } } return null })()`)
    if (!at) throw new Error('no "' + word + '" in the note')
    for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, button: 'right', clickCount: 1, ...at })
    for (let i = 0; i < 20 && !menu; i++) await sleep(50)
    return (menu || []).map((m) => m.label || m.role || '-')
  }
  const flagged = async (word, nth) => (await rightClick(word, nth)).includes('Ignore in this note')
  async function expect (word, want, why, nth = 0) {
    for (let i = 0; i < 20; i++) { if ((await flagged(word, nth)) === want) return; await sleep(200) }
    throw new Error(`${word} should ${want ? '' : 'not '}be flagged: ${why}`)
  }
  async function choose (word, label) {
    await expect(word, true, 'before ' + label)
    menu.find((m) => m.label === label).click()
  }
  const end = async (text) => { await js("(() => { const e = document.querySelector('.pane-main .ProseMirror'); e.focus(); getSelection().selectAllChildren(e.lastElementChild); getSelection().collapseToEnd() })()"); await type(text) }
  const toVault = async (name) => {
    await js("document.querySelector('.vault-title').click()")
    await js(`[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`)
    await waitFor('in ' + name, `document.querySelector('.vault-title').textContent === ${JSON.stringify(name)} && !document.querySelector('.sheet')`)
  }

  await newNote('First\nzorbify blarnog quibbet ')
  await end('snorfle helllo ok ')
  await expect('zorbify', true, 'nothing added yet')
  const labels = await rightClick('helllo')
  const from = labels.indexOf("Add to this vault's dictionary")
  if (from < 2 || from > 4 || labels[from - 1] !== '-') throw new Error('no suggestions: ' + labels.join(', '))
  if (labels.slice(from, from + 4).join('|') !== "Add to this vault's dictionary|Add to dictionary of all vaults|Add to selected vaults...|Ignore in this note") throw new Error('menu: ' + labels.join(', '))
  step('menu')
  menu[0].click()
  await waitFor('the suggestion in place', `document.querySelector('.pane-main .ProseMirror').textContent.includes('snorfle ${labels[0]} ok')`)
  step('suggestion')

  // A word in the middle: the ones on both sides stay flagged.
  await choose('blarnog', 'Add to dictionary of all vaults')
  await expect('zorbify', true, 'before the added word')
  await expect('quibbet', true, 'after the added word')
  await expect('blarnog', false, 'added to all vaults')
  await choose('zorbify', "Add to this vault's dictionary")
  await expect('zorbify', false, 'added to this vault')
  await choose('snorfle', 'Ignore in this note')
  await expect('snorfle', false, 'ignored here')
  await expect('quibbet', true, 'still not in a dictionary')
  // The underlines are not part of the note.
  const body = "document.querySelector('.pane-main .ProseMirror').lastElementChild.textContent"
  const was = await js(body)
  await end('end')
  await waitFor('only the typed text added', `${body} === ${JSON.stringify(was + 'end')}`)
  await openNote('First')
  await waitFor('saved as shown', `${body} === ${JSON.stringify(was + 'end')}`)
  step('vault, all and ignore')

  // Another note here: the ignored word is flagged, the vault's is not.
  await newNote('Second\nzorbify Blarnog quibbet ')
  await end('snorfle ok ')
  await expect('snorfle', true, 'ignored only in First')
  await expect('zorbify', false, "in this vault's dictionary")
  await expect('Blarnog', false, "in every vault's, with a capital")
  step('another note')

  // A new vault, then "Add to selected vaults" from there for both.
  await js("document.querySelector('.vault-title').click()")
  await click('New vault')
  await waitFor('vault name box', "document.activeElement && document.activeElement.getAttribute('aria-label') === 'Vault name'")
  await type('Work\n')
  await waitFor('in Work', "document.querySelector('.vault-title').textContent === 'Work' && !document.querySelector('.sheet')")
  await newNote('Third\nzorbify blarnog quibbet ')
  await end('plonkit\nok ')
  await choose('plonkit', 'Ignore in this note')
  await expect('plonkit', false, 'last on the line')
  await expect('zorbify', true, "only in Notes' dictionary")
  await expect('blarnog', false, "in every vault's")
  await choose('quibbet', 'Add to selected vaults...')
  await waitFor('the vaults, Work ticked', "[...document.querySelectorAll('.sheet [role=checkbox]')].map((b) => b.textContent + b.getAttribute('aria-checked')).join() === 'Notesfalse,Worktrue'")
  await js("[...document.querySelectorAll('.sheet [role=checkbox]')][0].click()")
  await click('Add')
  await expect('quibbet', false, 'added to Work')
  await toVault('Notes')
  await openNote('Second')
  await end('ok ')
  await expect('quibbet', false, 'added to Notes')
  await expect('snorfle', true, 'still flagged in Second')
  step('selected vaults')

  // Underlined as soon as a note is opened. Addresses, other alphabets and
  // words with digits are left alone.
  const underlined = "[...document.querySelectorAll('.pane-main .misspelled')].map((n) => n.textContent).join()"
  await newNote('Odd\n')
  await js(`document.execCommand('insertText', false, ${JSON.stringify("see https://zorb.example/blorg me@quibb.org v2beta file_nme слово 漢字 don\u2019t (helllo) snorfle\u2019d plonkit fine")})`)
  await waitFor('only the misspelled words', `${underlined} === 'helllo,snorfle\u2019d,plonkit'`)
  await openNote('Second')
  await openNote('Odd')
  await waitFor('underlined on opening', `${underlined} === 'helllo,snorfle\u2019d,plonkit'`)
  step('what is underlined')

  // 4000 different words: the app keeps answering while they are checked.
  await newNote('Long\n')
  await js("(() => { const c = (n) => [0, 1, 2].map((i) => 'bcdfghjklmnpqrst'[(n >> (4 * i)) & 15] + 'aeiou'[(n >> i) % 5]).join(''); window.__gap = 0; let last = performance.now(); window.__tick = setInterval(() => { const now = performance.now(); window.__gap = Math.max(window.__gap, now - last); last = now }, 5); window.__words = Array.from({ length: 4000 }, (_, i) => 'zq' + c(i)); return 1 })()")
  await js("document.execCommand('insertText', false, window.__words.join(' ') + ' fine')")
  await waitFor('the last word underlined', "document.querySelector('.pane-main .ProseMirror').textContent.length > 20000 && [...document.querySelectorAll('.pane-main .misspelled')].at(-1)?.textContent === window.__words.at(-1)", 40000)
  const gap = Math.round(await js('clearInterval(window.__tick), window.__gap'))
  step('4000 words, longest pause ' + gap + ' ms')
  if (gap > 1500) throw new Error('the page froze for ' + gap + ' ms')

  // Settings > Dictionary lists them, and a removed word is flagged again.
  await click('Menu')
  await click('Settings')
  await click('Dictionary')
  await waitFor('the words', "[...document.querySelectorAll('.sheet .tag-row .name')].map((n) => n.textContent).join() === 'quibbet,zorbify,blarnog'")
  await click('Remove zorbify')
  await waitFor('zorbify gone', "[...document.querySelectorAll('.sheet .tag-row .name')].map((n) => n.textContent).join() === 'quibbet,blarnog'")
  await js("document.querySelector('.scrim').click()")
  await openNote('Second')
  await end('zorbify ')
  await expect('zorbify', true, 'removed')
  step('settings')
  return true
}
