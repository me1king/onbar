package com.example.theapp

import android.content.Context
import androidx.security.crypto.EncryptedSharedPreferences
import androidx.security.crypto.MasterKey

internal object RiderSessionStorage {
    private const val FILE_NAME = "rider_session"
    private const val PHONE_KEY = "rider_phone"
    private const val TOKEN_KEY = "rider_session_token"
    private const val ORIGIN_KEY = "rider_api_origin"

    private fun preferences(context: Context) = EncryptedSharedPreferences.create(
        context,
        FILE_NAME,
        MasterKey.Builder(context).setKeyScheme(MasterKey.KeyScheme.AES256_GCM).build(),
        EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
        EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
    )

    fun save(context: Context, phone: String, token: String, origin: String) {
        preferences(context).edit()
            .putString(PHONE_KEY, phone)
            .putString(TOKEN_KEY, token)
            .putString(ORIGIN_KEY, origin)
            .apply()
    }

    fun phone(context: Context) = preferences(context).getString(PHONE_KEY, null)
    fun token(context: Context) = preferences(context).getString(TOKEN_KEY, null)
    fun origin(context: Context) = preferences(context).getString(ORIGIN_KEY, null)

    fun clear(context: Context) {
        preferences(context).edit().clear().apply()
    }
}
