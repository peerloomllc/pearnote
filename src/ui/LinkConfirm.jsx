// Linking another device (src/devices.js). The device with the notes asks before it
// hands anything over, and both devices show the same number. Rendered once in
// main.jsx: the question can come on any screen, and the page may have been loaded
// again since (device:pairingStatus).

import { useEffect, useId, useState } from 'react'
import { call, on } from './ipc.js'
import { useBackClose } from './backStack.js'
import { useWindowKeys } from './windowKeys.js'

const FAILED = {
  update: 'Update PearNote on your other device, then try again. Nothing was shared.',
  tries: 'That code was tried too many times, so it no longer works. Try again with a new code.',
  lost: 'The connection was lost. Try again with a new code.',
}

function Modal ({ title, text, number, onClose, children }) {
  useBackClose(onClose)
  const box = useWindowKeys(onClose)
  const id = useId()
  return (
    <div className='scrim center' data-testid='link-modal' style={{ zIndex: 140 }}>
      <div ref={box} data-popup tabIndex={-1} className='sheet' role='alertdialog' aria-modal='true' aria-label={title} aria-describedby={id}>
        <h2>{title}</h2>
        <p id={id} style={{ textAlign: 'center', margin: '0 0 12px' }}>{text}</p>
        {number && <div style={{ textAlign: 'center', margin: '0 0 16px', fontSize: 40, lineHeight: 1.2, fontWeight: 700, letterSpacing: 2, fontVariantNumeric: 'tabular-nums' }}>{number.slice(0, 3)} {number.slice(3)}</div>}
        <div className='btn-pair'>{children}</div>
      </div>
    </div>
  )
}

export default function LinkConfirm () {
  const [ask, setAsk] = useState(null) // the device with the notes: { id, name, number }
  const [number, setNumber] = useState(null) // the new device
  const [info, setInfo] = useState(null)
  useEffect(() => {
    call('device:pairingStatus').then((s) => { if (s?.confirm) setAsk(s.confirm); if (s?.number) setNumber(s.number) }).catch(() => {})
    const offs = [
      on('pairingConfirm', (q) => { call('shell:haptic', { kind: 'light' }).catch(() => {}); setInfo(null); setAsk(q) }),
      on('pairingConfirmGone', (d) => setAsk((a) => (a && a.id === d.id ? null : a))),
      on('pairingNumber', (d) => setNumber(d.number)),
      on('pairingFailed', (d) => { if (FAILED[d?.code]) setInfo({ title: 'Could not link', text: FAILED[d.code] }) }),
    ]
    return () => offs.forEach((off) => off())
  }, [])
  const answer = async (yes) => {
    const { id } = ask
    setAsk(null)
    const res = await call('device:answerPairing', { id, yes }).catch(() => null)
    if (!yes) setInfo({ title: 'Code closed', text: 'Nothing was shared. Someone else may have seen the code, so it no longer works. Make a new one if you want to link a device.' })
    else if (!res?.ok) setInfo({ title: 'Could not link', text: 'The other device is no longer waiting. Try again.' })
  }
  const cancel = () => { setNumber(null); call('device:cancelPairing').catch(() => {}) }
  if (ask) {
    return (
      <Modal key='ask' title='Link this device?' text={(ask.name || 'Another device') + ' wants to join your PearNote. Only tap Link if it shows the same number:'} number={ask.number} onClose={() => answer(false)}>
        <button className='btn secondary' onClick={() => answer(false)}>Cancel</button>
        <button className='btn' data-haptic='success' onClick={() => answer(true)}>Link</button>
      </Modal>
    )
  }
  if (number) {
    return (
      <Modal key='number' title='Almost done' text='Check that your other device shows the same number, then tap Link there.' number={number} onClose={cancel}>
        <button className='btn secondary' onClick={cancel}>Cancel</button>
      </Modal>
    )
  }
  if (info) return <Modal key='info' {...info} onClose={() => setInfo(null)}><button className='btn' onClick={() => setInfo(null)}>OK</button></Modal>
  return null
}
