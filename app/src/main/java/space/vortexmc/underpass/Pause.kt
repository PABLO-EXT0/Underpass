package space.vortexmc.underpass

import android.content.BroadcastReceiver
import android.content.ContentProvider
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.database.Cursor
import android.net.Uri
import android.os.Binder
import android.os.Bundle

/** Who may pause apps, and which apps can be paused. */
object Pausing {
    const val LASTGIG = "com.lastgig.app"

    /** SHA-256 of the certificate that Lastgig is signed with. */
    const val CERTIFICATE = "4d8c35713ff0628815ea4457528a646a14d4a7b9175659fc5777923ec0ba9fd0"

    /** True when the caller's uid owns Lastgig, signed with its certificate. */
    fun allowed(packages: List<String>, signed: (String, ByteArray) -> Boolean): Boolean =
        LASTGIG in packages && signed(LASTGIG, CERTIFICATE.chunked(2).map { it.toInt(16).toByte() }.toByteArray())

    /** Of the apps asked for, the ones that may be blocked. Never Underpass, Lastgig or the system. */
    fun blockable(asked: List<String>, own: String, uid: (String) -> Int?): List<String> {
        val spared = listOfNotNull(uid(own), uid(LASTGIG)).toSet()
        return asked.distinct().filter { app ->
            val id = uid(app)
            // Below 10000 (within each of the phone's users) is the system.
            app != own && app != LASTGIG && id != null && id % 100_000 >= 10_000 && id !in spared
        }
    }

    /** The apps that still go around the VPN. Apps sharing a paused app's uid stay in with it. */
    fun skipped(skipped: Set<String>, paused: List<String>, uid: (String) -> Int?): Set<String> {
        val held = paused.mapNotNull(uid).toSet()
        return skipped.filter { it !in paused && uid(it).let { id -> id == null || id !in held } }.toSet()
    }

    fun line(count: Int) = if (count == 1) "Lastgig has paused 1 app." else "Lastgig has paused $count apps."
}

/**
 * Grabbit downloads torrents only through this VPN, so it may ask whether it is on. It learns
 * two yes-or-no answers and can change nothing.
 */
object Grabbit {
    const val APP = "com.grabbit.android"

    /** SHA-256 of the certificate that Grabbit is signed with. */
    const val CERTIFICATE = "329f4f9a965c19564e24f15640973ff1718a79191b6fd3f261a1e9dc7a281bf5"

    /** True when the caller's uid owns Grabbit, signed with its certificate. */
    fun allowed(packages: List<String>, signed: (String, ByteArray) -> Boolean): Boolean =
        APP in packages && signed(APP, CERTIFICATE.chunked(2).map { it.toInt(16).toByte() }.toByteArray())
}

/**
 * Boxcar sends files straight to the other device over Wi-Fi, which a VPN stands in the way of,
 * so it always goes around this one. Backseat reaches the laptop over Wi-Fi and goes around it
 * too. Everything else stays in.
 */
object Boxcar {
    const val APP = "com.boxcar.app"

    /** SHA-256 of the certificate that Boxcar is signed with. */
    const val CERTIFICATE = "56f725b5cc8966385fcaab6a627a7941656c42a3d57c03b292e4d2eff4866e7c"

    const val BACKSEAT = "space.vortexmc.backseat"

    /** SHA-256 of the certificate that Backseat is signed with. */
    const val BACKSEAT_CERTIFICATE = "f38b588d94399954b39092a604fd935d4b34ae6a191667bf2ea63402320b21ca"

    /**
     * [skipped], with Boxcar and Backseat added when the app under its name is signed by its owner.
     * Choosing it by hand under Exceptions still counts.
     */
    fun around(skipped: Set<String>, signed: (String, ByteArray) -> Boolean): Set<String> =
        skipped + listOf(APP to CERTIFICATE, BACKSEAT to BACKSEAT_CERTIFICATE)
            .filter { (app, sha) -> signed(app, sha.chunked(2).map { it.toInt(16).toByte() }.toByteArray()) }
            .map { it.first }

    fun signed(c: Context): (String, ByteArray) -> Boolean = { app, sha ->
        c.packageManager.hasSigningCertificate(app, sha, PackageManager.CERT_INPUT_SHA256)
    }
}

/** Null when the app isn't on the phone. */
fun uidOf(c: Context, app: String): Int? =
    try { c.packageManager.getPackageUid(app, 0) } catch (e: PackageManager.NameNotFoundException) { null }

/** The "Resume apps" button of the notification. */
class Resume : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) = Vpn.resume()
}

/**
 * How Lastgig asks for a pause, and Grabbit whether the VPN is on. Only [call] does anything.
 * The list of paused apps is kept in memory, and lifted when Lastgig's process dies or the VPN stops.
 */
class PauseProvider : ContentProvider() {
    override fun onCreate() = true

    override fun call(method: String, arg: String?, extras: Bundle?): Bundle {
        val c = context!!
        val packages = c.packageManager.getPackagesForUid(Binder.getCallingUid())?.toList().orEmpty()
        val signed = Boxcar.signed(c)
        if (method == "connected") {
            if (!Grabbit.allowed(packages, signed)) throw SecurityException("Only Grabbit may ask this.")
            return Bundle().apply {
                putInt("version", 1)
                // The server answers through the tunnel, not merely "a tunnel is up".
                putBoolean("connected", Status.state == Status.State.ON)
                // False when Grabbit is among the apps that go around the VPN.
                putBoolean("inside", Vpn.carries(Grabbit.APP))
            }
        }
        if (!Pausing.allowed(packages, signed)) throw SecurityException("Only Lastgig may do this.")
        val answer = when (method) {
            "status" -> Vpn.status()
            "resume" -> Vpn.unpause()
            "pause" -> pause(c, extras)
            else -> Vpn.status().copy(error = "Unknown method.")
        }
        return Bundle().apply {
            putInt("version", 1)
            putBoolean("connected", answer.connected)
            putStringArrayList("apps", ArrayList(answer.apps))
            answer.error?.let { putString("error", it) }
        }
    }

    private fun pause(c: Context, extras: Bundle?): Answer {
        val asked = extras?.getStringArrayList("apps") ?: return Vpn.status().copy(error = "No list of apps.")
        if (asked.isEmpty()) return Vpn.unpause()
        val token = extras.getBinder("token") ?: return Vpn.status().copy(error = "No token.")
        val apps = Pausing.blockable(asked, c.packageName) { uidOf(c, it) }
        // Nothing on the list can be blocked, so nothing stays blocked either.
        return if (apps.isEmpty()) Vpn.unpause() else Vpn.pause(apps, token)
    }

    override fun query(uri: Uri, projection: Array<String>?, selection: String?, args: Array<String>?, sort: String?): Cursor? = null
    override fun getType(uri: Uri): String? = null
    override fun insert(uri: Uri, values: ContentValues?): Uri? = null
    override fun delete(uri: Uri, selection: String?, args: Array<String>?) = 0
    override fun update(uri: Uri, values: ContentValues?, selection: String?, args: Array<String>?) = 0
}
