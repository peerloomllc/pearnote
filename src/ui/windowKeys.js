// A window over the page: it takes the focus so that a screen reader announces
// it, keeps the Tab key inside, closes on Esc and gives the focus back when it
// closes (DESIGN-RULES.md, 10; from PearPetal). Put `ref`, data-popup and
// tabIndex={-1} on it.

import { useEffect, useRef, useState } from 'react'

const INSIDE = 'button:not(:disabled), input, textarea, a[href]'
const opened = new WeakMap() // window -> what had the focus before it

export function useWindowKeys (onEsc) {
  const box = useRef(null)
  const esc = useRef(onEsc)
  esc.current = onEsc
  // `up`: where to go when this window was opened from another one that is
  // closed by then.
  const [before] = useState(() => {
    const el = document.activeElement
    return { el, up: opened.get(el?.closest('[data-popup]')) }
  })
  useEffect(() => {
    const self = box.current
    opened.set(self, before)
    if (!self.contains(document.activeElement)) self.focus({ preventScroll: true })
    const onKey = (e) => {
      if ([...document.querySelectorAll('[data-popup]')].pop() !== self) return
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); esc.current?.() }
      if (e.key !== 'Tab') return
      const all = [...self.querySelectorAll(INSIDE)]
      const at = all.indexOf(document.activeElement)
      if (!all.length || (e.shiftKey ? at <= 0 : at === all.length - 1 || at < 0)) { e.preventDefault(); (e.shiftKey ? all[all.length - 1] : all[0])?.focus() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      // What was picked in it may have put the focus somewhere already.
      if (document.activeElement && document.activeElement !== document.body) return
      let b = before
      while (b && !b.el?.isConnected) b = b.up
      if (!b || b.el === document.body) return
      // The note's editor puts its cursor back too (the browser alone would put
      // it at the start of the note).
      if (b.el.editor) b.el.editor.view.focus()
      else b.el.focus({ preventScroll: true })
    }
  }, [])
  return box
}
