package com.yapexam.app.nativebridge

import java.time.Instant
import java.util.UUID
import org.json.JSONObject

internal object BackupPathPolicy {
    const val MAX_FILES = 10_000
    const val MAX_TOTAL = 4L * 1024 * 1024 * 1024
    private const val K = 1024L
    private const val M = K * K
    private const val ID = "[0-9a-f]{32}"
    val subject = Regex("subjects/($ID)/subject\\.json")
    val session = Regex("subjects/($ID)/sessions/($ID)/(session\\.json|question\\.pdf|scheme\\.pdf|cover-ink\\.json|analysis-idb\\.json)")
    private val schema = Regex("schemas/[a-z0-9][a-z0-9_-]{0,63}\\.md")
    private val agent = Regex("agents/(vision|grader|formatter|anki|cardmaker)\\.md")
    val directory = Regex("subjects(/$ID(/sessions(/$ID)?)?)?|schemas(/plugins)?|agents")
    val digest = Regex("[0-9a-f]{64}")
    private val uuid = Regex("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")

    fun limit(path: String): Long = when {
        path == "settings-preferences.json" -> 64 * K
        path == "ui-preferences.json" -> 256 * K
        path == "deepgram-settings.json" -> 16 * K
        schema.matches(path) || agent.matches(path) || path == "schemas/plugins/anki.md" -> 512 * K
        path == "practice/practice.sqlite" -> 64 * M
        subject.matches(path) -> 256 * K
        session.matches(path) -> when (path.substringAfterLast('/')) {
            "analysis-idb.json" -> 64 * M
            "cover-ink.json" -> 16 * M
            "session.json" -> 256 * K
            else -> 200 * M
        }
        else -> 0
    }

    fun folderLabel(value: String) = value.replace(Regex("[\\p{C}/\\\\]"), " ").trim().take(80).ifBlank { "Backup folder" }

    data class Entry(val sha256: String, val size: Long, val objectId: String = UUID.randomUUID().toString()) {
        val name get() = "yapexam-data-$objectId.bin"
    }

    data class Manifest(val id: String, val generation: Long, val updated: String, val version: String,
                        val files: Map<String, Entry>, val hasPractice: Boolean) {
        val subjects get() = files.keys.count { subject.matches(it) }
        val sessions get() = files.keys.count { it.endsWith("/session.json") }
        fun summary() = JSONObject().put("subjectCount", subjects).put("sessionCount", sessions).put("hasPractice", hasPractice)
        fun json(): JSONObject {
            val entries = JSONObject()
            files.forEach { (key, entry) -> entries.put(key, JSONObject().put("sha256", entry.sha256)
                .put("size", entry.size).put("objectId", entry.objectId)) }
            return JSONObject().put("formatVersion", 1).put("workspaceVersion", 3).put("backupId", id)
                .put("generation", generation).put("updatedAt", updated).put("appVersion", version)
                .put("summary", summary()).put("files", entries)
        }

        fun validate() {
            require(uuid.matches(id) && generation in 1..9_007_199_254_740_991L && version.length in 1..128)
            Instant.parse(updated)
            require(files.size <= MAX_FILES)
            var total = 0L
            val objects = mutableSetOf<String>()
            files.forEach { (path, entry) ->
                val max = limit(path)
                require(max > 0 && entry.size in 0..max && digest.matches(entry.sha256))
                require(uuid.matches(entry.objectId) && objects.add(entry.objectId))
                total += entry.size
                require(total <= MAX_TOTAL)
                session.matchEntire(path)?.let {
                    val (sub, ses) = it.destructured
                    require("subjects/$sub/subject.json" in files && "subjects/$sub/sessions/$ses/session.json" in files)
                }
            }
            require(!hasPractice || "practice/practice.sqlite" in files)
        }
    }

    /** The newest previous generation remains available for recovery. Only
     * objects named by a superseded valid manifest are eligible for removal. */
    fun expiredObjects(previous: List<Manifest>, next: Manifest): Set<String> {
        val retained = (next.files.values + previous.firstOrNull()?.files.orEmpty().values)
            .mapTo(mutableSetOf()) { it.name }
        return previous.drop(1).flatMap { it.files.values }.map { it.name }.toSet() - retained
    }

    private fun integer(o: JSONObject, key: String): Long = when (val n = o.get(key)) {
        is Long -> n
        is Int -> n.toLong()
        else -> throw IllegalArgumentException()
    }

    fun parse(o: JSONObject): Manifest {
        require(integer(o, "formatVersion") == 1L && integer(o, "workspaceVersion") == 3L)
        val entries = o.getJSONObject("files")
        require(entries.length() <= MAX_FILES)
        val files = entries.keys().asSequence().associateWith {
            val v = entries.getJSONObject(it)
            Entry(v.getString("sha256"), integer(v, "size"), v.getString("objectId"))
        }
        val summary = o.getJSONObject("summary")
        val manifest = Manifest(o.getString("backupId"), integer(o, "generation"), o.getString("updatedAt"),
            o.getString("appVersion"), files, summary.get("hasPractice") as Boolean)
        manifest.validate()
        require(integer(summary, "subjectCount") == manifest.subjects.toLong() &&
            integer(summary, "sessionCount") == manifest.sessions.toLong())
        return manifest
    }
}
