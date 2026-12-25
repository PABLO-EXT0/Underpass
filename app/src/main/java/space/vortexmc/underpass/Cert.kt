package space.vortexmc.underpass

import android.annotation.SuppressLint
import android.net.Network
import java.net.InetAddress
import java.net.InetSocketAddress
import java.net.Socket
import java.security.KeyStore
import java.security.MessageDigest
import java.security.cert.X509Certificate
import java.util.Base64
import javax.net.ssl.HttpsURLConnection
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLContext
import javax.net.ssl.SSLSocket
import javax.net.ssl.TrustManagerFactory
import javax.net.ssl.X509TrustManager

/**
 * A look at the server's certificate. Many home servers have a self-made one, which the normal
 * check refuses. The owner can then trust that one key, and no other.
 */
object Cert {
    /** [trusted]: it passes the normal check. [pin]: its public key, as the engine writes it. */
    data class Seen(val trusted: Boolean, val pin: String)

    /** Reality proves the server its own way, and "insecure" links ask for no check. */
    fun applies(link: Link) = link.security == "tls" && !link.insecure

    fun pin(publicKey: ByteArray): String = Base64.getEncoder().encodeToString(MessageDigest.getInstance("SHA-256").digest(publicKey))

    /** Null when the server can't be reached. Sends nothing but the TLS greeting. Blocks. */
    fun inspect(link: Link, network: Network? = null, protect: (Socket) -> Unit = {}): Seen? = runCatching {
        var chain: Array<out X509Certificate> = emptyArray()
        var type = ""
        // Accepts anything, only to read it: nothing is sent over this connection.
        @SuppressLint("CustomX509TrustManager", "TrustAllX509TrustManager")
        val reader = object : X509TrustManager {
            override fun checkClientTrusted(c: Array<out X509Certificate>, a: String) = throw UnsupportedOperationException()
            override fun checkServerTrusted(c: Array<out X509Certificate>, a: String) { chain = c; type = a }
            override fun getAcceptedIssuers() = emptyArray<X509Certificate>()
        }
        val context = SSLContext.getInstance("TLS").apply { init(null, arrayOf(reader), null) }
        val plain = Socket()
        plain.use {
            plain.bind(InetSocketAddress(0))
            protect(plain)
            network?.bindSocket(plain)
            val address = if (network != null) network.getByName(link.host) else InetAddress.getByName(link.host)
            plain.connect(InetSocketAddress(address, link.port), 8000)
            plain.soTimeout = 8000
            val tls = context.socketFactory.createSocket(plain, link.sni, link.port, true) as SSLSocket
            // An address can't be sent as a name.
            runCatching { tls.sslParameters = tls.sslParameters.apply { serverNames = listOf(SNIHostName(link.sni)) } }
            tls.startHandshake()
            val normal = TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm())
                .apply { init(null as KeyStore?) }.trustManagers.filterIsInstance<X509TrustManager>().first()
            val trusted = runCatching { normal.checkServerTrusted(chain, type) }.isSuccess &&
                HttpsURLConnection.getDefaultHostnameVerifier().verify(link.sni, tls.session)
            Seen(trusted, pin(chain[0].publicKey.encoded))
        }
    }.getOrNull()
}
