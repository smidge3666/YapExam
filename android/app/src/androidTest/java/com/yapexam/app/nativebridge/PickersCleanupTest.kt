package com.yapexam.app.nativebridge

import android.content.ContextWrapper
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files
import java.nio.file.LinkOption

@RunWith(AndroidJUnit4::class)
class PickersCleanupTest {
    @Test
    fun cleanupDoesNotCreateWorkspaceAndOnlyRemovesRegularStagedFiles() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val fixture = Files.createTempDirectory(context.cacheDir.toPath(), "staged-cleanup-")
        val isolated = object : ContextWrapper(context) {
            override fun getFilesDir(): File = fixture.toFile()
        }
        val pickers = PickersBridge(isolated)
        try {
            val root = fixture.resolve("yapexam-v3")
            val staged = root.resolve(".staged-picks")
            pickers.cleanupStagedPicks()
            assertFalse(Files.exists(root, LinkOption.NOFOLLOW_LINKS))

            Files.createDirectories(staged)
            val old = Files.write(staged.resolve("old.pdf"), byteArrayOf(1))
            val kept = Files.write(root.resolve("question.pdf"), byteArrayOf(2))
            val exports = Files.createDirectories(root.resolve(".exports"))
            val json = Files.write(exports.resolve("export.json"), byteArrayOf(3))
            val directory = Files.createDirectory(staged.resolve("nested"))
            val child = Files.write(directory.resolve("kept.pdf"), byteArrayOf(4))
            val link = Files.createSymbolicLink(staged.resolve("link.pdf"), kept)
            pickers.cleanupStagedPicks()
            assertFalse(Files.exists(old, LinkOption.NOFOLLOW_LINKS))
            assertTrue(Files.exists(kept))
            assertTrue(Files.exists(json))
            assertTrue(Files.exists(child))
            assertTrue(Files.isSymbolicLink(link))

            // A symlink standing in for the staging directory must be ignored.
            Files.delete(link)
            Files.delete(child)
            Files.delete(directory)
            Files.delete(staged)
            Files.createSymbolicLink(staged, exports)
            pickers.cleanupStagedPicks()
            assertTrue(Files.exists(json))
            assertTrue(Files.isSymbolicLink(staged))
        } finally {
            pickers.close()
            Files.walk(fixture).use { paths ->
                paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
            }
        }
    }
}
