// Google Play feature graphic (1024x500): the icon, name and one line on
// PearNote's page colour (DESIGN.md), beside the notes list from the Android
// store screenshots. Uses the bundled Manrope (src/ui/fonts.js). Renders an
// HTML page with headless Chrome. From PearCare's.
//
// Usage: node scripts/feature-graphic.mjs   (after scripts/android-screenshots.sh)
// Output: metadata/android/play-listing/feature-1024x500.png

import { readFileSync, writeFileSync, mkdtempSync, rmSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { join, dirname } from 'node:path'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (p) => readFileSync(join(root, p), 'utf8')
const b64 = (p) => readFileSync(join(root, p)).toString('base64')

// The fonts: fonts.js is one `export const FONT_CSS = "..."` line.
const fontCss = JSON.parse(read('src/ui/fonts.js').match(/export const FONT_CSS = (".*")/)[1])
const icon = b64('assets/images/icon.png')
const shot = b64('metadata/android/screenshots/Pixel_8a/light/scene-1.png')

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
${fontCss}
html,body{margin:0;width:1024px;height:500px;overflow:hidden;background:#f2f3ee}
body{display:flex;align-items:center;justify-content:space-between;padding:0 70px 0 76px;box-sizing:border-box;font-family:'Manrope',sans-serif;color:#1d2118}
.brand{display:flex;align-items:center;gap:18px;margin-bottom:26px}
.brand img{width:76px;height:76px;border-radius:18px}
h1{font-weight:800;font-size:60px;line-height:1;margin:0}
.lead{font-weight:700;font-size:32px;line-height:1.25;margin:0 0 14px;max-width:470px}
.sub{font-size:21px;color:#5a6150;margin:0}
.phone{width:262px;height:440px;margin-top:120px;border-radius:30px;border:8px solid #1d2118;overflow:hidden;background:#fff;box-shadow:0 14px 34px rgba(30,40,20,.18)}
.phone img{width:100%;display:block}
</style></head><body>
<section>
  <div class="brand"><img src="data:image/png;base64,${icon}" alt=""><h1>PearNote</h1></div>
  <p class="lead">Quick, private notes on your phone and computer</p>
  <p class="sub">No account, no cloud copy and no ads.</p>
</section>
<div class="phone"><img src="data:image/png;base64,${shot}" alt=""></div>
</body></html>`

const dir = mkdtempSync(join(tmpdir(), 'pearnote-feature-'))
const page = join(dir, 'feature.html')
writeFileSync(page, html)
mkdirSync(join(root, 'metadata/android/play-listing'), { recursive: true })
const out = join(root, 'metadata/android/play-listing/feature-1024x500.png')
const chrome = ['google-chrome', 'chromium', 'chromium-browser'].find((c) => { try { execFileSync('which', [c], { stdio: 'ignore' }); return true } catch { return false } })
if (!chrome) throw new Error('needs google-chrome or chromium')
execFileSync(chrome, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--force-device-scale-factor=1', '--window-size=1024,500', '--screenshot=' + out, 'file://' + page], { stdio: 'ignore' })
rmSync(dir, { recursive: true, force: true })
console.log('wrote ' + out)
