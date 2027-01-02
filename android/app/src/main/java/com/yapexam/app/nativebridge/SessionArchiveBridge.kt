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
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException

internal fun sessionArchiveShareChooser(context: Context, file: File): Intent {
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "application/octet-stream"
        putExtra(Intent.EXTRA_STREAM, uri)
        clipData = ClipData.newRawUri(file.name, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    return Intent.createChooser(send, null)
}

internal class SessionArchiveBridge(
    private val activity: Activity,
    private val fs: FsBridge,
) {
    private val staging = SessionArchiveStaging(activity.cacheDir, elapsed = SystemClock::elapsedRealtime)
    private val executor = Executors.newSingleThreadExecutor()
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
        executor.shutdownNow()
    }

    private fun reject(call: PluginCall, error: Exception) {
        if (error is SessionArchiveFailure) call.reject(error.message, error.code)
        else if (error is FsBridge.FsFailure) call.reject("Invalid archive path", error.code)
        else call.reject("Could not process session archive", "E_INVALID")
    }

    fun build(call: PluginCall) {
        val defaultName = call.data.opt("defaultName") as? String
        val entriesArray = call.getArray("entries")
        if (defaultName == null || defaultName.length > 256 || entriesArray == null || entriesArray.length() == 0) {
            call.reject("Invalid session archive export request", "E_INVALID")
            return
        }
        val rawEntries = mutableListOf<Triple<String, String, Triple<Boolean, Long?, String?>>>()
        for (i in 0 until entriesArray.length()) {
            val item = entriesArray.optJSONObject(i)
            val name = item?.opt("name") as? String
            val path = item?.opt("path") as? String
            val store = item?.opt("store") as? Boolean
            if (name == null || path == null || store == null) {
                call.reject("Invalid session archive entry", "E_INVALID")
                return
            }
            val expectedBytes = (item.opt("expectedBytes") as? Number)?.toLong()
            val expectedSha256 = item.opt("expectedSha256") as? String
            rawEntries.add(Triple(name, path, Triple(store, expectedBytes, expectedSha256)))
        }

        try {
            executor.execute {
                try {
                    val resolved = rawEntries.map { (name, path, meta) ->
                        SessionArchiveBuildEntry(
                            name = name,
                            file = fs.resolve(path),
                            store = meta.first,
                            expectedBytes = meta.second,
                            expectedSha256 = meta.third,
                        )
                    }
                    val id = staging.build(defaultName, resolved)
                    call.resolve(JSObject().put("id", id))
                } catch (error: Exception) {
                    reject(call, error)
                }
            }
        } catch (_: RejectedExecutionException) {
            call.reject("Session archive export is unavailable", "E_SHARE")
        }
    }

    /** Called on the activity's main thread. */
    fun share(call: PluginCall) {
        val id = call.data.opt("id") as? String
        if (id == null) {
            call.reject("Invalid session export ID", "E_INVALID")
            return
        }
        if (!resumed || !activity.hasWindowFocus() || activity.isFinishing || activity.isDestroyed) {
            staging.abort(id)
            call.resolve(JSObject().put("outcome", "canceled"))
            return
        }
        val file = staging.claim(id)
        if (file == null) {
            staging.abort(id)
            call.resolve(JSObject().put("outcome", "canceled"))
            return
        }
        try {
            activity.startActivity(sessionArchiveShareChooser(activity, file))
        } catch (_: Exception) {
            runCatching { file.delete() }
            call.reject("Could not open share menu", "E_SHARE")
            return
        }
        call.resolve(JSObject().put("outcome", "shared"))
    }

    fun abort(call: PluginCall) {
        val id = call.data.opt("id") as? String
        if (id == null) {
            call.reject("Invalid session export ID", "E_INVALID")
            return
        }
        staging.abort(id)
        call.resolve()
    }

    fun extract(call: PluginCall) {
        val archivePath = call.data.opt("archivePath") as? String
        val stageDir = call.data.opt("stageDir") as? String
        if (archivePath == null || stageDir == null) {
            call.reject("Invalid session archive extract request", "E_INVALID")
            return
        }
        try {
            executor.execute {
                try {
                    val archiveFile = fs.resolve(archivePath)
                    val targetDir = fs.resolve(stageDir)
                    val extracted = staging.extract(archiveFile, targetDir)
                    val entriesObj = JSObject()
                    for ((name, info) in extracted) {
                        entriesObj.put(
                            name,
                            JSObject()
                                .put("path", "$stageDir/$name")
                                .put("bytes", info.bytes)
                                .put("sha256", info.sha256),
                        )
                    }
                    call.resolve(JSObject().put("entries", entriesObj))
                } catch (error: Exception) {
                    reject(call, error)
                }
            }
        } catch (_: RejectedExecutionException) {
            call.reject("Session archive extraction is unavailable", "E_INVALID")
        }
    }
}
