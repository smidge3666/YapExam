package com.yapexam.app.nativebridge

import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.io.DataInputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.StandardCopyOption
import java.nio.file.Path
import java.nio.file.attribute.PosixFilePermissions
import java.security.MessageDigest

/** Only preserve the CLI's own opaque sign-in files. Each CLI gets a fresh
 * private home. No conversation, agent, hook, settings or paper is restored. */
internal class AgyProfile(
    private val file: File,
    private val seal: (ByteArray) -> ByteArray,
    private val unseal: (ByteArray) -> ByteArray,
) {
    private val names = listOf(
        "antigravity-cli/antigravity-oauth-token",
        "antigravity-cli/antigravity-oauth-token-unified",
        "antigravity-cli/antigravity-oauth-token-unified-session",
        "antigravity-unified-session",
    )
    private var revision = 0L
    private var profileDigest: ByteArray? = null

    private fun writePrivate(target: File, bytes: ByteArray) {
        val path = target.toPath()
        if ("posix" in path.fileSystem.supportedFileAttributeViews()) {
            Files.createFile(path, PosixFilePermissions.asFileAttribute(PosixFilePermissions.fromString("rw-------")))
        } else {
            Files.createFile(path)
        }
        target.writeBytes(bytes)
    }

    @Synchronized
    fun restore(gemini: File): Long {
        if (file.exists()) {
            val raw = unseal(file.readBytes())
            val input = DataInputStream(ByteArrayInputStream(raw))
            for (name in names) {
                val size = input.readInt()
                if (size == -1) continue
                require(size in 0..MAX_FILE)
                writePrivate(File(gemini, name), ByteArray(size).also { input.readFully(it) })
            }
            require(input.read() == -1)
            profileDigest = MessageDigest.getInstance("SHA-256").digest(raw)
        } else {
            profileDigest = null
        }
        return revision
    }

    // Late parallel turns cannot replace a newer login or token refresh.
    @Synchronized
    fun save(gemini: File, expected: Long? = null) {
        if (expected != null && expected != revision) return
        val bytes = ByteArrayOutputStream()
        var present = false
        DataOutputStream(bytes).use { output ->
            for (name in names) {
                val entry = File(gemini, name)
                if (!Files.exists(entry.toPath(), LinkOption.NOFOLLOW_LINKS)) {
                    output.writeInt(-1)
                    continue
                }
                require(Files.isRegularFile(entry.toPath(), LinkOption.NOFOLLOW_LINKS) && entry.length() <= MAX_FILE)
                val data = entry.readBytes()
                if (!name.endsWith("session") && data.isNotEmpty()) present = true
                output.writeInt(data.size)
                output.write(data)
            }
        }
        if (!present && expected != null) return
        check(present)
        val raw = bytes.toByteArray()
        val digest = MessageDigest.getInstance("SHA-256").digest(raw)
        if (expected != null && digest.contentEquals(profileDigest)) return
        file.parentFile?.mkdirs()
        val tmp = File(file.parentFile, file.name + ".new")
        try {
            Files.deleteIfExists(tmp.toPath()) // Interrupted previous write.
            writePrivate(tmp, seal(raw))
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
            profileDigest = digest
            revision++
        } finally { tmp.delete() }
    }

    private companion object { const val MAX_FILE = 256 * 1024 }
}

internal fun verifyAgy(binary: File) {
    val digest = MessageDigest.getInstance("SHA-256")
    binary.inputStream().use { input ->
        val buffer = ByteArray(128 * 1024)
        while (true) {
            val n = input.read(buffer)
            if (n == -1) break
            digest.update(buffer, 0, n)
        }
    }
    check(digest.digest().joinToString("") { "%02x".format(it) } ==
        "6cc7a712bcb3bc50e54bbb269cb247bdab5421b3e485ae377a54c5409f972e8b")
}

private val loginLink = Regex("""https://[^\s"'<>]+(?=\s)""")

internal fun agyLoginUrl(text: String): String? =
    loginLink.findAll(text).map { it.value }.firstOrNull {
        val url = runCatching { java.net.URI(it) }.getOrNull()
        url != null && url.host in setOf("accounts.google.com", "antigravity.google") &&
            url.rawUserInfo == null && url.port in setOf(-1, 443)
    }


// Do not follow symlinks created below an ephemeral CLI home.
internal fun removeRun(root: File) {
    Files.walk(root.toPath()).use { paths ->
        paths.sorted(Comparator.reverseOrder<Path>()).forEach { Files.deleteIfExists(it) }
    }
}
