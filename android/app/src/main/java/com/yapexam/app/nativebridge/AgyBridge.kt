package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import android.util.Base64
import android.util.JsonWriter
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleOwner
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.Executors
import java.util.concurrent.ScheduledFuture
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

/** Callback startup and teardown share a monitor. Cancellation must still be
 * visible while launch holds that monitor to verify and prepare the CLI. */
internal open class AgyProcess(val login: Boolean) {
    val stopped = AtomicBoolean()
    @Volatile var process: Process? = null

    fun stop() {
        if (!stopped.getAndSet(true)) process?.destroyForcibly()
    }

    @Synchronized
    fun startCallback(start: () -> Unit): Boolean {
        if (stopped.get()) return false
        start()
        return true
    }

    @Synchronized
    fun finishProcess(completed: Boolean, persist: () -> Unit): Boolean {
        val wasStopped = stopped.getAndSet(true)
        val clean = completed && !wasStopped
        process?.let { child ->
            if (clean && !login) {
                runCatching { child.outputStream.close() }
                child.destroy()
                if (!child.waitFor(200, TimeUnit.MILLISECONDS)) child.destroyForcibly()
            } else if (child.isAlive) {
                child.destroyForcibly()
            }
            check(child.waitFor(5, TimeUnit.SECONDS))
        }
        // Login requires durable credentials. A failed token refresh must not
        // turn a completed model response or discovery into a transport fault.
        if (clean) {
            if (login) persist() else runCatching(persist)
        }
        return clean
    }
}

/** A fixed, APK-owned executable. No shell, caller-supplied paths or argv.
 * Reads, writes and termination must not block Capacitor or each other. */
internal class AgyBridge(private val activity: Activity) {
    @Volatile var resumed = (activity as? LifecycleOwner)?.lifecycle?.currentState
        ?.isAtLeast(Lifecycle.State.RESUMED) == true
    private val binary = File(activity.applicationInfo.nativeLibraryDir, "libagy.so")
    val available get() = binary.isFile && binary.canExecute()
    private val workers = Executors.newFixedThreadPool(18) // eight duplex sessions plus cleanup
    private val timers = Executors.newSingleThreadScheduledExecutor()
    private val operations = ConcurrentHashMap<String, Operation>()
    private val service get() = Intent(activity, AgyCallbackService::class.java)
    private val keys = KeystoreBridge("yapexam_agy_v1")
    private val profile = AgyProfile(File(activity.noBackupFilesDir, "agy.sealed"), keys::seal, keys::unseal)
    private val base = File(activity.noBackupFilesDir, "agy-runs")

    init {
        // Recover abandoned per-process homes after an OS kill.
        base.listFiles()?.forEach { runCatching { removeRun(it) } }
    }

    private inner class Operation(val id: String, login: Boolean) : AgyProcess(login) {
        val reading = AtomicBoolean()
        var deadline: ScheduledFuture<*>? = null
        var revision: Long? = null
        var root: File? = null
        val gemini get() = File(checkNotNull(root), "home/.gemini")
        val work get() = File(checkNotNull(root), "work")
        @Volatile var expired = false
        private val phaseLock = Any()
        private var phase = "initialize"

        @Synchronized
        fun launch(instructions: String) {
            require(instructions.toByteArray().size <= 2 * 1024 * 1024)
            verifyAgy(binary)
            check(!stopped.get())
            base.mkdirs()
            root = Files.createTempDirectory(base.toPath(), "run-").toFile()
            val data = File(gemini, "antigravity-cli").apply { check(mkdirs()) }
            check(work.mkdir())
            val tmp = File(root, "tmp").apply { check(mkdir()) }
            val args = if (login) listOf("login") else {
                revision = profile.restore(gemini)
                val agents = File(work, ".agents/agents").apply { check(mkdirs()) }
                File(agents, "yapexam-role.md").writeText(listOf(
                    "---", "name: yapexam-role", "description: YapExam model request", "mainAgent: true",
                    "subagent: false", "excludeDefaultComponents: true", "tools: []", "mcpServers: []",
                    "commandExecutionPolicy: \"off\"", "---", instructions
                ).joinToString("\n"))
                File(data, "settings.json").writeText(
                    """{"deny":["read_file(*)","write_file(*)","command(*)","unsandboxed(*)","mcp(*)","read_url(*)","execute_url(*)"]}"""
                )
                listOf("acp", "--stdio", "--agent", "yapexam-role", "--sandbox",
                    "--include-default-customizations=false", "--disable-telemetry")
            }
            val builder = ProcessBuilder(listOf(binary.absolutePath) + args).directory(work)
            builder.environment().apply {
                clear()
                put("HOME", checkNotNull(gemini.parent))
                put("TMPDIR", tmp.path)
                put("PATH", "/system/bin")
                put("ANDROID_ROOT", "/system")
                put("ANDROID_DATA", "/data")
                put("NO_COLOR", "1")
                if (login) put("DISPLAY", ":0")
            }
            if (login) builder.redirectErrorStream(true)
            else builder.redirectError(ProcessBuilder.Redirect.to(File("/dev/null")))
            check(!stopped.get())
            process = builder.start()
            // Cancellation can also arrive inside ProcessBuilder.start().
            check(!stopped.get())
        }

        @Synchronized
        fun finish(save: Boolean): Boolean {
            if (operations[id] !== this) return false
            try {
                deadline?.cancel(false)
                return finishProcess(save) {
                    if (login || revision != null) profile.save(gemini, revision)
                }
            } finally {
                if (login) runCatching { activity.stopService(service) }
                try { root?.let(::removeRun) } finally { operations.remove(id, this) }
            }
        }

        // A browser URL never crosses Capacitor. The unmodified CLI receives
        // and validates the OAuth response on its own loopback listener.
        fun signIn(): String {
            val child = checkNotNull(process)
            var opened = false
            val text = StringBuilder()
            child.inputStream.bufferedReader().use { reader ->
                val chunk = CharArray(2048)
                while (true) {
                    val count = reader.read(chunk)
                    if (count < 0) break
                    if (opened || text.length >= 32_768) continue
                    text.append(chunk, 0, count)
                    val url = agyLoginUrl(text.toString()) ?: continue
                    opened = true
                    val receiver = object : ResultReceiver(Handler(Looper.getMainLooper())) {
                        override fun onReceiveResult(resultCode: Int, resultData: Bundle?) {
                            if (stopped.get()) return
                            try {
                                check(resultCode == 1 && resumed && !activity.isFinishing && !activity.isDestroyed)
                                CustomTabsIntent.Builder().build().launchUrl(activity, Uri.parse(url))
                            } catch (_: Exception) { stop() }
                        }
                    }
                    try {
                        val started = startCallback {
                            checkNotNull(activity.startForegroundService(service.putExtra("ready", receiver)))
                        }
                        if (!started) return "login"
                    } catch (_: Exception) {
                        stop()
                        return "login"
                    }
                }
            }
            if (!opened || child.waitFor() != 0 || stopped.get()) return "login"
            return try { if (finish(true)) "connected" else "login" } catch (_: Exception) { "keyring" }
        }

        // Rebuild the four permitted request types instead of passing through
        // arbitrary RPC (especially MCP, permissions or workspace overrides).
        fun send(request: JSONObject) = synchronized(phaseLock) {
            val method = request.getString("method")
            require(method == phase || phase == "select" && method in setOf("session/set_config_option", "session/prompt"))
            val params = request.getJSONObject("params")
            check(!stopped.get())
            // Stream the fields to avoid making more full-size copies of page
            // images. A partial line cannot constitute an admitted ACP request.
            val output = checkNotNull(process).outputStream.bufferedWriter()
            val writer = JsonWriter(output).beginObject().name("jsonrpc").value("2.0")
                .name("id").value(request.getInt("id").toLong()).name("method").value(method)
                .name("params").beginObject()
            when (method) {
                "initialize" -> {
                    writer.name("protocolVersion").value(1L).name("clientCapabilities").beginObject().endObject()
                    phase = "session/new"
                }
                "session/new" -> {
                    writer.name("cwd").value(work.path).name("mcpServers").beginArray().endArray()
                    phase = "select"
                }
                "session/set_config_option" -> {
                    for (key in listOf("sessionId", "configId", "value")) writer.name(key).value(short(params, key))
                    phase = "session/prompt"
                }
                "session/prompt" -> {
                    writer.name("sessionId").value(short(params, "sessionId"))
                    val parts = params.getJSONArray("prompt")
                    require(parts.length() in 1..256)
                    writer.name("prompt").beginArray()
                    var text = 0
                    var media = 0
                    for (i in 0 until parts.length()) {
                        val part = parts.getJSONObject(i)
                        val type = part.getString("type")
                        writer.beginObject().name("type").value(type)
                        if (type == "text") {
                            val value = part.getString("text")
                            text += value.toByteArray().size
                            require(text <= 2 * 1024 * 1024)
                            writer.name("text").value(value)
                        } else {
                            val mime = part.getString("mimeType")
                            require(type == "image" && mime in setOf("image/png", "image/jpeg", "image/webp"))
                            val value = part.getString("data")
                            media += value.length
                            require(value.length <= 27_962_028 && media <= 42 * 1024 * 1024)
                            writer.name("mimeType").value(mime).name("data").value(value)
                        }
                        writer.endObject()
                    }
                    writer.endArray()
                    phase = "done"
                }
                else -> error("Unexpected ACP method")
            }
            writer.endObject().endObject()
            output.write("\n")
            output.flush()
        }

        private fun short(params: JSONObject, name: String) = params.getString(name).also { require(it.length in 1..256) }
    }

    fun start(call: PluginCall, login: Boolean) {
        val id = call.getString("id")
        if (!available || id == null || id.length != 36 || operations.size >= 8 ||
            login && operations.values.any { it.login }) return call.reject("AGY unavailable")
        val op = Operation(id, login)
        if (operations.putIfAbsent(id, op) != null) return call.reject("Duplicate operation")
        op.deadline = timers.schedule({
            op.expired = true
            op.stop()
            workers.execute { runCatching { op.finish(false) } }
        }, if (login) 150L else 190L, TimeUnit.SECONDS)
        workers.execute {
            var outcome = "unavailable"
            try {
                op.launch(if (login) "" else requireNotNull(call.getString("instructions")))
                if (!login) {
                    call.resolve()
                    return@execute
                }
                outcome = op.signIn()
            } catch (_: Exception) {
                op.stop()
                if (!login) call.reject("AGY unavailable")
            }
            runCatching { op.finish(false) }
            if (login) call.resolve(JSObject().put("outcome", if (op.expired) "timeout" else outcome))
        }
    }

    private fun withSession(call: PluginCall, action: (Operation) -> JSObject) {
        val op = operations[call.getString("id").orEmpty()]
        if (op == null || op.login || op.stopped.get()) return call.reject("No active AGY session")
        workers.execute {
            try { call.resolve(action(op)) }
            catch (_: Exception) {
                op.stop()
                call.reject("AGY operation failed")
            }
        }
    }

    fun request(call: PluginCall) = withSession(call) {
        it.send(call.data.getJSONObject("request"))
        JSObject()
    }

    fun read(call: PluginCall) = withSession(call) {
        check(it.reading.compareAndSet(false, true))
        try {
            val bytes = ByteArray(64 * 1024)
            val n = checkNotNull(it.process).inputStream.read(bytes)
            JSObject().put("bytes", Base64.encodeToString(bytes, 0, n.coerceAtLeast(0), Base64.NO_WRAP))
        } finally { it.reading.set(false) }
    }

    fun close(call: PluginCall) {
        val op = operations[call.getString("id").orEmpty()] ?: return call.resolve()
        val completed = !op.login && call.getBoolean("completed") == true
        if (!completed) op.stop()
        workers.execute {
            try { op.finish(completed); call.resolve() }
            catch (_: Exception) { call.reject("AGY cleanup failed") }
        }
    }

    fun reset() {
        for (op in operations.values) {
            op.stopped.set(true)
            workers.execute { runCatching { op.finish(false) } }
        }
    }

    fun destroy() {
        reset()
        timers.shutdownNow()
        workers.shutdown()
    }
}
