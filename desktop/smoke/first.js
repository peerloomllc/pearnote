// Smoke test part "first": the first-run welcome, the four tour cards and
// the name step, which saves the name to the profile. Then the notes list,
// and About's Take the tour again.

module.exports = async function first (t) {
  const { step, waitFor, click, type, js } = t
  const text = (s) => `document.body.innerText.includes(${JSON.stringify(s)})`
  await click('Get started')
  await waitFor('card 1', text('Write it down fast'))
  await click('Next')
  await waitFor('card 2', text('Keep things apart'))
  await click('Next')
  await waitFor('card 3', text('On all your devices'))
  await click('Next')
  await waitFor('card 4', text('Share one note'))
  step('tour')
  await click('Next')
  await waitFor('the name step', "!!document.querySelector('[aria-label=\"Your name\"]')")
  await js("document.querySelector('[aria-label=\"Your name\"]').focus()")
  await type('Ada')
  await click('Continue')
  await waitFor('the notes list', "!!document.querySelector('[aria-label=\"New note\"]')")
  step('name')
  if (!(await js("localStorage.getItem('pearnote:firstRun') === 'done'"))) throw new Error('first run not marked done')
  await click('Menu')
  await click('Settings')
  await waitFor('the name in Settings', "document.querySelector('[aria-label=\"Your name\"]') && document.querySelector('[aria-label=\"Your name\"]').value === 'Ada'")
  step('name saved')
  await click('Back')
  await click('Menu')
  await click('About')
  await click('Take the tour again')
  await waitFor('the tour', text('Write it down fast'))
  await click('Skip')
  await waitFor('About again', text('Take the tour again'))
  step('tour again')
  return true
}
