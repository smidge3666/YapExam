package com.yapexam.app.nativebridge

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.json.JSONArray
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicReference

@RunWith(AndroidJUnit4::class)
class OAuthLoopbackBridgeTest {
    private class Call(data: JSObject) : PluginCall(null, "Fixture", "fixture", "fixture", data) {
        private val responses = LinkedBlockingQueue<Any>()
        override fun resolve(data: JSObject) { responses.add(data) }
        override fun resolve() { responses.add(JSObject()) }
        override fun reject(msg: String, code: String) { responses.add(AssertionError(code)) }
        fun await(): JSObject {
            val response = requireNotNull(responses.poll(5, TimeUnit.SECONDS))
            if (response is AssertionError) throw response
            return response as JSObject
        }
        fun awaitRejected(code: String) {
            val response = responses.poll(5, TimeUnit.SECONDS) as? AssertionError
            assertEquals(code, response?.message)
        }
    }

    private fun send(port: Int, path: String): Socket = Socket("127.0.0.1", port).apply {
        soTimeout = 5_000
        getOutputStream().write("GET $path HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nConnection: close\r\n\r\n".toByteArray())
        getOutputStream().flush()
    }

    private class GraceQueue {
        private val tasks = LinkedBlockingQueue<() -> Unit>()
        fun schedule(delay: Long, action: () -> Unit) {
            assertEquals(1_250L, delay)
            tasks.add(action)
        }
        fun await(): () -> Unit = requireNotNull(tasks.poll(5, TimeUnit.SECONDS))
    }

    private class CallbackFixture {
        private val context = InstrumentationRegistry.getInstrumentation().targetContext
        private val events = LinkedBlockingQueue<JSObject>()
        val bridge = OAuthLoopbackBridge(context, { _, data -> events.add(data) },
            launchBrowser = { _, _ -> }, foregroundApp = { error("Unexpected foreground request") })
        val returnIntent = "intent://oauth-return#Intent;scheme=yapexam;package=${context.packageName};end"
        val port: Int
        val callback = "/auth/callback?state=fixture-state&code=fixture-code"

        init {
            bridge.setResumed(true)
            val binding = Call(JSObject().put("id", "fixture").put("port", 0).put("host", "127.0.0.1"))
            bridge.loopbackListen(binding)
            port = binding.await().getInt("port")
        }

        fun arm(redirect: String = "http://127.0.0.1:$port/auth/callback") {
            val url = "https://example.invalid/authorize".toHttpUrl().newBuilder()
                .addQueryParameter("redirect_uri", redirect)
                .addQueryParameter("state", "fixture-state").build()
            val open = Call(JSObject().put("url", url.toString()))
            bridge.openExternalUrl(open)
            open.await()
        }

        fun respond(
            path: String = callback,
            status: Int = 200,
            headers: JSObject = JSObject().put("Content-Type", "text/html"),
            body: String = "<html><body>fixture</body></html>"
        ): String = Socket("127.0.0.1", port).use { socket ->
            socket.soTimeout = 5_000
            socket.getOutputStream().write("GET $path HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nConnection: close\r\n\r\n".toByteArray())
            socket.getOutputStream().flush()
            val event = requireNotNull(events.poll(5, TimeUnit.SECONDS))
            assertEquals(path, event.getString("url"))
            val response = Call(JSObject().put("id", "fixture").put("requestId", event.getString("requestId"))
                .put("status", status).put("headers", headers).put("body", body))
            bridge.loopbackRespond(response)
            response.await()
            val received = socket.getInputStream().bufferedReader().readText()
            assertTrue(received.startsWith("HTTP/1.1 $status "))
            assertTrue(received.contains("\r\nReferrer-Policy: no-referrer\r\nCache-Control: no-store\r\n"))
            received.substringAfter("\r\n\r\n")
        }
    }

    @Test
    fun onlyUnambiguousCallbacksWithExactPathAndStateReceiveReturnLink() {
        val fixture = CallbackFixture()
        val original = "<html><body>fixture</body></html>"
        try {
            fixture.arm()
            val invalid = listOf(
                "/auth/callback?state=fixture-state&state=fixture-state&code=fixture-code",
                "/auth/callback?state=fixture-state&code=fixture-code&code=fixture-code",
                "/auth/callback?state=fixture-state&code=fixture-code&error=fixture-error",
                "/auth/../auth/callback?state=fixture-state&code=fixture-code",
                "/auth/%2e%2e/auth/callback?state=fixture-state&code=fixture-code",
                "${fixture.callback}#fragment"
            )
            for (path in invalid) {
                assertEquals(original, fixture.respond(path = path))
            }
            // None of the rejected requests may consume the real callback.
            assertTrue(fixture.respond().contains(fixture.returnIntent))
            assertEquals(original, fixture.respond())
            for (suffix in listOf("?extra=fixture", "#fragment")) {
                fixture.arm("http://127.0.0.1:${fixture.port}/auth/callback$suffix")
                assertEquals(original, fixture.respond())
            }
        } finally {
            fixture.bridge.destroy()
        }
    }

    @Test
    fun returnLinkPrecedesGuardedScriptAndOnlyAppearsInEligibleHtml() {
        val fixture = CallbackFixture()
        try {
            for ((status, body, closingTag) in listOf(
                Triple(200, "<html><body><main>fixture</main></body></html>", "</main>"),
                Triple(400, "<html><body>fixture</body></html>", "</body>"),
                Triple(502, "<html><body>fixture</body></html>", "</body>")
            )) {
                fixture.arm()
                val received = fixture.respond(status = status, body = body,
                    headers = JSObject().put("cOnTeNt-TyPe", "text/html; charset=UTF-8"))
                val anchor = """<a rel="noreferrer" href="${fixture.returnIntent}""""
                val script = """<script>try{location.replace("${fixture.returnIntent}");}catch(_){}</script>"""
                val insertion = body.indexOf(closingTag)
                assertTrue(received.startsWith(body.substring(0, insertion)))
                assertTrue(received.endsWith(body.substring(insertion)))
                assertTrue(received.indexOf(anchor) >= insertion)
                assertTrue(received.indexOf(script) > received.indexOf(anchor))
                assertTrue(received.indexOf(script) + script.length <= received.indexOf(closingTag))
                assertTrue(!received.contains("fixture-state") && !received.contains("fixture-code"))
            }

            val html = "<html><body>fixture</body></html>"
            val ineligible = listOf(
                200 to JSObject().put("Content-Type", "text/plain"),
                200 to JSObject().put("Content-Type", "text/plain").put("content-type", "text/html"),
                200 to JSObject().put("Content-Type", "text/html").put("content-type", "text/plain"),
                200 to JSObject().put("Content-Type", "text/html").put("content-type", "text/html"),
                200 to JSObject().put("Content-Type", JSONArray().put("text/html").put("text/html")),
                200 to JSObject().put("Content-Type", "text/html").put("Content-Encoding", "gzip"),
                200 to JSObject().put("Content-Type", "text/html").put("Location", "https://example.invalid/"),
                302 to JSObject().put("Content-Type", "text/html"),
                200 to JSObject()
            )
            for ((status, headers) in ineligible) {
                fixture.arm()
                assertEquals(html, fixture.respond(status = status, headers = headers, body = html))
            }
        } finally {
            fixture.bridge.destroy()
        }
    }

    @Test
    fun pausedCallbacksQueueAndOnlyMatchingAuthorizationReturnsToApp() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val events = LinkedBlockingQueue<JSObject>()
        val browser = CountDownLatch(1)
        val foreground = AtomicReference(CountDownLatch(1))
        val grace = GraceQueue()
        val bridge = OAuthLoopbackBridge(context, { event, data ->
            assertEquals("loopback:request", event)
            events.add(data)
        }, launchBrowser = { _, url ->
            check(url.path != "/failed")
            browser.countDown()
        }, foregroundApp = { foreground.get().countDown() },
            scheduleGrace = grace::schedule)
        try {
            bridge.setResumed(true)
            val binding = Call(JSObject().put("id", "fixture").put("port", 0).put("host", "127.0.0.1"))
            bridge.loopbackListen(binding)
            val port = binding.await().getInt("port")
            val auth = "https://example.invalid/authorize".toHttpUrl().newBuilder()
                .addQueryParameter("redirect_uri", "http://127.0.0.1:$port/auth/callback")
                .addQueryParameter("state", "expected-state").build()
            val open = Call(JSObject().put("url", auth.toString()))
            bridge.openExternalUrl(open)
            open.await()
            assertTrue(browser.await(5, TimeUnit.SECONDS))
            // A valid unrelated browser launch must not erase the registered callback.
            val unrelated = Call(JSObject().put("url", "https://example.invalid/help"))
            bridge.openExternalUrl(unrelated)
            unrelated.await()
            val failed = Call(JSObject().put("url", "https://example.invalid/failed"))
            bridge.openExternalUrl(failed)
            failed.awaitRejected("E_BROWSER")
            val invalid = Call(JSObject().put("url", "http://example.invalid/help"))
            bridge.openExternalUrl(invalid)
            invalid.awaitRejected("EACCES")
            bridge.setResumed(false)
            send(port, "/auth/callback?state=wrong-state&code=fixture").use { wrong ->
                val wrongGrace = grace.await()
                InstrumentationRegistry.getInstrumentation().waitForIdleSync()
                assertEquals(1L, foreground.get().count)
                assertNull(events.poll())
                send(port, "/auth/callback?state=expected-state&code=fixture&client_id=fixture").use { correct ->
                    // Matching callback is admitted to the native queue before
                    // the return-to-app action is requested on the main thread.
                    assertTrue(foreground.get().await(5, TimeUnit.SECONDS))
                    val correctGrace = grace.await()
                    assertNull(events.poll())
                    bridge.setResumed(true)
                    val queued = listOfNotNull(events.poll(5, TimeUnit.SECONDS), events.poll(5, TimeUnit.SECONDS))
                    assertEquals(2, queued.size)
                    bridge.setResumed(false)
                    bridge.setResumed(true)
                    wrongGrace()
                    correctGrace()
                    assertNull(events.poll())
                    for (event in queued) {
                        val valid = event.getString("url")!!.contains("state=expected-state")
                        val response = Call(JSObject().put("id", "fixture").put("requestId", event.getString("requestId"))
                            .put("status", if (valid) 200 else 400)
                            .put("headers", JSObject().put("Content-Type", "text/html")).put("body", if (valid) "success" else "bad state"))
                        bridge.loopbackRespond(response)
                        response.await()
                    }
                    val wrongResponse = wrong.getInputStream().bufferedReader().readText()
                    val correctResponse = correct.getInputStream().bufferedReader().readText()
                    assertTrue(wrongResponse.startsWith("HTTP/1.1 400"))
                    assertTrue(!wrongResponse.contains("intent://oauth-return"))
                    assertTrue(correctResponse.startsWith("HTTP/1.1 200"))
                    assertTrue(correctResponse.contains("intent://oauth-return#Intent;scheme=yapexam;package=${context.packageName};end"))
                    assertTrue(correctResponse.contains("Referrer-Policy: no-referrer"))
                    assertTrue(correctResponse.contains("Cache-Control: no-store"))
                    assertTrue(!correctResponse.contains("expected-state") && !correctResponse.contains("code=fixture"))
                }
            }
            val closeForeground = CountDownLatch(1)
            foreground.set(closeForeground)
            val rearm = Call(JSObject().put("url", auth.toString()))
            bridge.openExternalUrl(rearm)
            rearm.await()
            bridge.setResumed(false)
            send(port, "/auth/callback?state=expected-state&code=stale").use {
                assertTrue(closeForeground.await(5, TimeUnit.SECONDS))
                val staleGrace = grace.await()
                val close = Call(JSObject().put("id", "fixture"))
                bridge.loopbackClose(close)
                close.await()
                staleGrace()
                bridge.setResumed(true)
                assertNull(events.poll())
                assertEquals(-1, it.getInputStream().read())
            }
        } finally {
            bridge.destroy()
        }
    }

    @Test
    fun pausedCallbackGraceDeliversAndRespondsWithoutResume() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val events = LinkedBlockingQueue<JSObject>()
        val foreground = CountDownLatch(1)
        val grace = GraceQueue()
        val bridge = OAuthLoopbackBridge(context, { _, data -> events.add(data) },
            launchBrowser = { _, _ -> }, foregroundApp = { foreground.countDown() },
            scheduleGrace = grace::schedule)
        try {
            val binding = Call(JSObject().put("id", "fixture").put("port", 0).put("host", "127.0.0.1"))
            bridge.loopbackListen(binding)
            val port = binding.await().getInt("port")
            val auth = "https://example.invalid/authorize".toHttpUrl().newBuilder()
                .addQueryParameter("redirect_uri", "http://127.0.0.1:$port/auth/callback")
                .addQueryParameter("state", "expected-state").build()
            val open = Call(JSObject().put("url", auth.toString()))
            bridge.openExternalUrl(open)
            open.await()
            bridge.setResumed(false)
            send(port, "/auth/callback?state=expected-state&error=fixture").use { socket ->
                assertTrue(foreground.await(5, TimeUnit.SECONDS))
                val fallback = grace.await()
                assertNull(events.poll())
                fallback()
                val event = requireNotNull(events.poll(5, TimeUnit.SECONDS))
                // Resume while the dispatched request is still pending a response.
                bridge.setResumed(true)
                fallback()
                assertNull(events.poll())
                val response = Call(JSObject().put("id", "fixture").put("requestId", event.getString("requestId"))
                    .put("status", 400).put("headers", JSObject()).put("body", "authorization failed"))
                bridge.loopbackRespond(response)
                response.await()
                assertTrue(socket.getInputStream().bufferedReader().readText().startsWith("HTTP/1.1 400"))
            }
            bridge.setResumed(false)
            send(port, "/auth/callback?state=expected-state&code=stale").use { socket ->
                val fallback = grace.await()
                val close = Call(JSObject().put("id", "fixture"))
                bridge.loopbackCloseAllConnections(close)
                close.await()
                fallback()
                assertNull(events.poll())
                assertEquals(-1, socket.getInputStream().read())
            }
            send(port, "/auth/callback?state=expected-state&code=stale").use { socket ->
                val fallback = grace.await()
                bridge.destroy()
                fallback()
                bridge.setResumed(true)
                assertNull(events.poll())
                assertEquals(-1, socket.getInputStream().read())
            }
        } finally {
            bridge.destroy()
        }
    }
}
