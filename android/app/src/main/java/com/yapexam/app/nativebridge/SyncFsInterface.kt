package com.yapexam.app.nativebridge

import android.webkit.JavascriptInterface

/** Only the credential store's final atomic rename crosses the synchronous interface. */
class SyncFsInterface(private val fs: FsBridge) {
    @JavascriptInterface
    fun renameSync(from: String, to: String): String = try {
        fs.rename(from, to)
        ""
    } catch (error: Exception) {
        FsBridge.errorCode(error)
    }
}
