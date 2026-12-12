package com.yapexam.app.nativebridge

import android.util.Base64
import android.util.Log
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import okhttp3.Call
import okhttp3.Callback
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import org.json.JSONArray
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Native response bodies are read only when JS requests the next bounded chunk. */
class HttpStreamBridge internal constructor(
    private val emit: (String, JSObject) -> Unit,
    configureClient: OkHttpClient.Builder.() -> Unit
) {
    constructor(emit: (String, JSObject) -> Unit) : this(emit, {})
    private companion object {
        const val TAG = "YapExamNativeHttp"
    }
    private class DispatchGuard {
        val dispatched = AtomicBoolean(false)
        var retryAfter: String? = null
    }

    private class Stream(val id: String, val call: Call) {
        var response: Response? = null
        var reading = false
    }

    private val lock = Any()
    private val streams = mutableMapOf<String, Stream>()
    private var destroyed = false
    private val readers = Executors.newCachedThreadPool()
    private val client = OkHttpClient.Builder()
        .apply(configureClient)
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .readTimeout(0, TimeUnit.MILLISECONDS)
        .writeTimeout(0, TimeUnit.MILLISECONDS)
        .addNetworkInterceptor { chain ->
            // Some HTTP follow-ups (e.g. 503 Retry-After: 0) are independent of
            // retryOnConnectionFailure. Never dispatch the same request twice.
            val guard = checkNotNull(chain.request().tag(DispatchGuard::class.java))
            if (!guard.dispatched.compareAndSet(false, true)) throw IOException("HTTP replay denied")
            val response = chain.proceed(chain.request())
            val retryAfter = response.header("Retry-After")
            if (response.code == 503 && retryAfter != null && retryAfter.matches(Regex("0+"))) {
                guard.retryAfter = retryAfter
                response.newBuilder().removeHeader("Retry-After").build()
            } else response
        }
        .build()

    fun httpOpen(call: PluginCall) {
        try {
            val id = requireNotNull(call.getString("id"))
            val url = requireNotNull(call.getString("url"))
            val httpUrl = url.toHttpUrl()
            require(httpUrl.isHttps && httpUrl.host.isNotEmpty() && httpUrl.username.isEmpty() && httpUrl.password.isEmpty())
            val method = requireNotNull(call.getString("method"))
            val guard = DispatchGuard()
            val request = Request.Builder().url(httpUrl).tag(DispatchGuard::class.java, guard)
            val headers = requireNotNull(call.getObject("headers"))
            for (name in headers.keys()) {
                request.header(name, headers.get(name) as String)
            }
            val body = call.getString("body")?.let { Base64.decode(it, Base64.DEFAULT).toRequestBody() }
            request.method(method, body ?: if (method in listOf("POST", "PUT", "PATCH", "PROPPATCH", "REPORT")) {
                ByteArray(0).toRequestBody()
            } else null)
            val stream = Stream(id, client.newCall(request.build()))
            synchronized(lock) {
                check(!destroyed && !streams.containsKey(id))
                streams[id] = stream
                try {
                    stream.call.enqueue(object : Callback {
                        override fun onFailure(call: Call, e: IOException) {
                            if (!call.isCanceled()) Log.w(TAG, "HTTP transport failed: ${e.javaClass.simpleName}")
                            fail(stream)
                        }

                        override fun onResponse(call: Call, response: Response) {
                            // Status and stage only: no URL, headers, body, code,
                            // exception message or credential in device logs.
                            if (response.code in 300..399) Log.w(TAG, "HTTP redirect rejected: ${response.code}")
                            else if (response.isSuccessful) Log.d(TAG, "HTTP headers received: ${response.code}")
                            else Log.w(TAG, "HTTP non-success status: ${response.code}")
                            val noBody = method == "HEAD" || response.code == 204 || response.code == 205 ||
                                response.body == null
                            var keep = false
                            synchronized(lock) {
                                if (streams[id] === stream) {
                                    if (response.code in 300..399) {
                                        streams.remove(id)
                                        emit("http:error", event(id))
                                    } else {
                                        stream.response = response
                                        val responseHeaders = JSObject()
                                        response.headers.toMultimap().forEach { (name, values) ->
                                            responseHeaders.put(name, JSONArray(values))
                                        }
                                        guard.retryAfter?.let { responseHeaders.put("retry-after", JSONArray(listOf(it))) }
                                        emit("http:headers", event(id)
                                            .put("status", response.code)
                                            .put("statusText", response.message)
                                            .put("headers", responseHeaders))
                                        if (noBody) {
                                            streams.remove(id)
                                            emit("http:end", event(id))
                                        } else keep = true
                                    }
                                }
                            }
                            if (!keep) {
                                // Do not drain a rejected redirect or canceled response.
                                if (!noBody) call.cancel()
                                runCatching { response.close() }
                            }
                        }
                    })
                } catch (e: Exception) {
                    streams.remove(id)
                    stream.call.cancel()
                    throw e
                }
            }
            call.resolve()
        } catch (e: Exception) {
            Log.w(TAG, "HTTP open failed: ${e.javaClass.simpleName}")
            call.reject("HTTP request could not be opened", "E_HTTP")
        }
    }

    fun httpPull(call: PluginCall) {
        val id = call.getString("id") ?: run {
            call.reject("Invalid HTTP stream", "E_HTTP")
            return
        }
        synchronized(lock) {
            val stream = streams[id]
            val response = stream?.response
            if (stream == null || response == null || stream.reading || destroyed) {
                Log.w(TAG, "HTTP pull rejected")
                call.reject("HTTP stream is not readable", "E_HTTP")
                return
            }
            stream.reading = true
            readers.execute {
                try {
                    val bytes = ByteArray(16 * 1024)
                    val count = requireNotNull(response.body).byteStream().read(bytes)
                    synchronized(lock) {
                        if (streams[id] === stream) {
                            stream.reading = false
                            if (count == -1) {
                                streams.remove(id)
                                emit("http:end", event(id))
                            } else {
                                emit("http:chunk", event(id).put("data",
                                    Base64.encodeToString(bytes, 0, count, Base64.NO_WRAP)))
                            }
                        }
                    }
                    if (count == -1) runCatching { response.close() }
                    call.resolve()
                } catch (e: Exception) {
                    if (!stream.call.isCanceled()) Log.w(TAG, "HTTP body read failed: ${e.javaClass.simpleName}")
                    fail(stream)
                    call.reject("HTTP stream read failed", "E_HTTP")
                }
            }
        }
    }

    fun httpAbort(call: PluginCall) {
        val id = call.getString("id") ?: run {
            call.reject("Invalid HTTP stream", "E_HTTP")
            return
        }
        val stream = synchronized(lock) {
            streams.remove(id)?.also {
                it.call.cancel()
                emit("http:error", event(id))
            }
        }
        stream?.response?.let { runCatching { it.close() } }
        call.resolve()
    }

    private fun fail(stream: Stream) {
        val response = synchronized(lock) {
            if (streams[stream.id] !== stream) return
            streams.remove(stream.id)
            stream.call.cancel()
            emit("http:error", event(stream.id))
            stream.response
        }
        response?.let { runCatching { it.close() } }
    }

    private fun event(id: String) = JSObject().put("id", id)

    fun destroy() {
        val active = synchronized(lock) {
            destroyed = true
            streams.values.toList().also { streams.clear() }
        }
        active.forEach { it.call.cancel() }
        active.forEach { stream -> stream.response?.let { runCatching { it.close() } } }
        readers.shutdown()
        client.dispatcher.cancelAll()
        client.connectionPool.evictAll()
    }
}
