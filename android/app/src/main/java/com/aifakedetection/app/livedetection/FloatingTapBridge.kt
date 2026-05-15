package com.aifakedetection.app.livedetection

/** Deep link id for floating result card tap (set from JS after SQLite insert). */
object FloatingTapBridge {
  @Volatile
  var pendingResultId: String? = null
}
