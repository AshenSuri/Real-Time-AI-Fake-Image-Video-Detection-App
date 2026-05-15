package com.aifakedetection.app

import android.app.Activity
import android.app.Application
import android.os.Bundle
import java.util.concurrent.CopyOnWriteArrayList

/**
 * Tracks whether any app [Activity] is visible (started but not stopped).
 * Used so live-detection overlay can show a top indicator only while the user is outside the app.
 */
object AppForegroundTracker {
  private var startedActivityCount = 0

  @Volatile
  var isAppVisible: Boolean = false
    private set

  private val listeners = CopyOnWriteArrayList<Runnable>()

  fun register(application: Application) {
    application.registerActivityLifecycleCallbacks(
      object : Application.ActivityLifecycleCallbacks {
        override fun onActivityCreated(activity: Activity, savedInstanceState: Bundle?) {}

        override fun onActivityStarted(activity: Activity) {
          synchronized(this@AppForegroundTracker) {
            startedActivityCount++
            updateVisibleLocked()
          }
        }

        override fun onActivityResumed(activity: Activity) {}

        override fun onActivityPaused(activity: Activity) {}

        override fun onActivityStopped(activity: Activity) {
          synchronized(this@AppForegroundTracker) {
            startedActivityCount = (startedActivityCount - 1).coerceAtLeast(0)
            updateVisibleLocked()
          }
        }

        override fun onActivitySaveInstanceState(activity: Activity, outState: Bundle) {}

        override fun onActivityDestroyed(activity: Activity) {}
      },
    )
  }

  private fun updateVisibleLocked() {
    val visible = startedActivityCount > 0
    if (visible != isAppVisible) {
      isAppVisible = visible
      for (r in listeners) {
        r.run()
      }
    }
  }

  fun addListener(runnable: Runnable) {
    if (!listeners.contains(runnable)) {
      listeners.add(runnable)
    }
  }

  fun removeListener(runnable: Runnable) {
    listeners.remove(runnable)
  }
}
