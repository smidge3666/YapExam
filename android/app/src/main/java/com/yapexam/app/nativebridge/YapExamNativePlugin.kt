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
    private lateinit var agy: AgyBridge
    private lateinit var oauth: OAuthLoopbackBridge
    private lateinit var speech: SpeechSocketBridge
    private lateinit var pickers: PickersBridge
    private lateinit var appUpdate: AppUpdateBridge
    private lateinit var logShare: DiagnosticLogShareBridge
    private lateinit var sessionArchive: SessionArchiveBridge

    private lateinit var backup: BackupFolderBridge

    override fun load() {
        fs = FsBridge(context)
        sqlite = SqliteBridge(fs)
        backup = BackupFolderBridge(context, sqlite, ::emit)
        backup.recoverInterruptedRestore()
        keystore = KeystoreBridge()
        http = HttpStreamBridge(::emit)
        agy = AgyBridge(activity)
        oauth = OAuthLoopbackBridge(activity, ::emit)
        speech = SpeechSocketBridge(::emit)
        pickers = PickersBridge(context)
        pickers.cleanupStagedPicks()
        logShare = DiagnosticLogShareBridge(activity)
        logShare.cleanup()
        sessionArchive = SessionArchiveBridge(activity, fs)
        sessionArchive.cleanup()
        appUpdate = AppUpdateBridge(activity, ::emit)
        appUpdate.cleanup()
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
        else call.resolve(JSObject().put("version", version).put("agy", agy.available))
    }

    @PluginMethod
    fun updateDownload(call: PluginCall) = appUpdate.download(call)

    @PluginMethod
    fun updateCancel(call: PluginCall) = appUpdate.cancel(call)

    @PluginMethod
    fun updateInstall(call: PluginCall) { bridge.executeOnMainThread { appUpdate.install(call) } }

    @PluginMethod
    fun updateCanInstall(call: PluginCall) = appUpdate.canInstall(call)

    @PluginMethod
    fun agyLogin(call: PluginCall) = agy.start(call, login = true)

    @PluginMethod
    fun agyStart(call: PluginCall) = agy.start(call, login = false)

    @PluginMethod
    fun agyRequest(call: PluginCall) = agy.request(call)

    @PluginMethod
    fun agyRead(call: PluginCall) = agy.read(call)

    @PluginMethod
    fun agyClose(call: PluginCall) = agy.close(call)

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

    @PluginMethod
    fun backupHasPractice(call: PluginCall) = backup.run(call, "practice")

    @PluginMethod
    fun backupGetStatus(call: PluginCall) = backup.run(call, "status")

    @PluginMethod
    fun backupGetCommitted(call: PluginCall) = backup.run(call, "committed")

    @PluginMethod
    fun backupDiscardPick(call: PluginCall) = backup.run(call, "discard")

    @PluginMethod
    fun backupLinkFolder(call: PluginCall) = backup.run(call, "link")

    @PluginMethod
    fun backupDisconnect(call: PluginCall) = backup.run(call, "disconnect")

    @PluginMethod
    fun backupWriteStagedFile(call: PluginCall) = backup.run(call, "write")

    @PluginMethod
    fun backupRunSync(call: PluginCall) = backup.run(call, "sync")

    @PluginMethod
    fun backupStageRestore(call: PluginCall) = backup.run(call, "stage")

    @PluginMethod
    fun backupReadStagedRestoreFile(call: PluginCall) = backup.run(call, "read")

    @PluginMethod
    fun backupPrepareSwap(call: PluginCall) = backup.run(call, "prepare")

    @PluginMethod
    fun backupFinalizeSwap(call: PluginCall) = backup.run(call, "finalize")

    @PluginMethod
    fun backupRollbackSwap(call: PluginCall) = backup.run(call, "rollback")

    @PluginMethod
    fun backupAbortRestore(call: PluginCall) = backup.run(call, "abort")

    @PluginMethod
    fun backupChooseFolder(call: PluginCall) {
        bridge.executeOnMainThread { startActivityForResult(call, backup.pickerIntent(), "backupFolderPicked") }
    }

    @ActivityCallback
    fun backupFolderPicked(call: PluginCall?, result: ActivityResult) = backup.picked(call, result)

    internal fun resetDocument() {
        // Discard the old document's writer immediately, and drain any of its
        // already-queued plugin calls before the new document invokes IPC.
        agy.reset()
        oauth.resetDocument()
        logShare.resetDocument()
        sessionArchive.resetDocument()
        appUpdate.resetDocument()
        backup.reset()
        bridge.execute {
            agy.reset()
            oauth.resetDocument()
            logShare.resetDocument()
            sessionArchive.resetDocument()
            appUpdate.resetDocument()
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
        pickers.finishDocument(call, result, PickKind.PLUGIN_ZIP)
    }

    @PluginMethod
    fun pickSessionArchive(call: PluginCall) {
        bridge.executeOnMainThread {
            pickers.pickSessionArchive(call) { intent -> startActivityForResult(call, intent, "sessionArchivePicked") }
        }
    }

    @ActivityCallback
    fun sessionArchivePicked(call: PluginCall?, result: ActivityResult) {
        pickers.finishDocument(call, result, PickKind.SESSION_ARCHIVE)
    }

    @PluginMethod
    fun sessionArchiveBuild(call: PluginCall) { sessionArchive.build(call) }

    @PluginMethod
    fun sessionArchiveShare(call: PluginCall) { bridge.executeOnMainThread { sessionArchive.share(call) } }

    @PluginMethod
    fun sessionArchiveAbort(call: PluginCall) { sessionArchive.abort(call) }

    @PluginMethod
    fun sessionArchiveExtract(call: PluginCall) { sessionArchive.extract(call) }

    override fun handleOnResume() {
        super.handleOnResume()
        agy.resumed = true
        oauth.setResumed(true)
        logShare.setResumed(true)
        sessionArchive.setResumed(true)
        appUpdate.setResumed(true)
    }

    override fun handleOnPause() {
        agy.resumed = false
        oauth.setResumed(false)
        logShare.setResumed(false)
        sessionArchive.setResumed(false)
        appUpdate.setResumed(false)
        super.handleOnPause()
    }

    override fun handleOnDestroy() {
        http.destroy()
        agy.destroy()
        oauth.destroy()
        speech.destroy()
        backup.close()
        sqlite.closeAll()
        pickers.close()
        logShare.close()
        sessionArchive.close()
        appUpdate.close()
        bridge.webView.removeJavascriptInterface("__yapexamSyncFs")
        super.handleOnDestroy()
    }
}
