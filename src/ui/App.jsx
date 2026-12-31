// PearNote's screens: the notes list (search, tags, pinned first), one note,
// and the trash. Slice 1: one person, one device (PLAN.md).

import { Fragment, useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, MagnifyingGlass, Plus, PushPin, Tag, DotsThreeVertical, Trash, X, Check, ShareNetwork, ArrowCounterClockwise, Export, PencilSimple, FilePdf, FileDoc, FileText, DownloadSimple, Devices, Desktop, Users, Link, Globe, Gear, Info, CaretRight, CaretDown, FolderSimple, Eye, EyeSlash, CalendarBlank, CopySimple, ClockCounterClockwise, TextAlignLeft, LinkSimple, CheckSquare, BookOpen, Folder, FolderSimplePlus, FolderOpen } from '@phosphor-icons/react'
import { useFolders, useMenuPress, FolderRow, FolderPath, FolderNameSheet, FolderPicker, DeleteFolderSheet } from './Folders.jsx'
import { phraseShown } from './phraseNudge.js'
import { call, on } from './ipc.js'
import { useHidden, setHidden } from './hidden.js'
import { setTheme, loadTheme, TAG_COLOURS, LOOKS, setLook, loadLook, setMidnight, loadMidnight } from './theme.js'
import { DictionarySheet } from './spelling.jsx'
import Editor, { toB64, fromB64, baseExtensions } from './Editor.jsx'
import { generateHTML } from '@tiptap/core'
import * as Y from 'yjs'
import { yXmlFragmentToProsemirrorJSON } from '@tiptap/y-tiptap'
import { markdownOf, exportAll, exportNote, importFiles, importFolder, noteState, copyState } from './transfer.js'
import DevicesScreen, { Sheet, nameSelfOnce } from './Devices.jsx'
import { closeTop, onBackStackChange, backStackDepth } from './backStack.js'
import { setOpener, titleOf } from './noteLink.js'
import { isDesktop, ThisComputer, UpdateBar } from './Desktop.jsx'
import { ShareSheet, JoinSheet } from './Share.jsx'
import { SeederSection } from './Seeder.jsx'
import AboutScreen from './About.jsx'
import FirstRun, { firstRunDone, markDone } from './Onboarding.jsx'
import WhatsNew, { readWhatsNew } from './WhatsNew.jsx'
import { Avatar, makeAvatar } from './Avatar.jsx'
import { flush, forget, useUnsaved } from './unsaved.js'
import { tell, tryTo, FailedPopup } from './Failed.jsx'
import { ROUTE } from './screenshot.js'

const when = (ms) => {
  const d = new Date(ms)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return d.toLocaleDateString([], { month: 'short', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() ? { year: 'numeric' } : {}) })
}

// A reply to an older call is dropped, so typing fast never leaves the list
// showing an earlier search. `q` is the search the list shown is for.
function useNotes ({ trash, tag, q, vault = null }) {
  const [notes, setNotes] = useState(null)
  const [shown, setShown] = useState(null)
  const [error, setError] = useState(null)
  const last = useRef(0)
  const load = useCallback(() => {
    const n = ++last.current
    call('note:list', vault ? { trash, tag, q, vault } : { trash, tag, q }).then((r) => { if (n !== last.current) return; setNotes(r); setShown(q); setError(null) }).catch((e) => { if (n === last.current) setError(e.message) })
  }, [trash, tag, q, vault])
  useEffect(() => { load(); return on('group:updated', load) }, [load])
  return { notes, error, reload: load, q: shown }
}

// What is typed shows at once; the search follows when it pauses, or right
// away on a key that acts on the notes found (`onKeyDown` gets those keys).
const SEARCH_PAUSE_MS = 150
function SearchBox ({ q, onSearch, autoFocus, onKeyDown }) {
  const [text, setText] = useState(q)
  const sent = useRef(q)
  const send = (t) => { sent.current = t; onSearch(t) }
  useEffect(() => { if (q !== sent.current) { sent.current = q; setText(q) } }, [q])
  useEffect(() => {
    if (text === sent.current) return
    if (!text) { send(''); return }
    const t = setTimeout(() => send(text), SEARCH_PAUSE_MS)
    return () => clearTimeout(t)
  }, [text])
  const keys = onKeyDown && ((e) => { if (text !== sent.current && ['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) send(text); onKeyDown(e) })
  return (
    <label className='search'>
      <MagnifyingGlass size={20} />
      <input type='search' placeholder='Search notes' value={text} onChange={(e) => setText(e.target.value)} aria-label='Search notes' autoFocus={autoFocus} onKeyDown={keys} />
      {text && <button className='icon-btn' aria-label='Clear search' onClick={() => setText('')}><X size={18} /></button>}
    </label>
  )
}

// Vaults (proposals/2026-12-16-vaults.md). The open vault's theme, once it
// has one, is put on the page here, so a change on another device shows.
function useVaults () {
  const [vaults, setVaults] = useState([])
  const load = useCallback(() => call('vault:list').then((list) => {
    setVaults(list)
    const cur = list.find((v) => v.current)
    if (cur && cur.theme && cur.theme !== loadTheme()) setTheme(cur.theme)
    if (cur && cur.look !== loadLook()) setLook(cur.look)
    return list
  }).catch(() => []), [])
  useEffect(() => { load(); return on('group:updated', load) }, [load])
  return { vaults, current: vaults.find((v) => v.current) || null, reload: load }
}

// Pick the vault to work in, or make a new one.
function VaultSheet ({ vaults, onPick, onCreate, onClose }) {
  const [name, setName] = useState(null)
  const [error, setError] = useState(null)
  const create = async () => {
    try { await onCreate(name) } catch (e) { setError(e.message) }
  }
  return (
    <Sheet title='Vaults' onClose={onClose}>
      {vaults.map((v) => (
        <button key={v.id} className='menu-item' aria-current={v.current ? 'true' : undefined} onClick={() => onPick(v.id)}>
          <span style={{ flex: 1 }}>{v.name || 'Vault'}</span>{v.current && <Check size={20} />}
        </button>
      ))}
      {name === null
        ? <button className='menu-item' onClick={() => setName('')}><Plus size={22} /> New vault</button>
        : <>
          <input className='field' aria-label='Vault name' placeholder='Vault name' value={name} maxLength={60} autoFocus onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') create() }} style={{ width: '100%', marginTop: 8 }} />
          {error && <p className='muted tight'>{error}</p>}
          <div className='btn-pair'><button className='btn' disabled={!name.trim()} onClick={create}>Create vault</button></div>
        </>}
    </Sheet>
  )
}

function useTags () {
  const [tags, setTags] = useState([])
  const load = useCallback(() => { call('tag:list').then(setTags).catch(() => {}) }, [])
  useEffect(() => { load(); return on('group:updated', load) }, [load])
  return { tags, reload: load }
}

// onMenu(x, y): a right-click, or a long press on a touch screen.
// folder: the folder to name on the card (in search and tag results).
function NoteCard ({ note, tags, folder, onOpen, current, picked, onMenu }) {
  const named = note.tags.map((t) => tags.find((x) => x.id === t)).filter(Boolean)
  return (
    <button className={'card' + (onMenu ? ' pickable' : '') + (picked ? ' picked' : '')} aria-current={current || undefined} aria-pressed={picked || undefined} {...useMenuPress(onOpen, onMenu)}>
      <div className='card-title'>{note.title || 'Untitled'}</div>
      {note.snippet && <div className='card-snippet'>{note.snippet}</div>}
      <div className='card-meta'>
        <span>{when(note.updated)}</span>
        {note.shared && !note.alone && <span className='row' aria-label='Shared'><Users size={16} /></span>}
        {folder && <span className='row' aria-label={'In folder ' + folder.name}><Folder size={16} /> {folder.name}</span>}
        {named.map((t) => <span key={t.id} className='row'><span className='dot' style={{ background: TAG_COLOURS[t.colour] || TAG_COLOURS.grey }} /> {t.name}</span>)}
      </div>
    </button>
  )
}

function TagPicker ({ note, tags, reloadTags, onClose }) {
  const [name, setName] = useState('')
  const [on, setOn] = useState(new Set(note.tags))
  const toggle = (id) => tryTo(async () => {
    const next = !on.has(id)
    await call('note:tag', { id: note.id, tag: id, on: next })
    const s = new Set(on); next ? s.add(id) : s.delete(id); setOn(s)
  })
  const add = () => {
    if (!name.trim()) return
    const colours = Object.keys(TAG_COLOURS)
    let id // made once, also when tagging the note has to be tried again
    tryTo(async () => {
      id = id || (await call('tag:create', { name: name.trim(), colour: colours[(tags.length + 1) % colours.length] })).id
      await call('note:tag', { id: note.id, tag: id, on: true })
      setOn(new Set([...on, id])); setName(''); reloadTags()
    })
  }
  return (
    <Sheet title='Tags' onClose={onClose}>
      {tags.map((t) => (
        <button key={t.id} className='menu-item' onClick={() => toggle(t.id)} aria-pressed={on.has(t.id)}>
          <span className='dot' style={{ background: TAG_COLOURS[t.colour] || TAG_COLOURS.grey }} />
          <span style={{ flex: 1 }}>{t.name}</span>
          {on.has(t.id) && <Check size={20} />}
        </button>
      ))}
      <div className='row' style={{ marginTop: 12 }}>
        <input className='field' placeholder='New tag' value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button className='icon-btn' aria-label='Add tag' onClick={add}><Plus size={22} /></button>
      </div>
    </Sheet>
  )
}

function ManageTags ({ tags, reloadTags, onClose }) {
  const [editing, setEditing] = useState(null)
  const [name, setName] = useState('')
  const [deleting, setDeleting] = useState(null)
  const save = () => tryTo(async () => { if (name.trim()) await call('tag:rename', { id: editing, name: name.trim() }); setEditing(null); reloadTags() })
  return (
    <Sheet title='Tags' onClose={onClose}>
      {!tags.length && <p className='empty' style={{ padding: 16 }}>No tags yet. Add one from a note's tag button.</p>}
      {tags.map((t) => deleting === t.id
        ? (
          <div key={t.id} style={{ padding: '8px 0' }}>
            <p className='muted' style={{ margin: '0 0 8px' }}>Delete the tag {t.name}? It comes off every note. The notes stay.</p>
            <div className='btn-pair'>
              <button className='btn secondary' onClick={() => setDeleting(null)}>Cancel</button>
              <button className='btn danger' data-haptic='warn' onClick={() => tryTo(async () => { await call('tag:delete', { id: t.id }); setDeleting(null); reloadTags() })}>Delete</button>
            </div>
          </div>
          )
        : (
        <div key={t.id} className='tag-row'>
          <span className='dot' style={{ background: TAG_COLOURS[t.colour] || TAG_COLOURS.grey }} />
          {editing === t.id
            ? <input className='field name' autoFocus value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') save() }} onBlur={save} />
            : <button className='menu-item name' onClick={() => { setEditing(t.id); setName(t.name) }}>{t.name}</button>}
          <button className='icon-btn' aria-label={'Delete ' + t.name} onClick={() => setDeleting(t.id)}><Trash size={20} /></button>
        </div>
          ))}
    </Sheet>
  )
}

function ListMenu ({ onToday, onTemplates, onFolder, onTrash, onTags, onJoin, onSettings, onAbout, onClose, nudge }) {
  return (
    <Sheet title='PearNote' onClose={onClose}>
      <button className='menu-item' onClick={onToday}><CalendarBlank size={22} /> Today's note</button>
      <button className='menu-item' onClick={onTemplates}><CopySimple size={22} /> New from template</button>
      <button className='menu-item' onClick={onFolder}><FolderSimplePlus size={22} /> New folder</button>
      <button className='menu-item' onClick={onTags}><Tag size={22} /> Tags</button>
      <button className='menu-item' onClick={onTrash}><Trash size={22} /> Trash</button>
      <button className='menu-item' onClick={onJoin}><Link size={22} /> Open a shared note</button>
      <button className='menu-item' onClick={onSettings}><Gear size={22} /> Settings{nudge && <span className='nudge-dot' aria-label='Write down your recovery phrase' />}</button>
      <button className='menu-item' onClick={onAbout}><Info size={22} /> About</button>
    </Sheet>
  )
}

// Your name and picture (proposals/2026-12-14-profiles.md): your devices and
// the people you share a note with see them.
function ProfileSection ({ onNotice }) {
  const [p, setP] = useState(null)
  const [name, setName] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => call('profile:get').then((r) => { setP(r); setName(r.name) }).catch(() => {})
  useEffect(() => { load() }, [])
  const save = async (patch) => {
    setBusy(true)
    try { await call('profile:set', patch); await load() } catch (e) { onNotice(e.message) } finally { setBusy(false) }
  }
  const saveName = () => { if (p && name.trim() !== p.name) save({ name: name.trim() }) }
  // Leaving Settings while still typing keeps the name too.
  const unsaved = useRef(null)
  unsaved.current = p && name.trim() !== p.name ? name.trim() : null
  useEffect(() => () => { if (unsaved.current !== null) call('profile:set', { name: unsaved.current }).catch(() => {}) }, [])
  const pickPhoto = async () => {
    const r = await call('shell:pickPicture').catch((e) => ({ error: e.message }))
    if (!r || r.canceled) return
    if (r.error) return onNotice(r.error)
    try {
      const bytes = Uint8Array.from(atob(r.base64), (c) => c.charCodeAt(0))
      await save({ avatar: await makeAvatar(new Blob([bytes], { type: r.mime })) })
    } catch (e) { onNotice(e.message) }
  }
  if (!p) return null
  const src = p.avatar ? 'data:' + p.avatar.mime + ';base64,' + p.avatar.data : null
  return (
    <>
      <div className='section'>Profile</div>
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 12, padding: '8px 8px 4px' }}>
        <Avatar name={name} identity={null} src={src} size={88} />
        <input className='field' aria-label='Your name' placeholder='Your name' value={name} maxLength={60} onChange={(e) => setName(e.target.value)} onBlur={saveName} onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur() }} style={{ width: '100%', textAlign: 'center' }} />
        <div className='btn-pair' style={{ width: '100%' }}>
          <button className='btn secondary' disabled={busy} onClick={pickPhoto}>{src ? 'Change photo' : 'Add a photo'}</button>
          {src && <button className='btn secondary' disabled={busy} onClick={() => save({ avatar: null })}>Remove photo</button>}
        </div>
        <p className='muted' style={{ margin: 0 }}>Your other devices and the people you share a note with see your name and photo.</p>
      </div>
    </>
  )
}

// Settings, in sections as in the sibling apps: profile, devices and sync,
// your notes (export and import), the open vault's name and its appearance.
function SettingsScreen ({ onBack, onDevices }) {
  const [sheet, setSheet] = useState(null)
  const [notice, setNotice] = useState(null)
  const [theme, setThemeChoice] = useState(loadTheme())
  const [midnight, setMidnightOn] = useState(loadMidnight)
  // The open vault's name and theme (proposals/2026-12-16-vaults.md).
  const { vaults, current: vault, reload: reloadVaults } = useVaults()
  const [vaultName, setVaultName] = useState(null)
  // Saved on Enter and again on leaving the box: sent once.
  const sentName = useRef(null)
  useEffect(() => { if (vault) { setVaultName(vault.name); sentName.current = null; if (vault.theme) setThemeChoice(vault.theme) } }, [vault && vault.id, vault && vault.name, vault && vault.theme])
  const saveVaultName = () => {
    if (!vault || vaultName === null || vaultName.trim() === vault.name || vaultName.trim() === sentName.current) return
    if (!vaultName.trim()) { setVaultName(vault.name); return }
    sentName.current = vaultName.trim()
    call('vault:set', { vault: vault.id, name: vaultName }).then(reloadVaults).catch((e) => setNotice(e.message))
  }
  const pickLook = (k) => {
    setLook(k)
    if (vault) call('vault:set', { vault: vault.id, look: k }).then(reloadVaults).catch((e) => setNotice(e.message))
  }
  const pick = (t) => {
    setTheme(t); setThemeChoice(t)
    if (vault) call('vault:set', { vault: vault.id, theme: t }).then(reloadVaults).catch((e) => setNotice(e.message))
  }
  const row = (icon, label, onClick) => <button className='menu-item' onClick={onClick}>{icon}<span style={{ flex: 1 }}>{label}</span><CaretRight size={20} /></button>
  // The notice is at the top; Import and Export are further down.
  const scroller = useRef(null)
  useEffect(() => { if (notice) scroller.current.scrollTo(0, 0) }, [!!notice])
  const doExport = async () => {
    try { const n = await exportAll(); setNotice(n + (n === 1 ? ' note' : ' notes') + ' exported.') } catch (e) { setNotice('Could not export. ' + e.message) }
  }
  const doImport = async (folder) => {
    try {
      const picked = await call(folder ? 'shell:pickFolder' : 'shell:pickFiles')
      if (!picked || picked.canceled) return
      setNotice('Importing...')
      const progress = (what, n, of) => setNotice(what + ' ' + n + ' of ' + of + '...')
      const { notes: n, skipped, tooBig } = await (folder ? importFolder(picked, progress) : importFiles(picked.files, progress))
      setNotice((n ? n + (n === 1 ? ' note' : ' notes') + ' imported.' : tooBig.length ? 'Nothing was imported.' : 'No Markdown or text files found.') + (tooBig.length ? ' Too big for a note: ' + tooBig.slice(0, 5).join(', ') + (tooBig.length > 5 ? ' and ' + (tooBig.length - 5) + ' more' : '') + '.' : '') + (skipped ? ' ' + skipped + (skipped === 1 ? ' other file was' : ' other files were') + ' left out.' : ''))
    } catch (e) { setNotice('Could not import. ' + e.message) }
  }
  return (
    <div className='app'>
      <div className='bar'>
        <button className='icon-btn' aria-label='Back' onClick={onBack}><ArrowLeft size={24} /></button>
        <h1>Settings</h1>
      </div>
      <div className='scroll' ref={scroller}>
        {notice && <button className='notice' onClick={() => setNotice(null)}>{notice}</button>}
        <ProfileSection onNotice={setNotice} />
        <div className='section'>This vault</div>
        <div style={{ marginTop: 8, padding: '0 8px' }}>
          <input className='field' aria-label='Vault name' placeholder='Vault name' value={vaultName ?? ''} maxLength={60} onChange={(e) => setVaultName(e.target.value)} onBlur={saveVaultName} onKeyDown={(e) => { if (e.key === 'Enter') { saveVaultName(); e.target.blur() } }} style={{ width: '100%' }} />
        </div>
        {/* The vault's look (proposals/2026-12-16-vault-looks.md). */}
        <div className='looks' role='radiogroup' aria-label='Look'>
          {LOOKS.map(([k, label, colour]) => (
            <button key={k} role='radio' aria-checked={(vault ? vault.look : loadLook()) === k} aria-label={label} className='look' onClick={() => pickLook(k)}>
              <span className='look-dot' style={{ background: colour }}>{(vault ? vault.look : loadLook()) === k && <Check size={18} weight='bold' color='#ffffff' />}</span>
              <span className='look-name'>{label}</span>
            </button>
          ))}
        </div>
        <div className='btn-pair' style={{ marginTop: 8, padding: '0 8px' }}>
          {[['phone', 'System'], ['light', 'Light'], ['dark', 'Dark']].map(([k, label]) => (
            <button key={k} className={'btn' + (theme === k ? '' : ' secondary')} onClick={() => pick(k)}>{label}</button>
          ))}
        </div>
        <button className='menu-item' aria-pressed={midnight} onClick={() => { setMidnight(!midnight); setMidnightOn(!midnight) }}>
          <span style={{ flex: 1 }}>Midnight</span>
          <span className='switch' aria-hidden='true' />
        </button>
        <p className='muted tight' style={{ margin: '0 16px 8px' }}>Dark mode on pure black, in every vault. On this device only.</p>
        <button className='menu-item' onClick={doExport}><Export size={22} /> Export this vault</button>
        <button className='menu-item' onClick={() => doImport(false)}><DownloadSimple size={22} /> Import Markdown notes</button>
        <button className='menu-item' onClick={() => doImport(true)}><Folder size={22} /> Import a folder</button>
        {vault && vault.id !== 'main' && <button className='menu-item danger' data-haptic='warn' onClick={() => setSheet('deleteVault')}><Trash size={22} /> Delete this vault</button>}
        <div className='section'>Writing</div>
        <FocusSwitch />
        {isDesktop() && row(<BookOpen size={22} />, 'Dictionary', () => setSheet('dictionary'))}
        <div className='section'>Devices and sync</div>
        {row(<Devices size={22} />, <>Your devices{!phraseShown() && <span className='nudge-dot' style={{ display: 'inline-block', marginLeft: 8 }} aria-hidden='true' />}</>, onDevices)}
        {!phraseShown() && <p className='muted tight' style={{ margin: '0 16px 8px' }}>Write down your recovery phrase, so you can get your notes back if you lose this device.</p>}
        {row(<Globe size={22} />, 'Connection', () => setSheet('connection'))}
        {isDesktop() && row(<Desktop size={22} />, 'This computer', () => setSheet('computer'))}
        {!isDesktop() && <LockSwitch />}
        {vaults.length > 1 && <p className='muted tight' style={{ margin: '8px 16px' }}>Devices still on PearNote 1.0.0 show only Notes.</p>}
      </div>
      {sheet === 'deleteVault' && vault && (
        <Sheet title={'Delete ' + (vault.name || 'this vault') + '?'} onClose={() => setSheet(null)}>
          <p style={{ textAlign: 'center' }}>Its notes go to the trash on all your devices. You can restore the vault from there for 30 days.</p>
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => setSheet(null)}>Keep</button>
            <button className='btn danger' data-haptic='warn' onClick={() => { setSheet(null); tryTo(async () => { await call('vault:delete', { vault: vault.id }); reloadVaults() }) }}>Delete</button>
          </div>
        </Sheet>
      )}
      {sheet === 'dictionary' && <DictionarySheet vault={vault} onClose={() => setSheet(null)} />}
      {sheet === 'computer' && <Sheet title='This computer' onClose={() => setSheet(null)}><ThisComputer /></Sheet>}
      {sheet === 'connection' && <Sheet title='Connection' onClose={() => setSheet(null)}><Connection /><SeederSection /></Sheet>}
    </div>
  )
}

// Focus mode (Settings > Writing), this device only: while a note is open,
// the notes list and the bars around the note are hidden until the pointer
// moves over them or they are tapped.
const FOCUS_KEY = 'pearnote:focus'
const loadFocus = () => { try { return localStorage.getItem(FOCUS_KEY) === 'on' } catch { return false } }
function saveFocus (on) {
  try { localStorage.setItem(FOCUS_KEY, on ? 'on' : 'off') } catch {}
  window.dispatchEvent(new Event('pearnote:focus'))
}
// `hidden`: a part hidden with its eye button, which then slides or fades
// back the same way when the pointer is over it or it is tapped.
function useFocusMode (active, hidden = false) {
  const [on, setOn] = useState(loadFocus)
  useEffect(() => { const f = () => setOn(loadFocus()); window.addEventListener('pearnote:focus', f); return () => window.removeEventListener('pearnote:focus', f) }, [])
  const hiding = on && active
  useEffect(() => {
    document.documentElement.classList.toggle('focus-mode', hiding)
    if (!hiding && !hidden) return
    let timer
    // A part being typed in (the list's search) stays until focus leaves it;
    // a clicked note or button in it does not keep it.
    const typing = (e) => { const a = document.activeElement; return !!a && e.contains(a) && (a.tagName === 'INPUT' || a.tagName === 'TEXTAREA') }
    const hideAll = () => document.querySelectorAll('.revealed').forEach((e) => { if (!typing(e)) e.classList.remove('revealed') })
    // The list slides away 1.5 s after the pointer or focus leaves it; a bar
    // fades sooner.
    const later = () => setTimeout(hideAll, document.querySelector('.pane-list.revealed') ? 1500 : 400)
    // The list first: its own bar is part of it.
    const zone = (t) => { const z = t.closest?.('.pane-list') || t.closest?.('.bar, .toolbar'); return z && (hiding || z.classList.contains('pane-hidden')) ? z : null }
    const over = (e) => {
      const z = zone(e.target)
      clearTimeout(timer)
      // A part just hidden with its eye stays hidden until the mouse leaves it.
      if (z && z.dataset.quiet && e.pointerType === 'mouse') return
      document.querySelectorAll('[data-quiet]').forEach((x) => delete x.dataset.quiet)
      // A click or tap anywhere else hides what is shown at once.
      if (!z && e.type === 'pointerdown') { document.querySelectorAll('.revealed').forEach((x) => x.classList.remove('revealed')); return }
      if (z) {
        document.querySelectorAll('.revealed').forEach((x) => { if (x !== z) x.classList.remove('revealed') })
        z.classList.add('revealed')
        // A tap shows it for a few seconds; the pointer, while it is there.
        if (e.pointerType !== 'mouse') timer = setTimeout(hideAll, 4000)
      } else if (e.pointerType === 'mouse') timer = later()
    }
    const left = (e) => { if (e.target.closest?.('.revealed') && !e.relatedTarget?.closest?.('.revealed')) { clearTimeout(timer); timer = later() } }
    document.addEventListener('pointerover', over)
    document.addEventListener('pointerdown', over)
    document.addEventListener('focusout', left)
    return () => { clearTimeout(timer); document.removeEventListener('pointerover', over); document.removeEventListener('pointerdown', over); document.removeEventListener('focusout', left); document.querySelectorAll('.revealed').forEach((x) => x.classList.remove('revealed')) }
  }, [hiding, hidden])
  return on
}

function FocusSwitch () {
  const on = useFocusMode(false)
  return (
    <>
      <button className='menu-item' aria-pressed={on} onClick={() => saveFocus(!on)}>
        <span style={{ flex: 1 }}>Focus mode</span>
        <span className='switch' aria-hidden='true' />
      </button>
      <p className='muted tight' style={{ margin: '0 16px 8px' }}>Hides the notes list and the toolbars (on a phone, while a note is open). Move the pointer over them, or tap where they were, to bring them back. On this device only.</p>
    </>
  )
}

// "Lock PearNote", phones only. The shell owns it (src/AppLock.tsx): only the shell can
// cover the notes before the page draws anything.
function LockSwitch () {
  const [on, setOn] = useState(false)
  useEffect(() => { call('shell:lock:get').then((r) => setOn(r.on)).catch(() => {}) }, [])
  const flip = () => tryTo(async () => {
    const r = await call('shell:lock:set', { on: !on })
    setOn(r.on)
    if (!r.available) tell('Your phone has no screen lock', 'Set up a code, a fingerprint or your face in your phone\'s settings first. Then you can turn this on.')
  })
  return (
    <>
      <div className='section'>Privacy</div>
      <button className='menu-item' aria-pressed={on} onClick={flip}>
        <span style={{ flex: 1 }}>Lock PearNote</span>
        <span className='switch' aria-hidden='true' />
      </button>
      <p className='muted tight' style={{ margin: '0 16px 8px' }}>Asks for your phone's own unlock (fingerprint, face or code) when you open PearNote or come back after a minute. Anyone who knows your phone's code can still get in. On this device only.</p>
    </>
  )
}

// Today's date as the daily note's title, 2026-12-14 (as Obsidian names them).
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }

// Opens today's note, making it first if there is none.
// A new note with this content. The content is ready before the note is
// made, and a note whose content could not be saved is removed again, so a
// failure leaves no empty note behind.
async function newNoteWith (data, vault = null, folder = null) {
  const { id } = await call('note:create', { vault, folder })
  try { await call('note:update', { id, data }) } catch (e) { await call('note:purge', { id }).catch(() => {}); throw e }
  return id
}

async function openToday (onOpen, folder) {
  const title = today()
  const found = (await call('note:list')).find((n) => n.title === title)
  if (found) return onOpen(found.id)
  onOpen(await newNoteWith(toB64(noteState('# ' + title + '\n', '')), null, folder))
}

// Templates are notes tagged Template. Picking one makes a new note with a
// copy of its content (not its tags) and opens it.
function TemplatesSheet ({ tags, folder, onClose, onOpen, onError }) {
  const tag = tags.find((t) => t.name.trim().toLowerCase() === 'template')
  const [list, setList] = useState(tag ? null : [])
  useEffect(() => { if (tag) call('note:list', { tag: tag.id }).then(setList).catch(() => setList([])) }, [tag && tag.id])
  // The copy's pictures go under the notebook, where a new note lives.
  const use = async (from) => {
    try {
      const { state } = await call('note:open', { id: from })
      onOpen(await newNoteWith(toB64(copyState((await call('picture:rehome', { note: null, state })).state)), null, folder))
    } catch (e) { onError('Could not copy the template. ' + e.message) }
  }
  return (
    <Sheet title='New from template' onClose={onClose}>
      {list && !list.length && <p className='muted tight'>Tag a note Template and it shows here. Pick it to start a new note with a copy of it.</p>}
      {list && list.map((n) => <button key={n.id} className='menu-item' data-haptic='success' onClick={() => use(n.id)}><CopySimple size={22} /> {n.title || 'Untitled'}</button>)}
      <div className='btn-pair'><button className='btn secondary' onClick={onClose}>Close</button></div>
    </Sheet>
  )
}

// onGone(ids, trashed): notes moved away or to the trash from the list's menu.
// folder, setFolder: the open folder's id, or null.
function NotesList ({ folder: folderId, setFolder, onOpen, onNew, onTrash, onSettings, onAbout, onSwitched, current, trashed, onTrashedDone, onGone, bringing }) {
  const listHidden = useHidden('list')
  // Store screenshot mode can start with a search typed (screenshot.js).
  const [q, setQ] = useState(ROUTE?.q || '')
  const [tag, setTag] = useState(null)
  const [menu, setMenu] = useState(null)
  const [notice, setNotice] = useState(null)
  const { tags, reload: reloadTags } = useTags()
  const { notes: all, error, reload } = useNotes({ trash: false, tag, q })
  const { folders, ready, reload: reloadFolders } = useFolders()
  const folder = folders.find((f) => f.id === folderId) || null
  // Search and tags look in the whole vault.
  const wholeVault = !!(q || tag)
  const notes = ready && all && (wholeVault ? all : all.filter((n) => n.folder === (folder ? folder.id : null)))
  const subfolders = wholeVault ? [] : folders.filter((f) => f.parent === (folder ? folder.id : null))
  const goTo = (id) => { clearPick(); setFolder(id); scroller.current?.scrollTo(0, 0) }
  const scroller = useRef(null)
  const [folderMenu, setFolderMenu] = useState(null) // { x, y, folder }
  const [folderSheet, setFolderSheet] = useState(null) // { kind, folder?, ids? }
  const foldersChanged = () => { setFolderSheet(null); reloadFolders(); reload() }
  const { vaults, current: vault, reload: reloadVaults } = useVaults()
  // A note from the old vault does not stay open beside the list.
  const switched = () => { setMenu(null); setTag(null); setQ(''); setFolder(null); reload(); reloadTags(); reloadFolders(); reloadVaults(); onSwitched?.() }
  const openVault = (id) => tryTo(async () => { await call('vault:open', { vault: id }); switched() })
  // Notes keeps the theme it had, so switching back to it brings that back.
  const newVault = async (name) => {
    const main = vaults.find((v) => v.id === 'main')
    if (main && !main.theme) await call('vault:set', { vault: 'main', theme: loadTheme() })
    await call('vault:create', { name, theme: loadTheme() })
    switched()
  }
  // Once there is a note to lose (src/ui/phraseNudge.js).
  const nudge = !phraseShown() && !!all && all.length > 0
  const [restored, setRestored] = useState(false)
  useEffect(() => { call('notebook:status').then((r) => { if (r && r.removed) setNotice('This device was removed from your notebook. It keeps the notes it had but gets no new changes.') }).catch(() => {}) }, [])
  // Checked again whenever the notes reload: a restore from a seeder happens
  // while the list is open.
  useEffect(() => { call('notebook:status').then((r) => setRestored(!!(r && r.restored))).catch(() => {}) }, [all])
  // Notes picked for the right-click (or long-press) menu: Ctrl or Cmd+click
  // adds one, Shift+click a run, and after Select in the menu a plain click
  // or tap picks too.
  const [picked, setPicked] = useState([])
  const [selecting, setSelecting] = useState(false)
  const [renaming, setRenaming] = useState(null) // the note
  const [ctx, setCtx] = useState(null) // { x, y, step: 'main' | 'vaults' }
  const anchor = useRef(null)
  const ids = notes ? notes.map((n) => n.id) : []
  const chosen = notes ? notes.filter((n) => picked.includes(n.id)) : []
  const clearPick = () => { setPicked([]); setSelecting(false); setCtx(null) }
  const closeMenu = () => { setCtx(null); if (!selecting && picked.length <= 1) setPicked([]) }
  const tap = (e, id) => {
    if (e.shiftKey && ids.includes(anchor.current)) {
      const a = ids.indexOf(anchor.current)
      const b = ids.indexOf(id)
      setPicked(ids.slice(Math.min(a, b), Math.max(a, b) + 1))
      return
    }
    anchor.current = id
    if (e.ctrlKey || e.metaKey || selecting) { setPicked((p) => p.includes(id) ? p.filter((x) => x !== id) : [...p, id]); return }
    clearPick()
    onOpen(id)
  }
  const menuAt = (id, x, y) => {
    if (!picked.includes(id)) { setPicked([id]); anchor.current = id }
    setCtx({ x, y, step: 'main' })
  }
  useEffect(() => {
    if (!ctx && !folderMenu && !picked.length) return
    const f = (e) => { if (e.key === 'Escape') { if (folderMenu) setFolderMenu(null); else if (ctx) closeMenu(); else clearPick() } }
    window.addEventListener('keydown', f)
    return () => window.removeEventListener('keydown', f)
  })
  // The open note is closed first, so its last typing is saved before it moves.
  const act = async (fn, trash = false) => {
    const list = chosen.map((n) => n.id)
    clearPick()
    if (list.includes(current)) { onGone(list, false); await new Promise((resolve) => setTimeout(resolve, 50)); await flush(current) }
    await tryTo(async () => {
      try { for (const id of list) await fn(id) } finally { reload() }
      if (trash) onGone(list, true)
    })
  }
  const allPinned = chosen.length > 0 && chosen.every((n) => n.pinned)
  const here = vault ? vault.id : 'main'
  return (
    <div className='app'>
      <div className='bar'>
        <h1><button className='vault-title' aria-label={'Vault: ' + (vault ? vault.name || 'Vault' : 'Notes') + '. Change vault'} onClick={() => setMenu('vaults')}>{vault ? vault.name || 'Vault' : 'Notes'}<CaretDown size={20} weight='bold' /></button></h1>
        {listHidden
          ? <button className='icon-btn hide-list' aria-label='Show notes list' onClick={() => setHidden('list', false)}><Eye size={22} /></button>
          : <button className='icon-btn hide-list' aria-label='Hide notes list' onClick={(e) => { const z = e.currentTarget.closest('.pane-list'); z.dataset.quiet = '1'; z.classList.remove('revealed'); setHidden('list', true) }}><EyeSlash size={22} /></button>}
        <button className='icon-btn' aria-label='Menu' onClick={() => setMenu('main')}><DotsThreeVertical size={24} weight='bold' />{nudge && <span className='nudge-dot' aria-hidden='true' />}</button>
      </div>
      <div className='scroll' ref={scroller}>
        <SearchBox q={q} onSearch={setQ} />
        {tags.length > 0 && (
          <div className='chips'>
            <button className={'chip' + (!tag ? ' on' : '')} onClick={() => setTag(null)}>All</button>
            {tags.map((t) => (
              <button key={t.id} className={'chip' + (tag === t.id ? ' on' : '')} onClick={() => setTag(tag === t.id ? null : t.id)}>
                <span className='dot' style={{ background: TAG_COLOURS[t.colour] || TAG_COLOURS.grey }} />{t.name}
              </button>
            ))}
          </div>
        )}
        {folder && !wholeVault && <FolderPath folders={folders} current={folder} vaultName={vault ? vault.name || 'Vault' : 'Notes'} onGo={goTo} />}
        <UpdateBar />
        {!current && <UnsavedBar />}
        {notice && <button className='notice' onClick={() => setNotice(null)}>{notice}</button>}
        {trashed && (
          <div className='notice' style={{ display: 'flex', alignItems: 'center', gap: 12 }}>
            <span style={{ flex: 1, textAlign: 'left' }}>Moved to the trash.</span>
            <button className='btn secondary' style={{ flex: 'none', minHeight: 40, padding: '0 16px' }} data-haptic='success' onClick={() => tryTo(async () => { for (const id of [].concat(trashed)) await call('note:restore', { id }); onTrashedDone(); reload() })}><ArrowCounterClockwise size={18} /> Undo</button>
          </div>
        )}
        {bringing && <div className='notice' style={{ cursor: 'default' }}>Adding this {isDesktop() ? 'computer' : 'phone'}'s notes to your other device. Keep PearNote open on both.</div>}
        {restored && <Restored onDone={() => { setRestored(false); reload() }} />}
        {(selecting || picked.length > 1) && (
          <div className='pick-bar'>
            <span style={{ flex: 1 }}>{picked.length} selected</span>
            <button className='btn secondary' disabled={!chosen.length} onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setCtx({ x: r.left, y: r.bottom, step: 'main' }) }}>Actions</button>
            <button className='icon-btn' aria-label='Done selecting' onClick={clearPick}><X size={20} /></button>
          </div>
        )}
        {error && <p className='empty'>Could not load your notes. {error}</p>}
        {notes && !notes.length && !subfolders.length && !error && <p className='empty'>{wholeVault ? 'No notes match.' : folder ? 'Nothing in this folder yet. Tap + to write a note.' : 'No notes yet. Tap + to write one.'}</p>}
        {subfolders.map((f) => <FolderRow key={f.id} folder={f} onOpen={() => goTo(f.id)} onMenu={(x, y) => setFolderMenu({ x, y, folder: f })} />)}
        {notes && notes.map((n, i) => (
          <Fragment key={n.id}>
            {n.pinned && i === 0 && <div className='section'>Pinned</div>}
            {!n.pinned && i > 0 && notes[i - 1].pinned && <div className='section'>Other notes</div>}
            <NoteCard note={n} tags={tags} folder={wholeVault ? folders.find((f) => f.id === n.folder) : null} current={n.id === current} picked={picked.includes(n.id)} onOpen={(e) => tap(e, n.id)} onMenu={(x, y) => menuAt(n.id, x, y)} />
          </Fragment>
        ))}
      </div>
      <button className='fab' aria-label='New note' onClick={onNew}><Plus size={26} weight='bold' /></button>
      {ctx && chosen.length > 0 && (
        <CtxMenu x={ctx.x} y={ctx.y} onClose={closeMenu}>
            {chosen.length > 1 && <div className='section'>{chosen.length} notes</div>}
            {ctx.step === 'vaults' && vaults.length < 2 && <p className='muted tight' style={{ margin: '4px 8px 8px', fontSize: 14 }}>No other vault yet. Tap the vault name at the top to make one.</p>}
            {ctx.step === 'export'
              ? FORMATS.map(([format, label, Icon]) => <button key={format} className='menu-item' role='menuitem' onClick={() => { const { id } = chosen[0]; clearPick(); exportAs(id, format).then(setNotice) }}><Icon size={20} /> {label}</button>)
              : ctx.step === 'vaults'
              ? vaults.filter((v) => v.id !== here).map((v) => (
                <button key={v.id} className='menu-item' role='menuitem' onClick={() => act((id) => call('note:move', { id, vault: v.id }))}><FolderSimple size={20} /> {v.name || 'Vault'}</button>
              ))
              : (
                <>
                  <button className='menu-item' role='menuitem' onClick={() => act((id) => call('note:pin', { id, on: !allPinned }))}><PushPin size={20} /> {allPinned ? 'Unpin' : 'Pin'}</button>
                  {!selecting && <button className='menu-item' role='menuitem' onClick={() => { setSelecting(true); setCtx(null) }}><CheckSquare size={20} /> Select</button>}
                  {chosen.length === 1 && canRename(chosen[0]) && <button className='menu-item' role='menuitem' onClick={() => { setRenaming(chosen[0]); clearPick() }}><PencilSimple size={20} /> Rename</button>}
                  {chosen.length === 1 && <button className='menu-item' role='menuitem' onClick={() => setCtx({ ...ctx, step: 'export' })}><Export size={20} /> Export</button>}
                  <button className='menu-item' role='menuitem' onClick={() => { setFolderSheet({ kind: 'notes', ids: chosen.map((n) => n.id), at: chosen.every((n) => n.folder === chosen[0].folder) ? chosen[0].folder : undefined }); clearPick() }}><FolderOpen size={20} /> Move to folder</button>
                  <button className='menu-item' role='menuitem' onClick={() => setCtx({ ...ctx, step: 'vaults' })}><FolderSimple size={20} /> Move to vault</button>
                  <button className='menu-item danger' role='menuitem' data-haptic='warn' onClick={() => act((id) => call('note:trash', { id }), true)}><Trash size={20} /> Move to trash</button>
                </>
              )}
        </CtxMenu>
      )}
      {folderMenu && (
        <CtxMenu x={folderMenu.x} y={folderMenu.y} onClose={() => setFolderMenu(null)}>
          {[['rename', 'Rename', PencilSimple], ['move', 'Move to folder', FolderOpen], ['delete', 'Delete folder', Trash]].map(([kind, label, Icon]) => (
            <button key={kind} className={'menu-item' + (kind === 'delete' ? ' danger' : '')} role='menuitem' data-haptic={kind === 'delete' ? 'warn' : undefined} onClick={() => { setFolderSheet({ kind, folder: folderMenu.folder }); setFolderMenu(null) }}><Icon size={20} /> {label}</button>
          ))}
        </CtxMenu>
      )}
      {folderSheet?.kind === 'new' && <FolderNameSheet title={folder ? 'New folder in ' + folder.name : 'New folder'} action='Create' onClose={() => setFolderSheet(null)} onSave={async (name) => { await call('folder:create', { name, parent: folder ? folder.id : null }); foldersChanged() }} />}
      {folderSheet?.kind === 'rename' && <FolderNameSheet title='Rename folder' name={folderSheet.folder.name} action='Save' onClose={() => setFolderSheet(null)} onSave={async (name) => { await call('folder:set', { id: folderSheet.folder.id, name }); foldersChanged() }} />}
      {folderSheet?.kind === 'move' && <FolderPicker folders={folders} moving={folderSheet.folder.id} at={folderSheet.folder.parent} onClose={() => setFolderSheet(null)} onPick={async (parent) => { await call('folder:set', { id: folderSheet.folder.id, parent }); foldersChanged() }} />}
      {folderSheet?.kind === 'delete' && <DeleteFolderSheet folder={folderSheet.folder} folders={folders} onClose={() => setFolderSheet(null)} onDelete={() => tryTo(async () => { await call('folder:delete', { id: folderSheet.folder.id }); foldersChanged() })} />}
      {folderSheet?.kind === 'notes' && <FolderPicker folders={folders} at={folderSheet.at} onClose={() => setFolderSheet(null)} onPick={async (to) => { await call('note:folder', { ids: folderSheet.ids, folder: to }); foldersChanged() }} />}
      {renaming && <RenameSheet note={renaming} onClose={() => setRenaming(null)} onDone={() => { setRenaming(null); reload() }} />}
      {menu === 'main' && <ListMenu nudge={nudge} onClose={() => setMenu(null)} onToday={() => { setMenu(null); openToday(onOpen, folder?.id).catch((e) => setNotice(e.message)) }} onTemplates={() => setMenu('templates')} onFolder={() => { setMenu(null); setTag(null); setQ(''); setFolderSheet({ kind: 'new' }) }} onTrash={() => { setMenu(null); onTrash() }} onTags={() => setMenu('tags')} onSettings={() => { setMenu(null); onSettings() }} onAbout={() => { setMenu(null); onAbout() }} onJoin={() => setMenu('join')} />}
      {menu === 'join' && <JoinSheet onClose={() => setMenu(null)} onJoined={(nid) => { setMenu(null); reload(); onOpen(nid) }} />}
      {menu === 'templates' && <TemplatesSheet tags={tags} folder={folder?.id} onClose={() => setMenu(null)} onOpen={(id) => { setMenu(null); onOpen(id) }} onError={(m) => { setMenu(null); setNotice(m) }} />}
      {menu === 'tags' && <ManageTags tags={tags} reloadTags={reloadTags} onClose={() => setMenu(null)} />}
      {menu === 'vaults' && <VaultSheet vaults={vaults} onClose={() => setMenu(null)} onPick={openVault} onCreate={newVault} />}
    </div>
  )
}

// Only a click that starts on the backdrop closes it: lifting the finger
// after the long press that opened the menu must not.
function CtxMenu ({ x, y, onClose, children }) {
  return (
    <div className='ctx-backdrop' onPointerDown={(e) => { e.currentTarget.dataset.armed = '1' }} onClick={(e) => { if (e.currentTarget.dataset.armed) onClose() }} onContextMenu={(e) => { e.preventDefault(); onClose() }}>
      <div className='ctx-menu' role='menu' onClick={(e) => e.stopPropagation()} onPointerDown={(e) => e.stopPropagation()}
        style={{ ...(y > window.innerHeight / 2 ? { bottom: window.innerHeight - y } : { top: y }), left: Math.max(8, Math.min(x, window.innerWidth - 244)) }}>
        {children}
      </div>
    </div>
  )
}

// Notes restored from a seeder are read-only until another of your devices is
// online (core lets any device with the notebook's keys write once a writer
// is there), or you copy them here (src/restoring.js).
function Restored ({ onDone }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState(null)
  const edit = async () => {
    setBusy(true)
    setError(null)
    try { await call('restore:editHere'); onDone() } catch (e) { setError(e.message) } finally { setBusy(false) }
  }
  return (
    <div className='notice' style={{ cursor: 'default' }}>
      <p style={{ margin: '0 0 8px' }}>Restored from your seeder. You can edit here as soon as PearNote is open on another of your devices. If you lost them, tap Edit here to copy your notes onto this device.</p>
      {error && <p style={{ margin: '0 0 8px', color: 'var(--color-error)' }}>{error}</p>}
      <div className='btn-pair'>
        <button className='btn' disabled={busy} onClick={edit}>{busy ? 'Copying...' : 'Edit here'}</button>
      </div>
    </div>
  )
}

// "Connect anywhere" (wire protocol §10, src/relay.js): on by default.
function Connection () {
  const [on, setOn] = useState(null)
  useEffect(() => { call('relay:get').then((r) => setOn(!!r.useRelay)).catch(() => setOn(true)) }, [])
  const flip = async () => {
    const next = !on
    setOn(next)
    try { await call('relay:set', { on: next }) } catch { setOn(!next) }
  }
  return (
    <>
      <button className='menu-item' aria-pressed={!!on} disabled={on === null} onClick={flip}>
        <span style={{ flex: 1 }}>Connect anywhere</span>
        <span className='switch' aria-hidden='true' />
      </button>
      <p className='muted'>Your devices normally connect straight to each other. Some networks block that, and then your notes do not sync. With this on, PearNote sends the locked data through a PeerLoom relay instead. The relay cannot read your notes and keeps nothing. It only sees that two devices are talking and how much data passed. With this off, your devices only connect directly.</p>
    </>
  )
}

// Pick a note to link to (wire protocol §5).
// quick: typed into straight away (Ctrl+O, and [[ on a computer); the arrow
// keys move through the notes found, Enter takes the marked one, waiting for
// the search for what was typed if it is not back yet, and Escape closes.
// The first note whose title has what was typed is marked to start with.
// onCreate(title): when no note has the typed title, a last row makes one;
// it starts marked when no title has what was typed.
function LinkPicker ({ id, onPick, onClose, onCreate, title = 'Link to a note', quick = false }) {
  const [q, setQ] = useState('')
  const [enter, setEnter] = useState(false)
  const [sel, setSel] = useState(null)
  // `Vault name:` first searches that vault (proposals/2026-12-16-vaults.md
  // §6): the first other vault whose name starts with what was typed.
  const { vaults } = useVaults()
  const m = /^([^:]+):(.*)$/.exec(q)
  const pre = m ? m[1].trim().toLowerCase() : ''
  const target = pre ? vaults.find((v) => !v.current && (v.name || '').toLowerCase().startsWith(pre)) || null : null
  const query = target ? m[2].trim() : q
  const { notes, q: shownQ } = useNotes({ trash: false, tag: null, q: query, vault: target ? target.id : null })
  const list = (notes || []).filter((n) => n.id !== id)
  const ready = !!notes && shownQ === query
  const typed = (shownQ || '').trim()
  const lower = typed.toLowerCase()
  const create = !!onCreate && !!typed && !(notes || []).some((n) => (n.title || '').trim().toLowerCase() === lower)
  const count = list.length + (create ? 1 : 0)
  const start = list.findIndex((n) => (n.title || '').toLowerCase().includes(lower))
  const at = Math.min(sel ?? (start >= 0 ? start : create ? list.length : 0), count - 1)
  const marked = list[at]
  useEffect(() => setSel(null), [q])
  useEffect(() => {
    if (!enter || !ready) return
    setEnter(false)
    if (marked) onPick(marked.id)
    else if (create && at === list.length) onCreate(typed, target ? target.id : null)
  }, [enter, ready, at, marked && marked.id])
  useEffect(() => { if (quick) document.querySelector('.sheet .card[aria-current]')?.scrollIntoView({ block: 'nearest' }) }, [at])
  const onKeyDown = (e) => {
    if (e.key === 'Enter') setEnter(true)
    else if (e.key === 'Escape') { e.preventDefault(); onClose() }
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setSel(Math.max(0, Math.min(count - 1, at + (e.key === 'ArrowDown' ? 1 : -1))))
    }
  }
  return (
    <Sheet title={title} onClose={onClose}>
      <SearchBox q={q} onSearch={setQ} autoFocus={quick} onKeyDown={quick ? onKeyDown : undefined} />
      {notes && !list.length && !create && <p className='empty' style={{ padding: 16 }}>{q ? 'No notes match.' : 'No other notes yet.'}</p>}
      {list.map((n) => <button key={n.id} className='card' aria-current={quick && n === marked ? 'true' : undefined} onClick={() => onPick(n.id)}><div className='card-title'>{target ? target.name + ': ' : ''}{n.title || 'Untitled'}</div></button>)}
      {create && <button className='card' aria-current={quick && at === list.length ? 'true' : undefined} onClick={() => onCreate(typed, target ? target.id : null)}><div className='card-title'><Plus size={16} /> New note “{typed}”{target ? ' in ' + target.name : ''}</div></button>}
    </Sheet>
  )
}

// onBack is left out when there is nowhere to go back to (the wide layout);
// onClose leaves the note after it moves to the trash.
function NoteScreen ({ id, onBack, onClose = onBack, onOpen }) {
  // The links to this note show under the bar while its link button is on
  // (this device only).
  const linksOpen = useHidden('linksOpen')
  const [state, setState] = useState(null)
  const [editable, setEditable] = useState(true)
  const [meta, setMeta] = useState(null)
  const [sheet, setSheet] = useState(ROUTE?.sheet || null)
  const [error, setError] = useState(null)
  const { tags, reload: reloadTags } = useTags()
  const editorRef = useRef(null)
  // The vault the note is in, for Move to vault.
  const [vault, setVault] = useState('main')
  const { vaults } = useVaults()
  const { folders } = useFolders()
  useEffect(() => { call('note:open', { id }).then((r) => { setEditable(r.editable !== false); setVault(r.vault || 'main'); setState(r.state) }).catch((e) => setError(e.message)) }, [id])
  // Linked from and Mentioned in read every note, so they are asked for only
  // when another note changed, was added or went, or this one's title changed;
  // typing in this note alone does not ask again.
  const seen = useRef(null)
  const loadMeta = useCallback(() => {
    call('note:list').then((all) => {
      const me = all.find((n) => n.id === id) || null
      setMeta(me)
      const key = (me ? me.title : '') + '|' + all.filter((n) => n.id !== id).map((n) => n.id + '@' + n.rev).sort().join(',')
      if (key === seen.current) return
      seen.current = key
      loadBacklinks()
      loadMentions()
    }).catch(() => {})
  }, [id])
  useEffect(() => { seen.current = null; loadMeta(); return on('group:updated', loadMeta) }, [loadMeta])

  const [linkAt, setLinkAt] = useState(null)
  const [notice, setNotice] = useState(null)
  const [backlinks, setBacklinks] = useState([])
  const loadBacklinks = useCallback(() => { call('note:backlinks', { id }).then(setBacklinks).catch(() => {}) }, [id])
  // Notes that name this one without linking it.
  const [mentions, setMentions] = useState([])
  const loadMentions = useCallback(() => { call('note:mentions', { id }).then(setMentions).catch(() => {}) }, [id])
  const open = (to) => { editorRef.current?.flush(); onOpen(to) }
  useEffect(() => { setOpener(open); return () => setOpener(null) }, [id])

  const back = () => { editorRef.current?.flush(); onBack() }
  // The owner can change your role while the note is open.
  const canEdit = meta ? meta.shared !== 'viewer' && meta.shared !== 'removed' && !meta.readOnly : editable
  const share = () => {
    setSheet(null)
    tryTo(async () => {
      await flush(id)
      const r = await call('note:open', { id })
      await call('shell:share', { text: markdownOf(r, titleOf), title: meta?.title || 'Note' }).catch(() => {})
    })
  }
  return (
    <div className='app'>
      <div className='bar'>
        {onBack && <button className='icon-btn' aria-label='Back' onClick={back}><ArrowLeft size={24} /></button>}
        <h1 className='own-title'>{meta && meta.own ? meta.title : ''}</h1>
        {meta && <button className={'icon-btn' + (meta.pinned ? ' on' : '')} aria-label={meta.pinned ? 'Unpin' : 'Pin'} aria-pressed={meta.pinned} onClick={() => tryTo(() => call('note:pin', { id, on: !meta.pinned }).then(loadMeta))}><PushPin size={22} weight={meta.pinned ? 'fill' : 'regular'} /></button>}
        {meta && <button className='icon-btn' aria-label='Tags' onClick={() => setSheet('tags')}><Tag size={22} /></button>}
        {(backlinks.length > 0 || mentions.length > 0) && <button className={'icon-btn' + (linksOpen ? ' on' : '')} aria-label='Links to this note' aria-pressed={linksOpen} onClick={() => setHidden('linksOpen', !linksOpen)}><LinkSimple size={22} /></button>}
        <button className='icon-btn' aria-label='More' onClick={() => setSheet('more')}><DotsThreeVertical size={24} weight='bold' /></button>
      </div>
      {error && <p className='empty'>Could not open this note. {error}</p>}
      <UnsavedBar />
      {notice && <button className='notice' onClick={() => setNotice(null)}>{notice}</button>}
      {!canEdit && <p className='muted' style={{ margin: '0 16px', fontSize: 14 }}>{meta && meta.readOnly ? 'Restored from your seeder. You can read it here for now.' : meta && meta.shared === 'removed' ? 'You were removed from this note. You can read your copy.' : 'Shared with you to read. You can\'t edit it.'}</p>}
      {linksOpen && (backlinks.length > 0 || mentions.length > 0) && (
        <div className='backlinks'>
          {backlinks.length > 0 && <div className='section'>Linked from</div>}
          {backlinks.map((b) => <button key={b.id} className='card' onClick={() => open(b.id)}><div className='card-title'>{b.title || 'Untitled'}</div></button>)}
          {mentions.length > 0 && <div className='section'>Mentioned in</div>}
          {mentions.map((b) => <button key={b.id} className='card' onClick={() => open(b.id)}><div className='card-title'>{b.title || 'Untitled'}</div></button>)}
        </div>
      )}
      {state && <Editor id={id} state={state} editable={canEdit} editorRef={editorRef} onLinkPicker={setLinkAt} onNotice={setNotice} />}
      {linkAt && <LinkPicker id={id} quick={isDesktop()} onCreate={isDesktop() ? (t, v) => newNoteWith(toB64(noteState('# ' + t + '\n', '')), v).then((to) => { editorRef.current?.insertLink(linkAt, to); setLinkAt(null) }).catch((e) => setNotice(e.message)) : undefined} onClose={() => { const r = linkAt; setLinkAt(null); if (isDesktop()) editorRef.current?.editor?.commands.focus(r.to) }} onPick={(to) => { editorRef.current?.insertLink(linkAt, to); setLinkAt(null) }} />}
      {sheet === 'share' && meta && <ShareSheet id={id} shared={meta.shared} alone={meta.alone} onClose={() => setSheet(null)} onShared={loadMeta} onLeft={() => { setSheet(null); onClose() }} />}
      {sheet === 'tags' && meta && <TagPicker note={meta} tags={tags} reloadTags={reloadTags} onClose={() => { setSheet(null); loadMeta() }} />}
      {sheet === 'outline' && <OutlineSheet editorRef={editorRef} onClose={() => setSheet(null)} />}
      {sheet === 'versions' && <VersionsSheet id={id} editorRef={editorRef} onClose={() => setSheet(null)} />}
      {sheet === 'folder' && meta && <FolderPicker folders={folders} at={meta.folder} onClose={() => setSheet(null)} onPick={async (to) => { await call('note:folder', { ids: [id], folder: to }); setSheet(null); loadMeta() }} />}
      {sheet === 'move' && (
        <Sheet title='Move to vault' onClose={() => setSheet(null)}>
          {!(meta && meta.shared) && <p className='muted tight' style={{ textAlign: 'center' }}>Its version history stays behind.</p>}
          {vaults.filter((v) => v.id !== vault).map((v) => (
            <button key={v.id} className='menu-item' onClick={() => { setSheet(null); tryTo(async () => { await flush(id); await call('note:move', { id, vault: v.id }); onClose() }) }}><FolderSimple size={22} /> {v.name || 'Vault'}</button>
          ))}
        </Sheet>
      )}
      {sheet === 'export' && (
        <Sheet title='Export' onClose={() => setSheet(null)}>
          {FORMATS.map(([format, label, Icon]) => <button key={format} className='menu-item' onClick={() => { setSheet(null); flush(id).then(() => exportAs(id, format)).then(setNotice) }}><Icon size={22} /> {label}</button>)}
        </Sheet>
      )}
      {sheet === 'more' && (
        <Sheet onClose={() => setSheet(null)}>
          <button className='menu-item' onClick={() => setSheet('share')}><Users size={22} /> {meta && meta.shared && !meta.alone ? 'Shared with others' : 'Share with someone'}</button>
          <button className='menu-item' onClick={share}><ShareNetwork size={22} /> Share as Markdown</button>
          <button className='menu-item' onClick={() => setSheet('export')}><Export size={22} /> Export</button>
          <button className='menu-item' onClick={() => { setSheet(null); editorRef.current?.openFind(canEdit) }}><MagnifyingGlass size={22} /> {canEdit ? 'Find and replace' : 'Find in note'}</button>
          <button className='menu-item' onClick={() => setSheet('outline')}><TextAlignLeft size={22} /> Outline</button>
          {canEdit && <button className='menu-item' onClick={() => setSheet('versions')}><ClockCounterClockwise size={22} /> Version history</button>}
          {meta && <button className='menu-item' onClick={() => setSheet('folder')}><FolderOpen size={22} /> Move to folder</button>}
          {vaults.length > 1 && <button className='menu-item' onClick={() => setSheet('move')}><FolderSimple size={22} /> Move to vault</button>}
          <button className='menu-item danger' data-haptic='warn' onClick={() => { setSheet(null); tryTo(async () => { await flush(id); await call('note:trash', { id }); onClose(id) }) }}><Trash size={22} /> Move to trash</button>
        </Sheet>
      )}
    </div>
  )
}

// How to export one note, in the list's right-click menu and the note's own.
const FORMATS = [['pdf', 'PDF', FilePdf], ['docx', 'Word (.docx)', FileDoc], ['odt', 'OpenDocument (.odt)', FileText]]
// -> what to tell the person, or null when it all went well.
const exportAs = (id, format) => exportNote(id, format).then((missing) => missing ? (missing === 1 ? '1 picture is' : missing + ' pictures are') + ' not on this device yet, so the file leaves ' + (missing === 1 ? 'it' : 'them') + ' out.' : null, (e) => 'Could not export. ' + e.message)

const canRename = (n) => n.shared !== 'viewer' && n.shared !== 'removed' && !n.readOnly

// The note's own title (proposals/2026-12-18-note-titles.md).
function RenameSheet ({ note, onClose, onDone }) {
  const [title, setTitle] = useState(note.title)
  const input = useRef(null)
  useEffect(() => { input.current.focus(); input.current.select() }, [])
  const [error, setError] = useState(null)
  const save = async (e) => {
    e.preventDefault()
    try { await call('note:rename', { id: note.id, title }); onDone() } catch (err) { setError(err.message) }
  }
  return (
    <Sheet title='Rename note' onClose={onClose}>
      <form onSubmit={save}>
        <input className='field' value={title} maxLength={200} ref={input} onChange={(e) => setTitle(e.target.value)} placeholder='First line of the note' aria-label='Title' />
        <p className='muted tight' style={{ marginTop: 12 }}>The text of the note stays the same. Leave this empty to use its first line.{note.shared && !note.alone ? ' Everyone in this note sees the new title.' : ''}</p>
        {error && <p className='muted error tight'>{error}</p>}
        <div className='btn-pair'>
          <button type='button' className='btn secondary' onClick={onClose}>Cancel</button>
          <button type='submit' className='btn' data-haptic='success'>Save</button>
        </div>
      </form>
    </Sheet>
  )
}

// Version history: earlier versions of the note (one per editing session),
// a read-only look at one, and Restore, which puts that text back in the
// editor as an ordinary edit, so it syncs and can itself be undone here.
function VersionsSheet ({ id, editorRef, onClose }) {
  const [list, setList] = useState(null)
  const [pick, setPick] = useState(null) // { at, json }
  useEffect(() => { flush(id).then(() => call('note:versions', { id })).then(setList).catch(() => setList([])) }, [id])
  const look = (at) => tryTo(async () => {
    const { state } = await call('note:version', { id, at })
    const doc = new Y.Doc()
    Y.applyUpdate(doc, fromB64(state))
    setPick({ at, state, json: yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('body')) })
  })
  // Pictures from before the note was shared or moved are stored again
  // under the base it lives in now, so everyone in it can open them.
  const restore = () => tryTo(async () => {
    const { state } = await call('picture:rehome', { note: id, state: pick.state })
    const doc = new Y.Doc()
    Y.applyUpdate(doc, fromB64(state))
    const ed = editorRef.current
    if (ed && ed.editor) { ed.editor.commands.setContent(yXmlFragmentToProsemirrorJSON(doc.getXmlFragment('body'))); ed.flush() }
    onClose()
  })
  const label = (at) => new Date(at).toLocaleString([], { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
  if (pick) {
    let html = ''
    try { html = generateHTML(pick.json, baseExtensions()) } catch {}
    return (
      <Sheet title={label(pick.at)} onClose={() => setPick(null)}>
        <div className='note-body version-preview' style={{ minHeight: 0, maxHeight: '45vh', overflowY: 'auto', padding: '8px 12px', border: '1px solid var(--color-border)', borderRadius: 12 }} dangerouslySetInnerHTML={{ __html: html }} />
        <p className='muted tight' style={{ marginTop: 12 }}>Restoring replaces the note's text. Undo in the toolbar brings it back.</p>
        <div className='btn-pair'>
          <button className='btn secondary' onClick={() => setPick(null)}>Back</button>
          <button className='btn' data-haptic='success' onClick={restore}>Restore</button>
        </div>
      </Sheet>
    )
  }
  return (
    <Sheet title='Version history' onClose={onClose}>
      {list && !list.length && <p className='muted tight'>No earlier versions yet. A version is kept each time you stop editing for a few minutes.</p>}
      {list && list.map((v) => <button key={v.at} className='menu-item' onClick={() => look(v.at)}><ClockCounterClockwise size={22} /> {label(v.at)}</button>)}
      <div className='btn-pair'><button className='btn secondary' onClick={onClose}>Close</button></div>
    </Sheet>
  )
}

// The open note's word count and its headings; tapping a heading scrolls to it.
function OutlineSheet ({ editorRef, onClose }) {
  const ed = editorRef.current && editorRef.current.editor
  if (!ed) return null
  const words = (ed.getText().match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length
  const heads = []
  ed.state.doc.descendants((node, pos) => { if (node.type.name === 'heading') heads.push({ pos, level: node.attrs.level, text: node.textContent }); return node.type.name !== 'heading' })
  const go = (pos) => { const el = ed.view.nodeDOM(pos); if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start', behavior: 'smooth' }); onClose() }
  return (
    <Sheet title='Outline' onClose={onClose}>
      <p className='muted tight'>{words === 1 ? '1 word' : words + ' words'}</p>
      {!heads.length && <p className='muted tight'>No headings in this note.</p>}
      {heads.map((h) => <button key={h.pos} className='menu-item' style={{ paddingLeft: 8 + (h.level - 1) * 18 }} onClick={() => go(h.pos)}>{h.text || 'Untitled'}</button>)}
      <div className='btn-pair'><button className='btn secondary' onClick={onClose}>Close</button></div>
    </Sheet>
  )
}

// While some typing is not saved (unsaved.js).
function UnsavedBar () {
  const { late, cannotKeep } = useUnsaved()
  return late ? <div className='notice' role='status'>Not saved yet. {cannotKeep ? 'This device may be full. Make some room and keep PearNote open.' : 'Trying again...'}</div> : null
}

// Typing for a note that was deleted on another device, or that you may no
// longer edit: it can become a note of its own.
function LostNote ({ onSaved }) {
  const { lost } = useUnsaved()
  const [asked, setAsked] = useState(false)
  if (!lost) return null
  const save = () => tryTo(async () => {
    const { state } = await call('picture:rehome', { note: null, state: toB64(lost.state()) })
    const id = await newNoteWith(toB64(copyState(state)))
    forget(lost.id)
    setAsked(false)
    onSaved(id)
  })
  return (
    <Sheet title='Your last changes are not saved' center onClose={() => {}}>
      <p style={{ textAlign: 'center', margin: '0 0 12px' }}>{asked ? 'Your last changes to this note will be gone for good.' : lost.error + '. You can save your text as a new note.'}</p>
      <div className='btn-pair'>
        {asked
          ? <><button className='btn secondary' onClick={() => setAsked(false)}>Back</button><button className='btn danger' data-haptic='warn' onClick={() => { forget(lost.id); setAsked(false) }}>Discard</button></>
          : <><button className='btn secondary' onClick={() => setAsked(true)}>Discard</button><button className='btn' data-haptic='success' onClick={save}>Save as a new note</button></>}
      </div>
    </Sheet>
  )
}

function TrashScreen ({ onBack }) {
  const { notes, reload: reloadNotes } = useNotes({ trash: true, tag: null, q: '' })
  const [confirm, setConfirm] = useState(null)
  // Deleted vaults (proposals/2026-12-16-vaults.md §4): restore the whole
  // vault, or one note into Notes.
  const [gone, setGone] = useState([])
  const loadGone = useCallback(() => { call('vault:trash').then(setGone).catch(() => {}) }, [])
  useEffect(() => { loadGone() }, [loadGone])
  const reload = () => { reloadNotes(); loadGone() }
  return (
    <div className='app'>
      <div className='bar'>
        <button className='icon-btn' aria-label='Back' onClick={onBack}><ArrowLeft size={24} /></button>
        <h1>Trash</h1>
      </div>
      <div className='scroll'>
        <p className='muted' style={{ margin: '0 4px 12px', textAlign: 'left' }}>Notes here are removed after 30 days and can't be restored after that.</p>
        {notes && !notes.length && !gone.length && <p className='empty'>The trash is empty.</p>}
        {notes && notes.map((n) => (
          <div key={n.id} className='card'>
            <div className='card-title'>{n.title || 'Untitled'}</div>
            {n.snippet && <div className='card-snippet'>{n.snippet}</div>}
            <div className='btn-pair'>
              <button className='btn secondary' data-haptic='success' onClick={() => tryTo(() => call('note:restore', { id: n.id }).then(reload))}><ArrowCounterClockwise size={18} /> Restore</button>
              <button className='btn danger' data-haptic='warn' onClick={() => setConfirm(n)}><Trash size={18} /> Delete</button>
            </div>
          </div>
        ))}
        {gone.map((v) => (
          <Fragment key={v.id}>
            <div className='section'>From {v.name}, a deleted vault</div>
            <div className='btn-pair' style={{ marginTop: 8, padding: '0 8px' }}>
              <button className='btn secondary' data-haptic='success' onClick={() => tryTo(() => call('vault:restore', { vault: v.id }).then(reload))}><ArrowCounterClockwise size={18} /> Restore {v.name}</button>
            </div>
            {v.notes.map((n) => (
              <div key={n.id} className='card'>
                <div className='card-title'>{n.title || 'Untitled'}</div>
                {n.snippet && <div className='card-snippet'>{n.snippet}</div>}
                <div className='btn-pair'>
                  <button className='btn secondary' data-haptic='success' onClick={() => tryTo(async () => { await call('note:move', { id: n.id, vault: 'main' }); await call('note:restore', { id: n.id }); reload() })}><ArrowCounterClockwise size={18} /> Restore to Notes</button>
                  <button className='btn danger' data-haptic='warn' onClick={() => setConfirm(n)}><Trash size={18} /> Delete</button>
                </div>
              </div>
            ))}
          </Fragment>
        ))}
      </div>
      {confirm && (
        <Sheet title='Delete this note?' onClose={() => setConfirm(null)}>
          <p style={{ textAlign: 'center' }}>"{confirm.title || 'Untitled'}" will be removed from all your devices and can't be restored. Old data can stay in the app's storage.</p>
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => setConfirm(null)}>Keep</button>
            <button className='btn danger' data-haptic='warn' onClick={() => tryTo(async () => { await call('note:purge', { id: confirm.id }); setConfirm(null); reload() })}>Delete</button>
          </div>
        </Sheet>
      )}
    </div>
  )
}

// Wide windows (the desktop app, tablets) show the list beside the open note.
function useWide () {
  const query = '(min-width: 900px)'
  const [wide, setWide] = useState(() => window.matchMedia?.(query).matches || false)
  useEffect(() => {
    const m = window.matchMedia?.(query)
    if (!m) return
    const fit = () => setWide(m.matches)
    m.addEventListener('change', fit)
    return () => m.removeEventListener('change', fit)
  }, [])
  return wide
}

export default function App () {
  const [screen, setScreen] = useState(ROUTE?.screen || { name: 'list' })
  const wide = useWide()
  const listHidden = useHidden('list')
  const toolbarHidden = useHidden('toolbar')
  // Focus mode hides the list beside any screen on a wide window; on a phone,
  // where the list is the whole screen, only while a note is open.
  useFocusMode(screen.name === 'note' || wide, (listHidden && wide) || (toolbarHidden && screen.name === 'note'))
  // First run (Onboarding.jsx): 'welcome', 'tour' or 'name', or null once over.
  // `tour` is the tour again from About.
  const [first, setFirst] = useState(() => (firstRunDone() ? null : 'welcome'))
  const [tour, setTour] = useState(false)
  // Linked from the welcome page, also when the page was loaded again meanwhile.
  useEffect(() => on('paired', (d) => { if (d?.role === 'secondary') { markDone(); setFirst(null) } }), [])
  const screenRef = useRef(screen)
  screenRef.current = screen
  // The phone's Back button: the shell sends 'back' while we can go back.
  // An open pop-up counts too: Back closes it first (backStack.js).
  const [popups, setPopups] = useState(0)
  useEffect(() => onBackStackChange(() => setPopups(backStackDepth())), [])
  useEffect(() => { call('shell:canBack', { can: (!first && !tour && screen.name !== 'list') || popups > 0 }).catch(() => {}) }, [screen.name, popups, first, tour])
  useEffect(() => on('back', () => {
    if (closeTop()) return
    if (screenRef.current.name !== 'list') setScreen(screenRef.current.back || { name: 'list' })
  }), [])
  // The folder open in the list; kept here, since a phone shows a note in
  // place of the list.
  const [folder, setFolder] = useState(null)
  const folderRef = useRef(null)
  folderRef.current = folder
  const newNote = () => tryTo(async () => { const { id } = await call('note:create', { folder: folderRef.current }); setScreen({ name: 'note', id }) })
  // Another device with the recovery phrase asks for the notes (src/restore.js).
  const [asks, setAsks] = useState([])
  useEffect(() => on('restore:request', (d) => { if (d && d.id) setAsks((a) => [...a, d.id]) }), [])
  const answer = (allow) => { const id = asks[0]; setAsks((a) => a.slice(1)); call('restore:answer', { id, allow }).catch(() => {}) }
  const toList = () => setScreen({ name: 'list' })
  // Ctrl+O (Cmd+O on a Mac) jumps to a note, Ctrl+N makes one.
  const [switcher, setSwitcher] = useState(false)
  const intro = useRef(false)
  intro.current = !!(first || tour)
  useEffect(() => {
    const onKey = (e) => {
      if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey || intro.current) return
      const k = e.key.toLowerCase()
      if (k === 'o') { e.preventDefault(); e.stopPropagation(); setSwitcher(true) }
      if (k === 'n') { e.preventDefault(); e.stopPropagation(); newNote() }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])
  // Name this device after its model once it is in the device list (also
  // right after linking), so the others do not show "Linked device".
  useEffect(() => { nameSelfOnce(); return on('devices:changed', nameSelfOnce) }, [])
  // Linked while this device had notes: they are being added to the other
  // device's (src/bring.js).
  const [bringing, setBringing] = useState(false)
  useEffect(() => {
    let was = false
    const look = () => call('notebook:status').then((r) => {
      if (was && !r.bringing) tell('Linked', 'All your notes are on both devices. From now on, only the 12 words of your other device get them back.')
      was = r.bringing
      setBringing(was)
    }).catch(() => {})
    look()
    return on('group:updated', look)
  }, [])
  // The note just moved to the trash, for the list's Undo (gone after 8 s).
  const [trashed, setTrashed] = useState(null)
  useEffect(() => { if (!trashed) return; const t = setTimeout(() => setTrashed(null), 8000); return () => clearTimeout(t) }, [trashed])
  // An invite link opened from outside the app (a tapped
  // peerloomllc.com/note/join link): the phone shell keeps it until we take it.
  const [invite, setInvite] = useState(null)
  useEffect(() => {
    const take = () => call('shell:link:take').then((r) => { if (r && r.url) setInvite(r.url) }).catch(() => {})
    take()
    return on('link:invite', take)
  }, [])
  // Notes made with Siri on iPhone ("Make a note in PearNote"): each becomes
  // a note in the open vault, and the last one opens.
  useEffect(() => {
    const take = () => call('shell:siri:take').then(async (r) => {
      let id = null
      for (const text of (r && r.texts) || []) id = await tryTo(() => newNoteWith(toB64(noteState(String(text), '')))) || id
      if (id) setScreen({ name: 'note', id })
    }).catch(() => {})
    take()
    return on('note:siri', take)
  }, [])
  // What changed, once after an update. It waits until nothing else is open.
  const [notes, setNotes] = useState(readWhatsNew)
  const [notesOpen, setNotesOpen] = useState(false)
  useEffect(() => { if (notes && !first && !tour && screen.name === 'list' && !invite && !asks.length && !switcher && popups === 0) setNotesOpen(true) }, [notes, first, tour, screen.name, invite, asks.length, switcher, popups])
  const list = <NotesList bringing={bringing} folder={folder} setFolder={setFolder} current={screen.name === 'note' ? screen.id : null} onOpen={(id) => setScreen({ name: 'note', id })} onNew={newNote} onTrash={() => setScreen({ name: 'trash' })} onSettings={() => setScreen({ name: 'settings' })} onAbout={() => setScreen({ name: 'about' })} onSwitched={() => { if (screen.name === 'note') toList() }} trashed={trashed} onTrashedDone={() => setTrashed(null)} onGone={(ids, wasTrashed) => { if (wasTrashed) setTrashed(ids); if (screen.name === 'note' && ids.includes(screen.id)) toList() }} />
  let body
  if (screen.name === 'note') body = <NoteScreen key={screen.id} id={screen.id} onBack={wide && !screen.back ? null : () => setScreen(screen.back || { name: 'list' })} onClose={(trashedId) => { if (typeof trashedId === 'string') setTrashed(trashedId); toList() }} onOpen={(to) => setScreen({ name: 'note', id: to, back: screen })} />
  else if (screen.name === 'trash') body = <TrashScreen onBack={toList} />
  else if (screen.name === 'devices') body = <DevicesScreen onBack={() => setScreen(screen.back || { name: 'list' })} onLinked={toList} />
  else if (screen.name === 'settings') body = <SettingsScreen onBack={toList} onDevices={() => setScreen({ name: 'devices', back: { name: 'settings' } })} />
  else if (screen.name === 'about') body = <AboutScreen onBack={toList} onTour={() => setTour(true)} />
  else body = wide ? <div className='app'><p className='empty pane-empty'>Pick a note, or start a new one.</p></div> : list
  // An invite or a device asking for the notes still shows over first run.
  return (
    <>
      {first
        ? <FirstRun step={first} setStep={setFirst} onDone={() => setFirst(null)} />
        : tour
          ? <FirstRun step='tour' setStep={() => setTour(false)} onDone={() => setTour(false)} replay />
          : wide ? <div className={'split' + (listHidden ? ' list-hidden' : '')}><div className={'pane-list' + (listHidden ? ' pane-hidden' : '')}>{list}</div><div className='pane-main'>{body}</div></div> : body}
      {switcher && <LinkPicker title='Go to a note' quick onClose={() => setSwitcher(false)} onPick={(to) => { setSwitcher(false); setScreen({ name: 'note', id: to }) }} />}
      {invite && <JoinSheet key={invite} link={invite} onClose={() => setInvite(null)} onJoined={(nid) => { setInvite(null); setScreen({ name: 'note', id: nid }) }} />}
      {notes && notesOpen && <WhatsNew sections={notes} onClose={() => { setNotesOpen(false); setNotes(null) }} />}
      {asks.length > 0 && (
        <Sheet title='Allow a device?' onClose={() => answer(false)}>
          <p style={{ textAlign: 'center' }}>A device with your 12 words wants your notes. Only allow it if it is yours and you are setting it up now.</p>
          <div className='btn-pair'>
            <button className='btn secondary' onClick={() => answer(false)}>Don't allow</button>
            <button className='btn' data-haptic='success' onClick={() => answer(true)}>Allow</button>
          </div>
        </Sheet>
      )}
      <LostNote onSaved={(id) => setScreen({ name: 'note', id })} />
      <FailedPopup />
    </>
  )
}
