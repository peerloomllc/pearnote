// Helpers for the desktop smoke test parts (see ../smoke-run.js). The parts
// press buttons through the page and type with real key events.

const fs = require('node:fs')
const path = require('node:path')
const { dialog } = require('electron')

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function helpers ({ win, dataDir, result }) {
  const wc = win.webContents
  const js = (code) => wc.executeJavaScript(code, true)
  const step = (name) => { result.steps.push(name); console.log('[smoke]', name) }

  async function waitFor (label, code, timeout = 20000) {
    const end = Date.now() + timeout
    while (Date.now() < end) {
      if (await js(code).catch(() => false)) return
      await sleep(100)
    }
    throw new Error('timed out waiting for ' + label)
  }

  // Clicks the shown button whose text (or aria-label) is `label`.
  const BUTTON = (label) => `[...document.querySelectorAll('button')].find((b) => b.offsetParent && (b.textContent.trim() === ${JSON.stringify(label)} || b.getAttribute('aria-label') === ${JSON.stringify(label)}))`
  async function click (label) {
    await waitFor('button ' + label, '!!' + BUTTON(label))
    await js(BUTTON(label) + '.click()')
    await sleep(100)
  }

  async function type (text) {
    wc.focus()
    for (const ch of text) {
      if (ch === '\n') { await key('Enter'); continue }
      const modifiers = /[A-Z]/.test(ch) ? ['shift'] : []
      wc.sendInputEvent({ type: 'keyDown', keyCode: ch, modifiers })
      wc.sendInputEvent({ type: 'char', keyCode: ch, modifiers })
      wc.sendInputEvent({ type: 'keyUp', keyCode: ch, modifiers })
      await sleep(30)
    }
  }

  async function key (keyCode) {
    wc.sendInputEvent({ type: 'keyDown', keyCode })
    wc.sendInputEvent({ type: 'keyUp', keyCode })
    await sleep(80)
  }

  // The top card in the middle (a question, an error or a result) says this.
  const card = (title, text) => `(() => { const c = [...document.querySelectorAll('.scrim.center .sheet')].pop(); return !!c && c.querySelector('h2').textContent === ${JSON.stringify(title)} && c.textContent.includes(${JSON.stringify(text)}) })()`

  // A new note from New note, typed in with real keys, until the list shows it.
  async function newNote (text) {
    await click('New note')
    await waitFor('an empty editor', "!!document.querySelector('.ProseMirror') && document.querySelector('.ProseMirror').textContent === ''")
    await js("document.querySelector('.ProseMirror').focus()")
    await type(text)
    const title = text.split('\n')[0]
    await waitFor('"' + title + '" in the list', `[...document.querySelectorAll('.pane-list .card-title')].some((t) => t.textContent === ${JSON.stringify(title)})`)
  }

  async function openNote (title) {
    await js(`[...document.querySelectorAll('.pane-list .card')].find((c) => c.querySelector('.card-title').textContent === ${JSON.stringify(title)}).click()`)
    await waitFor('"' + title + '" open', `!!document.querySelector('.pane-main .ProseMirror') && document.querySelector('.pane-main .ProseMirror').textContent.startsWith(${JSON.stringify(title)})`)
  }

  // File dialogs answer without asking: a save goes to <data>/out, an open
  // takes the files set with willOpen().
  const out = path.join(dataDir, 'out')
  fs.mkdirSync(out, { recursive: true })
  let toOpen = []
  const willOpen = (files) => { toOpen = files }
  dialog.showSaveDialog = async (_win, opts) => ({ canceled: false, filePath: path.join(out, path.basename(opts.defaultPath)) })
  dialog.showOpenDialog = async () => { const filePaths = toOpen; toOpen = []; return { canceled: !filePaths.length, filePaths } }

  // Message boxes close by themselves; what they said is kept here.
  const boxes = []
  dialog.showMessageBox = async (_win, opts) => { boxes.push(opts); return { response: 0 } }

  return { wc, js, step, waitFor, click, type, key, card, newNote, openNote, willOpen, boxes, out, dataDir, result, sleep }
}

module.exports = { helpers, sleep }
