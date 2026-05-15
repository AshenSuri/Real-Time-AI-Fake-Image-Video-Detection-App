package com.aifakedetection.app.livedetection

/** Mutable config from JS (`configure`) before foreground capture starts. */
object LiveDetectionPrefs {
  @Volatile
  var apiBaseUrl: String = ""
}
