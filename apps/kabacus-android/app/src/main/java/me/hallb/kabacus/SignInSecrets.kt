// SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>
// SPDX-License-Identifier: GPL-3.0-or-later

package me.hallb.kabacus

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import androidx.annotation.Keep
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

internal class SignInSecrets(private val context: Context) {
    val cacheDirectory: String get() = context.cacheDir.absolutePath
    private val preferences = context.getSharedPreferences("sign_in", Context.MODE_PRIVATE)
    private val alias = "kabacus-sign-in"

    private fun key(create: Boolean): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(alias, null) as? SecretKey)?.let { return it }
        check(create) { "The Android Keystore key is unavailable." }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(KeyGenParameterSpec.Builder(alias, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .build())
            generateKey()
        }
    }

    @Keep
    @Synchronized
    fun access(account: String, operation: String, secret: String): String? {
        if (operation == "clear") {
            check(preferences.edit().remove(account).commit())
            return null
        }
        val cipher = Cipher.getInstance("AES/GCM/NoPadding")
        return when (operation) {
            "load" -> {
                val encoded = preferences.getString(account, null) ?: return null
                val payload = Base64.decode(encoded, Base64.NO_WRAP)
                cipher.init(Cipher.DECRYPT_MODE, key(false), GCMParameterSpec(128, payload, 0, 12))
                cipher.updateAAD(account.encodeToByteArray())
                cipher.doFinal(payload, 12, payload.size - 12).decodeToString()
            }
            "save" -> {
                cipher.init(Cipher.ENCRYPT_MODE, key(true))
                cipher.updateAAD(account.encodeToByteArray())
                check(cipher.iv.size == 12)
                val encoded = Base64.encodeToString(cipher.iv + cipher.doFinal(secret.encodeToByteArray()), Base64.NO_WRAP)
                check(preferences.edit().putString(account, encoded).commit())
                null
            }
            else -> error("Unknown sign-in storage request.")
        }
    }
}
