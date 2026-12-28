// Folders in the notes list (proposals/2026-12-28-folders.md): a row for each
// folder, the path back up, and the sheets to name, move and delete one.

import { useCallback, useEffect, useRef, useState } from 'react'
import { CaretRight, Check, Folder, Plus } from '@phosphor-icons/react'
import { call, on } from './ipc.js'
import { useBackClose } from './backStack.js'
import { Sheet } from './Devices.jsx'
import { isInside } from '../folders.js'

export function useFolders () {
  const [folders, setFolders] = useState(null)
  const load = useCallback(() => { call('folder:list').then(setFolders).catch(() => setFolders((f) => f || [])) }, [])
  useEffect(() => { load(); return on('group:updated', load) }, [load])
  return { folders: folders || [], ready: !!folders, reload: load }
}

// A right-click, or a long press on a touch screen, asks for a menu.
// -> the handlers for a button whose tap is onTap.
export function useMenuPress (onTap, onMenu) {
  const press = useRef(null)
  const long = useRef(false)
  const unpress = () => { clearTimeout(press.current); press.current = null }
  return {
    onPointerDown: (e) => {
      long.current = false
      if (!onMenu || e.pointerType !== 'touch') return
      const { clientX: x, clientY: y } = e
      press.current = setTimeout(() => { long.current = true; onMenu(x, y) }, 500)
    },
    onPointerUp: unpress,
    onPointerCancel: unpress,
    onPointerLeave: unpress,
    onClick: (e) => { if (long.current) { long.current = false; return } onTap(e) },
    onContextMenu: onMenu ? (e) => { e.preventDefault(); onMenu(e.clientX, e.clientY) } : undefined,
  }
}

export function FolderRow ({ folder, onOpen, onMenu }) {
  return (
    <button className='card pickable folder-row' aria-label={'Folder: ' + folder.name} {...useMenuPress(onOpen, onMenu)}>
      <Folder size={22} /><span className='name'>{folder.name}</span><CaretRight size={18} />
    </button>
  )
}

// The way back up: the vault, then each folder down to the open one. The
// phone's Back button goes up one too.
export function FolderPath ({ folders, current, vaultName, onGo }) {
  const path = []
  for (let f = current; f; f = folders.find((x) => x.id === f.parent)) path.unshift(f)
  useBackClose(() => onGo(current.parent))
  return (
    <nav className='folder-path' aria-label='Folder path'>
      <button onClick={() => onGo(null)}>{vaultName}</button>
      {path.map((f) => (
        <span key={f.id}><CaretRight size={14} />{f.id === current.id ? <b aria-current='true'>{f.name}</b> : <button onClick={() => onGo(f.id)}>{f.name}</button>}</span>
      ))}
    </nav>
  )
}

// A new folder, or a new name for one.
export function FolderNameSheet ({ title, name: was = '', action, onSave, onClose }) {
  const [name, setName] = useState(was)
  const [error, setError] = useState(null)
  const input = useRef(null)
  useEffect(() => { input.current.focus(); input.current.select() }, [])
  const save = async (e) => {
    e.preventDefault()
    try { await onSave(name.trim()) } catch (err) { setError(err.message) }
  }
  return (
    <Sheet title={title} onClose={onClose}>
      <form onSubmit={save}>
        <input className='field' ref={input} value={name} maxLength={80} aria-label='Folder name' placeholder='Folder name' onChange={(e) => setName(e.target.value)} />
        {error && <p className='muted error tight'>{error}</p>}
        <div className='btn-pair'>
          <button type='button' className='btn secondary' onClick={onClose}>Cancel</button>
          <button type='submit' className='btn' data-haptic='success' disabled={!name.trim()}>{action}</button>
        </div>
      </form>
    </Sheet>
  )
}

// Pick a folder, no folder, or make one. moving: the folder being moved,
// which cannot go inside itself. at: where it is now.
export function FolderPicker ({ folders, moving = null, at, onPick, onClose }) {
  const [name, setName] = useState('')
  const [error, setError] = useState(null)
  const pick = async (id) => { try { await onPick(id) } catch (e) { setError(e.message) } }
  const add = async () => {
    if (!name.trim()) return
    try { await onPick((await call('folder:create', { name })).id) } catch (e) { setError(e.message) }
  }
  const rows = []
  const walk = (parent, depth) => {
    for (const f of folders) if (f.parent === parent && !(moving && isInside(folders, f.id, moving))) { rows.push([f, depth]); walk(f.id, depth + 1) }
  }
  walk(null, 0)
  return (
    <Sheet title='Move to folder' onClose={onClose}>
      <button className='menu-item' onClick={() => pick(null)}><span style={{ flex: 1 }}>{moving ? 'Not in a folder' : 'No folder'}</span>{at === null && <Check size={20} />}</button>
      {rows.map(([f, depth]) => (
        <button key={f.id} className='menu-item' style={{ paddingLeft: 8 + Math.min(depth, 6) * 20 }} onClick={() => pick(f.id)}>
          <Folder size={22} style={{ flex: 'none' }} /><span className='name'>{f.name}</span>{at === f.id && <Check size={20} />}
        </button>
      ))}
      <div className='row' style={{ marginTop: 12 }}>
        <input className='field' placeholder='New folder' aria-label='New folder' value={name} maxLength={80} onChange={(e) => setName(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') add() }} />
        <button className='icon-btn' aria-label='Make this folder and move here' onClick={add}><Plus size={22} /></button>
      </div>
      {error && <p className='muted error tight'>{error}</p>}
    </Sheet>
  )
}

export function DeleteFolderSheet ({ folder, folders, onDelete, onClose }) {
  const up = folders.find((f) => f.id === folder.parent)
  return (
    <Sheet title={'Delete ' + folder.name + '?'} onClose={onClose}>
      <p style={{ textAlign: 'center' }}>No note is deleted. The notes and folders in it move {up ? 'to ' + up.name : 'out of it'}.</p>
      <div className='btn-pair'>
        <button className='btn secondary' onClick={onClose}>Keep</button>
        <button className='btn danger' data-haptic='warn' onClick={onDelete}>Delete</button>
      </div>
    </Sheet>
  )
}
