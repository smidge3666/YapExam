package com.yapexam.app.nativebridge

import android.content.ComponentName
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.os.Process
import android.os.ResultReceiver
import android.os.SystemClock
import android.view.KeyEvent
import androidx.core.content.FileProvider
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry
import androidx.test.runner.lifecycle.Stage
import com.getcapacitor.JSObject
import com.yapexam.app.MainActivity
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.util.Base64
import java.util.UUID
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class DiagnosticLogShareTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private val context = instrument.targetContext

    private fun waitFor(message: String, condition: () -> Boolean) {
        val deadline = SystemClock.elapsedRealtime() + 15_000
        while (SystemClock.elapsedRealtime() < deadline) {
            if (condition()) return
            SystemClock.sleep(100)
        }
        assertTrue(message, condition())
    }

    private fun hasFocus(activity: MainActivity): Boolean {
        var focused = false
        instrument.runOnMainSync {
            focused = activity.hasWindowFocus() &&
                ActivityLifecycleMonitorRegistry.getInstance().getLifecycleStageOf(activity) == Stage.RESUMED
        }
        return focused
    }

    @Suppress("DEPRECATION")
    @Test
    fun providerIsPrivateAndRejectsPathsOutsideDiagnosticDirectory() {
        val authority = "${context.packageName}.fileprovider"
        val provider = requireNotNull(context.packageManager.resolveContentProvider(authority, 0))
        assertFalse(provider.exported)
        assertTrue(provider.grantUriPermissions)
        val name = "not-shared-${UUID.randomUUID()}.json"
        val outside = listOfNotNull(
            File(context.cacheDir, name),
            File(context.filesDir, name),
            File(Environment.getExternalStorageDirectory(), name),
        )
        for (file in outside) {
            // FileProvider resolves canonical paths even if the file does not exist.
            val rejected = try {
                FileProvider.getUriForFile(context, authority, file)
                false
            } catch (_: IllegalArgumentException) { true }
            assertTrue("Unexpected FileProvider root outside share directory", rejected)
        }
    }

    @Test
    fun sameActivityWebViewReloadReleasesUnclaimedWriter() {
        assumeTrue("Run only on the explicit isolated debug installation",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("logShareFixture") == "true")
        assertEquals(1, android.provider.Settings.Global.getInt(context.contentResolver,
            android.provider.Settings.Global.AIRPLANE_MODE_ON, 0))
        val directory = File(context.cacheDir, DiagnosticLogShareStaging.DIRECTORY)
        val ids = mutableListOf<String>()
        val activity = instrument.startActivitySync(Intent(context, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        fun js(expression: String): String {
            val result = LinkedBlockingQueue<String>()
            instrument.runOnMainSync {
                activity.bridge.webView.evaluateJavascript(expression) { result.offer(it ?: "null") }
            }
            return result.poll(10, TimeUnit.SECONDS) ?: "null"
        }
        fun awaitBoot() {
            val deadline = SystemClock.elapsedRealtime() + 40_000
            while (SystemClock.elapsedRealtime() < deadline) {
                if (hasFocus(activity) && js("Boolean(window.harness && window.Capacitor?.Plugins?.YapExamNative && !window.reloadFixtureOldDocument)") == "true") return
                SystemClock.sleep(150)
            }
            throw AssertionError("Fixture WebView did not boot in the same Activity")
        }
        fun rpc(method: String, args: JSONObject): JSONObject {
            js("""(() => { window.reloadFixtureResult=null;
                window.Capacitor.Plugins.YapExamNative[$method]($args).then(value =>
                    window.reloadFixtureResult={value:value??{}}).catch(error =>
                    window.reloadFixtureResult={error:error.code??'unknown'}); return true; })()""")
            var result = "null"
            waitFor("Native export fixture RPC did not settle") {
                result = js("window.reloadFixtureResult")
                result != "null"
            }
            return JSONObject(result)
        }
        fun begin(): String = rpc("'logShareBegin'", JSONObject().put("defaultName", "reload-fixture.json"))
            .getJSONObject("value").getString("id").also(ids::add)
        fun write(id: String) = rpc("'logShareWrite'", JSONObject().put("id", id).put("base64", "W10="))
        fun publish(id: String) = rpc("'logSharePublish'", JSONObject().put("id", id))
        fun files(id: String) = directory.listFiles().orEmpty().filter { it.name == "$id.tmp" || it.name.endsWith("-$id.json") }
        try {
            awaitBoot()
            val plugin = activity.bridge.getPlugin("YapExamNative").instance
            for (published in listOf(false, true)) {
                val old = begin()
                assertTrue(write(old).has("value"))
                if (published) assertTrue(publish(old).has("value"))
                assertEquals(1, files(old).size)
                js("window.reloadFixtureOldDocument=true; true")
                instrument.runOnMainSync { activity.bridge.webView.reload() }
                awaitBoot()
                assertFalse(activity.isDestroyed)
                assertTrue("Activity's native plugin was replaced", plugin === activity.bridge.getPlugin("YapExamNative").instance)
                waitFor("Old document's unclaimed file remained") { files(old).isEmpty() }
                val next = begin()
                assertEquals("E_SHARE_STALE", write(old).getString("error"))
                assertTrue(write(next).has("value"))
                assertTrue(publish(next).has("value"))
                assertEquals("[]", files(next).single().readText())
                assertTrue(rpc("'logShareAbort'", JSONObject().put("id", next)).has("value"))
            }
        } finally {
            instrument.runOnMainSync { activity.finish() }
            ids.flatMap(::files).forEach { it.delete() }
        }
    }

    @Suppress("DEPRECATION")
    @Test
    fun receiverGetsOnlyReadGrantAndFirstExportSurvivesSecondAndChooserBack() {
        assumeTrue("Run only on the explicit isolated debug installation",
            context.packageName == "com.yapexam.app.oauthfixture" &&
                InstrumentationRegistry.getArguments().getString("logShareFixture") == "true")
        // These are synthetic examples of the already-projected log rows. Host
        // tests cover the real snapshot projection and redaction before native
        // transport; Android verifies the exact bytes exposed to another UID.
        fun snapshot(page: String) = """[{"ts":"2026-01-01T00:00:00.000Z","scope":"analysis.task.start","worker":"vision","status":"running","context":{"pageKey":"$page"}}]""" + "\n"
        val first = snapshot("q:01")
        val second = snapshot("q:02")
        val staging = DiagnosticLogShareStaging(context.cacheDir)
        val files = mutableListOf<File>()
        val uris = mutableListOf<Uri>()
        val results = LinkedBlockingQueue<Pair<Int, Bundle>>()
        val callback = object : ResultReceiver(Handler(Looper.getMainLooper())) {
            override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                results.add(resultCode to (resultData ?: Bundle()))
            }
        }
        fun response(code: Int): Bundle {
            val result = requireNotNull(results.poll(15, TimeUnit.SECONDS)) { "Local receiver timed out" }
            assertEquals("Local receiver result: ${result.second.getString("error", "none")}", code, result.first)
            return result.second
        }
        fun shareIntent(file: File): Intent {
            files.add(file)
            val chooser = diagnosticLogShareChooser(context, file)
            assertEquals(Intent.ACTION_CHOOSER, chooser.action)
            val send = requireNotNull(chooser.getParcelableExtra<Intent>(Intent.EXTRA_INTENT))
            assertEquals(Intent.ACTION_SEND, send.action)
            assertEquals("application/json", send.type)
            val uri = requireNotNull(send.getParcelableExtra<Uri>(Intent.EXTRA_STREAM))
            assertEquals("content", uri.scheme)
            assertEquals("${context.packageName}.fileprovider", uri.authority)
            assertEquals(1, send.clipData?.itemCount)
            assertEquals(uri, send.clipData?.getItemAt(0)?.uri)
            assertTrue(send.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
            assertTrue(chooser.flags and Intent.FLAG_GRANT_READ_URI_PERMISSION != 0)
            assertEquals(uri, chooser.clipData?.getItemAt(0)?.uri)
            val forbiddenFlags = Intent.FLAG_GRANT_WRITE_URI_PERMISSION or
                Intent.FLAG_GRANT_PREFIX_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION
            assertEquals(0, send.flags and forbiddenFlags)
            assertEquals(0, chooser.flags and forbiddenFlags)
            uris.add(uri)
            return send
        }

        val activity = instrument.startActivitySync(
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ) as MainActivity
        // Use the Activity's loaded plugin. A standalone bridge starts with
        // resumed=false and never receives Capacitor's pause/resume callbacks.
        lateinit var native: YapExamNativePlugin
        instrument.runOnMainSync {
            native = activity.bridge.getPlugin("YapExamNative").instance as YapExamNativePlugin
        }
        fun nativeBegin(): String {
            val call = NativeOAuthFixtureCall(JSObject().put("defaultName", "diagnostic-fixture.json"))
            native.logShareBegin(call)
            return requireNotNull(call.await().getString("id"))
        }
        fun nativeWrite(id: String, body: String) {
            val call = NativeOAuthFixtureCall(JSObject().put("id", id)
                .put("base64", Base64.getEncoder().encodeToString(body.toByteArray())))
            native.logShareWrite(call)
            call.await()
        }
        fun nativeFinish(id: String): String {
            val call = NativeOAuthFixtureCall(JSObject().put("id", id))
            native.logShareFinish(call)
            return requireNotNull(call.await().getString("outcome"))
        }
        var controls: ResultReceiver? = null
        try {
            waitFor("YapExam did not gain focus") { hasFocus(activity) }
            val canceled = nativeBegin()
            val abort = NativeOAuthFixtureCall(JSObject().put("id", canceled))
            native.logShareAbort(abort)
            abort.await()
            assertEquals("canceled", nativeFinish(canceled))
            assertTrue("Canceled export disturbed the activity", hasFocus(activity))

            val firstId = staging.begin("diagnostic-fixture.json")
            staging.write(firstId, first.substring(0, 1).toByteArray())
            staging.write(firstId, first.substring(1).toByteArray())
            val firstFile = staging.publish(firstId)
            val sendFirst = shareIntent(requireNotNull(staging.claim(firstId)))
            assertEquals(firstFile, files[0])
            val receiver = ComponentName(instrument.context.packageName, DiagnosticLogReceiverActivity::class.java.name)
            // Select our receiver explicitly, keeping the production ACTION_SEND
            // payload and URI grant flags intact. Do not grant anything manually.
            instrument.runOnMainSync {
                activity.startActivity(Intent(sendFirst).setComponent(receiver)
                    .putExtra(DiagnosticLogReceiverActivity.CALLBACK, callback))
            }
            val received = response(DiagnosticLogReceiverActivity.INITIAL)
            controls = requireNotNull(received.getParcelable<ResultReceiver>("controls"))
            assertNotEquals("Receiver must run under a different UID", Process.myUid(), received.getInt("uid"))
            assertTrue("Receiver lacks the temporary read grant", received.getBoolean("readGrant"))
            assertTrue("Receiver could open a write descriptor", received.getBoolean("writeDenied"))
            assertEquals("application/json", received.getString("mime"))
            assertEquals(first, received.getString("body"))
            assertEquals("q:01", JSONArray(received.getString("body")).getJSONObject(0)
                .getJSONObject("context").getString("pageKey"))

            // Keep the first receiver alive with its original grant. Publish a
            // second file but do not grant its URI to the receiver.
            val secondId = nativeBegin()
            nativeWrite(secondId, second)
            val publish = NativeOAuthFixtureCall(JSObject().put("id", secondId))
            native.logSharePublish(publish)
            publish.await()
            val secondFile = File(context.cacheDir, DiagnosticLogShareStaging.DIRECTORY)
                .listFiles()?.singleOrNull { it.name.endsWith("-$secondId.json") }
            shareIntent(requireNotNull(secondFile) { "Published sibling is missing" })
            assertNotEquals("Exports reused a URI", uris[0], uris[1])
            assertTrue("Sibling file must exist to test its grant", files[1].isFile)
            controls.send(DiagnosticLogReceiverActivity.DELAYED, Bundle().apply {
                putParcelable("sibling", uris[1])
            })
            val delayed = response(DiagnosticLogReceiverActivity.DELAYED)
            assertEquals("Original export changed", first, delayed.getString("body"))
            assertTrue("First grant exposed the sibling", delayed.getBoolean("siblingDenied"))
            controls.send(DiagnosticLogReceiverActivity.FINISH, null)
            controls = null
            waitFor("YapExam did not regain focus after receiver closed") { hasFocus(activity) }

            // Open the real system chooser without selecting any destination.
            assertEquals("shared", nativeFinish(secondId))
            waitFor("Android chooser did not take focus") {
                !hasFocus(activity) && instrument.uiAutomation.rootInActiveWindow?.packageName
                    ?.let { it.toString() != context.packageName } == true
            }
            val now = SystemClock.uptimeMillis()
            assertTrue(instrument.uiAutomation.injectInputEvent(
                KeyEvent(now, now, KeyEvent.ACTION_DOWN, KeyEvent.KEYCODE_BACK, 0), true))
            assertTrue(instrument.uiAutomation.injectInputEvent(
                KeyEvent(now, SystemClock.uptimeMillis(), KeyEvent.ACTION_UP, KeyEvent.KEYCODE_BACK, 0), true))
            waitFor("Back did not return to the same YapExam activity") { hasFocus(activity) }
            assertFalse("Original activity was destroyed", activity.isDestroyed)
            assertEquals(second, files[1].readText())
        } finally {
            controls?.send(DiagnosticLogReceiverActivity.FINISH, null)
            instrument.runOnMainSync { activity.finish() }
            staging.close()
            uris.forEach { context.revokeUriPermission(it,
                Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION) }
            files.forEach { it.delete() }
        }
    }
}
