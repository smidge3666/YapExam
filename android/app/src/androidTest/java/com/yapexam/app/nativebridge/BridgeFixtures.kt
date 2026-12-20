package com.yapexam.app.nativebridge

import android.net.Uri
import android.webkit.WebResourceRequest
import java.util.Locale

internal class BridgeRequest(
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

internal fun twoPagePdf(width: Int, height: Int): ByteArray {
    val objects = listOf(
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 $width $height] /Resources << >> >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 $width $height] /Resources << >> >>",
    )
    val body = StringBuilder("%PDF-1.4\n")
    val offsets = objects.mapIndexed { index, obj ->
        val offset = body.length
        body.append("${index + 1} 0 obj\n$obj\nendobj\n")
        offset
    }
    val xref = body.length
    body.append("xref\n0 ${offsets.size + 1}\n0000000000 65535 f \n")
    offsets.forEach { body.append(String.format(Locale.ROOT, "%010d 00000 n \n", it)) }
    body.append("trailer\n<< /Size ${offsets.size + 1} /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n")
    return body.toString().toByteArray(Charsets.US_ASCII)
}
