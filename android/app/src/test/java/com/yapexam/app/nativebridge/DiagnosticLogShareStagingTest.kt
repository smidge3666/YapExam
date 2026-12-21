package com.yapexam.app.nativebridge

import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.attribute.FileTime
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class DiagnosticLogShareStagingTest {
    private lateinit var root: Path
    private lateinit var directory: Path
    private lateinit var staging: DiagnosticLogShareStaging
    private var clock = 1_800_000_000_000L
    private var elapsed = 1000L

    @Before
    fun setUp() {
        root = Files.createTempDirectory("log-share-test")
        directory = root.resolve(DiagnosticLogShareStaging.DIRECTORY)
        staging = DiagnosticLogShareStaging(root.toFile(), now = { clock }, elapsed = { elapsed })
    }

    @After
    fun tearDown() {
        staging.close()
        Files.walk(root).use { paths -> paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) } }
    }

    private fun entries(): List<Path> = Files.newDirectoryStream(directory).use { it.toList() }

    private fun failure(code: String, action: () -> Unit) {
        val error = assertThrows(LogShareFailure::class.java) { action() }
        assertEquals(code, error.code)
    }

    @Test
    fun singleFlightAtomicPublishAndDelayedRead() {
        val first = staging.begin("../../private/agent-log.JSON")
        failure("E_BUSY") { staging.begin("second.json") }
        staging.write(first, "[".toByteArray())
        staging.write(first, "]".toByteArray())
        assertEquals(listOf("$first.tmp"), entries().map { it.fileName.toString() })
        val completed = staging.publish(first)
        assertEquals(directory, completed.toPath().parent)
        assertTrue(completed.name.endsWith("-$first.json"))
        assertEquals("[]", completed.readText())
        assertEquals(listOf(completed.toPath()), entries())
        failure("E_BUSY") { staging.begin("second.json") }
        assertEquals(completed, staging.claim(first))
        staging.abort(first)

        val second = staging.begin("agent-log.json")
        assertNotEquals(first, second)
        failure("E_SHARE_STALE") { staging.write(first, byteArrayOf(9)) }
        staging.abort(first)
        staging.write(second, "{}".toByteArray())
        val other = staging.publish(second)
        assertEquals(other, staging.claim(second))
        assertNotEquals(completed, other)
        assertEquals("[]", completed.readText())
        assertEquals("{}", other.readText())
    }

    @Test
    fun ankiPackageKeepsItsExtensionAndExpires() {
        val id = staging.begin("YapExam.apkg")
        val bytes = byteArrayOf(80, 75, 0, -1)
        staging.write(id, bytes)
        val target = staging.publish(id)
        assertEquals("YapExam-$id.apkg", target.name)
        assertEquals(target, staging.claim(id))
        assertArrayEquals(bytes, target.readBytes())
        clock += DiagnosticLogShareStaging.RETENTION_MS + 1
        staging.expireCompleted()
        assertFalse(target.exists())
    }

    @Test
    fun capRejectsBeforeWriteAndDeletesEntirePartialExport() {
        val id = staging.begin("agent-log.json")
        val chunk = ByteArray(DiagnosticLogShareStaging.MAX_CHUNK_BYTES)
        repeat((DiagnosticLogShareStaging.MAX_BYTES / chunk.size).toInt()) { staging.write(id, chunk) }
        assertEquals(DiagnosticLogShareStaging.MAX_BYTES, Files.size(entries().single()))
        failure("E_SHARE_TOO_LARGE") { staging.write(id, byteArrayOf(1)) }
        assertTrue(entries().isEmpty())
        failure("E_SHARE_STALE") { staging.publish(id) }

        val next = staging.begin("agent-log.json")
        failure("E_SHARE_TOO_LARGE") { staging.write(next, ByteArray(chunk.size + 1)) }
        assertTrue(entries().isEmpty())
    }

    @Test
    fun abortAndCloseRemoveUnclaimedExportsButNeverClaimedFiles() {
        val writing = staging.begin("agent-log.json")
        staging.write(writing, byteArrayOf(1))
        staging.abort(writing)
        staging.abort(writing)
        assertTrue(entries().isEmpty())

        val pending = staging.begin("agent-log.json")
        staging.write(pending, byteArrayOf(2))
        val file = staging.publish(pending)
        staging.abort(pending)
        assertNull(staging.claim(pending))
        assertFalse(file.exists())

        val shared = staging.begin("agent-log.json")
        val retained = staging.publish(shared)
        assertEquals(retained, staging.claim(shared))
        val unclaimed = staging.begin("agent-log.json")
        val incomplete = staging.publish(unclaimed)
        staging.close()
        assertFalse(incomplete.exists())
        assertTrue(retained.exists())
        failure("E_SHARE") { staging.begin("agent-log.json") }
    }

    @Test
    fun abandonmentSweepRecoversBothPartialAndPublishedWriters() {
        for (publish in listOf(false, true)) {
            val old = staging.begin("abandoned.json")
            staging.write(old, "[]".toByteArray())
            if (publish) staging.publish(old)
            assertEquals(1, entries().size)
            clock += 2 * DiagnosticLogShareStaging.RETENTION_MS
            elapsed += 2 * DiagnosticLogShareStaging.RETENTION_MS
            staging.expireCompleted()
            assertTrue(entries().isEmpty())

            val replacement = staging.begin("replacement.json")
            failure("E_SHARE_STALE") { staging.write(old, byteArrayOf(9)) }
            failure("E_SHARE_STALE") { staging.publish(old) }
            assertNull(staging.claim(old))
            staging.abort(old)
            failure("E_BUSY") { staging.begin("overlap.json") }
            staging.write(replacement, "{}".toByteArray())
            assertEquals("{}", staging.publish(replacement).readText())
            staging.abort(replacement)
        }
    }

    @Test
    fun beginChecksElapsedInactivityAndActualProgressRefreshesDeadline() {
        val old = staging.begin("old.json")
        clock += 2 * DiagnosticLogShareStaging.RETENTION_MS
        elapsed += DiagnosticLogShareStaging.INACTIVITY_MS - 1
        failure("E_BUSY") { staging.begin("overlap.json") }
        staging.write(old, byteArrayOf(1))
        elapsed += DiagnosticLogShareStaging.INACTIVITY_MS - 1
        failure("E_BUSY") { staging.begin("overlap.json") }
        val pending = staging.publish(old)
        elapsed += DiagnosticLogShareStaging.INACTIVITY_MS - 1
        failure("E_BUSY") { staging.begin("overlap.json") }
        elapsed += 1
        val next = staging.begin("next.json")
        assertFalse(pending.exists())
        staging.write(next, byteArrayOf(2))
        elapsed += DiagnosticLogShareStaging.INACTIVITY_MS
        // A late chunk cannot revive an expired owner, even before the sweep.
        failure("E_SHARE_STALE") { staging.write(next, byteArrayOf(3)) }
        assertTrue(entries().isEmpty())
    }

    @Test
    fun documentResetDiscardsUnclaimedFilesAndPreservesClaimedRetention() {
        val first = staging.begin("claimed.json")
        staging.write(first, "[]".toByteArray())
        val retained = staging.publish(first)
        assertEquals(retained, staging.claim(first))
        for (publish in listOf(false, true)) {
            val abandoned = staging.begin("abandoned.json")
            staging.write(abandoned, "{}".toByteArray())
            if (publish) staging.publish(abandoned)
            staging.resetDocument()
            assertEquals(listOf(retained.toPath()), entries())
            val next = staging.begin("next.json")
            staging.abort(abandoned)
            assertNull(staging.claim(abandoned))
            failure("E_BUSY") { staging.begin("overlap.json") }
            staging.abort(next)
            assertEquals("[]", retained.readText())
        }
        elapsed += DiagnosticLogShareStaging.INACTIVITY_MS
        staging.expireCompleted()
        assertEquals("[]", retained.readText())
        clock += DiagnosticLogShareStaging.RETENTION_MS
        staging.expireCompleted()
        assertFalse(retained.exists())
    }

    @Test
    fun coldCleanupExpiresCompletedFilesWithoutFollowingSymlinks() {
        staging.cleanup()
        assertFalse(Files.exists(directory))
        Files.createDirectory(directory)
        val abandoned = Files.write(directory.resolve("abandoned.tmp"), byteArrayOf(1))
        val expired = Files.write(directory.resolve("expired.json"), byteArrayOf(2))
        Files.setLastModifiedTime(expired, FileTime.fromMillis(clock - DiagnosticLogShareStaging.RETENTION_MS))
        val fresh = Files.write(directory.resolve("fresh.json"), byteArrayOf(3))
        Files.setLastModifiedTime(fresh, FileTime.fromMillis(clock))
        val outside = Files.write(root.resolve("outside.json"), byteArrayOf(4))
        val link = Files.createSymbolicLink(directory.resolve("link.tmp"), outside)
        val nested = Files.createDirectory(directory.resolve("nested.tmp"))
        staging.cleanup()
        assertFalse(Files.exists(abandoned))
        assertFalse(Files.exists(expired))
        assertTrue(Files.exists(fresh))
        assertTrue(Files.isSymbolicLink(link))
        assertTrue(Files.exists(nested))
        assertArrayEquals(byteArrayOf(4), Files.readAllBytes(outside))

        clock += DiagnosticLogShareStaging.RETENTION_MS
        val id = staging.begin("agent-log.json")
        assertFalse(Files.exists(fresh))
        staging.abort(id)
    }

    @Test
    fun rejectsSymlinkShareDirectoryWithoutTouchingTarget() {
        val outside = Files.createDirectory(root.resolve("outside"))
        val original = Files.write(outside.resolve("preserve.tmp"), byteArrayOf(1))
        Files.createSymbolicLink(directory, outside)
        staging.cleanup()
        assertThrows(java.io.IOException::class.java) { staging.begin("agent-log.json") }
        assertArrayEquals(byteArrayOf(1), Files.readAllBytes(original))
    }
}
