package com.yapexam.app.nativebridge

import android.content.Intent
import android.os.SystemClock
import android.provider.Settings
import android.view.KeyEvent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.yapexam.app.MainActivity
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.security.MessageDigest
import java.util.Locale
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Actual bundled WebView, renderer selection, router, native RPC and chooser.
 * No analysis start, providers, credential reads or external share targets.
 */
@RunWith(AndroidJUnit4::class)
class DiagnosticLogWebViewTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private val context = instrument.targetContext

    private fun waitFor(message: String, timeout: Long = 20_000, predicate: () -> Boolean) {
        val end = SystemClock.elapsedRealtime() + timeout
        do {
            if (predicate()) return
            SystemClock.sleep(150)
        } while (SystemClock.elapsedRealtime() < end)
        throw AssertionError(message)
    }

    private fun js(activity: MainActivity, expression: String): String {
        val reply = LinkedBlockingQueue<String>()
        instrument.runOnMainSync {
            activity.bridge.webView.evaluateJavascript(expression) { reply.offer(it ?: "null") }
        }
        return reply.poll(10, TimeUnit.SECONDS) ?: "null"
    }

    private fun hasFocus(activity: MainActivity): Boolean {
        var focused = false
        instrument.runOnMainSync { focused = activity.hasWindowFocus() }
        return focused
    }

    private fun back() {
        val now = SystemClock.uptimeMillis()
        assertTrue(instrument.uiAutomation.injectInputEvent(
            KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_BACK, 0), true))
        assertTrue(instrument.uiAutomation.injectInputEvent(
            KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK, 0), true))
    }

    private fun closeControls(activity: MainActivity) {
        if (js(activity, "document.querySelector('#paper-controls')?.dataset.open==='true'") != "true") return
        js(activity, """[...document.querySelectorAll('.mobile-paper-controls-toggle,.paper-controls-toggle')]
            .find(e=>e.getClientRects().length)?.click(); true""")
        waitFor("Paper controls did not close") {
            js(activity, "document.querySelector('#paper-controls')?.dataset.open==='false'") == "true"
        }
    }

    /** evaluateJavascript does not await promises. Check the settled result separately. */
    private fun awaitJs(activity: MainActivity, expression: String, label: String) {
        js(activity, """(() => {
            window.__logFixtureResult = null;
            (async () => { $expression })().then(
                () => window.__logFixtureResult = {ok:true},
                e => window.__logFixtureResult = {ok:false,error:String(e)});
            return true;
        })()""")
        waitFor(label, 35_000) { js(activity, "window.__logFixtureResult!==null") == "true" }
        val result = JSONObject(js(activity, "window.__logFixtureResult"))
        assertTrue("$label: ${result.optString("error")}", result.getBoolean("ok"))
    }

    /** Same complete v3 manifest/page seed as scripts/smoke/harness.mjs, adapted to
     * the real mobile Durable IndexedDB store. Initialize and close it through the
     * actual router first, then add only fixture records using the pinned 1.8.0
     * IndexedDbStorage document/revision format. Do not replace app APIs or submit
     * any analysis, voice, or grading request.
     */
    private fun seedAnswerablePaper(
        activity: MainActivity, address: JSONObject, dbName: String, digest: String, runId: String,
    ) {
        awaitJs(activity, """
            const invoke=async (channel,args)=>{
                const result=await window.harness[channel](args);
                if(!result.ok) throw Error(channel+': '+result.error.code);
                return result.value;
            };
            const schema=await invoke('schema:read',{id:'spm-science-en'});
            const prefix=schema.match(/^---\r?\nlanguage: ([^\r\n]+)\r?\n---\r?\n/);
            if(!prefix) throw Error('Unexpected fixture schema');
            const sha=[...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(schema)))]
                .map(b=>b.toString(16).padStart(2,'0')).join('');
            const schemaSnapshot={schemaId:'spm-science-en',language:prefix[1],digest:sha,source:'bundled',
                body:schema.slice(prefix[0].length)};
            const state=await invoke('analysis:state',$address);
            if(state.status!=='not_started') throw Error('Fixture already has analysis');
            const closed=await invoke('analysis:closeHarness',$address);
            if(!closed.closed) throw Error('Fixture harness did not close');
            const db=await new Promise((resolve,reject)=>{
                const request=indexedDB.open(${JSONObject.quote(dbName)},1);
                request.onupgradeneeded=()=>request.transaction.abort();
                request.onsuccess=()=>resolve(request.result);
                request.onerror=()=>reject(request.error);
            });
            try {
                const runId=${JSONObject.quote(runId)};
                const keys=['q:01','q:02'];
                const ranges={question:null,scheme:null};
                const records=[{
                    kind:'spm.analysis.manifest',version:2,value:{
                        runId,status:'complete',schemaSnapshot,questionSha256:${JSONObject.quote(digest)},schemeSha256:null,
                        pageRanges:ranges,selectedRanges:ranges,selectedRangesSaved:true,pageKeys:keys,previous:[],
                        pairing:'unknown',pairingReasons:[],pairingCoverage:'none',pairingMissingPages:[],
                        parentTotalMarks:{},parentMaximumConflicts:{}
                    }
                },...keys.map((key,index)=>({
                    kind:'spm.analysis.page',version:2,key:runId+'/'+key,value:{
                        runId,status:'committed',slot:'question',pageNumber:index+1,pageKey:key,producer:'vision',
                        pageKind:'question',parentTotals:[],openUnitAtPageEnd:null,sectionTag:'unspecified',
                        sectionHeading:null,schemaId:schemaSnapshot.schemaId,schemaDigest:sha,figures:[],
                        units:[{unitId:index===0?'1(a)':'1(b)',questionText:'Synthetic Question',isContinuation:false,
                            box:[0.1,0.1,0.5,0.3],requiresVisualGrading:false,questionMarks:2,schemeMaxMarks:null,figureRefs:[]}]
                    }
                }))];
                await new Promise((resolve,reject)=>{
                    const tx=db.transaction(['meta','documents','document_revisions','record_ids'],'readwrite');
                    tx.oncomplete=resolve;
                    tx.onerror=()=>reject(tx.error);
                    tx.onabort=()=>reject(tx.error||Error('Fixture seed aborted'));
                    const meta=tx.objectStore('meta');
                    const request=meta.get('state');
                    request.onsuccess=()=>{
                        const state=request.result;
                        if(!state||!Number.isSafeInteger(state.nextId)||!Number.isSafeInteger(state.nextSeq)){
                            tx.abort();return;
                        }
                        const seq=state.nextSeq++;
                        for(const {kind,version,key,value} of records){
                            const id=state.nextId++;
                            const record={id,kind,scope:{kind:'session'},createdAt:seq,
                                ...(key===undefined?{}:{key})};
                            tx.objectStore('documents').add({id,kind,scopeKind:'session',ownerId:0,
                                family:key===undefined?0:1,keyValue:key??'',createdAt:seq,record});
                            tx.objectStore('document_revisions').add({documentId:id,seq,kind:'base',version,content:value});
                            tx.objectStore('record_ids').add({id,recordType:'document'});
                        }
                        meta.put(state);
                    };
                });
            } finally { db.close(); }
        """, "Seed completed answerable paper")
    }

    // Same minimal blank-PDF construction as scripts/smoke/harness.mjs:
    // genuine xref and page structure, no model work needed to open a paper.
    private fun pdf(): ByteArray {
        val objects = listOf(
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 480 200] /Resources << >> >>",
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
    fun actualPaperExportOpensChooserAndRetainsPaperSelection() {
        assumeTrue("Explicit isolated offline fixture only",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("logShareWebViewFixture") == "true")
        assertEquals("Enable airplane mode for this fixture", 1,
            Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))

        val subjectId = UUID.randomUUID().toString().replace("-", "")
        val sessionId = UUID.randomUUID().toString().replace("-", "")
        val foreignId = UUID.randomUUID().toString().replace("-", "")
        val paperName = "Diagnostic share fixture ${sessionId.take(8)}"
        val subjectName = "Diagnostic fixture ${subjectId.take(8)}"
        val privateMarker = "synthetic-answer-must-not-export"
        val draftText = "Distinctive unsent draft ${sessionId.take(8)}: water and sunlight."
        val runId = "run-log-share"
        val dbName = "yapexam-v3-$subjectId-$sessionId"
        val sessionAddress = JSONObject().put("subjectId", subjectId).put("sessionId", sessionId)
        val answerAddress = JSONObject(sessionAddress.toString()).put("runId", runId).put("unitId", "1(a)")
        val secretMarker = "sk-abcdefghijklmnopqrstuvwxyz"
        val timestamp = "2026-01-01T00:00:00.000Z"
        val root = File(context.filesDir, "yapexam-v3")
        val marker = File(root, "workspace-version")
        if (!marker.exists()) {
            check(root.listFiles().isNullOrEmpty()) { "Refusing to seed unversioned workspace" }
            check(root.isDirectory || root.mkdirs())
            check(marker.createNewFile())
            marker.writeText("3\n")
        }
        assertEquals("3\n", marker.readText())
        val subject = File(root, "subjects/$subjectId")
        val session = File(subject, "sessions/$sessionId")
        val shareDir = File(context.cacheDir, DiagnosticLogShareStaging.DIRECTORY)
        val before = shareDir.listFiles()?.map { it.name }?.toSet().orEmpty()
        fun newExports() = shareDir.listFiles()?.filter {
            it.isFile && it.name.endsWith(".json") && it.name !in before
        }.orEmpty()

        var activity: MainActivity? = null
        try {
            check(!subject.exists() && session.mkdirs())
            File(subject, "subject.json").writeText(JSONObject()
                .put("version", 1).put("id", subjectId).put("name", subjectName)
                .put("createdAt", timestamp).put("sessionCount", 1)
                .put("settings", JSONObject().put("schemaId", "spm-science-en")
                    .put("roleOverrides", JSONObject()).put("customModels", JSONArray())).toString())
            val bytes = pdf()
            val digest = MessageDigest.getInstance("SHA-256").digest(bytes)
                .joinToString("") { "%02x".format(it.toInt() and 0xff) }
            File(session, "question.pdf").writeBytes(bytes)
            File(session, "session.json").writeText(JSONObject()
                .put("version", 1).put("id", sessionId).put("subjectId", subjectId)
                .put("name", paperName).put("createdAt", timestamp)
                .put("questionPdf", JSONObject().put("fileName", "question.pdf")
                    .put("bytes", bytes.size).put("sha256", digest))
                .put("schemePdf", JSONObject.NULL).put("pairing", "unknown")
                .put("pairingNote", JSONObject.NULL)
                .put("pageRanges", JSONObject().put("question", JSONObject.NULL)
                    .put("scheme", JSONObject.NULL)).toString())
            fun row(sid: String, scope: String, page: String) = JSONObject()
                .put("sid", sid).put("sub", subjectId).put("ts", timestamp).put("scope", scope)
                .put("message", privateMarker)
                .put("context", JSONObject().put("pageKey", page)
                    .put("answer", draftText).put("model", secretMarker))
            // Historical rows are intentionally unprojected, including one
            // foreign-session row in the same log and a secret in an allowed field.
            val logText = listOf(
                row(sessionId, "analysis.task.start", "q:01"),
                row(foreignId, "analysis.task.start", "q:99"),
                row(sessionId, "analysis.task.commit", "q:02"),
            ).joinToString("\n", postfix = "\n")

            val opened = instrument.startActivitySync(Intent(context, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
            activity = opened
            val quotedName = JSONObject.quote(paperName)
            val entry = """[...document.querySelectorAll('.session-entry')].find(e=>e.querySelector('.session-entry-name')?.textContent===$quotedName)"""
            val selected = """Boolean(($entry)?.getAttribute('aria-current')==='page' && document.querySelector('.question-paper-page h1')?.textContent===$quotedName)"""
            waitFor("Bundled renderer did not list seeded paper", 40_000) {
                js(opened, "Boolean(window.harness && ($entry))") == "true"
            }
            seedAnswerablePaper(opened, sessionAddress, dbName, digest, runId)
            File(session, "agent-log.jsonl").writeText(logText)
            if (js(opened, "Boolean(($entry)?.closest('[inert]'))") == "true") {
                js(opened, "document.querySelector('.sidebar-toggle').click(); true")
                waitFor("Sidebar did not become interactive") {
                    js(opened, "Boolean(($entry) && !($entry).closest('[inert]'))") == "true"
                }
            }
            // Use the actual sidebar button and React handler; analysis:state
            // called by the paper establishes the real foreground visit.
            js(opened, "($entry).click(); true")
            waitFor("Paper selection or foreground log visit unavailable", 35_000) {
                js(opened, "$selected && Boolean(document.querySelector('.agent-log-toggle'))") == "true"
            }
            waitFor("WebView not focused") {
                hasFocus(opened) && js(opened, "document.hasFocus() && document.visibilityState==='visible'") == "true"
            }
            val question = """document.querySelector('.pdf-overlay-box[data-unit-id="1(a)"]')"""
            val selectedQuestion = """($question)?.getAttribute('aria-pressed')==='true'"""
            val editor = "document.querySelector('.answer-editor textarea')"
            val exactDraft = "$editor?.value===${JSONObject.quote(draftText)}"
            waitFor("Answerable synthetic question overlay did not appear", 35_000) {
                js(opened, "Boolean($question)") == "true"
            }
            closeControls(opened)
            js(opened, "($question).click(); true")
            waitFor("Question composer did not hydrate") {
                js(opened, "$selectedQuestion && Boolean($editor && !$editor.readOnly && !$editor.disabled)") == "true"
            }
            assertEquals("true", js(opened, "!document.querySelector('.hold-to-talk')"))
            // Use Android key input into the actual editable WebView textarea.
            assertEquals("true", js(opened, """(() => { const textarea=$editor; textarea.focus();
                return document.activeElement===textarea; })()"""))
            instrument.sendStringSync(draftText)
            waitFor("Typed draft did not reach the composer") {
                js(opened, "$exactDraft && Boolean(document.querySelector('.answer-reset'))") == "true"
            }
            js(opened, "$editor.blur(); true")
            js(opened, """(() => {
                if(document.querySelector('#paper-controls')?.dataset.open!=='true') {
                    const controls = [...document.querySelectorAll('.mobile-paper-controls-toggle,.paper-controls-toggle')].find(e=>e.getClientRects().length);
                    controls?.click();
                }
                return true;
            })()""")
            waitFor("Paper controls did not open") {
                js(opened, "document.querySelector('#paper-controls')?.dataset.open==='true'") == "true"
            }
            js(opened, "document.querySelector('.agent-log-toggle').click(); true")
            waitFor("Projected agent log rows did not appear", 25_000) {
                js(opened, """(() => {
                    const rows = [...document.querySelectorAll('.agent-log-rows .agent-log-row')];
                    return rows.length===2 && rows[0].textContent.includes('q:01') &&
                        rows[1].textContent.includes('q:02') && !rows.some(e=>e.textContent.includes('q:99'));
                })()""") == "true"
            }
            assertTrue("Unexpected staged log before Export", newExports().isEmpty())
            js(opened, """(() => {
                const button=document.querySelector('.agent-log-export');
                if(!button || button.disabled || button.closest('[inert]')) return false;
                button.scrollIntoView({block:'center'});
                button.click();
                return true;
            })()""").also { assertEquals("true", it) }
            waitFor("Real chooser did not open", 25_000) {
                !hasFocus(opened) && instrument.uiAutomation.rootInActiveWindow?.packageName
                    ?.let { it.toString() != context.packageName } == true
            }
            val published = newExports().single()
            val json = published.readText()
            assertFalse("Forbidden answer escaped", json.contains(privateMarker))
            assertFalse("Actual unsent draft escaped", json.contains(draftText))
            assertFalse("Secret escaped", json.contains(secretMarker))
            assertFalse("Another paper escaped", json.contains("q:99") || json.contains(foreignId))
            assertFalse("Disk identifiers escaped", json.contains(subjectId) || json.contains(sessionId))
            val rows = JSONArray(json)
            assertEquals(2, rows.length())
            listOf("q:01", "q:02").forEachIndexed { index, page ->
                val projected = rows.getJSONObject(index)
                assertEquals(setOf("ts", "scope", "worker", "status", "context"), projected.keys().asSequence().toSet())
                assertEquals(page, projected.getJSONObject("context").getString("pageKey"))
                assertEquals(setOf("pageKey"), projected.getJSONObject("context").keys().asSequence().toSet())
            }

            back()
            waitFor("Chooser Back did not return to original activity") { hasFocus(opened) }
            waitFor("Export feedback did not say the menu opened") {
                js(opened, """['Share menu opened','Menu perkongsian dibuka'].includes(document.querySelector('.agent-log-panel nav [role=status]')?.textContent)""") == "true"
            }
            assertFalse(opened.isDestroyed)
            assertEquals("Same paper must stay selected", "true", js(opened, selected))
            assertEquals("Same question and exact draft must remain selected", "true",
                js(opened, "$selectedQuestion && $exactDraft"))
            assertEquals("Log disclosure should stay open", "true",
                js(opened, "Boolean(document.querySelector('.agent-log-panel')?.open)"))
            assertTrue("Completed log no longer retained", published.isFile)

            awaitJs(opened, """
                const draft=await window.harness['answer:draftGet']($answerAddress);
                const answer=await window.harness['answer:get']($answerAddress);
                if(!draft.ok||draft.value.text!==${JSONObject.quote(draftText)})
                    throw Error('Unsent draft did not persist after chooser pause');
                if(!answer.ok||answer.value.answer!==null) throw Error('Unexpected submitted answer');
            """, "Verify durable unsent draft and no answer submission")

            // Exercise Android Back through the actual drawer and Settings UI.
            js(opened, "document.querySelector('.sidebar-toggle').click(); true")
            waitFor("Drawer did not open") {
                js(opened, "document.querySelector('.sidebar-toggle')?.getAttribute('aria-expanded')==='true'") == "true"
            }
            back()
            waitFor("Android Back did not close drawer") {
                js(opened, "document.querySelector('.sidebar-toggle')?.getAttribute('aria-expanded')==='false'") == "true"
            }
            assertEquals("Drawer Back changed paper or draft", "true", js(opened, "$selected && $selectedQuestion && $exactDraft"))
            js(opened, "document.querySelector('.sidebar-toggle').click(); true")
            waitFor("Settings button not available") {
                js(opened, """Boolean(document.querySelector('button[title="Settings"]') && !document.querySelector('button[title="Settings"]').closest('[inert]'))""") == "true"
            }
            js(opened, """document.querySelector('button[title="Settings"]').click(); true""")
            waitFor("Settings did not open") { js(opened, "Boolean(document.querySelector('.settings-window'))") == "true" }
            back()
            waitFor("Android Back did not close Settings") { js(opened, "!document.querySelector('.settings-window')") == "true" }
            assertEquals("Settings Back changed paper or draft", "true", js(opened, "$selected && $selectedQuestion && $exactDraft"))

            // Check the real session action menu, then cancel deletion without touching the fixture.
            js(opened, "document.querySelector('.paper-session-menu-toggle').click(); true")
            waitFor("Session delete option is not reachable") {
                js(opened, """(() => {
                    const b=document.querySelector('.paper-session-options button');
                    if(!b || b.disabled) return false;
                    const r=b.getBoundingClientRect();
                    return r.width>=140 && r.height>=44 && r.left>=0 && r.right<=innerWidth+1 &&
                        b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));
                })()""") == "true"
            }
            js(opened, "document.querySelector('.paper-session-options button').click(); true")
            waitFor("Delete confirmation missing") {
                js(opened, "Boolean(document.querySelector('.analysis-departure-dialog'))") == "true"
            }
            back()
            waitFor("Delete cancellation changed the paper or draft") {
                js(opened, "!document.querySelector('.analysis-departure-dialog') && $selected && $selectedQuestion && $exactDraft") == "true"
            }

            // Reopen the session through actual navigation, which closes its Harness.
            if (js(opened, "document.querySelector('.sidebar-toggle')?.getAttribute('aria-expanded')==='false'") == "true")
                js(opened, "document.querySelector('.sidebar-toggle').click(); true")
            waitFor("Home button not available") {
                js(opened, """Boolean(document.querySelector('button[title="Home"]') && !document.querySelector('button[title="Home"]').closest('[inert]'))""") == "true"
            }
            js(opened, """document.querySelector('button[title="Home"]').click(); true""")
            waitFor("Paper did not close through navigation") {
                js(opened, "!document.querySelector('.question-paper-page')") == "true"
            }
            if (js(opened, "Boolean(($entry)?.closest('[inert]'))") == "true")
                js(opened, "document.querySelector('.sidebar-toggle').click(); true")
            waitFor("Paper entry not available to reopen") {
                js(opened, "Boolean(($entry) && !($entry).closest('[inert]'))") == "true"
            }
            js(opened, "($entry).click(); true")
            waitFor("Reopened question overlay unavailable", 35_000) {
                js(opened, "$selected && Boolean($question)") == "true"
            }
            closeControls(opened)
            js(opened, "($question).click(); true")
            waitFor("Exact draft not restored after reopening the paper") {
                js(opened, "$selectedQuestion && $exactDraft") == "true"
            }
            awaitJs(opened, """
                const answer=await window.harness['answer:get']($answerAddress);
                if(!answer.ok||answer.value.answer!==null) throw Error('Unexpected submitted answer after reopen');
            """, "Verify no submission after reopening")
        } finally {
            activity?.let { opened ->
                // Close the real Harness before removing the disposable fixture.
                if (!opened.isDestroyed) {
                    val address = JSONObject().put("subjectId", subjectId).put("sessionId", sessionId)
                    runCatching {
                        js(opened, """(() => {window.fixtureClosed=false; window.harness?.['analysis:closeHarness']($address).then(()=>{window.fixtureClosed=true},()=>{window.fixtureClosed=true}); return true;})()""")
                        waitFor("Fixture harness close timed out", 5_000) {
                            js(opened, "window.fixtureClosed===true") == "true"
                        }
                    }
                    runCatching {
                        awaitJs(opened, """
                            await new Promise((resolve,reject)=>{
                                const request=indexedDB.deleteDatabase(${JSONObject.quote(dbName)});
                                request.onsuccess=resolve;request.onerror=()=>reject(request.error);
                                request.onblocked=()=>reject(Error('Fixture database deletion blocked'));
                            });
                        """, "Remove disposable IndexedDB fixture")
                    }
                    instrument.runOnMainSync { opened.finish() }
                }
            }
            newExports().forEach { it.delete() }
            subject.deleteRecursively()
        }
    }
}
