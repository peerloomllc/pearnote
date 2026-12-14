// Desktop-only parts (desktop/main.js answers these calls): the This computer
// settings and the update bar. Phones never show them.

import { useEffect, useState } from 'react'
import { Check } from '@phosphor-icons/react'
import { call, on } from './ipc.js'

export const isDesktop = () => typeof window !== 'undefined' && window.__pearPlatform === 'desktop'

export function ThisComputer () {
  const [s, setS] = useState(null)
  useEffect(() => { call('shell:desktopSettings').then(setS).catch(() => {}) }, [])
  const set = async (patch) => setS(await call('shell:setDesktopSettings', patch))
  if (!s) return null
  return (
    <>
      <button className='menu-item' aria-pressed={s.keepOnline} onClick={() => set({ keepOnline: !s.keepOnline })}>
        <span style={{ flex: 1 }}>Keep syncing when the window is closed</span>
        {s.keepOnline && <Check size={20} />}
      </button>
      <button className='menu-item' aria-pressed={s.startAtLogin} disabled={!s.keepOnline} style={s.keepOnline ? null : { opacity: 0.5 }} onClick={() => set({ startAtLogin: !s.startAtLogin })}>
        <span style={{ flex: 1 }}>Start when the computer starts</span>
        {s.startAtLogin && <Check size={20} />}
      </button>
      <p style={{ textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 15 }}>PearNote then stays in the tray, so your other devices can get your latest notes from this computer.</p>
    </>
  )
}

// "PearNote 0.2.0 is out" with Update now. Checked by the desktop shell a
// minute after start, then hourly.
export function UpdateBar () {
  const [r, setR] = useState(null)
  useEffect(() => {
    if (!isDesktop()) return
    const load = () => call('shell:update').then(setR).catch(() => {})
    load()
    const t = setInterval(load, r?.apply?.status === 'running' ? 2000 : 10 * 60 * 1000)
    const off = on('app:updateChanged', load)
    return () => { clearInterval(t); off() }
  }, [r?.apply?.status])
  const u = r?.update
  if (!u || !u.available) return null
  const st = r.apply?.status
  const open = (url) => url && call('shell:openUrl', { url }).catch(() => {})
  let body
  if (st === 'running') body = 'Downloading PearNote ' + u.latest + '...'
  else if (st === 'restarting') body = 'Installing PearNote ' + u.latest + '. It will restart by itself.'
  else if (st === 'needs-manual' || st === 'error') body = <>PearNote cannot update itself here. <button className='link-button' onClick={() => open(r.apply.htmlUrl || u.htmlUrl)}>Download it</button></>
  else body = <>PearNote {u.latest} is out. {u.htmlUrl && <button className='link-button' onClick={() => open(u.htmlUrl)}>See what changed</button>} <button className='link-button' onClick={async () => { try { setR({ ...r, apply: await call('shell:updateApply') }) } catch {} }}>Update now</button></>
  return <div className='notice' role='status'>{body}</div>
}
