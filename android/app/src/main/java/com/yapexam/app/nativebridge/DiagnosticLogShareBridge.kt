package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.ClipData
import android.content.Context
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import java.io.File
import java.util.Base64

/** The URI is generated from a completed native file, never a renderer path. */
internal fun diagnosticLogShareChooser(context: Context, file: File): Intent {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = if (file.extension == "apkg") "application/apkg" else "application/json"
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(file.name, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    return Intent.createChooser(send, null)
}

internal class DiagnosticLogShareBridge(private val activity: Activity) {
    private val staging = DiagnosticLogShareStaging(activity.cacheDir, elapsed = SystemClock::elapsedRealtime)
    private val handler = Handler(Looper.getMainLooper())
    private var resumed = false
    private val expiryIntervalMs = 60L * 60 * 1000
    private val expiry = object : Runnable {
        override fun run() {
            staging.expireCompleted()
            handler.postDelayed(this, expiryIntervalMs)
        }
    }

    fun cleanup() {
        staging.cleanup()
        handler.postDelayed(expiry, expiryIntervalMs)
    }

    fun setResumed(value: Boolean) { resumed = value }

    fun resetDocument() { staging.resetDocument() }

    fun close() {
        handler.removeCallbacks(expiry)
        staging.close()
    }

    private fun reject(call: PluginCall, error: Exception) {
        if (error is LogShareFailure) call.reject(error.message, error.code)
        else call.reject("Could not prepare diagnostic log", "E_SHARE")
    }

    private fun withId(call: PluginCall, action: (String) -> Unit) {
        val id = call.data.opt("id") as? String
        if (id == null) {
            call.reject("Invalid log export ID", "E_INVALID")
            return
        }
        try { action(id) } catch (error: Exception) { reject(call, error) }
    }

    fun begin(call: PluginCall) {
        val name = call.data.opt("defaultName") as? String
        if (name == null || name.length > 256) {
            call.reject("Invalid export filename", "E_INVALID")
            return
        }
        try { call.resolve(JSObject().put("id", staging.begin(name))) }
        catch (error: Exception) { reject(call, error) }
    }

    fun write(call: PluginCall) = withId(call) { id ->
        try {
            val encoded = call.data.opt("base64") as? String
                ?: throw LogShareFailure("Invalid diagnostic log chunk", "E_INVALID")
            if (encoded.length > ((DiagnosticLogShareStaging.MAX_CHUNK_BYTES + 2) / 3) * 4) {
                throw LogShareFailure("Diagnostic export exceeds the byte limit", "E_SHARE_TOO_LARGE")
            }
            val bytes = try { Base64.getDecoder().decode(encoded) } catch (_: IllegalArgumentException) {
                throw LogShareFailure("Invalid diagnostic log chunk", "E_INVALID")
            }
            staging.write(id, bytes)
            call.resolve()
        } catch (error: Exception) {
            staging.abort(id)
            throw error
        }
    }

    fun publish(call: PluginCall) = withId(call) { id ->
        staging.publish(id)
        call.resolve()
    }

    fun abort(call: PluginCall) = withId(call) { id ->
        staging.abort(id)
        call.resolve()
    }

    /** Called on the activity's main thread. No staging lock spans startActivity. */
    fun finish(call: PluginCall) = withId(call) { id ->
        if (!resumed || !activity.hasWindowFocus() || activity.isFinishing || activity.isDestroyed) {
            staging.abort(id)
            call.resolve(JSObject().put("outcome", "canceled"))
            return@withId
        }
        val file = staging.claim(id)
        if (file == null) {
            staging.abort(id)
            call.resolve(JSObject().put("outcome", "canceled"))
            return@withId
        }
        try {
            activity.startActivity(diagnosticLogShareChooser(activity, file))
        } catch (_: Exception) {
            runCatching { file.delete() }
            throw LogShareFailure("Could not open share menu", "E_SHARE")
        }
        call.resolve(JSObject().put("outcome", "shared"))
    }
}
