package space.vortexmc.underpass

import android.Manifest
import android.app.Activity
import android.app.AlertDialog
import android.app.NotificationManager
import android.content.ClipboardManager
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.drawable.Drawable
import android.net.VpnService
import android.os.Build
import android.os.Bundle
import android.os.SystemClock
import android.provider.Settings
import android.util.Base64
import android.view.ViewGroup
import android.view.WindowInsets
import android.webkit.JavascriptInterface
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import android.widget.Toast
import android.window.OnBackInvokedCallback
import android.window.OnBackInvokedDispatcher
import com.google.zxing.integration.android.IntentIntegrator
import org.json.JSONArray
import org.json.JSONObject
import java.io.ByteArrayInputStream
import java.io.ByteArrayOutputStream
import java.util.concurrent.Executors

/**
 * The window: a page from shared/ui, the same one the Linux app shows. It is read from the APK and
 * nothing else can be loaded into it. It only shows what [Status], [Store] and [Prefs] hold.
 */
class MainActivity : Activity() {
    private lateinit var store: Store
    private lateinit var prefs: Prefs
    private lateinit var root: FrameLayout
    private var web: WebView? = null
    private val worker = Executors.newSingleThreadExecutor()
    private val certificates = Executors.newSingleThreadExecutor()
    /** Raised by each new Connect or Disconnect, so an older check doesn't act. */
    private var asked = 0
    /** What is being waited for, shown on the page. */
    private var busy = ""
    private var update: Update? = null
    /** What the last speed test said, by profile. */
    private val delays = HashMap<String, String>()
    /** The page has started and can be told things. */
    private var ready = false
    /** Registered while a sheet is open, so that Back closes it and not the app. */
    private val back = OnBackInvokedCallback { web?.evaluateJavascript("window.underpass.back()", null) }
    private var backTaken = false
    /** In front, so a question can be asked. */
    private var front = false
    /** One question about staying on for each time the app comes to the front. */
    private var helped = false
    /** Exceptions were changed on an open sheet; the VPN restarts once, when it closes. */
    private var moved = false
    /** Runs if the page hasn't started in time, since everything, updates too, is on it. */
    private val stuck = Runnable { blank() }
    private val tick = object : Runnable {
        override fun run() {
            push()
            root.postDelayed(this, 1000)
        }
    }

    override fun onCreate(saved: Bundle?) {
        super.onCreate(saved)
        store = Store(this)
        prefs = Prefs(this)
        root = FrameLayout(this).apply { setBackgroundColor(BACKGROUND) }
        // Nothing is drawn under the status bar, the gesture bar, a camera cutout or the keyboard.
        root.setOnApplyWindowInsetsListener { v, insets ->
            val bars = insets.getInsets(WindowInsets.Type.systemBars() or WindowInsets.Type.displayCutout() or WindowInsets.Type.ime())
            v.setPadding(bars.left, bars.top, bars.right, bars.bottom)
            WindowInsets.CONSUMED
        }
        setContentView(root)
        show(flat = false)
        if (Build.VERSION.SDK_INT >= 33) requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), 0)
        val now = System.currentTimeMillis()
        if (now - prefs.looked !in 0 until 86_400_000L) { prefs.looked = now; look(false) }
    }

    override fun onStart() {
        super.onStart()
        web?.onResume()
        // If Android or a battery saver closed the VPN, opening the app brings it back.
        Keep.restore(this)
        Status.listener = ::push
        root.post(tick)
    }

    override fun onResume() {
        super.onResume()
        front = true
        helped = false
    }

    override fun onPause() {
        front = false
        super.onPause()
    }

    override fun onStop() {
        Status.listener = null
        root.removeCallbacks(tick)
        apply()
        web?.onPause()
        super.onStop()
    }

    override fun onDestroy() {
        root.removeCallbacks(stuck)
        web?.let { root.removeView(it); it.destroy() }
        web = null
        super.onDestroy()
    }

    /** Loads the page. [flat] leaves the moving picture out, after it took the page down. */
    private fun show(flat: Boolean) {
        ready = false
        takeBack(false)
        root.removeCallbacks(stuck)
        root.postDelayed(stuck, 20_000)
        val page = WebView(this)
        page.setBackgroundColor(BACKGROUND)
        page.overScrollMode = WebView.OVER_SCROLL_NEVER
        page.isVerticalScrollBarEnabled = false
        page.isLongClickable = false
        page.settings.apply {
            javaScriptEnabled = true
            allowFileAccess = false
            allowContentAccess = false
            // Large system text still fits.
            textZoom = textZoom.coerceAtMost(115)
        }
        page.addJavascriptInterface(Bridge(), "Android")
        page.webViewClient = object : WebViewClient() {
            // Every request is answered from the APK: the page never reaches the network.
            override fun shouldInterceptRequest(view: WebView, request: WebResourceRequest) = asset(request)
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest) = true
            override fun onRenderProcessGone(view: WebView, detail: RenderProcessGoneDetail): Boolean {
                root.removeView(view)
                view.destroy()
                web = null
                if (flat) blank() else show(flat = true)
                return true
            }
        }
        root.addView(page, ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT)
        web = page
        page.loadUrl("https://$HOST/index.html" + if (flat) "?flat" else "")
    }

    /** The way out of a screen that stays empty: the next version, or off. */
    private fun blank() {
        root.removeCallbacks(stuck)
        if (isFinishing || isDestroyed) return
        AlertDialog.Builder(this).setTitle("The screen didn't load")
            .setMessage("Underpass can still update itself or disconnect. Updating Android System WebView in the Play Store may also help.")
            .setPositiveButton("Update") { _, _ ->
                val app = applicationContext
                worker.execute {
                    val found = runCatching { Updates.newer(app) }.getOrNull()
                    runOnUiThread { if (found != null) install(found) else say("No newer version yet. Try again later.") }
                }
            }
            .setNegativeButton("Disconnect") { _, _ -> disconnect() }
            .setNeutralButton("Close", null)
            .show()
    }

    private fun asset(request: WebResourceRequest): WebResourceResponse {
        val path = request.url.path.orEmpty().removePrefix("/")
        if (request.url.host == HOST && path.matches(SAFE_PATH) && ".." !in path) {
            val type = TYPES[path.substringAfterLast('.')]
            if (type != null) runCatching { assets.open("ui/$path") }.getOrNull()?.let { return WebResourceResponse(type, "utf-8", it) }
        }
        return WebResourceResponse("text/plain", "utf-8", 404, "Not found", emptyMap(), ByteArrayInputStream(ByteArray(0)))
    }

    /** Tells the page what is true now. */
    private fun push() {
        val page = web ?: return
        if (!ready) return
        if (front && !helped && Status.state == Status.State.ON) helpStayOn()
        val up = Status.since > 0
        val traffic = if (up) Vpn.traffic(this) else null
        val servers = JSONArray()
        for (p in store.profiles) {
            servers.put(JSONObject().put("id", p.id).put("name", p.name).put("delay", delays[p.id] ?: "").put("pinned", p.pin.isNotEmpty()))
        }
        val view = JSONObject()
            .put("platform", "android")
            .put("setup", JSONObject.NULL)
            .put("state", Status.state.name.lowercase())
            .put("problem", Status.problem)
            .put("server", if (Status.state == Status.State.OFF) "" else Status.server)
            .put("seconds", if (up) (SystemClock.elapsedRealtime() - Status.since) / 1000 else JSONObject.NULL)
            .put("rx", traffic?.first ?: JSONObject.NULL)
            .put("tx", traffic?.second ?: JSONObject.NULL)
            .put("paused", Status.paused)
            .put("servers", servers)
            .put("active", store.activeId ?: "")
            .put("broken", if (store.broken) "Your saved servers can't be read on this phone." else "")
            .put("prefs", JSONObject().put("ads", prefs.blockAds).put("dns", prefs.dns).put("home", prefs.homeDirect).put("onStart", prefs.onBoot))
            .put("skipped", prefs.skipped.size)
            .put("chosen", JSONArray(prefs.skipped.sorted()))
            .put("car", prefs.car)
            .put("days", prefs.days)
            .put("sites", JSONArray(prefs.sites.sorted()))
            .put("lockdown", Vpn.lockdown())
            .put("boxcar", Boxcar.APP in Boxcar.around(emptySet(), Boxcar.signed(this)))
            .put("own", Dns.orNull(store.dns)?.kind ?: "")
            .put("notices", notices())
            .put("version", packageManager.getPackageInfo(packageName, 0).versionName)
            .put("update", update?.version ?: JSONObject.NULL)
            .put("busy", busy)
        page.evaluateJavascript("window.underpass&&window.underpass.render($view)", null)
    }

    /** Asks for the two settings that only the owner can change, once the VPN works. */
    private fun helpStayOn() {
        helped = true
        val now = System.currentTimeMillis()
        if (!Keep.unrestricted(this)) {
            if (now - prefs.askedBattery in 0 until 86_400_000L) return
            prefs.askedBattery = now
            runCatching { startActivity(Keep.askUnrestricted(this)) }
        } else if (!prefs.askedAlwaysOn && !Vpn.alwaysOn()) {
            prefs.askedAlwaysOn = true
            AlertDialog.Builder(this).setTitle("Keep Underpass always on?")
                .setMessage("Android can start it again by itself. On the next screen, tap the gear beside Underpass and turn on " +
                    "Always-on VPN.\n\nLeave \"Block connections without VPN\" off if you use Boxcar or exceptions.")
                .setPositiveButton("Open settings") { _, _ -> runCatching { startActivity(Intent(Settings.ACTION_VPN_SETTINGS)) } }
                .setNegativeButton("Not now", null)
                .show()
        }
    }

    /** False when Android shows none of Underpass's notifications. */
    private fun notices(): Boolean {
        val m = getSystemService(NotificationManager::class.java)
        return m.areNotificationsEnabled() && m.getNotificationChannel("vpn")?.importance != NotificationManager.IMPORTANCE_NONE
    }

    /** What the page may ask for. Android calls this off the main thread. */
    private inner class Bridge {
        @JavascriptInterface
        fun send(name: String, arg: String) {
            val j = runCatching { JSONObject(arg) }.getOrElse { JSONObject() }
            runOnUiThread { if (!isDestroyed) act(name, j) }
        }
    }

    private fun act(name: String, arg: JSONObject) {
        val profile = store.profiles.firstOrNull { it.id == arg.optString("id") }
        when (name) {
            "ready" -> { ready = true; root.removeCallbacks(stuck) }
            "sheet" -> {
                takeBack(arg.optBoolean("open"))
                if (!arg.optBoolean("open")) apply()
            }
            "connect" -> connect()
            "disconnect" -> disconnect()
            "select" -> if (profile != null && profile.id != store.activeId) { store.select(profile.id); changed() }
            "remove" -> if (profile != null) remove(profile)
            "forget" -> if (profile != null) {
                store.trust(profile.id, "")
                if (profile.id == store.activeId) changed()
            }
            "add" -> add(arg.optString("link"))
            "paste" -> add(getSystemService(ClipboardManager::class.java).primaryClip?.getItemAt(0)?.coerceToText(this)?.toString().orEmpty())
            "scan" -> IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE).setBeepEnabled(false)
                .setOrientationLocked(false).setPrompt("Point at the server's QR code").initiateScan()
            "test" -> test()
            "set" -> set(arg)
            "skip" -> {
                val app = arg.optString("id")
                prefs.skipped = if (arg.optBoolean("on")) prefs.skipped + app else prefs.skipped - app
                moved = true
            }
            "rename" -> if (profile != null && !store.broken) {
                store.rename(profile.id, arg.optString("name"))
                // The connection stays; only the words change.
                Vpn.relabel(profile.id, store.profiles.first { it.id == profile.id }.name)
            }
            "dns" -> ownDns(arg.optString("address"))
            "addSite" -> try {
                val site = Site.parse(arg.optString("site"))
                if (site !in prefs.sites) { prefs.sites = prefs.sites + site; changed() }
            } catch (e: IllegalArgumentException) {
                say(e.message ?: "That didn't work.")
            }
            "programs" -> listApps()
            "removeSite" -> { prefs.sites = prefs.sites - arg.optString("site"); changed() }
            "notifications" -> startActivity(Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, packageName))
            "vpnSettings" -> startActivity(Intent(Settings.ACTION_VPN_SETTINGS))
            "resume" -> Vpn.resume()
            "check" -> look(true)
            "update" -> update?.let(::install)
        }
        push()
    }

    private fun set(arg: JSONObject) {
        // Only the look: nothing reconnects.
        if (arg.optString("key") == "car") {
            prefs.car = arg.optString("value").take(20)
            return
        }
        when (arg.optString("key")) {
            "ads" -> prefs.blockAds = arg.optBoolean("value", true)
            "home" -> prefs.homeDirect = arg.optBoolean("value", true)
            "dns" -> arg.optString("value").takeIf { it in Config.DNS_CHOICES || (it == Config.OWN && store.dns.isNotEmpty()) }?.let { prefs.dns = it } ?: return
            "onStart" -> return run { prefs.onBoot = arg.optBoolean("value", true) }
            else -> return
        }
        changed()
    }

    /** Uses the typed DNS only after it has answered. */
    private fun ownDns(text: String) {
        if (busy.isNotEmpty()) return
        val own = try {
            Dns.parse(text)
        } catch (e: IllegalArgumentException) {
            return say(e.message ?: "That didn't work.")
        }
        val server = store.active
        val link = server?.let { runCatching { Link.parse(it.link) }.getOrNull() }
        val app = applicationContext
        busy = "Checking"
        certificates.execute {
            val answered = Vpn.checkDns(app, own, link, server?.pin.orEmpty())
            runOnUiThread {
                busy = ""
                if (isDestroyed) return@runOnUiThread
                if (!answered) {
                    say("That DNS didn't answer" + (if (link != null) " through your server" else "") + ", so nothing was changed. Check the address" +
                        (if (own.type == "tls" && "://" !in text) ", or try it as https://…/dns-query." else "."))
                } else try {
                    store.keepDns(text)
                    prefs.dns = Config.OWN
                    say("Your DNS answered (${own.kind}) and is in use.")
                    changed()
                } catch (e: IllegalStateException) {
                    say(e.message ?: "Couldn't save.")
                }
                push()
            }
        }
    }

    private fun takeBack(take: Boolean) {
        if (take == backTaken) return
        backTaken = take
        if (take) onBackInvokedDispatcher.registerOnBackInvokedCallback(OnBackInvokedDispatcher.PRIORITY_DEFAULT, back)
        else onBackInvokedDispatcher.unregisterOnBackInvokedCallback(back)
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
                    if (!isDestroyed) push()
                }
            }
        }
    }

    /** Sends the page the apps that have an icon to tap, with their pictures. */
    private fun listApps() {
        val app = applicationContext
        Thread {
            val pm = app.packageManager
            val launchers = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
            val list = JSONArray()
            pm.queryIntentActivities(launchers, 0)
                .map { it to it.loadLabel(pm).toString() }
                .filter { it.first.activityInfo.packageName != app.packageName }
                .distinctBy { it.first.activityInfo.packageName }
                .sortedBy { it.second.lowercase() }
                .forEach { (info, label) ->
                    val entry = JSONObject().put("id", info.activityInfo.packageName).put("name", label)
                    runCatching { entry.put("icon", picture(info.loadIcon(pm))) }
                    list.put(entry)
                }
            runOnUiThread { if (!isDestroyed) web?.evaluateJavascript("window.underpass&&window.underpass.apps($list)", null) }
        }.start()
    }

    private fun picture(icon: Drawable): String {
        val bitmap = Bitmap.createBitmap(ICON, ICON, Bitmap.Config.ARGB_8888)
        icon.setBounds(0, 0, ICON, ICON)
        icon.draw(Canvas(bitmap))
        val png = ByteArrayOutputStream()
        bitmap.compress(Bitmap.CompressFormat.PNG, 100, png)
        bitmap.recycle()
        return Base64.encodeToString(png.toByteArray(), Base64.NO_WRAP)
    }

    /** Restarts a running connection if exceptions were changed. */
    private fun apply() {
        if (!moved) return
        moved = false
        changed()
    }

    private fun connect() {
        if (store.active == null) return say("Add a server first.")
        val ask = VpnService.prepare(this)
        if (ask != null) startActivityForResult(ask, ASK_VPN) else start()
    }

    /** Something the engine reads was changed, so a running connection starts again. */
    private fun changed() {
        if (Status.state != Status.State.OFF) start()
        push()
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
        push()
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

    private fun remove(p: Profile) {
        val wasActive = p.id == store.activeId
        store.remove(p.id)
        if (wasActive && Status.state != Status.State.OFF) disconnect()
    }

    /** On the page's message board when it can be seen, else as Android's own note. */
    private fun say(words: String) {
        val page = web
        if (ready && page != null && hasWindowFocus()) page.evaluateJavascript("window.underpass&&window.underpass.toast(${JSONObject.quote(words)})", null)
        else Toast.makeText(this, words, Toast.LENGTH_LONG).show()
    }

    private fun look(tell: Boolean) {
        val app = applicationContext
        worker.execute {
            val r = runCatching { Updates.newer(app) }
            runOnUiThread {
                update = r.getOrNull()
                if (tell && r.isFailure) say("Couldn't check for updates. Try again later.")
                else if (tell && update == null) say("You have the newest version.")
                push()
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

    private companion object {
        const val ASK_VPN = 1
        const val ICON = 72
        /** A name that can't exist, for the page that is read from the APK. */
        const val HOST = "underpass.invalid"
        val BACKGROUND = Color.rgb(12, 19, 17)
        val SAFE_PATH = Regex("[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)*")
        val TYPES = mapOf("html" to "text/html", "js" to "text/javascript", "css" to "text/css", "woff2" to "font/woff2")
    }
}
