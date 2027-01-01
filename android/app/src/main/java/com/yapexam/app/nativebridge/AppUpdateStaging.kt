package com.yapexam.app.nativebridge

import java.io.File
import java.io.InputStream
import java.net.URI
import java.nio.file.Files
import java.nio.file.LinkOption.NOFOLLOW_LINKS
import java.nio.file.StandardCopyOption.ATOMIC_MOVE
import java.nio.file.StandardCopyOption.REPLACE_EXISTING
import java.security.MessageDigest

internal class UpdateFailure(val code: String) : Exception()

internal class AppUpdateStaging(cacheDir: File) {
    private val directory = File(cacheDir, "apk-updates")

    companion object {
        const val MAX_APK_BYTES = 256L * 1024 * 1024
        const val MAX_REDIRECTS = 5
        private const val MAX_AGE = 24L * 60 * 60 * 1000
        private val sha256 = Regex("[0-9a-fA-F]{64}")
        private val unsafePath = Regex("%(?:2e|2f|5c|25)|(?:^|/)\\.{1,2}(?:/|$)", RegexOption.IGNORE_CASE)

        fun isTrustedUpdateUrl(url: String): Boolean = try {
            val uri = URI(url)
            val host = uri.host?.lowercase()
            uri.scheme.equals("https", true) && uri.rawUserInfo == null && uri.rawFragment == null &&
                (uri.port == -1 || uri.port == 443) && !unsafePath.containsMatchIn(uri.rawPath) &&
                when (host) {
                    "github.com" -> uri.rawPath.startsWith("/smidge3666/YapExam/releases/", ignoreCase = true)
                    "objects.githubusercontent.com", "release-assets.githubusercontent.com" -> true
                    else -> false
                }
        } catch (_: Exception) { false }

        fun redirect(from: String, location: String, followed: Int): String {
            if (followed >= MAX_REDIRECTS) throw UpdateFailure("E_UPDATE_URL")
            val next = try { URI(from).resolve(location).toString() }
                catch (_: Exception) { throw UpdateFailure("E_UPDATE_URL") }
            if (!isTrustedUpdateUrl(next)) throw UpdateFailure("E_UPDATE_URL")
            return next
        }

        fun fileName(tag: String): String {
            val safe = tag.take(128).replace(Regex("[^a-zA-Z0-9_-]"), "_")
            return "yapexam-$safe.apk"
        }
    }

    data class Verified(val file: File, val sha256: String)

    private fun digest(input: InputStream, write: (ByteArray, Int, Long) -> Unit): String {
        val hash = MessageDigest.getInstance("SHA-256")
        val buffer = ByteArray(32 * 1024)
        var size = 0L
        while (true) {
            val count = input.read(buffer)
            if (count < 0) break
            size += count
            if (size > MAX_APK_BYTES) throw UpdateFailure("E_UPDATE_SIZE")
            hash.update(buffer, 0, count)
            write(buffer, count, size)
        }
        if (size == 0L) throw UpdateFailure("E_UPDATE_DIGEST")
        return hash.digest().joinToString("") { "%02x".format(it) }
    }

    fun stage(tag: String, expected: String, input: InputStream, length: Long, progress: (Long) -> Unit): Verified {
        if (!sha256.matches(expected)) throw UpdateFailure("E_UPDATE_DIGEST")
        if (length > MAX_APK_BYTES) throw UpdateFailure("E_UPDATE_SIZE")
        directory.mkdirs()
        check(directory.isDirectory && !Files.isSymbolicLink(directory.toPath()))
        val file = File(directory, fileName(tag))
        val part = File.createTempFile("apk-", ".part", directory)
        try {
            val actual = part.outputStream().use { out ->
                digest(input) { buffer, count, size ->
                    out.write(buffer, 0, count)
                    progress(size)
                }
            }
            if (!actual.equals(expected, true)) throw UpdateFailure("E_UPDATE_DIGEST")
            Files.move(part.toPath(), file.toPath(), ATOMIC_MOVE, REPLACE_EXISTING)
            return Verified(file, actual)
        } finally {
            part.delete()
        }
    }

    fun exists(apk: Verified) = apk.file.parentFile == directory && !Files.isSymbolicLink(directory.toPath()) &&
        Files.isRegularFile(apk.file.toPath(), NOFOLLOW_LINKS) && apk.file.length() in 1..MAX_APK_BYTES

    fun matches(apk: Verified) = exists(apk) && apk.file.inputStream().use { digest(it) { _, _, _ -> } } == apk.sha256

    fun cleanup(currentCode: Long, archiveCode: (File) -> Long?) {
        if (Files.isSymbolicLink(directory.toPath())) return
        val cutoff = System.currentTimeMillis() - MAX_AGE
        for (file in directory.listFiles().orEmpty()) {
            if (!Files.isRegularFile(file.toPath(), NOFOLLOW_LINKS)) continue
            if (file.extension == "part" || file.extension == "apk" &&
                (file.lastModified() < cutoff || (archiveCode(file) ?: 0L) <= currentCode)) file.delete()
        }
    }
}
