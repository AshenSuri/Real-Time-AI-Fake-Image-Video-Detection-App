package com.aifakedetection.app.livedetection

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.WritableMap
import com.facebook.react.modules.core.DeviceEventManagerModule

/** Emits JS events for live detection (must run after RN bridge is up). */
object LiveDetectionEventBus {
  @Volatile
  private var reactContext: ReactApplicationContext? = null

  fun attach(ctx: ReactApplicationContext) {
    reactContext = ctx
  }

  fun emit(eventName: String, params: WritableMap?) {
    val ctx = reactContext ?: return
    ctx.runOnUiQueueThread {
      try {
        ctx
          .getJSModule(DeviceEventManagerModule.RCTDeviceEventEmitter::class.java)
          .emit(eventName, params)
      } catch (_: Exception) {
      }
    }
  }
}
