package com.yapexam.app.nativebridge

import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.Settings
import android.system.Os
import android.util.Base64
import android.util.Log
import androidx.browser.customtabs.CustomTabsIntent
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import com.yapexam.app.MainActivity
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONObject
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.IOException
import java.net.InetAddress
import java.net.Proxy
import java.net.ServerSocket
import java.net.Socket
import java.net.URLDecoder
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference

/** Only on a disposable, offline fixture install. Real app WebView, router,
 * Capacitor RPC, Pi, native callback, TLS transport and protected store. */
@RunWith(AndroidJUnit4::class)
class OAuthDeviceIntegrationTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private fun eventually(timeout: Long, predicate: () -> Boolean): Boolean {
        val until = SystemClock.elapsedRealtime() + timeout
        do {
            if (predicate()) return true
            SystemClock.sleep(150)
        } while (SystemClock.elapsedRealtime() < until)
        return false
    }
    private fun js(activity: MainActivity, expression: String): String {
        val result = LinkedBlockingQueue<String>()
        instrument.runOnMainSync {
            activity.bridge.webView.evaluateJavascript(expression) { result.offer(it ?: "null") }
        }
        return result.poll(10, TimeUnit.SECONDS) ?: "null"
    }

    private fun hasFocus(activity: MainActivity): Boolean {
        var focused = false
        instrument.runOnMainSync { focused = activity.hasWindowFocus() }
        return focused
    }

    @Test
    fun actualDirectOpenAiLoginAndRejectedReconnect() {
        val context = instrument.targetContext
        assumeTrue("Explicit isolated offline fixture only", context.packageName == "com.yapexam.app.oauthfixture" &&
            InstrumentationRegistry.getArguments().getString("integratedOAuth") == "true")
        assertTrue("Enable airplane mode before running the fixture", Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1)
        val retainScreenshots = InstrumentationRegistry.getArguments().getString("retainScreenshots") == "true"
        val auth = AtomicReference<Uri>()
        val suppressBrowser = AtomicBoolean(true)
        val reject = AtomicBoolean(false)
        val challengeVerified = AtomicBoolean(false)
        val landing = ServerSocket(0, 8, InetAddress.getByName("127.0.0.1"))
        val worker = Executors.newCachedThreadPool()
        worker.execute {
            while (!landing.isClosed) {
                val socket = try { landing.accept() } catch (_: Exception) { break }
                worker.execute {
                    socket.use {
                        try {
                            it.soTimeout = 5000
                            val reader = it.getInputStream().bufferedReader()
                            val request = reader.readLine() ?: return@use
                            for (i in 0 until 100) { if (reader.readLine().isNullOrEmpty()) break }
                            // The generated state stays in memory and the synthetic callback only,
                            // never in the browser launch Intent or diagnostics.
                            val (status, body) = if (request.startsWith("GET /landing ")) {
                                val expected = auth.get() ?: return@use
                                val state = requireNotNull(expected.getQueryParameter("state"))
                                check(state.matches(Regex("[A-Za-z0-9_-]+")))
                                "200 OK" to """<html><meta name="viewport" content="width=device-width,initial-scale=1"><body style="display:flex;min-height:90vh;flex-direction:column;align-items:center;justify-content:center"><h1>Offline OpenAI fixture</h1><a style="font-size:28px" href="http://127.0.0.1:1455/auth/callback?state=$state&amp;code=fixture-code&amp;client_id=fixture-client">Continue fixture</a></body></html>"""
                            } else "404 Not Found" to "Not found"
                            val bytes = body.toByteArray()
                            it.getOutputStream().apply {
                                write("HTTP/1.1 $status\r\nContent-Type: text/html\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nContent-Length: ${bytes.size}\r\nConnection: close\r\n\r\n".toByteArray())
                                write(bytes); flush()
                            }
                        } catch (_: Exception) { /* Closed/preconnected browser sockets. */ }
                    }
                }
            }
        }
        val tls = OAuthNativeTransportTest.LocalTlsFixture { body ->
            val form = body.split('&').associate { field ->
                URLDecoder.decode(field.substringBefore('='), "UTF-8") to URLDecoder.decode(field.substringAfter('='), "UTF-8")
            }
            val verifier = requireNotNull(form["code_verifier"])
            val computed = Base64.encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray()), Base64.URL_SAFE or Base64.NO_PADDING or Base64.NO_WRAP)
            check(form["grant_type"] == "authorization_code" && form["client_id"] == "fixture-client" && form["code"] == "fixture-code" && form["redirect_uri"] == "http://127.0.0.1:1455/auth/callback" && form["resource"] == "https://api.openai.com/v1" && computed == auth.get().getQueryParameter("code_challenge"))
            challengeVerified.set(true)
            if (reject.get()) 400 to """{"error":"fixture-rejected"}"""
            else 200 to """{"access_token":"fixture-access","refresh_token":"fixture-refresh","id_token":"fixture-id","scope":"openid chatgpt.tokens.use.direct","expires_in":3600}"""
        }
        val activity = instrument.startActivitySync(Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        try {
            // Replace only transport dependencies of the actual loaded plugin, in
            // instrumentation. No test trust or routing is packaged in the app.
            instrument.runOnMainSync {
                val plugin = activity.bridge.getPlugin("YapExamNative").instance as YapExamNativePlugin
                val emitMethod = YapExamNativePlugin::class.java.getDeclaredMethod("emit", String::class.java, JSObject::class.java).apply { isAccessible = true }
                val emit: (String, JSObject) -> Unit = { event, data -> emitMethod.invoke(plugin, event, data) }
                val httpField = YapExamNativePlugin::class.java.getDeclaredField("http").apply { isAccessible = true }
                val oauthField = YapExamNativePlugin::class.java.getDeclaredField("oauth").apply { isAccessible = true }
                (httpField.get(plugin) as HttpStreamBridge).destroy()
                (oauthField.get(plugin) as OAuthLoopbackBridge).destroy()
                httpField.set(plugin, HttpStreamBridge(emit) {
                    sslSocketFactory(tls.clientContext.socketFactory, tls.trustManager)
                    proxy(Proxy.NO_PROXY)
                    addInterceptor { chain ->
                        val request = chain.request()
                        if (request.url.toString() != "https://auth.openai.com/api/accounts/oauth/token" || request.method != "POST") throw IOException("Non-fixture HTTP denied")
                        chain.proceed(request.newBuilder().url("https://127.0.0.1:${tls.port}/oauth".toHttpUrl()).build())
                    }
                })
                val oauth = OAuthLoopbackBridge(activity, emit, launchBrowser = { owner, url ->
                    check(url.scheme == "https" && url.host == "auth.openai.com" && url.path == "/api/accounts/authorize")
                    auth.set(url)
                    if (!suppressBrowser.get()) CustomTabsIntent.Builder().build().launchUrl(owner, Uri.parse("http://127.0.0.1:${landing.localPort}/landing"))
                }, foregroundApp = { /* Simulate BAL denial. Browser return must work. */ })
                oauth.setResumed(true)
                oauthField.set(plugin, oauth)
            }
            assertTrue("Actual mobile harness failed to boot", eventually(35_000) { js(activity, "Boolean(window.harness)") == "true" })
            val file = FsBridge(context).resolve("${FsBridge.DATA_ROOT}/pi-native-auth/openai.json")
            assertTrue("Fixture must have a fresh isolated profile", !file.exists())
            fun click(selector: String) {
                assertTrue("Control unavailable: $selector", eventually(15_000) {
                    js(activity, """(() => {
                        const el = document.querySelector('$selector');
                        if (!el || el.disabled) return false;
                        el.click(); return true;
                    })()""") == "true"
                })
            }
            fun selectProvider() {
                click(".provider-add-menu > button")
                click(".provider-add-options button")
                click(".native-factory-row[data-provider-id=openai]")
            }
            fun begin() {
                click(".native-provider .inline-row .primary-button")
                assertTrue("Native OAuth browser never opened", eventually(20_000) { auth.get() != null })
            }
            fun state(): String {
                js(activity, """(() => { window.fixtureStatus='pending'; window.harness['provider:native-status']({upstreamId:'openai'}).then(r=>{window.fixtureStatus=r.ok?r.value.state:'error'}).catch(()=>{window.fixtureStatus='error'}); return true; })()""")
                var value = ""
                eventually(3000) { value = js(activity, "window.fixtureStatus"); value != "\"pending\"" }
                return value
            }
            click(".sidebar-toggle")
            click(".sidebar-footer button")
            click(".settings-nav button:nth-child(4)")
            selectProvider()
            begin()
            SystemClock.sleep(1200)
            assertTrue("Unexpected manual action", js(activity, """
                !document.querySelector('.native-provider input, .native-provider .panel-section button') &&
                    Boolean(document.querySelector('.native-provider .status-dot.busy'))
            """) == "true")
            click(".pi-native-modal .close-button")
            assertTrue("Dismiss did not cancel", eventually(10_000) { state() == "\"disconnected\"" })
            assertTrue("Dismiss sent a request", tls.requests.get() == 0 && !file.exists())
            auth.set(null)
            selectProvider()
            begin()
            // Return from Chrome without a callback. The modal stays open for retry.
            instrument.runOnMainSync {
                val plugin = activity.bridge.getPlugin("YapExamNative").instance as YapExamNativePlugin
                val field = YapExamNativePlugin::class.java.getDeclaredField("oauth").apply { isAccessible = true }
                val bridge = field.get(plugin) as OAuthLoopbackBridge
                bridge.setResumed(false)
                bridge.setResumed(true)
            }
            assertTrue("Browser dismissal did not cancel", eventually(10_000) { state() == "\"disconnected\"" })
            auth.set(null)
            begin()
            fun badCallback(query: String) {
                Socket("127.0.0.1", 1455).use { socket ->
                    socket.soTimeout = 5000
                    socket.getOutputStream().write(("GET /auth/callback?$query HTTP/1.1\r\n" +
                        "Host: 127.0.0.1:1455\r\nConnection: close\r\n\r\n").toByteArray())
                    val response = socket.getInputStream().bufferedReader().readText()
                    check(response.startsWith("HTTP/1.1 400 ") && !response.contains(query))
                }
            }
            badCallback("state=stale&error=access_denied")
            assertTrue("Stale callback consumed sign-in", state() == "\"connecting\"")
            val expected = requireNotNull(auth.get().getQueryParameter("state"))
            badCallback("state=$expected&code=first&code=second&client_id=fixture-client")
            assertTrue("Ambiguous callback did not settle", eventually(10_000) { state() == "\"disconnected\"" })
            assertTrue("Failed callback sent a token request", tls.requests.get() == 0 && !file.exists())
            auth.set(null)
            suppressBrowser.set(false)
            begin()
            Log.i("YapExamOAuthFixture", "integrated browser opened; complete fixture")
            assertTrue("Synthetic token exchange did not arrive", eventually(90_000) { (tls.requests.get() == 1 && challengeVerified.get()) || tls.failure.isNotEmpty() })
            assertTrue("Local token form or PKCE validation failed", challengeVerified.get() && tls.failure.isEmpty())
            assertTrue("App did not automatically regain focus", eventually(15_000) { hasFocus(activity) })
            assertTrue("Actual direct OpenAI login did not commit", eventually(20_000) { state() == "\"connected\"" && file.isFile })
            assertTrue("Provider models not available", eventually(10_000) {
                js(activity, "Boolean(document.querySelector('.native-provider .provider-model-list .line-row'))") == "true"
            })
            val saved = file.readBytes()
            val encoded = JSONObject(saved.toString(Charsets.UTF_8)).getJSONObject("credential").getString("encrypted")
            assertTrue("Credential file is not private", Os.stat(file.absolutePath).st_mode and 511 == 384)
            assertTrue("Plaintext credential persisted", !saved.toString(Charsets.UTF_8).contains("fixture-access"))
            val decrypt = NativeOAuthFixtureCall(JSObject().put("blob", encoded))
            KeystoreBridge().keystoreDecrypt(decrypt)
            val decrypted = JSONObject(decrypt.await().getString("plaintext")!!).getJSONObject("credential")
            assertTrue("Keystore reopen did not recover synthetic credential", decrypted.optString("access") == "fixture-access" && decrypted.optString("refresh") == "fixture-refresh")
            Log.i("YapExamOAuthFixture", "integrated connected; protected commit verified")
            // Let the host capture the successful return before starting the negative case.
            if (retainScreenshots) SystemClock.sleep(4000)
            reject.set(true); auth.set(null); challengeVerified.set(false)
            begin()
            Log.i("YapExamOAuthFixture", "integrated rejected reconnect browser opened; complete fixture")
            assertTrue("Rejected token exchange did not arrive", eventually(90_000) { (tls.requests.get() == 2 && challengeVerified.get()) || tls.failure.isNotEmpty() })
            assertTrue("Rejected form failed validation", challengeVerified.get() && tls.failure.isEmpty())
            assertTrue("App did not automatically regain focus after rejection", eventually(15_000) { hasFocus(activity) })
            assertTrue("Rejected reconnect did not settle", eventually(20_000) { state() == "\"connected\"" })
            assertTrue("Rejected exchange modified credential", file.readBytes().contentEquals(saved))
            assertTrue("Unexpected replay", tls.requests.get() == 2)
            Log.i("YapExamOAuthFixture", "integrated rejected exchange preserved credential")
            if (retainScreenshots) SystemClock.sleep(3000)
            js(activity, "window.fixtureStage='reloading'")
            instrument.runOnMainSync { activity.bridge.webView.reload() }
            assertTrue("Reopened WebView did not boot", eventually(35_000) { js(activity, "Boolean(window.harness && !window.fixtureStage)") == "true" })
            assertTrue("Reopened provider is not connected", eventually(20_000) { state() == "\"connected\"" })
            assertTrue("Reopen changed protected credentials or dispatched a request", file.readBytes().contentEquals(saved) && tls.requests.get() == 2)
            Log.i("YapExamOAuthFixture", "integrated reopened WebView; connection retained")
        } finally {
            instrument.runOnMainSync { activity.finish() }
            landing.close(); worker.shutdownNow(); tls.close()
        }
    }
}
