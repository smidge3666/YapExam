package com.yapexam.app.nativebridge

import android.content.Context
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.io.RandomAccessFile
import java.nio.file.Files

/** Resolve only fixed, private workspace components; reject symlinks at every level. */
internal fun workspaceFile(context: Context, vararg components: String): File {
    var file = context.filesDir.canonicalFile
    for (component in listOf("yapexam-v3") + components) {
        require(component.isNotEmpty() && component != "." && component != ".." &&
            '/' !in component && '\\' !in component && '\u0000' !in component)
        file = File(file, component)
        if (Files.isSymbolicLink(file.toPath()) || file.canonicalFile != file.absoluteFile) {
            throw IOException("Unsafe workspace path")
        }
    }
    return file
}

/** Intercepts only the app's same-origin PDF route; everything else remains Capacitor's job. */
class PdfRangeBridge(private val context: Context) {
    private companion object {
        const val PREFIX = "/_yapexam_pdf"
        val ROUTE = Regex("https://localhost/_yapexam_pdf/([0-9a-f]{32})/([0-9a-f]{32})\\?slot=(question|scheme)")
        val RANGE = Regex("bytes=([0-9]*)-([0-9]*)")
    }

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        val uri = request.url
        val path = uri.path ?: return null
        if (uri.scheme != "https" || uri.host != "localhost" ||
            (path != PREFIX && !path.startsWith("$PREFIX/"))) return null

        val route = ROUTE.matchEntire(uri.toString())
            ?: return emptyResponse(400, "Bad Request")
        if (request.method != "GET") return emptyResponse(400, "Bad Request")
        val (subject, session, slot) = route.destructured

        var file: RandomAccessFile? = null
        try {
            val target = workspaceFile(context, "subjects", subject, "sessions", session, "$slot.pdf")
            if (!target.isFile) return emptyResponse(404, "Not Found")
            val opened = RandomAccessFile(target, "r")
            file = opened
            val size = opened.length()
            val ranges = request.requestHeaders.entries.filter { it.key.equals("Range", ignoreCase = true) }
            val partial = ranges.isNotEmpty()
            val bounds = if (!partial) 0L to (size - 1) else if (ranges.size == 1) {
                parseRange(ranges.single().value, size)
            } else null
            if (bounds == null) {
                return emptyResponse(416, "Range Not Satisfiable", mapOf("Content-Range" to "bytes */$size"))
            }
            val (start, end) = bounds
            val length = end - start + 1
            opened.seek(start)
            val headers = mutableMapOf(
                "Content-Type" to "application/pdf",
                "Content-Length" to length.toString(),
                "Accept-Ranges" to "bytes",
                "Cache-Control" to "no-store",
                "Content-Disposition" to "inline; filename=\"$slot.pdf\""
            )
            if (partial) headers["Content-Range"] = "bytes $start-$end/$size"
            val stream = BoundedFileStream(opened, length)
            val response = WebResourceResponse("application/pdf", null,
                if (partial) 206 else 200, if (partial) "Partial Content" else "OK", headers, stream)
            file = null // Ownership passes to the response stream.
            return response
        } catch (_: IOException) {
            return emptyResponse(404, "Not Found")
        } catch (_: SecurityException) {
            return emptyResponse(404, "Not Found")
        } finally {
            try { file?.close() } catch (_: IOException) { }
        }
    }

    private fun parseRange(value: String, size: Long): Pair<Long, Long>? {
        val match = RANGE.matchEntire(value) ?: return null
        if (size <= 0) return null
        val (first, last) = match.destructured
        if (first.isEmpty()) {
            val suffix = last.toLongOrNull() ?: return null
            if (suffix <= 0) return null
            return maxOf(0L, size - suffix) to (size - 1)
        }
        val start = first.toLongOrNull() ?: return null
        val end = if (last.isEmpty()) size - 1 else last.toLongOrNull() ?: return null
        if (start >= size || start > end) return null
        return start to minOf(end, size - 1)
    }

    private fun emptyResponse(status: Int, reason: String, extra: Map<String, String> = emptyMap()): WebResourceResponse {
        val headers = mapOf("Content-Length" to "0", "Cache-Control" to "no-store", "Accept-Ranges" to "bytes") + extra
        return WebResourceResponse("text/plain", "UTF-8", status, reason, headers, ByteArrayInputStream(ByteArray(0)))
    }
}

/** The WebView pulls only the requested bytes. Close the descriptor at EOF or cancellation. */
private class BoundedFileStream(private val file: RandomAccessFile, private var remaining: Long) : InputStream() {
    private var closed = false

    init { if (remaining == 0L) close() }

    @Synchronized
    override fun read(): Int {
        if (remaining <= 0 || closed) {
            close()
            return -1
        }
        val byte = try { file.read() } catch (error: IOException) { close(); throw error }
        if (byte == -1 || --remaining == 0L) close()
        return byte
    }

    @Synchronized
    override fun read(buffer: ByteArray, offset: Int, length: Int): Int {
        if (offset < 0 || length < 0 || offset > buffer.size - length) throw IndexOutOfBoundsException()
        if (length == 0) return 0
        if (remaining <= 0 || closed) {
            close()
            return -1
        }
        val count = try { file.read(buffer, offset, minOf(length.toLong(), remaining).toInt()) }
            catch (error: IOException) { close(); throw error }
        if (count == -1) close() else {
            remaining -= count
            if (remaining == 0L) close()
        }
        return count
    }

    @Synchronized
    override fun available(): Int = if (closed) 0 else minOf(remaining, Int.MAX_VALUE.toLong()).toInt()

    @Synchronized
    override fun close() {
        if (!closed) {
            closed = true
            remaining = 0
            file.close()
        }
    }
}
