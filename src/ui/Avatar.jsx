// A person's picture, or their initials on a colour picked from their
// identity (proposals/2026-12-14-profiles.md), and making a profile picture
// from a chosen photo.

import { useEffect, useState } from 'react'
import { call } from './ipc.js'
import { decode } from './pictures.js'

const COLOURS = ['#4d7631', '#3a7a8c', '#8c5b3a', '#6a4c93', '#a63d57', '#2f6f4f', '#7d6c33', '#3a4f8c']

export function initials (name) {
  const words = String(name || '').trim().split(/\s+/).filter(Boolean)
  return words.slice(0, 2).map((w) => w[0].toUpperCase()).join('')
}

const colourOf = (identity) => COLOURS[parseInt(String(identity || '0').slice(0, 2), 16) % COLOURS.length || 0]

// src: a data URL; otherwise initials, or a plain circle when there is no name.
export function Avatar ({ name, identity, src, size = 40 }) {
  const box = `calc(${size}px * var(--text-scale, 1))` // the circle grows with its letters
  const style = { width: box, height: box, borderRadius: '50%', flexShrink: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', background: colourOf(identity), color: '#fff', fontWeight: 700, fontSize: Math.round(size * 0.4) }
  if (src) return <img src={src} alt='' style={{ ...style, objectFit: 'cover' }} />
  return <span aria-hidden='true' style={style}>{initials(name)}</span>
}

// A member's picture in a shared note, fetched once per hash.
const cache = new Map()
export function MemberAvatar ({ noteId, member, size }) {
  const [src, setSrc] = useState(member.avatarHash ? cache.get(member.avatarHash) || null : null)
  useEffect(() => {
    const h = member.avatarHash
    if (!h || cache.has(h)) { setSrc(h ? cache.get(h) : null); return }
    call('note:avatar', { id: noteId, identity: member.identity }).then((a) => {
      if (!a || a.hash !== h) return
      const url = 'data:' + a.mime + ';base64,' + a.data
      cache.set(h, url)
      setSrc(url)
    }).catch(() => {})
  }, [member.avatarHash])
  return <Avatar name={member.name} identity={member.identity} src={src} size={size} />
}

// A chosen photo cropped square, scaled to 128 x 128 and saved as JPEG,
// smaller in steps until it fits in 16 KB. -> { data (base64), mime }
export async function makeAvatar (blob) {
  const img = await decode(blob)
  const iw = img.naturalWidth || img.width
  const ih = img.naturalHeight || img.height
  const side = Math.min(iw, ih)
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  canvas.getContext('2d').drawImage(img, (iw - side) / 2, (ih - side) / 2, side, side, 0, 0, 128, 128)
  if (img.close) img.close()
  for (const q of [0.8, 0.6, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', q)
    const data = url.slice(url.indexOf(',') + 1)
    if (data.length * 3 / 4 <= 16 * 1024) return { data, mime: 'image/jpeg' }
  }
  throw new Error('That photo could not be made small enough. Try another one.')
}
