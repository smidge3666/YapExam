package com.yapexam.app

import android.content.ClipData
import android.content.Intent
import android.net.Uri
import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class MainActivityIntentTest {
    private fun assertSanitized(intent: Intent) {
        assertEquals(Intent.ACTION_MAIN, intent.action)
        assertEquals(MainActivity::class.java.name, intent.component?.className)
        assertNull(intent.data)
        assertNull(intent.extras)
        assertNull(intent.clipData)
        assertNull(intent.categories)
    }

    @Test
    fun coldAndWarmBrowserIntentsAreSanitized() {
        val instrument = InstrumentationRegistry.getInstrumentation()
        val context = instrument.targetContext
        fun browserIntent(action: String = Intent.ACTION_VIEW, withData: Boolean = true) =
            Intent(context, MainActivity::class.java).setAction(action).apply {
                if (withData) data = Uri.parse("yapexam://oauth-return?state=fixture-state&code=fixture-code")
                addCategory(Intent.CATEGORY_BROWSABLE)
                putExtra(Intent.EXTRA_REFERRER, Uri.parse("https://example.invalid/fixture"))
                putExtra(Intent.EXTRA_REFERRER_NAME, "fixture-referrer")
                putExtra("fixture-extra", "fixture-value")
                clipData = ClipData.newPlainText("fixture", "fixture-clip")
            }

        val cold = browserIntent().addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
        val activity = instrument.startActivitySync(cold) as MainActivity
        try {
            instrument.runOnMainSync {
                assertSanitized(activity.intent)
                // Capacitor captures the launch URI during Bridge construction,
                // before its own initial onNewIntent call.
                assertNull(activity.bridge.intentUri)

                for (warm in listOf(
                    browserIntent(),
                    browserIntent(withData = false),
                    browserIntent(action = Intent.ACTION_MAIN)
                )) {
                    instrument.callActivityOnNewIntent(activity, warm)
                    assertSanitized(activity.intent)
                    assertNull(activity.bridge.intentUri)
                }

                val ordinary = Intent(context, MainActivity::class.java).setAction(Intent.ACTION_MAIN)
                instrument.callActivityOnNewIntent(activity, ordinary)
                assertSame(ordinary, activity.intent)

                // Android normally supplies a launch intent. Directly exercise
                // the nullable sanitizer used by onCreate for the absent case.
                val sanitize = MainActivity::class.java
                    .getDeclaredMethod("sanitizeBrowserIntent", Intent::class.java).apply { isAccessible = true }
                assertSanitized(sanitize.invoke(activity, null) as Intent)
            }
        } finally {
            instrument.runOnMainSync { activity.finish() }
        }
    }
}
