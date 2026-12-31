// The text follows the phone's text size, from 100 to 140%. The page: Android scales it
// with textZoom, iPhone with -webkit-text-size-adjust (as in PearPetal). The phone's own
// windows: maxFontSizeMultiplier.
export const MAX_TEXT = 1.4
export const textPercent = (fontScale: number) => Math.round(Math.min(Math.max(fontScale, 1), MAX_TEXT) * 100)
