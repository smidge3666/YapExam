package com.yapexam.app.nativebridge

import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.ActivityCallback
import com.getcapacitor.annotation.CapacitorPlugin

@CapacitorPlugin(name = "YapExamNative")
class YapExamNativePlugin : Plugin() {
    private lateinit var fs: FsBridge
    private lateinit var sqlite: SqliteBridge
    private lateinit var keystore: KeystoreBridge
    private lateinit var http: HttpStreamBridge
    private lateinit var oauth: OAuthLoopbackBridge
    private lateinit var speech: SpeechSocketBridge
    private lateinit var pickers: PickersBridge
    private lateinit var logShare: DiagnosticLogShareBridge

    override fun load() {
        fs = FsBridge(context)
        sqlite = SqliteBridge(fs)
        keystore = KeystoreBridge()
        http = HttpStreamBridge(::emit)
        oauth = OAuthLoopbackBridge(activity, ::emit)
        speech = SpeechSocketBridge(::emit)
        pickers = PickersBridge(context)
        pickers.cleanupStagedPicks()
        logShare = DiagnosticLogShareBridge(activity)
        logShare.cleanup()
        bridge.webView.addJavascriptInterface(SyncFsInterface(fs), "__yapexamSyncFs")
    }

    private fun emit(event: String, data: JSObject) {
        // Capacitor owns the bridge's listener state on its plugin thread.
        bridge.execute { notifyListeners(event, data) }
    }

    @PluginMethod
    fun getAppVersion(call: PluginCall) {
        val version = context.packageManager.getPackageInfo(context.packageName, 0).versionName
        if (version == null) call.reject("Application version unavailable")
        else call.resolve(JSObject().put("version", version))
    }

    @PluginMethod
    fun fsStat(call: PluginCall) { fs.fsStat(call) }

    @PluginMethod
    fun fsReaddir(call: PluginCall) { fs.fsReaddir(call) }

    @PluginMethod
    fun fsMkdir(call: PluginCall) { fs.fsMkdir(call) }

    @PluginMethod
    fun fsCopyFile(call: PluginCall) { fs.fsCopyFile(call) }

    @PluginMethod
    fun fsSha256(call: PluginCall) { fs.fsSha256(call) }

    @PluginMethod
    fun fsReadFile(call: PluginCall) { fs.fsReadFile(call) }

    @PluginMethod
    fun fsReadRange(call: PluginCall) { fs.fsReadRange(call) }

    @PluginMethod
    fun fsWriteFile(call: PluginCall) { fs.fsWriteFile(call) }

    @PluginMethod
    fun fsRename(call: PluginCall) { fs.fsRename(call) }

    @PluginMethod
    fun fsRm(call: PluginCall) { fs.fsRm(call) }

    @PluginMethod
    fun fsUtimes(call: PluginCall) { fs.fsUtimes(call) }

    @PluginMethod
    fun sqliteOpen(call: PluginCall) { sqlite.sqliteOpen(call) }

    @PluginMethod
    fun sqliteExec(call: PluginCall) { sqlite.sqliteExec(call) }

    @PluginMethod
    fun sqliteRun(call: PluginCall) { sqlite.sqliteRun(call) }

    @PluginMethod
    fun sqliteGet(call: PluginCall) { sqlite.sqliteGet(call) }

    @PluginMethod
    fun sqliteAll(call: PluginCall) { sqlite.sqliteAll(call) }

    @PluginMethod
    fun sqliteBeginTransaction(call: PluginCall) { sqlite.sqliteBeginTransaction(call) }

    @PluginMethod
    fun sqliteCommitTransaction(call: PluginCall) { sqlite.sqliteCommitTransaction(call) }

    @PluginMethod
    fun sqliteRollbackTransaction(call: PluginCall) { sqlite.sqliteRollbackTransaction(call) }

    @PluginMethod
    fun sqliteClose(call: PluginCall) { sqlite.sqliteClose(call) }

    @PluginMethod
    fun keystoreDescribe(call: PluginCall) { keystore.keystoreDescribe(call) }

    @PluginMethod
    fun keystoreEncrypt(call: PluginCall) { keystore.keystoreEncrypt(call) }

    @PluginMethod
    fun keystoreDecrypt(call: PluginCall) { keystore.keystoreDecrypt(call) }

    @PluginMethod
    fun httpOpen(call: PluginCall) { http.httpOpen(call) }

    @PluginMethod
    fun httpPull(call: PluginCall) { http.httpPull(call) }

    @PluginMethod
    fun httpAbort(call: PluginCall) { http.httpAbort(call) }

    @PluginMethod
    fun loopbackListen(call: PluginCall) { oauth.loopbackListen(call) }

    @PluginMethod
    fun loopbackRespond(call: PluginCall) { oauth.loopbackRespond(call) }

    @PluginMethod
    fun loopbackClose(call: PluginCall) { oauth.loopbackClose(call) }

    @PluginMethod
    fun loopbackCloseAllConnections(call: PluginCall) { oauth.loopbackCloseAllConnections(call) }

    @PluginMethod
    fun openExternalUrl(call: PluginCall) { oauth.openExternalUrl(call) }

    @PluginMethod
    fun speechOpen(call: PluginCall) { speech.speechOpen(call) }

    @PluginMethod
    fun speechSend(call: PluginCall) { speech.speechSend(call) }

    @PluginMethod
    fun speechClose(call: PluginCall) { speech.speechClose(call) }

    @PluginMethod
    fun speechTerminate(call: PluginCall) { speech.speechTerminate(call) }

    @PluginMethod
    fun logShareBegin(call: PluginCall) { logShare.begin(call) }

    @PluginMethod
    fun logShareWrite(call: PluginCall) { logShare.write(call) }

    @PluginMethod
    fun logSharePublish(call: PluginCall) { logShare.publish(call) }

    @PluginMethod
    fun logShareFinish(call: PluginCall) { bridge.executeOnMainThread { logShare.finish(call) } }

    @PluginMethod
    fun logShareAbort(call: PluginCall) { logShare.abort(call) }

    internal fun resetDocument() {
        // Discard the old document's writer immediately, and drain any of its
        // already-queued plugin calls before the new document invokes IPC.
        oauth.resetDocument()
        logShare.resetDocument()
        bridge.execute {
            oauth.resetDocument()
            logShare.resetDocument()
        }
    }

    @PluginMethod
    fun copyText(call: PluginCall) { bridge.executeOnMainThread { pickers.copyText(call) } }

    @PluginMethod
    fun pickPdfFile(call: PluginCall) {
        bridge.executeOnMainThread {
            pickers.launchPdf(call) { intent -> startActivityForResult(call, intent, "pdfPicked") }
        }
    }

    @ActivityCallback
    fun pdfPicked(call: PluginCall?, result: ActivityResult) {
        pickers.finishDocument(call, result)
    }

    @PluginMethod
    fun pickZipFile(call: PluginCall) {
        bridge.executeOnMainThread {
            pickers.pickZipFile(call) { intent -> startActivityForResult(call, intent, "zipPicked") }
        }
    }

    @ActivityCallback
    fun zipPicked(call: PluginCall?, result: ActivityResult) {
        pickers.finishDocument(call, result, zip = true)
    }

    override fun handleOnResume() {
        super.handleOnResume()
        oauth.setResumed(true)
        logShare.setResumed(true)
    }

    override fun handleOnPause() {
        oauth.setResumed(false)
        logShare.setResumed(false)
        super.handleOnPause()
    }

    override fun handleOnDestroy() {
        http.destroy()
        oauth.destroy()
        speech.destroy()
        sqlite.closeAll()
        pickers.close()
        logShare.close()
        bridge.webView.removeJavascriptInterface("__yapexamSyncFs")
        super.handleOnDestroy()
    }
}
