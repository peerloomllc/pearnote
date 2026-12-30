// Expo config plugin: Android keeps no picture of the app for the app switcher.
//
// Android 13 and newer can be told not to take one. Before that, the window is marked
// secure while it is not in front. Screenshots the person takes inside the app keep
// working on both.
//
// Opened straight from PearNote, the app switcher shows the running app, which is not
// paused: its window only loses the focus. app/index.tsx then puts its cover up
// (pearnote:front). Not in split screen, where both apps are in use.
//
// A plugin because android/ is regenerated on every prebuild.

const { withMainActivity } = require('expo/config-plugins')

const ON_CREATE = `    super.onCreate(null)
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) setRecentsScreenshotEnabled(false)
  }

  override fun onPause() {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
    super.onPause()
  }

  override fun onResume() {
    super.onResume()
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU) window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    reactHost?.currentReactContext?.emitDeviceEvent("pearnote:front", hasFocus || isInMultiWindowMode)
  }

  // Split screen starts from the app switcher, so the cover is up by then.
  override fun onMultiWindowModeChanged(isInMultiWindowMode: Boolean, newConfig: Configuration) {
    super.onMultiWindowModeChanged(isInMultiWindowMode, newConfig)
    if (isInMultiWindowMode) reactHost?.currentReactContext?.emitDeviceEvent("pearnote:front", true)
  }
`

module.exports = (config) => withMainActivity(config, (cfg) => {
  let src = cfg.modResults.contents
  if (src.includes('setRecentsScreenshotEnabled')) return cfg
  const out = src
    .replace('import android.os.Bundle\n', 'import android.content.res.Configuration\nimport android.os.Bundle\nimport android.view.WindowManager\n')
    .replace('    super.onCreate(null)\n  }\n', ON_CREATE)
  if (!out.includes('setRecentsScreenshotEnabled') || !out.includes('import android.view.WindowManager')) throw new Error('with-android-no-recents-picture: MainActivity looks different, update this plugin')
  cfg.modResults.contents = out
  return cfg
})
