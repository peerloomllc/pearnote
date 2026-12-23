// Smoke test part "whats-new": the release notes once after an update, not at
// the next start, and every version from About.

module.exports = async function whatsNew (t) {
  const { step, waitFor, click, js } = t
  const open = "!!document.querySelector('[aria-label=\"What\\'s new in PearNote\"]')"
  const list = "!!document.querySelector('[aria-label=\"New note\"]')"
  const reload = async () => { await js('window.__old = true, location.reload(), true'); await waitFor('the page again', '!window.__old && ' + list) }
  // As if the version before had been the last one seen.
  await js("localStorage.setItem('pearnote:whatsNewSeen', '1.0.0')")
  await reload()
  await waitFor('the window', open)
  await click('OK')
  await waitFor('it closed', '!' + open)
  step('once')
  await reload()
  await new Promise((resolve) => setTimeout(resolve, 1000))
  if (await js(open)) throw new Error('shown again at the next start')
  step('not again')
  await click('Menu')
  await click('About')
  await click("What's new")
  await waitFor('every version', open + " && document.querySelector('.notes-list').innerText.includes('1.0.0')")
  step('from About')
  return true
}
