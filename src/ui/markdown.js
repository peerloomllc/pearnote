// Markdown in and out for notes. Export is PearOffice's toMarkdown
// (pearoffice/src/ui/doc/docFiles.js), cut down to the blocks a note has
// (wire protocol §2): no tables, columns or chips. Paste is
// PearOffice's check for text that looks like Markdown, parsed with marked.

import { marked } from 'marked'

// ==text== is a highlight (Obsidian's syntax), read in as <mark>.
marked.use({
  extensions: [{
    name: 'highlight',
    level: 'inline',
    start: (src) => src.indexOf('=='),
    tokenizer (src) {
      const m = /^==(?=\S)([^=\n]*?\S)==/.exec(src)
      if (m) return { type: 'highlight', raw: m[0], tokens: this.lexer.inlineTokens(m[1]) }
    },
    renderer (token) { return '<mark>' + this.parser.parseInline(token.tokens) + '</mark>' },
  }],
})

const marksOf = (n) => n.marks || []
const hasMark = (n, type) => marksOf(n).some((m) => m.type === type)
const markAttrs = (n, type) => (marksOf(n).find((m) => m.type === type) || {}).attrs || {}

function inlineText (nodes) {
  return (nodes || []).map((n) => (n.type === 'text' ? n.text : n.type === 'hardBreak' ? '\n' : inlineText(n.content))).join('')
}

// The title of a linked note, or undefined when this device cannot open it.
let linkTitle = () => undefined
// Where a picture's file goes in an export, or undefined to leave it out.
let pictureFile = () => undefined

// GitHub-flavoured Markdown of a TipTap JSON document. A link to another note
// is written [[Title]] (wire protocol §5), and dropped when titleOf does not
// know the note. A picture is written ![alt](path) with the path pictureOf
// gives, and left out when it gives none.
export function toMarkdown (json, titleOf, pictureOf) {
  linkTitle = titleOf || (() => undefined)
  pictureFile = pictureOf || (() => undefined)
  return mdBlocks((json && json.content) || []).join('\n\n').replace(/\n{3,}/g, '\n\n').trim() + '\n'
}

const MD_MARKS = [['link'], ['bold', '**'], ['italic', '_'], ['strike', '~~'], ['highlight', '=='], ['code', '`']]

function mdEscape (s) {
  return s.replace(/([\\`*_[\]<>~|])/g, '\\$1')
}

function mdInline (nodes) {
  let out = ''
  const open = [] // marks open now, outermost first: { type, close }
  let trail = ''
  const closeTo = (keep) => {
    while (open.length > keep) out += open.pop().close
  }
  for (const n of nodes || []) {
    if (n.type === 'hardBreak') { closeTo(0); out += trail + '\\\n'; trail = ''; continue }
    if (n.type === 'noteLink') {
      const title = linkTitle(n.attrs && n.attrs.noteId)
      if (title) { closeTo(0); out += trail + '[[' + title + ']]'; trail = '' }
      continue
    }
    if (n.type !== 'text') continue
    const want = MD_MARKS.filter(([t]) => hasMark(n, t)).map(([t, d]) => ({ type: t, d, href: t === 'link' ? markAttrs(n, 'link').href : null }))
    // Keep the open marks that are still wanted, in order.
    let keep = 0
    while (keep < open.length && keep < want.length && open[keep].type === want[keep].type && open[keep].href === want[keep].href) keep++
    closeTo(keep)
    const text = hasMark(n, 'code') ? n.text : mdEscape(n.text)
    const lead = /^\s*/.exec(text)[0]
    const core = text.slice(lead.length).replace(/\s+$/, '')
    out += trail + lead
    trail = text.slice(lead.length + core.length)
    if (!core) { trail = text.slice(lead.length); continue }
    for (const w of want.slice(keep)) {
      if (w.type === 'link') { out += '['; open.push({ type: 'link', href: w.href, close: '](' + String(w.href || '').replace(/[()\s]/g, (c) => '%' + c.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')) + ')' }) } else { out += w.d; open.push({ type: w.type, href: null, close: w.d }) }
    }
    out += core
  }
  closeTo(0)
  out += trail
  return out
}

function mdBlocks (nodes) {
  const out = []
  for (const n of nodes || []) {
    const a = n.attrs || {}
    if (n.type === 'heading') out.push('#'.repeat(Math.min(6, a.level || 1)) + ' ' + mdInline(n.content))
    else if (n.type === 'paragraph') out.push(mdInline(n.content).replace(/^(#{1,6}\s|[-+]\s)/, '\\$1').replace(/^(\d+)([.)]\s)/, '$1\\$2'))
    else if (n.type === 'image') {
      const path = pictureFile(a)
      if (path) out.push('![' + mdEscape(a.alt || '') + '](' + path + ')')
    } else if (n.type === 'codeBlock') {
      const code = inlineText(n.content).replace(/\n$/, '')
      const fence = '`'.repeat(Math.max(3, ...[...code.matchAll(/`+/g)].map((x) => x[0].length + 1)))
      out.push(fence + (a.language || '') + '\n' + code + '\n' + fence)
    } else if (n.type === 'horizontalRule') out.push('---')
    else if (n.type === 'blockquote') out.push(mdBlocks(n.content).join('\n\n').split('\n').map((l) => (l ? '> ' + l : '>')).join('\n'))
    else if (n.type === 'bulletList' || n.type === 'orderedList' || n.type === 'taskList') {
      const start = a.start || 1
      out.push((n.content || []).map((item, i) => {
        let marker = n.type === 'orderedList' ? (start + i) + '. ' : '- '
        const pad = ' '.repeat(marker.length)
        if (n.type === 'taskList') marker += item.attrs && item.attrs.checked ? '[x] ' : '[ ] '
        // A list right under the item's text stays tight; other blocks get a
        // blank line.
        const kids = (item.content || []).filter((b) => mdBlocks([b]).length)
        const inner = mdBlocks(kids)
        const body = inner.map((b, j) => (j === 0 ? b : (/List$/.test(kids[j].type) ? '' : '\n') + b)).join('\n').split('\n').map((l, j) => (j === 0 ? l : l ? pad + l : '')).join('\n')
        return marker + body
      }).join('\n'))
    }
  }
  return out.filter((b) => b !== '')
}

// Plain text that looks like Markdown (a chat answer, a README), as HTML, or
// null for ordinary text. A line must start like a heading, list, quote or
// code fence, or the text must hold **bold**, `code` or a [link](url): a lone
// * or _ is too common in ordinary text to count (PearOffice's rule).
const MD_LINE = /^ {0,3}(#{1,6} |[-*+] |\d+[.)] |> |```|~~~)/m
const MD_INLINE = /\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\([^)\s]+\)|==[^=\n]+==/
export function markdownToHtml (text) {
  if (!MD_LINE.test(text) && !MD_INLINE.test(text)) return null
  return marked.parse(text, { gfm: true, async: false })
}

// marked writes a task item as <li><input type=checkbox> text</li>; TipTap's
// task list reads <ul data-type="taskList"><li data-type="taskItem"
// data-checked>. Rewrite them in place in a parsed DOM.
export function taskify (root) {
  for (const box of [...root.querySelectorAll('li > input[type=checkbox]')]) {
    const li = box.parentElement
    li.setAttribute('data-type', 'taskItem')
    li.setAttribute('data-checked', box.hasAttribute('checked') ? 'true' : 'false')
    if (li.parentElement) li.parentElement.setAttribute('data-type', 'taskList')
    box.remove()
  }
  return root
}

// HTML made from Markdown, in the editor's form, as a document that is only
// read: nothing in it runs or loads.
export const readHtml = (html) => taskify(new DOMParser().parseFromString(html, 'text/html').body)

// A file name from a title: no characters that a phone, Windows or a Mac
// refuses, not too long, and unique in the zip.
export function fileName (title, taken) {
  const base = (String(title || '').replace(/[\\/:*?"<>|#^[\]\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '')) || 'Untitled'
  let name = base + '.md'
  for (let i = 2; taken.has(name.toLowerCase()); i++) name = base + ' ' + i + '.md'
  taken.add(name.toLowerCase())
  return name
}
