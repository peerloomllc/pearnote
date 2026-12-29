// A centered pop-up that says what did not work.

import { useEffect, useState } from 'react'
import { Sheet } from './Devices.jsx'

let show = () => {}

// again: what Try again does (none: there is only Close).
export const tell = (title, text, again) => show({ title, text, again })

// Runs what a button does; when it fails, says so and offers to try again.
export async function tryTo (fn) {
  try { return await fn() } catch (e) { tell('That did not work', e.message, () => tryTo(fn)) }
}

export function FailedPopup () {
  const [what, setWhat] = useState(null)
  useEffect(() => { show = setWhat; return () => { show = () => {} } }, [])
  if (!what) return null
  const close = () => setWhat(null)
  return (
    <Sheet title={what.title} center onClose={close}>
      <p style={{ textAlign: 'center', margin: '0 0 12px' }}>{what.text}</p>
      <div className='btn-pair'>
        <button className='btn secondary' onClick={close}>Close</button>
        {what.again && <button className='btn' onClick={() => { close(); what.again() }}>Try again</button>}
      </div>
    </Sheet>
  )
}
