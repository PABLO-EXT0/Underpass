package space.vortexmc.underpass

import android.content.Context
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.security.KeyStore
import java.util.UUID
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

/** A saved server. [link] is secret. */
data class Profile(val id: String, val link: String, val pin: String = "", val label: String = "") {
    /** The owner's name for it, or else the one in the link. */
    val name: String get() = label.ifEmpty { runCatching { Link.parse(link).name }.getOrDefault("Unreadable server") }
    override fun toString() = "Profile($id)"
}

/**
 * The servers, encrypted with a key that never leaves Android's keystore, in a folder
 * that Android keeps out of backups. Used from the main thread.
 */
class Store(context: Context) {
    private val file = File(context.noBackupFilesDir, "profiles.bin")

    var profiles: List<Profile> = emptyList()
        private set
    var activeId: String? = null
        private set

    /** The owner's own DNS address, as typed, or empty. */
    var dns = ""
        private set

    /** True when there is a file that can't be read, so it mustn't be written over. */
    var broken = false
        private set

    val active: Profile? get() = profiles.firstOrNull { it.id == activeId }

    init { load() }

    /** Saves [link] and makes it the active server if there was none. Throws what [Link.parse] throws. */
    fun add(link: String): Profile {
        Link.parse(link)
        check(!broken) { "Your saved servers can't be read, so nothing can be added." }
        profiles.firstOrNull { it.link == link.trim() }?.let { return it }
        val p = Profile(UUID.randomUUID().toString(), link.trim())
        profiles = profiles + p
        if (active == null) activeId = p.id
        save()
        return p
    }

    /** Remembers the key that the owner agreed to trust for this server. */
    fun trust(id: String, pin: String) {
        profiles = profiles.map { if (it.id == id) it.copy(pin = pin) else it }
        save()
    }

    /** An empty name goes back to the link's own. */
    fun rename(id: String, label: String) {
        profiles = profiles.map { if (it.id == id) it.copy(label = label.trim().take(60)) else it }
        save()
    }

    fun keepDns(address: String) {
        check(!broken) { "Your saved servers can't be read, so nothing can be saved." }
        dns = address.trim()
        save()
    }

    fun select(id: String) { activeId = id; save() }

    fun remove(id: String) {
        profiles = profiles.filter { it.id != id }
        if (activeId == id) activeId = profiles.firstOrNull()?.id
        save()
    }

    private fun load() {
        if (!file.exists()) return
        try {
            val bytes = file.readBytes()
            val cipher = Cipher.getInstance(MODE)
            cipher.init(Cipher.DECRYPT_MODE, key(), GCMParameterSpec(128, bytes, 0, IV))
            val j = JSONObject(String(cipher.doFinal(bytes, IV, bytes.size - IV), Charsets.UTF_8))
            val list = j.getJSONArray("profiles")
            profiles = (0 until list.length()).map { list.getJSONObject(it).let { p -> Profile(p.getString("id"), p.getString("link"), p.optString("pin"), p.optString("label")) } }
            activeId = j.optString("active").ifEmpty { null }
            dns = j.optString("dns")
        } catch (e: Exception) {
            broken = true
        }
    }

    private fun save() {
        if (broken) return
        val j = JSONObject().put("active", activeId ?: "").put("dns", dns)
            .put("profiles", JSONArray().apply { profiles.forEach { put(JSONObject().put("id", it.id).put("link", it.link).put("pin", it.pin).put("label", it.label)) } })
        val cipher = Cipher.getInstance(MODE)
        cipher.init(Cipher.ENCRYPT_MODE, key())
        val temp = File(file.path + ".new")
        temp.outputStream().use { it.write(cipher.iv); it.write(cipher.doFinal(j.toString().toByteArray())); it.fd.sync() }
        check(temp.renameTo(file)) { "Couldn't save." }
    }

    private fun key(): SecretKey {
        val store = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }
        (store.getKey(ALIAS, null) as SecretKey?)?.let { return it }
        return KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore").run {
            init(
                KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setKeySize(256).build(),
            )
            generateKey()
        }
    }

    private companion object {
        const val ALIAS = "underpass-profiles"
        const val MODE = "AES/GCM/NoPadding"
        const val IV = 12
    }
}

/** The choices that aren't secret. */
class Prefs(context: Context) {
    private val p = context.getSharedPreferences("settings", Context.MODE_PRIVATE)
    var blockAds: Boolean get() = p.getBoolean("ads", true); set(v) = p.edit().putBoolean("ads", v).apply()
    var dns: String
        get() = p.getString("dns", null)?.takeIf { it in Config.DNS_CHOICES || it == Config.OWN } ?: Config.DNS_CHOICES.keys.first()
        set(v) = p.edit().putString("dns", v).apply()
    /** The owner wants to be connected, so an update reconnects. */
    var wanted: Boolean get() = p.getBoolean("wanted", false); set(v) = p.edit().putBoolean("wanted", v).apply()
    /** Off sends home network addresses through the server too. */
    var homeDirect: Boolean get() = p.getBoolean("home", true); set(v) = p.edit().putBoolean("home", v).apply()
    var onBoot: Boolean get() = p.getBoolean("boot", true); set(v) = p.edit().putBoolean("boot", v).apply()
    /** Apps that go around the VPN. None unless the owner picks some. */
    var skipped: Set<String>
        get() = p.getStringSet("skipped", null)?.toSet() ?: emptySet()
        set(v) = p.edit().putStringSet("skipped", v).apply()
    /** Websites and addresses that go around the VPN. */
    var sites: Set<String>
        get() = p.getStringSet("sites", null)?.toSet() ?: emptySet()
        set(v) = p.edit().putStringSet("sites", v).apply()
    /** When Underpass last asked to be left out of battery saving. */
    var askedBattery: Long get() = p.getLong("askedBattery", 0); set(v) = p.edit().putLong("askedBattery", v).apply()
    var askedAlwaysOn: Boolean get() = p.getBoolean("askedAlwaysOn", false); set(v) = p.edit().putBoolean("askedAlwaysOn", v).apply()
    /** The car picked in the garage, and the days driven protected that open more of them. */
    var car: String get() = p.getString("car", null) ?: "hatch"; set(v) = p.edit().putString("car", v).apply()
    val days: Int get() = p.getInt("days", 0)
    /** Counts [today] (days since 1970) once. */
    @Synchronized
    fun drove(today: Long) {
        if (p.getLong("day", -1) != today) p.edit().putLong("day", today).putInt("days", days + 1).apply()
    }
    var looked: Long get() = p.getLong("looked", 0); set(v) = p.edit().putLong("looked", v).apply()
}
