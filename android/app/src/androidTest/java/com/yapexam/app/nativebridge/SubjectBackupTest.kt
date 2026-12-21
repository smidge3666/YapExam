package com.yapexam.app.nativebridge

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.file.Files
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class SubjectBackupTest {
    private val id = "a".repeat(32)
    private val path = "subjects/$id/subject.json"
    private fun subject(model: String) = """{"id":"$id","settings":{"schemaId":"science","customModels":[{"modelId":"keep"}],
        "roleOverrides":{},"pluginRoleOverrides":{"plugin:tools:ask":{"model":{"providerId":"p","modelId":"$model"}}}}}"""

    private fun fixture(test: (File, File) -> Unit) {
        val cache = InstrumentationRegistry.getInstrumentation().targetContext.cacheDir.canonicalFile
        val dir = Files.createTempDirectory(cache.toPath(), "subject-").toFile()
        try {
            val snapshot = File(dir, "snapshot").apply { writeText(subject("remote")) }
            test(snapshot, File(dir, "local"))
        } finally { dir.deleteRecursively() }
    }

    @Test fun exportStripsOnlyPluginRouting() = fixture { snapshot, _ ->
        projectSubject(path, snapshot)
        val settings = strictObject(snapshot.readText()).getJSONObject("settings")
        assertFalse(settings.has("pluginRoleOverrides"))
        assertEquals("science", settings.getString("schemaId"))
        assertEquals("keep", settings.getJSONArray("customModels").getJSONObject(0).getString("modelId"))
        assertTrue(settings.has("roleOverrides"))
    }

    @Test fun restoreIgnoresIncomingAssignmentsAndKeepsMatchingLocalOnes() = fixture { snapshot, local ->
        projectSubject(path, snapshot, local)
        assertFalse(snapshot.readText().contains("pluginRoleOverrides"))
        snapshot.writeText(subject("remote"))
        local.writeText(subject("local").replace("science", "math"))
        projectSubject(path, snapshot, local)
        val settings = strictObject(snapshot.readText()).getJSONObject("settings")
        assertEquals("science", settings.getString("schemaId"))
        assertEquals("local", settings.getJSONObject("pluginRoleOverrides").getJSONObject("plugin:tools:ask")
            .getJSONObject("model").getString("modelId"))
        assertFalse(snapshot.readText().contains("remote"))
        local.writeText(subject("wrong").replace(id, "b".repeat(32)))
        assertThrows(IllegalArgumentException::class.java) { projectSubject(path, snapshot, local) }
    }
}
