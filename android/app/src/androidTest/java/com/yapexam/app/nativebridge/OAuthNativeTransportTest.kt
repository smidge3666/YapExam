package com.yapexam.app.nativebridge

import android.util.Base64
import androidx.test.ext.junit.runners.AndroidJUnit4
import com.getcapacitor.JSObject
import okhttp3.tls.HandshakeCertificates
import okhttp3.tls.HeldCertificate
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.net.InetAddress
import java.net.Proxy
import java.util.concurrent.Executors
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicInteger
import javax.net.ssl.SSLServerSocket

@RunWith(AndroidJUnit4::class)
class OAuthNativeTransportTest {
    // Each fixture generates an ephemeral loopback certificate trusted only by its test client.
    internal class LocalTlsFixture(
        private val oauth: ((String) -> Pair<Int, String>)? = null
    ) : AutoCloseable {
        private val cert = HeldCertificate.Builder()
            .commonName("YapExam OAuth fixture")
            .addSubjectAlternativeName("127.0.0.1")
            .rsa2048()
            .duration(1, TimeUnit.HOURS)
            .build()
        private val clientCertificates = HandshakeCertificates.Builder()
            .addTrustedCertificate(cert.certificate)
            .build()
        val trustManager = clientCertificates.trustManager
        val clientContext = clientCertificates.sslContext()
        private val serverContext = HandshakeCertificates.Builder()
            .heldCertificate(cert)
            .build()
            .sslContext()
        private val server = serverContext.serverSocketFactory.createServerSocket(
            0, 8, InetAddress.getByName("127.0.0.1")
        ) as SSLServerSocket
        private val worker = Executors.newSingleThreadExecutor()
        val port = server.localPort
        val requests = AtomicInteger()
        val failure = LinkedBlockingQueue<Boolean>()
        init {
            worker.execute {
                while (!server.isClosed) {
                    try {
                        server.accept().use { socket ->
                            socket.soTimeout = 5_000
                            val input = BufferedInputStream(socket.getInputStream())
                            val request = line(input)
                            var length = 0
                            var contentType = ""
                            while (true) {
                                val header = line(input)
                                if (header.isEmpty()) break
                                if (header.startsWith("Content-Type:", true)) contentType = header.substringAfter(':').trim()
                                if (header.startsWith("Content-Length:", true)) {
                                    length = header.substringAfter(':').trim().toInt()
                                }
                            }
                            check(length in 0..4096)
                            val received = ByteArray(length)
                            var offset = 0
                            while (offset < received.size) {
                                val count = input.read(received, offset, received.size - offset)
                                check(count > 0)
                                offset += count
                            }
                            requests.incrementAndGet()
                            val path = request.split(' ')[1]
                            val (status, extra, body) = when (path) {
                                "/exchange" -> {
                                    check(request.startsWith("POST "))
                                    check(received.contentEquals("fixture=synthetic".toByteArray()))
                                    check(contentType == "application/x-www-form-urlencoded")
                                    Triple("200 OK", "Content-Type: application/json\r\n", "{\"result\":\"fixture\"}")
                                }
                                "/oauth" -> {
                                    check(request.startsWith("POST ") && contentType == "application/x-www-form-urlencoded")
                                    val (status, result) = requireNotNull(oauth).invoke(received.toString(Charsets.UTF_8))
                                    Triple(if (status == 200) "200 OK" else "400 Bad Request", "Content-Type: application/json\r\n", result)
                                }
                                "/busy" -> Triple("503 Service Unavailable", "Retry-After: 0\r\n", "fixture")
                                "/redirect" -> Triple("302 Found", "Location: https://127.0.0.1:$port/target\r\n", "")
                                else -> Triple("500 Internal Server Error", "", "")
                            }
                            val bytes = body.toByteArray()
                            socket.getOutputStream().apply {
                                write(("HTTP/1.1 $status\r\n${extra}Content-Length: ${bytes.size}\r\nConnection: close\r\n\r\n").toByteArray())
                                write(bytes)
                                flush()
                            }
                        }
                    } catch (_: Exception) {
                        if (!server.isClosed) failure.offer(true)
                    }
                }
            }
        }
        private fun line(input: BufferedInputStream): String {
            val bytes = ByteArrayOutputStream()
            while (true) {
                val next = input.read()
                check(next >= 0 && bytes.size() < 8192)
                if (next == '\r'.code) {
                    check(input.read() == '\n'.code)
                    return bytes.toString("ISO-8859-1")
                }
                bytes.write(next)
            }
        }
        override fun close() {
            server.close()
            worker.shutdownNow()
            worker.awaitTermination(5, TimeUnit.SECONDS)
        }
    }

    @Test
    fun httpsExchangeAndPullKeepNoRedirectAndNoReplayGuards() {
        LocalTlsFixture().use { fixture ->
            val events = LinkedBlockingQueue<Pair<String, JSObject>>()
            val bridge = HttpStreamBridge({ event, data -> events.add(event to data) }) {
                sslSocketFactory(fixture.clientContext.socketFactory, fixture.trustManager)
                proxy(Proxy.NO_PROXY)
            }
            fun open(path: String, id: String, method: String = "GET", body: String? = null, scheme: String = "https") =
                NativeOAuthFixtureCall(JSObject().put("id", id).put("url", "$scheme://127.0.0.1:${fixture.port}$path")
                    .put("method", method).put("headers", JSObject().apply {
                        if (body != null) put("content-type", "application/x-www-form-urlencoded")
                    }).apply {
                        if (body != null) put("body", Base64.encodeToString(body.toByteArray(), Base64.NO_WRAP))
                    }).also { bridge.httpOpen(it) }
            fun next(event: String, id: String): JSObject {
                val received = requireNotNull(events.poll(10, TimeUnit.SECONDS)) { "No native HTTP event" }
                assertEquals(event, received.first)
                assertEquals(id, received.second.getString("id"))
                return received.second
            }
            fun pull(id: String): ByteArray {
                val output = ByteArrayOutputStream()
                repeat(8) {
                    val call = NativeOAuthFixtureCall(JSObject().put("id", id))
                    bridge.httpPull(call)
                    call.await()
                    val event = requireNotNull(events.poll(10, TimeUnit.SECONDS))
                    assertEquals(id, event.second.getString("id"))
                    if (event.first == "http:end") return output.toByteArray()
                    assertEquals("http:chunk", event.first)
                    output.write(Base64.decode(event.second.getString("data"), Base64.NO_WRAP))
                }
                error("Fixture body did not terminate")
            }
            try {
                open("/exchange", "cleartext", scheme = "http").awaitRejected("E_HTTP")
                assertEquals(0, fixture.requests.get())
                open("/exchange", "exchange", "POST", "fixture=synthetic").await()
                assertEquals(200, next("http:headers", "exchange").getInt("status"))
                assertTrue(pull("exchange").contentEquals("{\"result\":\"fixture\"}".toByteArray()))
                assertEquals(1, fixture.requests.get())
                open("/busy", "busy").await()
                val busy = next("http:headers", "busy")
                assertEquals(503, busy.getInt("status"))
                assertEquals("0", busy.getJSONObject("headers").getJSONArray("retry-after").getString(0))
                assertTrue(pull("busy").contentEquals("fixture".toByteArray()))
                assertEquals(2, fixture.requests.get())
                open("/redirect", "redirect").await()
                next("http:error", "redirect")
                assertEquals(3, fixture.requests.get())
                assertTrue(fixture.failure.isEmpty())
                assertTrue(events.isEmpty())
            } finally {
                bridge.destroy()
            }
        }
    }
}
