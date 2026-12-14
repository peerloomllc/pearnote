// Sharing one note (wire protocol §9): the note's Share sheet (share it,
// make an invite link, who is in it) and Open a shared note (paste or scan a
// link, then wait to be let in).

import { useEffect, useState } from 'react'
import { Camera } from '@phosphor-icons/react'
import { call, on } from './ipc.js'
import { QrImage, Scanner, Sheet } from './Devices.jsx'
import { isDesktop } from './Desktop.jsx'

const p = { textAlign: 'center', margin: '0 0 12px' }
const ROLE = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' }

function Members ({ id }) {
  const [list, setList] = useState(null)
  useEffect(() => {
    const load = () => call('note:members', { id }).then(setList).catch(() => {})
    load()
    return on('group:updated', load)
  }, [id])
  if (!list) return null
  const iOwn = list.some((m) => m.you && m.role === 'owner')
  const who = (m) => m.you ? 'You' : m.role === 'owner' ? 'Shared it with you' : iOwn ? 'Someone you invited' : 'Someone else'
  return (
    <>
      <div className='section'>People</div>
      {list.map((m) => (
        <div key={m.identity} className='card' style={{ display: 'flex', gap: 12 }}>
          <div className='card-title' style={{ margin: 0, flex: 1 }}>{who(m)}</div>
          <div style={{ color: 'var(--color-text-secondary)' }}>{ROLE[m.role]}</div>
        </div>
      ))}
    </>
  )
}

export function ShareSheet ({ id, shared, onClose, onShared }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const [invite, setInvite] = useState(null)
  const [copied, setCopied] = useState(false)
  const run = async (fn) => { setBusy(true); setError(null); try { await fn() } catch (e) { setError(e.message) } finally { setBusy(false) } }
  const share = () => run(async () => { await call('note:share', { id }); onShared() })
  const makeLink = (role) => run(async () => { setCopied(false); setInvite(await call('note:invite', { id, role })) })
  const send = async () => {
    if (isDesktop()) { await navigator.clipboard.writeText(invite.webUrl).then(() => setCopied(true)).catch(() => setError('Could not copy the link.')); return }
    await call('shell:share', { text: invite.webUrl, title: 'A note in PearNote' }).catch(() => {})
  }

  let body
  if (!shared) {
    body = (
      <>
        <p style={p}>Sharing gives this note keys of its own, so the people you invite can open this note and nothing else in your notebook.</p>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={onClose}>Cancel</button>
          <button className='btn' disabled={busy} onClick={share}>{busy ? 'Sharing...' : 'Share this note'}</button>
        </div>
      </>
    )
  } else if (invite) {
    body = (
      <>
        <p style={p}>{invite.role === 'editor' ? 'Whoever opens this link can edit the note.' : 'Whoever opens this link can read the note.'} It works once, for 24 hours.</p>
        <QrImage text={invite.url} />
        <p style={{ ...p, fontSize: 13, wordBreak: 'break-all', userSelect: 'all', color: 'var(--color-text-secondary)' }}>{invite.webUrl}</p>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={() => setInvite(null)}>Done</button>
          <button className='btn' onClick={send}>{isDesktop() ? (copied ? 'Copied' : 'Copy link') : 'Send link'}</button>
        </div>
      </>
    )
  } else {
    body = (
      <>
        {shared === 'owner' && (
          <>
            <p style={p}>Invite someone with a link they open in PearNote.</p>
            <div className='btn-pair'>
              <button className='btn secondary' disabled={busy} onClick={() => makeLink('viewer')}>Can view</button>
              <button className='btn' disabled={busy} onClick={() => makeLink('editor')}>Can edit</button>
            </div>
          </>
        )}
        <Members id={id} />
      </>
    )
  }
  return (
    <Sheet title='Share' onClose={onClose}>
      {body}
      {error && <p style={{ ...p, color: 'var(--color-error)' }}>{error}</p>}
    </Sheet>
  )
}

// Open a shared note from a link: paste it or scan its code, then wait for
// someone in the note to let this device in.
export function JoinSheet ({ onClose, onJoined }) {
  const [text, setText] = useState('')
  const [scan, setScan] = useState(false)
  const [waiting, setWaiting] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => on('note:joined', (d) => { if (d && d.id) onJoined(d.id) }), [])
  useEffect(() => on('join:progress', (d) => { if (d && d.reason) setError(d.reason) }), [])
  const join = async (url) => {
    setError(null)
    try { setWaiting(await call('note:join', { url })) } catch (e) { setError(e.message) }
  }
  const cancel = async () => { if (waiting) await call('note:cancelJoin', { baseId: waiting.baseId }).catch(() => {}); onClose() }
  if (scan) return <Scanner onClose={() => setScan(false)} onDecode={(t) => { setScan(false); join(t) }} />
  return (
    <Sheet title='Open a shared note' onClose={onClose}>
      {waiting
        ? <p style={p}>Waiting for someone in the note to let you in. They need PearNote open. You can close this; it keeps trying.</p>
        : (
          <>
            <div className='btn-pair'><button className='btn' onClick={() => setScan(true)}><Camera size={20} /> Scan the code</button></div>
            <textarea className='search' value={text} onChange={(e) => setText(e.target.value)} placeholder='Or paste the link here' rows={3} style={{ width: '100%', marginTop: 12, resize: 'none', boxSizing: 'border-box' }} />
          </>
          )}
      {error && <p style={{ ...p, color: 'var(--color-error)' }}>{error}</p>}
      <div className='btn-pair'>
        <button className='btn secondary' onClick={waiting ? onClose : cancel}>{waiting ? 'Close' : 'Cancel'}</button>
        {waiting
          ? <button className='btn danger' data-haptic='warn' onClick={cancel}>Stop trying</button>
          : <button className='btn' disabled={!text.trim()} onClick={() => join(text.trim())}>Open</button>}
      </div>
    </Sheet>
  )
}
