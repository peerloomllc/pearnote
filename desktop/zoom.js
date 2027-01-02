// Zoom shortcuts for Windows and Linux, where there is no menu bar.
// Returns the next Electron zoom level, or null when the key is unrelated.
const STEP = 0.5
const MIN = -3
const MAX = 5

function nextZoomLevel (input, level) {
  if (!input || input.type !== 'keyDown') return null
  if (!input.control || input.alt || input.meta) return null
  if (input.key === '+' || input.key === '=') return Math.min(MAX, level + STEP)
  if (input.key === '-' || input.key === '_') return Math.max(MIN, level - STEP)
  if (input.key === '0') return 0
  return null
}

module.exports = { nextZoomLevel, STEP, MIN, MAX }
