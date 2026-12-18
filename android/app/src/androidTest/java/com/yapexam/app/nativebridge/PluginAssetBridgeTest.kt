package com.yapexam.app.nativebridge

import android.content.Context
import android.content.ContextWrapper
import android.net.Uri
import android.webkit.WebResourceRequest
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import java.nio.file.Files
import org.junit.Assert.*
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PluginAssetBridgeTest {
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

    @Test fun gateRouteAndLinks() {
        val target = InstrumentationRegistry.getInstrumentation().targetContext
        val fixture = Files.createTempDirectory(target.cacheDir.toPath(), "plugins-").toFile()
        val context = object : ContextWrapper(target) { override fun getFilesDir() = fixture }
        try {
            val bridge = PluginAssetBridge(context)
            val script = workspaceFile(context, "plugins", "abc", "main.js")
            check(script.parentFile!!.mkdirs())
            script.writeText("export default {}")
            val url = "https://localhost/_yapexam_plugin/abc/"
            fun status(relative: String, method: String = "GET"): Int {
                val response = bridge.intercept(Request(url + relative, method))!!
                response.data?.close()
                return response.statusCode
            }
            val config = workspaceFile(context, "plugins.json")
            val enabled = """{"thirdPartyEnabled":true,"safeMode":false,"enabled":{"abc":true},"crashDisabled":{}}"""
            assertEquals(404, status("main.js"))
            config.writeText(enabled)
            assertEquals(200, status("main.js?rev=1"))
            workspaceFile(context, "plugins", "abc", "DATA.JSON").writeText("private")
            assertEquals(404, status("DATA.JSON"))
            val bundled = workspaceFile(context, "plugins", "abc", "assets", "data.json")
            check(bundled.parentFile!!.mkdirs())
            bundled.writeText("[]")
            assertEquals(200, status("assets/data.json"))
            for ((name, mime) in mapOf("icon.PNG" to "image/png", "icon.SVG" to "image/svg+xml")) {
                workspaceFile(context, "plugins", "abc", name).writeText("")
                val response = bridge.intercept(Request(url + name))!!
                response.data.use { assertEquals(mime, response.mimeType) }
            }
            assertEquals(404, status("main.js", "POST"))
            assertEquals(404, status("main.js?other=1"))
            assertEquals(404, status("%2e%2e/abc/main.js"))
            Files.createSymbolicLink(script.toPath().resolveSibling("unsafe.js"), script.toPath())
            assertEquals(404, status("unsafe.js"))
            config.writeText(enabled.replace("false", "true"))
            assertEquals(404, status("main.js"))
        } finally {
            Files.walk(fixture.toPath()).use { paths ->
                paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) }
            }
        }
    }
}
