// A link to another note (wire protocol §5): an inline noteLink node holding
// only the note's id. The text shown is that note's current title, looked up
// here, so renaming a note updates every link to it. A note this device
// cannot open shows "Note not available" and opens nothing.

import { Node, mergeAttributes } from '@tiptap/core'

const titles = new Map()
const painters = new Set()
let opener = null

// The notes this device can open, [{ id, title }], from note:list.
export function setTitles (list) {
  titles.clear()
  for (const n of list) titles.set(n.id, n.title || 'Untitled')
  for (const paint of painters) paint()
}
export const titleOf = (id) => titles.get(id)
export const linkText = (id) => titles.get(id) ?? 'Note not available'
// What tapping a link does: open that note.
export function setOpener (fn) { opener = fn }

export const NoteLink = Node.create({
  name: 'noteLink',
  group: 'inline',
  inline: true,
  atom: true,
  selectable: true,
  addAttributes () {
    return { noteId: { default: null, parseHTML: (el) => el.getAttribute('data-note-link'), renderHTML: (a) => ({ 'data-note-link': a.noteId }) } }
  },
  parseHTML () { return [{ tag: 'span[data-note-link]' }] },
  renderHTML ({ node, HTMLAttributes }) { return ['span', mergeAttributes(HTMLAttributes, { class: 'note-link' }), linkText(node.attrs.noteId)] },
  renderText ({ node }) { return '[[' + linkText(node.attrs.noteId) + ']]' },
  addNodeView () {
    return ({ node }) => {
      const id = node.attrs.noteId
      const dom = document.createElement('span')
      dom.className = 'note-link'
      dom.contentEditable = 'false'
      const paint = () => {
        dom.textContent = linkText(id)
        dom.classList.toggle('missing', !titles.has(id))
      }
      paint()
      painters.add(paint)
      dom.addEventListener('click', (e) => {
        e.preventDefault()
        if (titles.has(id) && opener) opener(id)
      })
      return { dom, update: (n) => n.type.name === 'noteLink' && n.attrs.noteId === id, destroy: () => painters.delete(paint) }
    }
  },
})
