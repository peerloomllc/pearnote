// Run the packaged check against an installed-layout app:
//   node scripts/smoke-packaged.js <app executable>
// e.g. the AppImage, PearNote.app/Contents/MacOS/PearNote or PearNote.exe.
// Uses a throwaway data folder (desktop/smoke-run.js does the checking).
const { spawn } = require('child_process')
const fs = require('fs')
const os = require('os')
const path = require('path')

const exe = process.argv[2]
if (!exe) { console.error('usage: node scripts/smoke-packaged.js <app executable>'); process.exit(2) }
const data = fs.mkdtempSync(path.join(os.tmpdir(), 'pearnote-smoke-'))
const args = process.platform === 'linux' ? ['--no-sandbox', '--disable-gpu'] : []
const child = spawn(path.resolve(exe), args, { env: { ...process.env, PEARNOTE_SMOKE: '1', PEARNOTE_DATA: data }, stdio: ['ignore', 'pipe', 'pipe'] })
let out = ''
child.stdout.on('data', (d) => { out += d })
child.stderr.on('data', (d) => { out += d })
const timer = setTimeout(() => { out += '\nnot ok - smoke: no answer in 120 s'; child.kill('SIGKILL') }, 120000)
child.on('exit', (code) => {
  clearTimeout(timer)
  fs.rmSync(data, { recursive: true, force: true })
  const line = out.split('\n').find((l) => /^(not )?ok - smoke/.test(l))
  console.log(line || out.trim().split('\n').slice(-20).join('\n'))
  process.exit(code === 0 && line && line.startsWith('ok') ? 0 : 1)
})
