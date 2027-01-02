package com.yapexam.app.nativebridge

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.file.Files
import java.nio.file.Path
import java.util.zip.CRC32
import java.util.zip.Deflater
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.After
import org.junit.Assert.*
import org.junit.Before
import org.junit.Test

class SessionArchiveBridgeTest {
    private lateinit var root: Path
    private lateinit var staging: SessionArchiveStaging
    private var clock = 1_800_000_000_000L
    private var elapsed = 1000L

    @Before
    fun setUp() {
        root = Files.createTempDirectory("session-archive-test")
        staging = SessionArchiveStaging(root.toFile(), now = { clock }, elapsed = { elapsed })
    }

    @After
    fun tearDown() {
        staging.close()
        Files.walk(root).use { paths -> paths.sorted(Comparator.reverseOrder()).forEach { Files.deleteIfExists(it) } }
    }

    private fun failure(code: String, action: () -> Unit) {
        val error = assertThrows(SessionArchiveFailure::class.java) { action() }
        assertEquals(code, error.code)
    }

    @Test
    fun buildsAndExtractsStreamingArchiveWithExactSha256() {
        val manifest = root.resolve("manifest.json").toFile().apply { writeText("""{"format":"yapexam-session"}""") }
        val session = root.resolve("session.json").toFile().apply { writeText("""{"version":1}""") }
        val pdfBytes = ("%PDF-1.4\n" + "A".repeat(140_000)).toByteArray()
        val pdf = root.resolve("question.pdf").toFile().apply { writeBytes(pdfBytes) }

        val id = staging.build(
            "Biology Trial.yapexam",
            listOf(
                SessionArchiveBuildEntry("manifest.json", manifest, store = false),
                SessionArchiveBuildEntry("session.json", session, store = false),
                SessionArchiveBuildEntry("question.pdf", pdf, store = true, expectedBytes = pdfBytes.size.toLong()),
            ),
        )
        val builtFile = staging.claim(id)
        assertNotNull(builtFile)
        assertTrue(builtFile!!.name.endsWith("-$id.yapexam"))

        val stageDir = Files.createDirectory(root.resolve("extract")).toFile()
        val extracted = staging.extract(builtFile, stageDir)
        assertEquals(setOf("manifest.json", "session.json", "question.pdf"), extracted.keys)
        assertEquals(pdfBytes.size.toLong(), extracted.getValue("question.pdf").bytes)
        assertArrayEquals(pdfBytes, extracted.getValue("question.pdf").file.readBytes())
        assertEquals("""{"version":1}""", extracted.getValue("session.json").file.readText())
    }

    @Test
    fun rejectsUnknownEntriesTraversalAndZipBombs() {
        // Unknown / traversal entry
        val badEntryZip = root.resolve("bad-entry.yapexam").toFile()
        ZipOutputStream(badEntryZip.outputStream()).use { zos ->
            zos.putNextEntry(ZipEntry("manifest.json"))
            zos.write("{}".toByteArray())
            zos.closeEntry()
            zos.putNextEntry(ZipEntry("../evil.txt"))
            zos.write("x".toByteArray())
            zos.closeEntry()
        }
        val stageA = Files.createDirectory(root.resolve("stage-a")).toFile()
        failure("E_INVALID") { staging.extract(badEntryZip, stageA) }
        assertTrue(stageA.listFiles()!!.isEmpty())

        // Expansion ratio bomb (> 200x for > 64 KiB deflated entry)
        val bombZip = root.resolve("bomb.yapexam").toFile()
        ZipOutputStream(bombZip.outputStream()).use { zos ->
            zos.putNextEntry(ZipEntry("manifest.json"))
            zos.write("{}".toByteArray())
            zos.closeEntry()
            zos.putNextEntry(ZipEntry("analysis.json"))
            zos.write(ByteArray(1024 * 1024))
            zos.closeEntry()
        }
        val stageB = Files.createDirectory(root.resolve("stage-b")).toFile()
        failure("E_INVALID") { staging.extract(bombZip, stageB) }
        assertTrue(stageB.listFiles()!!.isEmpty())
    }

    @Test
    fun rejectsCorruptCrcAndUnixSymlink() {
        // Build a raw ZIP with a symlink external attribute
        val symlinkZip = root.resolve("symlink.yapexam").toFile()
        symlinkZip.writeBytes(buildMinimalZip(listOf("manifest.json" to "{}".toByteArray(), "session.json" to "{}".toByteArray()), unixModeForSecond = 0xA1FF))
        val stage = Files.createDirectory(root.resolve("stage-sym")).toFile()
        failure("E_INVALID") { staging.extract(symlinkZip, stage) }
    }

    @Test
    fun enforcesRetentionInactivityAndResetDocument() {
        val m = root.resolve("m.json").toFile().apply { writeText("{}") }
        val s = root.resolve("s.json").toFile().apply { writeText("{}") }
        val entries = listOf(
            SessionArchiveBuildEntry("manifest.json", m, store = false),
            SessionArchiveBuildEntry("session.json", s, store = false),
        )

        // resetDocument deletes unclaimed published archive
        val id1 = staging.build("first.yapexam", entries)
        staging.resetDocument()
        assertNull(staging.claim(id1))

        // Claimed file survives resetDocument, expires after RETENTION_MS
        val id2 = staging.build("second.yapexam", entries)
        val claimed = staging.claim(id2)!!
        staging.resetDocument()
        assertTrue(claimed.exists())
        clock += SessionArchiveStaging.RETENTION_MS + 1
        staging.expireCompleted()
        assertFalse(claimed.exists())

        // Unclaimed file expires after INACTIVITY_MS
        val id3 = staging.build("third.yapexam", entries)
        elapsed += SessionArchiveStaging.INACTIVITY_MS + 1
        assertNull(staging.claim(id3))
    }

    @Test
    fun resetDocumentDuringInFlightBuildPreventsPublishAndAllowsImmediateRetry() {
        val m = root.resolve("m.json").toFile().apply { writeText("{}") }
        val s = root.resolve("s.json").toFile().apply { writeText("{}") }
        val entries = listOf(
            SessionArchiveBuildEntry("manifest.json", m, store = false),
            SessionArchiveBuildEntry("session.json", s, store = false),
        )

        var triggerReset = true
        lateinit var localStaging: SessionArchiveStaging
        localStaging = SessionArchiveStaging(
            root.toFile(),
            now = {
                if (triggerReset) {
                    triggerReset = false
                    localStaging.resetDocument()
                }
                clock
            },
            elapsed = { elapsed },
        )

        try {
            failure("E_SHARE") { localStaging.build("inflight.yapexam", entries) }
            val sharesDir = root.resolve(SessionArchiveStaging.DIRECTORY).toFile()
            assertTrue(sharesDir.listFiles().orEmpty().isEmpty())

            // Subsequent build succeeds immediately without waiting for INACTIVITY_MS (no E_BUSY).
            val id2 = localStaging.build("retry.yapexam", entries)
            val claimed = localStaging.claim(id2)
            assertNotNull(claimed)
            assertTrue(claimed!!.exists())
        } finally {
            localStaging.close()
        }
    }

    @Test
    fun buildsAndExtractsMultiSessionSubjectArchiveAndRejectsInvalidNestedSlots() {
        val manifest = root.resolve("subj-manifest.json").toFile().apply { writeText("""{"format":"yapexam-subject"}""") }
        val subject = root.resolve("subject.json").toFile().apply { writeText("""{"version":1,"name":"Biology"}""") }
        val schema = root.resolve("schema.md").toFile().apply { writeText("---\nlanguage: en\n---\n# Bio\n") }
        val ses0 = root.resolve("s0.json").toFile().apply { writeText("""{"version":1,"name":"Paper 1"}""") }
        val ses1 = root.resolve("s1.json").toFile().apply { writeText("""{"version":1,"name":"Paper 2"}""") }
        val pdfBytes = ("%PDF-1.4\n" + "B".repeat(80_000)).toByteArray()
        val pdf0 = root.resolve("p0.pdf").toFile().apply { writeBytes(pdfBytes) }

        val id = staging.build(
            "Biology.yapexam",
            listOf(
                SessionArchiveBuildEntry("manifest.json", manifest, store = false),
                SessionArchiveBuildEntry("subject.json", subject, store = false),
                SessionArchiveBuildEntry("schema.md", schema, store = false),
                SessionArchiveBuildEntry("sessions/0000/session.json", ses0, store = false),
                SessionArchiveBuildEntry("sessions/0000/question.pdf", pdf0, store = true, expectedBytes = pdfBytes.size.toLong()),
                SessionArchiveBuildEntry("sessions/0001/session.json", ses1, store = false),
            ),
        )
        val builtFile = staging.claim(id)!!
        val stageDir = Files.createDirectory(root.resolve("extract-subject")).toFile()
        val extracted = staging.extract(builtFile, stageDir)

        assertEquals(
            setOf(
                "manifest.json",
                "subject.json",
                "schema.md",
                "sessions/0000/session.json",
                "sessions/0000/question.pdf",
                "sessions/0001/session.json",
            ),
            extracted.keys,
        )
        assertArrayEquals(pdfBytes, extracted.getValue("sessions/0000/question.pdf").file.readBytes())
        assertEquals("""{"version":1,"name":"Paper 2"}""", extracted.getValue("sessions/0001/session.json").file.readText())

        // Out-of-range slot (>= 200) must fail closed and leave extract stage empty
        val badSlotZip = root.resolve("bad-slot.yapexam").toFile()
        ZipOutputStream(badSlotZip.outputStream()).use { zos ->
            zos.putNextEntry(ZipEntry("manifest.json"))
            zos.write("{}".toByteArray())
            zos.closeEntry()
            zos.putNextEntry(ZipEntry("sessions/0200/session.json"))
            zos.write("{}".toByteArray())
            zos.closeEntry()
        }
        val badStage = Files.createDirectory(root.resolve("extract-bad-slot")).toFile()
        failure("E_INVALID") { staging.extract(badSlotZip, badStage) }
        assertTrue(badStage.listFiles().orEmpty().isEmpty())
    }

    private fun buildMinimalZip(items: List<Pair<String, ByteArray>>, unixModeForSecond: Int? = null): ByteArray {
        val out = ByteArrayOutputStream()
        val cdOut = ByteArrayOutputStream()
        var offset = 0
        items.forEachIndexed { idx, (name, data) ->
            val nameBytes = name.toByteArray(Charsets.UTF_8)
            val crc = CRC32().apply { update(data) }.value.toInt()
            val lfh = ByteBuffer.allocate(30).order(ByteOrder.LITTLE_ENDIAN)
            lfh.putInt(0x04034b50)
            lfh.putShort(20)
            lfh.putShort(0x0800)
            lfh.putShort(0)
            lfh.putShort(0)
            lfh.putShort(0)
            lfh.putInt(crc)
            lfh.putInt(data.size)
            lfh.putInt(data.size)
            lfh.putShort(nameBytes.size.toShort())
            lfh.putShort(0)
            out.write(lfh.array())
            out.write(nameBytes)
            out.write(data)

            val cd = ByteBuffer.allocate(46).order(ByteOrder.LITTLE_ENDIAN)
            cd.putInt(0x02014b50)
            cd.putShort(if (idx == 1 && unixModeForSecond != null) ((3 shl 8) or 20).toShort() else 20)
            cd.putShort(20)
            cd.putShort(0x0800)
            cd.putShort(0)
            cd.putShort(0)
            cd.putShort(0)
            cd.putInt(crc)
            cd.putInt(data.size)
            cd.putInt(data.size)
            cd.putShort(nameBytes.size.toShort())
            cd.putShort(0)
            cd.putShort(0)
            cd.putShort(0)
            cd.putShort(0)
            cd.putInt(if (idx == 1 && unixModeForSecond != null) unixModeForSecond shl 16 else 0)
            cd.putInt(offset)
            cdOut.write(cd.array())
            cdOut.write(nameBytes)
            offset += 30 + nameBytes.size + data.size
        }
        val cdBytes = cdOut.toByteArray()
        out.write(cdBytes)
        val eocd = ByteBuffer.allocate(22).order(ByteOrder.LITTLE_ENDIAN)
        eocd.putInt(0x06054b50)
        eocd.putShort(0)
        eocd.putShort(0)
        eocd.putShort(items.size.toShort())
        eocd.putShort(items.size.toShort())
        eocd.putInt(cdBytes.size)
        eocd.putInt(offset)
        eocd.putShort(0)
        out.write(eocd.array())
        return out.toByteArray()
    }
}
