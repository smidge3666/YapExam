package com.yapexam.app.nativebridge

import java.io.File
import java.io.IOException
import java.io.RandomAccessFile
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.Path
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardOpenOption.CREATE_NEW
import java.nio.file.StandardOpenOption.WRITE
import java.nio.file.attribute.FileTime
import java.nio.file.attribute.PosixFilePermissions
import java.security.MessageDigest
import java.time.LocalDateTime
import java.util.UUID
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipFile

internal class SessionArchiveFailure(message: String, val code: String) : IOException(message)

internal data class SessionArchiveBuildEntry(
    val name: String,
    val file: File,
    val store: Boolean,
    val expectedBytes: Long? = null,
    val expectedSha256: String? = null,
)

internal data class SessionArchiveExtractedEntry(
    val name: String,
    val file: File,
    val bytes: Long,
    val sha256: String,
)

/**
 * Pure JVM ZIP32 streaming builder/extractor and private share-staging manager for `.yapexam`
 * session archives. Uses 64 KiB streaming buffers so 200 MiB PDFs are never buffered in memory.
 */
internal class SessionArchiveStaging(
    cacheDir: File,
    private val now: () -> Long = System::currentTimeMillis,
    private val elapsed: () -> Long = { System.nanoTime() / 1_000_000L },
) {
    companion object {
        const val DIRECTORY = "session-shares"
        const val MAX_COMPRESSED_BYTES = 2000L * 1024 * 1024
        const val MAX_UNCOMPRESSED_BYTES = 4000L * 1024 * 1024
        const val MAX_SESSIONS = 200
        const val MAX_ENTRIES = 3 + MAX_SESSIONS * 5
        const val MAX_EXPANSION_RATIO = 200L
        const val RATIO_THRESHOLD_BYTES = 64L * 1024
        const val RETENTION_MS = 24L * 60 * 60 * 1000
        const val INACTIVITY_MS = 5L * 60 * 1000
        private const val CHUNK_BYTES = 64 * 1024
        private const val UTF8_FLAG = 0x0800
        private const val MAX_CENTRAL_DIR_BYTES = 512 * 1024
        private val SUBJECT_SESSION_ENTRY_RE =
            Regex("""^sessions/([0-9]{4})/(session\.json|question\.pdf|scheme\.pdf|cover-ink\.json|analysis\.json)$""")

        internal fun entryMaxBytes(name: String): Long? {
            return when (name) {
                "manifest.json" -> 512L * 1024
                "session.json", "subject.json" -> 64L * 1024
                "schema.md" -> 512L * 1024
                "question.pdf", "scheme.pdf" -> 200L * 1024 * 1024
                "cover-ink.json" -> 24L * 1024 * 1024
                "analysis.json" -> 64L * 1024 * 1024
                else -> {
                    val match = SUBJECT_SESSION_ENTRY_RE.matchEntire(name) ?: return null
                    val slotIndex = match.groupValues[1].toIntOrNull() ?: return null
                    if (slotIndex < 0 || slotIndex >= MAX_SESSIONS) return null
                    when (match.groupValues[2]) {
                        "session.json" -> 64L * 1024
                        "question.pdf", "scheme.pdf" -> 200L * 1024 * 1024
                        "cover-ink.json" -> 24L * 1024 * 1024
                        "analysis.json" -> 64L * 1024 * 1024
                        else -> null
                    }
                }
            }
        }

        private val DIRECTORY_MODE = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rwx------"))
        private val FILE_MODE = PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------"))
    }

    private val directory = cacheDir.toPath().resolve(DIRECTORY)

    private class PublishedShare(val id: String, val target: Path, val publishedAt: Long)

    private data class BuildReservation(val id: String, val temp: Path, val target: Path, val generation: Long)

    private var active: PublishedShare? = null
    private var building = false
    private var closed = false
    private var documentGeneration = 0L

    @Synchronized
    fun cleanup() {
        if (active == null && !building) sweep(abandonedTemps = true)
    }

    @Synchronized
    fun expireCompleted() {
        if (!closed) {
            expireInactive()
            sweep(abandonedTemps = false)
        }
    }

    private fun expireInactive() {
        val current = active ?: return
        if (elapsed() - current.publishedAt >= INACTIVITY_MS) {
            active = null
            runCatching { Files.deleteIfExists(current.target) }
        }
    }

    @Synchronized
    fun resetDocument() {
        documentGeneration++
        val current = active ?: return
        active = null
        runCatching { Files.deleteIfExists(current.target) }
    }

    @Synchronized
    fun claim(id: String): File? {
        expireInactive()
        val current = active?.takeIf { it.id == id } ?: return null
        active = null
        return current.target.toFile()
    }

    @Synchronized
    fun abort(id: String) {
        val current = active?.takeIf { it.id == id } ?: return
        active = null
        runCatching { Files.deleteIfExists(current.target) }
    }

    @Synchronized
    fun close() {
        closed = true
        resetDocument()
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
                            name.endsWith(".yapexam") && Files.getLastModifiedTime(entry, NOFOLLOW_LINKS).toMillis() <= now() - RETENTION_MS
                        ) {
                            Files.deleteIfExists(entry)
                        }
                    }
                }
            }
        }
    }

    private fun reserveBuild(defaultName: String): BuildReservation {
        synchronized(this) {
            if (closed) throw SessionArchiveFailure("Session sharing unavailable", "E_SHARE")
            expireInactive()
            if (building || active != null) throw SessionArchiveFailure("A session export is already active", "E_BUSY")
            if (!Files.exists(directory, NOFOLLOW_LINKS)) Files.createDirectory(directory, DIRECTORY_MODE)
            if (!Files.isDirectory(directory, NOFOLLOW_LINKS)) throw IOException("Invalid share directory")
            sweep(abandonedTemps = false)
            val id = UUID.randomUUID().toString()
            val safe = defaultName.replace(Regex("[^A-Za-z0-9._-]"), "_").trim('.')
            val stem = (if (safe.endsWith(".yapexam", ignoreCase = true)) safe.dropLast(8) else safe)
                .take(80).trim('.').ifBlank { "session" }
            val temp = directory.resolve("$id.tmp")
            val target = directory.resolve("$stem-$id.yapexam")
            Files.createFile(temp, FILE_MODE)
            building = true
            return BuildReservation(id, temp, target, documentGeneration)
        }
    }

    @Synchronized
    private fun checkBuildGeneration(generation: Long) {
        if (closed || documentGeneration != generation) {
            throw SessionArchiveFailure("Session sharing unavailable", "E_SHARE")
        }
    }

    fun build(defaultName: String, entries: List<SessionArchiveBuildEntry>): String {
        if (entries.isEmpty() || entries.size > MAX_ENTRIES) {
            throw SessionArchiveFailure("Invalid archive entries", "E_INVALID")
        }
        val seen = mutableSetOf<String>()
        for (entry in entries) {
            val max = entryMaxBytes(entry.name)
                ?: throw SessionArchiveFailure("Invalid archive entry name", "E_INVALID")
            if (!seen.add(entry.name.lowercase())) {
                throw SessionArchiveFailure("Duplicate archive entry", "E_INVALID")
            }
            val p = entry.file.toPath()
            if (!Files.isRegularFile(p, NOFOLLOW_LINKS)) {
                throw SessionArchiveFailure("Missing archive source file", "E_INVALID")
            }
            val size = Files.size(p)
            if (size < 0 || size > max) {
                throw SessionArchiveFailure("Archive source file exceeds size limit", "E_INVALID")
            }
        }

        val (id, temp, target, generation) = reserveBuild(defaultName)
        var published = false
        try {
            writeZip32(temp, entries, generation)
            Files.setLastModifiedTime(temp, FileTime.fromMillis(now()))
            synchronized(this) {
                if (closed || documentGeneration != generation) {
                    throw SessionArchiveFailure("Session sharing unavailable", "E_SHARE")
                }
                if (Files.exists(target, NOFOLLOW_LINKS)) throw IOException("Share filename collision")
                Files.move(temp, target, ATOMIC_MOVE)
                active = PublishedShare(id, target, elapsed())
                building = false
                published = true
            }
            return id
        } catch (error: Exception) {
            synchronized(this) {
                building = false
            }
            runCatching { Files.deleteIfExists(temp) }
            if (published) runCatching { Files.deleteIfExists(target) }
            throw error
        }
    }

    private data class CentralRecord(
        val nameBytes: ByteArray,
        val method: Int,
        val crc: Long,
        val compSize: Long,
        val uncompSize: Long,
        val localOffset: Long,
    )

    private fun dosTimeDate(): Pair<Int, Int> {
        val dt = LocalDateTime.now()
        val year = dt.year.coerceIn(1980, 2107)
        val date = ((year - 1980) shl 9) or (dt.monthValue shl 5) or dt.dayOfMonth
        val time = (dt.hour shl 11) or (dt.minute shl 5) or (dt.second / 2)
        return Pair(time, date)
    }

    private fun writeFully(channel: FileChannel, bytes: ByteArray, length: Int = bytes.size) {
        val buf = ByteBuffer.wrap(bytes, 0, length)
        while (buf.hasRemaining()) channel.write(buf)
    }

    private fun writeZip32(dest: Path, entries: List<SessionArchiveBuildEntry>, generation: Long) {
        val (dosTime, dosDate) = dosTimeDate()
        val central = mutableListOf<CentralRecord>()
        var offset = 0L

        FileChannel.open(dest, WRITE, NOFOLLOW_LINKS).use { channel ->
            val readBuf = ByteArray(CHUNK_BYTES)
            val deflateOut = ByteArray(CHUNK_BYTES)

            for (entry in entries) {
                checkBuildGeneration(generation)
                val nameBytes = entry.name.toByteArray(Charsets.UTF_8)
                val method = if (entry.store) ZipEntry.STORED else ZipEntry.DEFLATED
                val localOffset = offset
                val maxEntryBytes = entryMaxBytes(entry.name)
                    ?: throw SessionArchiveFailure("Invalid archive entry name", "E_INVALID")

                val lfh = ByteBuffer.allocate(30).order(ByteOrder.LITTLE_ENDIAN)
                lfh.putInt(0x04034b50)
                lfh.putShort(20)
                lfh.putShort(UTF8_FLAG.toShort())
                lfh.putShort(method.toShort())
                lfh.putShort(dosTime.toShort())
                lfh.putShort(dosDate.toShort())
                lfh.putInt(0) // crc patched after streaming
                lfh.putInt(0) // compSize patched
                lfh.putInt(0) // uncompSize patched
                lfh.putShort(nameBytes.size.toShort())
                lfh.putShort(0)
                writeFully(channel, lfh.array())
                writeFully(channel, nameBytes)
                offset += 30 + nameBytes.size

                val crc = CRC32()
                val sha = MessageDigest.getInstance("SHA-256")
                var uncompSize = 0L
                var compSize = 0L

                entry.file.inputStream().use { input ->
                    if (entry.store) {
                        while (true) {
                            checkBuildGeneration(generation)
                            val n = input.read(readBuf)
                            if (n <= 0) break
                            uncompSize += n
                            compSize += n
                            if (uncompSize > maxEntryBytes || offset + compSize > MAX_COMPRESSED_BYTES) {
                                throw SessionArchiveFailure("Session archive exceeds size limit", "E_INVALID")
                            }
                            crc.update(readBuf, 0, n)
                            sha.update(readBuf, 0, n)
                            writeFully(channel, readBuf, n)
                        }
                    } else {
                        val deflater = Deflater(Deflater.DEFAULT_COMPRESSION, true)
                        try {
                            while (true) {
                                checkBuildGeneration(generation)
                                val n = input.read(readBuf)
                                if (n <= 0) break
                                uncompSize += n
                                if (uncompSize > maxEntryBytes) {
                                    throw SessionArchiveFailure("Session archive entry exceeds size limit", "E_INVALID")
                                }
                                crc.update(readBuf, 0, n)
                                sha.update(readBuf, 0, n)
                                deflater.setInput(readBuf, 0, n)
                                while (!deflater.needsInput()) {
                                    checkBuildGeneration(generation)
                                    val c = deflater.deflate(deflateOut)
                                    if (c > 0) {
                                        compSize += c
                                        if (offset + compSize > MAX_COMPRESSED_BYTES) {
                                            throw SessionArchiveFailure("Archive exceeds size limit", "E_INVALID")
                                        }
                                        writeFully(channel, deflateOut, c)
                                    }
                                }
                            }
                            deflater.finish()
                            while (!deflater.finished()) {
                                checkBuildGeneration(generation)
                                val c = deflater.deflate(deflateOut)
                                if (c > 0) {
                                    compSize += c
                                    if (offset + compSize > MAX_COMPRESSED_BYTES) {
                                        throw SessionArchiveFailure("Archive exceeds size limit", "E_INVALID")
                                    }
                                    writeFully(channel, deflateOut, c)
                                }
                            }
                        } finally {
                            deflater.end()
                        }
                    }
                }

                val digestHex = sha.digest().joinToString("") { "%02x".format(it) }
                if (entry.expectedBytes != null && uncompSize != entry.expectedBytes) {
                    throw SessionArchiveFailure("Source file changed during export", "E_INVALID")
                }
                if (entry.expectedSha256 != null && digestHex != entry.expectedSha256) {
                    throw SessionArchiveFailure("Source file changed during export", "E_INVALID")
                }

                offset += compSize
                val patch = ByteBuffer.allocate(12).order(ByteOrder.LITTLE_ENDIAN)
                patch.putInt(crc.value.toInt())
                patch.putInt(compSize.toInt())
                patch.putInt(uncompSize.toInt())
                val endPos = channel.position()
                channel.position(localOffset + 14)
                writeFully(channel, patch.array())
                channel.position(endPos)

                central.add(CentralRecord(nameBytes, method, crc.value, compSize, uncompSize, localOffset))
            }

            val cdStart = offset
            for (rec in central) {
                val cd = ByteBuffer.allocate(46).order(ByteOrder.LITTLE_ENDIAN)
                cd.putInt(0x02014b50)
                cd.putShort(20)
                cd.putShort(20)
                cd.putShort(UTF8_FLAG.toShort())
                cd.putShort(rec.method.toShort())
                cd.putShort(dosTime.toShort())
                cd.putShort(dosDate.toShort())
                cd.putInt(rec.crc.toInt())
                cd.putInt(rec.compSize.toInt())
                cd.putInt(rec.uncompSize.toInt())
                cd.putShort(rec.nameBytes.size.toShort())
                cd.putShort(0)
                cd.putShort(0)
                cd.putShort(0)
                cd.putShort(0)
                cd.putInt(0)
                cd.putInt(rec.localOffset.toInt())
                writeFully(channel, cd.array())
                writeFully(channel, rec.nameBytes)
                offset += 46 + rec.nameBytes.size
            }
            val cdSize = offset - cdStart
            if (offset + 22 > MAX_COMPRESSED_BYTES) {
                throw SessionArchiveFailure("Archive exceeds size limit", "E_INVALID")
            }

            val eocd = ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN)
            eocd.putInt(0x06054b50)
            eocd.putShort(0)
            eocd.putShort(0)
            eocd.putShort(central.size.toShort())
            eocd.putShort(central.size.toShort())
            eocd.putInt(cdSize.toInt())
            eocd.putInt(cdStart.toInt())
            eocd.putShort(0)
            writeFully(channel, eocd.array())
            channel.force(true)
        }
    }

    /** Pre-scan EOCD & Central Directory to reject symlinks, encryption, duplicates, and ZIP64/multi-disk. */
    private fun inspectCentralDirectory(archiveFile: File) {
        RandomAccessFile(archiveFile, "r").use { raf ->
            val size = raf.length()
            if (size < 22 || size > MAX_COMPRESSED_BYTES) {
                throw SessionArchiveFailure("Invalid session archive size", "E_INVALID")
            }
            val magic = ByteArray(4)
            raf.seek(0)
            raf.readFully(magic)
            if (!magic.contentEquals(byteArrayOf(0x50, 0x4b, 0x03, 0x04))) {
                throw SessionArchiveFailure("Invalid session archive header", "E_INVALID")
            }

            val tailLen = minOf(size, 65557L).toInt()
            val tailStart = size - tailLen
            val tail = ByteArray(tailLen)
            raf.seek(tailStart)
            raf.readFully(tail)
            val tailBuf = ByteBuffer.wrap(tail).order(ByteOrder.LITTLE_ENDIAN)

            var eocdPos = tailLen - 22
            while (eocdPos >= 0) {
                if (tailBuf.getInt(eocdPos) == 0x06054b50) {
                    val commentLen = tailBuf.getShort(eocdPos + 20).toInt() and 0xffff
                    if (eocdPos + 22 + commentLen == tailLen) break
                }
                eocdPos--
            }
            if (eocdPos < 0) throw SessionArchiveFailure("Invalid session archive", "E_INVALID")

            val eocdOffset = tailStart + eocdPos
            val diskNum = tailBuf.getShort(eocdPos + 4).toInt() and 0xffff
            val cdDisk = tailBuf.getShort(eocdPos + 6).toInt() and 0xffff
            val diskCount = tailBuf.getShort(eocdPos + 8).toInt() and 0xffff
            val totalCount = tailBuf.getShort(eocdPos + 10).toInt() and 0xffff
            val cdSize = tailBuf.getInt(eocdPos + 12).toLong() and 0xffffffffL
            val cdOffset = tailBuf.getInt(eocdPos + 16).toLong() and 0xffffffffL

            if (diskNum != 0 || cdDisk != 0 || diskCount != totalCount ||
                totalCount < 2 || totalCount > MAX_ENTRIES ||
                cdSize == 0xffffffffL || cdOffset == 0xffffffffL ||
                cdSize > MAX_CENTRAL_DIR_BYTES || cdOffset > eocdOffset || cdOffset + cdSize != eocdOffset
            ) {
                throw SessionArchiveFailure("Invalid session archive directory", "E_INVALID")
            }

            val cdBytes = ByteArray(cdSize.toInt())
            raf.seek(cdOffset)
            raf.readFully(cdBytes)
            val cd = ByteBuffer.wrap(cdBytes).order(ByteOrder.LITTLE_ENDIAN)

            val seen = mutableSetOf<String>()
            var pos = 0
            for (i in 0 until totalCount) {
                if (pos + 46 > cdBytes.size || cd.getInt(pos) != 0x02014b50) {
                    throw SessionArchiveFailure("Invalid session archive entry", "E_INVALID")
                }
                val os = (cd.getShort(pos + 4).toInt() and 0xffff) ushr 8
                val flags = cd.getShort(pos + 8).toInt() and 0xffff
                val method = cd.getShort(pos + 10).toInt() and 0xffff
                val compSize = cd.getInt(pos + 20).toLong() and 0xffffffffL
                val uncompSize = cd.getInt(pos + 24).toLong() and 0xffffffffL
                val nameLen = cd.getShort(pos + 28).toInt() and 0xffff
                val extraLen = cd.getShort(pos + 30).toInt() and 0xffff
                val commentLen = cd.getShort(pos + 32).toInt() and 0xffff
                val extAttrs = cd.getInt(pos + 38).toLong() and 0xffffffffL
                val localOffset = cd.getInt(pos + 42).toLong() and 0xffffffffL
                val next = pos + 46 + nameLen + extraLen + commentLen

                if (nameLen == 0 || next > cdBytes.size || localOffset == 0xffffffffL ||
                    compSize == 0xffffffffL || uncompSize == 0xffffffffL
                ) {
                    throw SessionArchiveFailure("Invalid session archive entry", "E_INVALID")
                }
                if ((flags and 1) != 0) {
                    throw SessionArchiveFailure("Encrypted session archives are not supported", "E_INVALID")
                }
                if (method != ZipEntry.STORED && method != ZipEntry.DEFLATED) {
                    throw SessionArchiveFailure("Unsupported compression method", "E_INVALID")
                }
                if (method == ZipEntry.STORED && (compSize != uncompSize || (flags and 8) != 0)) {
                    throw SessionArchiveFailure("Invalid stored archive entry", "E_INVALID")
                }
                val unixType = if (os == 3 || os == 19) (extAttrs ushr 28).toInt() else 0
                if (unixType != 0 && unixType != 8) {
                    throw SessionArchiveFailure("Unsafe archive entry type", "E_INVALID")
                }
                val name = String(cdBytes, pos + 46, nameLen, Charsets.UTF_8)
                if (entryMaxBytes(name) == null || !seen.add(name.lowercase())) {
                    throw SessionArchiveFailure("Unexpected or duplicate archive entry", "E_INVALID")
                }
                pos = next
            }
            if (pos != cdBytes.size) throw SessionArchiveFailure("Trailing central directory bytes", "E_INVALID")
        }
    }

    fun extract(archiveFile: File, stageDir: File): Map<String, SessionArchiveExtractedEntry> {
        val archivePath = archiveFile.toPath()
        val stagePath = stageDir.toPath()
        if (!Files.isRegularFile(archivePath, NOFOLLOW_LINKS) || !Files.isDirectory(stagePath, NOFOLLOW_LINKS)) {
            throw SessionArchiveFailure("Invalid archive or staging directory", "E_INVALID")
        }
        inspectCentralDirectory(archiveFile)

        val createdFiles = mutableListOf<Path>()
        val createdDirs = mutableListOf<Path>()
        val result = linkedMapOf<String, SessionArchiveExtractedEntry>()
        var totalUncompressed = 0L

        fun ensureSubdir(parent: Path, child: String): Path {
            val next = parent.resolve(child)
            if (!Files.exists(next, NOFOLLOW_LINKS)) {
                Files.createDirectory(next, DIRECTORY_MODE)
                createdDirs.add(next)
            } else if (!Files.isDirectory(next, NOFOLLOW_LINKS)) {
                throw SessionArchiveFailure("Invalid staging subdirectory", "E_INVALID")
            }
            return next
        }

        try {
            ZipFile(archiveFile, Charsets.UTF_8).use { zip ->
                val seen = mutableSetOf<String>()
                val entries = zip.entries()
                var count = 0
                val buffer = ByteArray(CHUNK_BYTES)

                while (entries.hasMoreElements()) {
                    val entry = entries.nextElement()
                    count++
                    if (count > MAX_ENTRIES || entry.isDirectory) {
                        throw SessionArchiveFailure("Invalid archive entry", "E_INVALID")
                    }
                    val name = entry.name
                    val entryCap = entryMaxBytes(name)
                        ?: throw SessionArchiveFailure("Unexpected archive entry", "E_INVALID")
                    if (!seen.add(name.lowercase())) {
                        throw SessionArchiveFailure("Duplicate archive entry", "E_INVALID")
                    }
                    if (entry.method != ZipEntry.STORED && entry.method != ZipEntry.DEFLATED) {
                        throw SessionArchiveFailure("Unsupported compression method", "E_INVALID")
                    }
                    if (entry.size < 0 || entry.compressedSize < 0 || entry.crc < 0) {
                        throw SessionArchiveFailure("Invalid archive entry metadata", "E_INVALID")
                    }
                    if (entry.method == ZipEntry.STORED && entry.compressedSize != entry.size) {
                        throw SessionArchiveFailure("Invalid stored archive entry", "E_INVALID")
                    }

                    val parts = name.split('/')
                    var parentDir = stagePath
                    for (i in 0 until parts.size - 1) {
                        parentDir = ensureSubdir(parentDir, parts[i])
                    }
                    val outPath = parentDir.resolve(parts.last())
                    Files.createFile(outPath, FILE_MODE)
                    createdFiles.add(outPath)

                    val crc = CRC32()
                    val sha = MessageDigest.getInstance("SHA-256")
                    var actualBytes = 0L

                    zip.getInputStream(entry).use { input ->
                        Files.newOutputStream(outPath, WRITE, NOFOLLOW_LINKS).use { output ->
                            while (true) {
                                val n = input.read(buffer)
                                if (n == -1) break
                                actualBytes += n
                                totalUncompressed += n
                                if (actualBytes > entryCap || totalUncompressed > MAX_UNCOMPRESSED_BYTES) {
                                    throw SessionArchiveFailure("Archive exceeds maximum uncompressed size", "E_INVALID")
                                }
                                if (entry.method == ZipEntry.DEFLATED &&
                                    actualBytes > RATIO_THRESHOLD_BYTES &&
                                    (entry.compressedSize <= 0L || actualBytes > MAX_EXPANSION_RATIO * entry.compressedSize)
                                ) {
                                    throw SessionArchiveFailure("Unsafe archive expansion ratio", "E_INVALID")
                                }
                                crc.update(buffer, 0, n)
                                sha.update(buffer, 0, n)
                                output.write(buffer, 0, n)
                            }
                        }
                    }

                    if (actualBytes != entry.size || crc.value != entry.crc) {
                        throw SessionArchiveFailure("Archive failed integrity check", "E_INVALID")
                    }

                    val digestHex = sha.digest().joinToString("") { "%02x".format(it) }
                    result[name] = SessionArchiveExtractedEntry(name, outPath.toFile(), actualBytes, digestHex)
                }

                if (count < 2) throw SessionArchiveFailure("Incomplete archive", "E_INVALID")
            }
            return result
        } catch (error: Exception) {
            for (path in createdFiles.asReversed()) runCatching { Files.deleteIfExists(path) }
            for (dir in createdDirs.asReversed()) runCatching { Files.deleteIfExists(dir) }
            if (error is SessionArchiveFailure) throw error
            throw SessionArchiveFailure("Could not extract archive", "E_INVALID")
        }
    }
}
