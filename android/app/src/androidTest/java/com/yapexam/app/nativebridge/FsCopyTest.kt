package com.yapexam.app.nativebridge

import android.content.ContextWrapper
import android.system.Os
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File
import java.nio.file.Files

@RunWith(AndroidJUnit4::class)
class FsCopyTest {
    @Test
    fun copyIsConfinedPreservesModeAndLeavesDestinationOnFailure() {
        val context = InstrumentationRegistry.getInstrumentation().targetContext
        val directory = Files.createTempDirectory(context.cacheDir.toPath(), "copy-").toFile()
        val fs = FsBridge(object : ContextWrapper(context) {
            override fun getFilesDir(): File = directory
        })
        val root = FsBridge.DATA_ROOT
        fun copy(from: String, to: String) = NativeOAuthFixtureCall(
            JSObject().put("from", from).put("to", to).put("mode", 384)
        ).also { fs.fsCopyFile(it) }
        try {
            val source = fs.prepareDatabaseFile("$root/picked.pdf")
            val target = fs.resolve("$root/target.pdf")
            val bytes = ByteArray(3 * 65536 + 7) { it.toByte() }
            source.writeBytes(bytes)
            target.writeText("old")
            Os.chmod(target.path, 416)
            copy("$root/picked.pdf", "$root/target.pdf").await()
            assertEquals(416, Os.stat(target.path).st_mode and 511)
            assertArrayEquals(bytes, target.readBytes())
            assertArrayEquals(bytes, source.readBytes())
            Os.symlink(source.path, File(source.parentFile, "link").path)
            copy("$root/link", "$root/target.pdf").awaitRejected("EACCES")
            copy("$root/picked.pdf", "$root/../escape").awaitRejected("EACCES")
            copy("$root/missing", "$root/target.pdf").awaitRejected("ENOENT")
            assertArrayEquals(bytes, target.readBytes())
        } finally {
            directory.deleteRecursively()
        }
    }
}
