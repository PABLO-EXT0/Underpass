package space.vortexmc.underpass

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.graphics.drawable.Icon
import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.TrafficStats
import android.net.VpnService
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.os.ParcelFileDescriptor
import io.nekohasekai.libbox.CommandServer
import io.nekohasekai.libbox.CommandServerHandler
import io.nekohasekai.libbox.Libbox
import io.nekohasekai.libbox.OverrideOptions
import io.nekohasekai.libbox.SetupOptions
import io.nekohasekai.libbox.SystemProxyStatus
import io.nekohasekai.libbox.TunOptions
import java.time.LocalDate
import java.io.File
import java.net.HttpURLConnection
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URL
import java.util.concurrent.Callable
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** What the screen shows. Read and written on the main thread. */
object Status {
    /** HELD: the engine couldn't restart, and the tunnel stays up so that nothing goes around it. */
    enum class State { OFF, CONNECTING, ON, NO_ANSWER, HELD }

    @Volatile var state = State.OFF
        private set

    /** Why it is off, or empty. */
    var problem = ""
        private set
    var server = ""
        private set

    /** When the tunnel came up, by the clock that runs since the phone started. */
    var since = 0L
        private set
    /** How many apps Lastgig has paused. */
    var paused = 0
        private set
    var listener: (() -> Unit)? = null
    private val main = Handler(Looper.getMainLooper())

    fun set(state: State, problem: String = "", server: String = this.server) = main.post {
        if (state == State.OFF) since = 0 else if (state == State.ON && since == 0L) since = SystemClock.elapsedRealtime()
        this.state = state
        this.problem = problem
        this.server = server
        if (state == State.OFF) paused = 0
        listener?.invoke()
        Unit
    }

    fun setPaused(count: Int) = main.post {
        paused = count
        listener?.invoke()
        Unit
    }
}

/** What Lastgig is told. [apps] are the ones that are blocked now. */
data class Answer(val connected: Boolean, val apps: List<String> = emptyList(), val error: String? = null)

/** The VPN. Everything that touches the engine runs on [engine], one thing at a time. */
class Vpn : VpnService(), CommandServerHandler {
    private val engine = Executors.newSingleThreadExecutor()
    // The health check waits on the network, so it never holds up connecting or disconnecting.
    private val checker = Executors.newSingleThreadScheduledExecutor()
    @Volatile private var latest = 0
    @Volatile private var generation = 0
    private var server: CommandServer? = null
    private var platform: Platform? = null
    private var tun: ParcelFileDescriptor? = null
    private var probe: java.util.concurrent.ScheduledFuture<*>? = null
    /** What the engine was last started with. */
    private var current: Pair<Profile, Options>? = null
    /** The connected server's name, for the notification. */
    @Volatile private var label = ""
    /** The engine is running, so it can block. */
    private var up = false
    /** The apps Lastgig asked to pause. Never saved. */
    @Volatile private var paused = emptyList<String>()
    /** The apps that the tunnel in place lets around it. */
    @Volatile private var around = emptySet<String>()
    /** Lives as long as Lastgig's process does, and the pause with it. */
    private var holder: Pair<IBinder, IBinder.DeathRecipient>? = null

    override fun onCreate() {
        super.onCreate()
        instance = this
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        latest = startId
        val prefs = Prefs(this)
        if (intent?.action == STOP) {
            prefs.wanted = false
            Keep.forget(this)
            engine.execute { stop("", startId) }
            return START_NOT_STICKY
        }
        // No intent: Android closed the app and is bringing the service back. A disconnect stays one.
        if (intent == null && !prefs.wanted) {
            stopSelf(startId)
            return START_NOT_STICKY
        }
        // Also reached with no action of ours, when Android starts an always-on VPN.
        prefs.wanted = true
        try {
            notice()
        } catch (e: IllegalStateException) {
            // Android won't let it start from the background now. Opening Underpass starts it.
            stopSelf(startId)
            return START_NOT_STICKY
        }
        Keep.watch(this)
        val store = Store(this)
        val profile = store.active
        val options = Options(prefs.blockAds, prefs.dns, prefs.homeDirect, Dns.orNull(store.dns), prefs.sites.sorted())
        engine.execute {
            if (profile == null) stop(if (store.broken) "Your saved servers can't be read." else "Add a server first.", startId)
            else start(profile, options, startId)
        }
        return START_STICKY
    }

    private fun start(profile: Profile, options: Options, startId: Int): Boolean {
        current = profile to options
        // The old tunnel stays up until the new one replaces it, so nothing slips out in between.
        closeEngine()
        try {
            val link = Link.parse(profile.link)
            Status.set(Status.State.CONNECTING, server = profile.name)
            label = profile.name
            setUp(this)
            val p = Platform(this, { protect(it) }, paused.isNotEmpty(), ::openTun)
            platform = p
            val s = Libbox.newCommandServer(this, p)
            server = s
            // The settings hold the server's secrets and are passed in memory, never written to a file.
            val adblock = if (options.blockAds) adblock() else null
            s.startOrReloadService(Config.build(link, options, adblock, pin = profile.pin, paused = paused), OverrideOptions())
            running = profile.id
            watch(link, profile.pin)
            up = true
            show(paused.size)
            return true
        } catch (e: Exception) {
            // The engine's words can hold the server's address, so they aren't shown or logged.
            closeEngine()
            if (tun == null) stop("Couldn't start. Check the server's link, then try again.", startId)
            else Status.set(Status.State.HELD, "Couldn't start with this server. Pick another, or tap Disconnect.")
            return false
        }
    }

    /** Restarts the engine with [apps] blocked, which also cuts their open connections. */
    private fun apply(apps: List<String>): Boolean {
        val (profile, options) = current ?: return false
        if (!up) return false
        if (apps.toSet() == paused.toSet()) return true
        paused = apps
        if (start(profile, options, latest)) return true
        // Nothing may be called paused now. Try to get everything else back.
        release()
        if (tun != null) start(profile, options, latest)
        return false
    }

    /** Forgets the pause, without touching the engine. */
    private fun release() {
        holder?.let { (token, death) -> runCatching { token.unlinkToDeath(death, 0) } }
        holder = null
        paused = emptyList()
    }

    private fun answer(error: String? = null) = Answer(up, if (up) paused else emptyList(), error)

    private fun pauseNow(apps: List<String>, token: IBinder): Answer {
        if (!up) return answer("Underpass isn't connected.")
        if (apps.isEmpty()) return resumeNow()
        if (holder?.first != token) {
            val death = IBinder.DeathRecipient {
                runCatching { engine.execute { if (holder?.first == token) resumeNow() } }
            }
            runCatching { token.linkToDeath(death, 0) }.onFailure { return answer("The caller is gone.") }
            holder?.let { (old, before) -> runCatching { old.unlinkToDeath(before, 0) } }
            holder = token to death
        }
        return if (apply(apps)) answer() else answer("Couldn't pause the apps.")
    }

    private fun resumeNow(): Answer {
        if (!up) {
            release()
            return answer()
        }
        holder?.let { (token, death) -> runCatching { token.unlinkToDeath(death, 0) } }
        holder = null
        return if (apply(emptyList())) answer() else answer("Couldn't resume the apps.")
    }

    private fun show(count: Int) {
        Status.setPaused(count)
        shown = count
        getSystemService(NotificationManager::class.java).notify(1, notification(count))
    }

    /** Checks through the tunnel that the server answers, and if not, why. */
    private fun watch(link: Link, pin: String) {
        var misses = 0
        val mine = generation
        val power = getSystemService(PowerManager::class.java)
        probe = checker.scheduleWithFixedDelay({
            // Nobody can see a working connection with the screen off, so the radio is left to sleep.
            if (misses == 0 && Status.state == Status.State.ON && !power.isInteractive) {
                Prefs(this).drove(LocalDate.now().toEpochDay())
                return@scheduleWithFixedDelay
            }
            val ok = runCatching {
                val c = URL(PROBE).openConnection() as HttpURLConnection
                c.connectTimeout = 7000; c.readTimeout = 7000; c.useCaches = false
                c.instanceFollowRedirects = false
                c.setRequestProperty("Connection", "close")
                try { c.responseCode == 204 } finally { c.disconnect() }
            }.getOrDefault(false)
            misses = if (ok) 0 else misses + 1
            var why = ""
            if (misses == 2 && Cert.applies(link)) {
                // Asked outside the tunnel, which only reads the server's certificate.
                val seen = Cert.inspect(link, outside(this)) { check(protect(it)) }
                if (seen != null && pin.isNotEmpty() && seen.pin != pin) {
                    why = "The server's key has changed. If you didn't change it, don't trust it. Traffic is held."
                } else if (seen != null && pin.isEmpty() && !seen.trusted) {
                    why = "The server's certificate needs your OK: tap Disconnect, then Connect."
                }
            }
            if (mine != generation) return@scheduleWithFixedDelay
            if (ok) {
                Status.set(Status.State.ON)
                // Counted here, so a day connected with the window shut counts too.
                Prefs(this).drove(LocalDate.now().toEpochDay())
            }
            else if (misses == 2) Status.set(Status.State.NO_ANSWER, why)
        }, 1, 15, TimeUnit.SECONDS)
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
        // A paused app stays inside the tunnel, where it can be blocked.
        val around = Boxcar.around(Prefs(this).skipped, Boxcar.signed(this))
        val skipped = Pausing.skipped(around, paused) { uidOf(this, it) }
        for (app in skipped) {
            // One that was removed from the phone is just passed over.
            runCatching { b.addDisallowedApplication(app) }
        }
        // IPv6 has no route here, which makes Android block it.
        val fd = b.establish() ?: error("Android refused the VPN")
        val old = tun
        tun = fd
        this.around = skipped
        runCatching { old?.close() }
        return fd.fd
    }

    private fun adblock(): String {
        val f = File(filesDir, "adblock.srs")
        assets.open("adblock.srs").use { i -> f.outputStream().use { i.copyTo(it) } }
        return f.path
    }

    private fun closeEngine() {
        up = false
        Status.setPaused(0)
        generation++
        probe?.cancel(false)
        probe = null
        server?.let { s ->
            runCatching { s.closeService() }
            runCatching { s.close() }
        }
        server = null
        platform?.close()
        platform = null
    }

    private fun close() {
        closeEngine()
        runCatching { tun?.close() }
        tun = null
    }

    /** Does nothing when a newer command is waiting: that one decides. */
    private fun stop(problem: String, startId: Int) {
        if (startId != latest) return
        release()
        close()
        Status.set(Status.State.OFF, problem, "")
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelfResult(startId)
    }

    // Another VPN took over, or the permission was taken back.
    override fun onRevoke() {
        Prefs(this).wanted = false
        Keep.forget(this)
        engine.execute { stop("Android turned Underpass off, maybe for another VPN.", latest) }
    }

    override fun onDestroy() {
        instance = null
        running = null
        engine.execute { release(); close() }
        engine.shutdown()
        checker.shutdownNow()
        if (Status.state != Status.State.OFF) Status.set(Status.State.OFF)
        super.onDestroy()
    }

    private fun notice() {
        val manager = getSystemService(NotificationManager::class.java)
        manager.createNotificationChannel(NotificationChannel(CHANNEL, "Connection", NotificationManager.IMPORTANCE_LOW))
        val n = notification(0)
        if (Build.VERSION.SDK_INT >= 34) startForeground(1, n, ServiceInfo.FOREGROUND_SERVICE_TYPE_SYSTEM_EXEMPTED)
        else startForeground(1, n)
    }

    private fun notification(count: Int): Notification {
        val stop = PendingIntent.getService(this, 1, Intent(this, Vpn::class.java).setAction(STOP), PendingIntent.FLAG_IMMUTABLE)
        val b = Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_status)
            .setLargeIcon(Icon.createWithResource(this, R.drawable.icon))
            .setColor(0xFF6EDCA0.toInt())
            .setContentTitle(if (label.isEmpty()) "Underpass is on" else "Connected to $label")
            .setContentText("Your traffic goes through this server.")
            .setContentIntent(openApp(this))
            .addAction(Notification.Action.Builder(null, "Disconnect", stop).build())
            .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
            // Android lets an ongoing notification be swiped away, so it is put back.
            .setDeleteIntent(PendingIntent.getBroadcast(this, 3, Intent(this, Renotify::class.java), PendingIntent.FLAG_IMMUTABLE))
            .setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE)
        if (count > 0) {
            val resume = PendingIntent.getBroadcast(this, 2, Intent(this, Resume::class.java), PendingIntent.FLAG_IMMUTABLE)
            b.setContentText(Pausing.line(count))
                .addAction(Notification.Action.Builder(null, "Resume apps", resume).build())
        }
        return b.build()
    }

    private var shown = 0

    override fun serviceStop() { engine.execute { stop("", latest) } }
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
        private var instance: Vpn? = null

        /** The server that the engine is using. */
        @Volatile var running: String? = null
            private set

        /** True when [app]'s traffic goes into the tunnel that is up now. */
        fun carries(app: String) = instance?.let { app !in it.around } == true

        /** True while Android has the VPN's service running. */
        val alive get() = instance != null

        /** True when Android's own Always-on VPN is set to Underpass. Only known while it runs. */
        fun alwaysOn() = runCatching { instance?.isAlwaysOn == true }.getOrDefault(false)

        /** Puts the notification back while the VPN is on. */
        fun renotify() {
            val vpn = instance ?: return
            runCatching { vpn.engine.execute { if (vpn.tun != null) vpn.show(vpn.shown) } }
        }

        fun relabel(id: String, name: String) {
            val vpn = instance ?: return
            if (running != id) return
            vpn.label = name
            Status.set(Status.state, Status.problem, name)
            renotify()
        }

        /** True when Android blocks everything outside the VPN, apps that skip it included. */
        fun lockdown() = runCatching { instance?.isLockdownEnabled == true }.getOrDefault(false)

        /** Asks [own] one question, through [link]'s server, without touching the VPN. Blocks. */
        fun checkDns(c: Context, own: Dns, link: Link?, pin: String): Boolean {
            setUp(c)
            // Protected, so that the question goes to the server and not into the running tunnel.
            val platform = Platform(c.applicationContext, { fd -> instance?.protect(fd) ?: true }, false) { error("no tunnel here") }
            return try {
                runCatching { Libbox.underpassCheckDNS(Config.check(own, link, pin), platform) }.isSuccess
            } finally {
                platform.close()
            }
        }

        /** The user's way out of a pause. */
        fun resume() {
            val vpn = instance ?: return
            runCatching { vpn.engine.execute { vpn.resumeNow() } }
        }

        /** What Lastgig's calls do. Each waits for its turn on the engine's thread, so it blocks. */
        fun status(): Answer = ask { it.answer() } ?: Answer(false)
        fun pause(apps: List<String>, token: IBinder): Answer =
            // A pause that was reported as failed mustn't take effect later.
            ask(late = ::resume) { it.pauseNow(apps, token) } ?: Answer(false, error = "Underpass isn't connected.")
        fun unpause(): Answer = ask { it.resumeNow() } ?: Answer(false)

        /**
         * Null when there is no VPN to ask. Only a pause, which passes [late], is dropped when it
         * takes too long: a resume that is still waiting for its turn must run.
         */
        private fun ask(late: (() -> Unit)? = null, what: (Vpn) -> Answer): Answer? {
            val vpn = instance ?: return null
            val task = runCatching { vpn.engine.submit(Callable { what(vpn) }) }.getOrNull() ?: return null
            return runCatching { task.get(20, TimeUnit.SECONDS) }.getOrElse {
                if (late != null) {
                    task.cancel(false)
                    late()
                }
                Answer(false, error = "Underpass didn't answer in time.")
            }
        }

        /** Looks at a server's certificate around the VPN, so nothing in between can swap it. Blocks. */
        fun look(c: Context, link: Link): Cert.Seen? {
            val vpn = instance
            return Cert.inspect(link, outside(c)) { socket -> vpn?.let { check(it.protect(socket)) } }
        }

        /** Bytes down and up through the tunnel since it was made. Null when there is none. */
        fun traffic(c: Context): Pair<Long, Long>? {
            val m = c.getSystemService(ConnectivityManager::class.java)
            @Suppress("DEPRECATION")
            val name = m.allNetworks.firstOrNull { m.getNetworkCapabilities(it)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == true }
                ?.let { m.getLinkProperties(it)?.interfaceName } ?: return null
            // What the engine writes into the tunnel is what was downloaded.
            val down = TrafficStats.getRxBytes(name)
            val up = TrafficStats.getTxBytes(name)
            return if (down < 0 || up < 0) null else down to up
        }

        /** How long the server takes to accept a connection, around the VPN. Null if it doesn't. Blocks. */
        fun ping(c: Context, link: Link): Long? = runCatching {
            val network = outside(c)
            Socket().use { s ->
                s.bind(InetSocketAddress(0))
                instance?.let { check(it.protect(s)) }
                network?.bindSocket(s)
                val address = network?.getByName(link.host) ?: InetAddress.getByName(link.host)
                val from = SystemClock.elapsedRealtime()
                s.connect(InetSocketAddress(address, link.port), 5000)
                SystemClock.elapsedRealtime() - from
            }
        }.getOrNull()

        /** The real Wi-Fi or mobile network. */
        @Suppress("DEPRECATION")
        private fun outside(c: Context): Network? {
            val m = c.getSystemService(ConnectivityManager::class.java)
            return m.allNetworks.mapNotNull { n -> m.getNetworkCapabilities(n)?.let { n to it } }
                .filter { (_, can) ->
                    can.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET) && !can.hasTransport(NetworkCapabilities.TRANSPORT_VPN)
                }
                .maxByOrNull { (_, can) ->
                    (if (can.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) 2 else 0) +
                        (if (can.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR)) 0 else 1)
                }?.first
        }

        private fun openApp(c: Context) =
            PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)

        @Synchronized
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

class Renotify : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) = Vpn.renotify()
}

/** Installing an update or restarting the phone stops the app, so this connects again. */
class Updated : BroadcastReceiver() {
    override fun onReceive(c: Context, i: Intent) {
        val prefs = Prefs(c)
        // Not to connect after a restart means off until Connect is tapped.
        if (i.action == Intent.ACTION_BOOT_COMPLETED && !prefs.onBoot && !Vpn.alive) prefs.wanted = false
        val why = i.action == Intent.ACTION_MY_PACKAGE_REPLACED || (i.action == Intent.ACTION_BOOT_COMPLETED && prefs.onBoot)
        if (why && prefs.wanted && VpnService.prepare(c) == null) Vpn.connect(c)
    }
}
