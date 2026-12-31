// The 12 words, shown by the phone itself: the page never gets them. Opened
// from Your devices > Recovery phrase (shell:phrase in app/index.tsx) after the
// phone's unlock. No fade: it has to be gone at once when the app is left. Android: no
// Modal, whose window of its own would take the focus from PearNote as if it was left.

import { useEffect } from 'react'
import { BackHandler, Modal, Platform, Pressable, ScrollView, Text, View } from 'react-native'
import * as Haptics from 'expo-haptics'
import { MAX_TEXT } from './textSize'

// DESIGN.md's palette.
const LIGHT = { card: '#ffffff', text: '#1d2118', muted: '#5a6150', primary: '#3f6b1f' }
const DARK = { card: '#1c2019', text: '#eceee6', muted: '#b2b8a8', primary: '#a6d27c' }

export default function PhraseWindow ({ words, dark, onClose }: { words: string[], dark: boolean, onClose: () => void }) {
  const c = dark ? DARK : LIGHT
  const half = Math.ceil(words.length / 2)
  const close = () => { Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {}); onClose() }
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => { onClose(); return true })
    return () => sub.remove()
  }, [])
  const Frame = Platform.OS === 'ios' ? Modal : View
  return (
    <Frame {...(Platform.OS === 'ios' ? { transparent: true, animationType: 'none' as const, supportedOrientations: ['portrait' as const, 'landscape' as const] } : { style: { position: 'absolute' as const, top: 0, left: 0, right: 0, bottom: 0 } })}>
      <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', padding: 24, backgroundColor: 'rgba(0,0,0,0.55)' }}>
        <View style={{ width: '100%', maxWidth: 420, maxHeight: '85%', borderRadius: 20, padding: 20, backgroundColor: c.card }}>
          <Text maxFontSizeMultiplier={MAX_TEXT} accessibilityRole='header' style={{ fontSize: 20, fontWeight: '700', textAlign: 'center', color: c.text, marginBottom: 16 }}>Your 12 words</Text>
          <ScrollView style={{ flexGrow: 0 }}>
            <View style={{ flexDirection: 'row' }}>
              {[words.slice(0, half), words.slice(half)].map((column, i) => (
                <View key={i} style={{ flex: 1, paddingLeft: 12 }}>
                  {column.map((word, j) => (
                    <Text key={j} maxFontSizeMultiplier={MAX_TEXT} style={{ fontSize: 18, lineHeight: 34, color: c.text }}><Text style={{ color: c.muted }}>{i * half + j + 1}.</Text> {word}</Text>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
          <Pressable accessibilityRole='button' onPress={close} style={({ pressed }) => ({ marginTop: 16, minHeight: 48, borderRadius: 12, borderWidth: 2, borderColor: c.primary, alignItems: 'center', justifyContent: 'center', transform: [{ scale: pressed ? 0.97 : 1 }] })}>
            <Text maxFontSizeMultiplier={MAX_TEXT} style={{ fontSize: 16, fontWeight: '700', color: c.primary }}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Frame>
  )
}
