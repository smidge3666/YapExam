package com.yapexam.app.nativebridge

import android.content.Context
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import org.json.JSONObject

class PluginAssetBridge(private val context: Context) {
    private val route = Regex("""https://localhost/_yapexam_plugin/([a-z0-9][a-z0-9-]{1,62})/([^?#]+)(?:\?rev=\d+)?""")
    private val types = mapOf(
        "js" to "text/javascript", "mjs" to "text/javascript", "css" to "text/css",
        "json" to "application/json", "svg" to "image/svg+xml", "png" to "image/png",
        "webp" to "image/webp", "woff2" to "font/woff2", "wasm" to "application/wasm"
    )
    private val headers = mapOf("Cache-Control" to "no-store", "X-Content-Type-Options" to "nosniff")

    private fun deny() = WebResourceResponse("text/plain", "utf-8", 404, "Not Found", headers, null)

    fun intercept(request: WebResourceRequest): WebResourceResponse? {
        if (request.url.path?.startsWith("/_yapexam_plugin/") != true) return null
        val match = route.matchEntire(request.url.toString()) ?: return deny()
        val (id, path) = match.destructured
        if (request.method != "GET" || id.startsWith("core-")) return deny()
        return try {
            val file = workspaceFile(context, "plugins.json")
            if (!file.isFile || file.length() > 2097152) return deny()
            val config = JSONObject(file.readText())
            if (config.opt("thirdPartyEnabled") != true || config.opt("safeMode") != false ||
                config.getJSONObject("enabled").opt(id) != true || config.getJSONObject("crashDisabled").has(id)) return deny()
            val parts = path.split('/').map { Uri.decode(it) }
            if (parts.first().equals("data.json", true) || parts.any { ':' in it }) return deny()
            val asset = workspaceFile(context, "plugins", id, *parts.toTypedArray())
            val mime = types[asset.extension.lowercase()] ?: return deny()
            if (!asset.isFile || asset.length() > 25 * 1024 * 1024) return deny()
            val encoding = if (mime.startsWith("text/") || mime == "application/json") "utf-8" else null
            WebResourceResponse(mime, encoding, 200, "OK", headers, asset.inputStream())
        } catch (_: Exception) { deny() }
    }
}
