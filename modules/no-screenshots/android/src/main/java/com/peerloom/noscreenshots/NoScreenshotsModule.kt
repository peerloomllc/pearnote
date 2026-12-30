package com.peerloom.noscreenshots

import android.view.WindowManager
import expo.modules.kotlin.functions.Queues
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class NoScreenshotsModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("NoScreenshots")

    AsyncFunction<Unit, Boolean>("set") { on: Boolean ->
      val window = appContext.currentActivity?.window
      if (on) window?.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
      else window?.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
    }.runOnQueue(Queues.MAIN)
  }
}
