package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.OpenableColumns
import android.system.Os
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONObject
import java.io.BufferedInputStream
import java.io.DataInputStream
import java.io.File
import java.io.IOException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardOpenOption
import java.util.UUID
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean

private val UNSAFE_PDF_DISPLAY_NAME = Regex("""[/\\\p{Cc}\p{Cf}\p{Zl}\p{Zp}]""")

/** Provider-controlled display metadata must never become a filesystem path. */
internal fun sanitizePdfDisplayName(name: String?): String? {
    val safe = UNSAFE_PDF_DISPLAY_NAME.replace(name ?: return null, "_").trim()
    val hasSuffix = safe.endsWith(".pdf", ignoreCase = true)
    val suffix = if (hasSuffix) safe.takeLast(4) else ".pdf"
    val stem = (if (hasSuffix) safe.dropLast(4) else safe).trim { it == '.' || it.isWhitespace() }
    val end = stem.offsetByCodePoints(0, minOf(120, stem.codePointCount(0, stem.length)))
    val limited = stem.substring(0, end).trimEnd { it == '.' || it.isWhitespace() }
    return limited.takeIf { it.isNotEmpty() }?.plus(suffix)
}

class PickersBridge(private val context: Context) {
    private companion object {
        const val DATA_ROOT = "/__yapexam_data__"
        const val MAX_PDF_BYTES = 200L * 1024 * 1024
        val UNSAFE_FILENAME = Regex("[^A-Za-z0-9._-]")
    }

    private val executor = Executors.newSingleThreadExecutor()
    private val picking = AtomicBoolean(false)

    /** Only abandoned staged source copies survive a cold start. Do not
     * create the workspace here: bootstrap owns fresh workspace admission. */
    fun cleanupStagedPicks() {
        runCatching {
            val dir = workspaceFile(context, ".staged-picks").toPath()
            if (!Files.isDirectory(dir, LinkOption.NOFOLLOW_LINKS)) return
            Files.newDirectoryStream(dir).use { entries ->
                for (entry in entries) {
                    if (Files.isRegularFile(entry, LinkOption.NOFOLLOW_LINKS)) {
                        // Unlink only the entry itself; never walk a directory or a symlink.
                        runCatching { Files.deleteIfExists(entry) }
                    }
                }
            }
        }
    }

    fun launchPdf(call: PluginCall, launch: (Intent) -> Unit) {
        val slot = call.data.opt("slot")
        if (slot != "question" && slot != "scheme") {
            call.reject("Invalid PDF slot", "E_INVALID")
            return
        }
        if (!picking.compareAndSet(false, true)) {
            call.reject("A PDF picker is already open", "E_BUSY")
            return
        }
        try {
            launch(Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = "application/pdf"
                addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
            })
        } catch (_: Exception) {
            picking.set(false)
            call.reject("Could not open PDF picker", "E_PICKER")
        }
    }

    fun finishPdf(call: PluginCall?, result: ActivityResult) {
        if (call == null || result.resultCode != Activity.RESULT_OK) {
            picking.set(false)
            call?.resolve(JSObject().put("path", JSONObject.NULL).put("displayName", JSONObject.NULL))
            return
        }
        val uri = result.data?.data
        if (uri == null || uri.scheme != "content") {
            picking.set(false)
            call.reject("Invalid PDF selection", "E_NOT_A_PDF")
            return
        }
        // Content providers may be slow. Copy on a worker, never through a JS/base64 frame.
        try {
            executor.execute {
                try {
                    // Provider metadata is presentation only; the private staged
                    // path remains a generated UUID regardless of the name.
                    val displayName = sanitizePdfDisplayName(displayName(uri))
                    call.resolve(JSObject().put("path", stagePdf(uri)).put("displayName", displayName ?: JSONObject.NULL))
                } catch (error: PickFailure) {
                    call.reject(error.message ?: "Could not stage PDF", error.code)
                } catch (_: Exception) {
                    call.reject("Could not stage PDF", "E_PICKER")
                } finally {
                    picking.set(false)
                }
            }
        } catch (_: RejectedExecutionException) {
            picking.set(false)
            call.reject("PDF picker is unavailable", "E_PICKER")
        }
    }

    private fun directory(name: String): File {
        val dir = workspaceFile(context, name)
        if (!dir.isDirectory && !dir.mkdir() && !dir.isDirectory) throw IOException("Could not create directory")
        return workspaceFile(context, name).also {
            if (!it.isDirectory) throw IOException("Invalid directory")
            Os.chmod(it.absolutePath, 448) // 0700
        }
    }

    private fun displayName(uri: Uri): String? = runCatching {
        context.contentResolver.query(uri, arrayOf(OpenableColumns.DISPLAY_NAME), null, null, null)?.use { cursor ->
            val index = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
            if (index >= 0 && cursor.moveToFirst() && !cursor.isNull(index)) cursor.getString(index) else null
        }
    }.getOrNull()

    private fun stagePdf(uri: Uri): String {
        directory(".staged-picks")
        val name = "${UUID.randomUUID()}.pdf"
        val target = workspaceFile(context, ".staged-picks", name)
        var created = false
        var complete = false
        try {
            val input = context.contentResolver.openInputStream(uri) ?: throw IOException("Could not open selection")
            DataInputStream(BufferedInputStream(input)).use { source ->
                val header = ByteArray(5)
                try { source.readFully(header) } catch (_: java.io.EOFException) {
                    throw PickFailure("File does not begin with %PDF-", "E_NOT_A_PDF")
                }
                if (!header.contentEquals("%PDF-".toByteArray(Charsets.US_ASCII))) {
                    throw PickFailure("File does not begin with %PDF-", "E_NOT_A_PDF")
                }
                Files.newOutputStream(target.toPath(), StandardOpenOption.CREATE_NEW, StandardOpenOption.WRITE).use { output ->
                    created = true
                    Os.chmod(target.absolutePath, 384) // 0600 before copying any PDF bytes
                    output.write(header)
                    var count = header.size.toLong()
                    val buffer = ByteArray(64 * 1024)
                    while (true) {
                        if (Thread.currentThread().isInterrupted) throw IOException("PDF selection cancelled")
                        val n = source.read(buffer)
                        if (n == -1) break
                        count += n
                        if (count > MAX_PDF_BYTES) throw PickFailure("PDF must be smaller than 200 MB", "E_PDF_TOO_LARGE")
                        output.write(buffer, 0, n)
                    }
                }
            }
            complete = true
            return "$DATA_ROOT/.staged-picks/$name"
        } finally {
            if (created && !complete) target.delete()
        }
    }

    fun pickJsonFile(call: PluginCall) {
        val defaultName = call.data.opt("defaultName") as? String
        if (defaultName == null) {
            call.reject("Invalid export filename", "E_INVALID")
            return
        }
        try {
            directory(".exports")
            val name = sanitizedJsonName(defaultName)
            val target = workspaceFile(context, ".exports", name)
            if (target.exists() && !target.isFile) throw IOException("Invalid export destination")
            call.resolve(JSObject().put("path", "$DATA_ROOT/.exports/$name"))
        } catch (_: Exception) {
            call.reject("Could not prepare JSON export", "E_PICKER")
        }
    }

    private fun sanitizedJsonName(name: String): String {
        // Treat the whole input as a filename; never interpret directories or percent escapes.
        val safe = UNSAFE_FILENAME.replace(name, "_").trim('.')
        val stem = if (safe.endsWith(".json", ignoreCase = true)) safe.dropLast(5) else safe
        return (stem.take(120).trim('.').ifBlank { "export" }) + ".json"
    }

    fun copyText(call: PluginCall) {
        val text = call.data.opt("text") as? String
        if (text == null) {
            call.reject("Invalid clipboard text", "E_INVALID")
            return
        }
        try {
            val clipboard = context.getSystemService(ClipboardManager::class.java)
                ?: throw IllegalStateException("Clipboard unavailable")
            clipboard.setPrimaryClip(ClipData.newPlainText("YapExam", text))
            call.resolve()
        } catch (_: Exception) {
            call.reject("Could not copy text", "E_CLIPBOARD")
        }
    }

    fun close() {
        executor.shutdownNow()
    }

    private class PickFailure(message: String, val code: String) : IOException(message)
}
