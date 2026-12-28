// Folders inside a vault (proposals/2026-12-28-folders.md): a folder is a tag
// row whose colour is `folder:` plus the first 12 characters of its parent's
// id, and a note is in it by a tagged row. Older versions show a grey tag.

const PREFIX = 'folder:'
const isFolder = (tag) => !!tag && !tag.deleted && typeof tag.colour === 'string' && tag.colour.startsWith(PREFIX)
const colourOf = (parent) => PREFIX + (parent ? parent.slice(0, 12) : '')

// [{ id, name, colour, deleted }] (every tag) -> [{ id, name, parent }], A to
// Z. A folder whose parent is gone, or that is inside itself, has none.
function foldersOf (tags) {
  const list = tags.filter(isFolder).sort((a, b) => (a.id < b.id ? -1 : 1))
  const parent = new Map()
  for (const f of list) {
    const pre = f.colour.slice(PREFIX.length)
    const up = pre && list.find((x) => x.id.startsWith(pre))
    parent.set(f.id, up ? up.id : null)
  }
  const loops = (id) => {
    const seen = new Set()
    for (let at = parent.get(id); at && !seen.has(at); at = parent.get(at)) {
      if (at === id) return true
      seen.add(at)
    }
    return false
  }
  return list
    .map((f) => ({ id: f.id, name: f.name, parent: loops(f.id) ? null : parent.get(f.id) }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }) || (a.id < b.id ? -1 : 1))
}

// Whether folder `id` is `top` or somewhere inside it.
function isInside (folders, id, top) {
  for (let at = id; at; at = folders.find((f) => f.id === at)?.parent) if (at === top) return true
  return false
}

module.exports = { isFolder, colourOf, foldersOf, isInside }
