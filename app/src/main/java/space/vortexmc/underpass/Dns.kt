package space.vortexmc.underpass

import java.net.IDN
import java.net.URI

/**
 * A DNS server that the owner typed, such as their own AdGuard. The address can say who they are:
 * it is stored encrypted and never logged.
 */
data class Dns(val type: String, val host: String, val port: Int, val path: String = "") {
    override fun toString() = "Dns($type)"

    val kind: String get() = when (type) {
        "udp" -> "plain DNS"
        "tls" -> "DNS over TLS"
        "https" -> "DNS over HTTPS"
        else -> "DNS over QUIC"
    }

    /** On the home network, where the server can't reach it, so it is asked directly. */
    val home: Boolean get() = Site.address(host)?.let { it[0] == 10 || (it[0] == 172 && it[1] in 16..31) || (it[0] == 192 && it[1] == 168) } == true

    companion object {
        private const val BAD = "That doesn't look like a DNS address."

        /**
         * Takes a domain (encrypted, as Android's Private DNS does), an https://, tls:// or quic://
         * address, or an IPv4 address. Throws [IllegalArgumentException] with words for the screen.
         */
        fun parse(text: String): Dns {
            val s = text.trim()
            require(s.isNotEmpty() && s.length <= 300 && s.none { it.isWhitespace() }) { BAD }
            val scheme = if ("://" in s) s.substringBefore("://").lowercase() else ""
            require(scheme in setOf("", "udp", "tls", "quic", "https")) { "Start it with https://, tls:// or quic://, or type just the name." }
            val u = runCatching { URI("x://" + s.substringAfter("://")) }.getOrNull()
            require(u != null && u.host != null && u.rawUserInfo == null && u.rawQuery == null && u.rawFragment == null) { BAD }
            require(!u.host.startsWith("[")) { "IPv6 addresses aren't supported yet." }
            val host = u.host.lowercase().removeSuffix(".")
            val ip = Site.address(host) != null
            require(ip || Site.domain(host)) { BAD }
            val type = scheme.ifEmpty { if (ip) "udp" else "tls" }
            val path = u.rawPath.orEmpty()
            require(type == "https" || path.isEmpty() || path == "/") { BAD }
            val port = if (u.port != -1) u.port else when (type) { "udp" -> 53; "https" -> 443; else -> 853 }
            require(port in 1..65535) { BAD }
            return Dns(type, host, port, if (type != "https") "" else if (path.length > 1) path else "/dns-query")
        }

        fun orNull(text: String) = if (text.isEmpty()) null else runCatching { parse(text) }.getOrNull()
    }
}

/** A website or address that goes around the VPN. */
object Site {
    private val NAME = Regex("([a-z0-9_]([a-z0-9_-]{0,61}[a-z0-9_])?\\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]")

    fun domain(s: String) = s.length <= 253 && NAME.matches(s)

    fun address(s: String): IntArray? {
        val parts = s.split('.')
        if (parts.size != 4) return null
        return IntArray(4) { i -> parts[i].takeIf { p -> p.length in 1..3 && p.all { it in '0'..'9' } }?.toInt()?.takeIf { it <= 255 } ?: return null }
    }

    /** True for an address or a range of them, not a name. */
    fun isAddress(s: String) = address(s.substringBefore('/')) != null

    /**
     * What is saved for what was typed: a domain, which covers its subdomains too, an IPv4 address
     * or a range. A whole web address is cut down to its domain. Throws with words for the screen.
     */
    fun parse(text: String): String {
        val bad = "Type a website, such as example.com, or an IP address."
        var s = text.trim().lowercase()
        require(s.isNotEmpty() && s.length <= 500 && s.none { it.isWhitespace() }) { bad }
        s = s.substringAfter("://")
        val range = s.substringAfter('/', "")
        if (address(s.substringBefore('/')) != null && range.isNotEmpty()) {
            require(range.toIntOrNull() in 8..32) { "A range ends in /8 to /32." }
            return s
        }
        s = s.substringBefore('/').substringBefore('?').substringBefore('#').substringBefore(':')
            .removePrefix("*.").removePrefix("www.").removeSuffix(".")
        if (address(s) != null) return s
        s = runCatching { IDN.toASCII(s) }.getOrDefault("")
        require(domain(s)) { bad }
        return s
    }
}
