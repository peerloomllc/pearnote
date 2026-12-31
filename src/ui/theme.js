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
  --color-error:#b3261e; --color-highlight:#fbeb8c; --color-text-primary:#1d2118; --color-text-secondary:#5a6150; --color-text-muted:#666c5d; --color-text-on-primary:#ffffff;
  --color-surface-base:#ffffff; --color-surface-card:#ffffff; --color-surface-elevated:#f2f3ee; --color-surface-input:#f2f3ee;
  --color-border:#dfe1d8; --color-edge:#878e6d; --color-divider:#ecede6; --scrim:rgba(20,24,16,0.5); --shadow:0 6px 16px rgba(30,50,10,0.25);
}
:root[data-theme="dark"]{
  --color-primary:#a6d27c; --color-primary-dark:#8bbb5e; --color-primary-tint:#26321b;
  --color-error:#f2948b; --color-highlight:#6b5d1c; --color-text-primary:#eceee6; --color-text-secondary:#b2b8a8; --color-text-muted:#959c8c; --color-text-on-primary:#14200a;
  --color-surface-base:#141712; --color-surface-card:#1c2019; --color-surface-elevated:#23271f; --color-surface-input:#23271f;
  --color-border:#353a30; --color-edge:#69735f; --color-divider:#272b23; --scrim:rgba(0,0,0,0.6); --shadow:0 6px 18px rgba(0,0,0,0.5);
}`

// Each vault's look (proposals/2026-12-16-vault-looks.md): Pear is the
// colours above; the others replace them. Paper sets note text in Literata.
const LOOK_VARS = `
:root[data-look="sea"][data-theme="light"]{--color-primary:#1f5f8b; --color-primary-dark:#174a6d; --color-primary-tint:#e3eef6; --color-text-primary:#17212b; --color-text-secondary:#4f5d6a; --color-text-muted:#5f6c78; --color-text-on-primary:#ffffff; --color-surface-base:#ffffff; --color-surface-card:#ffffff; --color-surface-elevated:#eef2f5; --color-surface-input:#eef2f5; --color-border:#d8e0e6; --color-edge:#718ea4; --color-divider:#e8edf1; --shadow:0 6px 16px rgba(10,30,50,0.25)}
:root[data-look="sea"][data-theme="dark"]{--color-primary:#8cc4ec; --color-primary-dark:#6eb0de; --color-primary-tint:#1a2a36; --color-text-primary:#e6edf2; --color-text-secondary:#aab7c2; --color-text-muted:#8e9ba6; --color-text-on-primary:#0b1a26; --color-surface-base:#11161b; --color-surface-card:#181f26; --color-surface-elevated:#1f2730; --color-surface-input:#1f2730; --color-border:#2f3a45; --color-edge:#5d7389; --color-divider:#222b34; --shadow:0 6px 18px rgba(0,0,0,0.5)}
:root[data-look="paper"][data-theme="light"]{--color-primary:#8a4b22; --color-primary-dark:#6f3b19; --color-primary-tint:#f3e6d6; --color-text-primary:#2b2118; --color-text-secondary:#5f5246; --color-text-muted:#6b5e51; --color-text-on-primary:#ffffff; --color-surface-base:#fbf6ec; --color-surface-card:#fbf6ec; --color-surface-elevated:#f1e9da; --color-surface-input:#f1e9da; --color-border:#e3d8c5; --color-edge:#9e804c; --color-divider:#eee5d6; --shadow:0 6px 16px rgba(60,40,10,0.22)}
:root[data-look="paper"][data-theme="dark"]{--color-primary:#e2b58a; --color-primary-dark:#d29f6f; --color-primary-tint:#33271b; --color-text-primary:#f0e9de; --color-text-secondary:#c2b7a8; --color-text-muted:#a29787; --color-text-on-primary:#241608; --color-surface-base:#1b1712; --color-surface-card:#231e18; --color-surface-elevated:#2a241d; --color-surface-input:#2a241d; --color-border:#3d352b; --color-edge:#7e6d59; --color-divider:#2c261f; --shadow:0 6px 18px rgba(0,0,0,0.5)}
:root[data-look="slate"][data-theme="light"]{--color-primary:#3d4650; --color-primary-dark:#2b323a; --color-primary-tint:#e9ecef; --color-text-primary:#1c1f23; --color-text-secondary:#555c64; --color-text-muted:#636a72; --color-text-on-primary:#ffffff; --color-surface-base:#ffffff; --color-surface-card:#ffffff; --color-surface-elevated:#f0f2f4; --color-surface-input:#f0f2f4; --color-border:#dcdfe3; --color-edge:#808b9a; --color-divider:#eceef0; --shadow:0 6px 16px rgba(20,25,30,0.25)}
:root[data-look="slate"][data-theme="dark"]{--color-primary:#c3ccd6; --color-primary-dark:#a9b4c0; --color-primary-tint:#262a2f; --color-text-primary:#eceef0; --color-text-secondary:#b3b8be; --color-text-muted:#979da4; --color-text-on-primary:#15181b; --color-surface-base:#151719; --color-surface-card:#1c1f22; --color-surface-elevated:#23272b; --color-surface-input:#23272b; --color-border:#363b40; --color-edge:#68727c; --color-divider:#272a2e; --shadow:0 6px 18px rgba(0,0,0,0.5)}
:root[data-look="paper"] .note-body{font-family:'Literata', Georgia, serif}
`

// Midnight (Settings, this device only): dark mode in every look on pure
// black. After the looks, so it wins over them.
const MIDNIGHT_VARS = `
:root[data-midnight][data-theme="dark"]{--color-surface-base:#000000; --color-surface-card:#0b0b0b; --color-surface-elevated:#151515; --color-surface-input:#151515; --color-border:#2a2a2a; --color-edge:#646464; --color-divider:#1a1a1a}
`

const BASE = `
:root{--pear-safe-top:env(safe-area-inset-top,0px);--pear-safe-bottom:env(safe-area-inset-bottom,0px);--pear-safe-left:env(safe-area-inset-left,0px);--pear-safe-right:env(safe-area-inset-right,0px)}
*,*::before,*::after{box-sizing:border-box}
*{-webkit-tap-highlight-color:transparent}
button,input,textarea,label{touch-action:manipulation}
html,body,#root{height:100%;margin:0;background:var(--color-surface-base)}
body{color:var(--color-text-primary);font:400 17px/1.5 ${FONT};-webkit-font-smoothing:antialiased}
button{font-family:${FONT};transition:transform 120ms cubic-bezier(0.2,0,0,1);cursor:pointer}
button:active{transform:scale(0.97)}
.app{display:flex;flex-direction:column;height:100vh;height:100dvh;padding-top:var(--pear-safe-top)}
.bar{display:flex;align-items:center;gap:8px;padding:8px calc(var(--pear-safe-right) + 12px) 8px calc(var(--pear-safe-left) + 12px);min-height:56px}
.bar h1{flex:1;font-size:28px;font-weight:700;letter-spacing:-0.4px;margin:0 8px}
.bar h1{min-width:0}
.bar h1.own-title{font-size:17px;line-height:1.25;letter-spacing:0;text-align:center}
.vault-title{display:inline-flex;align-items:center;gap:6px;max-width:100%;min-height:44px;padding:0;border:0;background:transparent;color:inherit;font:inherit;line-height:1.2;letter-spacing:inherit;text-align:left}
.vault-title svg{flex:none}
/* Names go on to a second line. */
.card-title,.vault-title .name,.bar h1.own-title,.folder-row .name,.menu-item .name{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
.icon-btn{display:flex;align-items:center;justify-content:center;width:44px;height:44px;border:0;border-radius:22px;background:transparent;color:var(--color-text-primary)}
.icon-btn.on{background:var(--color-primary-tint);color:var(--color-primary)}
.nudge-dot{flex:none;width:8px;height:8px;border-radius:4px;background:var(--color-primary)}
.icon-btn .nudge-dot{position:absolute;top:8px;right:8px}
.icon-btn{position:relative}
.scroll{flex:1;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:0 calc(var(--pear-safe-right) + 12px) calc(var(--pear-safe-bottom) + 96px) calc(var(--pear-safe-left) + 12px)}
.search{display:flex;align-items:center;gap:10px;margin:4px 8px 12px;padding:0 14px;height:46px;border:1px solid var(--color-edge);border-radius:10px;font:inherit;background:var(--color-surface-elevated);color:var(--color-text-secondary)}
.search input{flex:1;min-width:0;border:0;background:transparent;color:var(--color-text-primary);font:inherit;outline:none}
textarea.search{display:block;height:auto;margin:4px 0 12px;padding:10px 14px;color:var(--color-text-primary)}
.chips{display:flex;gap:8px;overflow-x:auto;padding:0 8px 12px}
.chip{flex:none;display:flex;align-items:center;gap:6px;height:34px;padding:0 14px;border-radius:17px;border:1px solid var(--color-border);background:transparent;color:var(--color-text-secondary);font:500 15px ${FONT}}
.chip.on{background:var(--color-text-primary);border-color:var(--color-text-primary);color:var(--color-surface-base);font-weight:700}
.dot{display:inline-block;width:10px;height:10px;border-radius:5px;flex:none}
.card-meta .row{display:inline-flex;align-items:center;gap:5px}
.card{display:block;width:100%;text-align:left;margin:0;padding:14px 8px;border:0;border-bottom:1px solid var(--color-divider);border-radius:0;background:transparent;color:inherit}
.single{display:contents}
.split{display:flex;height:100vh;height:100dvh}
.split .app{height:100%}
.pane-list{position:relative;width:340px;flex:none;border-right:1px solid var(--color-divider)}
.pane-list .fab{position:absolute}
.pane-list .card[aria-current],.sheet .card[aria-current]{background:var(--color-surface-elevated);box-shadow:inset 3px 0 0 var(--color-primary)}
.sheet .card[aria-current]{background:var(--color-primary-tint)}
.pane-main{flex:1;min-width:0}
.hide-list{display:none}.pane-list .hide-list{display:inline-flex}
.focus-mode .bar>*,.focus-mode .toolbar>*,.toolbar.pane-hidden>*{opacity:0;pointer-events:none;transition:opacity 200ms}
.focus-mode .bar.revealed>*,.focus-mode .toolbar.revealed>*,.toolbar.pane-hidden.revealed>*{opacity:1;pointer-events:auto}
.focus-mode .toolbar,.toolbar.pane-hidden{border-top-color:transparent}.focus-mode .toolbar.revealed,.toolbar.pane-hidden.revealed{border-top-color:var(--color-divider)}
.focus-mode .split,.split.list-hidden{position:relative}
.focus-mode .pane-list,.pane-list.pane-hidden{position:absolute;top:0;bottom:0;left:0;z-index:5;background:var(--color-surface-base);transform:translateX(calc(16px - 100%));transition:transform 320ms cubic-bezier(.2,.8,.2,1),box-shadow 320ms}
.focus-mode .pane-list>*,.pane-list.pane-hidden>*{opacity:0;pointer-events:none;transition:opacity 240ms}
.focus-mode .pane-list.revealed,.pane-list.pane-hidden.revealed{transform:none;box-shadow:var(--shadow)}.focus-mode .pane-list.revealed>*,.pane-list.pane-hidden.revealed>*{opacity:1;pointer-events:auto}
.focus-mode .pane-list.revealed .bar>*{opacity:1;pointer-events:auto}
.focus-mode .pane-list:not(.revealed),.pane-list.pane-hidden:not(.revealed){background:transparent;border-right-color:transparent}
.focus-mode .split:has(.pane-list.revealed) .pane-main,.split.list-hidden:has(.pane-list.revealed) .pane-main{margin-left:340px}
.focus-mode .pane-main,.split.list-hidden .pane-main{transition:margin-left 320ms cubic-bezier(.2,.8,.2,1)}
[data-quiet],[data-quiet]>*{transition:none!important}
.focus-mode .pane-main,.split.list-hidden .pane-main{margin-left:16px}
.pane-main .scroll>*{max-width:760px;margin-left:auto;margin-right:auto}
.pane-empty{margin:auto}
button.card:active{transform:none;background:var(--color-surface-elevated)}
.section{margin:10px 8px 0;color:var(--color-text-secondary);font-size:13px;font-weight:700}
.card-title{font-weight:700;font-size:17px;margin:0 0 2px}
.card-title svg{margin-right:4px;vertical-align:-2px}
.card-snippet{color:var(--color-text-secondary);font-size:15px;line-height:1.45;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.card-meta{display:flex;flex-wrap:wrap;gap:2px 8px;align-items:center;margin-top:6px;color:var(--color-text-muted);font-size:13px}
mark{background:var(--color-highlight);color:inherit;border-radius:3px;padding:0 1px}
.muted{text-align:center;color:var(--color-text-secondary);font-size:15px}
.muted.tight{margin:0 0 12px}
.muted.error{color:var(--color-error)}
button:disabled{cursor:default}
button:disabled:active{transform:none}
.btn:disabled{background:var(--color-surface-elevated);border-color:var(--color-border);color:var(--color-text-secondary)}
.btn.secondary:disabled{background:transparent;border-color:var(--color-border);color:var(--color-text-muted)}
.menu-item:disabled{opacity:.5}
.switch{position:relative;flex-shrink:0;width:52px;height:30px;border-radius:15px;background:var(--color-edge);transition:background 160ms}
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
[data-popup]{outline:none}
.sheet{width:100%;max-width:640px;max-height:85vh;overflow-y:auto;background:var(--color-surface-card);border-radius:20px 20px 0 0;padding:20px calc(var(--pear-safe-right) + 20px) calc(var(--pear-safe-bottom) + 20px) calc(var(--pear-safe-left) + 20px)}
.scrim.center{align-items:center;padding:16px}.scrim.center .sheet{max-width:420px;border-radius:20px;padding:20px}
.sheet h2{font-size:20px;margin:0 0 12px;text-align:center}
.notes-list h2{font-size:18px;margin:22px 0 0}.notes-list h3{font-size:16px;margin:14px 0 6px;text-align:center;color:var(--color-primary)}.notes-list ul{margin:0;padding-left:22px}.notes-list li{margin-bottom:8px;font-size:15px;line-height:1.45}
.license{padding:0 8px 20px;font-size:14px;line-height:1.45;white-space:pre-line;overflow-wrap:anywhere;color:var(--color-text-secondary)}.license b{display:block;margin-bottom:8px;color:var(--color-text-primary)}
.menu-item{display:flex;align-items:center;gap:14px;width:100%;min-height:52px;padding:0 8px;border:0;background:transparent;color:var(--color-text-primary);font:500 17px ${FONT};text-align:left}
.link-button{border:0;padding:0;background:transparent;color:var(--color-primary);font:inherit;font-weight:700;text-decoration:underline}
.data-folder .section{text-align:center}
.data-folder .path{font-family:ui-monospace,monospace;font-size:13px;overflow-wrap:anywhere;color:var(--color-text-primary)}
.menu-item.danger{color:var(--color-error)}
.field{width:100%;height:48px;border:1px solid var(--color-edge);border-radius:12px;padding:0 14px;background:var(--color-surface-input);color:var(--color-text-primary);font:inherit}
.tag-row{display:flex;align-items:center;gap:12px;min-height:52px}
.tag-row .name{flex:1}

/* The editor */
.toolbar{display:flex;flex:none;gap:4px;overflow-x:auto;padding:6px calc(var(--pear-safe-right) + 8px) calc(var(--pear-safe-bottom) + 6px) calc(var(--pear-safe-left) + 8px);border-top:1px solid var(--color-divider);background:var(--color-surface-base)}
.toolbar .icon-btn{flex:none}
/* A phone on its side with the keyboard open: the room goes to the note. */
@media (max-height:260px) and (pointer:coarse){.bar{display:none}.scroll{padding-top:8px;padding-bottom:8px}}
@media (max-height:200px) and (pointer:coarse){.toolbar{display:none}.scroll{margin-bottom:var(--pear-safe-bottom)}}
.looks{display:flex;justify-content:space-between;gap:8px;margin-top:12px;padding:0 8px}
.look{flex:1;display:flex;flex-direction:column;align-items:center;gap:6px;background:none;border:0;padding:4px 0;color:var(--color-text-secondary);font:inherit;font-size:14px;cursor:pointer}
.look-dot{width:40px;height:40px;border-radius:50%;display:flex;align-items:center;justify-content:center;box-shadow:inset 0 0 0 1px rgba(0,0,0,0.12)}
.look[aria-checked="true"] .look-dot{outline:2px solid var(--color-text-primary);outline-offset:3px}
.look[aria-checked="true"] .look-name{color:var(--color-text-primary);font-weight:600}
/* iPhone leaves text you can edit out of the page's text size. */
.note-body{-webkit-text-size-adjust:inherit;padding:4px 8px 120px;outline:none;min-height:60vh;font-size:17px;line-height:1.6}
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
.backlinks{flex:none;max-height:35vh;overflow-y:auto;padding:0 calc(var(--pear-safe-right) + 12px) 8px calc(var(--pear-safe-left) + 12px);border-bottom:1px solid var(--color-divider)}
.folder-row{display:flex;align-items:center;gap:12px;min-height:52px}
.folder-row svg{flex:none;color:var(--color-text-secondary)}
.folder-row .name,.menu-item .name{flex:1;min-width:0}
.folder-row .name{font-weight:600;font-size:17px}
.folder-path{display:flex;flex-wrap:wrap;align-items:center;gap:2px;padding:0 4px 8px;color:var(--color-text-secondary);font-size:15px}
.folder-path>span{display:inline-flex;align-items:center;gap:2px;max-width:100%;overflow:hidden}
.folder-path button{min-height:40px;padding:0 4px;border:0;background:transparent;color:inherit;font:inherit;text-decoration:underline;text-underline-offset:3px}
.folder-path b{padding:0 4px;color:var(--color-text-primary);overflow:hidden;text-overflow:ellipsis}
.card.pickable{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}
.card.picked,.pane-list .card.picked{background:var(--color-primary-tint)}
.pick-bar{display:flex;align-items:center;gap:8px;margin:0 8px 8px;padding:4px 4px 4px 14px;border-radius:10px;background:var(--color-surface-elevated);font-weight:600}
.pick-bar .btn{flex:none;min-height:40px;padding:0 16px}
.ctx-backdrop{position:fixed;inset:0;z-index:30}
.ctx-menu{position:fixed;width:236px;max-height:70vh;overflow-y:auto;padding:6px;border-radius:12px;background:var(--color-surface-card);border:1px solid var(--color-border);box-shadow:var(--shadow)}
.ctx-menu .menu-item{min-height:44px;border-radius:8px;font-size:16px}
.ctx-menu .menu-item:hover{background:var(--color-surface-elevated)}
.ctx-menu .section{margin:4px 8px 6px}
.note-body .picture{display:flex;align-items:center;justify-content:center;width:100%;margin:8px 0;border-radius:10px;overflow:hidden;background:var(--color-surface-elevated);color:var(--color-text-muted);font-size:14px;min-height:48px}
.note-body .picture.loaded{background:transparent}
.note-body .picture img{display:block;width:100%;height:auto}
.note-body .picture.ProseMirror-selectednode{outline:3px solid var(--color-primary);outline-offset:2px}
.find-bar{flex:none;display:flex;flex-direction:column;gap:6px;padding:6px calc(var(--pear-safe-right) + 12px) 8px calc(var(--pear-safe-left) + 12px);border-bottom:1px solid var(--color-divider)}
.find-row{display:flex;align-items:center;gap:4px}
.find-row .field{flex:1;min-width:0;height:40px;border-radius:10px}
.find-row .btn{flex:none;width:124px;min-height:40px;padding:0 8px}
.find-end{flex:none;width:252px;display:flex;align-items:center;gap:4px}
.find-count{flex:1;min-width:0;text-align:center;color:var(--color-text-secondary);font-size:14px}
.find-row .icon-btn:disabled{opacity:.4}
.note-body .misspelled{text-decoration:underline wavy var(--color-error) 1px;text-underline-offset:3px;text-decoration-skip-ink:none}
.note-body .find-hit{background:var(--color-highlight);border-radius:2px}
.note-body .find-hit.current{background:var(--color-primary);color:var(--color-text-on-primary)}
.note-body hr{border:0;border-top:1px solid var(--color-divider);margin:16px 0}
.note-body p.is-editor-empty:first-child::before{content:attr(data-placeholder);color:var(--color-text-muted);float:left;height:0;pointer-events:none}
/* On a touch screen everything to tap is at least 44 px. */
@media (pointer:coarse){
.chip{height:44px;border-radius:22px}
.folder-path button,.pick-bar .btn,.find-row .btn,.notice .btn{min-height:44px}
.find-row .field{height:44px}
.note-body ul[data-type="taskList"] li{min-height:44px}
.note-body ul[data-type="taskList"] li>label{position:relative}
.note-body ul[data-type="taskList"] li>label::after{content:'';position:absolute;top:-12px;left:-14px;width:44px;height:44px}
}
@media (prefers-reduced-motion:reduce){*,*::before,*::after{animation-duration:1ms!important;animation-iteration-count:1!important;transition-duration:1ms!important}}
`

export function injectGlobalStyles () {
  const style = document.createElement('style')
  style.textContent = FONT_CSS + THEME_VARS + LOOK_VARS + MIDNIGHT_VARS + BASE
  document.head.appendChild(style)
}

const THEME_KEY = 'pearnote:theme'
export const loadTheme = () => { try { return localStorage.getItem(THEME_KEY) || 'phone' } catch { return 'phone' } }
export function setTheme (choice) {
  try { localStorage.setItem(THEME_KEY, choice) } catch {}
  const dark = choice === 'dark' || (choice === 'phone' && window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches)
  document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light')
  // The phone's status bar icons follow the theme shown, not the phone's.
  import('./ipc.js').then(({ call }) => call('shell:theme', { dark })).catch(() => {})
}

export const LOOKS = [['pear', 'Pear', '#3f6b1f'], ['sea', 'Sea', '#1f5f8b'], ['paper', 'Paper', '#8a4b22'], ['slate', 'Slate', '#3d4650']]
const LOOK_KEY = 'pearnote:look'
export const loadLook = () => { try { return localStorage.getItem(LOOK_KEY) || 'pear' } catch { return 'pear' } }
export function setLook (look) {
  try { localStorage.setItem(LOOK_KEY, look) } catch {}
  document.documentElement.setAttribute('data-look', look)
}

const MIDNIGHT_KEY = 'pearnote:midnight'
export const loadMidnight = () => { try { return localStorage.getItem(MIDNIGHT_KEY) === 'on' } catch { return false } }
export function setMidnight (on) {
  try { localStorage.setItem(MIDNIGHT_KEY, on ? 'on' : 'off') } catch {}
  document.documentElement.toggleAttribute('data-midnight', on)
}

export const TAG_COLOURS = { grey: '#8a8f84', green: '#4f9a3a', blue: '#3a7bd5', purple: '#8a5ad8', red: '#d6453d', orange: '#e08a2c', yellow: '#d8b11c' }
