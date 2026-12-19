package com.yapexam.app.nativebridge

import org.junit.Assert.*
import org.junit.Test
import java.util.UUID

class BackupPathPolicyTest {
    private val sub = "a".repeat(32)
    private val ses = "b".repeat(32)
    private val base = "subjects/$sub/sessions/$ses"
    private fun entry() = BackupPathPolicy.Entry("a".repeat(64), 123)
    private fun manifest(files: Map<String, BackupPathPolicy.Entry>) = BackupPathPolicy.Manifest(
        UUID.randomUUID().toString(), 1, "2026-01-01T00:00:00Z", "1", files, false)

    @Test fun exclusionsAndTraversal() {
        listOf("keys/key", "plugins/a/index.js", "plugins.json", "providers.json", "settings.json",
            "$base/../session.json", "/$base/question.pdf", "$base/cover-thumb.png", "agents/other.md",
            "schemas/../agents/vision.md", "schemas/a\\b.md").forEach { assertEquals(it, 0L, BackupPathPolicy.limit(it)) }
        assertEquals(200L * 1024 * 1024, BackupPathPolicy.limit("$base/question.pdf"))
        assertEquals("Test  X", BackupPathPolicy.folderLabel("Test/\nX"))
    }

    @Test fun pruningUsesOnlySupersededManifestEntries() {
        val expired = entry()
        val keep = entry()
        val old = manifest(mapOf("agents/vision.md" to expired, "agents/grader.md" to keep))
        val current = manifest(mapOf("agents/grader.md" to keep))
        assertTrue(BackupPathPolicy.expiredObjects(listOf(old), current).isEmpty())
        assertEquals(setOf(expired.name), BackupPathPolicy.expiredObjects(listOf(current, old), manifest(emptyMap())))
    }

    @Test fun sessionRequiresBothParentsAndBoundedFiles() {
        val files = mutableMapOf("$base/question.pdf" to entry(), "$base/session.json" to entry())
        assertThrows(IllegalArgumentException::class.java) { manifest(files).validate() }
        files["subjects/$sub/subject.json"] = entry()
        manifest(files).validate()
        files["agents/vision.md"] = entry().copy(size = 512 * 1024L + 1)
        assertThrows(IllegalArgumentException::class.java) { manifest(files).validate() }
    }
}
