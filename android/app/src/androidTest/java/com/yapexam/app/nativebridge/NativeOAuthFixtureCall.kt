package com.yapexam.app.nativebridge

import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.junit.Assert.assertEquals
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/** Captures synthetic RPC results without rendering payloads in assertion or log messages. */
internal class NativeOAuthFixtureCall(data: JSObject = JSObject()) :
    PluginCall(null, "Fixture", "fixture", "fixture", data) {
    private val responses = LinkedBlockingQueue<Any>()
    override fun resolve(data: JSObject) { responses.add(data) }
    override fun resolve() { responses.add(JSObject()) }
    override fun reject(msg: String, code: String) { responses.add(code) }
    fun await(): JSObject {
        val response = responses.poll(10, TimeUnit.SECONDS)
        check(response is JSObject) { "Fixture RPC failed or timed out" }
        return response
    }
    fun awaitRejected(code: String) {
        val response = responses.poll(10, TimeUnit.SECONDS)
        assertEquals("Unexpected fixture RPC result", true, response == code)
    }
}
