package com.yapexam.app.nativebridge

import java.io.ByteArrayOutputStream
import java.util.concurrent.TimeUnit
import org.junit.Assert.*
import org.junit.Test

class AgyBridgeTest {
    @Test fun cancelledLoginCannotStartCallbackServiceOrSave() {
        val login = AgyProcess(login = true)
        login.stop()
        assertFalse(login.startCallback { fail("Started service after cancellation") })
        assertFalse(login.finishProcess(true) { fail("Saved cancelled login") })
        assertFalse(login.startCallback { fail("Started service after teardown") })
    }

    @Test fun acpClosesStdinAndGivesTheCliTimeToExitBeforeForcingTermination() {
        for (exits in listOf(true, false)) {
            val events = mutableListOf<String>()
            val op = AgyProcess(login = false)
            op.process = object : Process() {
                override fun getOutputStream() = object : ByteArrayOutputStream() {
                    override fun close() { events.add("close") }
                }
                override fun getInputStream() = error("unused")
                override fun getErrorStream() = error("unused")
                override fun waitFor() = error("unexpected unbounded wait")
                override fun exitValue() = 0
                override fun destroy() { events.add("destroy") }
                override fun destroyForcibly(): Process {
                    events.add("force")
                    return this
                }
                override fun waitFor(timeout: Long, unit: TimeUnit): Boolean {
                    events.add("wait ${unit.toMillis(timeout)}")
                    return exits || "force" in events
                }
            }
            assertTrue(op.finishProcess(true) { events.add("save") })
            val expected = mutableListOf("close", "destroy", "wait 200")
            if (!exits) expected.add("force")
            assertEquals(expected + listOf("wait 5000", "save"), events)
        }
    }
}
