// Smoke test part "folders" (proposals/2026-12-28-folders.md): make, open,
// nest, rename, move and delete folders, a note's folder, search, importing a
// folder, and an export that comes back in the same.

const fs = require('node:fs')
const path = require('node:path')
const { nativeImage } = require('electron')
const { unzipSync, strFromU8 } = require('fflate')

module.exports = async function folders (t) {
  const { js, step, waitFor, click, type, newNote, willOpen, out, dataDir } = t
  const list = "document.querySelector('.pane-list')"
  const dirs = `[...${list}.querySelectorAll('.folder-row')].map((c) => c.textContent).join()`
  const titles = `[...${list}.querySelectorAll('.card-title')].map((c) => c.textContent).sort().join()`
  const where = `(${list}.querySelector('.folder-path')?.innerText || '').replace(/\\s+/g, ' ').trim()`
  const see = (label, d, n, p = '') => waitFor(label, `${dirs} === ${JSON.stringify(d)} && ${titles} === ${JSON.stringify(n)} && ${where} === ${JSON.stringify(p)}`)
  const menuOn = (what, name) => js(`[...${list}.querySelectorAll('${what}')].find((c) => c.innerText.startsWith(${JSON.stringify(name)})).dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }))`)
  const inSheet = (name) => js(`[...document.querySelectorAll('.sheet .menu-item')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`)
  const up = (name) => js(`[...${list}.querySelectorAll('.folder-path button')].find((b) => b.textContent === ${JSON.stringify(name)}).click()`)
  const make = async (name) => { await click('Menu'); await click('New folder'); await waitFor('the name box', "document.activeElement?.getAttribute('aria-label') === 'Folder name'"); await type(name); await click('Create') }

  await newNote('Loose')
  await make('Recipes')
  await see('a folder beside the loose note', 'Recipes', 'Loose')
  await click('Folder: Recipes')
  await see('an empty folder', '', '', 'Notes Recipes')
  await newNote('Bread')
  await make('Soups')
  await see('a folder inside, and the new note', 'Soups', 'Bread', 'Notes Recipes')
  await up('Notes')
  await see('back at the top', 'Recipes', 'Loose')
  step('make and nest')

  await menuOn('.card', 'Loose')
  await click('Move to folder')
  await inSheet('Soups')
  await see('Loose moved', 'Recipes', '')
  await click('Folder: Recipes')
  await click('Folder: Soups')
  await see('Loose in Soups', '', 'Loose', 'Notes Recipes Soups')
  await js(`${list}.querySelector('input[type=search]').focus()`)
  await type('bread')
  await waitFor('found outside the open folder', `${titles} === 'Bread' && !!${list}.querySelector('[aria-label="In folder Recipes"]') && ${dirs} === ''`)
  await click('Clear search')
  await see('the folder again', '', 'Loose', 'Notes Recipes Soups')
  step('move a note, search')

  await up('Recipes')
  await menuOn('.folder-row', 'Soups')
  await click('Rename')
  await waitFor('the name box', "document.activeElement?.getAttribute('aria-label') === 'Folder name'")
  await type('Stews')
  await click('Save')
  await see('renamed', 'Stews', 'Bread', 'Notes Recipes')
  await menuOn('.folder-row', 'Stews')
  await click('Move to folder')
  await inSheet('Not in a folder')
  await up('Notes')
  await see('Stews at the top', 'Recipes,Stews', '')
  await menuOn('.folder-row', 'Stews')
  await click('Delete folder')
  await click('Delete')
  await see('its note moved up', 'Recipes', 'Loose')
  step('rename, move and delete a folder')

  // A folder of files, as another notes app exports it.
  const root = path.join(dataDir, 'My notes')
  const put = (p, data) => { const f = path.join(root, p); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data) }
  const png = nativeImage.createFromBitmap(Buffer.alloc(320 * 200 * 4, Buffer.from([200, 90, 40, 255])), { width: 320, height: 200 }).toPNG()
  put('Index.md', 'See [[Plan]], [[Work/2026/Plan]] and [[Loose]].\n')
  put('Work/Plan.md', 'The work plan. ![shed](img/shed.png)\n')
  put('Work/Todo.md', 'From [[Plan]].\n')
  put('Work/img/shed.png', png)
  put('Work/2026/Plan.md', 'The 2026 plan.\n')
  put('Work/scan.pdf', 'x')
  put('.obsidian/app.md', 'not a note')
  willOpen([root])
  await click('Menu')
  await click('Settings')
  await js("document.querySelector('.pane-main .scroll').scrollTo(0, 9999)")
  await click('Import a folder')
  await waitFor('import notice', "document.querySelector('.pane-main .notice')?.textContent === '4 notes imported. 1 other file was left out.'")
  await waitFor('the notice in view', "document.querySelector('.pane-main .notice').getBoundingClientRect().top >= document.querySelector('.pane-main .scroll').getBoundingClientRect().top")
  await see('the folder is there', 'My notes,Recipes', 'Loose')
  await click('Folder: My notes')
  await see('its first level', 'Work', 'Index', 'Notes My notes')
  await click('Folder: Work')
  await see('its second level', '2026', 'Plan,Todo', 'Notes My notes Work')
  step('import a folder')

  const exported = async () => {
    fs.rmSync(path.join(out, 'PearNote notes.zip'), { force: true })
    await js("document.querySelector('.pane-main .notice')?.click()")
    await click('Export this vault')
    await waitFor('export notice', "/ exported\\.$/.test(document.querySelector('.pane-main .notice')?.textContent || '')")
    const zip = unzipSync(new Uint8Array(fs.readFileSync(path.join(out, 'PearNote notes.zip'))))
    return Object.fromEntries(Object.entries(zip).map(([k, v]) => [k, k.endsWith('.md') ? strFromU8(v) : v.length]).sort())
  }
  const first = await exported()
  const names = Object.keys(first).filter((k) => k.endsWith('.md')).join()
  if (names !== 'PearNote/Loose.md,PearNote/My notes/Index.md,PearNote/My notes/Work/2026/Plan.md,PearNote/My notes/Work/Plan.md,PearNote/My notes/Work/Todo.md,PearNote/Recipes/Bread.md') throw new Error('exported ' + names)
  if (!first['PearNote/My notes/Work/Plan.md'].includes('](../../attachments/')) throw new Error('the picture: ' + first['PearNote/My notes/Work/Plan.md'])
  if (!first['PearNote/My notes/Index.md'].includes('[[My notes/Work/2026/Plan]]') || !first['PearNote/My notes/Work/Todo.md'].includes('[[My notes/Work/Plan]]')) throw new Error('the links: ' + first['PearNote/My notes/Index.md'] + first['PearNote/My notes/Work/Todo.md'])
  const zipFile = path.join(dataDir, 'back.zip')
  fs.copyFileSync(path.join(out, 'PearNote notes.zip'), zipFile)

  await js("document.querySelector('.vault-title').click()")
  await click('New vault')
  await waitFor('vault name box', "document.activeElement?.getAttribute('aria-label') === 'Vault name'")
  await type('Copy\n')
  await see('an empty vault, at its top', '', '')
  willOpen([zipFile])
  await js("document.querySelector('.pane-main .notice')?.click()")
  await click('Import Markdown notes')
  await waitFor('zip import notice', "document.querySelector('.pane-main .notice')?.textContent === '6 notes imported.'")
  await see('the same folders', 'My notes,Recipes', 'Loose')
  const second = await exported()
  if (JSON.stringify(second) !== JSON.stringify(first)) throw new Error('the second export differs: ' + JSON.stringify([first, second]).slice(0, 1500))
  step('export and import back')
  return true
}
