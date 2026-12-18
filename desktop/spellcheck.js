// Windows only. For a language Windows can check itself, Electron loads no
// word list and webFrame.isWordMisspelled (src/ui/spelling.jsx) always says a
// word is right. So the person's word list is put in the place of one Windows
// does not have, and that one is turned on: Faroese, or Tajik for Cyrillic.
// The lists come from where Electron gets them on Linux. Found on Windows 11,
// Electron 44.12.2.
const { app, net, session } = require('electron')
const fs = require('fs')
const path = require('path')

const FROM = 'https://redirector.gvt1.com/edgedl/chrome/dict/'
const LATIN = { code: 'fo', file: 'fo-FO-3-0.bdic' }
const CYRILLIC = { code: 'tg', file: 'tg-TG-5-0.bdic' }
const LISTS = {
  af: 'af-za-3-0', ca: 'ca-es-3-0', cs: 'cs-cz-3-0', da: 'da-dk-3-0', de: 'de-de-3-0', en: 'en-us-10-1', 'en-AU': 'en-au-10-1', 'en-CA': 'en-ca-10-1', 'en-GB': 'en-gb-10-1', es: 'es-es-3-0', et: 'et-ee-3-0', fr: 'fr-fr-3-0', hr: 'hr-hr-3-0', hu: 'hu-hu-3-0', id: 'id-id-3-0', it: 'it-it-3-0', lt: 'lt-lt-3-0', lv: 'lv-lv-3-0', nb: 'nb-no-3-0', nl: 'nl-nl-3-0', pl: 'pl-pl-3-0', pt: 'pt-pt-3-0', 'pt-BR': 'pt-br-3-0', ro: 'ro-ro-3-0', sk: 'sk-sk-3-0', sl: 'sl-si-3-0', sq: 'sq-3-0', sv: 'sv-se-3-0', tr: 'tr-tr-4-0', vi: 'vi-vn-3-0'
}
const CYRILLIC_LISTS = { bg: 'bg-bg-3-0', ru: 'ru-ru-3-0', sr: 'sr-3-0', uk: 'uk-ua-3-0' }

async function useWordList () {
  const locale = app.getLocale()
  const base = locale.split('-')[0]
  const list = LISTS[locale] || LISTS[base] || CYRILLIC_LISTS[base]
  if (!list) return
  const stand = CYRILLIC_LISTS[base] ? CYRILLIC : LATIN
  const dir = path.join(app.getPath('sessionData'), 'Dictionaries')
  const own = path.join(dir, 'pearnote-' + list + '.bdic')
  if (!fs.existsSync(own)) {
    const res = await net.fetch(FROM + list + '.bdic')
    const data = Buffer.from(await res.arrayBuffer())
    if (!res.ok || data.toString('latin1', 0, 4) !== 'BDic') throw new Error('no word list ' + list + ': ' + res.status)
    fs.mkdirSync(dir, { recursive: true })
    fs.writeFileSync(own + '.part', data)
    fs.renameSync(own + '.part', own)
  }
  // Electron remembers the language, so from the second start on the file is
  // already in use. It is only replaced when the computer's language changed.
  const file = path.join(dir, stand.file)
  const ses = session.defaultSession
  if (!fs.existsSync(file) || !fs.readFileSync(file).equals(fs.readFileSync(own))) {
    ses.setSpellCheckerLanguages([])
    fs.copyFileSync(own, file)
  }
  ses.setSpellCheckerLanguages([stand.code])
}

module.exports = { useWordList }
