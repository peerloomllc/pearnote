// The Back button closes the top pop-up (a sheet or the scanner) before it
// leaves the screen, as in the sibling apps. Each open pop-up adds its close
// function here; App's Back handler calls the top one.

import { useEffect, useRef } from 'react'

const stack = []
let changed = () => {}

export function onBackStackChange (fn) { changed = fn }
export const backStackDepth = () => stack.length

export function useBackClose (onClose) {
  const ref = useRef(onClose)
  ref.current = onClose
  useEffect(() => {
    const close = () => { if (ref.current) ref.current() }
    stack.push(close)
    changed()
    return () => {
      const i = stack.lastIndexOf(close)
      if (i >= 0) stack.splice(i, 1)
      changed()
    }
  }, [])
}

// Closes the top pop-up; false when none is open.
export function closeTop () {
  const close = stack[stack.length - 1]
  if (!close) return false
  close()
  return true
}
