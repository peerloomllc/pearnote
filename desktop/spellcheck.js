// The spelling lists are part of the app (scripts/spelling-lists.js), so none is
// fetched from Google, where Electron gets them from. Not on a Mac, which checks
// spelling itself. Found on Windows 11 and Linux, Electron 44.12.2.
const { app, session } = require('electron')
const fs = require('fs')
const path = require('path')

// Nothing answers here. To be set before the app's first wait: Electron asks for a
// list it does not have as soon as the app has started.
function neverFetch () {
  session.defaultSession.setSpellCheckerDictionaryDownloadURL('http://127.0.0.1:1/')
}

const DEFAULTS = { en: 'en-US', pt: 'pt-BR' }

// The list for a language as Electron names it: "de" is de-DE-3-0.bdic.
function listFor (code, files) {
  const base = code.split('-')[0]
  const exact = (c) => files.find((f) => f.startsWith(c + '-') && /^\d+-\d+\.bdic$/.test(f.slice(c.length + 1)))
  return exact(code) || exact(DEFAULTS[base] || base) || files.find((f) => f.startsWith(base + '-') && f.endsWith('.bdic'))
}

const folder = () => path.join(app.getPath('sessionData'), 'Dictionaries')

function copy (from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true })
  fs.copyFileSync(from, to + '.part')
  fs.renameSync(to + '.part', to)
}

// Puts the lists for these languages where Electron looks for them. True if one was
// not there yet.
function putLists (lists, codes) {
  const files = fs.readdirSync(lists)
  let added = false
  for (const code of codes) {
    const name = listFor(code, files)
    if (!name || fs.existsSync(path.join(folder(), name))) continue
    copy(path.join(lists, name), path.join(folder(), name))
    added = true
  }
  return added
}

// Windows: for a language Windows can check itself, Electron loads no word list and
// webFrame.isWordMisspelled (src/ui/spelling.jsx) always says a word is right. So
// the person's word list is put in the place of one Windows does not have, and that
// one is turned on: Faroese, or Tajik for Cyrillic.
const LATIN = ['af', 'ca', 'cs', 'da', 'de', 'en', 'es', 'et', 'fr', 'hr', 'hu', 'id', 'it', 'lt', 'lv', 'nb', 'nl', 'pl', 'pt', 'ro', 'sk', 'sl', 'sq', 'sv', 'tr', 'vi']
const CYRILLIC = ['bg', 'ru', 'sr', 'uk']

function standIn (lists) {
  const locale = app.getLocale()
  const base = locale.split('-')[0]
  const stand = LATIN.includes(base) ? 'fo' : CYRILLIC.includes(base) ? 'tg' : null
  if (!stand) return
  const files = fs.readdirSync(lists)
  const own = path.join(lists, listFor(locale, files))
  // Electron remembers the language, so from the second start on the file is
  // already in use. It is only replaced when the computer's language changed.
  const file = path.join(folder(), listFor(stand, files))
  const ses = session.defaultSession
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(fs.readFileSync(own))) {
    ses.setSpellCheckerLanguages([])
    copy(own, file)
  }
  ses.setSpellCheckerLanguages([stand])
}

function useOwnLists (lists) {
  const ses = session.defaultSession
  const codes = ses.getSpellCheckerLanguages()
  // Electron may have looked already. It looks again when the languages change.
  if (putLists(lists, codes)) {
    ses.setSpellCheckerLanguages([])
    ses.setSpellCheckerLanguages(codes)
  }
  if (process.platform === 'win32') standIn(lists)
}

module.exports = { neverFetch, useOwnLists, putLists, listFor }
