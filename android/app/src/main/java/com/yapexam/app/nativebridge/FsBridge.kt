package com.yapexam.app.nativebridge

import android.content.Context
import android.system.ErrnoException
import android.system.Os
import android.system.OsConstants
import android.system.StructStat
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import org.json.JSONArray
import java.io.File
import java.io.FileOutputStream
import java.io.RandomAccessFile
import java.security.MessageDigest
import java.nio.file.AccessDeniedException
import java.nio.file.AtomicMoveNotSupportedException
import java.nio.file.DirectoryNotEmptyException
import java.nio.file.FileAlreadyExistsException
import java.nio.file.Files
import java.nio.file.LinkOption
import java.nio.file.NoSuchFileException
import java.nio.file.NotDirectoryException
import java.nio.file.StandardCopyOption

/** Native paths never leave the private data mount. Never expose OS exception messages. */
class FsBridge(context: Context) {
    companion object {
        const val DATA_ROOT = "/__yapexam_data__"
        internal fun errorCode(error: Exception): String = when (error) {
            is FsFailure -> error.code
            is ErrnoException -> when (error.errno) {
                OsConstants.ENOENT -> "ENOENT"
                OsConstants.EEXIST -> "EEXIST"
                OsConstants.ENOTDIR -> "ENOTDIR"
                OsConstants.EISDIR -> "EISDIR"
                OsConstants.ENOTEMPTY -> "ENOTEMPTY"
                OsConstants.EBUSY -> "EBUSY"
                OsConstants.EINVAL -> "EINVAL"
                OsConstants.ENOSPC -> "ENOSPC"
                OsConstants.EACCES, OsConstants.EPERM, OsConstants.ELOOP -> "EACCES"
                else -> "EIO"
            }
            is NoSuchFileException -> "ENOENT"
            is FileAlreadyExistsException -> "EEXIST"
            is NotDirectoryException -> "ENOTDIR"
            is DirectoryNotEmptyException -> "ENOTEMPTY"
            is AccessDeniedException, is SecurityException -> "EACCES"
            is IllegalArgumentException -> "EINVAL"
            else -> "EIO"
        }
    }

    internal class FsFailure(val code: String) : Exception(code)
    private val root = File(context.filesDir, "yapexam-v3")

    private fun fail(code: String): Nothing = throw FsFailure(code)

    private fun metadata(file: File): StructStat? {
        val stat = try {
            Os.lstat(file.absolutePath)
        } catch (error: ErrnoException) {
            if (error.errno == OsConstants.ENOENT) return null
            throw error
        }
        if (!OsConstants.S_ISREG(stat.st_mode) && !OsConstants.S_ISDIR(stat.st_mode)) fail("EACCES")
        return stat
    }

    private fun components(path: String): List<String> {
        if (path == DATA_ROOT) return emptyList()
        if (!path.startsWith("$DATA_ROOT/") || path.contains('\u0000') || path.contains('\\')) fail("EACCES")
        val parts = path.substring(DATA_ROOT.length + 1).split('/')
        if (parts.any { it.isEmpty() || it == "." || it == ".." }) fail("EACCES")
        return parts
    }

    /** A missing final component is permitted, but every parent must exist and be a directory. */
    @Synchronized
    fun resolve(path: String): File {
        val parts = components(path)
        var file = root
        for (part in parts) {
            val parent = metadata(file) ?: fail("ENOENT")
            if (!OsConstants.S_ISDIR(parent.st_mode)) fail("ENOTDIR")
            file = File(file, part)
        }
        metadata(file)
        return file
    }

    /** The database opener owns its parent-directory setup, just like Desktop.
     * Validate the entire virtual path before creating anything, and create only
     * missing directories under the private mount.
     */
    @Synchronized
    fun prepareDatabaseFile(path: String): File {
        val parts = components(path)
        if (parts.isEmpty()) fail("EISDIR")
        var directory = root
        fun ensurePrivateDirectory(file: File) {
            val stat = metadata(file)
            if (stat == null) {
                Os.mkdir(file.absolutePath, 448) // 0700
                Os.chmod(file.absolutePath, 448)
            } else if (!OsConstants.S_ISDIR(stat.st_mode)) {
                fail("ENOTDIR")
            }
        }
        ensurePrivateDirectory(directory)
        for (part in parts.dropLast(1)) {
            directory = File(directory, part)
            ensurePrivateDirectory(directory)
        }
        return resolve(path)
    }

    private fun existing(file: File) = metadata(file) ?: fail("ENOENT")

    private fun regular(file: File): StructStat {
        val stat = existing(file)
        if (!OsConstants.S_ISREG(stat.st_mode)) fail("EISDIR")
        return stat
    }

    private fun directory(file: File) {
        if (!OsConstants.S_ISDIR(existing(file).st_mode)) fail("ENOTDIR")
    }

    private fun path(call: PluginCall, key: String = "path"): String = call.getString(key) ?: fail("EACCES")

    private fun number(call: PluginCall, key: String): Long {
        val value = (call.data.opt(key) as? Number)?.toDouble() ?: fail("EINVAL")
        if (!value.isFinite() || value < 0 || value > 9007199254740991.0 || value % 1 != 0.0) fail("EINVAL")
        return value.toLong()
    }

    private fun mode(call: PluginCall): Int {
        val value = number(call, "mode")
        if (value > 65535) fail("EINVAL")
        return value.toInt() and 511
    }

    private fun encode(bytes: ByteArray) = JSObject().put("bytes", Base64.encodeToString(bytes, Base64.NO_WRAP))

    @Synchronized
    private fun rpc(call: PluginCall, operation: () -> JSObject?) {
        try {
            val result = operation()
            if (result == null) call.resolve() else call.resolve(result)
        } catch (error: Exception) {
            val code = errorCode(error)
            call.reject(code, code)
        }
    }

    fun fsStat(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        val stat = existing(file)
        JSObject()
            .put("kind", if (OsConstants.S_ISDIR(stat.st_mode)) "directory" else "file")
            .put("size", stat.st_size)
            .put("mode", stat.st_mode and 511)
            .put("mtimeMs", Files.getLastModifiedTime(file.toPath(), LinkOption.NOFOLLOW_LINKS).toMillis())
            .put("ctimeMs", stat.st_ctime * 1000)
    }

    fun fsReaddir(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        directory(file)
        val entries = file.list() ?: fail("EIO")
        JSObject().put("entries", JSONArray(entries.toList()))
    }

    fun fsMkdir(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        Os.mkdir(file.absolutePath, mode(call))
        // Android's process umask must not hide requested owner permission bits.
        Os.chmod(file.absolutePath, mode(call))
        null
    }

    fun fsSha256(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        regular(file)
        val digest = MessageDigest.getInstance("SHA-256")
        file.inputStream().use { input ->
            val buffer = ByteArray(64 * 1024)
            while (true) {
                val count = input.read(buffer)
                if (count < 0) break
                digest.update(buffer, 0, count)
            }
        }
        JSObject().put("sha256", digest.digest().joinToString("") { "%02x".format(it) })
    }

    fun fsReadFile(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        regular(file)
        encode(file.readBytes())
    }

    fun fsReadRange(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        regular(file)
        val offset = number(call, "offset")
        val length = number(call, "length")
        if (length > Int.MAX_VALUE) fail("EINVAL")
        RandomAccessFile(file, "r").use { input ->
            val size = minOf(length, maxOf(0L, input.length() - offset)).toInt()
            input.seek(offset)
            val bytes = ByteArray(size)
            var count = 0
            while (count < size) {
                val read = input.read(bytes, count, size - count)
                if (read < 0) break
                count += read
            }
            encode(if (count == size) bytes else bytes.copyOf(count))
        }
    }

    /** Both async and synchronous callers share the same lock and atomic replacement. */
    @Synchronized
    fun rename(from: String, to: String) {
        val source = resolve(from)
        val target = resolve(to)
        val sourceStat = existing(source)
        if (source == target) return
        if (source == root || target == root || to.startsWith("$from/")) fail("EINVAL")
        val targetStat = metadata(target)
        if (targetStat != null) {
            val sourceDir = OsConstants.S_ISDIR(sourceStat.st_mode)
            val targetDir = OsConstants.S_ISDIR(targetStat.st_mode)
            if (sourceDir != targetDir) fail(if (targetDir) "EISDIR" else "ENOTDIR")
            if (targetDir && (target.list()?.isNotEmpty() ?: fail("EIO"))) fail("ENOTEMPTY")
        }
        atomicReplace(source, target)
    }

    private fun atomicReplace(source: File, target: File) {
        try {
            Files.move(source.toPath(), target.toPath(), StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } catch (_: AtomicMoveNotSupportedException) {
            // POSIX rename remains atomic on the same filesystem. Never copy/delete.
            Os.rename(source.absolutePath, target.absolutePath)
        }
    }

    fun fsWriteFile(call: PluginCall) = rpc(call) {
        val bytes = Base64.decode(call.getString("bytes") ?: fail("EINVAL"), Base64.NO_WRAP)
        writeAtomic(resolve(path(call)), mode(call)) { it.write(bytes) }
        null
    }

    fun fsCopyFile(call: PluginCall) = rpc(call) {
        val source = resolve(path(call, "from"))
        val target = resolve(path(call, "to"))
        if (source == target) fail("EINVAL")
        regular(source)
        writeAtomic(target, mode(call)) { output ->
            source.inputStream().use { input -> input.copyTo(output, 64 * 1024) }
        }
        null
    }

    private fun writeAtomic(target: File, requestedMode: Int, write: (FileOutputStream) -> Unit) {
        if (target == root) fail("EISDIR")
        val stat = metadata(target)
        if (stat != null && !OsConstants.S_ISREG(stat.st_mode)) fail("EISDIR")
        val permissions = stat?.let { it.st_mode and 511 } ?: requestedMode
        val temp = File.createTempFile(".yapexam-write-", ".tmp", target.parentFile)
        try {
            Os.chmod(temp.absolutePath, 384) // 0600 while writing
            FileOutputStream(temp).use { output ->
                write(output)
                output.fd.sync()
            }
            Os.chmod(temp.absolutePath, permissions)
            atomicReplace(temp, target)
        } finally {
            temp.delete()
        }
    }

    fun fsRename(call: PluginCall) = rpc(call) {
        rename(path(call, "from"), path(call, "to"))
        null
    }

    private fun validateTree(file: File) {
        if (OsConstants.S_ISDIR(existing(file).st_mode)) {
            for (child in file.listFiles() ?: fail("EIO")) validateTree(child)
        }
    }

    private fun removeTree(file: File) {
        if (OsConstants.S_ISDIR(existing(file).st_mode)) {
            for (child in file.listFiles() ?: fail("EIO")) removeTree(child)
            Os.remove(file.absolutePath)
        } else {
            Os.remove(file.absolutePath)
        }
    }

    fun fsRm(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        val stat = existing(file)
        if (file == root) fail("EBUSY")
        if (OsConstants.S_ISDIR(stat.st_mode) && call.getBoolean("recursive") != true) fail("EISDIR")
        validateTree(file)
        removeTree(file)
        null
    }

    fun fsUtimes(call: PluginCall) = rpc(call) {
        val file = resolve(path(call))
        existing(file)
        val atime = (call.data.opt("atimeMs") as? Number)?.toDouble() ?: fail("EINVAL")
        val mtime = (call.data.opt("mtimeMs") as? Number)?.toDouble() ?: fail("EINVAL")
        if (!atime.isFinite() || !mtime.isFinite() || mtime < 0 || mtime > 9007199254740991.0) fail("EINVAL")
        if (!file.setLastModified(mtime.toLong())) fail("EIO")
        null
    }
}
