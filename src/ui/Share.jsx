// Sharing one note (wire protocol §9): the note's Share sheet (share it,
// make an invite link, who is in it) and Open a shared note (paste or scan a
// link, then wait to be let in).

import { useEffect, useState } from 'react'
import { Camera } from '@phosphor-icons/react'
import { call, on } from './ipc.js'
import { Ask, QrImage, Scanner, Sheet } from './Devices.jsx'
import { MemberAvatar } from './Avatar.jsx'
import { isDesktop } from './Desktop.jsx'

const p = { textAlign: 'center', margin: '0 0 12px' }
const ROLE = { owner: 'Owner', editor: 'Can edit', viewer: 'Can view' }

// The people in the note. The owner can tap someone to change what they
// can do or take them out (the note moves to new keys they do not get).
function Members ({ id, run, busy }) {
  const [list, setList] = useState(null)
  const [pick, setPick] = useState(null)
  const [confirm, setConfirm] = useState(false)
  useEffect(() => {
    const load = () => call('note:members', { id }).then(setList).catch(() => {})
    load()
    return on('group:updated', load)
  }, [id])
  if (!list) return null
  const iOwn = list.some((m) => m.you && m.role === 'owner')
  const who = (m) => m.you ? (m.name ? m.name + ' (you)' : 'You') : m.name || (m.role === 'owner' ? 'Shared it with you' : iOwn ? 'Someone you invited' : 'Someone else')
  const act = (method, args) => run(async () => { await call(method, { id, ...args }); setPick(null); setConfirm(false); setList(await call('note:members', { id })) })
  return (
    <>
      <div className='section'>People</div>
      {list.map((m) => {
        const open = pick === m.identity
        const canPick = iOwn && m.role !== 'owner'
        return (
          <div key={m.identity} className='card'>
            <button className='row' disabled={!canPick} onClick={() => { setPick(open ? null : m.identity); setConfirm(false) }} style={{ display: 'flex', alignItems: 'center', gap: 12, width: '100%', background: 'none', border: 0, padding: 0, color: 'inherit', font: 'inherit', textAlign: 'left' }}>
              <MemberAvatar noteId={id} member={m} size={36} />
              <span className='card-title' style={{ margin: 0, flex: 1 }}>{who(m)}</span>
              <span style={{ color: 'var(--color-text-secondary)' }}>{ROLE[m.role]}</span>
            </button>
            {open && !confirm && (
              <>
                <div className='btn-pair'>
                  <button className={'btn' + (m.role === 'viewer' ? '' : ' secondary')} disabled={busy} onClick={() => act('note:setRole', { identity: m.identity, role: 'viewer' })}>Can view</button>
                  <button className={'btn' + (m.role === 'editor' ? '' : ' secondary')} disabled={busy} onClick={() => act('note:setRole', { identity: m.identity, role: 'editor' })}>Can edit</button>
                </div>
                <div className='btn-pair'><button className='btn danger' data-haptic='warn' disabled={busy} onClick={() => setConfirm(true)}>Remove from this note</button></div>
              </>
            )}
            {open && confirm && (
              <>
                <p style={{ ...p, marginTop: 12 }}>They keep the copy they have but get nothing new.</p>
                <div className='btn-pair'>
                  <button className='btn secondary' onClick={() => setConfirm(false)}>Cancel</button>
                  <button className='btn danger' data-haptic='warn' disabled={busy} onClick={() => act('note:removeMember', { identity: m.identity })}>{busy ? 'Removing...' : 'Remove'}</button>
                </div>
              </>
            )}
          </div>
        )
      })}
    </>
  )
}

// The owner's links nobody has used yet, and a way to end them.
function OpenLinks ({ id, run, busy }) {
  const [count, setCount] = useState(0)
  const [confirm, setConfirm] = useState(false)
  const load = () => call('note:openInvites', { id }).then((l) => setCount(l.length)).catch(() => {})
  useEffect(() => { load(); return on('group:updated', load) }, [id])
  if (!count) return null
  return (
    <>
      <p style={{ ...p, marginTop: 16 }}>{confirm ? 'Nobody can use the open ' + (count === 1 ? 'link' : 'links') + ' any more. Everyone in the note stays in it.' : count === 1 ? '1 link is still open.' : count + ' links are still open.'}</p>
      {confirm
        ? (
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => setConfirm(false)}>Keep open</button>
            <button className='btn danger' data-haptic='warn' disabled={busy} onClick={() => run(async () => { await call('note:cancelInvites', { id }); setConfirm(false); await load() })}>{busy ? 'Cancelling...' : 'Cancel ' + (count === 1 ? 'link' : 'links')}</button>
          </div>
          )
        : <div className='btn-pair'><button className='btn secondary' disabled={busy} onClick={() => setConfirm(true)}>Cancel open {count === 1 ? 'link' : 'links'}</button></div>}
    </>
  )
}

// Stop sharing (owner), leave (anyone else) or drop a note you were removed
// from. Each asks once before it happens.
function Ending ({ id, shared, alone, run, busy, onLeft }) {
  const [confirm, setConfirm] = useState(false)
  if (shared === 'owner' && alone) return null
  const text = {
    owner: ['Stop sharing', 'Everyone else loses access. They keep the copy they have but get nothing new.', 'note:stopSharing'],
    editor: ['Leave this note', 'It goes from all your devices. You need a new invite to come back.', 'note:leave'],
    viewer: ['Leave this note', 'It goes from all your devices. You need a new invite to come back.', 'note:leave'],
    removed: ['Remove from my notes', 'Your copy goes from all your devices.', 'note:leave']
  }[shared]
  if (!text) return null
  const [label, warn, method] = text
  const go = () => run(async () => { await call(method, { id }); setConfirm(false); if (method === 'note:leave') onLeft() })
  return confirm
    ? (
      <>
        <p style={{ ...p, marginTop: 16 }}>{warn}</p>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={() => setConfirm(false)}>Cancel</button>
          <button className='btn danger' data-haptic='warn' disabled={busy} onClick={go}>{label}</button>
        </div>
      </>
      )
    : <div className='btn-pair' style={{ marginTop: 16 }}><button className='btn danger' data-haptic='warn' onClick={() => setConfirm(true)}>{label}</button></div>
}

export function ShareSheet ({ id, shared, alone, onClose, onShared, onLeft }) {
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
          <button className='btn' data-haptic='success' disabled={busy} onClick={share}>{busy ? 'Sharing...' : 'Share this note'}</button>
        </div>
      </>
    )
  } else if (invite) {
    body = (
      <>
        <p style={p}>{invite.role === 'editor' ? 'Whoever opens this link can edit the note.' : 'Whoever opens this link can read the note.'} It works once, for 24 hours. Keep PearNote open so it can let them in.</p>
        <QrImage text={invite.url} />
        <p style={{ ...p, fontSize: 13, wordBreak: 'break-all', userSelect: 'all', color: 'var(--color-text-secondary)' }}>{invite.webUrl}</p>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={() => setInvite(null)}>Done</button>
          <button className='btn' data-haptic='success' onClick={send}>{isDesktop() ? (copied ? 'Copied' : 'Copy link') : 'Send link'}</button>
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
            <OpenLinks id={id} run={run} busy={busy} />
          </>
        )}
        {shared === 'removed' && <p style={p}>You were removed from this note. You can keep reading the copy you have.</p>}
        {shared !== 'removed' && <Members id={id} run={run} busy={busy} />}
        <Ending id={id} shared={shared} alone={alone} run={run} busy={busy} onLeft={onLeft} />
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

// Open a shared note from a link: paste it or scan its code (or `link`, one
// tapped outside the app, which asks first), then wait for the person who
// shared the note to let this device in.
export function JoinSheet ({ link = null, onClose, onJoined }) {
  const [asking, setAsking] = useState(!!link)
  const [text, setText] = useState('')
  const [scan, setScan] = useState(false)
  const [waiting, setWaiting] = useState(null)
  const [error, setError] = useState(null)
  useEffect(() => on('note:joined', (d) => { if (d && d.id) onJoined(d.id) }), [])
  useEffect(() => on('join:progress', (d) => { if (d && d.reason) setError(d.reason); if (d && d.stage === 'refused') setWaiting(null) }), [])
  const join = async (url) => {
    setError(null)
    try { setWaiting(await call('note:join', { url })) } catch (e) { setError(e.message) }
  }
  const cancel = async () => { if (waiting) await call('note:cancelJoin', { baseId: waiting.baseId }).catch(() => {}); onClose() }
  if (asking) return <Ask title='Join this note?' text='The people in it will see your name and photo. Only join if you know who sent this link.' yes='Join' onYes={() => { setAsking(false); join(link) }} onClose={onClose} />
  if (scan) return <Scanner onClose={() => setScan(false)} onDecode={(t) => { setScan(false); join(t) }} />
  return (
    <Sheet title='Open a shared note' onClose={onClose}>
      {waiting
        ? <p style={p}>Waiting for the person who shared this note to let you in. They need PearNote open. You can close this; it keeps trying.</p>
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
          : <button className='btn' data-haptic='success' disabled={!text.trim()} onClick={() => join(text.trim())}>Open</button>}
      </div>
    </Sheet>
  )
}
