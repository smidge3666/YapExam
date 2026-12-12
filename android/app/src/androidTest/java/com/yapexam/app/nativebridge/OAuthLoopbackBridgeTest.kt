package com.yapexam.app.nativebridge

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.net.Socket
import java.util.concurrent.CountDownLatch
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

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
    }

    private fun send(port: Int, path: String): Socket = Socket("127.0.0.1", port).apply {
        soTimeout = 5_000
        getOutputStream().write("GET $path HTTP/1.1\r\nHost: 127.0.0.1:$port\r\nConnection: close\r\n\r\n".toByteArray())
        getOutputStream().flush()
    }

    @Test
    fun pausedCallbacksQueueAndOnlyMatchingAuthorizationReturnsToApp() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val events = LinkedBlockingQueue<JSObject>()
        val browser = CountDownLatch(1)
        val foreground = CountDownLatch(1)
        val bridge = OAuthLoopbackBridge(context, { event, data ->
            assertEquals("loopback:request", event)
            events.add(data)
        }, launchBrowser = { _, _ -> browser.countDown() }, foregroundApp = { foreground.countDown() })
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
            bridge.setResumed(false)
            send(port, "/auth/callback?state=wrong-state&code=fixture").use { wrong ->
                assertFalse(foreground.await(150, TimeUnit.MILLISECONDS))
                assertNull(events.poll(150, TimeUnit.MILLISECONDS))
                send(port, "/auth/callback?state=expected-state&code=fixture&client_id=fixture").use { correct ->
                    // Matching callback is admitted to the native queue before
                    // the return-to-app action is requested on the main thread.
                    assertTrue(foreground.await(5, TimeUnit.SECONDS))
                    assertNull(events.poll(150, TimeUnit.MILLISECONDS))
                    bridge.setResumed(true)
                    val queued = listOfNotNull(events.poll(5, TimeUnit.SECONDS), events.poll(5, TimeUnit.SECONDS))
                    assertEquals(2, queued.size)
                    bridge.setResumed(false)
                    bridge.setResumed(true)
                    assertNull(events.poll(150, TimeUnit.MILLISECONDS))
                    for (event in queued) {
                        val valid = event.getString("url")!!.contains("state=expected-state")
                        val response = Call(JSObject().put("id", "fixture").put("requestId", event.getString("requestId"))
                            .put("status", if (valid) 200 else 400)
                            .put("headers", JSObject()).put("body", if (valid) "success" else "bad state"))
                        bridge.loopbackRespond(response)
                        response.await()
                    }
                    assertTrue(wrong.getInputStream().bufferedReader().readText().startsWith("HTTP/1.1 400"))
                    assertTrue(correct.getInputStream().bufferedReader().readText().startsWith("HTTP/1.1 200"))
                }
            }
            bridge.setResumed(false)
            send(port, "/auth/callback?state=expected-state&code=stale").use {
                val close = Call(JSObject().put("id", "fixture"))
                bridge.loopbackClose(close)
                close.await()
                bridge.setResumed(true)
                assertNull(events.poll(150, TimeUnit.MILLISECONDS))
            }
        } finally {
            bridge.destroy()
        }
    }
}
