// About page, ported from PearCare's (sections and the donation sheet) in
// PearNote's plain page style. Every donation surface is gated by
// showDonations(platform), see donations.js.

import { useState } from 'react'
import { ArrowLeft, CaretDown, CaretRight, Copy, Check, ArrowSquareOut } from '@phosphor-icons/react'
import { call } from './ipc.js'
import { Sheet, copyText } from './Devices.jsx'
import { isDesktop } from './Desktop.jsx'
import WhatsNew from './WhatsNew.jsx'
import Licenses from './Licenses.jsx'
import {
  LIGHTNING_ADDRESS, STRIKE_TIP_URL, BTC_ONCHAIN_ADDRESS, BUYMEACOFFEE_URL, LIGHTNING_WALLETS, showDonations,
} from './donations.js'

// Stamped from app.json's expo.version by scripts/build-ui.mjs.
const APP_VERSION = process.env.APP_VERSION
const REPO_URL = 'https://github.com/peerloomllc/pearnote'

const openUrl = (url) => { call('shell:openUrl', { url }).catch(() => {}) }

function Section ({ id, title, open, toggle, children }) {
  const on = open === id
  return (
    <>
      <button className='menu-item' aria-expanded={on} onClick={() => toggle(id)}>
        <span style={{ flex: 1 }}>{title}</span>
        {on ? <CaretDown size={20} /> : <CaretRight size={20} />}
      </button>
      {on && <div style={{ padding: '0 8px 12px' }}>{children}</div>}
    </>
  )
}

function CopyField ({ value, hint }) {
  const [copied, setCopied] = useState(false)
  const copy = async () => { await copyText(value); setCopied(true); setTimeout(() => setCopied(false), 2000) }
  return (
    <div style={{ margin: '8px 0 16px' }}>
      <div style={{ wordBreak: 'break-all', fontFamily: 'monospace', fontSize: 15, border: '1px solid var(--color-border)', borderRadius: 12, padding: 12, background: 'var(--color-surface-elevated)', userSelect: 'text', WebkitUserSelect: 'text' }}>{value}</div>
      <div className='btn-pair'><button className='btn secondary' data-haptic='success' onClick={copy}>{copied ? <Check size={20} weight='bold' /> : <Copy size={20} />}{copied ? 'Copied' : 'Copy'}</button></div>
      {hint && <p className='muted'>{hint}</p>}
    </div>
  )
}

// Bitcoin donation sheet. `detected`: an installed app claims lightning:, so the
// sheet leads with a one-tap handoff; otherwise it lists wallets to install.
function DonationSheet ({ detected, onClose }) {
  return (
    <Sheet title='Bitcoin Lightning' onClose={onClose}>
      <p style={{ textAlign: 'center' }}>Support PearNote with Bitcoin over Lightning (fast and low-fee){BTC_ONCHAIN_ADDRESS ? ' or on-chain' : ''}.</p>
      {detected && (
        <>
          <div className='btn-pair'><button className='btn' onClick={() => { openUrl('lightning:' + LIGHTNING_ADDRESS); onClose() }}>Open in your Lightning wallet</button></div>
          <p className='muted'>Or use another way:</p>
        </>
      )}
      <div className='section'>Lightning address</div>
      <CopyField value={LIGHTNING_ADDRESS} hint='Paste into any Lightning, ecash or web wallet.' />
      <div className='btn-pair'><button className='btn secondary' onClick={() => { openUrl(STRIKE_TIP_URL); onClose() }}>Show a QR code or pay in a browser</button></div>
      <p className='muted'>Scan it from another device, or pay on a computer.</p>
      {BTC_ONCHAIN_ADDRESS && (
        <>
          <div className='section'>On-chain Bitcoin</div>
          <CopyField value={BTC_ONCHAIN_ADDRESS} hint='Higher fees, so Lightning is cheaper for small tips.' />
        </>
      )}
      {!detected && (
        <>
          <div className='section'>No Lightning wallet yet?</div>
          {LIGHTNING_WALLETS.map((w) => (
            <button key={w.name} className='menu-item' onClick={() => openUrl(w.url)}>
              <span style={{ flex: 1 }}>{w.name}<br /><span style={{ fontSize: 14, color: 'var(--color-text-secondary)' }}>{w.desc}</span></span>
              <ArrowSquareOut size={20} />
            </button>
          ))}
          <p className='muted'>After installing one, come back here and tap Bitcoin again.</p>
        </>
      )}
      <div className='btn-pair'><button className='btn secondary' onClick={onClose}>Close</button></div>
    </Sheet>
  )
}

async function openDonation (setSheet) {
  let detected = false
  try { const r = await call('shell:canOpenURL', { url: 'lightning:test' }); detected = !!(r && r.can) } catch {}
  setSheet({ detected })
}

export default function AboutScreen ({ onBack, onTour }) {
  const [open, setOpen] = useState(null)
  const [sheet, setSheet] = useState(null)
  const [copied, setCopied] = useState(false)
  const [notes, setNotes] = useState(false)
  const [licenses, setLicenses] = useState(false)
  const toggle = (id) => setOpen((o) => (o === id ? null : id))
  const desktop = isDesktop()
  const share = async () => {
    if (desktop) { await copyText(REPO_URL); setCopied(true); setTimeout(() => setCopied(false), 2000); return }
    call('shell:share', { title: 'PearNote', text: 'PearNote - private notes on all your phones and computers. No account and no ads.\n\n' + REPO_URL }).catch(() => {})
  }
  return (
    <div className='app'>
      <div className='bar'>
        <button className='icon-btn' aria-label='Back' onClick={onBack}><ArrowLeft size={24} /></button>
        <h1>About</h1>
      </div>
      <div className='scroll'>
        <p style={{ fontWeight: 700, textAlign: 'center', marginBottom: 4 }}>PearNote</p>
        <p className='muted' style={{ marginTop: 0 }}>Private notes on all your phones and computers. No account and no ads.</p>
        <div className='btn-pair' style={{ marginBottom: 16 }}><button className='btn secondary' onClick={onTour}>Take the tour again</button><button className='btn secondary' onClick={() => setNotes(true)}>What's new</button></div>

        <Section id='how' title='How it works' open={open} toggle={toggle}>
          <p>PearNote keeps your notes on your own devices. There is no account and no data collection.</p>
          <p>When you link your other devices, or share a note with someone, the notes go straight between the devices, locked so only they can read them. If two devices cannot reach each other directly, the locked data can pass through a PeerLoom relay, which cannot read it and keeps nothing. A PeerLoom Seeder you set up can keep a locked copy for when your devices are off.</p>
          <div className='btn-pair'><button className='btn secondary' onClick={() => openUrl('https://pears.com/')}>Learn about peer-to-peer</button></div>
        </Section>

        {showDonations(window.__pearPlatform) && (
          <Section id='support' title='Support development' open={open} toggle={toggle}>
            <p>PearNote is free and open source. If it helps you, consider sending a little back.</p>
            <div className='btn-pair'>
              <button className='btn' onClick={() => openDonation(setSheet)}>Bitcoin</button>
              <button className='btn secondary' onClick={() => openUrl(BUYMEACOFFEE_URL)}>US dollars</button>
            </div>
          </Section>
        )}

        <Section id='btc' title='Learn about Bitcoin' open={open} toggle={toggle}>
          <p>New to Bitcoin? The Satoshi Nakamoto Institute has a free, short crash course on how it works and why it matters.</p>
          <div className='btn-pair'><button className='btn secondary' onClick={() => openUrl('https://nakamotoinstitute.org/crash-course/')}>Bitcoin crash course</button></div>
        </Section>

        <Section id='oss' title='Open source' open={open} toggle={toggle}>
          <p>PearNote is open source under the MIT license. Read the code, report a problem or help out.</p>
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => openUrl(REPO_URL)}>View on GitHub</button>
            <button className='btn secondary' onClick={() => setLicenses(true)}>Licenses</button>
          </div>
        </Section>

        <Section id='share' title='Share the app' open={open} toggle={toggle}>
          <p>Know someone who would like private notes? Tell them about PearNote.</p>
          <div className='btn-pair'><button className='btn secondary' data-haptic={desktop ? 'success' : undefined} onClick={share}>{desktop ? (copied ? 'Link copied' : 'Copy the link') : 'Share PearNote'}</button></div>
        </Section>

        <Section id='contact' title='Contact' open={open} toggle={toggle}>
          <p>Questions, ideas or something not working? Write to us.</p>
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => openUrl('mailto:peerloomllc@proton.me?subject=%5BPearNote%5D%20Feedback')}>Email us</button>
            <button className='btn secondary' onClick={() => openUrl(REPO_URL + '/issues')}>Report a problem</button>
          </div>
        </Section>

        <p className='muted' style={{ fontSize: 13, marginTop: 24 }}>Version {APP_VERSION}<br />© PeerLoom LLC</p>
      </div>
      {notes && <WhatsNew onClose={() => setNotes(false)} />}
      {licenses && <Licenses onClose={() => setLicenses(false)} />}
      {sheet && <DonationSheet detected={sheet.detected} onClose={() => setSheet(null)} />}
    </div>
  )
}
