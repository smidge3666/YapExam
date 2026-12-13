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
import org.json.JSONObject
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
            // Sample the first rendered frames rather than the stylesheet's declaration order.
            js(activity, """
                (() => {
                    window.settingsFrames = [];
                    function sample() {
                        const backdrop=document.querySelector('.settings-backdrop');
                        const dialog=document.querySelector('.settings-window');
                        if(backdrop && dialog) {
                            window.settingsFrames.push(
                                Number(getComputedStyle(backdrop).opacity)===1 &&
                                Number(getComputedStyle(dialog).opacity)===1 &&
                                dialog.getBoundingClientRect().width>=innerWidth-1 &&
                                dialog.getBoundingClientRect().top<=1);
                        }
                        if(window.settingsFrames.length<6) requestAnimationFrame(sample);
                    }
                    requestAnimationFrame(sample);
                    return true;
                })()
            """)
            click(".sidebar-footer button")
            waitFor("Settings did not open from drawer") {
                js(activity, "$settingsOpen && !($drawerOpen)") == "true"
            }
            waitFor("Settings opening frames were not sampled") {
                js(activity, "window.settingsFrames.length===6") == "true"
            }
            assertEquals("Settings must cover the old screen on entry", "true",
                js(activity, "window.settingsFrames.every(Boolean)"))

            // Exercise the actual scrolling Settings page in both keyboard layout modes.
            // An overlay is represented by the residual inset supplied by mobile-lifecycle;
            // resize is a real WebView layout change with no residual inset.
            val originalHeight = js(activity, "innerHeight").toDouble()
            val originalWidth = js(activity, "innerWidth").toDouble()
            val keyboardHeight = 260
            assertTrue("Use a portrait fixture with room for a keyboard", originalHeight > 500)
            val inset = "--mobile-keyboard-inset"
            val originalInset = js(activity, "document.documentElement.style.getPropertyValue('$inset')")
            val webView = activity.bridge.webView
            var originalLayoutHeight = 0
            var resizedHeight = 0
            instrument.runOnMainSync {
                originalLayoutHeight = webView.layoutParams.height
                resizedHeight = webView.height - (keyboardHeight * webView.resources.displayMetrics.density).toInt()
            }
            fun checkSettingsReachable(mode: String, occlusion: Int) {
                val geometry = JSONObject(js(activity, """
                    (() => {
                        const content=document.querySelector('.settings-content');
                        const last=content.querySelector('#next-question-shortcut');
                        content.scrollTop=content.scrollHeight;
                        const r=last.getBoundingClientRect(), c=content.getBoundingClientRect();
                        const back=document.querySelector('button[title="Back from settings"]');
                        const b=back.getBoundingClientRect(), a=back.querySelector('svg').getBoundingClientRect();
                        return {visibleBottom:innerHeight-$occlusion, contentBottom:c.bottom,
                            controlBottom:r.bottom, controlTop:r.top, contentTop:c.top,
                            hit:last.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),
                            arrowOffset:Math.abs((a.top+a.bottom-b.top-b.bottom)/2),
                            opacity:Number(getComputedStyle(document.querySelector('.settings-backdrop')).opacity),
                            maxScroll:content.scrollHeight-content.clientHeight, scroll:content.scrollTop};
                    })()
                """))
                println("Settings keyboard $mode: $geometry")
                val visibleBottom = geometry.getDouble("visibleBottom")
                assertTrue("$mode: scroll area overlaps keyboard: $geometry",
                    geometry.getDouble("contentBottom") <= visibleBottom + 1)
                assertTrue("$mode: last setting cannot be reached: $geometry",
                    geometry.getDouble("controlBottom") <= visibleBottom + 1 &&
                        geometry.getDouble("controlTop") >= geometry.getDouble("contentTop") - 1 &&
                        geometry.getBoolean("hit"))
                assertTrue("$mode: did not scroll to the end: $geometry",
                    geometry.getDouble("maxScroll") > 0 &&
                        kotlin.math.abs(geometry.getDouble("maxScroll") - geometry.getDouble("scroll")) <= 1)
                assertTrue("$mode: Back arrow not centered", geometry.getDouble("arrowOffset") <= 1)
                assertEquals("$mode: Settings must remain opaque", 1.0, geometry.getDouble("opacity"), 0.0)
            }
            fun checkNestedDialog(mode: String, occlusion: Int) {
                click(".settings-nav [role=tab]:nth-child(6)")
                waitFor("New schema action missing") {
                    js(activity, "Boolean(document.querySelector('.schema-workspace .panel-head button'))") == "true"
                }
                click(".schema-workspace .panel-head button")
                waitFor("New schema ID input missing") {
                    js(activity, "Boolean(document.querySelector('.schema-id-input'))") == "true"
                }
                // Focus the real unsaved form without a competing physical IME.
                assertEquals("true", js(activity, """
                    (() => {
                        const id=document.querySelector('.schema-id-input');
                        id.setAttribute('inputmode','none');
                        id.focus();
                        return document.activeElement===id;
                    })()
                """))
                click(".settings-nav [role=tab]:nth-child(2)")
                waitFor("Unsaved schema departure did not show confirmation") {
                    js(activity, "Boolean(document.querySelector('.schema-discard-dialog'))") == "true"
                }
                val geometry = JSONObject(js(activity, """
                    (() => {
                        const dialog=document.querySelector('.schema-discard-dialog');
                        const backdrop=dialog.closest('.modal-backdrop').getBoundingClientRect();
                        const buttons=[...dialog.querySelectorAll('.modal-actions button')].map(b=>{
                            const r=b.getBoundingClientRect();
                            return {top:r.top,bottom:r.bottom,left:r.left,right:r.right,
                                hit:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
                        });
                        return {visibleBottom:innerHeight-$occlusion,width:innerWidth,
                            inset:parseFloat(getComputedStyle(document.documentElement).getPropertyValue('$inset')),
                            backdropBottom:backdrop.bottom,dialogBottom:dialog.getBoundingClientRect().bottom,buttons};
                    })()
                """))
                println("Nested Settings keyboard $mode: $geometry")
                val visible = geometry.getDouble("visibleBottom")
                assertEquals("$mode: residual keyboard inset changed", occlusion.toDouble(), geometry.getDouble("inset"), 0.0)
                assertEquals("$mode: dialog backdrop must end at the visible boundary", visible, geometry.getDouble("backdropBottom"), 2.0)
                assertEquals("$mode: dialog must not double-count keyboard occlusion", visible, geometry.getDouble("dialogBottom"), 2.0)
                val buttons = geometry.getJSONArray("buttons")
                assertEquals("Keep editing and Discard must both be present", 2, buttons.length())
                for (i in 0 until buttons.length()) {
                    val b = buttons.getJSONObject(i)
                    assertTrue("$mode: confirmation action is clipped or not hit-testable: $b",
                        b.getDouble("top") >= 0 && b.getDouble("bottom") <= visible + 1 &&
                            b.getDouble("left") >= 0 && b.getDouble("right") <= originalWidth + 1 &&
                            b.getBoolean("hit"))
                }
                click(".schema-discard-dialog [data-mobile-back]")
                waitFor("Keep editing must preserve the unsaved schema") {
                    js(activity, "!document.querySelector('.schema-discard-dialog') && Boolean(document.querySelector('.schema-id-input'))") == "true"
                }
                click(".settings-nav [role=tab]:nth-child(2)")
                waitFor("Discard confirmation did not reopen") {
                    js(activity, "Boolean(document.querySelector('.schema-discard-dialog'))") == "true"
                }
                click(".schema-discard-dialog .primary-button")
                waitFor("Discard did not return to Appearance without saving") {
                    js(activity, "!document.querySelector('.schema-discard-dialog') && Boolean(document.querySelector('#next-question-shortcut'))") == "true"
                }
            }
            try {
                click(".settings-nav [role=tab]:nth-child(2)")
                waitFor("Appearance controls missing") {
                    js(activity, "Boolean(document.querySelector('#next-question-shortcut'))") == "true"
                }
                assertEquals("true", js(activity, """
                    document.documentElement.style.setProperty('$inset','${keyboardHeight}px');
                    innerHeight===$originalHeight && innerWidth===$originalWidth
                """))
                checkSettingsReachable("overlay", keyboardHeight)
                checkNestedDialog("overlay", keyboardHeight)
                js(activity, "document.documentElement.style.setProperty('$inset','0px'); true")
                instrument.runOnMainSync {
                    webView.layoutParams = webView.layoutParams.apply { height = resizedHeight }
                }
                waitFor("WebView did not resize for keyboard") {
                    js(activity, "Math.abs(innerHeight-($originalHeight-$keyboardHeight))<=2 && innerWidth===$originalWidth") == "true"
                }
                waitFor("Resize must not double-count keyboard occlusion") {
                    js(activity, "parseFloat(getComputedStyle(document.documentElement).getPropertyValue('$inset'))===0") == "true"
                }
                checkSettingsReachable("resize", 0)
                checkNestedDialog("resize", 0)
            } finally {
                instrument.runOnMainSync {
                    webView.layoutParams = webView.layoutParams.apply { height = originalLayoutHeight }
                }
                waitFor("WebView height was not restored") {
                    js(activity, "Math.abs(innerHeight-$originalHeight)<=1") == "true"
                }
                js(activity, "document.documentElement.style.setProperty('$inset',$originalInset); true")
            }

            click(".settings-nav [role=tab]:nth-child(4)")
            waitFor("Providers did not open") {
                js(activity, "Boolean(document.querySelector('button[aria-label=\"Add provider\"]'))") == "true"
            }
            click("button[aria-label=\"Add provider\"]")
            assertEquals("Provider menu must fit and have readable, reachable options", "true", js(activity, """
                (() => {
                    const menu=document.querySelector('.provider-add-options'), r=menu.getBoundingClientRect();
                    return r.left>=0 && r.right<=innerWidth+1 && [...menu.querySelectorAll('button')].every(b=>{
                        const p=b.getBoundingClientRect();
                        return p.width>=140 && p.height>=44 && p.height<=80 &&
                            b.contains(document.elementFromPoint(p.x+p.width/2,p.y+p.height/2));
                    });
                })()
            """))
            click(".provider-add-options button:first-child")
            waitFor("Native provider dialog did not open") {
                js(activity, "Boolean(document.querySelector('.pi-native-modal[open]'))") == "true"
            }
            assertEquals("Native provider Close must be reachable without focusing search", "true", js(activity, """
                (() => {
                    const modal=document.querySelector('.pi-native-modal');
                    const close=modal.querySelector('.close-button'), search=modal.querySelector('input[type=search]');
                    const r=close.getBoundingClientRect();
                    return r.width>=44 && r.height>=44 && r.right<=innerWidth+1 &&
                        r.bottom<=search.getBoundingClientRect().top &&
                        document.activeElement!==search &&
                        close.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                })()
            """))
            click(".pi-native-modal .close-button")
            waitFor("Provider Close did not dismiss just the provider dialog") {
                js(activity, "$settingsOpen && !document.querySelector('dialog[open]')") == "true"
            }
            click(".settings-window > .page-bar > button")
            waitFor("Visible Back did not close Settings") {
                js(activity, "!($settingsOpen) && $subjects && !($drawerOpen)") == "true"
            }
            openDrawer()
            click(".sidebar-footer button")
            waitFor("Settings did not reopen") { js(activity, settingsOpen) == "true" }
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
