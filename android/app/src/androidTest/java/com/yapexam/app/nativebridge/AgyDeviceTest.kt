package com.yapexam.app.nativebridge

import android.content.Intent
import android.net.ConnectivityManager
import android.provider.Settings
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import com.yapexam.app.MainActivity
import org.junit.Assert.*
import org.junit.Assume.assumeTrue
import org.junit.Test
import org.junit.runner.RunWith
import java.io.File

/** Exercise the packaged binary on an isolated offline ARM64 installation.
 * No login, model turn, account or ordinary YapExam data. */
@RunWith(AndroidJUnit4::class)
class AgyDeviceTest {
    @Test fun disconnectedDiscovery() {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val context = instrument.targetContext
        assumeTrue(context.packageName == "com.yapexam.app.oauthfixture" &&
            InstrumentationRegistry.getArguments().getString("agyOffline") == "true")
        assertEquals(1, Settings.Global.getInt(context.contentResolver, Settings.Global.AIRPLANE_MODE_ON, 0))
        assumeTrue(android.os.Build.VERSION.SDK_INT >= 29)
        instrument.uiAutomation.adoptShellPermissionIdentity(android.Manifest.permission.ACCESS_NETWORK_STATE)
        try { assertNull(context.getSystemService(ConnectivityManager::class.java).activeNetwork) }
        finally { instrument.uiAutomation.dropShellPermissionIdentity() }
        val root = context.noBackupFilesDir
        assertFalse(File(root, "agy.sealed").exists())
        val activity = instrument.startActivitySync(
            Intent(context, MainActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        ) as MainActivity
        try {
            waitFor("AGY unavailable") { js(activity, "!!window.harness && document.documentElement.dataset.agy === 'true'") == "true" }
            js(activity, """
                window.agyTest = "pending";
                window.harness['provider:acp-discover'](undefined).then(r => {
                    window.agyTest = r.ok ? r.value.connectionState : "failed";
                }); true
            """)
            waitFor("ACP did not settle", 55_000) { js(activity, "window.agyTest") != "\"pending\"" }
            assertEquals("\"authentication\"", js(activity, "window.agyTest"))
            assertTrue(File(root, "agy-runs").listFiles().isNullOrEmpty())
            assertFalse(File(root, "agy.sealed").exists())
        } finally { instrument.runOnMainSync { activity.finish() } }
    }
}
