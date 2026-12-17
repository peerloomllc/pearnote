// Smoke test part "vaults" (proposals/2026-12-16-vaults.md): a new vault
// from the list's title, its own notes, switching back to Notes, and each
// vault keeping its own name and theme, Move to vault, a link into another
// vault, and deleting and restoring a vault.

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
  // A look for Job (proposals/2026-12-16-vault-looks.md): its colours, and
  // Notes keeps Pear.
  const primary = "getComputedStyle(document.documentElement).getPropertyValue('--color-primary').trim()"
  await click('Menu')
  await click('Settings')
  await click('Paper')
  await waitFor('Job looks like Paper', "document.documentElement.dataset.look === 'paper' && getComputedStyle(document.querySelector('.pane-main') || document.body).getPropertyValue('--color-primary').trim() !== ''")
  const paperPrimary = await js(primary)
  if (!['#8a4b22', '#e2b58a'].includes(paperPrimary)) throw new Error('Paper colours not applied: ' + paperPrimary)
  await click('Back')
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Notes').click()")
  await waitFor('Notes is Pear', "document.documentElement.dataset.look === 'pear'")
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Job').click()")
  await waitFor('Job is Paper again', "document.documentElement.dataset.look === 'paper'")
  step('look')

  // Settings open beside the list follows a switch.
  await click('Menu')
  await click('Settings')
  await waitFor('Job in Settings', "document.querySelector('.pane-main input[aria-label=\"Vault name\"]')?.value === 'Job'")
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Notes').click()")
  await waitFor('Settings shows Notes', "document.querySelector('.pane-main input[aria-label=\"Vault name\"]')?.value === 'Notes'")
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Job').click()")
  await waitFor('Settings shows Job', "document.querySelector('.pane-main input[aria-label=\"Vault name\"]')?.value === 'Job'")
  await click('Back')
  // A note open beside the list closes when the vault changes.
  await t.openNote('Budget plan')
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Notes').click()")
  await waitFor('note closed', `${vaultTitle} === 'Notes' && !document.querySelector('.pane-main .ProseMirror')`)
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Job').click()")
  await waitFor('back in Job again', `${vaultTitle} === 'Job'`)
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

  // The list's right-click menu moves a note to another vault too, and back.
  const menuMove = async (title, to) => {
    await js(`[...document.querySelectorAll('.pane-list .card')].find((c) => c.querySelector('.card-title').textContent === ${JSON.stringify(title)}).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 120, clientY: 200 }))`)
    await click('Move to vault')
    await waitFor('vaults in the menu', `[...document.querySelectorAll('.ctx-menu .menu-item')].some((b) => b.textContent.trim() === ${JSON.stringify(to)})`)
    await js(`[...document.querySelectorAll('.ctx-menu .menu-item')].find((b) => b.textContent.trim() === ${JSON.stringify(to)}).click()`)
  }
  await menuMove('Budget plan', 'Job')
  await waitFor('moved to Job', `!document.querySelector('.ctx-menu') && ${titles}.join() === 'Grocery list'`)
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Job').click()")
  await waitFor('in Job', `${vaultTitle} === 'Job' && ${titles}.join() === 'Budget plan'`)
  await menuMove('Budget plan', 'Notes')
  await waitFor('Job empty again', `${titles}.length === 0`)
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Notes').click()")
  await waitFor('both in Notes again', `${vaultTitle} === 'Notes' && ${titles}.slice().sort().join() === 'Budget plan,Grocery list'`)
  step('move to vault from the list menu')

  // [[Job:Rota + Enter makes Rota in Job and links to it as "Job: Rota".
  await t.openNote('Grocery list')
  await js("(() => { const pm = document.querySelector('.pane-main .ProseMirror'); pm.focus(); const r = document.createRange(); r.selectNodeContents(pm); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })()")
  await new Promise((r) => setTimeout(r, 200))
  await type(' [[')
  await waitFor('link picker', "document.activeElement && document.activeElement.getAttribute('aria-label') === 'Search notes'")
  await type('jo:Rota')
  await waitFor('New note in Job marked', "(() => { const c = document.querySelector('.sheet .card[aria-current]'); return !!c && c.textContent.includes('Rota') && c.textContent.includes('in Job') })()")
  await t.key('Enter')
  await waitFor('link into Job', "[...document.querySelectorAll('.pane-main .ProseMirror .note-link')].some((l) => l.textContent.includes('Job: Rota'))")
  step('link into another vault')

  // Delete Job from Settings; its note shows in the Trash; restore it.
  await js("document.querySelector('.vault-title').click()")
  await js("[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === 'Job').click()")
  await waitFor('in Job', `${vaultTitle} === 'Job' && JSON.stringify(${titles}) === '["Rota"]'`)
  await click('Menu')
  await click('Settings')
  await click('Delete this vault')
  await waitFor('confirm', "!!document.querySelector('.sheet[aria-label=\"Delete Job?\"]')")
  await js("[...document.querySelectorAll('.sheet .btn')].find((b) => b.textContent === 'Delete').click()")
  await waitFor('back in Notes', `${vaultTitle} === 'Notes'`)
  await click('Menu')
  await click('Trash')
  await waitFor('Job in the Trash', "document.querySelector('.pane-main').textContent.includes('From Job, a deleted vault') && document.querySelector('.pane-main').textContent.includes('Rota')")
  await click('Restore Job')
  await waitFor('restored', "!document.querySelector('.pane-main').textContent.includes('a deleted vault')")
  await js("document.querySelector('.vault-title').click()")
  await waitFor('Job back', "[...document.querySelectorAll('.sheet .menu-item')].some((b) => b.textContent === 'Job')")
  step('delete and restore a vault')
  return true
}
