// PearNote design tokens: the suite's variable names (PearList, PearCare)
// with a plain paper-and-pear palette. Manrope for everything, bundled
// (fonts.js), so no font is fetched from the network.

import { FONT_CSS } from './fonts.js'

export const FONT = "'Manrope', -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'

const THEME_VARS = `
:root, :root[data-theme="light"]{
  --color-primary:#4f7a28; --color-primary-dark:#3a5c1c; --color-primary-tint:#e8f0dc;
  --color-error:#b3261e; --color-text-primary:#1f2419; --color-text-secondary:#5b6352; --color-text-muted:#7a8270; --color-text-on-primary:#ffffff;
  --color-surface-base:#f7f6f1; --color-surface-card:#ffffff; --color-surface-elevated:#efeee7; --color-surface-input:#ffffff;
  --color-border:#dedcd2; --color-divider:#e8e6dd; --scrim:rgba(20,24,16,0.5); --shadow:0 1px 2px rgba(20,24,16,0.06), 0 4px 14px rgba(20,24,16,0.06);
}
:root[data-theme="dark"]{
  --color-primary:#a3d17a; --color-primary-dark:#86b85c; --color-primary-tint:#27331c;
  --color-error:#f2948b; --color-text-primary:#ecefe6; --color-text-secondary:#b4bba9; --color-text-muted:#8f9785; --color-text-on-primary:#15200b;
  --color-surface-base:#151813; --color-surface-card:#1e221b; --color-surface-elevated:#272c23; --color-surface-input:#1a1d17;
  --color-border:#343a2e; --color-divider:#2c3127; --scrim:rgba(0,0,0,0.6); --shadow:0 1px 2px rgba(0,0,0,0.3);
}`

const BASE = `
:root{--pear-safe-top:env(safe-area-inset-top,0px);--pear-safe-bottom:env(safe-area-inset-bottom,0px);--pear-safe-left:env(safe-area-inset-left,0px);--pear-safe-right:env(safe-area-inset-right,0px)}
*,*::before,*::after{box-sizing:border-box}
*{-webkit-tap-highlight-color:transparent}
html,body,#root{height:100%;margin:0;background:var(--color-surface-base)}
body{color:var(--color-text-primary);font:400 17px/1.5 ${FONT};-webkit-font-smoothing:antialiased}
button{font-family:${FONT};transition:transform 120ms cubic-bezier(0.2,0,0,1);cursor:pointer}
button:active{transform:scale(0.97)}
.app{display:flex;flex-direction:column;height:100vh;height:100dvh;padding-top:var(--pear-safe-top)}
.bar{display:flex;align-items:center;gap:8px;padding:8px calc(var(--pear-safe-right) + 12px) 8px calc(var(--pear-safe-left) + 12px);min-height:56px}
.bar h1{flex:1;font-size:22px;font-weight:700;margin:0 4px}
.icon-btn{display:flex;align-items:center;justify-content:center;width:44px;height:44px;border:0;border-radius:22px;background:transparent;color:var(--color-text-primary)}
.icon-btn.on{background:var(--color-primary-tint);color:var(--color-primary)}
.scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 calc(var(--pear-safe-right) + 12px) calc(var(--pear-safe-bottom) + 96px) calc(var(--pear-safe-left) + 12px)}
.search{display:flex;align-items:center;gap:8px;margin:0 4px 8px;padding:0 14px;height:46px;border-radius:23px;background:var(--color-surface-elevated);color:var(--color-text-secondary)}
.search input{flex:1;border:0;background:transparent;color:var(--color-text-primary);font:inherit;outline:none}
.chips{display:flex;gap:8px;overflow-x:auto;padding:4px 4px 10px}
.chip{flex:none;display:flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--color-border);background:transparent;color:var(--color-text-secondary);font:500 15px ${FONT}}
.chip.on{background:var(--color-primary);border-color:var(--color-primary);color:var(--color-text-on-primary)}
.dot{width:10px;height:10px;border-radius:5px;flex:none}
.card{display:block;width:100%;text-align:left;margin:0 0 10px;padding:14px 16px;border:1px solid var(--color-border);border-radius:14px;background:var(--color-surface-card);color:inherit;box-shadow:var(--shadow)}
.card-title{display:flex;align-items:center;gap:6px;font-weight:700;font-size:17px;margin:0 0 2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card-snippet{color:var(--color-text-secondary);font-size:15px;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card-meta{display:flex;gap:8px;align-items:center;margin-top:8px;color:var(--color-text-muted);font-size:13px}
.notice{display:block;width:calc(100% - 8px);margin:0 4px 10px;padding:12px 14px;border:0;border-radius:12px;background:var(--color-primary-tint);color:var(--color-text-primary);font:500 15px ${FONT};text-align:center}
.empty{text-align:center;color:var(--color-text-secondary);padding:64px 24px}
.fab{position:fixed;right:calc(var(--pear-safe-right) + 20px);bottom:calc(var(--pear-safe-bottom) + 20px);display:flex;align-items:center;gap:8px;height:56px;padding:0 22px;border:0;border-radius:28px;background:var(--color-primary);color:var(--color-text-on-primary);font:700 17px ${FONT};box-shadow:0 6px 18px rgba(0,0,0,0.2)}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;flex:1;min-height:48px;border-radius:12px;border:2px solid var(--color-primary);background:var(--color-primary);color:var(--color-text-on-primary);font:700 16px ${FONT};padding:8px 14px}
.btn.secondary{background:transparent;color:var(--color-primary)}
.btn.danger{background:transparent;border-color:var(--color-error);color:var(--color-error)}
.btn-pair{display:flex;gap:10px;margin-top:12px}
.scrim{position:fixed;inset:0;background:var(--scrim);z-index:100;display:flex;align-items:flex-end;justify-content:center}
.sheet{width:100%;max-width:640px;max-height:85vh;overflow-y:auto;background:var(--color-surface-card);border-radius:20px 20px 0 0;padding:20px calc(var(--pear-safe-right) + 20px) calc(var(--pear-safe-bottom) + 20px) calc(var(--pear-safe-left) + 20px)}
.sheet h2{font-size:20px;margin:0 0 12px;text-align:center}
.menu-item{display:flex;align-items:center;gap:14px;width:100%;min-height:52px;padding:0 8px;border:0;background:transparent;color:var(--color-text-primary);font:500 17px ${FONT};text-align:left}
.menu-item.danger{color:var(--color-error)}
.field{width:100%;height:48px;border:1px solid var(--color-border);border-radius:12px;padding:0 14px;background:var(--color-surface-input);color:var(--color-text-primary);font:inherit}
.tag-row{display:flex;align-items:center;gap:12px;min-height:52px}
.tag-row .name{flex:1}

/* The editor */
.toolbar{display:flex;gap:4px;overflow-x:auto;padding:6px calc(var(--pear-safe-right) + 8px) calc(var(--pear-safe-bottom) + 6px) calc(var(--pear-safe-left) + 8px);border-top:1px solid var(--color-divider);background:var(--color-surface-base)}
.toolbar .icon-btn{flex:none}
.note-body{padding:4px 8px 120px;outline:none;min-height:60vh;font-size:17px;line-height:1.6}
.note-body>*:first-child{margin-top:4px}
.note-body h1{font-size:26px;line-height:1.25;margin:20px 0 8px}
.note-body h2{font-size:21px;line-height:1.3;margin:18px 0 6px}
.note-body h3{font-size:18px;margin:16px 0 4px}
.note-body p{margin:0 0 8px}
.note-body a{color:var(--color-primary)}
.note-body code{font-family:${MONO};font-size:0.9em;background:var(--color-surface-elevated);border-radius:4px;padding:1px 4px}
.note-body pre{background:var(--color-surface-elevated);border-radius:10px;padding:12px;overflow-x:auto}
.note-body pre code{background:none;padding:0}
.note-body blockquote{margin:8px 0;padding-left:14px;border-left:3px solid var(--color-border);color:var(--color-text-secondary)}
.note-body ul,.note-body ol{padding-left:24px;margin:0 0 8px}
.note-body ul[data-type="taskList"]{list-style:none;padding-left:2px}
.note-body ul[data-type="taskList"] li{display:flex;gap:10px;align-items:flex-start}
.note-body ul[data-type="taskList"] li>label{flex:none;margin-top:3px}
.note-body ul[data-type="taskList"] li>label input{width:20px;height:20px;accent-color:var(--color-primary)}
.note-body ul[data-type="taskList"] li>div{flex:1}
.note-body li[data-checked="true"]>div{color:var(--color-text-muted);text-decoration:line-through}
.note-body hr{border:0;border-top:1px solid var(--color-divider);margin:16px 0}
.note-body p.is-editor-empty:first-child::before{content:attr(data-placeholder);color:var(--color-text-muted);float:left;height:0;pointer-events:none}
`

export function injectGlobalStyles () {
  const style = document.createElement('style')
  style.textContent = FONT_CSS + THEME_VARS + BASE
  document.head.appendChild(style)
}

const THEME_KEY = 'pearnote:theme'
export const loadTheme = () => { try { return localStorage.getItem(THEME_KEY) || 'phone' } catch { return 'phone' } }
export function setTheme (choice) {
  try { localStorage.setItem(THEME_KEY, choice) } catch {}
  const dark = choice === 'dark' || (choice === 'phone' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
}

export const TAG_COLOURS = { grey: '#8a8f84', green: '#4f9a3a', blue: '#3a7bd5', purple: '#8a5ad8', red: '#d6453d', orange: '#e08a2c', yellow: '#d8b11c' }
