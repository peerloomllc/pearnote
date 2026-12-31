// First run: an animated welcome, a four-card tour and your name (with Skip,
// proposals/2026-12-14-profiles.md), then the notes list. "I already use
// PearNote" on the welcome opens Link this device instead. The tour can be
// seen again from About. Pictures are inline SVG with one small motion each,
// none under "reduce motion".

import { useEffect, useState } from 'react'
import { call } from './ipc.js'
import { LinkThis } from './Devices.jsx'
import { useBackClose } from './backStack.js'

// Set once first run is over (finished, skipped or linked); never cleared.
const DONE_KEY = 'pearnote:firstRun'
export const firstRunDone = () => { try { return !!localStorage.getItem(DONE_KEY) } catch { return true } }
export const markDone = () => { try { localStorage.setItem(DONE_KEY, 'done') } catch {} }

// The app icon (design/icon/pearnote.svg) with rounded corners; its three
// lines write themselves in.
const ICON = '<svg viewBox="0 0 100 100" aria-hidden="true"><rect width="100" height="100" rx="22" fill="#3f6b1f"/><path d="M26 16 H62 L76 30 V84 H26 Z" fill="#fffdf8"/><path d="M62 16 V30 H76 Z" fill="#d6dbc9"/><g stroke="#c3c9b6" stroke-width="3" stroke-linecap="round"><path class="w1" d="M35.5 39.5h29"/><path class="w2" d="M35.5 47.5h29"/><path class="w3" d="M35.5 55.5h13"/></g><g transform="translate(62 70) scale(0.3) translate(-50 -51)"><g class="pear"><path d="M50 24 C 43 24 39 31 39 38 C 39 46 31 50 28 60 C 24 74 35 89 50 89 C 65 89 76 74 72 60 C 69 50 61 46 61 38 C 61 31 57 24 50 24 Z" fill="#aaca3a"/><path d="M50 24 C 57 24 61 31 61 38 C 61 46 69 50 72 60 C 76 74 65 89 50 89 Z" fill="#6f9a2c"/><path d="M50 25 C 50 19 52 15 56 12" stroke="#6b4a2b" stroke-width="4" fill="none" stroke-linecap="round"/><path d="M53 18 C 58 12 66 12 69 15 C 65 20 58 21 53 18 Z" fill="#8fbf4a"/></g></g></svg>'

const PICS = {
  // A note with a checklist ticking itself and a pencil.
  write: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="46" fill="var(--ob-a)"/><rect x="24" y="16" width="42" height="60" rx="6" fill="#fffdf8" stroke="#1d2118" stroke-width="2"/><path d="M31 28h22" stroke="#1d2118" stroke-width="3.4" stroke-linecap="round"/><g fill="none" stroke-width="2" stroke-linecap="round"><rect x="31" y="37" width="7" height="7" rx="1.5" stroke="#1d2118"/><rect x="31" y="51" width="7" height="7" rx="1.5" stroke="#1d2118"/><path class="tk1" d="M32.5 40.5l2 2 4-4.5" stroke="#3f6b1f" stroke-width="2.4"/><path class="tk2" d="M32.5 54.5l2 2 4-4.5" stroke="#3f6b1f" stroke-width="2.4"/></g><path d="M43 40.5h15M43 54.5h11M31 66h20" stroke="#8a917f" stroke-width="3" stroke-linecap="round"/><g class="pencil"><path d="M62 70l16-24 6 4-16 24-7 3Z" fill="#e8c34a" stroke="#1d2118" stroke-width="1.6" stroke-linejoin="round"/><path d="M78 46l3-4.5 6 4-3 4.5Z" fill="#d1694f" stroke="#1d2118" stroke-width="1.6" stroke-linejoin="round"/></g></svg>',
  // Three vaults, one lifting forward in turn.
  vaults: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="46" fill="var(--ob-c)"/><g class="v1"><path d="M12 34h14l4 5h20v30H12Z" fill="#7fa7d6" stroke="#1d2118" stroke-width="1.6" stroke-linejoin="round"/></g><g class="v2"><path d="M46 34h14l4 5h20v30H46Z" fill="#e8c34a" stroke="#1d2118" stroke-width="1.6" stroke-linejoin="round"/></g><g class="v3"><path d="M27 44h14l4 5h24v30H27Z" fill="#3f6b1f" stroke="#1d2118" stroke-width="1.6" stroke-linejoin="round"/><rect x="36" y="55" width="24" height="17" rx="2" fill="#fffdf8"/><path d="M40 60h16M40 66h10" stroke="#c3c9b6" stroke-width="2.4" stroke-linecap="round"/></g></svg>',
  // A phone and a laptop with a note passing between them.
  devices: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="46" fill="var(--ob-b)"/><rect x="10" y="30" width="44" height="30" rx="3" fill="#1d2118"/><rect x="13" y="33" width="38" height="24" rx="1.5" fill="#fffdf8"/><path d="M6 62h52l-3 4H9Z" fill="#1d2118"/><path d="M17 39h18M17 45h26M17 51h14" stroke="#c3c9b6" stroke-width="2.4" stroke-linecap="round"/><rect x="64" y="26" width="22" height="42" rx="4" fill="#1d2118"/><rect x="67" y="31" width="16" height="31" rx="1.5" fill="#fffdf8"/><path d="M70 37h10M70 43h7" stroke="#c3c9b6" stroke-width="2.4" stroke-linecap="round"/><g class="fly"><rect x="52" y="14" width="12" height="14" rx="2" fill="#fffdf8" stroke="#3f6b1f" stroke-width="2"/><path d="M55 19h6M55 23h4" stroke="#3f6b1f" stroke-width="1.6" stroke-linecap="round"/></g><path d="M30 76q18 10 36 0" fill="none" stroke="#3f6b1f" stroke-width="2.4" stroke-linecap="round" stroke-dasharray="3 5"/><rect x="43" y="70" width="10" height="9" rx="2" fill="#3f6b1f"/><path d="M45 70v-3a3 3 0 0 1 6 0v3" fill="none" stroke="#3f6b1f" stroke-width="2"/></svg>',
  // One note going from you to a friend, the rest stay in your stack.
  share: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="46" fill="var(--ob-c)"/><rect x="14" y="30" width="26" height="34" rx="4" fill="#d6dbc9" stroke="#1d2118" stroke-width="1.6" transform="rotate(-8 27 47)"/><rect x="18" y="32" width="26" height="34" rx="4" fill="#fffdf8" stroke="#1d2118" stroke-width="1.6"/><path d="M23 41h16M23 47h12M23 53h14" stroke="#c3c9b6" stroke-width="2.4" stroke-linecap="round"/><g class="send"><rect x="44" y="24" width="20" height="24" rx="3" fill="#fffdf8" stroke="#3f6b1f" stroke-width="2"/><path d="M48 31h12M48 36h8" stroke="#3f6b1f" stroke-width="2" stroke-linecap="round"/></g><circle cx="74" cy="56" r="10" fill="#f1c9a5"/><path d="M64 55c0-12 20-12 20 0-3-5-17-5-20 0Z" fill="#4a3426"/><path d="M70 60q4 3 8 0" fill="none" stroke="#1d2118" stroke-width="1.6"/><path d="M60 92c1-14 6-20 14-20s13 6 14 20Z" fill="#7fa7d6"/></svg>',
  // You, waving.
  you: '<svg viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="46" fill="var(--ob-a)"/><path d="M22 96c1-18 11-26 26-26s25 8 26 26Z" fill="#3f6b1f"/><g class="wave"><path d="M70 80l10-16" stroke="#3f6b1f" stroke-width="8" stroke-linecap="round"/><circle cx="81" cy="62" r="5" fill="#f1c9a5"/></g><circle cx="48" cy="45" r="17" fill="#f1c9a5"/><path d="M31 44c-1-17 35-17 34 0-5-8-29-8-34 0Z" fill="#6b4a2b"/><circle cx="42" cy="46" r="2.2" fill="#1d2118"/><circle cx="54" cy="46" r="2.2" fill="#1d2118"/><path d="M43 53q5 4 10 0" fill="none" stroke="#1d2118" stroke-width="1.8" stroke-linecap="round"/></svg>',
}

const CSS = `
:root,:root[data-theme="light"]{--ob-a:#e9f0df;--ob-b:#dce8f4;--ob-c:#f6e7bf}
:root[data-theme="dark"]{--ob-a:#26321b;--ob-b:#26313d;--ob-c:#423a24}
.ob{display:flex;flex-direction:column;height:100vh;height:100dvh;max-width:520px;margin:0 auto;padding:calc(var(--pear-safe-top) + 24px) calc(var(--pear-safe-right) + 24px) calc(var(--pear-safe-bottom) + 20px) calc(var(--pear-safe-left) + 24px)}
.ob-body{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;align-items:center;text-align:center;gap:14px}
.ob-body h1{font-size:30px;line-height:1.2;letter-spacing:-0.4px;margin:0}
.ob-body h2{font-size:24px;line-height:1.25;margin:0}
.ob-body p{margin:0;color:var(--color-text-secondary);max-width:400px}
/* Centered, and still all there when it is too tall and scrolls. */
.ob-body>:first-child{margin-top:auto}.ob-body>:last-child{margin-bottom:auto}
.ob-card p{min-height:6em}
.ob-foot{display:flex;flex-direction:column;gap:4px}
.ob-foot .plain{min-height:44px;border:0;background:transparent;color:var(--color-text-secondary);font-family:inherit;font-size:15px;font-weight:600}
.ob-dots{display:flex;justify-content:center;gap:6px;margin-bottom:4px}
.ob-dots span{width:10px;height:10px;border-radius:5px;background:var(--color-border);transition:width .3s}
.ob-dots span.on{width:22px;background:var(--color-primary)}
.ob-pic{display:inline-block;line-height:0;flex-shrink:0}.ob-pic svg{width:100%;height:100%}
.ob-pop{animation:ob-pop .6s cubic-bezier(.3,1.6,.5,1)}@keyframes ob-pop{from{transform:scale(.4);opacity:0}to{transform:none;opacity:1}}
.ob-rise{animation:ob-rise .5s ease-out both}.ob-rise.d1{animation-delay:.15s}.ob-rise.d2{animation-delay:.3s}
@keyframes ob-rise{from{transform:translateY(12px);opacity:0}to{transform:none;opacity:1}}
.ob-pic .w1,.ob-pic .w2,.ob-pic .w3{stroke-dasharray:30;stroke-dashoffset:30;animation:ob-draw .5s ease-out forwards}
.ob-pic .w1{animation-delay:.5s}.ob-pic .w2{animation-delay:.8s}.ob-pic .w3{animation-delay:1.1s}
@keyframes ob-draw{to{stroke-dashoffset:0}}
.ob-pic .pear{animation:ob-wobble 3s ease-in-out 1.4s infinite;transform-box:fill-box;transform-origin:50% 100%}
@keyframes ob-wobble{0%,70%,100%{transform:rotate(0)}78%{transform:rotate(-10deg)}86%{transform:rotate(7deg)}93%{transform:rotate(-3deg)}}
.ob-pic .tk1,.ob-pic .tk2{stroke-dasharray:12}.ob-pic .tk1{animation:ob-tick 2.6s ease-in-out infinite}.ob-pic .tk2{animation:ob-tick 2.6s ease-in-out -1.3s infinite}
@keyframes ob-tick{0%{stroke-dashoffset:12}30%,100%{stroke-dashoffset:0}}
.ob-pic .pencil{animation:ob-scribble 1.6s ease-in-out infinite}@keyframes ob-scribble{0%,100%{transform:translate(0,0)}50%{transform:translate(-3px,2px)}}
.ob-pic .fly{animation:ob-fly 2.8s ease-in-out infinite}@keyframes ob-fly{0%{transform:translate(-18px,18px);opacity:0}20%{opacity:1}80%{opacity:1}100%{transform:translate(18px,18px);opacity:0}}
.ob-pic .send{animation:ob-send 2.8s ease-in-out infinite}@keyframes ob-send{0%{transform:translate(-20px,10px);opacity:0}25%{opacity:1}70%{transform:translate(0,0);opacity:1}100%{transform:translate(0,0);opacity:0}}
.ob-pic .v3{animation:ob-lift 2.6s ease-in-out infinite}@keyframes ob-lift{0%,100%{transform:translate(0,0)}50%{transform:translate(0,-5px)}}
.ob-pic .v1{animation:ob-lift 2.6s ease-in-out -0.9s infinite}.ob-pic .v2{animation:ob-lift 2.6s ease-in-out -1.7s infinite}
.ob-pic .wave{transform-box:view-box;transform-origin:72px 80px;animation:ob-wave 1.8s ease-in-out infinite}@keyframes ob-wave{0%,50%,100%{transform:rotate(0)}15%{transform:rotate(-24deg)}30%{transform:rotate(10deg)}}
/* A phone on its side, or a small one. */
@media (max-height:600px){.ob{padding-top:calc(var(--pear-safe-top) + 12px);padding-bottom:calc(var(--pear-safe-bottom) + 8px)}.ob-body{gap:8px}.ob-pic{width:84px!important;height:84px!important}.ob-card p{min-height:0}}
@media (max-height:460px){.ob{max-width:640px}.ob-body p{max-width:none}}
@media (prefers-reduced-motion:reduce){.ob *{animation:none!important}.ob-pic .w1,.ob-pic .w2,.ob-pic .w3{stroke-dashoffset:0}}
`
let injected = false
function inject () {
  if (injected) return
  injected = true
  const el = document.createElement('style')
  el.textContent = CSS
  document.head.appendChild(el)
}

// The phone's Back button does what the step's Back button does.
function OnBack ({ fn }) {
  useBackClose(fn)
  return null
}

function Pic ({ svg, size }) {
  return <span className='ob-pic ob-pop' style={{ width: size, height: size }} dangerouslySetInnerHTML={{ __html: svg }} />
}

const CARDS = [
  { pic: 'write', title: 'Write it down fast', body: 'Tap + for a new note. The first line is its title. Add checklists, tags and pictures, and type\u00a0[[ to link one note to another.' },
  { pic: 'vaults', title: 'Keep things apart', body: 'Tap the name at the top to switch vaults. Work, home, a hobby: each vault has its own notes, tags and look. Type\u00a0[[Work: to link to a note in another vault.' },
  { pic: 'devices', title: 'On all your devices', body: 'Link your other phones and computers in Settings. Your notes go straight between them, locked so only you can read them. No account needed.' },
  { pic: 'share', title: 'Share one note', body: 'Send a one-time link so someone can read or edit a single note. Your other notes stay yours.' },
]

function Dots ({ i, n }) {
  return <div className='ob-dots' aria-label={'Card ' + (i + 1) + ' of ' + n}>{CARDS.map((_, k) => <span key={k} className={k === i ? 'on' : ''} />)}</div>
}

// steps: welcome -> tour (three cards) -> name. `step` and `setStep` come from
// App so the phone's Back button can step back too.
export default function FirstRun ({ step, setStep, onDone, replay }) {
  inject()
  const [card, setCard] = useState(0)
  const [name, setName] = useState('')
  const [link, setLink] = useState(false)
  useEffect(() => { if (step === 'tour') setCard((c) => Math.min(c, CARDS.length - 1)) }, [step])
  const finish = () => { markDone(); onDone() }
  const saveName = async () => {
    if (name.trim()) await call('profile:set', { name: name.trim() }).catch(() => {})
    finish()
  }

  if (step === 'welcome') {
    return (
      <div className='ob'>
        <div className='ob-body'>
          <Pic svg={ICON} size={112} />
          <h1 className='ob-rise d1'>PearNote</h1>
          <p className='ob-rise d2'>Private notes that stay on your own phones and computers.</p>
        </div>
        <div className='ob-foot'>
          <div className='btn-pair'><button className='btn' onClick={() => setStep('tour')}>Get started</button></div>
          <div className='btn-pair'><button className='btn secondary' onClick={() => setLink(true)}>I already use PearNote</button></div>
        </div>
        {link && <LinkThis onClose={() => setLink(false)} onLinked={() => { setLink(false); finish() }} />}
      </div>
    )
  }

  if (step === 'tour') {
    const c = CARDS[card]
    const last = card === CARDS.length - 1
    const next = () => (last ? (replay ? onDone() : setStep('name')) : setCard(card + 1))
    const back = () => (card > 0 ? setCard(card - 1) : replay ? onDone() : setStep('welcome'))
    return (
      <div className='ob' role={replay ? 'dialog' : undefined} aria-label={replay ? 'Tour' : undefined}>
        <OnBack fn={back} />
        <div className='ob-body ob-card' key={card}>
          <Pic svg={PICS[c.pic]} size={168} />
          <h2 className='ob-rise d1'>{c.title}</h2>
          <p className='ob-rise d2'>{c.body}</p>
        </div>
        <div className='ob-foot'>
          <Dots i={card} n={CARDS.length} />
          <div className='btn-pair'>
            <button className='btn secondary' disabled={replay && card === 0} onClick={back}>Back</button>
            <button className='btn' data-haptic={replay && last ? 'success' : undefined} onClick={next}>{replay && last ? 'Done' : 'Next'}</button>
          </div>
          <button className='plain' style={{ visibility: last ? 'hidden' : 'visible' }} onClick={() => (replay ? onDone() : setStep('name'))}>Skip</button>
        </div>
      </div>
    )
  }

  // step === 'name'
  const back = () => { setCard(CARDS.length - 1); setStep('tour') }
  return (
    <div className='ob'>
      <OnBack fn={back} />
      <div className='ob-body'>
        <Pic svg={PICS.you} size={140} />
        <h2 className='ob-rise d1'>What should people call you?</h2>
        <p className='ob-rise d2'>People you share a note with see this name. You can add a photo later in Settings.</p>
        <input className='field ob-rise d2' aria-label='Your name' placeholder='Your name' value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && name.trim()) saveName() }} style={{ textAlign: 'center', maxWidth: 400 }} />
      </div>
      <div className='ob-foot'>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={back}>Back</button>
          <button className='btn' data-haptic='success' disabled={!name.trim()} onClick={saveName}>Continue</button>
        </div>
        <button className='plain' onClick={finish}>Skip</button>
      </div>
    </div>
  )
}
