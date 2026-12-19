package com.yapexam.app.nativebridge

import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import android.view.MotionEvent
import android.view.InputDevice
import org.json.JSONArray
import java.io.File
import java.util.UUID
import java.util.Locale
import java.security.MessageDigest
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

    /** Inject actual Android touchscreen events and inspect the live DOM before
     * release. The renderer is not driven by synthetic JS touch events. */
    private fun drag(activity: MainActivity, selector: String, dx: Float, dy: Float = 0f,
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

    private fun pdf(): ByteArray {
        val objects = listOf(
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 280 400] /Resources << >> >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 280 400] /Resources << >> >>",
        )
        val body = StringBuilder("%PDF-1.4\n")
        val offsets = objects.mapIndexed { index, obj ->
            val offset = body.length
            body.append("${index + 1} 0 obj\n$obj\nendobj\n")
            offset
        }
        val xref = body.length
        body.append("xref\n0 ${offsets.size + 1}\n0000000000 65535 f \n")
        offsets.forEach { body.append(String.format(Locale.ROOT, "%010d 00000 n \n", it)) }
        body.append("trailer\n<< /Size ${offsets.size + 1} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n")
        return body.toString().toByteArray(Charsets.US_ASCII)
    }

    @Test
    fun paperPanelsFollowTouchWithLoadedPdf() {
        assumeTrue("Explicit isolated offline fixture only",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("mobileGestureFixture") == "true")
        assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
        val subjectId = UUID.randomUUID().toString().replace("-", "")
        val sessionId = UUID.randomUUID().toString().replace("-", "")
        val root = File(context.filesDir, "yapexam-v3")
        val marker = File(root, "workspace-version")
        if (!marker.exists()) {
            check(root.listFiles().isNullOrEmpty())
            check(root.isDirectory || root.mkdirs())
            marker.writeText("3\n")
        }
        assertEquals("3\n", marker.readText())
        val subject = File(root, "subjects/$subjectId")
        val session = File(subject, "sessions/$sessionId")
        val paperName = "Gesture fixture ${sessionId.take(8)}"
        val timestamp = "2026-01-01T00:00:00.000Z"
        var activity: MainActivity? = null
        try {
            check(!subject.exists() && session.mkdirs())
            File(subject, "subject.json").writeText(JSONObject()
                .put("version", 1).put("id", subjectId).put("name", paperName)
                .put("createdAt", timestamp).put("sessionCount", 1)
                .put("settings", JSONObject().put("schemaId", "spm-science-en")
                    .put("roleOverrides", JSONObject()).put("customModels", JSONArray())).toString())
            val bytes = pdf()
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it.toInt() and 0xff) }
            fun slot(name: String): JSONObject {
                File(session, name).writeBytes(bytes)
                return JSONObject().put("fileName", name).put("bytes", bytes.size).put("sha256", digest)
            }
            File(session, "session.json").writeText(JSONObject()
                .put("version", 1).put("id", sessionId).put("subjectId", subjectId)
                .put("name", paperName).put("createdAt", timestamp)
                .put("questionPdf", slot("question.pdf")).put("schemePdf", slot("scheme.pdf"))
                .put("pairing", "unknown").put("pairingNote", JSONObject.NULL)
                .put("pageRanges", JSONObject().put("question", JSONObject.NULL)
                    .put("scheme", JSONObject.NULL)).toString())
            val opened = instrument.startActivitySync(Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
            activity = opened
            fun yes(expression: String) = js(opened, expression) == "true"
            fun click(selector: String) {
                assertTrue("Missing $selector", yes("(() => {const b=document.querySelector('$selector'); if(!b || b.disabled) return false;b.click();return true;})()"))
            }
            val entry = "[...document.querySelectorAll('.session-entry')].find(e=>e.querySelector('.session-entry-name')?.textContent===${JSONObject.quote(paperName)})"
            waitFor("Fixture not listed", 40_000) { yes("Boolean($entry)") }
            if (yes("Boolean(($entry)?.closest('[inert]'))")) click(".sidebar-toggle")
            waitFor("Fixture inaccessible") { yes("Boolean(($entry) && !($entry).closest('[inert]'))") }
            js(opened, "($entry).click(); true")
            val paper = "document.querySelector('.question-paper')"
            val frame = "document.querySelector('.app-frame')"
            val question = ".question-pane .pdf-scroll"
            waitFor("Paper and controls not loaded", 40_000) {
                yes("$paper?.dataset.activePanel==='controls' && Boolean(document.querySelector('.question-pane canvas'))")
            }
            val controls = "document.querySelector('#paper-controls')"
            waitFor("Controls not anchored to the right") {
                yes("Math.abs($controls.getBoundingClientRect().right-$paper.getBoundingClientRect().right)<1")
            }
            drag(opened, ".controls-pane", 145f) {
                waitFor("Right swipe should dismiss controls only") {
                    yes("$paper.dataset.panelGesture==='drag' && !$frame.dataset.drawerMotion")
                }
            }
            waitFor("Controls did not close") { yes("$paper.dataset.activePanel==='none' && !$paper.dataset.panelGesture") }
            assertTrue("Expected compact toolbar with both toggles", yes("""
                (() => {
                    const bar = document.querySelector('.question-pane .pdf-toolbar');
                    const left = bar.querySelector('.sidebar-toggle').getBoundingClientRect();
                    const right = bar.querySelector('.paper-controls-toggle').getBoundingClientRect();
                    return bar.offsetHeight<=45 && left.width>=44 && right.width>=44 &&
                        left.left<innerWidth/4 && right.right>innerWidth*0.75 && bar.scrollWidth<=bar.clientWidth+1;
                })()
            """))
            fun fit(pane: String) {
                js(opened, "(()=>{const s=document.querySelector('$pane .pdf-toolbar select');s.value=s.options[0].value;s.dispatchEvent(new Event('change',{bubbles:true}));return true})()")
                waitFor("PDF cannot fit viewport") { yes("(()=>{const e=document.querySelector('$pane .pdf-scroll');return e && e.scrollWidth<=e.clientWidth+1})()") }
            }
            fit(".question-pane")
            drag(opened, question, -40f) {
                waitFor("Pane did not follow partial swipe") {
                    yes("$paper.dataset.panelGesture==='drag' && parseFloat($paper.style.getPropertyValue('--panel-swipe-x'))>0")
                }
            }
            waitFor("Peek committed unexpectedly") { yes("$paper.dataset.activePanel==='none' && !$paper.dataset.panelGesture") }
            drag(opened, question, -145f) {
                waitFor("Pane did not track full swipe") { yes("$paper.dataset.panelGesture==='drag'") }
            }
            waitFor("Controls did not reopen") { yes("$paper.dataset.activePanel==='controls' && !$paper.dataset.panelGesture") }
            click("#session-tab-grading")
            waitFor("Grading did not open") { yes("!document.querySelector('#session-panel-grading').hidden") }
            click("#session-tab-scheme")
            waitFor("Scheme did not render in the same pane", 40_000) {
                yes("$paper.dataset.activePanel==='scheme' && Boolean($controls.querySelector('.scheme-pane canvas'))")
            }
            assertTrue("Exactly one sidebar toggle", yes("document.querySelectorAll('.sidebar-toggle').length===1"))
            key(KeyEvent.KEYCODE_BACK)
            waitFor("Back did not dismiss scheme") { yes("$paper.dataset.activePanel==='none'") }
            click(".paper-controls-toggle")
            waitFor("Scheme selection was lost after Back") { yes("$paper.dataset.activePanel==='scheme'") }
            click("#session-tab-grading")
            waitFor("Grading selection was lost") { yes("$controls.dataset.open==='true' && !document.querySelector('#session-panel-grading').hidden") }
            key(KeyEvent.KEYCODE_BACK)
            waitFor("Back did not dismiss controls without opening navigation") {
                yes("$paper.dataset.activePanel==='none' && $frame.classList.contains('rail-collapsed') && getComputedStyle($controls).visibility==='hidden'")
            }
            click(".paper-controls-toggle")
            waitFor("Grading selection was lost after Back") { yes("$controls.dataset.open==='true' && !document.querySelector('#session-panel-grading').hidden") }
            click(".paper-panel-close")
            waitFor("Controls did not close") { yes("$paper.dataset.activePanel==='none' && getComputedStyle($controls).visibility==='hidden'") }
            drag(opened, question, 145f) {
                waitFor("Session sidebar did not follow finger") { yes("$frame.dataset.drawerMotion==='drag'") }
            }
            waitFor("Session sidebar did not open on the left") {
                yes("!$frame.dataset.drawerMotion && !$frame.classList.contains('rail-collapsed') && document.querySelector('#app-sidebar').getBoundingClientRect().left<innerWidth/4")
            }
            key(KeyEvent.KEYCODE_BACK)
            waitFor("Back did not close sidebar") { yes("$frame.classList.contains('rail-collapsed')") }
            click(".paper-controls-toggle")
            waitFor("Paper pane did not reopen after drawer Back") {
                yes("$paper.dataset.activePanel==='controls' && $frame.classList.contains('rail-collapsed')")
            }
            key(KeyEvent.KEYCODE_BACK)
            waitFor("Back did not close reopened paper pane") { yes("$paper.dataset.activePanel==='none' && $frame.classList.contains('rail-collapsed')") }
            click(".pdf-draw-toggle")
            waitFor("Writing controls did not appear") { yes("Boolean(document.querySelector('.mobile-writing-toolbar'))") }
            drag(opened, question, 145f) {
                assertTrue("Writing must block navigation", yes("!$paper.dataset.panelGesture && !$frame.dataset.drawerMotion"))
            }
            assertTrue("Writing must retain paper", yes("$paper.dataset.activePanel!=='scheme' && $frame.classList.contains('rail-collapsed')"))
        } finally {
            activity?.let { instrument.runOnMainSync { it.finish() } }
            subject.deleteRecursively()
        }
    }

    @Test
    fun interactiveDrawerSettingsAndProviderSheets() {
        assumeTrue("Explicit isolated offline fixture only",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("mobileGestureFixture") == "true")
        assertEquals("Enable airplane mode", 1,
            Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
        val activity = instrument.startActivitySync(Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        fun yes(expression: String) = js(activity, expression) == "true"
        fun click(selector: String) {
            assertTrue("Missing $selector", yes("(() => {const b=document.querySelector('$selector'); if(!b || b.disabled) return false;b.click();return true;})()"))
        }
        fun selected(tab: String) = yes("document.querySelector('.settings-nav [aria-selected=true]')?.dataset.settingsTab==='$tab'")
        try {
            waitFor("Mobile home not loaded or focused", 40_000) {
                hasFocus(activity) && yes("""
                    document.hasFocus() && !document.hidden &&
                    Boolean(document.querySelector('.home-hero')) &&
                    Boolean(document.querySelector('.app-frame.rail-collapsed')) &&
                    !document.querySelector('.app-shell[inert]') &&
                    [...document.querySelectorAll('.app-shell,.home-hero')]
                        .every(e=>e.getAnimations().every(a=>a.playState!=='running'))
                """)
            }
            val drawer = "document.querySelector('.app-frame')"
            drag(activity, ".home-hero", 40f) {
                waitFor("Drawer did not track a partial drag") {
                    yes("$drawer.dataset.drawerMotion==='drag' && Number($drawer.style.getPropertyValue('--drawer-progress'))>0 && $drawer.classList.contains('rail-collapsed')")
                }
            }
            waitFor("Drawer did not settle closed") { yes("!$drawer.dataset.drawerMotion && $drawer.classList.contains('rail-collapsed')") }
            drag(activity, ".home-hero", 145f) {
                waitFor("Drawer did not track full drag") { yes("$drawer.dataset.drawerMotion==='drag'") }
            }
            waitFor("Drawer did not open") { yes("!$drawer.dataset.drawerMotion && !$drawer.classList.contains('rail-collapsed')") }
            click(".sidebar-footer button")
            waitFor("Settings not open or still transitioning") {
                selected("appearance") && yes("[...document.querySelectorAll('.settings-window,.settings-backdrop')].every(e=>e.getAnimations().every(a=>a.playState!=='running'))")
            }
            val pager = "document.querySelector('.settings-pager')"
            drag(activity, ".settings-current", -40f) {
                waitFor("Settings did not track current pane and tab indicator") {
                    yes("$pager.dataset.paging==='drag' && document.querySelectorAll('.settings-content[role=tabpanel]').length===1 && !document.querySelector('.settings-preview') && Boolean(document.querySelector('.settings-nav [data-swipe-destination]')) && parseFloat($pager.style.getPropertyValue('--settings-offset'))<0")
                }
            }
            waitFor("Partial Settings drag changed tab") { selected("appearance") && yes("!$pager.dataset.paging") }
            drag(activity, ".settings-current", -145f, cancel = true) {
                waitFor("Settings drag not active before cancel") { yes("$pager.dataset.paging==='drag'") }
            }
            waitFor("Cancelled Settings drag changed tab") { selected("appearance") && yes("!$pager.dataset.paging") }
            drag(activity, ".settings-current", -145f) {
                waitFor("Full Settings drag not active") { yes("$pager.dataset.paging==='drag'") }
            }
            waitFor("Settings did not navigate to Models") { selected("models") && yes("!$pager.dataset.paging") }
            drag(activity, ".settings-current", -145f) {
                waitFor("Second Settings drag not active") { yes("$pager.dataset.paging==='drag'") }
            }
            waitFor("Settings did not navigate to Providers") { selected("providers") }
            click(".provider-add-menu button")
            click(".provider-add-options button:last-child")
            waitFor("Custom provider dialog not open") { yes("Boolean(document.querySelector('dialog.provider-modal[open]'))") }
            val modal = "document.querySelector('dialog.provider-modal')"
            drag(activity, ".provider-modal .modal-header", 0f, 40f) {
                waitFor("Provider did not follow finger") { yes("$modal.dataset.sheetMotion==='drag' && parseFloat($modal.style.getPropertyValue('--provider-drag'))>0") }
            }
            waitFor("Partial provider drag dismissed") { yes("$modal?.open===true && !$modal.dataset.sheetMotion") }
            drag(activity, ".provider-modal .modal-header", 0f, 250f) {
                waitFor("Provider full drag not active") { yes("$modal.dataset.sheetMotion==='drag'") }
            }
            waitFor("Provider did not dismiss") { yes("!document.querySelector('dialog.provider-modal')") }
            // An unsaved new schema must not expose or mount Debug before approval.
            click(".settings-nav [data-settings-tab=schemas]")
            waitFor("Schemas not open") { selected("schemas") }
            click(".schema-workspace .panel-head .icon-button")
            waitFor("New schema missing") { yes("Boolean(document.querySelector('.schema-id-input'))") }
            js(activity, "document.activeElement.blur(); true")
            drag(activity, ".schema-workspace .panel-head", -145f) {
                assertTrue("Guarded destination must not mount on touchmove",
                    selected("schemas") && yes("$pager.dataset.paging==='drag' && document.querySelectorAll('.settings-content[role=tabpanel]').length===1 && !document.querySelector('.settings-preview')"))
            }
            waitFor("Swipe bypassed schema departure guard") { selected("schemas") && yes("Boolean(document.querySelector('.schema-discard-dialog')) && !$pager.dataset.paging") }
            click(".schema-discard-dialog [data-mobile-back]")
            assertTrue("Keep editing lost draft", selected("schemas") && yes("Boolean(document.querySelector('.schema-id-input'))"))
        } finally {
            instrument.runOnMainSync { activity.finish() }
        }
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
                        const last=content.querySelector('#drawing-smoothing-setting');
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
                click(".settings-nav [data-settings-tab=general]")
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
                click(".settings-nav [data-settings-tab=general]")
                waitFor("Discard confirmation did not reopen") {
                    js(activity, "Boolean(document.querySelector('.schema-discard-dialog'))") == "true"
                }
                click(".schema-discard-dialog .primary-button")
                waitFor("Discard did not return to General without saving") {
                    js(activity, "!document.querySelector('.schema-discard-dialog') && Boolean(document.querySelector('#drawing-smoothing-setting'))") == "true"
                }
            }
            try {
                click(".settings-nav [data-settings-tab=general]")
                waitFor("General controls missing") {
                    js(activity, "Boolean(document.querySelector('#drawing-smoothing-setting'))") == "true"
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
