package com.yapexam.app.nativebridge

import android.content.Intent
import android.provider.Settings
import android.view.KeyEvent
import org.json.JSONArray
import java.io.File
import java.util.UUID
import java.security.MessageDigest
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.yapexam.app.MainActivity
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.json.JSONObject
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MobilePaperGesturesTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private val context = instrument.targetContext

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
            val bytes = twoPagePdf(280, 400)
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
            pressKey(KeyEvent.KEYCODE_BACK)
            waitFor("Back did not dismiss scheme") { yes("$paper.dataset.activePanel==='none'") }
            click(".paper-controls-toggle")
            waitFor("Scheme selection was lost after Back") { yes("$paper.dataset.activePanel==='scheme'") }
            click("#session-tab-grading")
            waitFor("Grading selection was lost") { yes("$controls.dataset.open==='true' && !document.querySelector('#session-panel-grading').hidden") }
            pressKey(KeyEvent.KEYCODE_BACK)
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
            pressKey(KeyEvent.KEYCODE_BACK)
            waitFor("Back did not close sidebar") { yes("$frame.classList.contains('rail-collapsed')") }
            click(".paper-controls-toggle")
            waitFor("Paper pane did not reopen after drawer Back") {
                yes("$paper.dataset.activePanel==='controls' && $frame.classList.contains('rail-collapsed')")
            }
            pressKey(KeyEvent.KEYCODE_BACK)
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
}
