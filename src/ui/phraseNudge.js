// A dot on the way to the recovery phrase until this device has shown the
// 12 words, or had them typed in to restore (PearOffice's nudge). With no
// cloud copy, losing the only device without the words loses every note.
const KEY = 'pearnote:phraseShown'

export function phraseShown () {
  try { return localStorage.getItem(KEY) === '1' } catch { return true }
}

export function markPhraseShown () {
  try { localStorage.setItem(KEY, '1') } catch {}
}
