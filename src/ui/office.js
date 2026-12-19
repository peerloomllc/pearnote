// A note as a Word (.docx) or OpenDocument (.odt) file, written straight from
// its TipTap JSON: only the blocks a note has (wire protocol §2, §5, §6).
// PearOffice has the full versions, for real documents.
//
// titleOf(noteId) names linked notes; a link it does not know is left out.
// pictures: src -> { bytes, ext, width, height }; one that is missing is left
// out. paper: 'a4' or 'letter'.

import { zipSync, strToU8 } from 'fflate'

// XML allows no control characters but tab and newline.
const esc = (s) => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const okLink = (href) => /^(https?|mailto|tel):/i.test(href || '')
const PAPER = { a4: [21, 29.7], letter: [21.59, 27.94] } // cm
const MARGIN = 2 // cm
const HEAD_PT = [20, 16, 14, 12, 11, 11]
const INDENT = 0.75 // cm for each list or quote level
const MIME = { png: 'image/png', jpg: 'image/jpeg', gif: 'image/gif' }

// A note's text as [{ text, bold, italic, underline, strike, code, highlight,
// link }], with { br: true } for a line break inside a paragraph.
function runsOf (nodes, titleOf) {
  const out = []
  for (const n of nodes || []) {
    if (n.type === 'hardBreak') out.push({ br: true })
    else if (n.type === 'noteLink') { const t = titleOf(n.attrs && n.attrs.noteId); if (t) out.push({ text: t }) } else if (n.type === 'text') {
      const r = { text: n.text }
      for (const m of n.marks || []) {
        if (m.type === 'link') { if (okLink(m.attrs && m.attrs.href)) r.link = m.attrs.href } else r[m.type] = true
      }
      out.push(r)
    }
  }
  return out
}
// A code block's lines, as runs.
const codeRuns = (n) => (n.content || []).map((c) => c.text || '').join('').replace(/\n$/, '').split('\n').flatMap((l, i) => (i ? [{ br: true }] : []).concat(l ? [{ text: l }] : []))

// A picture's size in cm (96 pixels to the inch), no wider than the room it has.
function sizeOf (p, paper, depth) {
  const [w, h] = PAPER[paper]
  const cm = [p.width, p.height].map((x) => x * 2.54 / 96)
  const k = Math.min(1, (w - 2 * MARGIN - depth * INDENT) / cm[0], (h - 2 * MARGIN - 1) / cm[1])
  return [cm[0] * k, cm[1] * k]
}

// ---- Word ----

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
const tw = (cm) => Math.round(cm * 1440 / 2.54)
const FONT = '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>'
const MONO = '<w:rFonts w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"/>'

export function toDocx (json, { title = '', titleOf = () => undefined, pictures = new Map(), paper = 'a4' } = {}) {
  const rels = [] // { type, target, external }
  const rel = (type, target, external) => { rels.push({ type, target, external }); return 'rId' + (rels.length + 2) }
  const media = {}
  const nums = [] // ordered lists: { level, start }, numbered from 2
  let drawings = 0

  const runs = (list) => list.map((r) => {
    if (r.br) return '<w:r><w:br/></w:r>'
    const props = (r.link ? '<w:rStyle w:val="Hyperlink"/>' : '') + (r.code ? MONO : '') + (r.bold ? '<w:b/>' : '') + (r.italic ? '<w:i/>' : '') + (r.strike ? '<w:strike/>' : '') + (r.highlight ? '<w:highlight w:val="yellow"/>' : '') + (r.underline ? '<w:u w:val="single"/>' : '')
    const text = r.text.split('\t').map((t) => '<w:t xml:space="preserve">' + esc(t) + '</w:t>').join('<w:tab/>')
    const run = '<w:r>' + (props ? '<w:rPr>' + props + '</w:rPr>' : '') + text + '</w:r>'
    return r.link ? '<w:hyperlink r:id="' + rel('hyperlink', r.link, true) + '">' + run + '</w:hyperlink>' : run
  }).join('')
  // at: { depth, quote, lead } - lead is the first paragraph of a list item:
  // its numbering or its checkbox, used once.
  const para = (at, style, inner, extra = '') => {
    const lead = at.lead
    at.lead = null
    const s = style || (at.quote ? 'Quote' : '')
    const left = tw(at.depth * INDENT)
    return '<w:p><w:pPr>' + (s ? '<w:pStyle w:val="' + s + '"/>' : '') + (lead && lead.num ? '<w:numPr><w:ilvl w:val="' + lead.level + '"/><w:numId w:val="' + lead.num + '"/></w:numPr>' : '') + extra +
      (at.list ? '<w:spacing w:after="40"/>' : '') + (left ? '<w:ind w:left="' + left + '"' + (lead ? ' w:hanging="' + tw(INDENT) + '"' : '') + '/>' : '') + '</w:pPr>' + (lead && lead.box ? lead.box : '') + inner + '</w:p>'
  }
  const box = (on) => '<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="' + (on ? 1 : 0) + '"/><w14:checkedState w14:val="2612" w14:font="MS Gothic"/><w14:uncheckedState w14:val="2610" w14:font="MS Gothic"/></w14:checkbox></w:sdtPr><w:sdtContent><w:r><w:rPr><w:rFonts w:ascii="MS Gothic" w:eastAsia="MS Gothic" w:hAnsi="MS Gothic" w:hint="eastAsia"/></w:rPr><w:t>' + (on ? '\u2612' : '\u2610') + '</w:t></w:r></w:sdtContent></w:sdt><w:r><w:tab/></w:r>'
  const picture = (a, at) => {
    const p = pictures.get(a.src)
    if (!p) return ''
    const name = 'image' + (Object.keys(media).length + 1) + '.' + p.ext
    media['word/media/' + name] = [p.bytes, { level: 0 }]
    const id = rel('image', 'media/' + name)
    const [cx, cy] = sizeOf(p, paper, at.depth).map((x) => Math.round(x * 360000))
    const n = ++drawings
    return para(at, '', '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="' + n + '" name="Picture ' + n + '" descr="' + esc(a.alt || '') + '"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="' + n + '" name="' + name + '"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="' + id + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>')
  }
  const blocks = (nodes, at) => (nodes || []).map((n) => {
    const a = n.attrs || {}
    if (n.type === 'heading') return para(at, 'Heading' + Math.min(6, a.level || 1), runs(runsOf(n.content, titleOf)))
    if (n.type === 'paragraph') return para(at, '', runs(runsOf(n.content, titleOf)))
    if (n.type === 'codeBlock') return para(at, 'Code', runs(codeRuns(n)))
    if (n.type === 'horizontalRule') return para(at, '', '', '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="999999"/></w:pBdr>')
    if (n.type === 'image') return picture(a, at)
    if (n.type === 'blockquote') return blocks(n.content, { ...at, depth: at.depth + 1, quote: true, lead: null })
    if (/^(bullet|ordered|task)List$/.test(n.type)) {
      const level = Math.min(8, at.level)
      let num = 1
      if (n.type === 'orderedList') { nums.push({ level, start: Number.isInteger(a.start) ? a.start : 1 }); num = nums.length + 1 }
      return (n.content || []).map((item) => blocks(item.content, { ...at, list: true, level: at.level + 1, depth: at.depth + 1, lead: n.type === 'taskList' ? { box: box(item.attrs && item.attrs.checked) } : { num, level } })).join('')
    }
    return ''
  }).join('')

  const body = blocks(json.content, { depth: 0, level: 0 }) || '<w:p/>'
  const [pw, ph] = PAPER[paper].map(tw)
  const m = tw(MARGIN)
  const levels = (ordered) => Array.from({ length: 9 }, (_, i) => '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + (ordered ? ['decimal', 'lowerLetter', 'lowerRoman'][i % 3] : 'bullet') + '"/><w:lvlText w:val="' + (ordered ? '%' + (i + 1) + '.' : ['\u2022', '\u25e6', '\u25aa'][i % 3]) + '"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="' + tw((i + 1) * INDENT) + '" w:hanging="' + tw(INDENT) + '"/></w:pPr></w:lvl>').join('')
  const style = (id, name, ppr, rpr, more = '<w:basedOn w:val="Normal"/>') => '<w:style w:type="paragraph" w:styleId="' + id + '"' + (id === 'Normal' ? ' w:default="1"' : '') + '><w:name w:val="' + name + '"/>' + more + '<w:qFormat/><w:pPr>' + ppr + '</w:pPr><w:rPr>' + rpr + '</w:rPr></w:style>'
  const exts = new Set(Object.keys(media).map((f) => f.split('.').pop()))
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const PKG = 'http://schemas.openxmlformats.org/package/2006/'
  const CT = 'application/vnd.openxmlformats-officedocument.wordprocessingml.'
  const files = {
    '[Content_Types].xml': '<Types xmlns="' + PKG + 'content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>' + [...exts].map((e) => '<Default Extension="' + e + '" ContentType="' + MIME[e] + '"/>').join('') + '<Override PartName="/word/document.xml" ContentType="' + CT + 'document.main+xml"/><Override PartName="/word/styles.xml" ContentType="' + CT + 'styles+xml"/><Override PartName="/word/numbering.xml" ContentType="' + CT + 'numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>',
    '_rels/.rels': '<Relationships xmlns="' + PKG + 'relationships"><Relationship Id="rId1" Type="' + R + '/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="' + PKG + 'relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    'docProps/core.xml': '<cp:coreProperties xmlns:cp="' + PKG + 'metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>' + esc(title) + '</dc:title></cp:coreProperties>',
    'word/document.xml': '<w:document ' + W + ' xmlns:r="' + R + '" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" mc:Ignorable="w14"><w:body>' + body + '<w:sectPr><w:pgSz w:w="' + pw + '" w:h="' + ph + '"/><w:pgMar w:top="' + m + '" w:right="' + m + '" w:bottom="' + m + '" w:left="' + m + '" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>',
    'word/_rels/document.xml.rels': '<Relationships xmlns="' + PKG + 'relationships"><Relationship Id="rId1" Type="' + R + '/styles" Target="styles.xml"/><Relationship Id="rId2" Type="' + R + '/numbering" Target="numbering.xml"/>' + rels.map((x, i) => '<Relationship Id="rId' + (i + 3) + '" Type="' + R + '/' + x.type + '" Target="' + esc(x.target) + '"' + (x.external ? ' TargetMode="External"' : '') + '/>').join('') + '</Relationships>',
    'word/numbering.xml': '<w:numbering ' + W + '><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>' + levels(false) + '</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>' + levels(true) + '</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' + nums.map((x, i) => '<w:num w:numId="' + (i + 2) + '"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="' + x.level + '"><w:startOverride w:val="' + x.start + '"/></w:lvlOverride></w:num>').join('') + '</w:numbering>',
    'word/styles.xml': '<w:styles ' + W + '>' +
      style('Normal', 'Normal', '<w:spacing w:after="120" w:line="276" w:lineRule="auto"/>', FONT + '<w:sz w:val="22"/><w:szCs w:val="22"/>', '') +
      HEAD_PT.map((pt, i) => style('Heading' + (i + 1), 'heading ' + (i + 1), '<w:keepNext/><w:spacing w:before="200" w:after="80"/><w:outlineLvl w:val="' + i + '"/>', '<w:b/><w:sz w:val="' + pt * 2 + '"/><w:szCs w:val="' + pt * 2 + '"/>')).join('') +
      style('Quote', 'Quote', '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="BBBBBB"/></w:pBdr>', '<w:color w:val="555555"/>') +
      style('Code', 'Code', '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:line="240" w:lineRule="auto"/>', MONO + '<w:sz w:val="20"/>') +
      '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr></w:style></w:styles>',
  }
  return zipSync({ ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(HEAD + v)])), ...media }, { level: 6 })
}

// ---- OpenDocument ----

const NS = ['office', 'style', 'text', 'fo:xsl-fo-compatible', 'svg:svg-compatible', 'draw:drawing', 'meta'].map((x) => { const [p, n] = x.split(':'); return 'xmlns:' + p + '="urn:oasis:names:tc:opendocument:xmlns:' + (n || p) + ':1.0"' }).join(' ') + ' xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"'
const cm = (n) => n.toFixed(3) + 'cm'

export function toOdt (json, { title = '', titleOf = () => undefined, pictures = new Map(), paper = 'a4' } = {}) {
  const looks = new Map() // text properties -> automatic style name
  const media = {}

  // ODF joins runs of spaces, so they are written as elements.
  const text = (s) => esc(s).replace(/\t/g, '<text:tab/>').replace(/^ | {2,}/g, (x) => '<text:s text:c="' + x.length + '"/>')
  const runs = (list) => list.map((r) => {
    if (r.br) return '<text:line-break/>'
    const props = (r.bold ? ' fo:font-weight="bold"' : '') + (r.italic ? ' fo:font-style="italic"' : '') + (r.underline ? ' style:text-underline-style="solid"' : '') + (r.strike ? ' style:text-line-through-style="solid"' : '') + (r.highlight ? ' fo:background-color="#ffff00"' : '') + (r.code ? ' style:font-name="Courier New"' : '')
    let out = text(r.text)
    if (props) {
      if (!looks.has(props)) looks.set(props, 'T' + (looks.size + 1))
      out = '<text:span text:style-name="' + looks.get(props) + '">' + out + '</text:span>'
    }
    return r.link ? '<text:a xlink:type="simple" xlink:href="' + esc(r.link) + '">' + out + '</text:a>' : out
  }).join('')
  const picture = (a, at) => {
    const p = pictures.get(a.src)
    if (!p) return ''
    const name = 'Pictures/image' + (Object.keys(media).length + 1) + '.' + p.ext
    media[name] = [p.bytes, { level: 0 }]
    const [w, h] = sizeOf(p, paper, at.depth)
    return '<text:p text:style-name="' + at.style + '"><draw:frame text:anchor-type="as-char" svg:width="' + cm(w) + '" svg:height="' + cm(h) + '"><draw:image xlink:href="' + name + '" xlink:type="simple" xlink:show="embed" xlink:actuate="onLoad"/>' + (a.alt ? '<svg:desc>' + esc(a.alt) + '</svg:desc>' : '') + '</draw:frame></text:p>'
  }
  const blocks = (nodes, at) => (nodes || []).map((n) => {
    const a = n.attrs || {}
    const lead = at.lead || ''
    at.lead = ''
    const p = (style, inner) => '<text:p text:style-name="' + style + '">' + lead + inner + '</text:p>'
    if (n.type === 'heading') { const l = Math.min(6, a.level || 1); return '<text:h text:style-name="Heading_20_' + l + '" text:outline-level="' + l + '">' + lead + runs(runsOf(n.content, titleOf)) + '</text:h>' }
    if (n.type === 'paragraph') return p(at.style, runs(runsOf(n.content, titleOf)))
    if (n.type === 'codeBlock') return p('Code', runs(codeRuns(n)))
    if (n.type === 'horizontalRule') return p('Rule', '')
    if (n.type === 'image') return (lead ? p(at.style, '') : '') + picture(a, at)
    if (n.type === 'blockquote') return blocks(n.content, { ...at, depth: at.depth + 1, style: 'Quote' })
    if (/^(bullet|ordered|task)List$/.test(n.type)) {
      const start = n.type === 'orderedList' && Number.isInteger(a.start) ? a.start : 1
      return '<text:list text:style-name="' + { bulletList: 'Bullets', orderedList: 'Numbers', taskList: 'Checks' }[n.type] + '">' + (n.content || []).map((item, i) => '<text:list-item' + (i === 0 && n.type === 'orderedList' ? ' text:start-value="' + start + '"' : '') + '>' +
        blocks(item.content, { depth: at.depth + 1, style: at.style === 'Quote' ? 'Quote' : 'Item', lead: n.type === 'taskList' ? (item.attrs && item.attrs.checked ? '\u2612 ' : '\u2610 ') : '' }) + '</text:list-item>').join('') + '</text:list>'
    }
    return ''
  }).join('')

  const body = blocks(json.content, { depth: 0, style: 'Standard' }) || '<text:p text:style-name="Standard"/>'
  const levels = (kind) => Array.from({ length: 10 }, (_, i) => {
    const props = '<style:list-level-properties text:list-level-position-and-space-mode="label-alignment"><style:list-level-label-alignment text:label-followed-by="' + (kind === 'Checks' ? 'nothing' : 'listtab') + '" text:list-tab-stop-position="' + cm((i + 1) * INDENT) + '" fo:text-indent="' + cm(-INDENT) + '" fo:margin-left="' + cm((i + 1) * INDENT) + '"/></style:list-level-properties>'
    if (kind === 'Bullets') return '<text:list-level-style-bullet text:level="' + (i + 1) + '" text:bullet-char="' + ['\u2022', '\u25e6', '\u25aa'][i % 3] + '">' + props + '</text:list-level-style-bullet>'
    return '<text:list-level-style-number text:level="' + (i + 1) + '" style:num-format="' + (kind === 'Numbers' ? ['1', 'a', 'i'][i % 3] + '" style:num-suffix=".' : '') + '">' + props + '</text:list-level-style-number>'
  }).join('')
  const style = (name, para, look, parent = 'Standard', more = '') => '<style:style style:name="' + name + '" style:display-name="' + name.replace(/_20_/g, ' ') + '" style:family="paragraph"' + (parent ? ' style:parent-style-name="' + parent + '"' : '') + more + '><style:paragraph-properties ' + para + '/><style:text-properties ' + look + '/></style:style>'
  const [pw, ph] = PAPER[paper]
  const fonts = '<office:font-face-decls><style:font-face style:name="Calibri" svg:font-family="Calibri, Carlito, sans-serif"/><style:font-face style:name="Courier New" svg:font-family="\'Courier New\', monospace"/></office:font-face-decls>'
  const files = {
    'content.xml': '<office:document-content ' + NS + ' office:version="1.3">' + fonts + '<office:automatic-styles>' + [...looks].map(([props, name]) => '<style:style style:name="' + name + '" style:family="text"><style:text-properties' + props + '/></style:style>').join('') + ['Bullets', 'Numbers', 'Checks'].map((k) => '<text:list-style style:name="' + k + '">' + levels(k) + '</text:list-style>').join('') + '</office:automatic-styles><office:body><office:text>' + body + '</office:text></office:body></office:document-content>',
    'styles.xml': '<office:document-styles ' + NS + ' office:version="1.3">' + fonts + '<office:styles>' +
      style('Standard', 'fo:margin-bottom="0.21cm" fo:line-height="115%"', 'style:font-name="Calibri" fo:font-size="11pt"', '') +
      HEAD_PT.map((pt, i) => style('Heading_20_' + (i + 1), 'fo:margin-top="0.35cm" fo:margin-bottom="0.14cm" fo:keep-with-next="always"', 'fo:font-size="' + pt + 'pt" fo:font-weight="bold"', 'Standard', ' style:default-outline-level="' + (i + 1) + '"')).join('') +
      style('Item', 'fo:margin-bottom="0.07cm"', '') +
      style('Quote', 'fo:margin-left="' + cm(INDENT) + '" fo:border-left="1.5pt solid #bbbbbb" fo:padding-left="0.3cm"', 'fo:color="#555555"') +
      style('Code', 'fo:background-color="#f2f2f2" fo:line-height="100%"', 'style:font-name="Courier New" fo:font-size="10pt"') +
      style('Rule', 'fo:border-bottom="0.75pt solid #999999"', '') +
      '</office:styles><office:automatic-styles><style:page-layout style:name="Page"><style:page-layout-properties fo:page-width="' + cm(pw) + '" fo:page-height="' + cm(ph) + '" fo:margin="' + cm(MARGIN) + '"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Standard" style:page-layout-name="Page"/></office:master-styles></office:document-styles>',
    'meta.xml': '<office:document-meta ' + NS + ' office:version="1.3"><office:meta><dc:title>' + esc(title) + '</dc:title></office:meta></office:document-meta>',
  }
  files['META-INF/manifest.xml'] = '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:version="1.3" manifest:media-type="application/vnd.oasis.opendocument.text"/>' +
    ['content.xml', 'styles.xml', 'meta.xml'].map((f) => '<manifest:file-entry manifest:full-path="' + f + '" manifest:media-type="text/xml"/>').join('') +
    Object.keys(media).map((f) => '<manifest:file-entry manifest:full-path="' + f + '" manifest:media-type="' + MIME[f.split('.').pop()] + '"/>').join('') + '</manifest:manifest>'
  // The type comes first and uncompressed, so programs can read it in place.
  return zipSync({ mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }], ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, strToU8(HEAD + v)])), ...media }, { level: 6 })
}
