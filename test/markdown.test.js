// Markdown in and out (src/ui/markdown.js).

const test = require('node:test')
const assert = require('node:assert/strict')
const path = require('node:path')

const load = () => import(path.join(__dirname, '..', 'src', 'ui', 'markdown.js'))
const text = (t, marks) => ({ type: 'text', text: t, ...(marks ? { marks: marks.map((m) => (typeof m === 'string' ? { type: m } : m)) } : {}) })
const p = (...c) => ({ type: 'paragraph', content: c })

test('a note goes out as GitHub Markdown', async () => {
  const { toMarkdown } = await load()
  const doc = {
    type: 'doc',
    content: [
      { type: 'heading', attrs: { level: 2 }, content: [text('Plan')] },
      p(text('Some '), text('bold', ['bold']), text(' and '), text('x', ['code']), text(' and '), text('a link', [{ type: 'link', attrs: { href: 'https://example.com' } }])),
      { type: 'taskList', content: [{ type: 'taskItem', attrs: { checked: true }, content: [p(text('done'))] }, { type: 'taskItem', attrs: { checked: false }, content: [p(text('open'))] }] },
      { type: 'bulletList', content: [{ type: 'listItem', content: [p(text('one'))] }] },
      { type: 'blockquote', content: [p(text('quoted'))] },
      p(text('# not a heading')),
    ],
  }
  assert.equal(toMarkdown(doc), '## Plan\n\nSome **bold** and `x` and [a link](https://example.com)\n\n- [x] done\n- [ ] open\n\n- one\n\n> quoted\n\n\\# not a heading\n')
})

test('pasted text: Markdown is recognised, ordinary text is not', async () => {
  const { markdownToHtml } = await load()
  assert.match(markdownToHtml('# Plan\n\n- one'), /<h1>Plan<\/h1>/)
  assert.match(markdownToHtml('This is **important**.'), /<strong>important<\/strong>/)
  for (const s of ['Just a sentence.', '2*3*4 = 24', 'snake_case_name', 'https://example.com/a_b']) assert.equal(markdownToHtml(s), null, s)
})

test('export file names: safe, short and unique', async () => {
  const { fileName } = await load()
  const taken = new Set()
  assert.equal(fileName('Shopping', taken), 'Shopping.md')
  assert.equal(fileName('shopping', taken), 'shopping 2.md')
  assert.equal(fileName('a/b: c?', taken), 'a b c.md')
  assert.equal(fileName('', taken), 'Untitled.md')
  assert.equal(fileName('x'.repeat(200), taken).length, 83)
})

test('a link to another note goes out as [[Title]], or is dropped when unknown', async () => {
  const { toMarkdown } = await load()
  const link = (noteId) => ({ type: 'noteLink', attrs: { noteId } })
  const doc = { type: 'doc', content: [p(text('See '), link('aa'), text(' and '), link('bb'), text('.'))] }
  const titles = { aa: 'Garden plan' }
  assert.equal(toMarkdown(doc, (id) => titles[id]), 'See [[Garden plan]] and .\n')
  assert.equal(toMarkdown(doc), 'See  and .\n')
})

test('a picture goes out as ![alt](path), or is left out when it has no file', async () => {
  const { toMarkdown } = await load()
  const img = { type: 'image', attrs: { src: 'k:0.1.0.10', hash: 'ab', mime: 'image/jpeg', alt: 'A dog' } }
  const doc = { type: 'doc', content: [p(text('Walk')), img] }
  assert.equal(toMarkdown(doc, null, () => 'attachments/ab.jpg'), 'Walk\n\n![A dog](attachments/ab.jpg)\n')
  assert.equal(toMarkdown(doc), 'Walk\n')
})

test('a highlight goes out and comes back in as ==text==', async () => {
  const { toMarkdown, markdownToHtml } = await load()
  const doc = { type: 'doc', content: [p(text('Read '), text('this part', ['highlight']), text(' first'))] }
  assert.equal(toMarkdown(doc), 'Read ==this part== first\n')
  assert.match(markdownToHtml('Read ==this part== first'), /Read <mark>this part<\/mark> first/)
  assert.match(markdownToHtml('==**both**== here'), /<mark><strong>both<\/strong><\/mark>/)
  assert.equal(markdownToHtml('a == b and c'), null)
})
