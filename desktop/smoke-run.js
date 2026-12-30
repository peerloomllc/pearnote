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

const PARTS = ['notes', 'links', 'files', 'devices', 'computer', 'share', 'first', 'vaults', 'folders', 'spelling', 'whats-new', 'saving']

// Every part but "first" starts past the first-run welcome (src/ui/Onboarding.jsx)
// and, but for "whats-new", with the What's new pop-up seen.
const SKIP_FIRST_RUN = "localStorage.getItem('pearnote:firstRun') ? false : (localStorage.setItem('pearnote:firstRun', 'done'), localStorage.setItem('pearnote:whatsNewSeen', '999.0.0'), location.reload(), true)"

async function runPart ({ app, win, worklet, dataDir, getTray }) {
  const part = process.env.PEARNOTE_SMOKE_PART
  const result = { ok: false, part, steps: [] }
  try {
    if (!PARTS.includes(part)) throw new Error('PEARNOTE_SMOKE_PART must be one of ' + PARTS.join(', '))
    const t = { ...require('./smoke/common').helpers({ win, dataDir, result }), getTray, app, worklet }
    if (part !== 'first') await t.waitFor('the page', "document.readyState === 'complete'").then(() => t.js(SKIP_FIRST_RUN)).catch(() => {})
    if (part === 'first') await t.waitFor('the welcome', "document.body.innerText.includes('Get started')", 60000)
    else await t.waitFor('the notes list', "!!document.querySelector('[aria-label=\"New note\"]')", 60000)
    result.ok = !!(await require('./smoke/' + part)(t))
  } catch (err) {
    result.error = err && err.message
    result.page = await win.webContents.executeJavaScript("document.body.innerText.slice(0, 600)").catch(() => null)
  }
  console.log('SMOKE_RESULT ' + JSON.stringify(result))
  app.quit()
}

async function run ({ app, win, worklet, dataDir, getTray }) {
  if (process.env.PEARNOTE_SMOKE_PART) return runPart({ app, win, worklet, dataDir, getTray })
  const page = (js) => win.webContents.executeJavaScript(js)
  try {
    await until('the page', () => page("document.readyState === 'complete'"))
    await page(SKIP_FIRST_RUN).catch(() => {})
    await until('the notes list', () => page("!!document.querySelector('[aria-label=\"New note\"]')"))
    await page("document.querySelector('[aria-label=\"New note\"]').click()")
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
