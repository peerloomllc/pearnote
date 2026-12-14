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
      {!s.portable && (
        <button className='menu-item' aria-pressed={s.startAtLogin} disabled={!s.keepOnline} style={s.keepOnline ? null : { opacity: 0.5 }} onClick={() => set({ startAtLogin: !s.startAtLogin })}>
          <span style={{ flex: 1 }}>Start when the computer starts</span>
          {s.startAtLogin && <Check size={20} />}
        </button>
      )}
      <p style={muted}>PearNote then stays in the tray, so your other devices can get your latest notes from this computer.</p>
      {s.portable && <p style={muted}>This is a portable copy. It keeps everything in the PearNote Data folder beside it.</p>}
      <DataFolder />
    </>
  )
}

const muted = { textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 15 }
const mb = (bytes) => bytes < 1048576 ? 'under 1 MB' : Math.round(bytes / 1048576) + ' MB'

// Where an installed Windows copy keeps its data, and moving it to a folder
// you pick, on a restart (desktop/data-folder.js, from PearOffice).
function DataFolder () {
  const [info, setInfo] = useState(null)
  const [picked, setPicked] = useState(null) // { path, size } or { toDefault: true, path }
  const [problem, setProblem] = useState(null)
  const [moving, setMoving] = useState(false)
  useEffect(() => { call('shell:dataFolder').then(setInfo).catch(() => {}) }, [])
  if (!info || !info.available) return null
  const pick = async () => {
    setProblem(null)
    try {
      const r = await call('shell:dataFolderPick')
      if (r.error) setProblem(r.error)
      else if (!r.canceled) setPicked(r)
    } catch (e) { setProblem(e.message) }
  }
  const move = async () => {
    setMoving(true)
    try {
      const r = await call('shell:dataFolderMove', picked.toDefault ? { toDefault: true } : { path: picked.path })
      if (r.error) { setProblem(r.error); setMoving(false) }
    } catch (e) { setProblem(e.message); setMoving(false) }
  }
  return (
    <div className='data-folder'>
      <div className='section'>Data folder</div>
      <p style={muted}>Your notes and settings are in<br /><span className='path'>{info.path}</span></p>
      {info.moveError && <p style={muted}>The last move did not work, so nothing changed: {info.moveError}</p>}
      {info.moved && !info.moveError && <p style={muted}>Moved here. The old folder was removed.</p>}
      {problem && <p style={{ ...muted, color: 'var(--color-error)' }}>{problem}</p>}
      {picked
        ? (
          <>
            <p style={muted}>PearNote will copy {mb(info.size)} to <span className='path'>{picked.path}</span>, check it, remove the old folder and restart.</p>
            <div className='btn-pair'>
              <button className='btn secondary' onClick={() => setPicked(null)} disabled={moving}>Cancel</button>
              <button className='btn' onClick={move} disabled={moving}>{moving ? 'Restarting...' : 'Move and restart'}</button>
            </div>
          </>
          )
        : (
          <div className='btn-pair'>
            {!info.isDefault && <button className='btn secondary' onClick={() => setPicked({ toDefault: true, path: info.defaultPath })}>Use the default folder</button>}
            <button className='btn' onClick={pick}>Change folder</button>
          </div>
          )}
    </div>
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
