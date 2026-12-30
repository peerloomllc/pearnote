// The copy of a note or a vault that the share sheet needs. Each one gets a folder of
// its own, named after the time, and does not stay longer than it has to.

import { Platform } from 'react-native'
import * as FileSystem from 'expo-file-system/legacy'
import * as Sharing from 'expo-sharing'

const CACHE = FileSystem.cacheDirectory!
const DIR = CACHE + 'shared/'
// Android says that sharing is done as soon as an app is picked, while a mail app may
// read the file only when the mail is sent. So the copy stays this long there.
const KEEP_MS = 60 * 60_000

export async function newShareFile (name: any): Promise<string> {
  const dir = DIR + Date.now() + '/'
  await FileSystem.makeDirectoryAsync(dir, { intermediates: true })
  return dir + String(name || 'PearNote').replace(/[\\/:*?"<>|]/g, ' ')
}

export async function shareFile (uri: string, options: Sharing.SharingOptions) {
  await Sharing.shareAsync(uri, options)
  if (Platform.OS === 'ios') await FileSystem.deleteAsync(uri.slice(0, uri.lastIndexOf('/')), { idempotent: true }).catch(() => {})
}

const list = (dir: string) => FileSystem.readDirectoryAsync(dir).catch(() => [] as string[])
const remove = (uri: string) => FileSystem.deleteAsync(uri, { idempotent: true }).catch(() => {})

// The copy a picker made of a file to import, once it is read.
export async function dropCopy (uri: string) {
  if (uri.startsWith(CACHE)) await remove(uri)
}

// At the start and when the app comes back to the front.
export async function clearOldShared () {
  for (const made of await list(DIR)) {
    const age = Date.now() - Number(made)
    if (!(age >= 0 && age < KEEP_MS)) await remove(DIR + made)
  }
}

// At the start only: what 1.1.4 and older left beside the other temporary files, and
// copies from an import or a PDF that did not finish.
export async function clearLeftovers () {
  for (const name of await list(CACHE)) if (/\.(zip|pdf|docx|odt)$/i.test(name)) await remove(CACHE + name)
  for (const dir of ['Print', 'DocumentPicker', 'ImagePicker']) await remove(CACHE + dir)
}
