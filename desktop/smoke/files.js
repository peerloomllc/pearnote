// Smoke test part "files": the shell's file dialogs. Import a Markdown file,
// add a picture, Share as Markdown and Export this vault.

const fs = require('node:fs')
const path = require('node:path')
const { nativeImage } = require('electron')

module.exports = async function files (t) {
  const { js, step, waitFor, click, willOpen, out, dataDir, openNote } = t
  const notice = (text) => `(() => { const n = document.querySelector('.pane-main .notice'); return !!n && n.textContent === ${JSON.stringify(text)} })()`

  const md = path.join(dataDir, 'Imported.md')
  fs.writeFileSync(md, '# Imported\n\nhello from a **file**\n')
  willOpen([md])
  await click('Menu')
  await click('Settings')
  await click('Import Markdown notes')
  await waitFor('import notice', notice('1 note imported.'))
  await waitFor('imported note listed', "[...document.querySelectorAll('.pane-list .card-title')].some((t) => t.textContent === 'Imported')")
  step('import')

  await openNote('Imported')
  await js("(() => { const ed = document.querySelector('.pane-main .ProseMirror'); ed.focus(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })()")
  const png = path.join(dataDir, 'picture.png')
  const w = 40
  const h = 30
  fs.writeFileSync(png, nativeImage.createFromBitmap(Buffer.alloc(w * h * 4, 0x80), { width: w, height: h }).toPNG())
  willOpen([png])
  await click('Picture')
  await waitFor('picture shown', "(() => { const img = document.querySelector('.pane-main .ProseMirror img'); return !!img && img.complete && img.naturalWidth > 0 })()")
  step('picture')

  await click('More')
  await click('Share as Markdown')
  const shared = path.join(out, 'Imported.md')
  for (let i = 0; i < 50 && !fs.existsSync(shared); i++) await t.sleep(100)
  const text = fs.existsSync(shared) ? fs.readFileSync(shared, 'utf8') : ''
  if (!text.includes('hello from a **file**')) throw new Error('Share as Markdown wrote: ' + JSON.stringify(text.slice(0, 200)))
  step('share as markdown')

  await click('Menu')
  await click('Settings')
  await click('Export this vault')
  await waitFor('export notice', notice('1 note exported.'))
  const zip = fs.readFileSync(path.join(out, 'PearNote notes.zip'))
  if (zip.subarray(0, 2).toString() !== 'PK' || !zip.includes('Imported.md') || !zip.includes('attachments/')) throw new Error('export zip lacks the note or its picture')
  step('export')
  return true
}
