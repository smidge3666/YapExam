package com.yapexam.app.nativebridge

import androidx.test.ext.junit.runners.AndroidJUnit4
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test
import org.junit.runner.RunWith

@RunWith(AndroidJUnit4::class)
class PickersDisplayNameTest {
    @Test
    fun preservesReadableNamesWithoutAcceptingPathSeparatorsOrControls() {
        assertEquals("Kertas Percubaan 化学.PDF", sanitizePdfDisplayName("Kertas Percubaan 化学.PDF"))
        assertEquals("_unsafe_name___.pdf", sanitizePdfDisplayName("../unsafe\\name\u0000\n\u202e.pdf"))
        assertEquals("Trial Paper.pdf", sanitizePdfDisplayName("Trial Paper"))
        assertEquals("📝".repeat(120) + ".pdf", sanitizePdfDisplayName("📝".repeat(150) + ".pdf"))
        assertNull(sanitizePdfDisplayName(null))
        assertNull(sanitizePdfDisplayName(".pdf"))
        assertNull(sanitizePdfDisplayName("..."))
    }
}
