package com.aifakedetection.app.livedetection

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.media.projection.MediaProjectionManager
import android.net.Uri
import android.provider.Settings
import androidx.core.content.ContextCompat
import com.facebook.react.bridge.BaseActivityEventListener
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * Bridges Android MediaProjection + foreground capture to React Native.
 * Requires a development build (`expo run:android`) — Expo Go does not ship this module.
 */
class LiveDetectionModule(private val reactContext: ReactApplicationContext) :
  ReactContextBaseJavaModule(reactContext) {

  private var pendingProjectionPromise: Promise? = null
  private var pendingProjectionMode: String = LiveDetectionCaptureService.MODE_CONTINUOUS

  private val activityListener =
    object : BaseActivityEventListener() {
      override fun onActivityResult(activity: Activity, requestCode: Int, resultCode: Int, intent: Intent?) {
        if (requestCode != REQUEST_MEDIA_PROJECTION) return
        val promise = pendingProjectionPromise ?: return
        val mode = pendingProjectionMode
        pendingProjectionPromise = null
        pendingProjectionMode = LiveDetectionCaptureService.MODE_CONTINUOUS
        if (resultCode == Activity.RESULT_OK && intent != null) {
          val svc = Intent(reactContext, LiveDetectionCaptureService::class.java).apply {
            putExtra(LiveDetectionCaptureService.EXTRA_CAPTURE_MODE, mode)
            putExtra(LiveDetectionCaptureService.EXTRA_RESULT_CODE, resultCode)
            putExtra(LiveDetectionCaptureService.EXTRA_DATA_INTENT, intent)
          }
          ContextCompat.startForegroundService(reactContext, svc)
          promise.resolve(true)
        } else {
          promise.reject("E_CANCELLED", "Screen capture was not granted.")
        }
      }
    }

  init {
    reactContext.addActivityEventListener(activityListener)
    LiveDetectionEventBus.attach(reactContext)
  }

  override fun getName(): String = "LiveDetectionModule"

  @ReactMethod
  fun configure(apiBaseUrl: String) {
    LiveDetectionPrefs.apiBaseUrl = apiBaseUrl.trim().trimEnd('/')
  }

  @ReactMethod
  fun hasOverlayPermission(promise: Promise) {
    promise.resolve(Settings.canDrawOverlays(reactContext))
  }

  @ReactMethod
  fun openOverlaySettings() {
    val intent =
      Intent(
        Settings.ACTION_MANAGE_OVERLAY_PERMISSION,
        Uri.parse("package:${reactContext.packageName}"),
      )
    intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    reactContext.startActivity(intent)
  }

  @ReactMethod
  fun requestMediaProjection(promise: Promise) {
    pendingProjectionMode = LiveDetectionCaptureService.MODE_CONTINUOUS
    requestMediaProjectionInner(promise)
  }

  @ReactMethod
  fun requestFloatingTapProjection(promise: Promise) {
    pendingProjectionMode = LiveDetectionCaptureService.MODE_TAP
    requestMediaProjectionInner(promise)
  }

  @ReactMethod
  fun setFloatingResultDeepLink(id: String) {
    FloatingTapBridge.pendingResultId = id.trim().takeIf { it.isNotEmpty() }
  }

  private fun requestMediaProjectionInner(promise: Promise) {
    val activity = reactApplicationContext.currentActivity
    if (activity == null) {
      promise.reject("E_NO_ACTIVITY", "No foreground activity for screen capture permission.")
      return
    }
    if (pendingProjectionPromise != null) {
      promise.reject("E_BUSY", "Another projection request is already in progress.")
      return
    }
    pendingProjectionPromise = promise
    val mgr = activity.getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
    val captureIntent = mgr.createScreenCaptureIntent()
    activity.startActivityForResult(captureIntent, REQUEST_MEDIA_PROJECTION)
  }

  @ReactMethod
  fun stopLiveCapture() {
    val i = Intent(reactContext, LiveDetectionCaptureService::class.java).apply {
      action = LiveDetectionCaptureService.ACTION_STOP
    }
    try {
      reactContext.startService(i)
    } catch (_: Exception) {
    }
  }

  companion object {
    private const val REQUEST_MEDIA_PROJECTION = 0x4c44 // "LD"
  }
}
