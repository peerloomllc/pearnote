// Menu > Connection: the opt-in PeerLoom Seeder (wire protocol §10,
// src/seeders.js; same flow as PearCare's). Off until the person adds one:
// a plain warning first, then the seeder's code or its link. Each seeder can
// be stopped (it is asked to delete what it holds after 7 days).

import { useEffect, useState } from 'react'
import { Camera, Trash } from '@phosphor-icons/react'
import { call } from './ipc.js'
import { Scanner } from './Devices.jsx'

const p = { textAlign: 'center', color: 'var(--color-text-secondary)', fontSize: 15 }
const WARNING = 'A seeder can never read your notes. Whoever runs it can see that your notes exist and when they change, and the internet addresses of your devices when they connect. Add only a seeder you run or trust.'

function errorWords (e) {
  const m = String((e && e.message) || e || '')
  if (/link|parse|invalid|pairing code/i.test(m)) return 'That is not a seeder code. Open "Add a phone" on the seeder and try its new code.'
  return 'Could not reach the seeder. Check it is on and showing its code, then try again.'
}

export function SeederSection () {
  const [list, setList] = useState(null)
  const [step, setStep] = useState(null) // null | 'add' | 'scan' | 'busy' | 'done' | { error } | { stop }
  const [text, setText] = useState('')
  const refresh = () => call('seeder:list').then(setList).catch(() => setList([]))
  useEffect(() => { refresh() }, [])

  const pair = async (link) => {
    setStep('busy')
    try { await call('seeder:pair', { link: String(link || '').trim() }); setText(''); setStep('done') } catch (e) { setStep({ error: errorWords(e) }) }
    refresh()
  }
  const stop = async (seederKey) => {
    setStep('busy')
    try { await call('seeder:stop', { seederKey }); setStep(null) } catch (e) { setStep({ error: e.message }) }
    refresh()
  }

  if (step === 'scan') return <Scanner onClose={() => setStep('add')} onDecode={(t) => pair(t)} />
  return (
    <>
      <h2 style={{ marginTop: 24 }}>Seeder</h2>
      {step === null && (
        <>
          <p style={p}>A PeerLoom Seeder is a small computer that stays on, run by you or someone you trust. It keeps a locked copy of your notes, so your devices and the people you share with get changes while your other devices are off. Off unless you add one. Get it at peerloomllc.com/seeder.</p>
          {(list || []).map((s, i) => (
            <div className='menu-item' key={s.seederKey}>
              <span style={{ flex: 1 }}>{list.length > 1 ? 'Seeder ' + (i + 1) : 'Your seeder'}<br /><small style={{ color: 'var(--color-text-secondary)' }}>{s.paired ? 'Backs up your notes' : 'Added on another of your devices'}</small></span>
              <button className='btn danger' aria-label='Stop using this seeder' data-haptic='warn' onClick={() => setStep({ stop: s.seederKey })}><Trash size={20} /></button>
            </div>
          ))}
          <div className='btn-pair'><button className='btn' onClick={() => { setText(''); setStep('add') }}>Add a seeder</button></div>
        </>
      )}
      {step === 'add' && (
        <>
          <p style={p}>{WARNING}</p>
          <div className='btn-pair'><button className='btn' onClick={() => setStep('scan')}><Camera size={20} /> Scan the seeder's code</button></div>
          <textarea className='search' value={text} onChange={(e) => setText(e.target.value)} placeholder='Or paste its link here' rows={3} style={{ width: '100%', marginTop: 12, resize: 'none', boxSizing: 'border-box' }} />
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => setStep(null)}>Cancel</button>
            <button className='btn' disabled={!text.trim()} onClick={() => pair(text)}>Add</button>
          </div>
        </>
      )}
      {step === 'busy' && <p style={p}>Talking to the seeder. This can take a minute or two.</p>}
      {step === 'done' && (
        <>
          <p style={p}>Your notes now back up to it, on this device and your other devices.</p>
          <div className='btn-pair'><button className='btn' onClick={() => setStep(null)}>Done</button></div>
        </>
      )}
      {step && step.error && (
        <>
          <p style={{ ...p, color: 'var(--color-error)' }}>{step.error}</p>
          <div className='btn-pair'><button className='btn' onClick={() => setStep(null)}>OK</button></div>
        </>
      )}
      {step && step.stop && (
        <>
          <p style={p}>Stop using this seeder? Your devices stop backing up to it, and it is asked to delete what it holds in 7 days.</p>
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => setStep(null)}>Keep it</button>
            <button className='btn danger' data-haptic='warn' onClick={() => stop(step.stop)}>Stop using it</button>
          </div>
        </>
      )}
    </>
  )
}
