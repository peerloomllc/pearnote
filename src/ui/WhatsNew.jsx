// What's new (../proposals/2026-12-22-whats-new.md in the suite folder): the
// notes since the last version this device saw, once after an update, and every
// version from About. whats-new.json is written by scripts/release.sh,
// whatsNew.js decides what to show.

import { Fragment, useEffect } from 'react'
import { Sheet } from './Devices.jsx'
import { ROUTE } from './screenshot.js'
import { firstRunDone } from './Onboarding.jsx'
import { whatsNew, boldParts } from './whatsNew.js'
import RELEASE_NOTES from '../../whats-new.json'

const APP_VERSION = process.env.APP_VERSION
const KEY = 'pearnote:whatsNewSeen'

// The sections to show after an update, or null.
export function readWhatsNew () {
  if (ROUTE) return null
  try {
    const seen = localStorage.getItem(KEY)
    const next = whatsNew(RELEASE_NOTES, { version: APP_VERSION, seen, used: firstRunDone() })
    if (!next.sections && next.seen) localStorage.setItem(KEY, next.seen)
    return next.sections
  } catch { return null }
}

function Sections ({ sections }) {
  return sections.map((s) => (
    <Fragment key={s.title}>
      <h3>{s.title}</h3>
      <ul>
        {s.items.map((item, i) => (
          <li key={i}>{boldParts(item).map((p, j) => (p.bold ? <b key={j}>{p.text}</b> : p.text))}</li>
        ))}
      </ul>
    </Fragment>
  ))
}

// Without sections: every version, for About.
export default function WhatsNew ({ sections, onClose }) {
  // Seen once it is on screen.
  useEffect(() => {
    try { localStorage.setItem(KEY, APP_VERSION) } catch {}
    const onKey = (e) => { if (e.key === 'Escape') { e.stopPropagation(); onClose() } }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  return (
    <Sheet title={"What's new in PearNote"} onClose={onClose}>
      <div className='notes-list'>
        {sections
          ? <Sections sections={sections} />
          : RELEASE_NOTES.map((e) => <Fragment key={e.version}><h2>{e.version}</h2><Sections sections={e.sections} /></Fragment>)}
      </div>
      <div className='btn-pair'><button className='btn' onClick={onClose}>OK</button></div>
    </Sheet>
  )
}
