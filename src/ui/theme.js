// PearNote design tokens: the suite's variable names (PearList, PearCare)
// and the Plain page look (DESIGN.md): white page, notes as rows split by
// thin lines, bold titles, dark pear green for the main button. Manrope for everything, bundled
// (fonts.js), so no font is fetched from the network.

import { FONT_CSS } from './fonts.js'

export const FONT = "'Manrope', -apple-system, BlinkMacSystemFont, system-ui, sans-serif"
export const MONO = 'ui-monospace, SFMono-Regular, Menlo, monospace'

const THEME_VARS = `
:root, :root[data-theme="light"]{
  --color-primary:#3f6b1f; --color-primary-dark:#2f5216; --color-primary-tint:#e9f0df;
  --color-error:#b3261e; --color-highlight:#fbeb8c; --color-text-primary:#1d2118; --color-text-secondary:#5a6150; --color-text-muted:#6c7363; --color-text-on-primary:#ffffff;
  --color-surface-base:#ffffff; --color-surface-card:#ffffff; --color-surface-elevated:#f2f3ee; --color-surface-input:#f2f3ee;
  --color-border:#dfe1d8; --color-divider:#ecede6; --scrim:rgba(20,24,16,0.5); --shadow:0 6px 16px rgba(30,50,10,0.25);
}
:root[data-theme="dark"]{
  --color-primary:#a6d27c; --color-primary-dark:#8bbb5e; --color-primary-tint:#26321b;
  --color-error:#f2948b; --color-highlight:#6b5d1c; --color-text-primary:#eceee6; --color-text-secondary:#b2b8a8; --color-text-muted:#959c8c; --color-text-on-primary:#14200a;
  --color-surface-base:#141712; --color-surface-card:#1c2019; --color-surface-elevated:#23271f; --color-surface-input:#23271f;
  --color-border:#353a30; --color-divider:#272b23; --scrim:rgba(0,0,0,0.6); --shadow:0 6px 18px rgba(0,0,0,0.5);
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
.bar h1{flex:1;font-size:28px;font-weight:700;letter-spacing:-0.4px;margin:0 8px}
.vault-title{display:inline-flex;align-items:center;gap:6px;max-width:100%;padding:0;border:0;background:transparent;color:inherit;font:inherit;letter-spacing:inherit;text-align:left;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.icon-btn{display:flex;align-items:center;justify-content:center;width:44px;height:44px;border:0;border-radius:22px;background:transparent;color:var(--color-text-primary)}
.icon-btn.on{background:var(--color-primary-tint);color:var(--color-primary)}
.nudge-dot{flex:none;width:8px;height:8px;border-radius:4px;background:var(--color-primary)}
.icon-btn .nudge-dot{position:absolute;top:8px;right:8px}
.icon-btn{position:relative}
.scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 calc(var(--pear-safe-right) + 12px) calc(var(--pear-safe-bottom) + 96px) calc(var(--pear-safe-left) + 12px)}
.search{display:flex;align-items:center;gap:10px;margin:4px 8px 12px;padding:0 14px;height:46px;border-radius:10px;background:var(--color-surface-elevated);color:var(--color-text-secondary)}
.search input{flex:1;border:0;background:transparent;color:var(--color-text-primary);font:inherit;outline:none}
.chips{display:flex;gap:8px;overflow-x:auto;padding:0 8px 12px}
.chip{flex:none;display:flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--color-border);background:transparent;color:var(--color-text-secondary);font:500 15px ${FONT}}
.chip.on{background:var(--color-text-primary);border-color:var(--color-text-primary);color:var(--color-surface-base);font-weight:700}
.dot{display:inline-block;width:10px;height:10px;border-radius:5px;flex:none}
.card-meta .row{display:inline-flex;align-items:center;gap:5px}
.card{display:block;width:100%;text-align:left;margin:0;padding:14px 8px;border:0;border-bottom:1px solid var(--color-divider);border-radius:0;background:transparent;color:inherit}
.split{display:flex;height:100vh;height:100dvh}
.split .app{height:100%}
.pane-list{position:relative;width:340px;flex:none;border-right:1px solid var(--color-divider)}
.pane-list .fab{position:absolute}
.pane-list .card[aria-current],.sheet .card[aria-current]{background:var(--color-surface-elevated)}
.pane-main{flex:1;min-width:0}
.pane-main .scroll>*{max-width:760px;margin-left:auto;margin-right:auto}
.pane-empty{margin:auto}
button.card:active{transform:none;background:var(--color-surface-elevated)}
.section{margin:10px 8px 0;color:var(--color-text-secondary);font-size:13px;font-weight:700}
.card-title{display:flex;align-items:center;gap:6px;font-weight:700;font-size:17px;margin:0 0 2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.card-snippet{color:var(--color-text-secondary);font-size:15px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card-meta{display:flex;gap:8px;align-items:center;margin-top:6px;color:var(--color-text-muted);font-size:13px}
mark{background:var(--color-highlight);color:inherit;border-radius:3px;padding:0 1px}
.muted{text-align:center;color:var(--color-text-secondary);font-size:15px}
.muted.tight{margin:0 0 12px}
.muted.error{color:var(--color-error)}
button:disabled{cursor:default}
button:disabled:active{transform:none}
.btn:disabled{background:var(--color-surface-elevated);border-color:var(--color-border);color:var(--color-text-secondary)}
.btn.secondary:disabled{background:transparent;border-color:var(--color-border);color:var(--color-text-muted)}
.menu-item:disabled{opacity:.5}
.switch{position:relative;flex-shrink:0;width:52px;height:30px;border-radius:15px;background:var(--color-border);transition:background 160ms}
.switch::after{content:'';position:absolute;top:3px;left:3px;width:24px;height:24px;border-radius:50%;background:#fff;box-shadow:0 1px 3px rgba(0,0,0,.35);transition:left 160ms}
[aria-pressed=true]>.switch{background:var(--color-primary)}
[aria-pressed=true]>.switch::after{left:25px}
.notice{display:block;width:calc(100% - 16px);margin:0 8px 10px;padding:12px 14px;border:0;border-radius:12px;background:var(--color-primary-tint);color:var(--color-text-primary);font:500 15px ${FONT};text-align:center}
.empty{text-align:center;color:var(--color-text-secondary);padding:64px 24px}
.fab{position:fixed;left:50%;margin-left:-28px;bottom:calc(var(--pear-safe-bottom) + 24px);display:flex;align-items:center;justify-content:center;width:56px;height:56px;padding:0;border:0;border-radius:16px;background:var(--color-primary);color:var(--color-text-on-primary);font:700 17px ${FONT};box-shadow:var(--shadow)}
.btn{display:flex;align-items:center;justify-content:center;gap:8px;flex:1;min-height:48px;border-radius:12px;border:2px solid var(--color-primary);background:var(--color-primary);color:var(--color-text-on-primary);font:700 16px ${FONT};padding:8px 14px}
.btn.secondary{background:transparent;color:var(--color-primary)}
.btn.danger{background:transparent;border-color:var(--color-error);color:var(--color-error)}
.btn-pair{display:flex;gap:10px;margin-top:12px}
.scrim{position:fixed;inset:0;background:var(--scrim);z-index:100;display:flex;align-items:flex-end;justify-content:center}
.sheet{width:100%;max-width:640px;max-height:85vh;overflow-y:auto;background:var(--color-surface-card);border-radius:20px 20px 0 0;padding:20px calc(var(--pear-safe-right) + 20px) calc(var(--pear-safe-bottom) + 20px) calc(var(--pear-safe-left) + 20px)}
.sheet h2{font-size:20px;margin:0 0 12px;text-align:center}
.menu-item{display:flex;align-items:center;gap:14px;width:100%;min-height:52px;padding:0 8px;border:0;background:transparent;color:var(--color-text-primary);font:500 17px ${FONT};text-align:left}
.link-button{border:0;padding:0;background:transparent;color:var(--color-primary);font:inherit;font-weight:700;text-decoration:underline}
.data-folder .section{text-align:center}
.data-folder .path{font-family:ui-monospace,monospace;font-size:13px;overflow-wrap:anywhere;color:var(--color-text-primary)}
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
.note-body .note-link{color:var(--color-primary);font-weight:600;text-decoration:underline;text-decoration-thickness:1px;text-underline-offset:3px;cursor:pointer}
.note-body .note-link.missing{color:var(--color-text-muted);font-weight:400;font-style:italic;text-decoration:none}
.note-body .note-link.ProseMirror-selectednode{background:var(--color-primary-tint);border-radius:4px}
.backlinks{padding:0 0 24px}
.note-body .picture{display:flex;align-items:center;justify-content:center;width:100%;margin:8px 0;border-radius:10px;overflow:hidden;background:var(--color-surface-elevated);color:var(--color-text-muted);font-size:14px;min-height:48px}
.note-body .picture.loaded{background:transparent}
.note-body .picture img{display:block;width:100%;height:auto}
.note-body .picture.ProseMirror-selectednode{outline:3px solid var(--color-primary);outline-offset:2px}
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
