package com.yapexam.app.nativebridge

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.SystemClock
import android.provider.DocumentsContract
import androidx.activity.result.ActivityResult
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.time.Instant
import java.util.UUID
import java.util.concurrent.Executors

// Only operate on a private snapshot. On restore the live file is selected by the
// validated subject path, never by a name or an ID supplied inside the payload.
internal fun projectSubject(path: String, snapshot: File, local: File? = null) {
    val id = requireNotNull(BackupPathPolicy.subject.matchEntire(path)).groupValues[1]
    val limit = BackupPathPolicy.limit(path)
    fun read(file: File): JSONObject {
        require(file.canonicalFile == file.absoluteFile && file.isFile && file.length() <= limit)
        return strictObject(file.readText()).also { require(it.getString("id") == id) }
    }
    val subject = read(snapshot)
    val key = "pluginRoleOverrides"
    val settings = subject.optJSONObject("settings")
    val removed = settings?.remove(key)
    val overrides = local?.takeIf { it.exists() }?.let { read(it).optJSONObject("settings")?.optJSONObject(key) }
    if (overrides != null) {
        (settings ?: JSONObject().also { subject.put("settings", it) }).put(key, overrides)
    } else if (removed == null) return
    val bytes = subject.toString().toByteArray()
    require(bytes.size.toLong() <= limit)
    snapshot.writeBytes(bytes)
}

internal class BackupFolderBridge(private val context: Context, private val sqlite: SqliteBridge,
                                  private val emit: (String, JSObject) -> Unit) {
    private val prefs = context.getSharedPreferences("yapexam_backup_prefs", Context.MODE_PRIVATE)
    private val live = File(context.filesDir.canonicalFile, "yapexam-v3")
    private val staging = File(context.filesDir.canonicalFile, "yapexam-backup-staging")
    private val restore = File(context.filesDir.canonicalFile, "yapexam-restore-staging")
    private val previous = File(context.filesDir.canonicalFile, "yapexam-restore-previous")
    private val journal = File(context.filesDir.canonicalFile, "yapexam-restore-journal.json")
    private val owned = listOf("subjects", "practice", "schemas", "agents", "settings.json", "deepgram-settings.json", "pdf-render-cache")
    private val executor = Executors.newSingleThreadExecutor()
    private data class Pick(val uri: Uri, val name: String, val id: String?, val generation: Long?, val expires: Long)
    private data class Stage(val token: String, val pick: Pick, val manifest: BackupPathPolicy.Manifest, val linked: Boolean)
    private val picks = mutableMapOf<String, Pick>()
    private var stage: Stage? = null
    private val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    private class Conflict : Exception()
    private class UnsupportedSchema : Exception()

    private fun atomic(file: File, bytes: ByteArray) {
        val parent = requireNotNull(file.parentFile)
        check(parent.isDirectory || parent.mkdirs())
        val tmp = File.createTempFile("write-", ".tmp", parent)
        try {
            tmp.outputStream().use { it.write(bytes); it.fd.sync() }
            Files.move(tmp.toPath(), file.toPath(), StandardCopyOption.ATOMIC_MOVE, StandardCopyOption.REPLACE_EXISTING)
        } finally { tmp.delete() }
    }

    private fun erase(file: File) {
        if (Files.isSymbolicLink(file.toPath())) { Files.delete(file.toPath()); return }
        if (file.isDirectory) requireNotNull(file.listFiles()).forEach(::erase)
        Files.deleteIfExists(file.toPath())
    }

    private fun move(from: File, to: File) {
        Files.move(from.toPath(), to.toPath(), StandardCopyOption.ATOMIC_MOVE)
    }

    private fun link(uri: String, name: String, id: String, updated: String?, committed: String? = null) {
        val edit = prefs.edit().putString("tree_uri", uri).putString("folder_name", name)
            .putString("backup_id", id).putString("last_synced_at", updated).putString("state", "idle").remove("last_error")
        if (committed != null) edit.putString("committed", committed)
        check(edit.commit())
    }

    private fun status(): JSObject {
        val configured = prefs.contains("tree_uri")
        val access = !configured || context.contentResolver.persistedUriPermissions.any {
            it.uri.toString() == prefs.getString("tree_uri", null) && it.isReadPermission && it.isWritePermission
        }
        return JSObject().put("supported", true).put("configured", configured)
            .put("folderName", prefs.getString("folder_name", null) ?: JSONObject.NULL)
            .put("state", if (access) prefs.getString("state", "idle") else "permission_lost")
            .put("lastSyncedAt", prefs.getString("last_synced_at", null) ?: JSONObject.NULL)
            .put("lastError", prefs.getString("last_error", null) ?: JSONObject.NULL).put("pendingChanges", false)
    }

    private fun report(state: String, message: String? = null) {
        prefs.edit().putString("state", state).putString("last_error", message).apply()
        emit("backup:statusChanged", status())
    }

    private fun task(call: PluginCall, linkedOperation: Boolean = false, action: () -> JSObject?) {
        executor.execute {
            try {
                val result = action()
                if (result == null) call.resolve() else call.resolve(result)
            }
            catch (e: Exception) {
                val state = when (e) { is Conflict -> "conflict"; is SecurityException -> "permission_lost"; else -> "error" }
                val message = when (state) {
                    "conflict" -> "The backup changed. Choose the folder again."
                    "permission_lost" -> "Folder access lost. Choose the folder again."
                    else -> if (e is UnsupportedSchema) "A custom schema has an unsupported filename. Use lowercase letters, numbers, underscores and hyphens, up to 64 characters."
                    else "Backup operation failed. Check the folder and available space."
                }
                if (linkedOperation) report(state, message)
                call.reject(message, "E_BACKUP")
            }
        }
    }

    fun pickerIntent() = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE).addFlags(flags or
        Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION or Intent.FLAG_GRANT_PREFIX_URI_PERMISSION)
        .putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri(
            "com.android.externalstorage.documents", "primary:Documents"))

    private fun release(uri: Uri) {
        if (uri.toString() != prefs.getString("tree_uri", null) && picks.values.none { it.uri == uri } && stage?.pick?.uri != uri) {
            try { context.contentResolver.releasePersistableUriPermission(uri, flags) } catch (_: SecurityException) { }
        }
    }

    fun picked(call: PluginCall?, result: ActivityResult) {
        if (call == null) return
        task(call) {
            if (result.resultCode != Activity.RESULT_OK) return@task null
            val uri = requireNotNull(result.data?.data)
            require(uri.scheme == "content" && DocumentsContract.isTreeUri(uri))
            context.contentResolver.takePersistableUriPermission(uri, flags)
            try {
                val tree = BackupTree(context.contentResolver, uri)
                val name = tree.label()
                val token = UUID.randomUUID().toString()
                val now = SystemClock.elapsedRealtime()
                picks.filterValues { it.expires <= now }.keys.toList().forEach { release(picks.remove(it)!!.uri) }
                require(picks.size < 8)
                val inspection = JSObject()
                val manifest = try { tree.slots().firstOrNull()?.manifest } catch (_: Exception) {
                    inspection.put("kind", "incompatible").put("reason", "This backup could not be read.")
                    null
                }
                if (!inspection.has("kind")) {
                    if (manifest == null) inspection.put("kind", "empty")
                    else inspection.put("kind", "existing_backup").put("updatedAt", manifest.updated)
                        .put("subjectCount", manifest.subjects).put("sessionCount", manifest.sessions)
                        .put("hasPractice", manifest.hasPractice)
                }
                if (inspection.getString("kind") != "incompatible")
                    picks[token] = Pick(uri, name, manifest?.id, manifest?.generation, now + 600_000)
                else release(uri)
                JSObject().put("token", token).put("folderName", name).put("inspection", inspection)
            } catch (e: Exception) { release(uri); throw e }
        }
    }

    private fun linked() = Pick(Uri.parse(requireNotNull(prefs.getString("tree_uri", null))),
        requireNotNull(prefs.getString("folder_name", null)), requireNotNull(prefs.getString("backup_id", null)), null, Long.MAX_VALUE)

    private fun consume(token: String): Pick = requireNotNull(picks.remove(token)).also {
        if (it.expires <= SystemClock.elapsedRealtime()) { release(it.uri); throw Conflict() }
    }

    private fun stagedText(path: String) = path in listOf("ui-preferences.json", "settings-preferences.json") ||
        (BackupPathPolicy.session.matches(path) && path.endsWith("/analysis-idb.json"))

    private fun validateFile(path: String, file: File) {
        require(file.isFile && !Files.isSymbolicLink(file.toPath()) && file.length() in 0..BackupPathPolicy.limit(path))
        when {
            path.endsWith(".pdf") -> file.inputStream().use {
                val header = ByteArray(5)
                require(it.read(header) == 5 && header.contentEquals("%PDF-".toByteArray()))
            }
            path.endsWith(".sqlite") -> {
                require(SqliteBridge.verifySqliteIntegrity(file))
                for (suffix in listOf("-wal", "-shm", "-journal")) Files.deleteIfExists(File(file.path + suffix).toPath())
            }
            path.endsWith("/session.json") || path.endsWith("/subject.json") -> {
                val parts = path.split('/')
                val json = strictObject(file.readText())
                require(json.getString("id") == parts[parts.lastIndex - 1])
                if (parts.size > 3) require(json.getString("subjectId") == parts[1])
            }
            path.endsWith("/cover-ink.json") -> strictObject(file.readText())
            path == "deepgram-settings.json" -> {
                val json = strictObject(file.readText())
                require(json.length() == 1 && json.has("sttProfile") &&
                    (json.isNull("sttProfile") || json.getString("sttProfile") == "nova-3-multilingual"))
            }
        }
    }

    private fun practiceSnapshot(): File? {
        val db = File(staging, "practice/practice.sqlite")
        check(db.parentFile!!.isDirectory || db.parentFile!!.mkdirs())
        return db.takeIf { sqlite.checkpointAndCopy("${FsBridge.DATA_ROOT}/practice/practice.sqlite", db) }
    }

    private fun fingerprint(file: File): String {
        val stat = try { android.system.Os.stat(file.path) } catch (error: android.system.ErrnoException) {
            if (error.errno == android.system.OsConstants.ENOENT) throw LocalBackupChanged()
            throw error
        }
        return "${stat.st_dev}:${stat.st_ino}:${stat.st_size}:${file.lastModified()}"
    }

    private fun sync(call: PluginCall): JSObject {
        val snapshots = File(staging, "mutable")
        erase(snapshots)
        try { return publishSync(call, snapshots) }
        finally { erase(snapshots) }
    }

    private fun publishSync(call: PluginCall, snapshots: File): JSObject {
        val pick = linked()
        val tree = BackupTree(context.contentResolver, pick.uri)
        val slots = tree.slots()
        val old = slots.firstOrNull()?.manifest
        if (old?.id != pick.id && (old != null || prefs.contains("last_synced_at"))) throw Conflict()
        val files = mutableMapOf<String, BackupPathPolicy.Entry>()
        val uploads = mutableMapOf<String, File>()
        val cacheFile = File(staging, "hash-cache.json")
        val cache = try {
            if (cacheFile.isFile) JSONObject(cacheFile.readText()) else JSONObject()
        } catch (_: org.json.JSONException) {
            JSONObject()
        } catch (_: java.io.IOException) {
            JSONObject()
        }
        val nextCache = JSONObject()
        val verifyRemote = prefs.getBoolean("verify_remote", false)
        val observed = mutableMapOf<File, String>()
        fun add(path: String, file: File) {
            val limit = BackupPathPolicy.limit(path)
            require(limit > 0 && file.canonicalFile == file.absoluteFile)
            val stamp = fingerprint(file)
            if (!file.isFile) {
                if (!file.exists()) throw LocalBackupChanged()
                throw IllegalArgumentException()
            }
            var size = file.length()
            require(size <= limit)
            val pdf = path.endsWith(".pdf")
            val local = file.startsWith(live)
            if (local) observed[file] = stamp
            val prev = old?.files?.get(path)
            val cached = cache.optJSONObject(path)
            val source = if (local && !pdf) File(snapshots, path) else file
            var sha = if (pdf && cached?.optString("fingerprint") == stamp &&
                prev != null && prev.sha256 == cached.optString("sha")) prev.sha256
            else try {
                file.inputStream().use { input ->
                    if (source == file) transfer(input, null, limit).second
                    else {
                        val parent = requireNotNull(source.parentFile)
                        check(parent.isDirectory || parent.mkdirs())
                        source.outputStream().use { transfer(input, it, limit).second }
                    }
                }
            } catch (_: java.io.FileNotFoundException) { throw LocalBackupChanged() }
            if (fingerprint(file) != stamp || size != source.length()) throw LocalBackupChanged()
            if (BackupPathPolicy.subject.matches(path)) {
                check(source != file)
                projectSubject(path, source)
                val projected = source.inputStream().use { transfer(it, null, limit) }
                size = projected.first
                sha = projected.second
            }
            if (path == "deepgram-settings.json") validateFile(path, source)
            if (pdf) nextCache.put(path, JSONObject().put("fingerprint", stamp).put("sha", sha))
            files[path] = if (prev != null && prev.size == size && prev.sha256 == sha && tree.present(prev) &&
                (!verifyRemote || tree.matches(prev))) prev
                else BackupPathPolicy.Entry(sha, size).also { uploads[path] = source }
        }
        val deferred = call.getArray("deferred") ?: JSONArray()
        val skip = (0 until deferred.length()).map { deferred.getString(it) }.toSet()
        if (skip.any { path -> old?.files?.get(path)?.let(tree::present) != true }) {
            report("idle")
            return status().put("pendingChanges", true)
        }
        fun visit(dir: File) {
            require(dir.canonicalFile == dir.absoluteFile)
            observed[dir] = fingerprint(dir)
            val children = dir.listFiles() ?: throw LocalBackupChanged()
            children.forEach { file ->
                val path = file.relativeTo(live).invariantSeparatorsPath
                if (path.startsWith("schemas/") && file.isFile && path.endsWith(".md") && BackupPathPolicy.limit(path) == 0L) {
                    throw UnsupportedSchema()
                }
                val directory = path.matches(Regex("subjects(/[a-f0-9]{32}(/sessions(/[a-f0-9]{32})?)?)?|schemas|agents"))
                if (directory) {
                    if (!file.exists()) throw LocalBackupChanged()
                    if (file.isDirectory) visit(file)
                } else if (path.endsWith("/analysis-v5.sqlite")) {
                    val snapshot = path.substringBeforeLast('/') + "/analysis-idb.json"
                    if (BackupPathPolicy.session.matches(snapshot)) {
                        observed[file] = fingerprint(file)
                        require(file.canonicalFile == file.absoluteFile)
                        if (file.length() != 21L) {
                            if (!file.exists()) throw LocalBackupChanged()
                            throw IllegalArgumentException()
                        }
                        val marker = try { file.readText() } catch (_: java.io.FileNotFoundException) { throw LocalBackupChanged() }
                        require(marker == "yapexam-indexeddb-v1\n")
                        if (snapshot in skip) old?.files?.get(snapshot)?.let { files[snapshot] = it }
                        else add(snapshot, File(staging, snapshot))
                    }
                } else if (!stagedText(path) && path != "practice/practice.sqlite" && BackupPathPolicy.limit(path) > 0) add(path, file)
            }
        }
        visit(live)
        listOf("ui-preferences.json", "settings-preferences.json").forEach { add(it, File(staging, it)) }
        val db = practiceSnapshot()
        val hasPractice = db != null && SqliteBridge.snapshotHasCards(db)
        if (db != null) add("practice/practice.sqlite", db)
        fun checkLocalFiles() {
            if (observed.any { (file, stamp) -> fingerprint(file) != stamp }) throw LocalBackupChanged()
        }
        checkLocalFiles()
        if (old != null && uploads.isEmpty() && files == old.files && hasPractice == old.hasPractice) {
            atomic(cacheFile, nextCache.toString().toByteArray())
            prefs.edit().remove("verify_remote").apply()
            report("idle")
            return status()
        }
        val manifest = BackupPathPolicy.Manifest(requireNotNull(pick.id), (old?.generation ?: 0) + 1,
            Instant.now().toString(), requireNotNull(context.packageManager.getPackageInfo(context.packageName, 0).versionName),
            files, hasPractice)
        manifest.validate()
        if (manifest.subjects == 0 && !hasPractice && old != null && (old.subjects > 0 || old.hasPractice)) throw Conflict()
        uploads.forEach { (path, file) -> tree.upload(file, files.getValue(path)) }
        // Re-inspect at publication after streaming large files. Another device
        // may have changed the folder while the upload was in progress.
        val latest = BackupTree(context.contentResolver, pick.uri).slots()
        if (latest != slots) throw Conflict()
        checkLocalFiles()
        tree.publish(manifest, slots)
        atomic(cacheFile, nextCache.toString().toByteArray())
        link(pick.uri.toString(), pick.name, manifest.id, manifest.updated)
        prefs.edit().remove("verify_remote").apply()
        emit("backup:statusChanged", status())
        return status()
    }

    private fun stageRestore(pick: Pick, linked: Boolean): JSObject {
        require(!journal.exists() && stage == null)
        val tree = BackupTree(context.contentResolver, pick.uri)
        val manifest = requireNotNull(tree.slots().firstOrNull()?.manifest)
        if (manifest.id != pick.id || (pick.generation != null && manifest.generation != pick.generation)) throw Conflict()
        erase(restore)
        val paths = JSONArray()
        for ((path, entry) in manifest.files) {
            val file = File(restore, path)
            tree.download(file, entry)
            validateFile(path, file)
            if (path.endsWith("/analysis-idb.json")) paths.put(path)
        }
        require(listOf("ui-preferences.json", "settings-preferences.json").all { it in manifest.files })
        val token = UUID.randomUUID().toString()
        stage = Stage(token, pick, manifest, linked)
        return JSObject().put("stageId", token).put("sessionIdbPaths", paths)
            .put("uiPreferencesJson", File(restore, "ui-preferences.json").readText())
            .put("settingsPreferencesJson", File(restore, "settings-preferences.json").readText())
    }

    private fun prepare(s: Stage) {
        require(!journal.exists() && !previous.exists())
        // Download and identity checks have passed and the workspace is quiescent.
        for (path in s.manifest.files.keys.filter(BackupPathPolicy.subject::matches)) {
            projectSubject(path, File(restore, path), File(live, path))
        }
        val settings = File(live, "settings.json")
        val merged = if (settings.exists()) strictObject(settings.readText()) else JSONObject().put("version", 1).put("roleRouting", JSONObject())
        val incoming = strictObject(File(restore, "settings-preferences.json").readText())
        for (key in listOf("pageTimeoutSeconds", "visionConcurrency", "analysisImageFormat")) merged.put(key, incoming.get(key))
        merged.put("visionPagesPerCall", incoming.optInt("visionPagesPerCall", 1))
        atomic(File(restore, "settings.json"), merged.toString().toByteArray())
        // JS validated and retained these payloads. Only marker files enter the workspace.
        for (path in s.manifest.files.keys.filter { it.endsWith("/analysis-idb.json") }) {
            val json = File(restore, path)
            atomic(File(json.parentFile, "analysis-v5.sqlite"), "yapexam-indexeddb-v1\n".toByteArray())
            val validated = File(restore, "snapshots/$path")
            check(validated.parentFile!!.mkdirs())
            move(json, validated)
        }
        val originals = owned.filter { File(live, it).exists() }
        check(previous.mkdir())
        val record = JSONObject().put("phase", "swapping").put("originals", JSONArray(originals))
            .put("stageId", s.token)
        atomic(journal, record.toString().toByteArray())
        originals.forEach { move(File(live, it), File(previous, it)) }
        owned.forEach { key -> File(restore, key).takeIf { it.exists() }?.let { move(it, File(live, key)) } }
    }

    fun recoverInterruptedRestore() {
        if (journal.isFile) {
            val record = strictObject(journal.readText())
            if (record.getString("stageId") != prefs.getString("committed", null)) {
                val originals = record.getJSONArray("originals")
                val existed = (0 until originals.length()).map { originals.getString(it) }.toSet()
                owned.forEach { key ->
                    val saved = File(previous, key)
                    val current = File(live, key)
                    if (saved.exists()) { erase(current); move(saved, current) }
                    else if (key !in existed) erase(current)
                }
            }
            Files.delete(journal.toPath())
        }
        erase(previous)
        erase(restore)
        stage = null
        if (prefs.getString("state", null) in setOf("syncing", "restoring")) {
            prefs.edit().putString("state", "idle").apply()
        }
    }

    fun run(call: PluginCall, method: String) = task(call,
        linkedOperation = method == "sync" || (method == "stage" && call.getString("token") == null)
    ) {
        fun token() = requireNotNull(call.getString("token"))
        fun current() = requireNotNull(stage).also { require(it.token == call.getString("stageId")) }
        when (method) {
            "practice" -> JSObject().put("hasPractice", practiceSnapshot()?.let { SqliteBridge.snapshotHasCards(it) } ?: false)
            "status" -> status()
            "committed" -> JSObject().put("stageId", prefs.getString("committed", null) ?: JSONObject.NULL)
            "discard" -> { picks.remove(token())?.let { release(it.uri) }; null }
            "link" -> {
                val pick = consume(token())
                try {
                    val old = BackupTree(context.contentResolver, pick.uri).slots().firstOrNull()?.manifest
                    if (pick.id != old?.id || pick.generation != old?.generation) throw Conflict()
                    require(call.getString("mode") == if (old == null) "use_empty" else "overwrite_remote")
                    val former = prefs.getString("tree_uri", null)
                    check(prefs.edit().putBoolean("verify_remote", old != null).commit())
                    link(pick.uri.toString(), pick.name, old?.id ?: UUID.randomUUID().toString(), old?.updated)
                    former?.let { release(Uri.parse(it)) }
                    status()
                } finally { release(pick.uri) }
            }
            "disconnect" -> {
                require(stage == null)
                val former = prefs.getString("tree_uri", null)
                val committed = prefs.getString("committed", null)
                check(prefs.edit().clear().putString("committed", committed).commit())
                former?.let { release(Uri.parse(it)) }
                status()
            }
            "write" -> {
                val path = requireNotNull(call.getString("path"))
                require(stagedText(path))
                val bytes = requireNotNull(call.getString("text")).toByteArray()
                require(bytes.size.toLong() <= BackupPathPolicy.limit(path))
                atomic(File(staging, path), bytes)
                null
            }
            "sync" -> {
                require(stage == null)
                report("syncing")
                try { sync(call) } catch (error: Exception) {
                    if (error !is SqliteBridge.SnapshotBusy && error !is LocalBackupChanged) throw error
                    report("idle")
                    status().put("pendingChanges", true)
                }
            }
            "stage" -> {
                val selection = call.getString("token")
                val pick = selection?.let(::consume) ?: linked()
                try {
                    if (selection == null) report("restoring")
                    stageRestore(pick, linked = selection == null)
                }
                catch (e: Exception) { release(pick.uri); throw e }
            }
            "read" -> {
                val s = current()
                val path = requireNotNull(call.getString("path"))
                require(path in s.manifest.files && path.endsWith("/analysis-idb.json"))
                JSObject().put("text", (if (journal.isFile) File(restore, "snapshots/$path") else File(restore, path)).readText())
            }
            "prepare" -> { prepare(current()); null }
            "finalize" -> {
                val s = current()
                require(journal.isFile)
                val former = prefs.getString("tree_uri", null)
                link(s.pick.uri.toString(), s.pick.name, s.manifest.id, s.manifest.updated, s.token)
                recoverInterruptedRestore()
                erase(staging)
                former?.let { release(Uri.parse(it)) }
                null
            }
            "rollback", "abort" -> {
                val s = current()
                recoverInterruptedRestore()
                release(s.pick.uri)
                if (s.linked) report("idle")
                null
            }
            else -> throw IllegalArgumentException()
        }
    }

    fun reset() = executor.execute {
        val uris = picks.values.map { it.uri } + listOfNotNull(stage?.pick?.uri)
        picks.clear()
        recoverInterruptedRestore()
        uris.forEach(::release)
    }

    fun close() { executor.shutdown() }
}
