package space.vortexmc.underpass

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Color
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.text.format.DateUtils
import android.text.format.Formatter
import android.view.View
import android.view.WindowInsets
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.Switch
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.integration.android.IntentIntegrator
import java.util.concurrent.Executors

/**
 * A plain dark placeholder until the owner picks a design. It only shows what [Status], [Store]
 * and [Prefs] hold, so a new design replaces this file and nothing else.
 */
class MainActivity : Activity() {
    private lateinit var store: Store
    private lateinit var prefs: Prefs
    private lateinit var column: LinearLayout
    private val worker = Executors.newSingleThreadExecutor()
    private val certificates = Executors.newSingleThreadExecutor()
    /** Raised by each new Connect or Disconnect, so an older check doesn't act. */
    private var asked = 0
    private var update: Update? = null
    /** What the last speed test said, by profile. */
    private val delays = HashMap<String, String>()
    private var live: TextView? = null
    private var last: Pair<Long, Long>? = null
    private var sampled = 0L
    private var rate = ""
    private val tick = object : Runnable {
        override fun run() {
            traffic()
            column.postDelayed(this, 1000)
        }
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        store = Store(this)
        prefs = Prefs(this)
        column = LinearLayout(this).apply { orientation = LinearLayout.VERTICAL; setPadding(dp(20), dp(12), dp(20), dp(24)) }
        val scroll = ScrollView(this).apply { setBackgroundColor(Color.rgb(12, 13, 16)); addView(column) }
        scroll.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            insets
        }
        setContentView(scroll)
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        val now = System.currentTimeMillis()
        if (now - prefs.looked !in 0 until 86_400_000L) { prefs.looked = now; look(false) }
    }

    override fun onStart() { super.onStart(); Status.listener = ::draw; sampled = 0L; rate = ""; draw(); column.post(tick) }
    override fun onStop() { Status.listener = null; column.removeCallbacks(tick); super.onStop() }

    /** How long it has been up, and what goes through the tunnel. */
    private fun traffic() {
        val view = live ?: return
        fun size(b: Long) = Formatter.formatShortFileSize(this, b)
        val time = DateUtils.formatElapsedTime((SystemClock.elapsedRealtime() - Status.since) / 1000)
        val now = Vpn.traffic(this)
        val at = SystemClock.elapsedRealtime()
        if (now != null && at - sampled >= 900) {
            val seconds = (at - sampled) / 1000.0
            val before = last
            rate = if (sampled == 0L || before == null) "" else
                "↓ ${size(((now.first - before.first) / seconds).toLong().coerceAtLeast(0))}/s   " +
                    "↑ ${size(((now.second - before.second) / seconds).toLong().coerceAtLeast(0))}/s"
            last = now
            sampled = at
        }
        view.text = listOfNotNull("Connected for $time", rate.ifEmpty { null },
            now?.let { "Total ↓ ${size(it.first)}   ↑ ${size(it.second)}" }).joinToString("\n")
    }

    private fun dp(v: Int) = (v * resources.displayMetrics.density).toInt()

    private fun text(words: String, size: Float = 15f, color: Int = Color.rgb(215, 218, 224)) =
        TextView(this).apply { text = words; textSize = size; setTextColor(color); setPadding(0, dp(8), 0, dp(8)) }.also(column::addView)

    private fun button(words: String, tap: () -> Unit) =
        Button(this).apply { text = words; isAllCaps = false; setOnClickListener { tap() } }.also(column::addView)

    private fun toggle(words: String, on: Boolean, set: (Boolean) -> Unit) {
        Switch(this).apply {
            text = words; setTextColor(Color.rgb(215, 218, 224)); isChecked = on
            setPadding(0, dp(12), 0, dp(12))
            setOnCheckedChangeListener { _, v -> set(v) }
        }.also(column::addView)
    }

    private fun test() {
        val app = applicationContext
        for (p in store.profiles) {
            val link = runCatching { Link.parse(p.link) }.getOrNull() ?: continue
            delays[p.id] = "…"
            certificates.execute {
                val ms = Vpn.ping(app, link)
                runOnUiThread {
                    delays[p.id] = if (ms == null) "no answer" else "$ms ms"
                    if (!isDestroyed) draw()
                }
            }
        }
        draw()
    }

    private fun pickApps() {
        val launchers = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        val apps = packageManager.queryIntentActivities(launchers, 0)
            .map { it.activityInfo.packageName to it.loadLabel(packageManager).toString() }
            .filter { it.first != packageName }.distinctBy { it.first }.sortedBy { it.second.lowercase() }
        val chosen = prefs.skipped.toMutableSet()
        AlertDialog.Builder(this).setTitle("Apps that skip the VPN")
            .setMultiChoiceItems(apps.map { it.second }.toTypedArray(), BooleanArray(apps.size) { apps[it].first in chosen }) { _, i, on ->
                if (on) chosen.add(apps[i].first) else chosen.remove(apps[i].first)
            }
            .setPositiveButton("Save") { _, _ -> if (chosen != prefs.skipped) { prefs.skipped = chosen; changed() } }
            .setNegativeButton("Cancel", null).show()
    }

    private fun draw() {
        column.removeAllViews()
        text("Underpass", 30f, Color.WHITE)
        val on = Status.state != Status.State.OFF
        val (headline, detail) = when (Status.state) {
            Status.State.OFF -> "Not connected" to
                Status.problem.ifEmpty { "Your traffic is not going through your server." }
            Status.State.CONNECTING -> "Connecting…" to "Checking that ${Status.server} answers."
            Status.State.ON -> "Connected" to "Every app goes through ${Status.server}."
            Status.State.NO_ANSWER -> "The server isn't answering" to
                Status.problem.ifEmpty { "Traffic is held, not sent around the VPN. Check your internet, or pick another server." }
            Status.State.HELD -> "Not working, traffic is held" to Status.problem
        }
        text(headline, 24f, when (Status.state) {
            Status.State.ON -> Color.rgb(110, 220, 160)
            Status.State.NO_ANSWER, Status.State.HELD -> Color.rgb(240, 180, 90)
            else -> Color.rgb(215, 218, 224)
        })
        text(detail)
        if (Status.paused > 0) {
            text(Pausing.line(Status.paused), color = Color.rgb(240, 180, 90))
            button("Resume them") { Vpn.resume() }
        }
        live = if (Status.since > 0) text("", 15f) else null
        traffic()
        button(if (on) "Disconnect" else "Connect") { if (on) disconnect() else connect() }
            .apply { textSize = 20f; minHeight = dp(64) }

        text("Servers", 20f, Color.WHITE)
        if (store.broken) text("Your saved servers can't be read on this phone.", color = Color.rgb(240, 130, 120))
        if (store.profiles.isEmpty()) text("Copy a vless:// link and tap Paste link, or scan its QR code.")
        for (p in store.profiles) {
            val chosen = p.id == store.activeId
            button((if (chosen) "●  " else "○  ") + p.name + (delays[p.id]?.let { "   $it" } ?: "")) { store.select(p.id); changed() }
                .setOnLongClickListener { ask(p); true }
        }
        if (store.profiles.isNotEmpty()) text("Hold a server to remove it.", 13f, Color.rgb(140, 145, 155))
        if (store.profiles.isNotEmpty()) button("Test speed") { test() }
        button("Paste link") {
            val clip = getSystemService(ClipboardManager::class.java).primaryClip
            add(clip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty())
        }
        button("Scan QR code") {
            IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).setBeepEnabled(false)
                .setOrientationLocked(false).setPrompt("Point at the server's QR code").initiateScan()
        }

        text("Settings", 20f, Color.WHITE)
        toggle("Block ads (AdGuard's list)", prefs.blockAds) { prefs.blockAds = it; changed() }
        button("DNS: ${Config.DNS_CHOICES[prefs.dns]}") {
            val all = Config.DNS_CHOICES.keys.toList()
            prefs.dns = all[(all.indexOf(prefs.dns) + 1) % all.size]
            changed()
        }
        toggle("Reach your home network directly", prefs.homeDirect) { prefs.homeDirect = it; changed() }
        toggle("Connect again after a restart", prefs.onBoot) { prefs.onBoot = it }
        val skips = prefs.skipped.size
        button(if (skips == 0) "Apps that skip the VPN: none" else "Apps that skip the VPN: $skips") { pickApps() }
        text("For no leaks when the VPN stops: open Android's VPN settings, tap the gear beside Underpass, and turn on Always-on VPN and Block connections without VPN.", 13f)
        button("Android's VPN settings") { startActivity(Intent(Settings.ACTION_VPN_SETTINGS)) }
        val found = update
        if (found != null) button("Update to ${found.version}") { install(found) } else button("Check for updates") { look(true) }
        text("Version ${packageManager.getPackageInfo(packageName, 0).versionName}", 13f, Color.rgb(140, 145, 155))
    }

    private fun connect() {
        if (store.active == null) return say("Add a server first.")
        val ask = VpnService.prepare(this)
        if (ask != null) startActivityForResult(ask, ASK_VPN) else start()
    }

    /** Something the engine reads was changed, so a running connection starts again. */
    private fun changed() {
        if (Status.state != Status.State.OFF) start()
        draw()
    }

    private fun disconnect() {
        asked++
        Vpn.disconnect(this)
    }

    /** Connects, after asking about a certificate that phones don't trust, the first time. */
    private fun start() {
        val mine = ++asked
        val profile = store.active ?: return
        val link = runCatching { Link.parse(profile.link) }.getOrNull()
        if (link == null || profile.pin.isNotEmpty() || !Cert.applies(link)) {
            Vpn.connect(this)
            return
        }
        val app = applicationContext
        certificates.execute {
            // No answer means no question: the VPN starts and says that the server isn't answering.
            val seen = Vpn.look(app, link)
            runOnUiThread {
                if (isFinishing || isDestroyed || mine != asked || store.activeId != profile.id) return@runOnUiThread
                if (seen == null || seen.trusted) Vpn.connect(this)
                else AlertDialog.Builder(this).setTitle("Trust this server?")
                    .setMessage("The certificate of ${link.name} is self-made or unusual. That is normal for a server you set up yourself.\n\n" +
                        "If it is yours, Underpass remembers its key and stops if the key ever changes.\n\nKey: ${seen.pin.take(16)}")
                    .setPositiveButton("Trust") { _, _ -> store.trust(profile.id, seen.pin); Vpn.connect(this) }
                    // A running connection stays as it was.
                    .setNegativeButton("Don't connect") { _, _ -> keep() }
                    .setOnCancelListener { keep() }
                    .show()
            }
        }
    }

    private fun keep() {
        Vpn.running?.let { if (Status.state != Status.State.OFF) store.select(it) }
        draw()
    }

    private fun add(link: String) {
        try {
            val p = store.add(link)
            store.select(p.id)
            say("Added ${p.name}.")
            changed()
        } catch (e: IllegalArgumentException) {
            say(e.message ?: "That link didn't work.")
        } catch (e: IllegalStateException) {
            say(e.message ?: "Couldn't save.")
        }
    }

    private fun ask(p: Profile) {
        AlertDialog.Builder(this).setTitle("Remove ${p.name}?").setMessage("You'd need its link to add it again.")
            .setPositiveButton("Remove") { _, _ ->
                val wasActive = p.id == store.activeId
                store.remove(p.id)
                if (wasActive && Status.state != Status.State.OFF) disconnect()
                draw()
            }
            .setNegativeButton("Keep", null)
            .apply {
                if (p.pin.isNotEmpty()) setNeutralButton("Forget its key") { _, _ ->
                    store.trust(p.id, "")
                    if (p.id == store.activeId) changed()
                }
            }
            .show()
    }

    private fun say(words: String) = Toast.makeText(this, words, Toast.LENGTH_LONG).show()

    private fun look(tell: Boolean) {
        val app = applicationContext
        worker.execute {
            val r = runCatching { Updates.newer(app) }
            runOnUiThread {
                update = r.getOrNull()
                if (tell && r.isFailure) say("Couldn't check for updates. Try again later.")
                else if (tell && update == null) say("You have the newest version.")
                draw()
            }
        }
    }

    private fun install(u: Update) {
        say("Downloading…")
        val app = applicationContext
        worker.execute {
            val wrong = Updates.install(app, u)
            if (wrong != null) runOnUiThread { say(wrong) }
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onActivityResult(request: Int, result: Int, data: Intent?) {
        if (request == ASK_VPN) {
            if (result == RESULT_OK) start() else say("Underpass needs that permission to work as a VPN.")
            return
        }
        IntentIntegrator.parseActivityResult(request, result, data)?.contents?.let(::add)
    }

    private companion object { const val ASK_VPN = 1 }
}
