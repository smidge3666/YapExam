package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.ResultReceiver
import android.os.Handler
import android.os.Looper
import android.util.Log
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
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
import okhttp3.HttpUrl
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
    },
    private val graceMillis: Long = 1_250,
    private val scheduleGrace: (Long, () -> Unit) -> Unit = { delay, action ->
        check(Handler(Looper.getMainLooper()).postDelayed({ action() }, delay))
    }
) {
    private companion object {
        const val TAG = "YapExamOAuth"
    }

    // The package is the installed application ID, including a disposable debug
    // suffix when running instrumentation. No callback input enters the link.
    private val returnIntent = "intent://oauth-return#Intent;scheme=yapexam;package=${context.packageName};end"
    private val returnLink = """<p style="margin-top:24px"><a rel="noreferrer" href="$returnIntent" style="display:inline-block;padding:12px 24px;border:1px solid currentColor;border-radius:24px;color:inherit">Return to YapExam</a></p><script>try{location.replace("$returnIntent");}catch(_){}</script>"""

    private class Pending(val socket: Socket, val method: String, val event: JSObject) {
        var dispatched = false
        var matchingCallback = false
    }
    private data class BrowserCallback(val listenerId: String, val path: String, val state: String)
    private class Automatic(val expected: BrowserCallback, val call: PluginCall) {
        var claimed = false
        var launched = false
        val timer = Handler(Looper.getMainLooper())
    }
    private class Listener(val id: String, val server: ServerSocket) {
        var closed = false
        var automatic: Automatic? = null
        val clients = mutableSetOf<Socket>()
        val pending = mutableMapOf<String, Pending>()
    }

    private val lock = Any()
    private val listeners = mutableMapOf<String, Listener>()
    private val workers = Executors.newCachedThreadPool()
    private var destroyed = false
    private var resumed = (context as? LifecycleOwner)?.lifecycle?.currentState
        ?.isAtLeast(Lifecycle.State.RESUMED) == true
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
        var admitted = false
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
            val automatic = synchronized(lock) { listener.automatic }
            if (automatic != null) {
                handleAutomatic(listener, automatic, client, parts[0], target)
                return
            }
            val requestId = UUID.randomUUID().toString()
            val pending = Pending(client, parts[0], JSObject()
                .put("id", listener.id)
                .put("requestId", requestId)
                .put("method", parts[0])
                .put("url", target))
            var matchingCallback = false
            var dispatchNow = false
            synchronized(lock) {
                if (!destroyed && !listener.closed && listener.clients.contains(client)) {
                    listener.pending[requestId] = pending
                    admitted = true
                    if (matchesBrowserCallback(listener, parts[0], target)) {
                        // Wake the existing app task before asking the WebView to
                        // exchange the code. Pi still validates the callback.
                        browserCallback = null
                        matchingCallback = true
                        pending.matchingCallback = true
                    }
                    if (resumed) dispatchNow = markDispatched(pending)
                }
            }
            if (!admitted) return
            Log.d(TAG, "Loopback request admitted: paused=${!dispatchNow}, matchingCallback=$matchingCallback")
            if (matchingCallback && !dispatchNow) returnToApp(listener)
            if (dispatchNow) {
                dispatch(listener, pending)
            } else {
                // Background activity launches may be silently blocked. Do not
                // leave the browser waiting indefinitely for an activity resume.
                scheduleGrace(graceMillis) {
                    val claimed = synchronized(lock) {
                        !destroyed && !listener.closed &&
                            listener.pending[requestId] === pending && markDispatched(pending)
                    }
                    if (claimed) {
                        Log.d(TAG, "Loopback grace dispatch: 1")
                        dispatch(listener, pending)
                    }
                }
            }
        } catch (_: Exception) {
            // Invalid or incomplete browser request: never expose raw request data.
            if (admitted) {
                Log.w(TAG, "Loopback dispatch scheduling failed")
                forget(listener, client)
            }
        } finally {
            if (!admitted) forget(listener, client)
        }
    }

    // Called only while holding lock. Delivery must occur after releasing it.
    private fun markDispatched(pending: Pending): Boolean {
        if (pending.dispatched) return false
        pending.dispatched = true
        return true
    }

    private fun dispatch(listener: Listener, pending: Pending) {
        if (synchronized(lock) { destroyed || listener.closed || !listener.clients.contains(pending.socket) }) return
        try {
            emit("loopback:request", pending.event)
        } catch (_: Exception) {
            Log.w(TAG, "Loopback event delivery failed")
            forget(listener, pending.socket)
        }
    }

    fun setResumed(value: Boolean) {
        val ready = synchronized(lock) {
            if (destroyed) return
            resumed = value
            if (value) listeners.values.filter { !it.closed }.flatMap { listener ->
                listener.pending.values.filter(::markDispatched).map { listener to it }
            } else emptyList()
        }
        if (value) synchronized(lock) {
            for (listener in listeners.values) {
                val attempt = listener.automatic ?: continue
                if (attempt.launched && !attempt.claimed) {
                    // Chrome can resume us just before the socket worker claims
                    // the callback. Give that race a bounded grace period.
                    attempt.timer.postDelayed({
                        if (synchronized(lock) { resumed }) failAutomatic(listener, attempt, "E_CANCELLED")
                    }, graceMillis)
                }
            }
        }
        if (value) Log.d(TAG, "Loopback resume dispatch: ${ready.size}")
        ready.forEach { (listener, pending) -> dispatch(listener, pending) }
    }

    private fun matchesBrowserCallback(listener: Listener, method: String, target: String): Boolean {
        val expected = browserCallback ?: return false
        if (expected.listenerId != listener.id || method != "GET") return false
        if (target.substringBefore('?') != expected.path || target.contains('#')) return false
        val url = runCatching { ("http://127.0.0.1" + target).toHttpUrl() }.getOrNull() ?: return false
        val codes = url.queryParameterValues("code")
        val errors = url.queryParameterValues("error")
        return url.encodedPath == expected.path && url.queryParameterValues("state") == listOf(expected.state) &&
            ((codes.size == 1 && !codes.single().isNullOrEmpty() && errors.isEmpty()) ||
                (errors.size == 1 && !errors.single().isNullOrEmpty() && codes.isEmpty()))
    }

    private fun serviceIntent() = Intent(context, OAuthCallbackService::class.java)

    // Called on the main thread. Arm the listener and confirm foreground
    // promotion before launching Chrome, while we still have a visible Activity.
    private fun startAutomatic(authorization: HttpUrl, parsed: Uri, call: PluginCall) {
        val (listener, attempt) = synchronized(lock) {
            val expected = requireNotNull(browserCallbackFor(authorization))
            val listener = requireNotNull(listeners[expected.listenerId])
            check(!destroyed && resumed && listener.automatic == null)
            val attempt = Automatic(expected, call)
            listener.automatic = attempt
            listener to attempt
        }
        attempt.timer.postDelayed({ failAutomatic(listener, attempt, "E_TIMEOUT") }, 150_000)
        val receiver = object : ResultReceiver(attempt.timer) {
            override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                try {
                    synchronized(lock) {
                        if (destroyed || listener.closed || attempt.claimed) return
                        check(resultCode == 1 && resumed)
                        attempt.launched = true
                    }
                    launchBrowser(context, parsed)
                } catch (_: Exception) {
                    failAutomatic(listener, attempt, "E_BROWSER")
                }
            }
        }
        try {
            checkNotNull(context.startForegroundService(serviceIntent().putExtra("ready", receiver)))
        } catch (_: Exception) {
            failAutomatic(listener, attempt, "E_BROWSER")
        }
    }

    private fun failAutomatic(listener: Listener, attempt: Automatic, code: String) {
        synchronized(lock) {
            if (listener.closed || attempt.claimed) return
            attempt.claimed = true
        }
        close(listener)
        attempt.call.reject("Browser authorization ended", code)
    }

    private fun handleAutomatic(listener: Listener, attempt: Automatic, client: Socket, method: String, target: String) {
        val expected = attempt.expected
        val url = runCatching { ("http://127.0.0.1" + target).toHttpUrl() }.getOrNull()
        val matches = method == "GET" && target.substringBefore('?') == expected.path && '#' !in target &&
            url?.encodedPath == expected.path && url.queryParameterValues("state") == listOf(expected.state)
        val claimed = synchronized(lock) {
            if (matches && !destroyed && !listener.closed && attempt.launched && !attempt.claimed) {
                attempt.claimed = true
                true
            } else false
        }
        // Never pass stale, ambiguous, or unsolicited requests to Pi. A bad
        // result bearing the correct state is terminal, including a denial.
        val valid = claimed && url != null && url.queryParameterValues("error").isEmpty() &&
            !url.queryParameterValues("code").singleOrNull().isNullOrBlank() &&
            !url.queryParameterValues("client_id").singleOrNull().isNullOrBlank()
        val message = if (valid) "Finishing sign-in in YapExam." else "Sign-in was not completed."
        val body = ("<!doctype html><meta name=viewport content='width=device-width'><main>" +
            message + (if (claimed) returnLink else "") + "</main>").toByteArray()
        val status = if (valid) "200 OK" else "400 Bad Request"
        // Chrome must never wait for JavaScript in a hidden WebView. Even a
        // disconnected browser does not invalidate an already received code.
        runCatching {
            client.getOutputStream().apply {
                write(("HTTP/1.1 $status\r\nContent-Type: text/html; charset=utf-8\r\n" +
                    "Cache-Control: no-store\r\nReferrer-Policy: no-referrer\r\n" +
                    "Connection: close\r\nContent-Length: ${body.size}\r\n\r\n").toByteArray())
                write(body)
                flush()
            }
        }
        if (!claimed) return
        attempt.timer.removeCallbacksAndMessages(null)
        returnToApp(listener)
        if (valid) {
            try {
                emit("loopback:request", JSObject().put("id", listener.id).put("requestId", UUID.randomUUID().toString())
                    .put("method", method).put("url", target).put("answered", true))
                attempt.call.resolve()
                return
            } catch (_: Exception) { /* Report only a fixed failure below. */ }
        }
        attempt.call.reject("Browser authorization failed", "E_CALLBACK")
    }

    private fun returnToApp(listener: Listener) {
        Handler(Looper.getMainLooper()).post {
            if (synchronized(lock) { destroyed || listener.closed }) return@post
            Log.d(TAG, "Loopback foreground requested")
            try {
                foregroundApp(context)
            } catch (_: Exception) {
                Log.w(TAG, "Loopback foreground failed")
            }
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
            val bodyText = requireNotNull(call.getString("body"))
            val body = bodyText.toByteArray(Charsets.UTF_8)
            require(body.size <= 256 * 1024)
            val headers = requireNotNull(call.getObject("headers"))
            val headerText = StringBuilder("HTTP/1.1 ").append(status).append(' ')
                .append(reason(status)).append("\r\n")
            var html = false
            var contentTypeFields = 0
            var encoded = false
            var redirected = false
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
                if (name.equals("Content-Type", true)) {
                    contentTypeFields++
                    html = values.size == 1 && values.single().substringBefore(';').trim().equals("text/html", true)
                }
                if (name.equals("Content-Encoding", true)) encoded = true
                if (name.equals("Location", true)) redirected = true
                // Never let the browser forward the callback URL as a referrer.
                if (name.equals("Referrer-Policy", true) || name.equals("Cache-Control", true)) continue
                values.forEach { value ->
                    require(value.all { it == '\t' || it.code in 32..126 || it.code in 128..255 })
                    headerText.append(name).append(": ").append(value).append("\r\n")
                }
            }
            headerText.append("Referrer-Policy: no-referrer\r\nCache-Control: no-store\r\n")
            require(headerText.length <= 32 * 1024)
            synchronized(lock) {
                val listener = listeners[id]
                val pending = listener?.pending?.remove(requestId)
                if (listener == null || pending == null) {
                    Log.w(TAG, "Loopback response rejected: ECONNRESET")
                    call.reject("Loopback connection is closed", "ECONNRESET")
                    return
                }
                workers.execute {
                    try {
                        val responseBody = if (pending.matchingCallback && contentTypeFields == 1 && html && !encoded && !redirected &&
                            (status == 200 || status in 400..599)) {
                            val insertion = bodyText.lastIndexOf("</main>", ignoreCase = true).takeIf { it >= 0 }
                                ?: bodyText.lastIndexOf("</body>", ignoreCase = true).takeIf { it >= 0 }
                                ?: bodyText.length
                            (bodyText.substring(0, insertion) + returnLink + bodyText.substring(insertion))
                                .toByteArray(Charsets.UTF_8).takeIf { it.size <= 256 * 1024 } ?: body
                        } else body
                        val omitBody = pending.method == "HEAD" || status == 204 || status == 304
                        val length = if (status == 204 || status == 304) 0 else responseBody.size
                        headerText.append("Content-Length: ").append(length)
                            .append("\r\nConnection: close\r\n\r\n")
                        val output = pending.socket.getOutputStream()
                        output.write(headerText.toString().toByteArray(Charsets.ISO_8859_1))
                        if (!omitBody) output.write(responseBody)
                        output.flush()
                        // Close before acknowledging: the caller may immediately close the server.
                        forget(listener, pending.socket)
                        Log.d(TAG, "Loopback response sent: $status")
                        call.resolve()
                    } catch (_: Exception) {
                        forget(listener, pending.socket)
                        Log.w(TAG, "Loopback response failed: ECONNRESET")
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
            if (listener.closed) return
            listener.closed = true
            listener.automatic?.let { attempt ->
                attempt.timer.removeCallbacksAndMessages(null)
                runCatching { context.stopService(serviceIntent()) }
                if (!attempt.claimed) attempt.call.reject("Browser authorization ended", "E_CANCELLED")
            }
            if (listeners[listener.id] === listener) {
                if (browserCallback?.listenerId == listener.id) browserCallback = null
                listeners.remove(listener.id)
            }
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

    // Called only after HTTPS validation, while holding lock.
    private fun browserCallbackFor(authorization: HttpUrl): BrowserCallback? {
        val redirect = runCatching { authorization.queryParameterValues("redirect_uri").singleOrNull()?.toHttpUrl() }.getOrNull()
        val state = authorization.queryParameterValues("state").singleOrNull()
        if (redirect == null || redirect.scheme != "http" || redirect.host !in listOf("127.0.0.1", "localhost") ||
            redirect.username.isNotEmpty() || redirect.password.isNotEmpty() || redirect.query != null ||
            redirect.fragment != null || state.isNullOrEmpty()) return null
        return listeners.values.singleOrNull { !it.closed && it.server.localPort == redirect.port }?.let {
            BrowserCallback(it.id, redirect.encodedPath, state)
        }
    }

    fun openExternalUrl(call: PluginCall) {
        val (authorization, parsed) = try {
            val httpUrl = requireNotNull(call.getString("url")).toHttpUrl()
            require(httpUrl.isHttps && httpUrl.host.isNotEmpty() && httpUrl.username.isEmpty() && httpUrl.password.isEmpty())
            val uri = Uri.parse(httpUrl.toString()).also {
                require(it.scheme == "https" && !it.host.isNullOrEmpty() && it.userInfo.isNullOrEmpty())
            }
            httpUrl to uri
        } catch (_: Exception) {
            call.reject("Unsupported external URL", "EACCES")
            return
        }
        Handler(Looper.getMainLooper()).post {
            var expected: BrowserCallback? = null
            try {
                if (authorization.host == "auth.openai.com" && authorization.encodedPath == "/api/accounts/authorize") {
                    startAutomatic(authorization, parsed, call)
                    return@post
                }
                synchronized(lock) {
                    check(!destroyed)
                    expected = browserCallbackFor(authorization)
                    if (expected != null) browserCallback = expected
                }
                launchBrowser(context, parsed)
                call.resolve()
            } catch (_: Exception) {
                synchronized(lock) {
                    if (expected != null && browserCallback === expected) browserCallback = null
                }
                Log.w(TAG, "External browser launch failed")
                call.reject("External browser could not be opened", "E_BROWSER")
            }
        }
    }

    fun resetDocument() {
        synchronized(lock) { listeners.values.toList() }.forEach { close(it) }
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
