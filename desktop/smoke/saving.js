// Saves that fail: the typing stays, is kept for the next start and is saved
// once that works again. Buttons that fail say so. Text too big for a note is
// refused.

const fs = require('node:fs')
const path = require('node:path')

module.exports = async (t) => {
  const { js, step, waitFor, click, type, newNote, openNote, willOpen, boxes, dataDir, app, sleep } = t
  const w = t.worklet()
  const call = w.call.bind(w)
  let failing = [] // the methods that fail
  let readOnly = false // every note is shared with you to read
  let updates = 0
  w.call = async (method, args, opts) => {
    if (failing.includes(method)) throw new Error('No space left on device')
    if (method === 'note:update') updates++
    if (readOnly && method === 'note:update') throw new Error('You can view this note but not edit it')
    const r = await call(method, args, opts)
    if (readOnly && method === 'note:open') return { ...r, shared: 'viewer', editable: false }
    if (readOnly && method === 'note:list') return r.map((n) => ({ ...n, shared: 'viewer' }))
    return r
  }
  const kept = path.join(dataDir, 'unsaved.json')
  const textOf = async (title) => {
    const n = (await call('note:list', { q: title })).find((x) => x.title === title)
    return n ? n.snippet : null
  }
  const until = async (what, fn) => { const end = Date.now() + 30000; while (!await fn()) { if (Date.now() > end) throw new Error('timed out waiting for ' + what); await sleep(200) } }
  const atEnd = "(() => { const p = document.querySelector('.ProseMirror'); p.focus(); getSelection().selectAllChildren(p); getSelection().collapseToEnd() })()"
  const BAR = "document.body.innerText.includes('Not saved yet')"
  const says = (text) => `[...document.querySelectorAll('.scrim.center')].some((s) => s.innerText.includes(${JSON.stringify(text)}))`

  await newNote('Saving\none ')
  await until('the first save', async () => (await textOf('Saving') || '').includes('one'))
  failing = ['note:update']
  await js(atEnd)
  await type('two ')
  await waitFor('the bar', BAR)
  await type('three ')
  if ((await textOf('Saving')).includes('two')) throw new Error('the save did not fail')
  await until('the kept file', () => fs.existsSync(kept))
  step('says a save failed')

  // Another note and back: the typing is still there.
  await click('New note')
  await waitFor('an empty editor', "document.querySelector('.ProseMirror')?.textContent === ''")
  await openNote('Saving')
  await waitFor('the typing after coming back', "document.querySelector('.ProseMirror').textContent.includes('two three')")
  step('keeps the typing')

  // The next start (here the page alone) saves what the last could not.
  await sleep(1500)
  await js('window.__stop = 1; location.reload()').catch(() => {})
  await waitFor('the notes list again', "!window.__stop && !!document.querySelector('[aria-label=\"New note\"]')")
  await waitFor('the bar again', BAR)
  failing = []
  await until('the kept typing', async () => (await textOf('Saving')).includes('one two three'))
  await until('no kept file', () => !fs.existsSync(kept))
  await waitFor('no bar', '!' + BAR)
  step('saves it after a restart')

  // Quitting while saves fail: kept, so nothing is asked; else it asks.
  await openNote('Saving')
  failing = ['note:update']
  await js(atEnd)
  await type('four ')
  if (await js('window.__pearLeave()') !== true || !fs.readFileSync(kept, 'utf8')) throw new Error('not kept on leaving')
  const { writeFileSync } = fs
  fs.writeFileSync = (file, ...rest) => { if (String(file).startsWith(kept)) throw new Error('ENOSPC: no space left on device'); return writeFileSync(file, ...rest) }
  await type('five ')
  let quit = false
  app.once('will-quit', () => { quit = true })
  app.quit()
  await until('the question', () => boxes.some((b) => /not saved/.test(b.message)))
  await sleep(500)
  if (quit) throw new Error('quit with typing lost')
  fs.writeFileSync = writeFileSync
  failing = []
  await until('the last typing', async () => (await textOf('Saving')).includes('four five'))
  await waitFor('no bar', '!' + BAR)
  step('asks before quitting only when the typing would be lost')

  // A note deleted on another device takes no more typing.
  const { id } = (await call('note:list', { q: 'Saving' }))[0]
  failing = ['note:update']
  await js(atEnd)
  await type('six ')
  await call('note:purge', { id })
  failing = []
  await waitFor('the pop-up', says('not here any more'), 40000)
  await click('Save as a new note')
  await until('the text as a new note', async () => (await textOf('Saving') || '').includes('five six'))
  await waitFor('no pop-up', '!' + says('not here any more'))
  step('saves the text of a deleted note as a new one')

  failing = ['note:pin', 'note:create']
  await click('Pin')
  await waitFor('why Pin failed', says('No space left on device'))
  failing = ['note:create']
  await click('Try again')
  await waitFor('the note pinned', "!!document.querySelector('[aria-label=\"Unpin\"]')")
  await click('New note')
  await waitFor('why New note failed', says('No space left on device'))
  await click('Close')
  failing = []
  step('a failed button says so')

  // The editor adds a line after a lone heading. In a note shared with you to
  // read, that is not typing to save.
  const Y = require('yjs')
  const doc = new Y.Doc()
  const el = new Y.XmlElement('heading')
  el.setAttribute('level', 2)
  el.insert(0, [new Y.XmlText('Lone')])
  doc.getXmlFragment('body').insert(0, [el])
  await call('note:import', { notes: [{ id: 'a'.repeat(32), data: Buffer.from(Y.encodeStateAsUpdate(doc)).toString('base64') }] })
  await until('the note to read', async () => await textOf('Lone') !== null)
  readOnly = true
  updates = 0
  await waitFor('it in the list', "[...document.querySelectorAll('.pane-list .card-title')].some((t) => t.textContent === 'Lone')")
  await openNote('Lone')
  await waitFor('no toolbar', "document.body.innerText.includes(\"Shared with you to read\")")
  await sleep(1200)
  if (updates) throw new Error('a note to read was saved')
  readOnly = false
  step('leaves a note to read alone')

  // Too big for one note, pasted and imported.
  await openNote('Saving')
  await js("(() => { const d = new DataTransfer(); d.setData('text/plain', 'x'.repeat(3.3e6)); document.querySelector('.ProseMirror').dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })) })()")
  await waitFor('too big', says('Too big for one note'))
  if (await js("document.querySelector('.ProseMirror').textContent.length") > 1000) throw new Error('it was pasted')
  await click('Close')
  const big = path.join(dataDir, 'Huge.md')
  const small = path.join(dataDir, 'Small.md')
  fs.writeFileSync(big, 'word '.repeat(660000))
  fs.writeFileSync(small, 'A small one')
  willOpen([big, small])
  await click('Menu')
  await click('Settings')
  await click('Import Markdown notes')
  await waitFor('the import', "document.body.innerText.includes('1 note imported. Too big for a note: Huge.md.')", 30000)
  if (await textOf('Huge') !== null || await textOf('Small') === null) throw new Error('wrong notes imported')
  step('refuses what is too big')
  return true
}
