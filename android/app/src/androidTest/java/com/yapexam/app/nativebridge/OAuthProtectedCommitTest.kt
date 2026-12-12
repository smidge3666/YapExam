package com.yapexam.app.nativebridge

import android.annotation.SuppressLint
import android.content.ContextWrapper
import android.util.Base64
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files
import java.security.KeyStore
import java.util.UUID
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

@RunWith(AndroidJUnit4::class)
class OAuthProtectedCommitTest {
    @SuppressLint("SetJavaScriptEnabled")
    @Test
    fun isolatedKeystoreAndWebViewSyncRenameCommitProtectedFixture() {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val context = instrument.targetContext
        val directory = Files.createTempDirectory(context.cacheDir.toPath(), "oauth-commit-").toFile()
        val isolated = object : ContextWrapper(context) {
            override fun getFilesDir(): File = directory
        }
        val alias = "yapexam_test_${UUID.randomUUID()}"
        val keystore = KeystoreBridge(alias)
        val fs = FsBridge(isolated)
        val virtual = "${FsBridge.DATA_ROOT}/credentials"
        val temporary = "$virtual/fixture.next"
        val target = "$virtual/fixture.json"
        var web: WebView? = null
        try {
            fs.prepareDatabaseFile(target)
            val info = NativeOAuthFixtureCall().also { keystore.keystoreDescribe(it) }.await()
            assertTrue("Protected Android key storage unavailable", info.getBoolean("available"))
            assertFalse(info.getBoolean("weak"))
            // Synthetic JWT-shaped data: no real token, user or account.
            val plaintext = """{"access":"e30.e30.fixture","refresh":"fixture","expires":123}"""
            fun encrypt(): String {
                val call = NativeOAuthFixtureCall(JSObject().put("plaintext", plaintext))
                keystore.keystoreEncrypt(call)
                return requireNotNull(call.await().getString("blob"))
            }
            val blob = encrypt()
            assertTrue("Randomized encryption required", blob != encrypt())
            val encryptedBytes = blob.toByteArray()
            val write = NativeOAuthFixtureCall(JSObject().put("path", temporary)
                .put("bytes", Base64.encodeToString(encryptedBytes, Base64.NO_WRAP)).put("mode", 384))
            fs.fsWriteFile(write)
            write.await()
            val pageLoaded = CountDownLatch(1)
            instrument.runOnMainSync {
                web = WebView(context).also {
                    it.settings.javaScriptEnabled = true
                    it.settings.blockNetworkLoads = true
                    it.addJavascriptInterface(SyncFsInterface(fs), "__yapexamSyncFs")
                    it.webViewClient = object : WebViewClient() {
                        override fun onPageFinished(view: WebView, url: String?) { pageLoaded.countDown() }
                    }
                    it.loadDataWithBaseURL("https://localhost", "<html><body>Fixture</body></html>", "text/html", "utf-8", null)
                }
            }
            assertTrue("Local WebView fixture did not load", pageLoaded.await(15, TimeUnit.SECONDS))
            val results = LinkedBlockingQueue<String>()
            // Exercise the real WebView atob contract with non-secret synthetic bytes.
            instrument.runOnMainSync {
                requireNotNull(web).evaluateJavascript("""(() => {
                    const payload = "-_8";
                    let rejected = false;
                    try { atob(payload); } catch (e) { rejected = e.name === "InvalidCharacterError"; }
                    const base64 = payload.replace(/-/g, "+").replace(/_/g, "/");
                    const decoded = atob(base64.padEnd(Math.ceil(base64.length / 4) * 4, "="));
                    return rejected && decoded.charCodeAt(0) === 251 && decoded.charCodeAt(1) === 255;
                })()""") { result -> results.add(result) }
            }
            assertEquals("true", results.poll(10, TimeUnit.SECONDS))
            fun rename(from: String, to: String): String {
                instrument.runOnMainSync {
                    requireNotNull(web).evaluateJavascript(
                        "window.__yapexamSyncFs.renameSync('$from','$to')"
                    ) { result -> results.add(result) }
                }
                return requireNotNull(results.poll(10, TimeUnit.SECONDS)) { "Sync rename did not complete" }
            }
            assertEquals("\"\"", rename(temporary, target))
            assertFalse(fs.resolve(temporary).exists())
            val stat = NativeOAuthFixtureCall(JSObject().put("path", target))
            fs.fsStat(stat)
            assertEquals(384, stat.await().getInt("mode"))
            val read = NativeOAuthFixtureCall(JSObject().put("path", target))
            fs.fsReadFile(read)
            val stored = Base64.decode(read.await().getString("bytes"), Base64.NO_WRAP)
            assertTrue("Protected bytes did not persist", stored.contentEquals(encryptedBytes))
            assertFalse("Plaintext persisted", stored.toString(Charsets.UTF_8).contains(plaintext))
            val decrypt = NativeOAuthFixtureCall(JSObject().put("blob", stored.toString(Charsets.UTF_8)))
            KeystoreBridge(alias).keystoreDecrypt(decrypt)
            assertTrue("Protected bytes could not be decrypted", decrypt.await().getString("plaintext") == plaintext)
            val corrupt = Base64.decode(blob, Base64.NO_WRAP).apply {
                this[lastIndex] = (this[lastIndex].toInt() xor 1).toByte()
            }
            val bad = NativeOAuthFixtureCall(JSObject().put("blob", Base64.encodeToString(corrupt, Base64.NO_WRAP)))
            keystore.keystoreDecrypt(bad)
            bad.awaitRejected("E_KEY_STORE_UNAVAILABLE")
            assertEquals("\"EACCES\"", rename(target, "${FsBridge.DATA_ROOT}/../outside"))
            assertTrue("Rejected rename damaged source", fs.resolve(target).exists())
        } finally {
            instrument.runOnMainSync { web?.destroy() }
            KeyStore.getInstance("AndroidKeyStore").apply { load(null); deleteEntry(alias) }
            directory.deleteRecursively()
        }
    }
}
