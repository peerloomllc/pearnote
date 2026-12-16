// Parts of the screen hidden with their eye button (the notes list beside a
// note, the formatting bar, the links under a note). This device only.

import { useEffect, useState } from 'react'

const KEY = 'pearnote:hidden'
const load = () => { try { return JSON.parse(localStorage.getItem(KEY) || '{}') } catch { return {} } }

export function setHidden (part, on) {
  try { localStorage.setItem(KEY, JSON.stringify({ ...load(), [part]: on })) } catch {}
  window.dispatchEvent(new Event('pearnote:hidden'))
}

export function useHidden (part) {
  const [on, setOn] = useState(() => !!load()[part])
  useEffect(() => { const f = () => setOn(!!load()[part]); window.addEventListener('pearnote:hidden', f); return () => window.removeEventListener('pearnote:hidden', f) }, [part])
  return on
}
