import { Platform } from 'react-native'
import { requireOptionalNativeModule } from 'expo-modules-core'

// iOS-only (see ios/SiriNoteModule.swift). Elsewhere there is no module and
// these do nothing.
const SiriNote = requireOptionalNativeModule<{
  take(): string[]
  addListener(event: 'onNote', cb: () => void): { remove(): void }
}>('SiriNote')

// The texts of notes made with Siri since the last call, oldest first.
export function takeSiriNotes (): string[] {
  if (Platform.OS !== 'ios' || !SiriNote) return []
  try { return SiriNote.take() } catch { return [] }
}

// Called when Siri makes a note while the app is running.
export function onSiriNote (cb: () => void): () => void {
  if (Platform.OS !== 'ios' || !SiriNote) return () => {}
  const sub = SiriNote.addListener('onNote', cb)
  return () => sub.remove()
}
