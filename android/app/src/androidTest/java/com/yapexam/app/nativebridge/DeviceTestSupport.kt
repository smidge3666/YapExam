package com.yapexam.app.nativebridge

import android.os.SystemClock
import android.view.KeyEvent
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.yapexam.app.MainActivity
import org.junit.Assert.assertTrue
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

private val instrument get() = InstrumentationRegistry.getInstrumentation()

internal fun js(activity: MainActivity, expression: String): String {
    val result = LinkedBlockingQueue<String>()
    instrument.runOnMainSync {
        activity.bridge.webView.evaluateJavascript(expression) { result.offer(it ?: "null") }
    }
    return result.poll(10, TimeUnit.SECONDS) ?: "null"
}

internal fun hasFocus(activity: MainActivity, requireResumed: Boolean = false): Boolean {
    var focused = false
    instrument.runOnMainSync {
        focused = activity.hasWindowFocus() && (!requireResumed ||
            ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(activity) == Stage.RESUMED)
    }
    return focused
}

internal fun eventually(timeout: Long, interval: Long = 150, predicate: () -> Boolean): Boolean {
    val deadline = SystemClock.elapsedRealtime() + timeout
    do {
        if (predicate()) return true
        SystemClock.sleep(interval)
    } while (SystemClock.elapsedRealtime() < deadline)
    return false
}

internal fun waitFor(message: String, timeout: Long = 20_000, predicate: () -> Boolean) {
    assertTrue(message, eventually(timeout, predicate = predicate))
}

internal fun pressKey(code: Int) {
    val now = SystemClock.uptimeMillis()
    assertTrue(instrument.uiAutomation.injectInputEvent(
        KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0), true))
    assertTrue(instrument.uiAutomation.injectInputEvent(
        KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0), true))
}
