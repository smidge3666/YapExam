package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.os.Looper
import androidx.browser.customtabs.CustomTabsIntent
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONArray
import java.io.ByteArrayOutputStream
import java.io.InputStream
import java.net.BindException
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.ServerSocket
import java.net.Socket
import okhttp3.HttpUrl.Companion.toHttpUrl
import java.util.UUID
import java.util.concurrent.Executors

/** The browser callback listener is IPv4 loopback only and owns every accepted socket. */
class OAuthLoopbackBridge(
    private val context: Context,
    private val emit: (String, JSObject) -> Unit,
    private val launchBrowser: (Context, Uri) -> Unit = { owner, url ->
        val tabs = CustomTabsIntent.Builder().build()
        if (owner !is Activity) tabs.intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        tabs.launchUrl(owner, url)
    },
    private val foregroundApp: (Context) -> Unit = { owner ->
        val activity = owner as? Activity
        if (activity != null && !activity.isFinishing && !activity.isDestroyed) {
            // Return to the existing singleTask activity. Never forward the
            // OAuth callback URL or credentials through an Intent.
            activity.startActivity(Intent(activity, activity.javaClass)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
        }
    }
) {
    private class Pending(val socket: Socket, val method: String, val event: JSObject) {
        var dispatched = false
    }
    private data class BrowserCallback(val listenerId: String, val path: String, val state: String)
    private class Listener(val id: String, val server: ServerSocket) {
        var closed = false
        val clients = mutableSetOf<Socket>()
        val pending = mutableMapOf<String, Pending>()
    }

    private val lock = Any()
    private val listeners = mutableMapOf<String, Listener>()
    private val workers = Executors.newCachedThreadPool()
    private var destroyed = false
    private var resumed = false
    private var browserCallback: BrowserCallback? = null
    private val token = Regex("[!#$%&'*+.^_" + "\u0060" + "|~0-9A-Za-z-]+")

    fun loopbackListen(call: PluginCall) {
        var socket: ServerSocket? = null
        try {
            val id = requireNotNull(call.getString("id"))
            val port = requireNotNull(call.getInt("port"))
            val host = requireNotNull(call.getString("host"))
            require(port in listOf(0, 1455, 1456, 53692) && (host == "127.0.0.1" || host == "localhost"))
            synchronized(lock) {
                check(!destroyed && !listeners.containsKey(id))
                val server = ServerSocket()
                socket = server
                server.reuseAddress = true
                server.bind(InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 8)
                val listener = Listener(id, server)
                listeners[id] = listener
                workers.execute { accept(listener) }
                call.resolve(JSObject().put("port", server.localPort))
            }
        } catch (e: Exception) {
            runCatching { socket?.close() }
            call.reject("Loopback listener could not be opened",
                if (e is BindException) "EADDRINUSE" else "EACCES")
        }
    }

    private fun accept(listener: Listener) {
        try {
            while (true) {
                val client = listener.server.accept()
                synchronized(lock) {
                    if (listener.closed || destroyed || listener.clients.size >= 16) {
                        runCatching { client.close() }
                    } else {
                        listener.clients.add(client)
                        workers.execute { readRequest(listener, client) }
                    }
                }
            }
        } catch (_: Exception) {
            close(listener)
        }
    }

    private fun readRequest(listener: Listener, client: Socket) {
        var dispatched = false
        try {
            client.soTimeout = 15_000
            val input = client.getInputStream().buffered()
            val request = readLine(input, 16 * 1024) ?: return
            val parts = request.split(' ')
            require(parts.size == 3 && token.matches(parts[0]))
            val target = parts[1]
            require(target.startsWith("/") && target.all { it.code in 33..126 })
            require(parts[2] == "HTTP/1.1" || parts[2] == "HTTP/1.0")
            // Consume the complete bounded header block before writing a response.
            var remaining = 32 * 1024
            while (true) {
                val line = readLine(input, remaining) ?: return
                remaining -= line.length + 2
                require(remaining >= 0)
                if (line.isEmpty()) break
            }
            val requestId = UUID.randomUUID().toString()
            synchronized(lock) {
                if (!listener.closed && listener.clients.contains(client)) {
                    val pending = Pending(client, parts[0], JSObject()
                        .put("id", listener.id)
                        .put("requestId", requestId)
                        .put("method", parts[0])
                        .put("url", target))
                    listener.pending[requestId] = pending
                    if (matchesBrowserCallback(listener, parts[0], target)) {
                        // Wake the existing app task before asking the WebView to
                        // exchange the code. Pi still validates the callback.
                        browserCallback = null
                        returnToApp(listener)
                    }
                    if (resumed) dispatch(pending)
                    dispatched = true
                }
            }
        } catch (_: Exception) {
            // Invalid or incomplete browser request: never expose raw request data.
        } finally {
            if (!dispatched) forget(listener, client)
        }
    }

    private fun dispatch(pending: Pending) {
        if (pending.dispatched) return
        pending.dispatched = true
        emit("loopback:request", pending.event)
    }

    fun setResumed(value: Boolean) {
        synchronized(lock) {
            if (destroyed) return
            resumed = value
            if (value) listeners.values.forEach { listener ->
                listener.pending.values.forEach(::dispatch)
            }
        }
    }

    private fun matchesBrowserCallback(listener: Listener, method: String, target: String): Boolean {
        val expected = browserCallback ?: return false
        if (expected.listenerId != listener.id || method != "GET") return false
        val url = runCatching { ("http://127.0.0.1" + target).toHttpUrl() }.getOrNull() ?: return false
        return url.encodedPath == expected.path && url.queryParameter("state") == expected.state &&
            (!url.queryParameter("code").isNullOrEmpty() || !url.queryParameter("error").isNullOrEmpty())
    }

    private fun returnToApp(listener: Listener) {
        Handler(Looper.getMainLooper()).post {
            if (synchronized(lock) { destroyed || listener.closed }) return@post
            runCatching { foregroundApp(context) }
        }
    }

    private fun readLine(input: InputStream, limit: Int): String? {
        val bytes = ByteArrayOutputStream()
        while (true) {
            val next = input.read()
            if (next == -1) return null
            if (next == '\r'.code) {
                require(input.read() == '\n'.code)
                return bytes.toString(Charsets.ISO_8859_1.name())
            }
            require(next != '\n'.code && bytes.size() < limit)
            bytes.write(next)
        }
    }

    fun loopbackRespond(call: PluginCall) {
        try {
            val id = requireNotNull(call.getString("id"))
            val requestId = requireNotNull(call.getString("requestId"))
            val status = requireNotNull(call.getInt("status"))
            require(status in 200..599)
            val body = requireNotNull(call.getString("body")).toByteArray(Charsets.UTF_8)
            require(body.size <= 256 * 1024)
            val headers = requireNotNull(call.getObject("headers"))
            val headerText = StringBuilder("HTTP/1.1 ").append(status).append(' ')
                .append(reason(status)).append("\r\n")
            for (name in headers.keys()) {
                require(token.matches(name))
                if (name.equals("Connection", true) || name.equals("Content-Length", true) ||
                    name.equals("Transfer-Encoding", true)) continue
                val raw = headers.get(name)
                val values = when (raw) {
                    is String -> listOf(raw)
                    is JSONArray -> (0 until raw.length()).map { raw.get(it) as String }
                    else -> throw IllegalArgumentException()
                }
                values.forEach { value ->
                    require(value.all { it == '\t' || it.code in 32..126 || it.code in 128..255 })
                    headerText.append(name).append(": ").append(value).append("\r\n")
                }
            }
            require(headerText.length <= 32 * 1024)
            synchronized(lock) {
                val listener = listeners[id]
                val pending = listener?.pending?.remove(requestId)
                if (listener == null || pending == null) {
                    call.reject("Loopback connection is closed", "ECONNRESET")
                    return
                }
                workers.execute {
                    try {
                        val omitBody = pending.method == "HEAD" || status == 204 || status == 304
                        val length = if (status == 204 || status == 304) 0 else body.size
                        headerText.append("Content-Length: ").append(length)
                            .append("\r\nConnection: close\r\n\r\n")
                        val output = pending.socket.getOutputStream()
                        output.write(headerText.toString().toByteArray(Charsets.ISO_8859_1))
                        if (!omitBody) output.write(body)
                        output.flush()
                        // Close before acknowledging: the caller may immediately close the server.
                        forget(listener, pending.socket)
                        call.resolve()
                    } catch (_: Exception) {
                        forget(listener, pending.socket)
                        call.reject("Loopback response could not be sent", "ECONNRESET")
                    }
                }
            }
        } catch (_: Exception) {
            call.reject("Invalid loopback response", "EINVAL")
        }
    }

    private fun reason(status: Int) = when (status) {
        200 -> "OK"
        204 -> "No Content"
        302 -> "Found"
        400 -> "Bad Request"
        403 -> "Forbidden"
        404 -> "Not Found"
        409 -> "Conflict"
        500 -> "Internal Server Error"
        502 -> "Bad Gateway"
        else -> "Response"
    }

    private fun forget(listener: Listener, socket: Socket) {
        synchronized(lock) {
            listener.clients.remove(socket)
            listener.pending.entries.removeAll { it.value.socket === socket }
        }
        runCatching { socket.close() }
    }

    private fun dropClients(listener: Listener) {
        val clients = synchronized(lock) {
            listener.pending.clear()
            listener.clients.toList().also { listener.clients.clear() }
        }
        clients.forEach { runCatching { it.close() } }
    }

    private fun close(listener: Listener) {
        synchronized(lock) {
            listener.closed = true
            if (browserCallback?.listenerId == listener.id) browserCallback = null
            if (listeners[listener.id] === listener) listeners.remove(listener.id)
            runCatching { listener.server.close() }
        }
        dropClients(listener)
    }

    fun loopbackCloseAllConnections(call: PluginCall) {
        val listener = synchronized(lock) { listeners[call.getString("id")] }
        listener?.let { dropClients(it) }
        call.resolve()
    }

    fun loopbackClose(call: PluginCall) {
        val listener = synchronized(lock) { listeners[call.getString("id")] }
        listener?.let { close(it) }
        call.resolve()
    }

    fun openExternalUrl(call: PluginCall) {
        val expected = runCatching {
            val authorization = requireNotNull(call.getString("url")).toHttpUrl()
            val redirect = authorization.queryParameter("redirect_uri")?.toHttpUrl()
            val state = authorization.queryParameter("state")
            if (redirect == null || redirect.scheme != "http" || redirect.host !in listOf("127.0.0.1", "localhost") ||
                !redirect.username.isEmpty() || !redirect.password.isEmpty() || state.isNullOrEmpty()) null
            else synchronized(lock) {
                listeners.values.singleOrNull { it.server.localPort == redirect.port }?.let {
                    BrowserCallback(it.id, redirect.encodedPath, state)
                }
            }
        }.getOrNull()
        val parsed = try {
            val httpUrl = requireNotNull(call.getString("url")).toHttpUrl()
            require(httpUrl.isHttps && httpUrl.host.isNotEmpty() && httpUrl.username.isEmpty() && httpUrl.password.isEmpty())
            Uri.parse(httpUrl.toString()).also {
                require(it.scheme == "https" && !it.host.isNullOrEmpty() && it.userInfo.isNullOrEmpty())
            }
        } catch (_: Exception) {
            call.reject("Unsupported external URL", "EACCES")
            return
        }
        Handler(Looper.getMainLooper()).post {
            try {
                synchronized(lock) {
                    check(!destroyed)
                    browserCallback = expected?.takeIf { listeners.containsKey(it.listenerId) }
                }
                launchBrowser(context, parsed)
                call.resolve()
            } catch (_: Exception) {
                synchronized(lock) { if (browserCallback == expected) browserCallback = null }
                call.reject("External browser could not be opened", "E_BROWSER")
            }
        }
    }

    fun destroy() {
        val active = synchronized(lock) {
            destroyed = true
            browserCallback = null
            listeners.values.toList()
        }
        active.forEach { close(it) }
        workers.shutdown()
    }
}
