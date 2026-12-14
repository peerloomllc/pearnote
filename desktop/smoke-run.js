// The packaged check (scripts/smoke-packaged.js sets PEARNOTE_SMOKE=1): with
// the window hidden, make a note through the page, type in it and see the
// worklet list it. Prints "ok - smoke" or "not ok - <why>" and exits.
// With PEARNOTE_SMOKE_PART set (scripts/smoke-desktop.js) it runs that part
// of the desktop smoke test (smoke/<part>.js) instead and prints one
// SMOKE_RESULT line.

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function until (what, fn, ms = 30000) {
  const end = Date.now() + ms
  for (;;) {
    try { const v = await fn(); if (v) return v } catch {}
    if (Date.now() > end) throw new Error('timed out waiting for ' + what)
    await wait(250)
  }
}

const PARTS = ['notes', 'links', 'files', 'devices', 'computer', 'share']

async function runPart ({ app, win, dataDir, getTray }) {
  const part = process.env.PEARNOTE_SMOKE_PART
  const result = { ok: false, part, steps: [] }
  try {
    if (!PARTS.includes(part)) throw new Error('PEARNOTE_SMOKE_PART must be one of ' + PARTS.join(', '))
    const t = { ...require('./smoke/common').helpers({ win, dataDir, result }), getTray }
    await t.waitFor('the notes list', "document.body.innerText.includes('New note')", 60000)
    result.ok = !!(await require('./smoke/' + part)(t))
  } catch (err) {
    result.error = err && err.message
    result.page = await win.webContents.executeJavaScript("document.body.innerText.slice(0, 600)").catch(() => null)
  }
  console.log('SMOKE_RESULT ' + JSON.stringify(result))
  app.quit()
}

async function run ({ app, win, worklet, dataDir, getTray }) {
  if (process.env.PEARNOTE_SMOKE_PART) return runPart({ app, win, dataDir, getTray })
  const page = (js) => win.webContents.executeJavaScript(js)
  try {
    await until('the notes list', () => page("document.body.innerText.includes('New note')"))
    await page("[...document.querySelectorAll('button')].find((b) => b.textContent.includes('New note')).click()")
    await until('the editor', () => page("!!document.querySelector('.ProseMirror')"))
    await page("(() => { const ed = document.querySelector('.ProseMirror'); ed.focus(); document.execCommand('insertText', false, 'Smoke test note') })()")
    const notes = await until('the note in the worklet', async () => {
      const list = await worklet().call('note:list', {})
      return list.find((n) => n.title === 'Smoke test note') && list
    })
    await worklet().stop()
    console.log('ok - smoke: ' + notes.length + ' note, ' + process.platform + '-' + process.arch)
    app.exit(0)
  } catch (err) {
    console.log('not ok - smoke: ' + (err && err.message))
    app.exit(1)
  }
}

module.exports = { run, PARTS }
