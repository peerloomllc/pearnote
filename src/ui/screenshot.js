// Store screenshot mode. The shell sets window.__PEARNOTE_SCREENSHOT_SCENE (a
// scene number) before this bundle runs, when the app's documents folder holds
// a file named screenshot-scene. Only the capture scripts write that file:
// scripts/android-screenshots.sh through `adb shell run-as` (debug builds
// only) and scripts/ios-screenshots.sh through `xcrun simctl` (Simulator).
// scripts/desktop-screenshots.js sets it in the desktop app before the page
// loads.
//
// With a scene set, ipc.js answers every call from the made-up notes below
// instead of the worklet and the shell, the theme is light, first run is
// over and the clock is frozen, so each capture is the same every time.
// App.jsx opens the screen ROUTE names. Everyone here is made up.
//
// Scenes:
//   1  The notes list: pinned notes, tags
//   2  A packing checklist
//   3  The garden plan: a picture, a link to another note, Linked from
//   4  Search for "tomato"
//   5  Sharing the packing list with two people
//   6  Your devices

import { noteState } from './transfer.js'
import { toB64 } from './Editor.jsx'
import { GARDEN_PLAN_JPEG } from './screenshot-picture.js'

const raw = typeof window !== 'undefined' ? window.__PEARNOTE_SCREENSHOT_SCENE : null
export const SCENE = Number.isInteger(raw) ? raw : null

const NOW = new Date(2026, 2, 14, 9, 41).getTime()
const at = (daysAgo, h, m) => { const d = new Date(NOW); d.setDate(d.getDate() - daysAgo); d.setHours(h, m, 0, 0); return d.getTime() }

const TAGS = [
  { id: 't-garden', name: 'Garden', colour: 'green' },
  { id: 't-trips', name: 'Trips', colour: 'blue' },
  { id: 't-recipes', name: 'Recipes', colour: 'orange' },
  { id: 't-ideas', name: 'Ideas', colour: 'purple' },
]

const PICTURE = '<img data-src="shot:garden-plan" data-hash="garden-plan" data-mime="image/jpeg" data-width="900" data-height="600" alt="Garden plan">'

// [id, Markdown, { pinned, tags, updated, shared }]
const NOTES = [
  ['n-coast', `# Weekend at the coast

Leave Friday after lunch. Ferry at 4:30.

## Packing

- [x] Rain jackets
- [x] Walking boots
- [x] Phone chargers
- [ ] Swimming things
- [ ] Binoculars
- [ ] Snacks for the ferry
- [ ] Book for the train back

## Do before we go

- [x] Ask Mo to feed the cat
- [ ] Water the greenhouse`, { pinned: true, tags: ['t-trips'], updated: at(0, 8, 52), shared: 'owner' }],
  ['n-garden', `# Garden plan

${PICTURE}

Tomatoes go in the sunniest bed again, against the fence. Beans and peas swap with the squash this year so the soil gets a rest.

Seeds still to buy are on [[Seed order]].`, { pinned: true, tags: ['t-garden'], updated: at(0, 9, 12) }],
  ['n-seeds', `# Seed order

- Tomato: Sungold, Gardener's Delight
- Climbing beans: Cobra
- Peas: Hurst Green Shaft
- Courgette: Defender
- Basil, parsley, chives

Order by the end of the month.`, { tags: ['t-garden'], updated: at(1, 19, 5) }],
  ['n-sauce', `# Tomato sauce for the freezer

Makes 6 jars. Roast 2 kg tomatoes with garlic and olive oil for an hour, then blend with basil and a pinch of sugar.

Freezes for 6 months.`, { tags: ['t-recipes'], updated: at(2, 17, 30) }],
  ['n-spring', `# Spring jobs

- [x] Clean the greenhouse
- [ ] Sow tomatoes indoors
- [ ] Mend the bean frame
- [ ] Mulch the fruit bushes

See the [[Garden plan]] for where everything goes.`, { tags: ['t-garden'], updated: at(3, 10, 15) }],
  ['n-book', `# Book club, April

Hosting this time. Read up to chapter 12. Ask everyone to bring one question.`, { tags: ['t-ideas'], updated: at(5, 21, 40) }],
  ['n-gifts', `# Gift ideas

- Dad: a good pair of secateurs
- Lou: pottery class voucher
- Sam: the board game from the café`, { tags: ['t-ideas'], updated: at(9, 12, 3) }],
  ['n-soup', `# Leek and potato soup

Soften 3 leeks in butter, add 4 potatoes and a litre of stock. Simmer 20 minutes, blend half.`, { tags: ['t-recipes'], updated: at(12, 18, 20) }],
]

// Where each scene starts (App.jsx).
const ROUTES = {
  1: { screen: { name: 'list' } },
  2: { screen: { name: 'note', id: 'n-coast' } },
  3: { screen: { name: 'note', id: 'n-garden' } },
  4: { screen: { name: 'list' }, q: 'tomato' },
  5: { screen: { name: 'note', id: 'n-coast' }, sheet: 'share' },
  6: { screen: { name: 'devices' } },
}
export const ROUTE = SCENE != null ? ROUTES[SCENE] || ROUTES[1] : null

const plain = (md) => md.replace(/<[^>]+>/g, '').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/^#+\s*/gm, '').replace(/^- \[[ x]\] /gm, '').replace(/^- /gm, '')

const titleOf = (md) => md.split('\n')[0].replace(/^#+\s*/, '')
const ids = new Map(NOTES.map(([id, md]) => [titleOf(md), id]))
const states = new Map()
const stateOf = (id) => {
  if (!states.has(id)) states.set(id, toB64(noteState(NOTES.find((n) => n[0] === id)[1], null, ids)))
  return states.get(id)
}

const summary = ([id, md, o]) => {
  const lines = plain(md).split('\n').map((l) => l.trim()).filter(Boolean)
  return { id, title: lines[0], snippet: lines.slice(1).join(' ').slice(0, 140), text: plain(md).toLowerCase(), created: o.updated, updated: o.updated, rev: 1, pinned: !!o.pinned, tags: o.tags || [], folder: null, trashedAt: null, shared: o.shared || null, alone: false }
}

function list ({ trash, tag, q }) {
  if (trash) return []
  const query = String(q || '').trim().toLowerCase()
  return NOTES.map(summary)
    .filter((n) => (!tag || n.tags.includes(tag)) && (!query || n.text.includes(query)))
    .sort((a, b) => (b.pinned - a.pinned) || (b.updated - a.updated))
    .map(({ text, ...n }) => n)
}

const linksTo = (id) => {
  const title = titleOf(NOTES.find((n) => n[0] === id)[1])
  return NOTES.filter((n) => n[0] !== id && n[1].includes('[[' + title + ']]')).map((n) => ({ id: n[0], title: titleOf(n[1]), updated: n[2].updated }))
}

const MEMBERS = [
  { identity: 'a'.repeat(64), role: 'owner', you: true, name: 'Ann', avatarHash: null },
  { identity: '5a3e'.repeat(16), role: 'editor', you: false, name: 'Sam', avatarHash: null },
  { identity: '9c71'.repeat(16), role: 'viewer', you: false, name: 'Priya', avatarHash: null },
]

const DEVICES = [
  { writerKey: '1'.repeat(64), nickname: "Ann's phone", platform: 'android', self: true },
  { writerKey: '2'.repeat(64), nickname: 'Kitchen laptop', platform: 'linux', self: false },
  { writerKey: '3'.repeat(64), nickname: "Ann's tablet", platform: 'ios', self: false },
]

const P = (v) => Promise.resolve(v)

export function sceneCall (method, args) {
  switch (method) {
    case 'note:list': return P(list(args))
    case 'note:open': return P({ id: args.id, state: stateOf(args.id), shared: null, editable: true })
    case 'note:backlinks': return P(linksTo(args.id))
    case 'note:mentions': return P([])
    case 'note:members': return P(MEMBERS)
    case 'note:versions': return P([])
    case 'tag:list': return P(TAGS)
    case 'folder:list': return P([])
    case 'picture:get': return P({ base64: GARDEN_PLAN_JPEG })
    case 'device:list': return P(DEVICES)
    case 'notebook:status': return P({})
    case 'profile:get': return P({ name: 'Ann', avatar: null })
    case 'relay:get': return P({ on: true })
    case 'seeder:list': return P([])
    case 'shell:link:take': return P(null)
    default: return P(null)
  }
}

function freezeDate () {
  const OrigDate = window.Date
  const FrozenDate = function (...a) { return a.length === 0 ? new OrigDate(NOW) : new OrigDate(...a) }
  FrozenDate.now = () => NOW
  FrozenDate.parse = OrigDate.parse
  FrozenDate.UTC = OrigDate.UTC
  FrozenDate.prototype = OrigDate.prototype
  window.Date = FrozenDate
}

// Light theme, first run over, no reminder dot for the 12 words and the
// frozen clock. Called once by ipc.js.
export function installScreenshotEnv () {
  try {
    const ls = window.localStorage
    ls.setItem('pearnote:theme', 'light')
    ls.setItem('pearnote:look', 'pear')
    ls.setItem('pearnote:firstRun', 'done')
    ls.setItem('pearnote:whatsNewSeen', '999.0.0')
    ls.setItem('pearnote:phraseShown', '1')
    // Scene 3 shows the links to the garden plan.
    ls.setItem('pearnote:hidden', JSON.stringify({ linksOpen: SCENE === 3 }))
  } catch {}
  freezeDate()
}
