package com.aifakedetection.app.livedetection

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.net.Uri
import android.graphics.drawable.GradientDrawable
import android.graphics.PixelFormat
import android.hardware.display.DisplayManager
import android.hardware.display.VirtualDisplay
import android.media.Image
import android.media.ImageReader
import android.media.projection.MediaProjection
import android.media.projection.MediaProjectionManager
import android.os.Build
import android.os.Handler
import android.os.HandlerThread
import android.os.IBinder
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import android.animation.ObjectAnimator
import android.animation.PropertyValuesHolder
import android.view.ViewGroup
import android.widget.ProgressBar
import android.view.Gravity
import android.view.MotionEvent
import android.view.View
import android.view.WindowManager
import android.widget.FrameLayout
import android.widget.ImageView
import android.widget.LinearLayout
import android.widget.TextView
import androidx.core.app.NotificationCompat
import com.facebook.react.bridge.Arguments
import com.aifakedetection.app.AppForegroundTracker
import com.aifakedetection.app.MainActivity
import com.aifakedetection.app.R
import org.json.JSONObject
import java.io.ByteArrayOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.atomic.AtomicBoolean
import kotlin.math.abs
import kotlin.math.min
import kotlin.math.roundToInt

private data class LivePredictHttpResult(val json: JSONObject, val rawBody: String)

/**
 * Foreground service: MediaProjection capture, periodic JPEG samples, HTTP to `/api/predict-live-frame`,
 * small overlay bubble. Stops immediately on [ACTION_STOP] or notification Stop.
 *
 * Not available in Expo Go — use `npx expo run:android` (development build).
 */
class LiveDetectionCaptureService : Service() {

  private val mainHandler = Handler(Looper.getMainLooper())
  private var capThread: HandlerThread? = null
  private var capHandler: Handler? = null

  private var mediaProjection: MediaProjection? = null
  private var virtualDisplay: VirtualDisplay? = null
  private var imageReader: ImageReader? = null

  private val running = AtomicBoolean(false)
  private val tapScanInFlight = AtomicBoolean(false)
  private var lastHash: Long? = null
  private var sampleRunnable: Runnable? = null
  private var captureMode: String = MODE_CONTINUOUS

  private var overlay: LiveOverlay? = null

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onCreate() {
    super.onCreate()
    createNotificationChannel()
    capThread = HandlerThread("live-detect-cap").also { it.start() }
    capHandler = Handler(capThread!!.looper)
  }

  override fun onDestroy() {
    tearDown()
    capThread?.quitSafely()
    capThread = null
    capHandler = null
    super.onDestroy()
  }

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent?.action == ACTION_STOP) {
      tearDown()
      stopSelf()
      emitStopped()
      return START_NOT_STICKY
    }

    startForeground(NOTIFICATION_ID, buildNotification())

    if (mediaProjection == null) {
      val resultCode = intent?.getIntExtra(EXTRA_RESULT_CODE, 0) ?: 0
      val data =
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
          intent?.getParcelableExtra(EXTRA_DATA_INTENT, Intent::class.java)
        } else {
          @Suppress("DEPRECATION")
          intent?.getParcelableExtra(EXTRA_DATA_INTENT)
        }
      if (resultCode == 0 || data == null) {
        emitError("Missing MediaProjection result")
        stopSelf()
        return START_NOT_STICKY
      }
      captureMode = intent?.getStringExtra(EXTRA_CAPTURE_MODE) ?: MODE_CONTINUOUS
      val mgr = getSystemService(Context.MEDIA_PROJECTION_SERVICE) as MediaProjectionManager
      mediaProjection = mgr.getMediaProjection(resultCode, data)
      mediaProjection?.registerCallback(
        object : MediaProjection.Callback() {
          override fun onStop() {
            mainHandler.post {
              tearDown()
              stopSelf()
              emitStopped()
            }
          }
        },
        mainHandler,
      )
      startVirtualDisplay()
      running.set(true)
      overlay = LiveOverlay(this, captureMode)
      mainHandler.post { overlay?.attach() }
      if (captureMode == MODE_CONTINUOUS) {
        scheduleSampleLoop()
      }
    }

    return START_STICKY
  }

  /** Overlay bubble failed to add (permission revoked, OEM blocked WindowManager, etc.). */
  fun notifyOverlayFailed(msg: String) {
    mainHandler.post { emitError(msg) }
  }

  /** User tapped the floating bubble (tap-only mode): one frame + predict + JS persist + compact result UI. */
  fun requestFloatingTapCapture() {
    if (captureMode != MODE_TAP || !running.get()) return
    val ch = capHandler ?: return
    if (!tapScanInFlight.compareAndSet(false, true)) return
    mainHandler.post { overlay?.setScanningUi(true) }
    ch.post { processTapCaptureFrame() }
  }

  private fun processTapCaptureFrame() {
    var image: Image? = null
    var bmp: Bitmap? = null
    try {
      if (!running.get() || captureMode != MODE_TAP) return
      val reader = imageReader ?: run {
        mainHandler.post {
          overlay?.setScanningUi(false)
          overlay?.showTapError("Could not capture screen.")
        }
        return
      }
      image = reader.acquireLatestImage() ?: run {
        mainHandler.post {
          overlay?.setScanningUi(false)
          overlay?.showTapError("Could not capture screen.")
        }
        return
      }
      if (shouldSkipSensitiveHeuristic(image)) {
        image.close()
        image = null
        mainHandler.post {
          overlay?.setScanningUi(false)
          overlay?.showTapError("Could not capture screen.")
        }
        return
      }
      bmp = imageToBitmap(image)
      image.close()
      image = null

      val jpegBytes = scaleToJpeg512(bmp)
      bmp.recycle()
      bmp = null

      val base = LiveDetectionPrefs.apiBaseUrl.trim()
      if (base.isEmpty()) {
        mainHandler.post {
          overlay?.setScanningUi(false)
          overlay?.showTapError("API base URL not configured.")
        }
        return
      }

      val pr = postPredictLiveFrame(base, jpegBytes, floatingSource = true)
      val jpegB64 = Base64.encodeToString(jpegBytes, Base64.NO_WRAP)
      mainHandler.post {
        overlay?.setScanningUi(false)
        overlay?.updateFromJson(pr.json)
        emitFloatingResult(pr.rawBody, jpegB64)
      }
    } catch (e: Exception) {
      mainHandler.post {
        overlay?.setScanningUi(false)
        overlay?.showTapError(
          if (e.message?.contains("429", ignoreCase = true) == true) {
            "Rate limited — wait a few seconds."
          } else {
            "Result uncertain — prediction service unavailable."
          },
        )
      }
    } finally {
      image?.close()
      bmp?.recycle()
      tapScanInFlight.set(false)
    }
  }

  private fun scheduleSampleLoop() {
    sampleRunnable?.let { capHandler?.removeCallbacks(it) }
    sampleRunnable =
      Runnable {
        if (!running.get()) return@Runnable
        capHandler?.post { processOneFrame() }
      }
    capHandler?.postDelayed(sampleRunnable!!, SAMPLE_INTERVAL_MS)
  }

  private fun processOneFrame() {
    if (!running.get() || captureMode != MODE_CONTINUOUS) return
    val reader = imageReader ?: run {
      if (running.get() && captureMode == MODE_CONTINUOUS) scheduleSampleLoop()
      return
    }
    var image: Image? = null
    var bmp: Bitmap? = null
    try {
      image = reader.acquireLatestImage() ?: run {
        if (running.get() && captureMode == MODE_CONTINUOUS) scheduleSampleLoop()
        return
      }
      if (shouldSkipSensitiveHeuristic(image)) {
        image.close()
        image = null
        if (running.get() && captureMode == MODE_CONTINUOUS) scheduleSampleLoop()
        return
      }
      bmp = imageToBitmap(image)
      image.close()
      image = null

      val h = dHash64(bmp)
      val prev = lastHash
      if (prev != null && hamming(prev, h) < DUPLICATE_HAMMING_MAX) {
        bmp.recycle()
        bmp = null
        if (running.get() && captureMode == MODE_CONTINUOUS) scheduleSampleLoop()
        return
      }
      lastHash = h

      val jpegBytes = scaleToJpeg512(bmp)
      bmp.recycle()
      bmp = null

      val base = LiveDetectionPrefs.apiBaseUrl.trim()
      if (base.isEmpty()) {
        emitError("API base URL not configured")
        if (running.get() && captureMode == MODE_CONTINUOUS) scheduleSampleLoop()
        return
      }

      val pr = postPredictLiveFrame(base, jpegBytes, floatingSource = false)
      val verdictJson = pr.json
      mainHandler.post {
        overlay?.updateFromJson(verdictJson)
        emitResult(verdictJson)
      }
    } catch (e: Exception) {
      mainHandler.post {
        overlay?.setErrorMessage(e.message ?: "Capture error")
        emitError(e.message ?: "Error")
      }
    } finally {
      image?.close()
      bmp?.recycle()
    }
    if (running.get() && captureMode == MODE_CONTINUOUS) scheduleSampleLoop()
  }

  private fun startVirtualDisplay() {
    val projection = mediaProjection ?: return
    val metrics = resources.displayMetrics
    val maxW = min(720, metrics.widthPixels)
    val maxH = min(1280, metrics.heightPixels)
    val w = maxW
    val h = (metrics.heightPixels * w / metrics.widthPixels).coerceIn(1, maxH)
    imageReader = ImageReader.newInstance(w, h, PixelFormat.RGBA_8888, 2)
    virtualDisplay =
      projection.createVirtualDisplay(
        "LiveDetect",
        w,
        h,
        metrics.densityDpi,
        DisplayManager.VIRTUAL_DISPLAY_FLAG_AUTO_MIRROR,
        imageReader?.surface,
        null,
        capHandler,
      )
  }

  private fun tearDown() {
    running.set(false)
    sampleRunnable?.let { capHandler?.removeCallbacks(it) }
    sampleRunnable = null
    mainHandler.post { overlay?.detach(); overlay = null }
    virtualDisplay?.release()
    virtualDisplay = null
    imageReader?.close()
    imageReader = null
    mediaProjection?.stop()
    mediaProjection = null
    lastHash = null
  }

  private fun emitResult(json: JSONObject) {
    val map =
      Arguments.createMap().apply {
        putString("verdict", json.optString("verdict", "inconclusive"))
        putDouble("confidence", json.optDouble("confidence", 0.0))
        putString("summary", json.optString("summary", ""))
      }
    LiveDetectionEventBus.emit(EVENT_FRAME_RESULT, map)
  }

  private fun emitFloatingResult(rawBody: String, jpegBase64: String) {
    val map =
      Arguments.createMap().apply {
        putString("rawJson", rawBody)
        putString("jpegBase64", jpegBase64)
      }
    LiveDetectionEventBus.emit(LiveDetectionCaptureService.EVENT_FLOATING_RESULT, map)
  }

  private fun emitError(msg: String) {
    val map =
      Arguments.createMap().apply {
        putString("error", msg)
      }
    LiveDetectionEventBus.emit(EVENT_FRAME_RESULT, map)
  }

  private fun emitStopped() {
    LiveDetectionEventBus.emit(EVENT_STOPPED, Arguments.createMap())
  }

  private fun createNotificationChannel() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      val ch =
        NotificationChannel(
          CHANNEL_ID,
          getString(R.string.live_detection_channel_name),
          NotificationManager.IMPORTANCE_LOW,
        ).apply {
          description = getString(R.string.live_detection_channel_desc)
        }
      (getSystemService(NOTIFICATION_SERVICE) as NotificationManager).createNotificationChannel(ch)
    }
  }

  private fun buildNotification(): Notification {
    val stopIntent =
      Intent(this, LiveDetectionCaptureService::class.java).apply { action = ACTION_STOP }
    val stopPi =
      PendingIntent.getService(
        this,
        0,
        stopIntent,
        PendingIntent.FLAG_UPDATE_CURRENT or pendingImmutable(),
      )
    return NotificationCompat.Builder(this, CHANNEL_ID)
      .setSmallIcon(android.R.drawable.ic_menu_camera)
      .setContentTitle(getString(R.string.live_detection_notification_title))
      .setContentText(getString(R.string.live_detection_notification_text))
      .setOngoing(true)
      .addAction(android.R.drawable.ic_delete, getString(R.string.live_detection_stop), stopPi)
      .build()
  }

  private fun pendingImmutable(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      PendingIntent.FLAG_IMMUTABLE
    } else {
      0
    }

  companion object {
    const val ACTION_STOP = "com.aifakedetection.app.LIVE_DETECTION_STOP"
    const val EXTRA_RESULT_CODE = "ld_result_code"
    const val EXTRA_DATA_INTENT = "ld_data_intent"
    const val EXTRA_CAPTURE_MODE = "ld_capture_mode"
    const val MODE_CONTINUOUS = "continuous"
    const val MODE_TAP = "tap"

    const val EVENT_FRAME_RESULT = "LiveDetectionFrameResult"
    const val EVENT_STOPPED = "LiveDetectionStopped"
    const val EVENT_FLOATING_RESULT = "LiveDetectionFloatingResult"

    private const val CHANNEL_ID = "live_detection_capture"
    private const val NOTIFICATION_ID = 71042
    private const val SAMPLE_INTERVAL_MS = 4000L
    private const val DUPLICATE_HAMMING_MAX = 8

    private fun grayscale(rgb: Int): Int {
      val r = (rgb shr 16) and 0xff
      val g = (rgb shr 8) and 0xff
      val b = rgb and 0xff
      return (r * 30 + g * 59 + b * 11) / 100
    }

    private fun dHash64(bitmap: Bitmap): Long {
      val small = Bitmap.createScaledBitmap(bitmap, 9, 8, true)
      val pixels = IntArray(72)
      small.getPixels(pixels, 0, 9, 0, 0, 9, 8)
      if (small != bitmap) small.recycle()
      var hash = 0L
      var bit = 0
      for (y in 0 until 8) {
        for (x in 0 until 8) {
          val left = grayscale(pixels[y * 9 + x])
          val right = grayscale(pixels[y * 9 + x + 1])
          if (left > right) {
            hash = hash or (1L shl bit)
          }
          bit++
        }
      }
      return hash
    }

    private fun hamming(a: Long, b: Long): Int = java.lang.Long.bitCount(a xor b)

    private fun imageToBitmap(image: Image): Bitmap {
      val plane = image.planes[0]
      val buffer = plane.buffer
      val pixelStride = plane.pixelStride
      val rowStride = plane.rowStride
      val rowPadding = rowStride - pixelStride * image.width
      val ps = pixelStride.coerceAtLeast(1)
      val w = image.width + rowPadding / ps
      val bitmap = Bitmap.createBitmap(w, image.height, Bitmap.Config.ARGB_8888)
      buffer.rewind()
      bitmap.copyPixelsFromBuffer(buffer)
      return if (w != image.width) {
        val cropped = Bitmap.createBitmap(bitmap, 0, 0, image.width, image.height)
        bitmap.recycle()
        cropped
      } else {
        bitmap
      }
    }

    /** Skip mostly uniform / very dark frames (may be password fields or idle screen). */
    private fun shouldSkipSensitiveHeuristic(image: Image): Boolean {
      val plane = image.planes[0]
      val buffer = plane.buffer.duplicate()
      val rowStride = plane.rowStride
      val w = image.width
      val h = image.height
      val step = 48
      var sum = 0L
      var sumSq = 0L
      var n = 0
      for (y in 0 until h step step) {
        for (x in 0 until w step step) {
          val offset = y * rowStride + x * 4
          if (offset + 2 >= buffer.limit()) continue
          val r = buffer.get(offset).toInt() and 0xff
          val g = buffer.get(offset + 1).toInt() and 0xff
          val b = buffer.get(offset + 2).toInt() and 0xff
          val lum = (r * 30 + g * 59 + b * 11) / 100
          sum += lum
          sumSq += lum * lum
          n++
        }
      }
      if (n == 0) return false
      val mean = (sum / n).toDouble()
      val variance = (sumSq / n) - mean * mean
      val std = kotlin.math.sqrt(variance.coerceAtLeast(0.0))
      return mean < 22 && std < 14
    }

    private fun scaleToJpeg512(src: Bitmap): ByteArray {
      val targetW = 512
      val scaled =
        if (src.width <= targetW) {
          src
        } else {
          val ratio = targetW.toFloat() / src.width
          val nh = (src.height * ratio).roundToInt().coerceAtLeast(1)
          Bitmap.createScaledBitmap(src, targetW, nh, true)
        }
      val stream = ByteArrayOutputStream()
      scaled.compress(Bitmap.CompressFormat.JPEG, 82, stream)
      if (scaled != src) scaled.recycle()
      return stream.toByteArray()
    }

    private fun postPredictLiveFrame(apiBase: String, jpeg: ByteArray, floatingSource: Boolean): LivePredictHttpResult {
      val b64 = Base64.encodeToString(jpeg, Base64.NO_WRAP)
      val url = URL("$apiBase/api/predict-live-frame")
      val conn = (url.openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        setRequestProperty("Content-Type", "application/json")
        doOutput = true
        connectTimeout = 25_000
        readTimeout = 120_000
      }
      val bodyJson =
        JSONObject()
          .put("imageBase64", b64)
          .put("mimeType", "image/jpeg")
          .put("liveMode", true)
      if (floatingSource) {
        bodyJson.put("source", "floating_overlay")
      }
      val body = bodyJson.toString()
      conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
      val code = conn.responseCode
      val text =
        (if (code in 200..299) conn.inputStream else conn.errorStream).bufferedReader().use { it.readText() }
      conn.disconnect()
      if (code == 429) {
        throw Exception("429 Rate limited — wait a few seconds.")
      }
      if (code !in 200..299) {
        val err =
          try {
            JSONObject(text).optJSONObject("error")?.optString("message") ?: text.take(200)
          } catch (_: Exception) {
            text.take(200)
          }
        throw Exception(err)
      }
      val json = JSONObject(text)
      if (!json.optBoolean("success", false)) {
        throw Exception("Unexpected API response")
      }
      return LivePredictHttpResult(json, text)
    }
  }
}

/** Draggable overlay: continuous live sampling + top sentinel, or tap-only floating scan + compact result card. */
private class LiveOverlay(
  private val service: LiveDetectionCaptureService,
  private val captureMode: String,
) {
  private var wm: WindowManager? = null
  private var params: WindowManager.LayoutParams? = null
  private var root: FrameLayout? = null
  private var expanded = false
  private var bubbleRoot: FrameLayout? = null
  private var card: LinearLayout? = null
  private var scanBlock: LinearLayout? = null
  private var scanAnimator: ObjectAnimator? = null

  private var topRoot: FrameLayout? = null
  private val foregroundRunnable = Runnable { syncTopSentinelVisibility() }

  fun isAttached(): Boolean = root != null

  private fun dp(v: Float): Int = (v * service.resources.displayMetrics.density).roundToInt()

  private fun statusBarInsetPx(): Int {
    val resId = service.resources.getIdentifier("status_bar_height", "dimen", "android")
    return if (resId > 0) service.resources.getDimensionPixelSize(resId) else 0
  }

  private fun syncTopSentinelVisibility() {
    val tr = topRoot ?: return
    val showWhenOutsideApp = !AppForegroundTracker.isAppVisible
    tr.visibility = if (showWhenOutsideApp) View.VISIBLE else View.GONE
  }

  private fun openMainActivity() {
    val launch = Intent(service, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    service.startActivity(launch)
  }

  private fun openFloatingResultDeepLink() {
    val id = FloatingTapBridge.pendingResultId
    if (!id.isNullOrEmpty()) {
      try {
        val launch =
          Intent(Intent.ACTION_VIEW, Uri.parse("aifakedetection://result/$id")).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        service.startActivity(launch)
      } catch (_: Exception) {
        openMainActivity()
      }
    } else {
      openMainActivity()
    }
  }

  private fun attachTopSentinel(overlayType: Int, windowManager: WindowManager) {
    val pad = dp(8f)
    val topFrame =
      FrameLayout(service).apply {
        setPadding(pad, pad, pad, pad)
        background =
          GradientDrawable().apply {
            setColor(0xE6292B2E.toInt())
            cornerRadius = dp(20f).toFloat()
          }
        elevation = dp(4f).toFloat()
        isClickable = true
        setOnClickListener { openMainActivity() }
      }

    val iconSize = dp(32f)
    val icon =
      ImageView(service).apply {
        layoutParams = FrameLayout.LayoutParams(iconSize, iconSize, Gravity.CENTER)
        scaleType = ImageView.ScaleType.CENTER_CROP
        setImageResource(R.mipmap.ic_launcher)
        contentDescription = service.getString(R.string.live_detection_top_indicator_a11y)
        isClickable = false
        isFocusable = false
      }

    topFrame.addView(icon)

    val tp =
      WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        overlayType,
        WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
          WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN,
        PixelFormat.TRANSLUCENT,
      ).apply {
        gravity = Gravity.TOP or Gravity.CENTER_HORIZONTAL
        y = statusBarInsetPx() + dp(6f)
      }

    topRoot = topFrame
    syncTopSentinelVisibility()
    try {
      windowManager.addView(topFrame, tp)
    } catch (_: Exception) {
      topRoot = null
    }
  }

  private fun detachTopSentinel() {
    AppForegroundTracker.removeListener(foregroundRunnable)
    try {
      topRoot?.let { wm?.removeView(it) }
    } catch (_: Exception) {
    }
    topRoot = null
  }

  fun attach() {
    if (!Settings.canDrawOverlays(service)) {
      service.notifyOverlayFailed(
        "Display over other apps is off. In Settings, allow this app to draw on top, then start Delulu again.",
      )
      return
    }
    wm = service.getSystemService(Context.WINDOW_SERVICE) as WindowManager
    val windowManager = wm
    if (windowManager == null) {
      service.notifyOverlayFailed("Could not access the window manager.")
      return
    }
    val type =
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY
      } else {
        @Suppress("DEPRECATION")
        WindowManager.LayoutParams.TYPE_PHONE
      }
    val overlayFlags =
      WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE or
        WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN or
        WindowManager.LayoutParams.FLAG_LAYOUT_NO_LIMITS
    params =
      WindowManager.LayoutParams(
        WindowManager.LayoutParams.WRAP_CONTENT,
        WindowManager.LayoutParams.WRAP_CONTENT,
        type,
        overlayFlags,
        PixelFormat.TRANSLUCENT,
      ).apply {
        gravity = Gravity.BOTTOM or Gravity.END
        x = dp(20f)
        y = dp(88f)
      }

    val frame = FrameLayout(service)

    var lastX = 0f
    var lastY = 0f
    var dragging = false

    val bubbleSize = dp(56f)
    val iconPad = dp(8f)
    val touchListener =
      View.OnTouchListener { _, ev ->
        when (ev.action) {
          MotionEvent.ACTION_DOWN -> {
            lastX = ev.rawX
            lastY = ev.rawY
            dragging = false
            true
          }
          MotionEvent.ACTION_MOVE -> {
            val dx = abs(ev.rawX - lastX)
            val dy = abs(ev.rawY - lastY)
            if (dx > 10 || dy > 10) dragging = true
            if (dragging) {
              val rdx = (ev.rawX - lastX).toInt()
              val rdy = (ev.rawY - lastY).toInt()
              lastX = ev.rawX
              lastY = ev.rawY
              params?.let { p ->
                p.x -= rdx
                p.y -= rdy
                try {
                  wm?.updateViewLayout(frame, p)
                } catch (_: Exception) {
                }
              }
            }
            true
          }
          MotionEvent.ACTION_UP -> {
            if (!dragging) {
              if (captureMode == LiveDetectionCaptureService.MODE_TAP) {
                service.requestFloatingTapCapture()
              } else {
                toggleExpand()
              }
            }
            true
          }
          else -> false
        }
      }

    val bubbleWrap =
      FrameLayout(service).apply {
        layoutParams =
          FrameLayout.LayoutParams(bubbleSize, bubbleSize, Gravity.TOP or Gravity.START)
        background =
          GradientDrawable().apply {
            shape = GradientDrawable.OVAL
            setColor(0xE6333333.toInt())
            setStroke(dp(3f), 0xFF6699DD.toInt())
          }
        elevation = dp(14f).toFloat()
        clipToOutline = true
        outlineProvider = android.view.ViewOutlineProvider.BACKGROUND
        setOnTouchListener(touchListener)
      }
    val icon =
      ImageView(service).apply {
        layoutParams =
          FrameLayout.LayoutParams(bubbleSize - iconPad * 2, bubbleSize - iconPad * 2, Gravity.CENTER)
        scaleType = ImageView.ScaleType.CENTER_CROP
        setImageResource(R.mipmap.ic_launcher)
        isClickable = false
        isFocusable = false
        contentDescription = service.getString(R.string.live_detection_top_indicator_a11y)
      }
    bubbleWrap.addView(icon)
    bubbleRoot = bubbleWrap

    val scanCol =
      LinearLayout(service).apply {
        orientation = LinearLayout.VERTICAL
        gravity = Gravity.CENTER_HORIZONTAL
        visibility = View.GONE
        setPadding(dp(6f), dp(4f), dp(6f), dp(4f))
        background =
          GradientDrawable().apply {
            setColor(0xDD0d1117.toInt())
            cornerRadius = dp(14f).toFloat()
          }
      }
    scanCol.addView(
      ProgressBar(service, null, android.R.attr.progressBarStyleHorizontal).apply {
        layoutParams = LinearLayout.LayoutParams(dp(128f), dp(5f))
        isIndeterminate = true
      },
    )
    scanCol.addView(
      TextView(service).apply {
        text = "Scanning screen…"
        setTextColor(0xFFDDDDDD.toInt())
        textSize = 11f
        gravity = Gravity.CENTER_HORIZONTAL
      },
    )
    val scanLp =
      FrameLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT).apply {
        gravity = Gravity.TOP or Gravity.START
        topMargin = dp(62f)
      }
    scanBlock = scanCol

    val cardLayout =
      LinearLayout(service).apply {
        orientation = LinearLayout.VERTICAL
        setPadding(20, 16, 20, 16)
        setBackgroundColor(0xEE111318.toInt())
        visibility = View.GONE
      }

    val verdictTv = TextView(service).apply { setTextColor(0xFFFFFFFF.toInt()); textSize = 15f }
    val confTv = TextView(service).apply { setTextColor(0xFFCCCCCC.toInt()); textSize = 13f }
    val sumTv = TextView(service).apply { setTextColor(0xFFBBBBBB.toInt()); textSize = 12f; maxLines = 4 }
    val stopBtn =
      TextView(service).apply {
        text = service.getString(R.string.live_detection_stop)
        setTextColor(0xFFFF6666.toInt())
        textSize = 14f
        setPadding(0, 12, 0, 0)
        setOnClickListener {
          val i =
            Intent(service, LiveDetectionCaptureService::class.java).apply {
              action = LiveDetectionCaptureService.ACTION_STOP
            }
          service.startService(i)
        }
      }
    val openBtn =
      TextView(service).apply {
        text = service.getString(R.string.live_detection_open_app)
        setTextColor(0xFF88AAFF.toInt())
        textSize = 14f
        setPadding(0, 8, 0, 0)
        setOnClickListener { openMainActivity() }
      }
    val disclaimer =
      TextView(service).apply {
        text = service.getString(R.string.live_detection_overlay_disclaimer)
        setTextColor(0xFF888888.toInt())
        textSize = 10f
        setPadding(0, 10, 0, 0)
      }

    cardLayout.addView(verdictTv)
    cardLayout.addView(confTv)
    cardLayout.addView(sumTv)
    cardLayout.addView(stopBtn)
    cardLayout.addView(openBtn)
    cardLayout.addView(disclaimer)

    cardLayout.tag = Triple(verdictTv, confTv, sumTv)
    card = cardLayout

    if (captureMode == LiveDetectionCaptureService.MODE_TAP) {
      cardLayout.isClickable = true
      cardLayout.setOnClickListener { openFloatingResultDeepLink() }
    }

    frame.addView(bubbleWrap)
    frame.addView(scanCol, scanLp)
    frame.addView(cardLayout)

    root = frame
    try {
      windowManager.addView(frame, params)
    } catch (e: Exception) {
      root = null
      bubbleRoot = null
      service.notifyOverlayFailed(
        "Could not show the floating Delulu button (${e.message ?: "unknown"}). Check Display over other apps.",
      )
      return
    }
    if (captureMode == LiveDetectionCaptureService.MODE_CONTINUOUS) {
      attachTopSentinel(type, windowManager)
      AppForegroundTracker.addListener(foregroundRunnable)
    }
  }

  fun detach() {
    scanAnimator?.cancel()
    scanAnimator = null
    detachTopSentinel()
    try {
      root?.let { wm?.removeView(it) }
    } catch (_: Exception) {
    }
    root = null
    bubbleRoot = null
    wm = null
    params = null
  }

  private fun toggleExpand() {
    if (captureMode == LiveDetectionCaptureService.MODE_TAP) return
    expanded = !expanded
    card?.visibility = if (expanded) View.VISIBLE else View.GONE
  }

  private fun bubbleApplyAccent(fill: Int, ring: Int) {
    val br = bubbleRoot ?: return
    br.background =
      GradientDrawable().apply {
        shape = GradientDrawable.OVAL
        setColor(fill)
        setStroke(dp(3f), ring)
      }
  }

  fun setScanningUi(show: Boolean) {
    val block = scanBlock ?: return
    val br = bubbleRoot ?: return
    if (show) {
      block.visibility = View.VISIBLE
      bubbleApplyAccent(0xE6224466.toInt(), 0xFF99CCFF.toInt())
      scanAnimator?.cancel()
      scanAnimator =
        ObjectAnimator.ofPropertyValuesHolder(
          br,
          PropertyValuesHolder.ofFloat(View.SCALE_X, 1f, 1.12f, 1f),
          PropertyValuesHolder.ofFloat(View.SCALE_Y, 1f, 1.12f, 1f),
        ).apply {
          duration = 880
          repeatCount = android.animation.ValueAnimator.INFINITE
          start()
        }
    } else {
      block.visibility = View.GONE
      scanAnimator?.cancel()
      scanAnimator = null
      br.scaleX = 1f
      br.scaleY = 1f
      bubbleApplyAccent(0xE6333333.toInt(), 0xFF6699DD.toInt())
    }
  }

  fun showTapError(msg: String) {
    val triple = card?.tag as? Triple<TextView, TextView, TextView> ?: return
    triple.first.text = "Notice"
    triple.first.background = null
    triple.first.setPadding(0, 0, 0, 0)
    triple.second.text = ""
    triple.third.maxLines = 6
    triple.third.text = msg
    if (captureMode == LiveDetectionCaptureService.MODE_TAP) {
      card?.setBackgroundColor(0xEE2a2a2a.toInt())
    }
    card?.visibility = View.VISIBLE
    bubbleApplyAccent(0xCC555555.toInt(), 0xFF888888.toInt())
  }

  fun setErrorMessage(msg: String) {
    val triple = card?.tag as? Triple<TextView, TextView, TextView> ?: return
    triple.first.text = "Offline / error"
    triple.second.text = ""
    triple.third.text = msg
    expanded = true
    card?.visibility = View.VISIBLE
    bubbleApplyAccent(0xCC663311.toInt(), 0xFFFFAA66.toInt())
  }

  fun updateFromJson(json: JSONObject) {
    val triple = card?.tag as? Triple<TextView, TextView, TextView> ?: return
    val display =
      json.optString("displayLabel").trim().takeIf { it.isNotEmpty() }
        ?: json.optString("label", "").trim().takeIf { it.isNotEmpty() }
        ?: json.optString("verdict", "inconclusive").replace('_', ' ')
    val conf = json.optDouble("confidence", 0.0)
    val pct = (conf * 100).roundToInt().coerceIn(0, 100)
    triple.first.text = display
    triple.second.text = "Confidence: $pct%"
    triple.third.maxLines = if (captureMode == LiveDetectionCaptureService.MODE_TAP) 2 else 4
    triple.third.text = json.optString("summary", "").take(if (captureMode == LiveDetectionCaptureService.MODE_TAP) 140 else 220)
    val verdictKey = json.optString("verdict")
    val (fill, ring) =
      when (verdictKey) {
        "authentic" -> 0xCC228844.toInt() to 0xFF55DD99.toInt()
        "suspicious" -> 0xCC886600.toInt() to 0xFFFFCC66.toInt()
        "likely_ai_generated" -> 0xCC882222.toInt() to 0xFFFF6666.toInt()
        else -> 0xCC555577.toInt() to 0xFFAAAAEE.toInt()
      }
    bubbleApplyAccent(fill, ring)

    if (captureMode == LiveDetectionCaptureService.MODE_TAP) {
      fun bun(hex: Int): GradientDrawable =
        GradientDrawable().apply {
          setColor(hex)
          cornerRadius = dp(16f).toFloat()
        }
      val (c1, c2, c3) =
        when (verdictKey) {
          "authentic" -> Triple(0xFF1e5c38.toInt(), 0xFF174a2e.toInt(), 0xFF123d26.toInt())
          "likely_ai_generated" -> Triple(0xFF6b2424.toInt(), 0xFF551d1d.toInt(), 0xFF451818.toInt())
          "suspicious" -> Triple(0xFF5c5420.toInt(), 0xFF4a4420.toInt(), 0xFF3d3818.toInt())
          else -> Triple(0xFF3a3d48.toInt(), 0xFF2f323c.toInt(), 0xFF262930.toInt())
        }
      val padH = dp(12f)
      val padV = dp(10f)
      triple.first.background = bun(c1)
      triple.first.setPadding(padH, padV, padH, padV)
      triple.second.background = bun(c2)
      triple.second.setPadding(padH, dp(8f), padH, dp(8f))
      triple.third.background = bun(c3)
      triple.third.setPadding(padH, padV, padH, padV)
      card?.setBackgroundColor(0x00000000)
      card?.setPadding(dp(6f), dp(6f), dp(6f), dp(6f))
      card?.visibility = View.VISIBLE
    }
  }
}
