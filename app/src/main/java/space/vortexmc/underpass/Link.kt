package space.vortexmc.underpass

import java.net.URI
import java.net.URLDecoder

/** A server, read from a vless:// link. Never log or show anything but [name]. */
data class Link(
    val name: String,
    val id: String,
    val host: String,
    val port: Int,
    val transport: String,
    val security: String,
    val sni: String,
    val alpn: List<String>,
    val fingerprint: String,
    val flow: String,
    val publicKey: String,
    val shortId: String,
    val path: String,
    val hostHeader: String,
    val serviceName: String,
    val insecure: Boolean,
) {
    override fun toString() = "Link($name)"

    companion object {
        private val TRANSPORTS = setOf("tcp", "ws", "grpc", "httpupgrade", "http")
        private val FINGERPRINTS = setOf("chrome", "firefox", "edge", "safari", "360", "qq", "ios", "android", "random", "randomized")
        private val ID = Regex("[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}")

        /** Throws [IllegalArgumentException] with words for the screen. */
        fun parse(text: String): Link {
            val s = text.trim()
            require(s.startsWith("vless://", ignoreCase = true)) { "That isn't a vless:// link." }
            require(s.length <= 4096) { "That link is too long." }
            // Names often hold spaces and emoji, which URI refuses, so the name is cut off first.
            val label = s.substringAfter('#', "")
            val u = runCatching { URI(s.substringBefore('#')) }.getOrNull()
            require(u != null && u.host != null && u.rawUserInfo != null) { "That link is damaged. Copy it again." }
            val id = u.rawUserInfo
            require(ID.matches(id)) { "The link has no valid user ID. Copy it again." }
            require(u.port in 1..65535) { "The link has no port." }
            val q = (u.rawQuery ?: "").split('&').filter { '=' in it }
                .associate { it.substringBefore('=') to decode(it.substringAfter('=')) }
            val transport = (q["type"] ?: "tcp").lowercase().let { if (it == "raw") "tcp" else if (it == "h2") "http" else it }
            require(transport in TRANSPORTS) { "Underpass can't use the \"${transport.take(20)}\" connection type yet." }
            require(transport != "tcp" || (q["headerType"] ?: "none") == "none") { "Underpass can't use HTTP header disguise yet." }
            val security = (q["security"] ?: "none").lowercase().ifEmpty { "none" }
            require(security in setOf("none", "tls", "reality")) { "Underpass can't use \"${security.take(20)}\" security." }
            require((q["encryption"] ?: "none") in setOf("none", "")) { "Underpass can't use VLESS encryption yet." }
            val flow = q["flow"] ?: ""
            require(flow in setOf("", "xtls-rprx-vision")) { "Underpass can't use that flow setting." }
            val fp = (q["fp"] ?: "").lowercase()
            require(security != "reality" || !q["pbk"].isNullOrEmpty()) { "The link is missing its Reality key." }
            val host = u.host.removeSurrounding("[", "]")
            return Link(
                name = decode(label).trim().take(60).ifEmpty { "My server" },
                id = id, host = host, port = u.port, transport = transport, security = security,
                sni = q["sni"].orEmpty().ifEmpty { q["peer"].orEmpty() }.ifEmpty { host },
                alpn = q["alpn"].orEmpty().split(',').map { it.trim() }.filter { it.isNotEmpty() },
                fingerprint = if (fp in FINGERPRINTS) fp else if (security == "reality") "chrome" else "",
                flow = flow, publicKey = q["pbk"].orEmpty(), shortId = q["sid"].orEmpty(),
                path = q["path"].orEmpty(), hostHeader = q["host"].orEmpty(), serviceName = q["serviceName"].orEmpty(),
                insecure = q["allowInsecure"] in setOf("1", "true") || q["insecure"] in setOf("1", "true"),
            )
        }

        // A plus stays a plus: paths and keys may hold one.
        private fun decode(s: String) = runCatching { URLDecoder.decode(s.replace("+", "%2B"), "UTF-8") }.getOrDefault(s)
    }
}
