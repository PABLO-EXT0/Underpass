package space.vortexmc.underpass

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Every address and ID here is made up. */
class LinkTest {
    private val id = "00000000-1111-2222-3333-444444444444"

    @Test fun readsPlainTls() {
        val l = Link.parse("vless://$id@vpn.example.com:443?type=tcp&security=tls&fp=ios&sni=www.example.org&alpn=h2%2Chttp%2F1.1&encryption=none#My%20test 🚀")
        assertEquals("My test 🚀", l.name)
        assertEquals("www.example.org", l.sni)
        assertEquals(listOf("h2", "http/1.1"), l.alpn)
        assertEquals("ios", l.fingerprint)
        assertFalse(l.insecure)
        assertFalse(l.toString().contains("example"))
    }

    @Test fun readsRealityAndWebSocket() {
        val r = Link.parse("vless://$id@192.0.2.1:443?security=reality&pbk=abc&sid=01&flow=xtls-rprx-vision")
        assertEquals("chrome", r.fingerprint)
        assertEquals("xtls-rprx-vision", r.flow)
        val w = Link.parse("vless://$id@192.0.2.1:80?type=ws&path=%2Fa%2Bb&host=example.net")
        assertEquals("/a+b", w.path)
        assertEquals("none", w.security)
    }

    @Test fun refusesWhatItCannotDo() {
        for (bad in listOf("trojan://x@a:1", "vless://nope@a.example:1", "vless://$id@a.example", "vless://$id@a.example:1?type=xhttp",
            "vless://$id@a.example:1?security=reality", "vless://$id@a.example:1?encryption=mlkem768x25519plus.x")) {
            assertThrows(bad, IllegalArgumentException::class.java) { Link.parse(bad) }
        }
    }

    @Test fun configSendsEverythingToTheServer() {
        val l = Link.parse("vless://$id@vpn.example.com:443?security=tls&fp=ios")
        val c = JSONObject(Config.build(l, Options(), "/x/adblock.srs"))
        assertEquals("proxy", c.getJSONObject("route").getString("final"))
        assertEquals("ipv4_only", c.getJSONObject("dns").getString("strategy"))
        assertEquals("tun", c.getJSONArray("inbounds").getJSONObject(0).getString("type"))
        assertEquals(1, c.getJSONArray("inbounds").getJSONObject(0).getJSONArray("address").length())
        assertFalse(Config.build(l, Options(blockAds = false), "/x").contains("adblock"))
    }

    @Test fun switchingBlockingOffAlsoStopsAdGuardsDnsBlocking() {
        val l = Link.parse("vless://$id@vpn.example.com:443?security=tls")
        val on = Config.build(l, Options(dns = "94.140.14.14"), "/x/adblock.srs")
        val off = Config.build(l, Options(blockAds = false, dns = "94.140.14.14"), "/x/adblock.srs")
        assertTrue("\"94.140.14.14\"" in on && "adblock" in on)
        assertTrue("\"94.140.14.140\"" in off && "adblock" !in off && "\"94.140.14.14\"" !in off)
    }

    /** Writes the settings that tools/proxy-test.py fills in, so it tests what the app builds. */
    @Test fun writesTheProxyTemplate() {
        val l = Link.parse("vless://$id@vpn.example.com:443?security=tls&fp=ios&sni=sni.example.org&alpn=h2")
        val out = File(System.getProperty("template") ?: return)
        out.parentFile.mkdirs()
        out.writeText(JSONObject(Config.build(l, Options(), "ADBLOCK", 2080)).toString(1))
        assertTrue(out.length() > 0)
    }
}

class CertTest {
    private val link = "vless://00000000-1111-2222-3333-444444444444@192.0.2.1:443?security=tls"

    @Test fun pinIsWrittenOnlyWhenTheOwnerTrustedOne() {
        val l = Link.parse(link)
        assertTrue(Cert.applies(l))
        assertFalse(Config.build(l, Options(), null).contains("certificate_public_key_sha256"))
        val pin = Cert.pin("key".toByteArray())
        val tls = JSONObject(Config.build(l, Options(), null, pin = pin)).getJSONArray("outbounds").getJSONObject(0).getJSONObject("tls")
        assertEquals(pin, tls.getJSONArray("certificate_public_key_sha256").getString(0))
        assertFalse(tls.has("insecure"))
        assertFalse(Cert.applies(Link.parse("$link&allowInsecure=1")))
    }
}
