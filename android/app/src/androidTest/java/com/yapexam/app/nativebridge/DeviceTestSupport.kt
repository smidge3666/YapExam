package com.yapexam.app.nativebridge

import android.os.SystemClock
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.InputDevice
import org.json.JSONArray
import org.junit.Assert.assertEquals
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

/** Inject actual Android touchscreen events and inspect the live DOM before
 * release. The renderer is not driven by synthetic JS touch events. */
internal fun drag(activity: MainActivity, selector: String, dx: Float, dy: Float = 0f,
                 cancel: Boolean = false, during: () -> Unit) {
    val geometry = JSONArray(js(activity, """
        (() => {
            const el = document.querySelector('$selector');
            if (!el) return [];
            const r = el.getBoundingClientRect(), w = innerWidth, h = innerHeight;
            const blocked = 'button,input,textarea,select,summary,[role=slider],[contenteditable]';
            for (const yf of [.16,.28,.4,.55,.7,.85]) {
                for (const xf of [.5,.4,.6,.3,.7]) {
                    const x = r.left + r.width*xf, y = r.top+r.height*yf;
                    if(x + $dx < 36 || x + $dx > w-36 || y + $dy < 12 || y+$dy > h-12) continue;
                    const hit=document.elementFromPoint(x,y);
                    if(hit && el.contains(hit) && !hit.closest(blocked)) return [x,y,devicePixelRatio];
                }
            }
            return [];
        })()
    """))
    assertEquals("No usable gesture start in $selector", 3, geometry.length())
    val location = IntArray(2)
    instrument.runOnMainSync { activity.bridge.webView.getLocationOnScreen(location) }
    val density = geometry.getDouble(2).toFloat()
    val x = location[0] + geometry.getDouble(0).toFloat() * density
    val y = location[1] + geometry.getDouble(1).toFloat() * density
    val start = SystemClock.uptimeMillis()
    fun event(action: Int, progress: Float) {
        val touch = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action,
            x + dx * density * progress, y + dy * density * progress, 0)
        touch.source = InputDevice.SOURCE_TOUCHSCREEN
        try { assertTrue("Could not inject touch $action", instrument.uiAutomation.injectInputEvent(touch, true)) }
        finally { touch.recycle() }
    }
    event(MotionEvent.ACTION_DOWN, 0f)
    try {
        for (i in 1..8) { SystemClock.sleep(32); event(MotionEvent.ACTION_MOVE, i / 8f) }
        during()
        SystemClock.sleep(150)
    } finally { event(if (cancel) MotionEvent.ACTION_CANCEL else MotionEvent.ACTION_UP, 1f) }
}
