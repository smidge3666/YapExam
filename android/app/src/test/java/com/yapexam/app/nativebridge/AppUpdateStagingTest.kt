package com.yapexam.app.nativebridge

import java.io.File
import java.io.IOException
import java.security.MessageDigest
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class AppUpdateStagingTest {
    @get:Rule val cache = TemporaryFolder()
    private val staging by lazy { AppUpdateStaging(cache.root) }
    private val directory get() = File(cache.root, "apk-updates")
    private val bytes = ByteArray(70000) { it.toByte() }
    private val hash = MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

    @Test fun validatesEveryRedirectDestination() {
        val path = "/smidge3666/YapExam/releases/download/v1.0.0/file.apk"
        for (url in listOf("https://github.com$path", "https://objects.githubusercontent.com/file",
            "https://release-assets.githubusercontent.com/file?sig=temporary")) {
            assertTrue(AppUpdateStaging.isTrustedUpdateUrl(url))
        }
        for (url in listOf("http://github.com$path", "https://user:pass@github.com$path", "https://@github.com$path",
            "https://github.com.evil.test$path", "https://github.com:8080$path", "https://api.github.com$path",
            "https://github.com/other/repo/releases/a", "https://github.com$path/../other",
            "https://github.com$path/%2e%2e/other", "https://github.com$path%2F..", "file:///tmp/file.apk")) {
            assertFalse(AppUpdateStaging.isTrustedUpdateUrl(url))
        }
    }

    @Test fun boundsRedirectsAndChecksResolvedLocations() {
        val start = "https://github.com/smidge3666/YapExam/releases/download/v1/app.apk"
        val asset = "https://release-assets.githubusercontent.com/file?temporary=example"
        assertEquals(asset, AppUpdateStaging.redirect(start, asset, 4))
        assertEquals(start, AppUpdateStaging.redirect(start, "app.apk", 0))
        assertThrows(UpdateFailure::class.java) { AppUpdateStaging.redirect(start, asset, 5) }
        for (bad in listOf("//foreign.example/file", "/other/repo/releases/x", "http://objects.githubusercontent.com/a",
            "https://user@release-assets.githubusercontent.com/a")) {
            assertThrows(UpdateFailure::class.java) { AppUpdateStaging.redirect(start, bad, 1) }
        }
    }

    @Test fun promotesOnlyVerifiedBytesAndDetectsChanges() {
        var count = 0L
        val apk = staging.stage("../../v1\\foo", hash.uppercase(), bytes.inputStream(), -1) {
            assertTrue(directory.listFiles()!!.single().name.endsWith(".part"))
            count = it
        }
        assertEquals(bytes.size.toLong(), count)
        assertEquals(directory, apk.file.canonicalFile.parentFile)
        assertTrue(apk.file.name.matches(Regex("yapexam-[a-zA-Z0-9_-]+[.]apk")))
        assertTrue(staging.matches(apk))
        apk.file.writeText("changed")
        assertFalse(staging.matches(apk))
        apk.file.delete()
        assertFalse(staging.matches(apk))
    }

    @Test fun digestFailureAndCancelDeletePartialFile() {
        for (bad in listOf("f".repeat(64), "", "nonsense")) {
            assertEquals("E_UPDATE_DIGEST", assertThrows(UpdateFailure::class.java) {
                staging.stage("test", bad, bytes.inputStream(), -1) {}
            }.code)
        }
        assertThrows(IOException::class.java) {
            staging.stage("test", hash, bytes.inputStream(), -1) { throw IOException() }
        }
        assertTrue(directory.listFiles()!!.isEmpty())
    }

    @Test fun rejectsOversizeDownloads() {
        assertEquals(256L * 1024 * 1024, AppUpdateStaging.MAX_APK_BYTES)
        assertEquals("E_UPDATE_SIZE", assertThrows(UpdateFailure::class.java) {
            staging.stage("test", hash, bytes.inputStream(), AppUpdateStaging.MAX_APK_BYTES + 1) {}
        }.code)
        assertFalse(directory.exists())
    }

    @Test fun cleansOnlyAbandonedOrObsoleteFiles() {
        directory.mkdir()
        for (name in listOf("a.part", "old.apk", "same.apk", "new.apk", "stale.apk", "unrelated")) {
            File(directory, name).writeText("example")
        }
        File(directory, "stale.apk").setLastModified(System.currentTimeMillis() - 86_401_000)
        staging.cleanup(5) { when (it.name) { "old.apk" -> 3L; "same.apk" -> 5L; else -> 6L } }
        assertEquals(setOf("new.apk", "unrelated"), directory.list()!!.toSet())
    }
}
