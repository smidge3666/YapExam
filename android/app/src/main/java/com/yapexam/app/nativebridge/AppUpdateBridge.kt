package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.SystemClock
import android.provider.Settings
import androidx.core.content.FileProvider
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import okhttp3.Call
import okhttp3.OkHttpClient
import okhttp3.Request
import java.security.MessageDigest
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

@Suppress("DEPRECATION")
internal class AppUpdateBridge(private val activity: Activity, private val emit: (String, JSObject) -> Unit) {
    private val packages = activity.packageManager
    private val staging = AppUpdateStaging(activity.cacheDir)
    private val worker = Executors.newSingleThreadExecutor()
    private val client = OkHttpClient.Builder()
        .followRedirects(false).followSslRedirects(false).retryOnConnectionFailure(false)
        .connectTimeout(15, TimeUnit.SECONDS).readTimeout(30, TimeUnit.SECONDS)
        .build()
    private val lock = Any()
    private var resumed = false
    private var closed = false
    private var staged: AppUpdateStaging.Verified? = null
    private var installing: PluginCall? = null
    private class Download {
        var request: Call? = null
        var canceled = false
    }
    private var active: Download? = null

    private fun code(info: PackageInfo) =
        if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else info.versionCode.toLong()

    fun cleanup() {
        worker.execute {
            try {
                staging.cleanup(code(packages.getPackageInfo(activity.packageName, 0))) {
                    packages.getPackageArchiveInfo(it.path, 0)?.let(::code)
                }
            } catch (_: Exception) { /* Best effort cache sweep. */ }
        }
    }

    private fun signers(info: PackageInfo): Set<String> {
        val signatures = if (Build.VERSION.SDK_INT >= 28) info.signingInfo?.apkContentsSigners else info.signatures
        return signatures.orEmpty().map {
            MessageDigest.getInstance("SHA-256").digest(it.toByteArray()).joinToString("") { byte -> "%02x".format(byte) }
        }.toSet()
    }

    private fun verifyPackage(apk: AppUpdateStaging.Verified) {
        val flags = if (Build.VERSION.SDK_INT >= 28) PackageManager.GET_SIGNING_CERTIFICATES else PackageManager.GET_SIGNATURES
        val archive = packages.getPackageArchiveInfo(apk.file.path, flags) ?: throw UpdateFailure("E_UPDATE_PACKAGE")
        val installed = packages.getPackageInfo(activity.packageName, flags)
        if (archive.packageName != activity.packageName) throw UpdateFailure("E_UPDATE_PACKAGE")
        val current = signers(installed)
        if (current.isEmpty() || current != signers(archive)) throw UpdateFailure("E_UPDATE_SIGNATURE_MISMATCH")
        if (code(archive) <= code(installed)) throw UpdateFailure("E_UPDATE_VERSION")
    }

    private fun ensureActive(job: Download) = synchronized(lock) {
        if (job.canceled || closed || !resumed || active !== job) throw UpdateFailure("E_UPDATE_CANCELED")
    }

    private fun receive(job: Download, initial: String, expected: String, tag: String): AppUpdateStaging.Verified {
        var url = initial
        for (hop in 0..AppUpdateStaging.MAX_REDIRECTS) {
            if (!AppUpdateStaging.isTrustedUpdateUrl(url)) throw UpdateFailure("E_UPDATE_URL")
            // A fresh GET on a private client with no cookie jar or authenticator.
            val request = client.newCall(Request.Builder().url(url).get().build())
            synchronized(lock) {
                ensureActive(job)
                job.request = request
            }
            request.execute().use { response ->
                if (response.code in listOf(301, 302, 303, 307, 308)) {
                    val next = response.header("Location") ?: throw UpdateFailure("E_UPDATE_URL")
                    url = AppUpdateStaging.redirect(url, next, hop)
                } else {
                    if (!response.isSuccessful) throw UpdateFailure("E_UPDATE_HTTP")
                    val body = requireNotNull(response.body)
                    val length = body.contentLength()
                    var last = 0L
                    return staging.stage(tag, expected, body.byteStream(), length) { bytes ->
                        ensureActive(job)
                        val now = SystemClock.elapsedRealtime()
                        if (now - last >= 150) {
                            last = now
                            val event = JSObject().put("downloadedBytes", bytes)
                            if (length > 0) event.put("totalBytes", length)
                            emit("update:progress", event)
                        }
                    }
                }
            }
        }
        throw UpdateFailure("E_UPDATE_URL")
    }

    fun download(call: PluginCall) {
        val url = call.getString("url")
        val expected = call.getString("expectedSha256")
        val tag = call.getString("tagName")
        if (url == null || tag.isNullOrBlank() || expected == null || !Regex("[a-fA-F0-9]{64}").matches(expected)) {
            call.reject("Invalid update", "E_UPDATE_DIGEST")
            return
        }
        val job = Download()
        synchronized(lock) {
            if (closed || !resumed || active != null || installing != null) {
                call.reject("Update unavailable", "E_UPDATE_CANCELED")
                return
            }
            active = job
            staged = null
            worker.execute {
                var apk: AppUpdateStaging.Verified? = null
                try {
                    apk = receive(job, url, expected, tag)
                    ensureActive(job)
                    emit("update:progress", JSObject().put("downloadedBytes", apk.file.length()).put("verifying", true))
                    verifyPackage(apk)
                    synchronized(lock) {
                        ensureActive(job)
                        staged = apk
                        active = null
                    }
                    call.resolve()
                } catch (error: Exception) {
                    apk?.file?.delete()
                    val code = synchronized(lock) {
                        active = null
                        if (job.canceled) "E_UPDATE_CANCELED" else (error as? UpdateFailure)?.code ?: "E_UPDATE_DOWNLOAD"
                    }
                    // Never forward exceptions, Location headers or signed URLs.
                    call.reject("Update could not be verified", code)
                }
            }
        }
    }

    fun canInstall(call: PluginCall) {
        val exists = synchronized(lock) { staged?.let(staging::exists) == true }
        call.resolve(JSObject().put("granted", packages.canRequestPackageInstalls()).put("hasStagedApk", exists))
    }

    private fun foreground() = resumed && activity.hasWindowFocus() && !activity.isFinishing && !activity.isDestroyed
    private fun finish(call: PluginCall, result: String) = call.resolve(JSObject().put("outcome", result))

    // Admit and launch on the UI thread. Re-hash the private file off that thread.
    fun install(call: PluginCall) = synchronized(lock) {
        val apk = staged
        if (closed || apk == null || installing != null || active != null || !foreground()) {
            finish(call, "canceled")
            return@synchronized
        }
        installing = call
        worker.execute {
            val valid = try { staging.matches(apk) } catch (_: Exception) { false }
            activity.runOnUiThread { launch(call, apk, valid) }
        }
    }

    private fun launch(call: PluginCall, apk: AppUpdateStaging.Verified, valid: Boolean) = synchronized(lock) {
        if (installing !== call) return@synchronized
        installing = null
        if (closed || !foreground() || staged !== apk) {
            finish(call, "canceled")
        } else if (!valid || !staging.exists(apk)) {
            staged = null
            apk.file.delete()
            call.reject("Update file changed", "E_UPDATE_DIGEST")
        } else try {
            if (!packages.canRequestPackageInstalls()) {
                activity.startActivity(Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${activity.packageName}")))
                finish(call, "permission_required")
            } else {
                val uri = FileProvider.getUriForFile(activity, "${activity.packageName}.fileprovider", apk.file)
                activity.startActivity(Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(uri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                })
                finish(call, "launched")
            }
        } catch (_: Exception) {
            call.reject("Could not open the installer", "E_UPDATE_INSTALL")
        }
    }

    private fun stop() {
        active?.let { it.canceled = true; it.request?.cancel() }
        installing?.let { finish(it, "canceled") }
        installing = null
    }

    fun cancel(call: PluginCall) = synchronized(lock) {
        stop()
        // A retry after cancellation must see the old .part removed and the slot released.
        if (closed || active == null) call.resolve() else worker.execute { call.resolve() }
    }

    fun setResumed(value: Boolean) = synchronized(lock) {
        resumed = value
        if (!value) stop()
    }

    fun resetDocument() = synchronized(lock) {
        stop()
        staged = null
    }

    fun close() = synchronized(lock) {
        closed = true
        resetDocument()
        worker.shutdown()
        client.connectionPool.evictAll()
    }
}
