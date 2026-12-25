package space.vortexmc.underpass

import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.content.pm.Signature
import android.widget.Toast
import org.json.JSONObject
import java.io.File
import java.io.IOException
import java.net.URL
import java.security.MessageDigest
import javax.net.ssl.HttpsURLConnection

/** A version that the feed offers. */
data class Update(val version: String, val code: Long, val url: String, val sha256: String)

/** What Android says about an APK file or the installed app. */
data class Apk(val name: String, val code: Long, val signers: Set<String>)

/** Updating Underpass from its own releases. Every call here blocks, so none is for the main thread. */
object Updates {
    const val FEED = "https://raw.githubusercontent.com/PABLO-EXT0/underpass/feed/latest.json"
    private const val FILES = "https://github.com/PABLO-EXT0/underpass/releases/download/"
    private const val MOST_FEED = 64 * 1024
    private const val MOST_APK = 200L * 1024 * 1024

    /** Throws if this is not a feed of Underpass's releases. */
    fun parse(text: String): Update {
        val j = JSONObject(text)
        val file = j.getJSONObject("platforms").getJSONObject("android-aarch64")
        val u = Update(j.getString("version"), j.getLong("versionCode"), file.getString("url"), file.getString("sha256").lowercase())
        require(u.version.matches(Regex("\\d{1,6}(\\.\\d{1,6}){1,3}"))) { "version" }
        require(u.code > 0) { "versionCode" }
        require(u.url.startsWith(FILES, ignoreCase = true) && ".." !in u.url &&
            u.url.substring(FILES.length).matches(Regex("[A-Za-z0-9._-]+/[A-Za-z0-9._-]+\\.apk"))) { "url" }
        require(u.sha256.matches(Regex("[0-9a-f]{64}"))) { "sha256" }
        return u
    }

    /** Why [apk] must not be installed over [now], or null when it may. */
    fun refusal(u: Update, apk: Apk?, now: Apk): String? = when {
        apk == null -> "The download can't be read. Try again."
        apk.name != now.name -> "The download isn't Underpass, so it wasn't installed."
        apk.code != u.code || apk.code <= now.code -> "The download is the wrong version, so it wasn't installed."
        now.signers.isEmpty() || apk.signers != now.signers -> "The download isn't signed with Underpass's key, so it wasn't installed."
        else -> null
    }

    private fun open(address: String) = (URL(address).openConnection() as HttpsURLConnection).apply {
        connectTimeout = 15_000; readTimeout = 30_000; useCaches = false
        setRequestProperty("User-Agent", "Underpass")
        if (responseCode != 200) { disconnect(); throw IOException("Answered $responseCode") }
    }.inputStream

    /** The newer release, or null when this one is the newest. Throws when the feed can't be read. */
    fun newer(c: Context): Update? {
        val text = open(FEED).use { String(it.readNBytes(MOST_FEED), Charsets.UTF_8) }
        return parse(text).takeIf { it.code > installed(c).code }
    }

    /** Downloads [u], checks it and hands it to Android, which asks the user. Null, or what went wrong. */
    fun install(c: Context, u: Update): String? {
        val f = File(c.cacheDir, "update.apk")
        try {
            val hash = MessageDigest.getInstance("SHA-256")
            var done = 0L
            open(u.url).use { i ->
                f.outputStream().use { o ->
                    val b = ByteArray(1 shl 16)
                    while (true) {
                        val n = i.read(b); if (n < 0) break
                        done += n
                        if (done > MOST_APK) throw IOException("Too big")
                        o.write(b, 0, n); hash.update(b, 0, n)
                    }
                }
            }
            if (hex(hash.digest()) != u.sha256) return "The download was damaged. Try again."
            val apk = c.packageManager.getPackageArchiveInfo(f.path, SIGNERS)?.read()
            refusal(u, apk, installed(c))?.let { return it }
            hand(c, f)
            return null
        } catch (e: Exception) {
            return "The update didn't finish. Check your connection and try again."
        } finally {
            f.delete()
        }
    }

    private fun hand(c: Context, f: File) {
        val installer = c.packageManager.packageInstaller
        installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
        params.setAppPackageName(c.packageName)
        val id = installer.createSession(params)
        installer.openSession(id).use { s ->
            s.openWrite("underpass.apk", 0, f.length()).use { o -> f.inputStream().use { it.copyTo(o) }; s.fsync(o) }
            // Android writes its answer into the intent, so it can't be immutable.
            val flags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
            s.commit(PendingIntent.getBroadcast(c, id, Intent(c, InstallReceiver::class.java), flags).intentSender)
        }
    }

    private fun installed(c: Context): Apk = c.packageManager.getPackageInfo(c.packageName, SIGNERS).read()

    @Suppress("DEPRECATION")
    private const val SIGNERS = PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES

    @Suppress("DEPRECATION")
    private fun PackageInfo.read(): Apk {
        fun print(s: Signature) = hex(MessageDigest.getInstance("SHA-256").digest(s.toByteArray()))
        val info = signingInfo
        val many = info?.hasMultipleSigners() == true
        val history = if (info == null || many) emptyList() else info.signingCertificateHistory.orEmpty().map(::print)
        val signers = when {
            many -> info!!.apkContentsSigners.map(::print)
            history.isNotEmpty() -> listOf(history.last())
            else -> signatures.orEmpty().map(::print)
        }
        return Apk(packageName, longVersionCode, signers.toSet())
    }

    private fun hex(b: ByteArray) = b.joinToString("") { "%02x".format(it) }
}

/** Android's answers about an update. */
class InstallReceiver : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        when (i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                val ask = i.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java) ?: return
                runCatching { c.startActivity(ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
            }
            PackageInstaller.STATUS_SUCCESS -> {}
            else -> Toast.makeText(c, "The update wasn't installed.", Toast.LENGTH_LONG).show()
        }
    }
}
