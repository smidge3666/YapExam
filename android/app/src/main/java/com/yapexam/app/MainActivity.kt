package com.yapexam.app

import android.Manifest
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.os.Bundle
import android.webkit.PermissionRequest
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import androidx.activity.result.contract.ActivityResultContracts
import com.getcapacitor.BridgeActivity
import com.getcapacitor.BridgeWebChromeClient
import com.getcapacitor.BridgeWebViewClient
import com.yapexam.app.nativebridge.PdfRangeBridge
import com.yapexam.app.nativebridge.PluginAssetBridge
import com.yapexam.app.nativebridge.YapExamNativePlugin

class MainActivity : BridgeActivity() {
    private var microphoneRequest: PermissionRequest? = null
    private val microphonePermission = registerForActivityResult(ActivityResultContracts.RequestPermission()) { granted ->
        microphoneRequest?.let { request ->
            if (granted) request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
            else request.deny()
        }
        microphoneRequest = null
    }

    override fun onCreate(savedInstanceState: Bundle?) {
        setIntent(sanitizeBrowserIntent(intent))
        registerPlugin(YapExamNativePlugin::class.java)
        super.onCreate(savedInstanceState)
        val activeBridge = bridge ?: return
        val pdf = PdfRangeBridge(this)
        val pluginAssets = PluginAssetBridge(this)
        activeBridge.setWebViewClient(object : BridgeWebViewClient(activeBridge) {
            override fun onPageStarted(view: WebView, url: String, favicon: Bitmap?) {
                super.onPageStarted(view, url, favicon)
                // Capacitor resets calls/listeners but keeps plugin instances.
                // The builder replaces listeners registered during plugin load;
                // observe main-frame document replacement on the installed client.
                (activeBridge.getPlugin("YapExamNative")?.instance as? YapExamNativePlugin)
                    ?.resetDocument()
            }

            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest): WebResourceResponse? =
                pdf.intercept(request) ?: pluginAssets.intercept(request) ?: super.shouldInterceptRequest(view, request)
        })
        // Capacitor's default audio handler requests MODIFY_AUDIO_SETTINGS too.
        // Only microphone capture from our own app origin is supported.
        activeBridge.webView.webChromeClient = object : BridgeWebChromeClient(activeBridge) {
            override fun onPermissionRequest(request: PermissionRequest) {
                val origin = request.origin
                if (origin?.scheme != "https" || origin.host != "localhost" ||
                    origin.port !in listOf(-1, 443) ||
                    request.resources?.contentEquals(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE)) != true ||
                    microphoneRequest != null) {
                    request.deny()
                    return
                }
                if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) == PackageManager.PERMISSION_GRANTED) {
                    request.grant(arrayOf(PermissionRequest.RESOURCE_AUDIO_CAPTURE))
                } else {
                    microphoneRequest = request
                    microphonePermission.launch(Manifest.permission.RECORD_AUDIO)
                }
            }

            override fun onPermissionRequestCanceled(request: PermissionRequest) {
                if (microphoneRequest === request) microphoneRequest = null
            }
        }
    }

    override fun onNewIntent(intent: Intent) {
        // A browser return only brings this existing task to the foreground.
        // Never give Capacitor a browser URL, referrer or extras. OAuth data is
        // accepted exclusively by the loopback listener and validated by Pi.
        val clean = sanitizeBrowserIntent(intent)
        setIntent(clean)
        super.onNewIntent(clean)
    }

    private fun sanitizeBrowserIntent(incoming: Intent?): Intent =
        if (incoming == null || incoming.action == Intent.ACTION_VIEW || incoming.data != null) {
            Intent(this, MainActivity::class.java).setAction(Intent.ACTION_MAIN)
        } else incoming

    override fun onDestroy() {
        microphoneRequest?.deny()
        microphoneRequest = null
        super.onDestroy()
    }
}
