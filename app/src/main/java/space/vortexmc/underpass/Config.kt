package space.vortexmc.underpass

import org.json.JSONArray
import org.json.JSONObject

data class Options(
    val blockAds: Boolean = true,
    /** One of [Config.DNS_CHOICES], or [Config.OWN] for [own]. */
    val dns: String = "1.1.1.1",
    val homeDirect: Boolean = true,
    val own: Dns? = null,
    /** Websites and addresses that go around the VPN, as [Site.parse] writes them. */
    val sites: List<String> = emptyList(),
)

/**
 * The engine's settings for one server. The defaults follow the owner's Karing setup:
 * plain UDP DNS on Cloudflare, IPv6 off, and rule mode (home network addresses stay local).
 */
object Config {
    /** Address to name. The first two are the owner's Karing choice. */
    val DNS_CHOICES = linkedMapOf(
        "1.1.1.1" to "Cloudflare", "1.0.0.1" to "Cloudflare, second", "8.8.8.8" to "Google",
        "94.140.14.14" to "AdGuard, blocks ads too",
    )

    const val OWN = "own"

    /** [proxyPort] makes a local proxy instead of a VPN, for testing on a computer. */
    fun build(link: Link, options: Options, adblock: String?, proxyPort: Int? = null, pin: String = "", paused: List<String> = emptyList()): String {
        val ads = options.blockAds && adblock != null
        // With blocking off, AdGuard's DNS mustn't go on blocking: its unfiltered one answers instead.
        val dns = when {
            !options.blockAds && options.dns == "94.140.14.14" -> "94.140.14.140"
            options.dns in DNS_CHOICES -> options.dns
            else -> DNS_CHOICES.keys.first()
        }
        val own = options.own.takeIf { options.dns == OWN }
        val domains = options.sites.filterNot(Site::isAddress)
        val addresses = options.sites.filter(Site::isAddress)
        val dnsRules = JSONArray()
        if (ads) dnsRules.put(obj("rule_set" to list("adblock"), "action" to "predefined", "rcode" to "NXDOMAIN"))
        // Excepted sites are also looked up at home, so they answer with servers near you.
        if (domains.isNotEmpty()) dnsRules.put(obj("domain_suffix" to JSONArray(domains), "server" to "direct-dns"))
        val rules = JSONArray()
            .put(obj("action" to "sniff"))
            .put(obj("protocol" to "dns", "action" to "hijack-dns"))
        if (ads) rules.put(obj("rule_set" to list("adblock"), "action" to "reject"))
        if (options.homeDirect) rules.put(obj("ip_is_private" to true, "outbound" to "direct"))
        // Apps that Lastgig paused. They still reach the home network, also when "home direct" is off.
        if (paused.isNotEmpty()) {
            if (!options.homeDirect) rules.put(obj("package_name" to JSONArray(paused), "ip_is_private" to true, "outbound" to "direct"))
            rules.put(obj("package_name" to JSONArray(paused), "action" to "reject"))
        }
        if (domains.isNotEmpty()) rules.put(obj("domain_suffix" to JSONArray(domains), "outbound" to "direct"))
        if (addresses.isNotEmpty()) rules.put(obj("ip_cidr" to JSONArray(addresses), "outbound" to "direct"))
        val route = obj("rules" to rules, "final" to "proxy", "auto_detect_interface" to true, "default_domain_resolver" to "direct-dns")
        if (ads) route.put("rule_set", list(obj("type" to "local", "tag" to "adblock", "format" to "binary", "path" to adblock)))
        val inbound = if (proxyPort != null) {
            obj("type" to "mixed", "tag" to "in", "listen" to "127.0.0.1", "listen_port" to proxyPort)
        } else {
            // Only an IPv4 address: Android then blocks IPv6, so nothing goes around the tunnel.
            obj("type" to "tun", "tag" to "in", "address" to list("172.19.0.1/30"), "mtu" to 9000,
                "auto_route" to true, "strict_route" to true, "stack" to "mixed")
        }
        return obj(
            "log" to obj("level" to "error"),
            "dns" to obj(
                "servers" to servers(own, dns, "proxy"),
                "rules" to dnsRules, "final" to "remote-dns", "strategy" to "ipv4_only",
            ),
            "inbounds" to list(inbound),
            "outbounds" to list(outbound(link, pin), obj("type" to "direct", "tag" to "direct")),
            "route" to route,
        ).toString()
    }

    /**
     * The engine's DNS servers: the one asked through [detour], and "direct-dns" for what is done
     * without the server. The owner's own DNS may only answer them, so it is never used for that.
     */
    private fun servers(own: Dns?, choice: String, detour: String?): JSONArray {
        val direct = obj("type" to "udp", "tag" to "direct-dns", "server" to if (own == null) choice else DNS_CHOICES.keys.first())
        val remote = obj("tag" to "remote-dns", "type" to (own?.type ?: "udp"), "server" to (own?.host ?: choice))
        if (own?.home != true && detour != null) remote.put("detour", detour)
        val servers = list(remote, direct)
        if (own != null) {
            remote.put("server_port", own.port)
            if (own.type == "https") remote.put("path", own.path)
            // Its name is looked up through the server too: it can say who the owner is.
            if (Site.address(own.host) == null) {
                remote.put("domain_resolver", "boot-dns")
                val boot = obj("type" to "udp", "tag" to "boot-dns", "server" to DNS_CHOICES.keys.first())
                if (detour != null) boot.put("detour", detour)
                servers.put(boot)
            }
        }
        return servers
    }

    /** Settings that only ask [own] one question, through [link]'s server when there is one. */
    fun check(own: Dns, link: Link?, pin: String): String {
        val outbounds = list(obj("type" to "direct", "tag" to "direct"))
        if (link != null) outbounds.put(outbound(link, pin))
        return obj(
            "log" to obj("disabled" to true),
            "dns" to obj("servers" to servers(own, DNS_CHOICES.keys.first(), link?.let { "proxy" }), "final" to "remote-dns", "strategy" to "ipv4_only"),
            "outbounds" to outbounds,
            "route" to obj("final" to "direct", "auto_detect_interface" to true, "default_domain_resolver" to "direct-dns"),
        ).toString()
    }

    private fun outbound(l: Link, pin: String): JSONObject {
        val o = obj("type" to "vless", "tag" to "proxy", "server" to l.host, "server_port" to l.port,
            "uuid" to l.id, "packet_encoding" to "xudp", "domain_resolver" to "direct-dns")
        if (l.flow.isNotEmpty()) o.put("flow", l.flow)
        if (l.security != "none") {
            val tls = obj("enabled" to true, "server_name" to l.sni)
            if (l.alpn.isNotEmpty()) tls.put("alpn", JSONArray(l.alpn))
            if (l.insecure) tls.put("insecure", true)
            if (l.fingerprint.isNotEmpty()) tls.put("utls", obj("enabled" to true, "fingerprint" to l.fingerprint))
            if (l.security == "reality") tls.put("reality", obj("enabled" to true, "public_key" to l.publicKey, "short_id" to l.shortId))
            // A server with a self-made certificate: only the key the owner agreed to is accepted.
            if (l.security == "tls" && pin.isNotEmpty()) tls.put("certificate_public_key_sha256", list(pin))
            o.put("tls", tls)
        }
        when (l.transport) {
            "ws" -> o.put("transport", obj("type" to "ws", "path" to l.path.ifEmpty { "/" }).also {
                if (l.hostHeader.isNotEmpty()) it.put("headers", obj("Host" to l.hostHeader))
            })
            "grpc" -> o.put("transport", obj("type" to "grpc", "service_name" to l.serviceName))
            "httpupgrade" -> o.put("transport", obj("type" to "httpupgrade", "path" to l.path.ifEmpty { "/" }, "host" to l.hostHeader))
            "http" -> o.put("transport", obj("type" to "http", "path" to l.path.ifEmpty { "/" }).also {
                if (l.hostHeader.isNotEmpty()) it.put("host", JSONArray(l.hostHeader.split(',')))
            })
        }
        return o
    }

    private fun obj(vararg pairs: Pair<String, Any?>) = JSONObject().apply { pairs.forEach { put(it.first, it.second) } }
    private fun list(vararg items: Any) = JSONArray().apply { items.forEach { put(it) } }
}
