package com.yapexam.app.nativebridge

import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import android.webkit.WebResourceRequest
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PdfRangeBridgeTest {
    private val subject = "a".repeat(32)
    private val session = "b".repeat(32)
    private val route = "https://localhost/_yapexam_pdf/$subject/$session?slot=question"
    private val bytes = ByteArray(1024) { (it % 251).toByte() }
    private lateinit var fixture: File
    private lateinit var context: Context
    private lateinit var bridge: PdfRangeBridge
    private lateinit var question: File

    @Before fun setup() {
        val target = InstrumentationRegistry.getInstrumentation().targetContext
        fixture = Files.createTempDirectory(target.cacheDir.toPath(), "pdf-range-").toFile()
        context = object : ContextWrapper(target) {
            override fun getFilesDir(): File = fixture
        }
        bridge = PdfRangeBridge(context)
        question = workspaceFile(context, "subjects", subject, "sessions", session, "question.pdf")
        check(question.parentFile!!.mkdirs())
        question.writeBytes(bytes)
        File(question.parentFile, "scheme.pdf").writeBytes(byteArrayOf(9, 8, 7))
    }

    @After fun cleanup() {
        Files.walk(fixture.toPath()).use { paths ->
            paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
        }
    }

    private class Request(
        private val address: String,
        private val verb: String = "GET",
        private val headers: Map<String, String> = emptyMap()
    ) : WebResourceRequest {
        override fun getUrl(): Uri = Uri.parse(address)
        override fun getMethod(): String = verb
        override fun getRequestHeaders(): Map<String, String> = headers
        override fun isForMainFrame(): Boolean = false
        override fun isRedirect(): Boolean = false
        override fun hasGesture(): Boolean = false
    }

    @Test fun fullFetchBothSlots() {
        val response = bridge.intercept(Request(route))!!
        assertEquals(200, response.statusCode)
        assertEquals("application/pdf", response.mimeType)
        assertEquals("1024", response.responseHeaders["Content-Length"])
        assertEquals("bytes", response.responseHeaders["Accept-Ranges"])
        assertEquals("no-store", response.responseHeaders["Cache-Control"])
        assertArrayEquals(bytes, response.data.use { it.readBytes() })
        val scheme = bridge.intercept(Request(route.replace("question", "scheme")))!!
        assertEquals(200, scheme.statusCode)
        assertArrayEquals(byteArrayOf(9, 8, 7), scheme.data.use { it.readBytes() })
    }

    @Test fun rangeFetchAndCancellation() {
        for ((range, start, end) in listOf(
            Triple("bytes=7-13", 7, 13), Triple("bytes=1020-", 1020, 1023),
            Triple("bytes=-5", 1019, 1023), Triple("bytes=1020-2000", 1020, 1023)
        )) {
            val response = bridge.intercept(Request(route, headers = mapOf("rAnGe" to range)))!!
            assertEquals(206, response.statusCode)
            assertEquals("bytes $start-$end/1024", response.responseHeaders["Content-Range"])
            assertEquals((end - start + 1).toString(), response.responseHeaders["Content-Length"])
            response.data.use {
                assertArrayEquals(bytes.copyOfRange(start, end + 1), it.readBytes())
                assertEquals(-1, it.read())
            }
        }
        val stream = bridge.intercept(Request(route))!!.data
        assertEquals(0, stream.read())
        stream.close()
        stream.close()
        assertEquals(-1, stream.read())
    }

    @Test fun rejectsInvalidRanges() {
        for (range in listOf("bytes=1024-", "bytes=5-2", "bytes=-0", "bytes=0-1,4-5", "items=1-2")) {
            val response = bridge.intercept(Request(route, headers = mapOf("Range" to range)))!!
            assertEquals(416, response.statusCode)
            assertEquals("bytes */1024", response.responseHeaders["Content-Range"])
            assertEquals(-1, response.data.use { it.read() })
        }
    }

    @Test fun invalidRoutesAndMissingFilesFailClosed() {
        for (invalid in listOf(
            route.replace(subject, "../$subject"), route.replace(subject, "%2e%2e"),
            route.replace(subject, "A".repeat(32)), route.replace("question", "other"), "$route&x=1"
        )) {
            val result = bridge.intercept(Request(invalid))!!
            assertEquals(400, result.statusCode)
            result.data.close()
        }
        val post = bridge.intercept(Request(route, "POST"))!!
        assertEquals(400, post.statusCode)
        post.data.close()
        assertNull(bridge.intercept(Request(route.replace("localhost", "example.invalid"))))
        assertNull(bridge.intercept(Request("https://localhost/pdf-assets/cmaps/example")))
        assertTrue(question.delete())
        val missing = bridge.intercept(Request(route))!!
        assertEquals(404, missing.statusCode)
        missing.data.close()
        val outside = File(fixture, "outside.pdf").apply { writeBytes(bytes) }
        Files.createSymbolicLink(question.toPath(), outside.toPath())
        val linked = bridge.intercept(Request(route))!!
        assertEquals(404, linked.statusCode)
        linked.data.close()
    }
}
