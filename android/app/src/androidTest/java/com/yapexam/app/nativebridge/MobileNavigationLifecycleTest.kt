package com.yapexam.app.nativebridge

import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.yapexam.app.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Bundled mobile renderer and actual Android Back/Home lifecycle, no provider setup. */
@RunWith(AndroidJUnit4::class)
class MobileNavigationLifecycleTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private val context = instrument.targetContext

    private fun js(activity: MainActivity, expression: String): String {
        val result = LinkedBlockingQueue<String>()
        instrument.runOnMainSync {
            activity.bridge.webView.evaluateJavascript(expression) { result.offer(it ?: "null") }
        }
        return result.poll(10, TimeUnit.SECONDS) ?: "null"
    }

    private fun waitFor(message: String, timeout: Long = 20_000, predicate: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + timeout
        do {
            if (predicate()) return
            SystemClock.sleep(150)
        } while (SystemClock.elapsedRealtime() < end)
        throw AssertionError(message)
    }

    private fun key(code: Int) {
        val now = SystemClock.uptimeMillis()
        assertTrue(instrument.uiAutomation.injectInputEvent(
            KeyEvent(now, now, KeyEvent.ACTION_DOWN, code, 0), true))
        assertTrue(instrument.uiAutomation.injectInputEvent(
            KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, code, 0), true))
    }

    private fun hasFocus(activity: MainActivity): Boolean {
        var focused = false
        instrument.runOnMainSync { focused = activity.hasWindowFocus() }
        return focused
    }

    private fun stopped(activity: MainActivity): Boolean {
        var stopped = false
        instrument.runOnMainSync {
            stopped = ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(activity) == Stage.STOPPED
        }
        return stopped
    }

    @Test
    fun backUnwindsDrawerAndSettingsAndHomeDispatchesPause() {
        assumeTrue("Explicit isolated offline fixture only",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("mobileNavigationFixture") == "true")
        assertEquals("Enable airplane mode for this fixture", 1,
            Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
        val launch = Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity = instrument.startActivitySync(launch) as MainActivity
        val drawerOpen = "document.querySelector('.sidebar-toggle')?.getAttribute('aria-expanded')==='true'"
        val subjects = "document.querySelector('.sidebar-subjects-tab')?.classList.contains('active')===true"
        val settingsOpen = "Boolean(document.querySelector('.settings-window'))"
        fun click(selector: String) {
            assertEquals("Expected interactive control: $selector", "true", js(activity, """
                (() => { const b=document.querySelector('$selector');
                    if(!b || b.disabled || b.closest('[inert]') || !b.getClientRects().length) return false;
                    b.click(); return true;
                })()
            """))
        }
        fun openDrawer() {
            if (js(activity, drawerOpen) != "true") click(".sidebar-toggle")
            waitFor("Drawer did not open") { js(activity, drawerOpen) == "true" }
        }
        try {
            waitFor("Bundled mobile shell did not boot", 40_000) {
                hasFocus(activity) && js(activity, """
                    Boolean(window.harness && document.documentElement.dataset.mobile==='true' &&
                        document.querySelector('.sidebar-toggle'))
                """) == "true"
            }
            assertEquals("Use a phone-sized viewport", "true",
                js(activity, "matchMedia('(max-width: 959px)').matches"))

            openDrawer()
            click(".sidebar-subjects-tab")
            waitFor("Subjects did not open and close drawer") {
                js(activity, "$subjects && !($drawerOpen)") == "true"
            }
            openDrawer()
            key(KeyEvent.KEYCODE_BACK)
            waitFor("Android Back must close only the drawer") {
                js(activity, "$subjects && !($drawerOpen) && !($settingsOpen)") == "true"
            }
            assertTrue("Back must not minimize activity", hasFocus(activity))

            openDrawer()
            click(".sidebar-footer button")
            waitFor("Settings did not open from drawer") {
                js(activity, "$settingsOpen && !($drawerOpen)") == "true"
            }
            key(KeyEvent.KEYCODE_BACK)
            waitFor("Android Back must close only Settings") {
                js(activity, "!($settingsOpen) && $subjects && !($drawerOpen)") == "true"
            }
            assertTrue("Settings Back must not minimize activity", hasFocus(activity))

            // Attach an observation only; native Home must deliver the real renderer event.
            assertEquals("true", js(activity, """
                (() => { window.navigationFixturePauses=0;
                    window.addEventListener('yapexam:mobile-pause', () => window.navigationFixturePauses++);
                    return true; })()
            """))
            key(KeyEvent.KEYCODE_HOME)
            waitFor("Native Home did not stop the activity") { !hasFocus(activity) && stopped(activity) }
            // Do not evaluate JS while hidden: that may wake a paused WebView.
            context.startActivity(launch)
            waitFor("Existing app did not resume") { hasFocus(activity) }
            waitFor("Native pause event was not delivered once, or Subjects was lost") {
                js(activity, "window.navigationFixturePauses===1 && $subjects && !($drawerOpen)") == "true"
            }
            assertTrue("Activity unexpectedly destroyed", !activity.isDestroyed)
        } finally {
            instrument.runOnMainSync { activity.finish() }
        }
    }
}
