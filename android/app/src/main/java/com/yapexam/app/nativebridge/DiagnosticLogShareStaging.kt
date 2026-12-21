package com.yapexam.app.nativebridge

import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.WRITE
import java.nio.file.attribute.FileTime
import java.nio.file.attribute.PosixFilePermissions
import java.util.UUID

internal class LogShareFailure(message: String, val code: String) : IOException(message)

/** A single private writer, followed by a published file awaiting a chooser launch.
 * The renderer supplies bytes and an opaque ID only, never a filesystem path.
 */
internal class DiagnosticLogShareStaging(
    cacheDir: File,
    private val now: () -> Long = System::currentTimeMillis,
    private val elapsed: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    companion object {
        const val DIRECTORY = "diagnostic-log-shares"
        const val MAX_BYTES = 16L * 1024 * 1024
        const val MAX_CHUNK_BYTES = 256 * 1024
        const val RETENTION_MS = 24L * 60 * 60 * 1000
        // Unclaimed writers have no receiver grant. Bound abandoned JS ownership
        // independently of wall-clock changes and completed-file retention.
        const val INACTIVITY_MS = 5L * 60 * 1000
        private val DIRECTORY_MODE = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))
        private val FILE_MODE = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))
    }

    private val directory = cacheDir.toPath().resolve(DIRECTORY)
    private class Export(val id: String, val temp: Path, val target: Path, var channel: FileChannel?, var lastProgress: Long) {
        var bytes = 0L
        var published = false
    }
    private var active: Export? = null
    private var closed = false

    @Synchronized
    fun cleanup() {
        // Only call on cold initialization: an active writer owns its temp.
        if (active == null) sweep(abandonedTemps = true)
    }

    @Synchronized
    fun expireCompleted() {
        if (!closed) {
            expireInactive()
            sweep(abandonedTemps = false)
        }
    }

    private fun expireInactive() {
        active?.takeIf { elapsed() - it.lastProgress >= INACTIVITY_MS }?.let(::discard)
    }

    /** A replacement WebView document cannot finish its predecessor's export. */
    @Synchronized
    fun resetDocument() {
        active?.let(::discard)
    }

    private fun sweep(abandonedTemps: Boolean) {
        if (!Files.isDirectory(directory, NOFOLLOW_LINKS)) return
        runCatching {
            Files.newDirectoryStream(directory).use { entries ->
                for (entry in entries) {
                    if (entry == active?.target || !Files.isRegularFile(entry, NOFOLLOW_LINKS)) continue
                    val name = entry.fileName.toString()
                    runCatching {
                        if (abandonedTemps && name.endsWith(".tmp") ||
                            (name.endsWith(".json") || name.endsWith(".apkg")) && Files.getLastModifiedTime(entry, NOFOLLOW_LINKS).toMillis() <= now() - RETENTION_MS) {
                            Files.deleteIfExists(entry)
                        }
                    }
                }
            }
        }
    }

    @Synchronized
    fun begin(defaultName: String): String {
        if (closed) throw LogShareFailure("Log sharing unavailable", "E_SHARE")
        expireInactive()
        if (active != null) throw LogShareFailure("A log export is already active", "E_BUSY")
        if (!Files.exists(directory, NOFOLLOW_LINKS)) Files.createDirectory(directory, DIRECTORY_MODE)
        if (!Files.isDirectory(directory, NOFOLLOW_LINKS)) throw IOException("Invalid share directory")
        sweep(abandonedTemps = false)
        val id = UUID.randomUUID().toString()
        val safe = defaultName.replace(Regex("[^A-Za-z0-9._-]"), "_").trim('.')
        val stem = (if (safe.endsWith(".json", ignoreCase = true)) safe.dropLast(5) else safe)
            .take(80).trim('.').ifBlank { "agent-log" }
        val temp = directory.resolve("$id.tmp")
        val target = directory.resolve(if (defaultName == "YapExam.apkg") "YapExam-$id.apkg" else "$stem-$id.json")
        Files.createFile(temp, FILE_MODE)
        try {
            active = Export(id, temp, target, FileChannel.open(temp, WRITE, NOFOLLOW_LINKS), elapsed())
            return id
        } catch (error: Exception) {
            runCatching { Files.deleteIfExists(temp) }
            throw error
        }
    }

    private fun requireActive(id: String): Export {
        expireInactive()
        return active?.takeIf { it.id == id }
            ?: throw LogShareFailure("Log export is no longer active", "E_SHARE_STALE")
    }

    @Synchronized
    fun write(id: String, bytes: ByteArray) {
        val export = requireActive(id)
        val channel = export.channel ?: throw LogShareFailure("Log export already published", "E_SHARE_STALE")
        try {
            if (bytes.size > MAX_CHUNK_BYTES || export.bytes + bytes.size > MAX_BYTES) {
                throw LogShareFailure("Diagnostic export exceeds the byte limit", "E_SHARE_TOO_LARGE")
            }
            val buffer = ByteBuffer.wrap(bytes)
            while (buffer.hasRemaining()) channel.write(buffer)
            export.bytes += bytes.size
            if (bytes.isNotEmpty()) export.lastProgress = elapsed()
        } catch (error: Exception) {
            discard(export)
            throw error
        }
    }

    @Synchronized
    fun publish(id: String): File {
        val export = requireActive(id)
        val channel = export.channel ?: throw LogShareFailure("Log export already published", "E_SHARE_STALE")
        try {
            channel.force(true)
            channel.close()
            export.channel = null
            Files.setLastModifiedTime(export.temp, FileTime.fromMillis(now()))
            // No fallback to a non-atomic copy: only complete snapshots are published.
            if (Files.exists(export.target, NOFOLLOW_LINKS)) throw IOException("Share filename collision")
            Files.move(export.temp, export.target, ATOMIC_MOVE)
            export.published = true
            export.lastProgress = elapsed()
            return export.target.toFile()
        } catch (error: Exception) {
            discard(export)
            throw error
        }
    }

    /** Claim on the main thread immediately before starting the chooser. An abort
     * can remove the published file until this point. Retained files are no
     * longer active, so late aborts cannot invalidate a receiver's read grant. */
    @Synchronized
    fun claim(id: String): File? {
        expireInactive()
        val export = active?.takeIf { it.id == id && it.published } ?: return null
        active = null
        return export.target.toFile()
    }

    @Synchronized
    fun abort(id: String) {
        active?.takeIf { it.id == id }?.let(::discard)
    }

    @Synchronized
    fun close() {
        closed = true
        active?.let(::discard)
    }

    private fun discard(export: Export) {
        active = null
        runCatching { export.channel?.close() }
        runCatching { Files.deleteIfExists(export.temp) }
        if (export.published) runCatching { Files.deleteIfExists(export.target) }
    }
}
