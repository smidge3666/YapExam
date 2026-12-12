package com.yapexam.app.nativebridge

import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import okhttp3.ConnectionPool
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import okio.ByteString
import okio.ByteString.Companion.toByteString
import java.io.IOException
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** An admitted socket remains owned until OkHttp confirms its terminal callback. */
class SpeechSocketBridge(private val emit: (String, JSObject) -> Unit) {
    private class DispatchGuard {
        val dispatched = AtomicBoolean(false)
    }

    private class Session(val id: String, val client: OkHttpClient) {
        lateinit var socket: WebSocket
        var opened = false
        var closing = false
        var cancelled = false
        var released = false
        val termination = mutableListOf<PluginCall>()
    }

    private val lock = Any()
    private val sessions = mutableMapOf<String, Session>()
    private val workers = Executors.newCachedThreadPool()
    private var destroyed = false
    private val client = OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        // Keep the same one-dispatch policy as HTTP. OkHttp 4.12's
        // RealCall skips network interceptors for WebSocket upgrades, so this
        // alone does not establish a no-replay guarantee for newWebSocket.
        .addNetworkInterceptor { chain ->
            val guard = checkNotNull(chain.request().tag(DispatchGuard::class.java))
            if (!guard.dispatched.compareAndSet(false, true)) throw IOException("Speech upgrade replay denied")
            val response = chain.proceed(chain.request())
            val retryAfter = response.header("Retry-After")
            if (response.code == 503 && retryAfter != null && retryAfter.matches(Regex("0+"))) {
                response.newBuilder().removeHeader("Retry-After").build()
            } else response
        }
        .build()

    fun speechOpen(call: PluginCall) {
        try {
            val id = requireNotNull(call.getString("id"))
            val url = requireNotNull(call.getString("url"))
            require(url.startsWith("wss://"))
            val httpUrl = ("https://" + url.removePrefix("wss://")).toHttpUrl()
            require(httpUrl.isHttps && httpUrl.host.isNotEmpty() && httpUrl.username.isEmpty() && httpUrl.password.isEmpty())
            val request = Request.Builder().url(httpUrl).tag(DispatchGuard::class.java, DispatchGuard())
            val headers = requireNotNull(call.getObject("headers"))
            for (name in headers.keys()) request.header(name, headers.get(name) as String)
            // A failed HTTP upgrade must not leave an idle pooled connection.
            val socketClient = client.newBuilder()
                .connectionPool(ConnectionPool(0, 1, TimeUnit.SECONDS))
                .build()
            val session = Session(id, socketClient)
            synchronized(lock) {
                check(!destroyed && !sessions.containsKey(id))
                sessions[id] = session
                try {
                    session.socket = socketClient.newWebSocket(request.build(), listener(session))
                } catch (e: Exception) {
                    sessions.remove(id)
                    socketClient.connectionPool.evictAll()
                    throw e
                }
            }
            call.resolve()
        } catch (_: Exception) {
            call.reject("Speech socket could not be opened", "E_SPEECH")
        }
    }

    private fun listener(session: Session) = object : WebSocketListener() {
        override fun onOpen(webSocket: WebSocket, response: Response) {
            synchronized(lock) {
                if (session.released || session.closing) {
                    webSocket.cancel()
                    return
                }
                session.opened = true
                emit("speech:open", event(session).put("status", response.code))
            }
        }

        override fun onMessage(webSocket: WebSocket, text: String) {
            synchronized(lock) {
                if (!session.released && !session.cancelled) {
                    emit("speech:message", event(session).put("text", text))
                }
            }
        }

        override fun onMessage(webSocket: WebSocket, bytes: ByteString) {
            synchronized(lock) {
                if (!session.released && !session.cancelled) {
                    emit("speech:message", event(session).put("data", bytes.base64()))
                }
            }
        }

        override fun onClosing(webSocket: WebSocket, code: Int, reason: String) {
            synchronized(lock) {
                if (!session.released) {
                    session.closing = true
                    // A peer-initiated close also needs a close frame in return.
                    webSocket.close(1000, null)
                }
            }
        }

        override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
            release(session, webSocket, code, false, null)
        }

        override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
            val status = response?.code
            runCatching { response?.close() }
            release(session, webSocket, 1006, true, status)
        }
    }

    private fun release(session: Session, socket: WebSocket, code: Int, error: Boolean, status: Int?) {
        synchronized(lock) {
            if (session.released) return
            // On a terminal callback OkHttp will never reconnect. Cancel the
            // underlying call as well, so the socket is closed even if its
            // internal stream-close finally block has yet to run.
            socket.cancel()
            session.client.connectionPool.evictAll()
            session.released = true
            sessions.remove(session.id)
            if (!destroyed) {
                if (error && !session.cancelled) {
                    val fault = event(session)
                    status?.let { fault.put("status", it) }
                    emit("speech:error", fault)
                }
                emit("speech:close", event(session).put("code", code))
            }
            session.termination.forEach { it.resolve() }
            session.termination.clear()
        }
    }

    fun speechSend(call: PluginCall) {
        try {
            val id = requireNotNull(call.getString("id"))
            val text = call.getString("text")
            val binary = call.getString("data")
            require((text != null) != (binary != null))
            val bytes = binary?.let { Base64.decode(it, Base64.DEFAULT).toByteString() }
            synchronized(lock) {
                val session = sessions[id]
                if (destroyed || session == null || !session.opened || session.closing || session.released) {
                    call.reject("Speech socket is not open", "E_SPEECH")
                    return
                }
                val accepted = if (text != null) session.socket.send(text) else session.socket.send(requireNotNull(bytes))
                if (!accepted) {
                    call.reject("Speech frame could not be queued", "E_SPEECH")
                    return
                }
                workers.execute {
                    // OkHttp decrements queueSize only after writing each frame.
                    // The TS socket serializes sends; do not acknowledge while
                    // the frame is still buffered in the native writer.
                    try {
                        while (session.socket.queueSize() != 0L) {
                            check(synchronized(lock) { !session.released && !session.cancelled && !destroyed })
                            Thread.sleep(5)
                        }
                        synchronized(lock) {
                            check(!session.released && !session.cancelled && !destroyed)
                            call.resolve()
                        }
                    } catch (_: Exception) {
                        call.reject("Speech frame was not sent", "E_SPEECH")
                    }
                }
            }
        } catch (_: Exception) {
            call.reject("Invalid speech frame", "E_SPEECH")
        }
    }

    fun speechClose(call: PluginCall) {
        synchronized(lock) {
            val session = sessions[call.getString("id")]
            if (session != null && !session.closing) {
                session.closing = true
                if (!session.opened) {
                    session.cancelled = true
                    session.socket.cancel()
                } else if (!session.socket.close(1000, null)) {
                    session.cancelled = true
                    session.socket.cancel()
                }
            }
        }
        call.resolve()
    }

    fun speechTerminate(call: PluginCall) {
        synchronized(lock) {
            val session = sessions[call.getString("id")]
            if (session == null || session.released) {
                call.resolve()
                return
            }
            // Even for a pending HTTP upgrade, do not resolve on cancel alone.
            // A terminal callback proves the canceled attempt has settled.
            session.termination.add(call)
            session.closing = true
            session.cancelled = true
            session.socket.cancel()
        }
    }

    private fun event(session: Session) = JSObject().put("id", session.id)

    fun destroy() {
        synchronized(lock) {
            destroyed = true
            sessions.values.forEach {
                it.closing = true
                it.cancelled = true
                it.socket.cancel()
            }
        }
        workers.shutdown()
        client.dispatcher.cancelAll()
    }
}
