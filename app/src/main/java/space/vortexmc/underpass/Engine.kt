package space.vortexmc.underpass

import android.net.ConnectivityManager
import android.net.Network
import android.net.NetworkCapabilities
import android.net.NetworkRequest
import android.net.VpnService
import android.os.Handler
import android.os.HandlerThread
import android.system.OsConstants
import io.nekohasekai.libbox.*
import java.net.InetAddress
import java.net.NetworkInterface
import java.util.concurrent.ConcurrentHashMap
import io.nekohasekai.libbox.NetworkInterface as BoxInterface

/** What the engine asks of Android. [open] makes the VPN's interface. */
class Platform(private val service: VpnService, private val open: (TunOptions) -> Int) : PlatformInterface {
    private val connectivity = service.getSystemService(ConnectivityManager::class.java)
    private val thread = HandlerThread("networks").apply { start() }
    private val handler = Handler(thread.looper)
    private var callback: ConnectivityManager.NetworkCallback? = null

    fun close() {
        stopMonitor()
        thread.quitSafely()
    }

    override fun openTun(options: TunOptions): Int = open(options)

    // Keeps the engine's own connections out of the tunnel, or they would loop.
    override fun usePlatformAutoDetectInterfaceControl() = true
    override fun autoDetectInterfaceControl(fd: Int) {
        check(service.protect(fd)) { "Android refused to protect a connection" }
    }

    override fun startDefaultInterfaceMonitor(listener: InterfaceUpdateListener) {
        stopMonitor()
        val c = object : ConnectivityManager.NetworkCallback() {
            override fun onAvailable(network: Network) = tell(listener, network)
            override fun onCapabilitiesChanged(network: Network, capabilities: NetworkCapabilities) = tell(listener, network)
            override fun onLost(network: Network) {
                last = null
                listener.updateDefaultInterface("", -1, false, false)
            }
        }
        // The request leaves out VPNs, so this follows the real Wi-Fi or mobile network.
        val request = NetworkRequest.Builder().addCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET).build()
        connectivity.registerBestMatchingNetworkCallback(request, c, handler)
        callback = c
        connectivity.activeNetwork?.let { n ->
            if (connectivity.getNetworkCapabilities(n)?.hasTransport(NetworkCapabilities.TRANSPORT_VPN) == false) tell(listener, n)
        }
    }

    private var last: Pair<String, Int>? = null

    private fun tell(listener: InterfaceUpdateListener, network: Network) {
        val name = connectivity.getLinkProperties(network)?.interfaceName ?: return
        val index = runCatching { NetworkInterface.getByName(name)?.index }.getOrNull() ?: return
        if (last == name to index) return
        last = name to index
        listener.updateDefaultInterface(name, index, false, false)
    }

    override fun closeDefaultInterfaceMonitor(listener: InterfaceUpdateListener) = stopMonitor()

    private fun stopMonitor() {
        callback?.let { runCatching { connectivity.unregisterNetworkCallback(it) } }
        callback = null
        last = null
    }

    override fun getInterfaces(): NetworkInterfaceIterator {
        val all = runCatching { NetworkInterface.getNetworkInterfaces().toList() }.getOrDefault(emptyList())
        val result = mutableListOf<BoxInterface>()
        @Suppress("DEPRECATION")
        for (network in connectivity.allNetworks) {
            val link = connectivity.getLinkProperties(network) ?: continue
            val can = connectivity.getNetworkCapabilities(network) ?: continue
            val real = all.firstOrNull { it.name == link.interfaceName } ?: continue
            result += BoxInterface().apply {
                name = real.name
                index = real.index
                mtu = runCatching { real.mtu }.getOrDefault(0)
                type = when {
                    can.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) -> Libbox.InterfaceTypeWIFI
                    can.hasTransport(NetworkCapabilities.TRANSPORT_CELLULAR) -> Libbox.InterfaceTypeCellular
                    can.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) -> Libbox.InterfaceTypeEthernet
                    else -> Libbox.InterfaceTypeOther
                }
                addresses = Strings(real.interfaceAddresses.mapNotNull { a ->
                    a.address.hostAddress?.let { "${it.substringBefore('%')}/${a.networkPrefixLength}" }
                })
                dnsServer = Strings(link.dnsServers.mapNotNull { it.hostAddress })
                gateway = Strings(emptyList())
                flags = OsConstants.IFF_UP or OsConstants.IFF_RUNNING
                metered = !can.hasCapability(NetworkCapabilities.NET_CAPABILITY_NOT_METERED)
            }
        }
        val items = result.iterator()
        return object : NetworkInterfaceIterator {
            override fun hasNext() = items.hasNext()
            override fun next() = items.next()
        }
    }

    override fun underNetworkExtension() = false
    override fun underAppStore() = false
    override fun includeAllNetworks() = false
    override fun clearDNSCache() {}
    override fun readWIFIState(): WIFIState? = null
    override fun localDNSTransport(): LocalDNSTransport? = null
    override fun usePlatformShell() = false
    override fun usePlatformBridge() = false
    override fun tailscaleHostname() = ""
    override fun sendNotification(notification: Notification) {}
    override fun cancelNotification(identifier: String, typeID: Int) {}
    override fun registerMyInterface(name: String?) {}
    override fun startNeighborMonitor(listener: NeighborUpdateListener?) {}
    override fun closeNeighborMonitor(listener: NeighborUpdateListener?) {}
    override fun findConnectionOwner(a: Int, b: String?, c: Int, d: String?, e: Int): ConnectionOwner = unsupported()
    override fun checkPlatformShell() { unsupported() }
    override fun openShellSession(u: PlatformUser?, c: String?, e: StringIterator?, t: String?, r: Int, k: Int): ShellSession = unsupported()
    override fun readSystemSSHHostKey(): String = unsupported()
    override fun lookupSFTPServer(): String = unsupported()
    override fun lookupUser(name: String?): PlatformUser = unsupported()
    override fun createBridge(options: BridgeOptions?): BridgeSession = unsupported()

    private fun unsupported(): Nothing = throw UnsupportedOperationException("not supported")
}

class Strings(private val items: List<String>) : StringIterator {
    private var at = 0
    override fun len() = items.size
    override fun hasNext() = at < items.size
    override fun next() = items[at++]
}
