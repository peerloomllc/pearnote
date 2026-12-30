// Your devices (wire protocol §7): the devices linked to this notebook, a QR
// to link another one, the scanner for linking this one, and the recovery
// phrase. The pair link carries the recovery phrase's identity, so it is only
// for the person's own devices, as a QR or copied and pasted.

import { useCallback, useEffect, useRef, useState } from 'react'
import QRCode from 'qrcode'
import jsQR from 'jsqr'
import { ArrowLeft, X, DeviceMobile, QrCode, Camera, Key, Trash, PencilSimple, Copy, Check } from '@phosphor-icons/react'
import { call, on } from './ipc.js'
import { phraseShown, markPhraseShown } from './phraseNudge.js'
import { useBackClose } from './backStack.js'
import { isDesktop } from './Desktop.jsx'
import { tryTo } from './Failed.jsx'

export async function copyText (value) {
  try { await navigator.clipboard.writeText(value) } catch {
    const t = document.createElement('textarea'); t.value = value; document.body.appendChild(t); t.select()
    try { document.execCommand('copy') } catch {}
    t.remove()
  }
}

export function QrImage ({ text, size = 220 }) {
  const [url, setUrl] = useState(null)
  useEffect(() => {
    let alive = true
    QRCode.toString(text || '', { type: 'svg', margin: 1, errorCorrectionLevel: 'M' })
      .then((svg) => { if (alive) setUrl('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)) }).catch(() => {})
    return () => { alive = false }
  }, [text])
  return (
    <div style={{ width: size, height: size, background: '#fff', borderRadius: 12, padding: 10, boxSizing: 'content-box', margin: '8px auto' }}>
      {url ? <img src={url} width={size} height={size} alt='Link code' /> : null}
    </div>
  )
}

// Full-screen camera, read on the device with jsQR. Nothing is recorded.
export function Scanner ({ onClose, onDecode }) {
  const videoRef = useRef(null)
  const [error, setError] = useState(null)
  useEffect(() => {
    let stream = null
    let raf = null
    let cancelled = false
    const canvas = document.createElement('canvas')
    const g = canvas.getContext('2d', { willReadFrequently: true })
    const stop = () => { cancelled = true; if (raf) cancelAnimationFrame(raf); if (stream) stream.getTracks().forEach((t) => t.stop()) }
    const denied = 'PearNote needs the camera to scan. You can allow it in the phone settings, or paste the link instead.'
    ;(async () => {
      try {
        const allow = await call('shell:camera:allow').catch(() => ({ granted: false }))
        if (!allow.granted) throw new Error(denied)
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('The camera is not available here. Paste the link instead.')
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } })
        if (cancelled) { stream.getTracks().forEach((t) => t.stop()); return }
        const v = videoRef.current
        v.srcObject = stream
        await v.play()
        const tick = () => {
          if (cancelled) return
          if (v.readyState >= 2 && v.videoWidth) {
            canvas.width = v.videoWidth
            canvas.height = v.videoHeight
            g.drawImage(v, 0, 0, canvas.width, canvas.height)
            let img = null
            try { img = g.getImageData(0, 0, canvas.width, canvas.height) } catch {}
            const found = img && jsQR(img.data, img.width, img.height, { inversionAttempts: 'dontInvert' })
            if (found?.data) { stop(); onDecode(found.data); return }
          }
          raf = requestAnimationFrame(tick)
        }
        tick()
      } catch (e) {
        setError(e?.name === 'NotAllowedError' ? denied : (e?.message || 'Could not open the camera. Paste the link instead.'))
      }
    })()
    return stop
  }, [])
  useBackClose(onClose)
  return (
    <div role='dialog' aria-label='Scan the code' style={{ position: 'fixed', inset: 0, zIndex: 130, background: '#000' }}>
      <video ref={videoRef} muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      <div aria-hidden='true' style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <div style={{ width: 250, height: 250, border: '4px solid var(--color-primary)', borderRadius: 14 }} />
      </div>
      <button onClick={onClose} aria-label='Close the scanner' style={{ position: 'absolute', top: 'calc(var(--pear-safe-top) + 16px)', right: 16, width: 56, height: 56, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.6)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center' }}><X size={30} /></button>
      <p style={{ position: 'absolute', bottom: 0, left: 0, right: 0, margin: 0, textAlign: 'center', color: '#fff', fontSize: 18, padding: '32px 20px calc(var(--pear-safe-bottom) + 32px)', background: 'linear-gradient(transparent, rgba(0,0,0,0.8))' }}>
        {error || 'Point the camera at the code on your other device'}
      </p>
    </div>
  )
}

export function Sheet ({ title, onClose, children, center = false }) {
  useBackClose(onClose)
  return (
    <div className={'scrim' + (center ? ' center' : '')} onClick={onClose}>
      <div className='sheet' role='dialog' aria-label={title} onClick={(e) => e.stopPropagation()}>
        {title && <h2>{title}</h2>}
        {children}
      </div>
    </div>
  )
}

// Asks before a link does anything. Cancel, Back and a tap outside all leave
// things as they were.
export function Ask ({ title, text, yes, onYes, onClose }) {
  return (
    <Sheet title={title} center onClose={onClose}>
      <p style={{ textAlign: 'center', margin: '0 0 12px' }}>{text}</p>
      <div className='btn-pair'>
        <button className='btn secondary' onClick={onClose}>Cancel</button>
        <button className='btn' data-haptic='success' onClick={onYes}>{yes}</button>
      </div>
    </Sheet>
  )
}

// The device with the notes shows this. Closes by itself once another device
// links (`count` is the number of other devices).
function ShowCode ({ onClose, count }) {
  const [link, setLink] = useState(null)
  const [error, setError] = useState(null)
  const [closed, setClosed] = useState(false) // LinkConfirm.jsx said why
  const [copied, setCopied] = useState(false)
  const start = useRef(count)
  const copy = async () => { await copyText(link); setCopied(true); setTimeout(() => setCopied(false), 2000) }
  const make = () => { setClosed(false); setLink(null); call('device:startPairing').then((r) => { if (r.cancelled) onClose(false); else setLink(r.url) }).catch((e) => setError(e.message)) }
  useEffect(() => {
    make()
    const off = on('pairingFailed', () => setClosed(true))
    return () => { off(); call('device:cancelPairing').catch(() => {}) }
  }, [])
  useEffect(() => { if (count > start.current) onClose(true) }, [count])
  if (closed) {
    return (
      <Sheet title='Link another device' onClose={() => onClose(false)}>
        <p className='muted tight'>The code is closed.</p>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={() => onClose(false)}>Close</button>
          <button className='btn' onClick={make}>New code</button>
        </div>
      </Sheet>
    )
  }
  return (
    <Sheet title='Link another device' onClose={() => onClose(false)}>
      <p className='muted tight'>On the other device, open PearNote, tap Your devices, then Link this one and scan this code, or copy the link and paste it there. Both then show a number to compare. The code works for 10 minutes.</p>
      {link && <QrImage text={link} />}
      {!link && !error && <p className='muted tight'>Making a code...</p>}
      {error && <p className='muted tight error'>{error}</p>}
      <p className='muted tight'>The code hands over your notes and your recovery phrase. Only use it with your own device.</p>
      <div className='btn-pair'>
        <button className='btn secondary' onClick={() => onClose(false)}>Close</button>
        <button className='btn' data-haptic='success' disabled={!link} onClick={copy}>{copied ? <Check size={20} weight='bold' /> : <Copy size={20} />}{copied ? 'Copied' : 'Copy link'}</button>
      </div>
    </Sheet>
  )
}

// Why this device cannot join another one (`why` of notebook:toBring).
const CANNOT_LINK = {
  shared: (device, has) => ['This ' + device + ' has a shared note', '"' + (has.shared || 'Untitled') + '" is shared with someone. Tap "Link another" here and scan the code with your other device. Or open the note, leave it or stop sharing it, then try again.'],
  linked: (device) => ['This ' + device + ' is already linked', 'Tap "Link another" here and scan the code with your new device. If you no longer use the other device, remove it here first, then try again.'],
  pending: (device) => ['Not done yet', 'This ' + device + ' is still adding its notes to your other device. Keep PearNote open on both.'],
  old: (device) => ['This ' + device + ' cannot be linked', 'Its notes are from a notebook it is not part of any more. Export them first, then clear PearNote\'s data.'],
}

// The new device reads the code (or a pasted link), asks and links.
export function LinkThis ({ onClose, onLinked }) {
  const [scan, setScan] = useState(false)
  const [asking, setAsking] = useState(null) // the link read
  const [has, setHas] = useState(null) // what this device would take along
  const [trash, setTrash] = useState(null) // { go }: this deletes the trash, ask
  const [words, setWords] = useState(null)
  const [text, setText] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const device = isDesktop() ? 'computer' : 'phone'
  useEffect(() => { call('notebook:toBring').then(setHas).catch(() => {}) }, [])
  // Counted again, so the question says what goes along now.
  const ask = (url) => {
    setError(null)
    call('notebook:toBring').then((r) => { setHas(r); setAsking(url) }).catch((e) => setError(e.message))
  }
  const link = async (url, dropTrash = false) => {
    setAsking(null)
    setTrash(null)
    if (has?.why === 'trash' && !dropTrash) return setTrash({ go: () => link(url, true) })
    setBusy(true)
    setError(null)
    try { if (!(await call('device:consumePairLink', { url, bring: true, dropTrash }))?.cancelled) onLinked() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  const restore = async (dropTrash = false) => {
    setTrash(null)
    setBusy(true)
    setError(null)
    try {
      const r = await call('device:restore', { words, dropTrash })
      if (r.trash) setTrash({ go: () => restore(true) })
      else { markPhraseShown(); onLinked() }
    } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  if (scan) return <Scanner onClose={() => setScan(false)} onDecode={(url) => { setScan(false); ask(url) }} />
  if (words === null && has?.why && has.why !== 'trash') {
    const [title, text] = CANNOT_LINK[has.why](device, has)
    return (
      <Sheet title={title} center onClose={onClose}>
        <p style={{ textAlign: 'center', margin: '0 0 12px' }}>{text}</p>
        <div className='btn-pair'><button className='btn' onClick={onClose}>OK</button></div>
      </Sheet>
    )
  }
  const along = !has || has.why ? '' : has.notes ? 'Its ' + (has.notes === 1 ? 'note' : has.notes + ' notes') : has.trash ? 'The notes in its Trash' : ''
  if (asking) return <Ask title={'Link this ' + device + ' to another device?'} text={along ? along + ' will be added to your other device, and the other device\'s notes will appear here. Only go on if you made this link yourself on your own device.' : 'Only continue if you made this link yourself on your own device. The two will then share everything in PearNote.'} yes='Link' onYes={() => link(asking)} onClose={() => setAsking(null)} />
  if (trash) return <Ask title='Delete the notes in the Trash?' text="This device still has notes in its Trash. If you go on, they are removed and can't be restored. To keep any, tap Cancel and restore them first." yes='Delete and go on' onYes={trash.go} onClose={() => setTrash(null)} />
  if (words !== null) {
    return (
      <Sheet title='Use your 12 words' onClose={busy ? () => {} : onClose}>
        <p className='muted tight'>Type your recovery phrase. One of your other devices will ask whether to allow this one: open PearNote there and tap Allow. If none is online, PearNote looks for your notes on your seeder.</p>
        {busy
          ? <p className='muted tight'>Waiting for your other device or your seeder...</p>
          : (
            <>
              <textarea className='search' value={words} onChange={(e) => setWords(e.target.value)} placeholder='word word word ...' rows={4} autoCapitalize='none' autoCorrect='off' spellCheck={false} style={{ width: '100%', resize: 'none', boxSizing: 'border-box' }} />
              <div className='btn-pair'>
                <button className='btn secondary' onClick={() => setWords(null)}>Back</button>
                <button className='btn' data-haptic='success' disabled={words.trim().split(/\s+/).length < 12} onClick={() => restore()}>Restore</button>
              </div>
            </>
            )}
        {error && <p className='muted tight error' style={{ marginTop: 12 }}>{error}</p>}
      </Sheet>
    )
  }
  return (
    <Sheet title='Link this device' onClose={busy ? () => {} : onClose}>
      <p className='muted tight'>Your notes from the other device will appear here{along ? ', and the notes on this ' + device + ' are added to them' : ''}. Changes go both ways.</p>
      {busy
        ? <p className='muted tight'>Linking. Keep PearNote open on both devices...</p>
        : (
          <>
            <div className='btn-pair'><button className='btn' onClick={() => setScan(true)}><Camera size={20} /> Scan the code</button></div>
            <textarea className='search' value={text} onChange={(e) => setText(e.target.value)} placeholder='Or paste the link here' rows={3} style={{ width: '100%', marginTop: 12, resize: 'none', boxSizing: 'border-box' }} />
            <div className='btn-pair'>
              <button className='btn secondary' onClick={onClose}>Cancel</button>
              <button className='btn' data-haptic='success' disabled={!text.trim()} onClick={() => ask(text.trim())}>Link</button>
            </div>
            <button className='menu-item' style={{ marginTop: 12, justifyContent: 'center' }} onClick={() => { setError(null); setWords('') }}><Key size={22} /> Use my 12 words instead</button>
          </>
          )}
      {error && <p className='muted tight error' style={{ marginTop: 12 }}>{error}</p>}
    </Sheet>
  )
}

function RemoveDevice ({ device, onClose, onRemoved }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const remove = async () => {
    setBusy(true)
    setError(null)
    try { await call('device:remove', { writerKey: device.writerKey }); onRemoved() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <Sheet title='Remove this device?' onClose={busy ? () => {} : onClose}>
      <p className='muted tight'>It stops getting your notes. Your notebook moves to new keys that only your other devices get. Notes already on it stay there.</p>
      {busy && <p className='muted tight'>Removing...</p>}
      {error && <p className='muted tight error'>{error}</p>}
      <div className='btn-pair'>
        <button className='btn secondary' disabled={busy} onClick={onClose}>Keep</button>
        <button className='btn danger' data-haptic='warn' disabled={busy} onClick={remove}>Remove</button>
      </div>
    </Sheet>
  )
}

// The shell asks for the phone's unlock (Touch ID on a Mac that has it) and shows the
// words in a window of its own; the page never gets them.
function Phrase ({ onClose }) {
  const show = () => tryTo(async () => { if ((await call('shell:phrase')).cancelled) return; markPhraseShown(); onClose() })
  return (
    <Sheet title='Recovery phrase' onClose={onClose}>
      <p className='muted tight'>These 12 words are who you are in PearNote. Write them down and keep them somewhere safe. Anyone with them can read your notes.</p>
      <p className='muted tight'>If you lose this device, the words get your notes back from another linked device, which has to allow it, or from your seeder if you added one. Export your notes to keep your own copy too.</p>
      <div className='btn-pair'>
        <button className='btn secondary' onClick={onClose}>Close</button>
        <button className='btn' onClick={show}>Show the words</button>
      </div>
    </Sheet>
  )
}

// Names this device after its model once, so the others see a name and not
// "Linked device" (as in PearCare). Run at start; does nothing once named.
export async function nameSelfOnce () {
  const list = await call('device:list').catch(() => null)
  const me = Array.isArray(list) ? list.find((d) => d.self) : null
  if (!me || me.nickname) return
  const r = await call('shell:deviceModel').catch(() => null)
  if (r && r.model) await call('device:setNickname', { nickname: r.model }).catch(() => {})
}

export default function DevicesScreen ({ onBack, onLinked }) {
  const [list, setList] = useState(null)
  const [error, setError] = useState(null)
  const [sheet, setSheet] = useState(null)
  const [notice, setNotice] = useState(null)
  const [renaming, setRenaming] = useState(null)
  const rename = async () => {
    const name = (renaming || '').trim()
    if (name) await call('device:setNickname', { nickname: name }).catch(() => {})
    setRenaming(null)
    load()
  }
  const load = useCallback(() => call('device:list').then((l) => { setList(l); setError(null) }).catch((e) => setError(e.message)), [])
  useEffect(() => { load(); nameSelfOnce().then(load); return on('devices:changed', load) }, [load])
  useEffect(() => { if (sheet !== 'show') return undefined; const t = setInterval(load, 3000); return () => clearInterval(t) }, [sheet, load])
  return (
    <div className='app'>
      <div className='bar'>
        <button className='icon-btn' aria-label='Back' onClick={onBack}><ArrowLeft size={24} /></button>
        <h1>Your devices</h1>
      </div>
      <div className='scroll'>
        {notice && <button className='notice' onClick={() => setNotice(null)}>{notice}</button>}
        {error && <p className='empty'>Could not load your devices. {error}</p>}
        {list && list.length <= 1 && <p className='muted tight'>Only this device has your notes. Link another phone or computer to have them on both.</p>}
        {list && list.length > 1 && list.map((d) => (
          <div key={d.writerKey} className='card' style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <DeviceMobile size={24} />
            {d.self && renaming !== null
              ? <input className='field' autoFocus aria-label='Name this device' value={renaming} maxLength={40} onChange={(e) => setRenaming(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') rename() }} onBlur={rename} style={{ flex: 1 }} />
              : <div className='card-title' style={{ margin: 0, flex: 1 }}>{d.nickname || (d.self ? 'This device' : 'Linked device')}{d.self && d.nickname ? ' (this one)' : ''}</div>}
            {d.self && renaming === null && <button className='icon-btn' aria-label='Rename this device' onClick={() => setRenaming(d.nickname || '')}><PencilSimple size={22} /></button>}
            {!d.self && <button className='icon-btn' aria-label='Remove device' onClick={() => setSheet({ remove: d })}><Trash size={22} /></button>}
          </div>
        ))}
        <div className='btn-pair'>
          <button className='btn' onClick={() => setSheet('show')}><QrCode size={20} /> Link another</button>
          <button className='btn secondary' onClick={() => setSheet('scan')}><Camera size={20} /> Link this one</button>
        </div>
        <button className='menu-item' style={{ marginTop: 16 }} onClick={() => setSheet('phrase')}><Key size={22} /> Recovery phrase{!phraseShown() && <span className='nudge-dot' aria-label='Write down your recovery phrase' />}</button>
      </div>
      {sheet === 'show' && <ShowCode count={list ? list.filter((d) => !d.self).length : 0} onClose={(linked) => { setSheet(null); if (linked) setNotice('Linked. Your notes are now on both devices.'); load() }} />}
      {sheet === 'scan' && <LinkThis onClose={() => setSheet(null)} onLinked={() => { setSheet(null); onLinked() }} />}
      {sheet === 'phrase' && <Phrase onClose={() => setSheet(null)} />}
      {sheet?.remove && <RemoveDevice device={sheet.remove} onClose={() => setSheet(null)} onRemoved={() => { setSheet(null); setNotice('Removed. Your notebook now opens only on the devices you kept.'); load() }} />}
    </div>
  )
}
