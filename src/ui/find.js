// Find and replace in the open note (Ctrl+F, Ctrl+H, or the note's More
// menu). A ProseMirror plugin keeps the matches of the typed text, case
// ignored, and marks them; the current one stands out.

import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import { Decoration, DecorationSet } from '@tiptap/pm/view'

export const findKey = new PluginKey('find')

// Every match as { from, to }. Each textblock is searched as one string, so a
// match can run across bold or a highlight; a link or a picture inside it
// stands for one character that never matches.
export function findMatches (doc, query) {
  const out = []
  if (!query) return out
  const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi')
  doc.descendants((node, pos) => {
    if (!node.isTextblock) return true
    let s = ''
    node.forEach((child) => { s += child.isText ? child.text : '\ufffc'.repeat(child.nodeSize) })
    for (const m of s.matchAll(re)) out.push({ from: pos + 1 + m.index, to: pos + 1 + m.index + m[0].length })
    return false
  })
  return out
}

export const Find = Extension.create({
  name: 'find',
  addProseMirrorPlugins () {
    return [new Plugin({
      key: findKey,
      state: {
        init: () => ({ query: '', current: 0, matches: [] }),
        apply (tr, old, _, state) {
          const meta = tr.getMeta(findKey)
          if (!meta && !tr.docChanged) return old
          const query = meta && meta.query !== undefined ? meta.query : old.query
          const matches = findMatches(state.doc, query)
          const want = meta && meta.current !== undefined ? meta.current : old.current
          const current = matches.length ? ((want % matches.length) + matches.length) % matches.length : 0
          return { query, current, matches }
        },
      },
      props: {
        decorations (state) {
          const { matches, current } = findKey.getState(state)
          if (!matches.length) return null
          return DecorationSet.create(state.doc, matches.map((m, i) => Decoration.inline(m.from, m.to, { class: i === current ? 'find-hit current' : 'find-hit' })))
        },
      },
    })]
  },
})
