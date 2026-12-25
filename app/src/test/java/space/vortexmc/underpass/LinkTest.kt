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

    @Test fun readsTheOwnDnsForms() {
        assertEquals(Dns("tls", "abc123.dns.example.com", 853), Dns.parse(" abc123.dns.example.com "))
        assertEquals(Dns("https", "dns.example.com", 443, "/dns-query/abc"), Dns.parse("https://dns.example.com/dns-query/abc"))
        assertEquals("/dns-query", Dns.parse("https://dns.example.com").path)
        assertEquals(Dns("quic", "dns.example.com", 784), Dns.parse("quic://dns.example.com:784"))
        assertEquals(Dns("udp", "192.168.1.2", 53), Dns.parse("192.168.1.2"))
        assertTrue(Dns.parse("192.168.1.2").home)
        assertFalse(Dns.parse("203.0.113.5").home)
        for (bad in listOf("", "dns", "a b.com", "sdns://abc", "https://user@dns.example.com", "tls://dns.example.com/x", "2001:db8::1", "dns.example.com:0")) {
            assertThrows(bad, IllegalArgumentException::class.java) { Dns.parse(bad) }
        }
        assertFalse(Dns.parse("abc123.dns.example.com").toString().contains("abc"))
    }

    @Test fun readsExceptedSites() {
        assertEquals("example.com", Site.parse("https://www.Example.com/page?x=1"))
        assertEquals("example.com", Site.parse("*.example.com"))
        assertEquals("192.0.2.7", Site.parse("192.0.2.7:8080"))
        assertEquals("10.1.0.0/16", Site.parse("10.1.0.0/16"))
        for (bad in listOf("", "localhost", "a b.com", "1.2.3.4/2", "exa\"mple.com")) {
            assertThrows(bad, IllegalArgumentException::class.java) { Site.parse(bad) }
        }
    }

    @Test fun ownDnsAndExceptionsReachTheEngine() {
        val l = Link.parse("vless://$id@vpn.example.com:443?security=tls")
        val o = Options(dns = Config.OWN, own = Dns.parse("abc.dns.example.com"), sites = listOf("example.org", "192.0.2.0/24"))
        val c = JSONObject(Config.build(l, o, "/x/adblock.srs", paused = listOf("a.b")))
        val servers = c.getJSONObject("dns").getJSONArray("servers")
        val remote = servers.getJSONObject(0)
        assertEquals("tls", remote.getString("type"))
        assertEquals("proxy", remote.getString("detour"))
        assertEquals("boot-dns", remote.getString("domain_resolver"))
        assertEquals("proxy", servers.getJSONObject(2).getString("detour"))
        assertEquals("1.1.1.1", servers.getJSONObject(1).getString("server"))
        val rules = c.getJSONObject("route").getJSONArray("rules").let { r -> (0 until r.length()).map { r.getJSONObject(it) } }
        val paused = rules.indexOfFirst { it.has("package_name") }
        // A paused app stays paused for excepted sites too.
        assertTrue(paused in 0 until rules.indexOfFirst { it.has("domain_suffix") })
        assertTrue(rules.any { it.has("ip_cidr") && it.getString("outbound") == "direct" })
        // At home, the server can't reach it.
        val home = JSONObject(Config.build(l, o.copy(own = Dns.parse("192.168.1.2")), null))
        assertFalse(home.getJSONObject("dns").getJSONArray("servers").getJSONObject(0).has("detour"))
        // The check goes through the server, and nowhere else.
        val check = JSONObject(Config.check(o.own!!, l, ""))
        assertEquals("proxy", check.getJSONObject("dns").getJSONArray("servers").getJSONObject(0).getString("detour"))
        assertFalse(check.has("inbounds"))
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
