package com.yapexam.app.nativebridge

import java.io.File
import java.nio.file.Files
import java.nio.file.attribute.PosixFilePermissions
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

    @Test fun unchangedCloseUsesTheDigestFromRestoreOrLastSuccessfulSave() {
        val login = home("login")
        session(login).writeText("existing")
        profile.save(login)
        var seals = 0
        var unseals = 0
        val reopened = AgyProfile(file, { seals++; it.reversedArray() }, { unseals++; it.reversedArray() })
        val turn = home("turn")
        val revision = reopened.restore(turn)
        reopened.save(turn, revision)
        assertEquals(1, unseals)
        assertEquals(0, seals)
        session(turn).writeText("refreshed")
        reopened.save(turn, revision)
        reopened.save(turn, revision + 1)
        assertEquals(1, unseals)
        assertEquals(1, seals)
    }

    @Test fun sealedAndRestoredFilesAreOwnerOnly() {
        org.junit.Assume.assumeTrue("posix" in root.toPath().fileSystem.supportedFileAttributeViews())
        val sealed = File(root, "private/agy.sealed")
        val store = AgyProfile(sealed, { it.reversedArray() }, { it.reversedArray() })
        val login = home("login")
        val names = listOf("antigravity-cli/antigravity-oauth-token",
            "antigravity-cli/antigravity-oauth-token-unified",
            "antigravity-cli/antigravity-oauth-token-unified-session", "antigravity-unified-session")
        names.forEach { File(login, it).writeText("synthetic") }
        store.save(login)
        val turn = home("turn")
        store.restore(turn)
        for (target in listOf(sealed) + names.map { File(turn, it) }) {
            assertEquals(PosixFilePermissions.fromString("rw-------"), Files.getPosixFilePermissions(target.toPath()))
        }
    }

    @Test fun stoppedOrUnsuccessfulAcpCannotOverwriteCredentials() {
        val login = home("login")
        session(login).writeText("original")
        profile.save(login)
        val previous = file.readBytes()
        val turn = home("turn")
        val revision = profile.restore(turn)
        session(turn).writeText("modified")
        val stopped = AgyProcess(login = false)
        stopped.stop()
        assertFalse(stopped.finishProcess(true) { profile.save(turn, revision) })
        assertFalse(AgyProcess(login = false).finishProcess(false) { profile.save(turn, revision) })
        assertArrayEquals(previous, file.readBytes())
        assertTrue(AgyProcess(login = false).finishProcess(true) { profile.save(turn, revision) })
        val next = home("next")
        profile.restore(next)
        assertEquals("modified", session(next).readText())
    }

    @Test fun refreshFailurePreservesTheCompletedTurnButLoginRequiresTheKeystore() {
        val login = home("login")
        session(login).writeText("original")
        profile.save(login)
        val previous = file.readBytes()
        var attempts = 0
        val locked = AgyProfile(file, { attempts++; error("locked") }, { it.reversedArray() })
        val turn = home("turn")
        val revision = locked.restore(turn)
        session(turn).writeText("changed")
        assertTrue(AgyProcess(login = false).finishProcess(true) { locked.save(turn, revision) })
        assertEquals(1, attempts)
        assertThrows(IllegalStateException::class.java) {
            AgyProcess(login = true).finishProcess(true) { locked.save(login) }
        }
        assertArrayEquals(previous, file.readBytes())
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
