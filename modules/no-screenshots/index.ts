import { requireOptionalNativeModule } from 'expo-modules-core'

// Android only: iPhone has no such switch. A pop-up window takes the setting over
// when it opens, so this comes before it.
const NoScreenshots = requireOptionalNativeModule<{ set(on: boolean): Promise<void> }>('NoScreenshots')

export async function noScreenshots (on: boolean) {
  await NoScreenshots?.set(on)
}
