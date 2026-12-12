package com.yapexam.app.nativebridge

import android.net.Uri
import android.content.Intent
import android.graphics.Bitmap
import android.os.SystemClock
import android.provider.Settings
import android.util.Log
import android.view.accessibility.AccessibilityNodeInfo
import androidx.browser.customtabs.CustomTabsIntent
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.getcapacitor.JSObject
import com.yapexam.app.MainActivity
import okhttp3.HttpUrl.Companion.toHttpUrl
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicInteger
import java.util.concurrent.atomic.AtomicReference
import java.io.File

/**
 * Device-only: run on an isolated emulator with a configured Custom Tabs browser,
 * external networking disabled, and a disposable app profile.
 */
@RunWith(AndroidJUnit4::class)
class OAuthCustomTabsDeviceTest {
    private val instrument = InstrumentationRegistry.getInstrumentation()
    private val retainScreenshots = InstrumentationRegistry.getArguments().getString("retainScreenshots") == "true"
    private fun eventually(timeoutMs: Long, predicate: () -> Boolean): Boolean {
        val deadline = SystemClock.elapsedRealtime() + timeoutMs
        do {
            if (predicate()) return true
            SystemClock.sleep(100)
        } while (SystemClock.elapsedRealtime() < deadline)
        return false
    }

    private fun capture(stage: String) {
        if (!retainScreenshots) return
        // Only capture after locating the synthetic fixture or regaining app focus.
        // Exclude both browser toolbar positions; never retain an address bar.
        val screen = requireNotNull(instrument.uiAutomation.takeScreenshot())
        val top = screen.height / 5
        val cropped = Bitmap.createBitmap(screen, 0, top, screen.width, screen.height - 2 * top)
        try {
            File(instrument.targetContext.cacheDir, "oauth-fixture-$stage.png").outputStream().use {
                check(cropped.compress(Bitmap.CompressFormat.PNG, 100, it))
            }
        } finally {
            if (cropped !== screen) cropped.recycle()
            screen.recycle()
        }
    }

    private fun clearScreenshots() {
        for (stage in listOf("landing", "fallback", "returned")) {
            val file = File(instrument.targetContext.cacheDir, "oauth-fixture-$stage.png")
            check(!file.exists() || file.delete()) { "Could not clear stale fixture screenshot" }
        }
    }

    private fun clickText(label: String, captureBefore: String? = null): Boolean {
        val root = instrument.uiAutomation.rootInActiveWindow ?: return false
        for (node in root.findAccessibilityNodeInfosByText(label)) {
            if (node.text?.toString() != label && node.contentDescription?.toString() != label) continue
            var current: AccessibilityNodeInfo? = node
            while (current != null) {
                if (current.isClickable) {
                    captureBefore?.let(::capture)
                    if (current.performAction(AccessibilityNodeInfo.ACTION_CLICK)) return true
                }
                current = current.parent
            }
        }
        return false
    }

    @Test
    fun localCustomTabCallbackReturnsOrProvidesExplicitFallback() {
        val context = instrument.targetContext
        val packageName = context.packageName
        val args = InstrumentationRegistry.getArguments()
        assumeTrue("Explicit isolated offline fixture only", packageName == "com.yapexam.app.oauthfixture" &&
            args.getString("customTabsOAuth") == "true")
        assertTrue("Enable airplane mode before running the fixture", Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0) == 1)
        clearScreenshots()
        val original = AtomicReference<MainActivity>()
        val ownerResumed = AtomicBoolean(false)
        val paused = CountDownLatch(1)
        val callbackResponded = CountDownLatch(1)
        val callbackCount = AtomicInteger()
        val responderFailed = AtomicBoolean(false)
        val bridgeRef = AtomicReference<OAuthLoopbackBridge>()
        val port = AtomicInteger()
        val responder = Executors.newSingleThreadExecutor()
        val external = args.getString("externalClick") == "true"
        val host = if (args.getString("host") == "localhost") "localhost" else "127.0.0.1"
        val suppressForeground = args.getString("suppressForeground") == "true"
        val activity = instrument.startActivitySync(Intent(instrument.targetContext, MainActivity::class.java)
            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) as MainActivity
        run {
            try {
                instrument.runOnMainSync {
                    original.set(activity)
                    ownerResumed.set(true)
                    val bridge = OAuthLoopbackBridge(activity, { _, data ->
                        responder.execute {
                            try {
                                val target = data.getString("url")!!.substringBefore('?')
                                val path = target.substringAfter("://", target).substringAfter('/', "")
                                val (status, html) = when (path.trimStart('/')) {
                                    "landing" -> 200 to """<html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="display:flex;min-height:90vh;flex-direction:column;align-items:center;justify-content:center"><h1>Offline fixture</h1>
                                        <a style="font-size:28px" href="/auth/callback?state=fixture-state&amp;code=fixture-code">Continue fixture</a>
                                        </body></html>"""
                                    "auth/callback" -> {
                                        callbackCount.incrementAndGet()
                                        200 to """<html><meta name="viewport" content="width=device-width, initial-scale=1"><body style="display:flex;min-height:90vh;flex-direction:column;align-items:center;justify-content:center">Fixture complete</body></html>"""
                                    }
                                    else -> 404 to "<html><body>Not found</body></html>"
                                }
                                val response = NativeOAuthFixtureCall(JSObject().put("id", "fixture")
                                    .put("requestId", data.getString("requestId")).put("status", status)
                                    .put("headers", JSObject().put("Content-Type", "text/html"))
                                    .put("body", html))
                                bridgeRef.get().loopbackRespond(response)
                                response.await()
                                if (path.trimStart('/') == "auth/callback") callbackResponded.countDown()
                            } catch (_: Exception) {
                                responderFailed.set(true)
                            }
                        }
                    }, launchBrowser = { context, _ ->
                        // The synthetic registration URL is never opened. The actual
                        // Custom Tab navigates exclusively to this device's loopback.
                        CustomTabsIntent.Builder().build().launchUrl(
                            context, Uri.parse("http://$host:${port.get()}/landing")
                        )
                    }, foregroundApp = { owner ->
                        if (!suppressForeground) owner.startActivity(Intent(owner, MainActivity::class.java)
                            .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP))
                    })
                    bridgeRef.set(bridge)
                    activity.lifecycle.addObserver(object : DefaultLifecycleObserver {
                        override fun onResume(owner: LifecycleOwner) {
                            ownerResumed.set(true)
                            bridge.setResumed(true)
                        }
                        override fun onPause(owner: LifecycleOwner) {
                            ownerResumed.set(false)
                            bridge.setResumed(false)
                            paused.countDown()
                        }
                    })
                }
                val bridge = bridgeRef.get()
                val bind = NativeOAuthFixtureCall(JSObject().put("id", "fixture")
                    .put("host", "127.0.0.1").put("port", 0))
                bridge.loopbackListen(bind)
                port.set(bind.await().getInt("port"))
                val authorization = "https://example.invalid/authorize".toHttpUrl().newBuilder()
                    .addQueryParameter("redirect_uri", "http://$host:${port.get()}/auth/callback")
                    .addQueryParameter("state", "fixture-state").build()
                val open = NativeOAuthFixtureCall(JSObject().put("url", authorization.toString()))
                bridge.openExternalUrl(open)
                open.await()
                assertTrue("App did not pause behind browser", paused.await(10, TimeUnit.SECONDS))
                if (!external) assertTrue("Synthetic Custom Tab link not visible; configure browser before testing",
                    eventually(20_000) {
                        val focused = instrument.uiAutomation.rootInActiveWindow?.packageName
                        focused != null && focused.toString() != packageName && clickText("Continue fixture", "landing")
                    })
                assertTrue("Callback did not complete", callbackResponded.await(if (external) 90 else 15, TimeUnit.SECONDS))
                assertEquals(1, callbackCount.get())
                fun appFocused(): Boolean {
                    var focused = false
                    instrument.runOnMainSync { focused = original.get().hasWindowFocus() }
                    return ownerResumed.get() && focused
                }
                val automatic = eventually(5_000, ::appFocused)
                Log.i("YapExamOAuthFixture", "automaticReturn=$automatic")
                if (!automatic && external) {
                    assertTrue("Automatic return not observed", false)
                }
                if (!automatic) {
                    assertTrue("Automatic foreground blocked; explicit return link not visible",
                        eventually(10_000) { clickText("Return to YapExam", "fallback") })
                    assertTrue("Explicit return did not foreground app", eventually(10_000, ::appFocused))
                    Log.i("YapExamOAuthFixture", "explicitReturn=true")
                }
                assertTrue("Fixture responder failed", !responderFailed.get())
                var destroyed = false
                instrument.runOnMainSync { destroyed = original.get().isDestroyed }
                assertTrue("App activity was recreated", !destroyed)
                if (!external) capture("returned") else if (retainScreenshots) SystemClock.sleep(8_000)
            } finally {
                bridgeRef.get()?.destroy()
                responder.shutdownNow()
                instrument.runOnMainSync { activity.finish() }
                if (!retainScreenshots) clearScreenshots()
            }
        }
    }
}
