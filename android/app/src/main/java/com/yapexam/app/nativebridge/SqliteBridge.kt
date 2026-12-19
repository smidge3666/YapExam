package com.yapexam.app.nativebridge

import android.database.Cursor
import android.database.CursorWindow
import android.database.DatabaseErrorHandler
import android.database.sqlite.SQLiteCursor
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteProgram
import android.os.Build
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.nio.file.Files
import java.nio.file.StandardCopyOption
import java.util.UUID
import java.util.concurrent.TimeUnit
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/** A database stays on its own thread, including the entire native transaction.
 * The TS adapter owns transaction admission across the asynchronous JS callback.
 */
class SqliteBridge(private val fs: FsBridge) {
    private class Connection(val path: String) {
        val executor: ExecutorService = Executors.newSingleThreadExecutor()
        var db: SQLiteDatabase? = null
        var transaction = false
        var transactionFailed = false
        // Read/written under the bridge lock. Keep the path reserved until close completes.
        var closing = false
    }

    private val connections = mutableMapOf<String, Connection>()
    private var disposed = false

    private fun reject(call: PluginCall) = call.reject("SQLite operation failed.", "E_SQLITE")

    @Synchronized
    fun sqliteOpen(call: PluginCall) {
        val path = call.getString("path")
        if (disposed || path == null || connections.values.any { it.path == path }) {
            reject(call)
            return
        }
        val id = UUID.randomUUID().toString()
        val connection = Connection(path)
        connections[id] = connection
        connection.executor.execute {
            try {
                val file = fs.prepareDatabaseFile(path)
                require(!file.isDirectory)
                // SQLite can open these sidecars itself. Validate them too.
                for (suffix in listOf("-wal", "-shm", "-journal")) {
                    require(!fs.resolve(path + suffix).isDirectory)
                }
                val flags = SQLiteDatabase.CREATE_IF_NECESSARY or
                    SQLiteDatabase.ENABLE_WRITE_AHEAD_LOGGING or SQLiteDatabase.NO_LOCALIZED_COLLATORS
                // Android's default corruption handler deletes the database.
                // Report failure without discarding the student's saved work.
                val preserveCorruptDatabase = DatabaseErrorHandler { _ -> }
                val db = if (Build.VERSION.SDK_INT >= 28) {
                    SQLiteDatabase.openDatabase(file, SQLiteDatabase.OpenParams.Builder()
                        .addOpenFlags(flags)
                        .setErrorHandler(preserveCorruptDatabase)
                        .setSynchronousMode("FULL")
                        .build())
                } else {
                    SQLiteDatabase.openDatabase(file.absolutePath, null, flags, preserveCorruptDatabase)
                }
                connection.db = db
                check(db.enableWriteAheadLogging())
                db.setForeignKeyConstraintsEnabled(true)
                call.resolve(JSObject().put("id", id))
            } catch (_: Exception) {
                try { connection.db?.close() } catch (_: Exception) { }
                connection.db = null
                synchronized(this) { connections.remove(id) }
                connection.executor.shutdown()
                reject(call)
            }
        }
    }

    @Synchronized
    private fun submit(
        call: PluginCall,
        allowFailedTransaction: Boolean = false,
        action: (Connection, SQLiteDatabase) -> JSObject?
    ) {
        val id = call.getString("id") ?: return reject(call)
        val connection = connections[id]
        if (connection == null || disposed || connection.closing) {
            reject(call)
            return
        }
        connection.executor.execute {
            try {
                check(allowFailedTransaction || !connection.transactionFailed)
                val result = action(connection, checkNotNull(connection.db))
                if (result == null) call.resolve() else call.resolve(result)
            } catch (_: Exception) {
                // An SQLite error can have implicitly rolled the engine's
                // transaction back. Never admit further writes in that scope.
                if (connection.transaction) connection.transactionFailed = true
                reject(call)
            }
        }
    }

    private fun sql(call: PluginCall): String = requireNotNull(call.getString("sql"))

    /** Android execSQL executes only one statement. Split scripts without
     * splitting semicolons in quoted values, identifiers or comments.
     * The Practice schema consists of ordinary DDL and PRAGMA statements.
     */
    private fun statements(script: String): List<String> {
        val result = mutableListOf<String>()
        var start = 0
        var i = 0
        var quote: Char? = null
        var lineComment = false
        var blockComment = false
        var hasToken = false
        while (i < script.length) {
            val ch = script[i]
            val next = script.getOrNull(i + 1)
            when {
                lineComment -> if (ch == '\n' || ch == '\r') lineComment = false
                blockComment -> if (ch == '*' && next == '/') {
                    blockComment = false
                    i++
                }
                quote != null -> if (ch == quote) {
                    if (quote != ']' && next == quote) i++ else quote = null
                }
                ch == '-' && next == '-' -> { lineComment = true; i++ }
                ch == '/' && next == '*' -> { blockComment = true; i++ }
                ch == '\'' || ch == '"' || ch == '`' || ch == '[' -> {
                    quote = if (ch == '[') ']' else ch
                    hasToken = true
                }
                ch == ';' -> {
                    if (hasToken) result.add(script.substring(start, i).trim())
                    start = i + 1
                    hasToken = false
                }
                !ch.isWhitespace() -> hasToken = true
            }
            i++
        }
        require(quote == null && !blockComment)
        if (hasToken) result.add(script.substring(start).trim())
        return result
    }

    fun sqliteExec(call: PluginCall) = submit(call) { _, db ->
        for (statement in statements(sql(call))) {
            // Android's pool must configure WAL and foreign keys itself so
            // the settings are applied to every connection.
            when (statement.lowercase().replace(Regex("\\s+"), "")) {
                "pragmajournal_mode=wal" -> db.compileStatement("PRAGMA journal_mode").use {
                    check(it.simpleQueryForString().equals("wal", ignoreCase = true))
                }
                "pragmaforeign_keys=on" -> db.compileStatement("PRAGMA foreign_keys").use {
                    check(it.simpleQueryForLong() == 1L)
                }
                "pragmasynchronous=full" -> {
                    if (Build.VERSION.SDK_INT < 28) db.execSQL(statement)
                    db.compileStatement("PRAGMA synchronous").use { check(it.simpleQueryForLong() == 2L) }
                }
                "pragmasecure_delete=on" -> {
                    if (Build.VERSION.SDK_INT >= 30) {
                        db.execPerConnectionSQL("PRAGMA secure_delete=ON", emptyArray())
                        db.compileStatement("PRAGMA secure_delete").use { check(it.simpleQueryForLong() == 1L) }
                    } else {
                        db.compileStatement(statement).use { check(it.simpleQueryForLong() == 1L) }
                    }
                }
                else -> db.execSQL(statement)
            }
        }
        null
    }

    private fun bind(program: SQLiteProgram, params: JSONArray) {
        for (i in 0 until params.length()) {
            val value = params.get(i)
            val index = i + 1
            when (value) {
                JSONObject.NULL -> program.bindNull(index)
                is String -> program.bindString(index, value)
                is Int, is Long -> program.bindLong(index, (value as Number).toLong())
                is Number -> {
                    val number = value.toDouble()
                    require(number.isFinite())
                    program.bindDouble(index, number)
                }
                is JSONObject -> {
                    require(value.length() == 1 && value.opt("__blob") is String)
                    program.bindBlob(index, Base64.decode(value.getString("__blob"), Base64.NO_WRAP))
                }
                else -> throw IllegalArgumentException("Invalid SQL parameter.")
            }
        }
    }

    private fun parameters(call: PluginCall): JSONArray =
        if (call.data.has("params")) requireNotNull(call.getArray("params")) else JSONArray()

    fun sqliteRun(call: PluginCall) = submit(call) { _, db ->
        db.compileStatement(sql(call)).use { statement ->
            bind(statement, parameters(call))
            JSObject().put("changes", statement.executeUpdateDelete())
        }
    }

    private fun query(db: SQLiteDatabase, call: PluginCall): Cursor {
        val params = parameters(call)
        return db.rawQueryWithFactory({ _, driver, editTable, query ->
            bind(query, params)
            val cursor = SQLiteCursor(driver, editTable, query)
            // The default Android CursorWindow (~2 MiB) cannot hold a
            // permitted 8 MiB Practice PNG. API 28+ has a public sized window.
            if (Build.VERSION.SDK_INT >= 28) {
                cursor.setWindow(CursorWindow("yapexam-practice", 16L * 1024L * 1024L))
            }
            cursor
        }, sql(call), emptyArray(), "")
    }

    private fun row(cursor: Cursor): JSObject {
        val row = JSObject()
        for (i in 0 until cursor.columnCount) {
            val value: Any = when (cursor.getType(i)) {
                Cursor.FIELD_TYPE_NULL -> JSONObject.NULL
                Cursor.FIELD_TYPE_INTEGER -> cursor.getLong(i)
                Cursor.FIELD_TYPE_FLOAT -> cursor.getDouble(i)
                Cursor.FIELD_TYPE_STRING -> cursor.getString(i)
                Cursor.FIELD_TYPE_BLOB -> JSObject().put("__blob", Base64.encodeToString(cursor.getBlob(i), Base64.NO_WRAP))
                else -> throw IllegalStateException("Invalid SQLite column.")
            }
            row.putSafe(cursor.getColumnName(i), value)
        }
        return row
    }

    fun sqliteGet(call: PluginCall) = submit(call) { _, db ->
        query(db, call).use { cursor ->
            JSObject().put("row", if (cursor.moveToFirst()) row(cursor) else JSONObject.NULL)
        }
    }

    fun sqliteAll(call: PluginCall) = submit(call) { _, db ->
        query(db, call).use { cursor ->
            val rows = JSONArray()
            while (cursor.moveToNext()) rows.put(row(cursor))
            JSObject().put("rows", rows)
        }
    }

    fun sqliteBeginTransaction(call: PluginCall) = submit(call) { connection, db ->
        check(!connection.transaction)
        db.beginTransactionNonExclusive()
        connection.transaction = true
        connection.transactionFailed = false
        null
    }

    fun sqliteCommitTransaction(call: PluginCall) = submit(call) { connection, db ->
        check(connection.transaction)
        try {
            db.setTransactionSuccessful()
            db.endTransaction()
        } finally {
            connection.transaction = db.inTransaction()
        }
        null
    }

    fun sqliteRollbackTransaction(call: PluginCall) = submit(call, allowFailedTransaction = true) { connection, db ->
        try {
            if (connection.transaction && db.inTransaction()) db.endTransaction()
        } finally {
            connection.transaction = db.inTransaction()
            if (!connection.transaction) connection.transactionFailed = false
        }
        null
    }

    internal class SnapshotBusy : Exception()

    private fun checkpoint(db: SQLiteDatabase) {
        db.rawQuery("PRAGMA wal_checkpoint(TRUNCATE)", null).use { cursor ->
            if (!cursor.moveToFirst() || cursor.getInt(0) != 0) throw SnapshotBusy()
        }
    }

    /** Keep connection admission serialized with the owner-thread copy. */
    internal fun checkpointAndCopy(virtualPath: String, destFile: File): Boolean {
        require(virtualPath == "${FsBridge.DATA_ROOT}/practice/practice.sqlite")
        val claimed = java.util.concurrent.atomic.AtomicBoolean(false)
        val future = synchronized(this) {
            check(!disposed)
            val file = try {
                fs.resolve(virtualPath)
            } catch (error: FsBridge.FsFailure) {
                if (error.code == "ENOENT") return false
                throw error
            }
            if (!file.exists()) return false
            require(file.isFile)
            val wal = fs.resolve(virtualPath + "-wal")
            for (suffix in listOf("-wal", "-shm", "-journal")) {
                require(!fs.resolve(virtualPath + suffix).isDirectory)
            }
            val connection = connections.values.singleOrNull { it.path == virtualPath }
            if (connection == null) {
                if (wal.length() > 0 || fs.resolve(virtualPath + "-journal").length() > 0) {
                    SQLiteDatabase.openDatabase(file.path, null,
                        SQLiteDatabase.OPEN_READWRITE or SQLiteDatabase.ENABLE_WRITE_AHEAD_LOGGING,
                        DatabaseErrorHandler { _ -> }).use { checkpoint(it) }
                }
                publishSnapshot(file, destFile)
                return true
            }
            if (connection.closing) throw SnapshotBusy()
            connection.executor.submit copy@{
                if (!claimed.compareAndSet(false, true)) return@copy
                if (connection.transaction) throw SnapshotBusy()
                checkpoint(checkNotNull(connection.db))
                publishSnapshot(file, destFile)
            }
        }
        // Admission is bounded, but never abandon a copy in flight. Its destination
        // belongs to this operation until the owner thread has finished publishing.
        try {
            try {
                future.get(10, TimeUnit.SECONDS)
            } catch (_: java.util.concurrent.TimeoutException) {
                if (claimed.compareAndSet(false, true)) throw SnapshotBusy()
                future.get()
            }
        } catch (error: java.util.concurrent.ExecutionException) {
            throw error.cause ?: error
        }
        return true
    }

    private fun publishSnapshot(source: File, destination: File) {
        val temp = File.createTempFile("practice-", ".sqlite", requireNotNull(destination.parentFile))
        try {
            source.inputStream().use { input ->
                temp.outputStream().use { output ->
                    input.copyTo(output, 64 * 1024)
                    output.fd.sync()
                }
            }
            Files.move(temp.toPath(), destination.toPath(), StandardCopyOption.ATOMIC_MOVE,
                StandardCopyOption.REPLACE_EXISTING)
        } finally {
            temp.delete()
        }
    }

    companion object {
        internal fun snapshotHasCards(file: File): Boolean =
            SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY,
                DatabaseErrorHandler { _ -> }).use { db ->
                // Some older OS SQLite versions cannot initialize the Practice schema.
                val tables = db.compileStatement("SELECT count(*) FROM sqlite_master WHERE type='table' AND name='cards'").use { it.simpleQueryForLong() }
                if (tables == 0L) {
                    check(db.version == 0)
                    false
                } else db.compileStatement("SELECT EXISTS(SELECT 1 FROM cards)").use { it.simpleQueryForLong() == 1L }
            }

        internal fun verifySqliteIntegrity(file: File): Boolean {
            val expected = "SQLite format 3\u0000".toByteArray(Charsets.US_ASCII)
            val header = ByteArray(expected.size)
            if (file.length() < header.size) return false
            java.io.DataInputStream(file.inputStream()).use { it.readFully(header) }
            if (!header.contentEquals(expected)) return false
            return SQLiteDatabase.openDatabase(file.path, null, SQLiteDatabase.OPEN_READONLY,
                DatabaseErrorHandler { _ -> }).use { db ->
                db.rawQuery("PRAGMA integrity_check", null).use {
                    it.moveToFirst() && it.getString(0) == "ok" && !it.moveToNext()
                }
            }
        }
    }

    private fun release(connection: Connection) {
        val db = connection.db ?: return
        try {
            if (db.inTransaction()) db.endTransaction()
        } finally {
            connection.transaction = false
            connection.transactionFailed = false
            connection.db = null
            db.close()
        }
    }

    @Synchronized
    fun sqliteClose(call: PluginCall) {
        val id = call.getString("id") ?: return reject(call)
        val connection = connections[id]
        if (connection == null || connection.closing) {
            reject(call)
            return
        }
        connection.closing = true
        connection.executor.execute {
            try {
                release(connection)
            } catch (_: Exception) {
                synchronized(this) { connections.remove(id) }
                reject(call)
                return@execute
            }
            synchronized(this) { connections.remove(id) }
            call.resolve()
        }
        connection.executor.shutdown()
    }

    /** Called when the native plugin is destroyed. Queue cleanup on each owner thread. */
    @Synchronized
    fun closeAll() {
        disposed = true
        for (connection in connections.values) {
            if (connection.closing) continue
            connection.executor.execute {
                try { release(connection) } catch (_: Exception) { }
            }
            connection.executor.shutdown()
        }
        connections.clear()
    }
}
