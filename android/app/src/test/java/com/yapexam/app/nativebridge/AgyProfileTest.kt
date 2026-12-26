package com.yapexam.app.nativebridge

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.*
import org.junit.Test

class AgyProfileTest {
    private val root = Files.createTempDirectory("agy-test").toFile()
    private val file = File(root, "sealed")
    private val profile = AgyProfile(file, { it.reversedArray() }, { it.reversedArray() })
    private fun home(name: String) = File(root, name).also { File(it, "antigravity-cli").mkdirs() }
    private fun session(home: File) = File(home, "antigravity-cli/antigravity-oauth-token-unified")

    @After fun cleanup() { root.deleteRecursively() }

    @Test fun onlyCliSessionFilesAreRestoredAndLateTurnsCannotReplaceANewLogin() {
        val login = home("login")
        session(login).writeText("synthetic")
        File(login, "antigravity-cli/antigravity-oauth-token-unified-session").createNewFile()
        File(login, "antigravity-cli/settings.json").writeText("untrusted")
        File(login, "paper").writeText("private")
        profile.save(login)
        assertFalse(file.readText().contains("synthetic"))
        val turn = home("turn")
        val revision = profile.restore(turn)
        assertEquals("synthetic", session(turn).readText())
        assertTrue(File(turn, "antigravity-cli/antigravity-oauth-token-unified-session").isFile)
        assertFalse(File(turn, "antigravity-cli/settings.json").exists())
        assertFalse(File(turn, "paper").exists())
        session(login).writeText("new login")
        profile.save(login)
        session(turn).writeText("old refresh")
        profile.save(turn, revision)
        val next = home("next")
        profile.restore(next)
        assertEquals("new login", session(next).readText())
    }

    @Test fun missingSessionOrKeystoreFailurePreservesPreviousSignIn() {
        val initial = home("first")
        session(initial).writeText("existing")
        profile.save(initial)
        val previous = file.readBytes()
        assertThrows(IllegalStateException::class.java) { profile.save(home("empty")) }
        val failing = AgyProfile(file, { error("Unavailable") }, { error("Unavailable") })
        assertThrows(IllegalStateException::class.java) { failing.save(initial) }
        assertThrows(IllegalStateException::class.java) { failing.restore(home("locked")) }
        assertArrayEquals(previous, file.readBytes())
    }

    @Test fun loginRequiresACompleteHttpsUrlAtAnAllowedHost() {
        val url = "https://accounts.google.com/o/oauth2/auth?state=fixture"
        assertNull(agyLoginUrl(url))
        assertEquals(url, agyLoginUrl("Open $url\nWaiting..."))
        for (bad in listOf("http://accounts.google.com", "https://accounts.google.com.evil.test",
            "https://accounts.google.com@evil.test", "https://evil.test@accounts.google.com",
            "https://accounts.google.com:8443")) assertNull(agyLoginUrl(bad + "\n"))
    }

    @Test fun cleanupDoesNotTraverseSymlinks() {
        val unrelated = home("unrelated")
        session(unrelated).writeText("keep")
        val run = home("run")
        Files.createSymbolicLink(File(run, "link").toPath(), unrelated.toPath())
        removeRun(run)
        assertFalse(run.exists())
        assertEquals("keep", session(unrelated).readText())
    }

    @Test fun rejectsUnexpectedExecutableBytes() {
        val binary = File(root, "fixture").apply { writeText("synthetic") }
        assertThrows(IllegalStateException::class.java) { verifyAgy(binary) }
    }
}
