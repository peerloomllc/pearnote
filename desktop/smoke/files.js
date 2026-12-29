// Smoke test part "files": the shell's file dialogs. Import a Markdown file,
// add a picture, Share as Markdown, export a note as PDF, Word and ODT, and
// Export this vault.

const fs = require('node:fs')
const path = require('node:path')
const { nativeImage } = require('electron')
const { unzipSync, strFromU8 } = require('fflate')

module.exports = async function files (t) {
  const { js, step, waitFor, click, willOpen, out, dataDir, openNote } = t
  const notice = (text) => `(() => { const n = document.querySelector('.pane-main .notice'); return !!n && n.textContent === ${JSON.stringify(text)} })()`

  const md = path.join(dataDir, 'Imported.md')
  fs.writeFileSync(md, '# Imported\n\nhello from a **file** & 5 < 6\n\n- [x] done\n- [ ] not done\n\n3. three\n4. four\n   - under four\n\n> quoted [link](https://example.com/?a=1&b=2)\n\n```\ncode  two\n```\n\n==marked==\n')
  willOpen([md])
  await click('Menu')
  await click('Settings')
  await click('Import Markdown notes')
  await waitFor('import notice', notice('1 note imported.'))
  await waitFor('imported note listed', "[...document.querySelectorAll('.pane-list .card-title')].some((t) => t.textContent === 'Imported')")
  step('import')
  if (!await js("(() => { const s = document.createElement('script'); s.textContent = 'window.__added = 1'; document.head.append(s); return window.__added === undefined })()")) throw new Error('a script that is not the app ran')
  step('only the app runs')

  await openNote('Imported')
  await js("(() => { const ed = document.querySelector('.pane-main .ProseMirror'); ed.focus(); const r = document.createRange(); r.selectNodeContents(ed); r.collapse(false); const s = getSelection(); s.removeAllRanges(); s.addRange(r) })()")
  const png = path.join(dataDir, 'picture.png')
  const w = 320
  const h = 200
  fs.writeFileSync(png, nativeImage.createFromBitmap(Buffer.alloc(w * h * 4, Buffer.from([200, 90, 40, 255])), { width: w, height: h }).toPNG())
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

  const written = async (name) => {
    const file = path.join(out, name)
    for (let i = 0; i < 100 && !(fs.existsSync(file) && fs.statSync(file).size); i++) await t.sleep(100)
    return fs.readFileSync(file)
  }
  const exportFromNote = async (label) => { await click('More'); await click('Export'); await click(label) }
  await exportFromNote('PDF')
  const pdf = await written('Imported.pdf')
  if (pdf.subarray(0, 5).toString() !== '%PDF-' || !pdf.includes('/Image')) throw new Error('the PDF is not one, or lacks the picture')
  step('pdf')
  await exportFromNote('Word (.docx)')
  // The right-click menu in the list has the same choices.
  await js("document.querySelector('.pane-list .card').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 60, clientY: 200 }))")
  await click('Export')
  await click('OpenDocument (.odt)')
  for (const [name, main, picture] of [['Imported.docx', 'word/document.xml', 'word/media/image1.'], ['Imported.odt', 'content.xml', 'Pictures/image1.']]) {
    const zip = unzipSync(new Uint8Array(await written(name)))
    const xml = strFromU8(zip[main])
    for (const part of ['Imported', '&amp; 5 &lt; 6', '\u2612', '\u2610', 'under four', 'marked']) if (!xml.includes(part)) throw new Error(name + ' lacks ' + part)
    if (!Object.keys(zip).some((f) => f.startsWith(picture))) throw new Error(name + ' lacks the picture')
  }
  step('word and odt')

  await click('Menu')
  await click('Settings')
  await click('Export this vault')
  await waitFor('export notice', notice('1 note exported.'))
  const zip = fs.readFileSync(path.join(out, 'PearNote notes.zip'))
  if (zip.subarray(0, 2).toString() !== 'PK' || !zip.includes('Imported.md') || !zip.includes('attachments/')) throw new Error('export zip lacks the note or its picture')
  step('export')
  return true
}
