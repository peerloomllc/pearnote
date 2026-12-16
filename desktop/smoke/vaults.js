// Smoke test part "vaults" (proposals/2026-12-16-vaults.md): a new vault
// from the list's title, its own notes, switching back to Notes, and each
// vault keeping its own name and theme, and Move to vault.

module.exports = async function vaults (t) {
  const { js, step, waitFor, click, type, newNote } = t
  const titles = "[...document.querySelectorAll('.pane-list .card-title')].map((c) => c.textContent)"
  const vaultTitle = "document.querySelector('.vault-title').textContent"
  const theme = "document.documentElement.getAttribute('data-theme')"

  await newNote('Grocery list')
  // Notes follows the system; Work gets the other look.
  const start = await js(theme)
  const other = start === 'dark' ? 'light' : 'dark'
  await js("document.querySelector('.vault-title').click()")
  await click('New vault')
  await waitFor('vault name box', "document.activeElement && document.activeElement.getAttribute('aria-label') === 'Vault name'")
  await type('Work\n')
  await waitFor('in Work, empty', `${vaultTitle} === 'Work' && !document.querySelector('.sheet') && ${titles}.length === 0`)
  step('new vault')

  await newNote('Budget plan')
  await waitFor('Work lists its note', `JSON.stringify(${titles}) === '["Budget plan"]'`)
  step('note in the vault')

  await click('Menu')
  await click('Settings')
  await click(other === 'dark' ? 'Dark' : 'Light')
  await waitFor('Work has its look', `${theme} === '${other}'`)
  await js("(() => { const i = document.querySelector('.pane-main input[aria-label=\"Vault name\"]'); i.focus(); i.select(); return 1 })()")
  await type('Job\n')
  await waitFor('renamed', `${vaultTitle} === 'Job'`)
  step('name and theme')

  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Notes').click()")
  await waitFor('back in Notes', `${vaultTitle} === 'Notes' && JSON.stringify(${titles}) === '["Grocery list"]' && ${theme} === '${start}'`)
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Job').click()")
  await waitFor('back in Job', `${vaultTitle} === 'Job' && JSON.stringify(${titles}) === '["Budget plan"]' && ${theme} === '${other}'`)
  step('switch vaults')

  // Move to vault: Budget plan goes to Notes.
  await t.openNote('Budget plan')
  await click('More')
  await click('Move to vault')
  await waitFor('vault choices', "[...document.querySelectorAll('.sheet .menu-item')].some((b) => b.textContent.trim() === 'Notes') && document.querySelector('.sheet').textContent.includes('version history stays behind')")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent.trim() === 'Notes').click()")
  await waitFor('gone from Job', `!document.querySelector('.sheet') && ${titles}.length === 0`)
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Notes').click()")
  await waitFor('both in Notes', `${vaultTitle} === 'Notes' && ${titles}.slice().sort().join() === 'Budget plan,Grocery list'`)
  step('move to vault')
  return true
}
