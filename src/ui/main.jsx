import { createRoot } from 'react-dom/client'
import App from './App.jsx'
import ErrorBoundary from './ErrorBoundary.jsx'
import LinkConfirm from './LinkConfirm.jsx'
import { installHaptics } from './ipc.js'
import { readKept } from './unsaved.js'
import { injectGlobalStyles, setTheme, loadTheme, setLook, loadLook, setMidnight, loadMidnight } from './theme.js'

injectGlobalStyles()
setTheme(loadTheme())
setLook(loadLook())
setMidnight(loadMidnight())
// With the theme on Phone, follow the phone's dark mode while open.
window.matchMedia?.('(prefers-color-scheme: dark)').addEventListener('change', () => { if (loadTheme() === 'phone') setTheme('phone') })
installHaptics()
readKept()
// Android: with the keyboard open the page can stay moved up a little after
// zooming back.
if (window.__pearPlatform === 'android' && window.visualViewport) {
  let zoomed = false
  visualViewport.addEventListener('resize', () => {
    if (visualViewport.scale > 1) zoomed = true
    else if (zoomed) { zoomed = false; setTimeout(() => { if (visualViewport.scale === 1) document.querySelector('.app')?.scrollIntoView() }, 300) }
  })
}

function fatal (what, err) {
  const root = document.getElementById('root')
  if (!root || root.firstChild) return
  const msg = (err && (err.message || err)) || 'unknown error'
  root.innerHTML = '<div style="font:18px/1.5 system-ui,sans-serif;color:var(--color-text-primary);padding:32px 24px"><b>PearNote could not open.</b><p>Close the app completely and open it again.</p><pre style="white-space:pre-wrap;font:13px monospace">' +
    String(what) + ': ' + String(msg).replace(/[&<>]/g, '') + '</pre></div>'
}
window.addEventListener('error', (e) => fatal('error', e && (e.error || e.message)))

try {
  createRoot(document.getElementById('root')).render(<ErrorBoundary><App /><LinkConfirm /></ErrorBoundary>)
} catch (e) {
  fatal('mount', e)
}
