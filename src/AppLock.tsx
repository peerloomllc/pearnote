// "Lock PearNote" in Settings (from PearPetal and PearCare): the phone's own unlock
// before PearNote shows anything. Only for this phone, off by default. There is no
// code of our own, so nobody can be locked out for good, and whoever knows the
// phone's code gets in.

import { View, Text, Pressable } from 'react-native'
import AsyncStorage from '@react-native-async-storage/async-storage'
import * as LocalAuthentication from 'expo-local-authentication'

const LOCK_KEY = 'pearnote:appLock'
// The share sheet, the camera or the file picker must not ask again.
export const LOCK_GRACE_MS = 60_000

export const lockIsOn = async () => (await AsyncStorage.getItem(LOCK_KEY).catch(() => null)) === '1'
export const saveLock = (on: boolean) => AsyncStorage.setItem(LOCK_KEY, on ? '1' : '0').catch(() => {})

// Can this phone ask at all? The person can remove the phone's code after turning the
// lock on, and a lock nobody can open would keep them from their notes. So every
// place that holds someone out checks this first.
export async function canAuthenticate (): Promise<boolean> {
  try { return (await LocalAuthentication.getEnrolledLevelAsync()) !== LocalAuthentication.SecurityLevel.NONE } catch { return false }
}

export type Unlocked = 'yes' | 'cancelled' | 'refused'
export async function promptUnlock (promptMessage = 'Unlock PearNote'): Promise<Unlocked> {
  try {
    // disableDeviceFallback false: the phone's code is offered when a face or finger fails.
    const r: any = await LocalAuthentication.authenticateAsync({ promptMessage, cancelLabel: 'Cancel', disableDeviceFallback: false })
    return r?.success ? 'yes' : /cancel/.test(String(r?.error)) ? 'cancelled' : 'refused'
  } catch { return 'refused' }
}

// What covers the notes while PearNote is locked, and on iPhone whenever it is not in
// front: there it is also the picture in the app switcher (Android has none,
// plugins/with-android-no-recents-picture.js). Without the lock a touch takes it away,
// in case the app is in front again and the phone did not say so.
export function LockCover ({ dark, bg, locked, busy, onUnlock, onTouch }: { dark: boolean, bg: string, locked: boolean, busy: boolean, onUnlock: () => void, onTouch: () => void }) {
  return (
    <View accessibilityViewIsModal onTouchStart={locked ? undefined : onTouch} style={{ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, backgroundColor: bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
      <Text maxFontSizeMultiplier={1.4} style={{ color: dark ? '#eceee6' : '#1d2118', fontSize: 28, fontWeight: '700', textAlign: 'center' }}>PearNote</Text>
      {locked && <Text maxFontSizeMultiplier={1.4} style={{ color: dark ? '#b2b8a8' : '#5a6150', fontSize: 16, marginTop: 8, textAlign: 'center' }}>Locked</Text>}
      {locked && (
        <Pressable
          accessibilityRole='button'
          onPress={onUnlock}
          disabled={busy}
          style={({ pressed }) => ({ marginTop: 28, minHeight: 48, minWidth: 200, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center', borderRadius: 16, backgroundColor: dark ? '#a6d27c' : '#3f6b1f', transform: [{ scale: pressed ? 0.97 : 1 }] })}
        >
          <Text maxFontSizeMultiplier={1.4} style={{ color: dark ? '#14200a' : '#ffffff', fontSize: 16, fontWeight: '700' }}>{busy ? 'Unlocking...' : 'Unlock'}</Text>
        </Pressable>
      )}
    </View>
  )
}
