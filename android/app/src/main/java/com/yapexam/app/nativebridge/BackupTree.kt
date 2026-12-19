package com.yapexam.app.nativebridge

import android.content.ContentResolver
import android.net.Uri
import android.provider.DocumentsContract as DC
import android.provider.DocumentsContract.Document as Doc
import android.util.JsonReader
import android.util.JsonToken
import java.io.File
import java.io.InputStream
import java.io.OutputStream
import java.io.StringReader
import java.security.MessageDigest
import org.json.JSONObject

internal fun ByteArray.hex() = joinToString("") { "%02x".format(it) }

internal fun transfer(input: InputStream, output: OutputStream?, limit: Long): Pair<Long, String> {
    val hash = MessageDigest.getInstance("SHA-256")
    val buffer = ByteArray(64 * 1024)
    var size = 0L
    while (true) {
        val n = input.read(buffer)
        if (n < 0) break
        size += n
        require(size <= limit)
        hash.update(buffer, 0, n)
        output?.write(buffer, 0, n)
    }
    return size to hash.digest().hex()
}

/** Reject duplicate keys and lenient Android JSONObject syntax before binding a manifest. */
internal fun strictObject(text: String): JSONObject {
    fun scan(reader: JsonReader, depth: Int) {
        require(depth < 64)
        when (reader.peek()) {
            JsonToken.BEGIN_OBJECT -> {
                reader.beginObject()
                val seen = mutableSetOf<String>()
                while (reader.hasNext()) {
                    require(seen.add(reader.nextName()))
                    scan(reader, depth + 1)
                }
                reader.endObject()
            }
            JsonToken.BEGIN_ARRAY -> {
                reader.beginArray()
                while (reader.hasNext()) scan(reader, depth + 1)
                reader.endArray()
            }
            JsonToken.STRING, JsonToken.NUMBER -> reader.nextString()
            JsonToken.BOOLEAN -> reader.nextBoolean()
            JsonToken.NULL -> reader.nextNull()
            else -> throw IllegalArgumentException()
        }
    }
    JsonReader(StringReader(text)).use { scan(it, 0); require(it.peek() == JsonToken.END_DOCUMENT) }
    return JSONObject(text)
}

internal class BackupTree(private val resolver: ContentResolver, val uri: Uri) {
    private val root = DC.getTreeDocumentId(uri)
    private val docs = mutableMapOf<String, Uri>()
    private val sizes = mutableMapOf<String, Long>()
    private val primary = "yapexam-backup.json"
    private val generationName = Regex("yapexam-backup-[a-f0-9-]{36}\\.json")

    init {
        val children = DC.buildChildDocumentsUriUsingTree(uri, root)
        requireNotNull(resolver.query(children, arrayOf(Doc.COLUMN_DISPLAY_NAME, Doc.COLUMN_DOCUMENT_ID, Doc.COLUMN_SIZE),
            null, null, null)).use { cursor ->
            require(!cursor.extras.getBoolean(DC.EXTRA_LOADING) && !cursor.extras.containsKey(DC.EXTRA_ERROR))
            while (cursor.moveToNext()) {
                val name = cursor.getString(0) ?: continue
                if (name != primary && !generationName.matches(name) && !name.startsWith("yapexam-data-")) continue
                if (!cursor.isNull(2)) sizes[name] = cursor.getLong(2)
                require(docs.put(name, DC.buildDocumentUriUsingTree(uri, cursor.getString(1))) == null)
            }
        }
    }

    fun label(): String = requireNotNull(resolver.query(DC.buildDocumentUriUsingTree(uri, root),
        arrayOf(Doc.COLUMN_DISPLAY_NAME), null, null, null)).use {
        BackupPathPolicy.folderLabel(if (it.moveToFirst()) it.getString(0).orEmpty() else "")
    }

    private fun read(name: String) = requireNotNull(resolver.openInputStream(docs.getValue(name)))

    private fun small(name: String): String {
        val bytes = java.io.ByteArrayOutputStream()
        read(name).use { transfer(it, bytes, 6L * 1024 * 1024) }
        return bytes.toString("UTF-8")
    }

    data class Slot(val name: String, val manifest: BackupPathPolicy.Manifest)

    fun slots(): List<Slot> {
        val existing = docs.keys.filter { it == primary || generationName.matches(it) }
        require(existing.size <= 64)
        val slots = existing.mapNotNull { name ->
            val text = small(name) // Permission and provider errors must never look like an empty folder.
            try { Slot(name, BackupPathPolicy.parse(strictObject(text))) }
            catch (_: IllegalArgumentException) { null }
            catch (_: org.json.JSONException) { null }
            catch (_: java.io.IOException) { null }
            catch (_: IllegalStateException) { null }
        }.sortedByDescending { it.manifest.generation }
        require(existing.isEmpty() || slots.isNotEmpty())
        require(slots.map { it.manifest.id }.distinct().size <= 1)
        require(slots.map { it.manifest.generation }.distinct().size == slots.size)
        return slots
    }

    private fun create(name: String, mime: String): Uri {
        require(name !in docs)
        val doc = requireNotNull(DC.createDocument(resolver, DC.buildDocumentUriUsingTree(uri, root), mime, name))
        requireNotNull(resolver.query(doc, arrayOf(Doc.COLUMN_DISPLAY_NAME), null, null, null)).use {
            check(it.moveToFirst() && it.getString(0) == name)
        }
        docs[name] = doc
        return doc
    }

    fun present(entry: BackupPathPolicy.Entry): Boolean =
        entry.name in docs && (sizes[entry.name] ?: entry.size) == entry.size

    fun matches(entry: BackupPathPolicy.Entry): Boolean =
        present(entry) && read(entry.name).use { transfer(it, null, entry.size) } == (entry.size to entry.sha256)

    fun upload(file: File, entry: BackupPathPolicy.Entry) {
        val doc = create(entry.name, "application/octet-stream")
        val copied = requireNotNull(resolver.openOutputStream(doc, "wt")).use { out ->
            file.inputStream().use { transfer(it, out, entry.size) }
        }
        check(copied == (entry.size to entry.sha256) && matches(entry))
    }

    fun download(file: File, entry: BackupPathPolicy.Entry) {
        require(file.parentFile!!.let { it.isDirectory || it.mkdirs() })
        val copied = file.outputStream().use { out -> read(entry.name).use { transfer(it, out, entry.size) } }
        require(copied == (entry.size to entry.sha256))
    }

    fun publish(manifest: BackupPathPolicy.Manifest, previous: List<Slot>) {
        manifest.validate()
        val current = previous.firstOrNull()
        val slot = if (primary !in docs || current?.name != primary && previous.any { it.name == primary }) primary
            else "yapexam-backup-${java.util.UUID.randomUUID()}.json"
        val doc = docs[slot] ?: create(slot, "application/json")
        val json = manifest.json().toString()
        requireNotNull(resolver.openOutputStream(doc, "wt")).use { it.write(json.toByteArray()) }
        check(small(slot) == json)
        val expired = BackupPathPolicy.expiredObjects(previous.map { it.manifest }, manifest)
        for (obsolete in previous.drop(1)) {
            if (obsolete.name != slot) DC.deleteDocument(resolver, docs.getValue(obsolete.name))
        }
        for (name in expired) docs[name]?.let { DC.deleteDocument(resolver, it) }
    }
}
