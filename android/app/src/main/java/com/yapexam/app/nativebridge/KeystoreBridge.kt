package com.yapexam.app.nativebridge

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** Encrypt only with a non-exportable AndroidKeyStore key. Never log an
 * exception, plaintext, ciphertext, or substitute another storage backend.
 */
class KeystoreBridge internal constructor(private val alias: String) {
    constructor() : this(ALIAS)
    companion object {
        private const val ALIAS = "yapexam_master_v1"
        private const val KEYSTORE = "AndroidKeyStore"
        private const val CIPHER = "AES/GCM/NoPadding"
        private const val VERSION: Byte = 1
        private const val IV_BYTES = 12
        private const val TAG_BITS = 128
        private val lock = Any()
    }

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance(KEYSTORE).apply { load(null) }
        if (store.containsAlias(alias)) {
            return store.getKey(alias, null) as? SecretKey
                ?: throw IllegalStateException("Key unavailable.")
        }
        // Decryption never replaces a missing or invalidated key.
        check(create)
        val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE)
        generator.init(
            KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setKeySize(256)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setRandomizedEncryptionRequired(true)
                .build()
        )
        return generator.generateKey()
    }

    private fun encrypt(key: SecretKey, bytes: ByteArray): ByteArray {
        val cipher = Cipher.getInstance(CIPHER)
        // AndroidKeyStore generates the random IV. Caller-supplied IVs are forbidden for encryption.
        cipher.init(Cipher.ENCRYPT_MODE, key)
        val iv = cipher.iv
        check(iv.size == IV_BYTES)
        cipher.updateAAD(byteArrayOf(VERSION))
        return byteArrayOf(VERSION) + iv + cipher.doFinal(bytes)
    }

    private fun decrypt(key: SecretKey, blob: ByteArray): ByteArray {
        require(blob.size >= 1 + IV_BYTES + TAG_BITS / 8 && blob[0] == VERSION)
        val cipher = Cipher.getInstance(CIPHER)
        cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(TAG_BITS, blob, 1, IV_BYTES))
        cipher.updateAAD(byteArrayOf(VERSION))
        return cipher.doFinal(blob, 1 + IV_BYTES, blob.size - 1 - IV_BYTES)
    }

    internal fun seal(bytes: ByteArray) = synchronized(lock) { encrypt(key(true), bytes) }
    internal fun unseal(blob: ByteArray) = synchronized(lock) { decrypt(key(false), blob) }

    fun keystoreDescribe(call: PluginCall) = synchronized(lock) {
        val available = try {
            val key = key(true)
            // Check authenticated encryption and decryption, not just alias existence.
            val probe = byteArrayOf(0x59)
            decrypt(key, encrypt(key, probe)).contentEquals(probe)
        } catch (_: Exception) {
            false
        }
        call.resolve(JSObject().put("available", available).put("weak", !available).put("backend", "not_linux"))
    }

    fun keystoreEncrypt(call: PluginCall) = synchronized(lock) {
        try {
            val plaintext = requireNotNull(call.getString("plaintext"))
            val blob = encrypt(key(true), plaintext.toByteArray(Charsets.UTF_8))
            call.resolve(JSObject().put("blob", Base64.encodeToString(blob, Base64.NO_WRAP)))
        } catch (_: Exception) {
            call.reject("OS key storage is unavailable.", "E_KEY_STORE_UNAVAILABLE")
        }
    }

    fun keystoreDecrypt(call: PluginCall) = synchronized(lock) {
        try {
            val blob = Base64.decode(requireNotNull(call.getString("blob")), Base64.NO_WRAP)
            val plaintext = decrypt(key(false), blob).toString(Charsets.UTF_8)
            call.resolve(JSObject().put("plaintext", plaintext).put("shouldReEncrypt", false))
        } catch (_: Exception) {
            call.reject("OS key storage is unavailable or the credential could not be decrypted.", "E_KEY_STORE_UNAVAILABLE")
        }
    }
}
