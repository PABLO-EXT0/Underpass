package space.vortexmc.underpass

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.ParcelFileDescriptor
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

/** What the screen shows. Read and written on the main thread. */
object Status {
    enum class State { OFF, CONNECTING, ON, NO_ANSWER }

    var state = State.OFF
        private set

    /** Why it is off, or empty. */
    var problem = ""
        private set
    var server = ""
        private set
    var listener: (() -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())

    fun set(state: State, problem: String = "", server: String = this.server) = main.post {
        this.state = state
        this.problem = problem
        this.server = server
        listener?.invoke()
        Unit
    }
}

/** The VPN. Everything that touches the engine runs on [engine], one thing at a time. */
class Vpn : VpnService(), CommandServerHandler {
    private val engine = Executors.newSingleThreadScheduledExecutor()
    private var server: CommandServer? = null
    private var platform: Platform? = null
    private var tun: ParcelFileDescriptor? = null
    private var probe: java.util.concurrent.ScheduledFuture<*>? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP) {
            engine.execute { stop("") }
            return START_NOT_STICKY
        }
        // Also reached with no action of ours, when Android starts an always-on VPN.
        notice()
        val store = Store(this)
        val profile = store.active
        val prefs = Prefs(this)
        val options = Options(prefs.blockAds, prefs.dns)
        engine.execute {
            if (profile == null) stop(if (store.broken) "Your saved servers can't be read." else "Add a server first.")
            else start(profile, options)
        }
        return START_STICKY
    }

    private fun start(profile: Profile, options: Options) {
        close()
        try {
            val link = Link.parse(profile.link)
            Status.set(Status.State.CONNECTING, server = link.name)
            setUp(this)
            val p = Platform(this, ::openTun)
            platform = p
            val s = Libbox.newCommandServer(this, p)
            server = s
            // The settings hold the server's secrets and are passed in memory, never written to a file.
            s.startOrReloadService(Config.build(link, options, if (options.blockAds) adblock() else null), OverrideOptions())
            watch()
        } catch (e: Exception) {
            // The engine's words can hold the server's address, so they aren't shown or logged.
            stop("Couldn't start. Check the server's link, then try again.")
        }
    }

    /** Checks through the tunnel that the server answers. */
    private fun watch() {
        var misses = 0
        probe = engine.scheduleWithFixedDelay({
            if (tun == null) return@scheduleWithFixedDelay
            val ok = runCatching {
                val c = URL(PROBE).openConnection() as HttpURLConnection
                c.connectTimeout = 7000; c.readTimeout = 7000; c.useCaches = false
                c.instanceFollowRedirects = false
                c.setRequestProperty("Connection", "close")
                try { c.responseCode == 204 } finally { c.disconnect() }
            }.getOrDefault(false)
            misses = if (ok) 0 else misses + 1
            if (ok) Status.set(Status.State.ON)
            else if (misses >= 2) Status.set(Status.State.NO_ANSWER)
        }, 1, 15, java.util.concurrent.TimeUnit.SECONDS)
    }

    private fun openTun(options: TunOptions): Int {
        check(prepare(this) == null) { "no VPN permission" }
        val b = Builder().setSession("Underpass").setMtu(options.mtu).setMetered(false)
            .setConfigureIntent(openApp(this))
        val v4 = options.inet4Address
        while (v4.hasNext()) v4.next().let { b.addAddress(it.address(), it.prefix()) }
        val dns = options.dnsServerAddress
        while (dns.hasNext()) b.addDnsServer(dns.next())
        b.addRoute("0.0.0.0", 0)
        // No app is left out, and IPv6 has no route here, which makes Android block it.
        val fd = b.establish() ?: error("Android refused the VPN")
        tun = fd
        return fd.fd
    }

    private fun adblock(): String {
        val f = File(filesDir, "adblock.srs")
        assets.open("adblock.srs").use { i -> f.outputStream().use { i.copyTo(it) } }
        return f.path
    }

    private fun close() {
        probe?.cancel(false)
        probe = null
        server?.let { s ->
            runCatching { s.closeService() }
            runCatching { s.close() }
        }
        server = null
        platform?.close()
        platform = null
        runCatching { tun?.close() }
        tun = null
    }

    private fun stop(problem: String) {
        close()
        Status.set(Status.State.OFF, problem, "")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    // Another VPN took over, or the permission was taken back.
    override fun onRevoke() {
        engine.execute { stop("Android turned Underpass off, maybe for another VPN.") }
    }

    override fun onDestroy() {
        engine.execute { close() }
        engine.shutdown()
        if (Status.state != Status.State.OFF) Status.set(Status.State.OFF)
        super.onDestroy()
    }

    private fun notice() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Connection", NotificationManager.IMPORTANCE_LOW))
        val stop = PendingIntent.getService(this, 1, Intent(this, Vpn::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_status)
            .setContentTitle("Underpass is on")
            .setContentIntent(openApp(this))
            .addAction(Notification.Action.Builder(null, "Disconnect", stop).build())
            .setOngoing(true).build()
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
        else startForeground(1, n)
    }

    override fun serviceStop() { engine.execute { stop("") } }
    override fun serviceReload() {}
    override fun getSystemProxyStatus() = SystemProxyStatus()
    override fun setSystemProxyEnabled(enabled: Boolean) {}
    override fun writeDebugMessage(message: String?) {}
    override fun triggerNativeCrash() {}
    override fun connectSSHAgent(): Int = throw UnsupportedOperationException()

    companion object {
        private const val STOP = "space.vortexmc.underpass.STOP"
        private const val CHANNEL = "vpn"
        private const val PROBE = "http://cp.cloudflare.com/generate_204"
        private var ready = false

        private fun openApp(c: Context) =
            PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

        private fun setUp(c: Context) {
            if (ready) return
            Libbox.setup(SetupOptions().apply {
                basePath = c.filesDir.path
                workingPath = File(c.filesDir, "engine").path
                tempPath = c.cacheDir.path
                fixAndroidStack = true
                logMaxLines = 0
                crashReportSource = "vpn"
            })
            ready = true
        }

        fun connect(c: Context) = c.startForegroundService(Intent(c, Vpn::class.java))
        fun disconnect(c: Context) = c.startService(Intent(c, Vpn::class.java).setAction(STOP))
    }
}
