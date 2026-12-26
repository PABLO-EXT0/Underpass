package space.vortexmc.underpass

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PauseTest {
    private val link = Link.parse("vless://00000000-0000-0000-0000-000000000000@example.com:443?security=tls#Test")

    private fun rules(options: Options, paused: List<String>) =
        JSONObject(Config.build(link, options, null, paused = paused)).getJSONObject("route").getJSONArray("rules")
            .let { r -> (0 until r.length()).map { r.getJSONObject(it) } }

    @Test fun onlyTheRealBoxcarGoesAround() {
        val real = Boxcar.around(setOf("a.b")) { app, sha -> app == Boxcar.APP && sha.size == 32 }
        assertEquals(setOf("a.b", Boxcar.APP), real)
        val both = Boxcar.around(emptySet()) { _, sha -> sha.size == 32 }
        assertEquals(setOf(Boxcar.APP, Boxcar.BACKSEAT), both)
        assertEquals(setOf("a.b"), Boxcar.around(setOf("a.b")) { _, _ -> false })
    }

    @Test fun pausedAppsAreRejectedAfterTheHomeNetwork() {
        val rules = rules(Options(), listOf("a.b", "c.d"))
        val reject = rules.last()
        assertEquals("reject", reject.getString("action"))
        assertEquals("""["a.b","c.d"]""", reject.getJSONArray("package_name").toString())
        assertTrue(rules[rules.size - 2].getBoolean("ip_is_private"))
        assertEquals("hijack-dns", rules[1].getString("action"))
    }

    @Test fun noPauseNoRule() {
        assertFalse(rules(Options(), emptyList()).any { it.has("package_name") })
    }

    @Test fun pausedAlsoWithoutDirectHome() {
        val rules = rules(Options(homeDirect = false), listOf("a.b"))
        assertEquals("reject", rules.last().getString("action"))
        assertEquals("""["a.b"]""", rules.last().getJSONArray("package_name").toString())
        // The home network stays reachable for the paused apps only.
        val home = rules[rules.size - 2]
        assertEquals("direct", home.getString("outbound"))
        assertTrue(home.getBoolean("ip_is_private"))
        assertEquals("""["a.b"]""", home.getJSONArray("package_name").toString())
        assertFalse(rules.any { it.has("ip_is_private") && !it.has("package_name") })
    }

    @Test fun onlyLastgigWithItsCertificate() {
        val right = { app: String, sha: ByteArray ->
            app == Pausing.LASTGIG && sha.joinToString("") { "%02x".format(it) } == Pausing.CERTIFICATE
        }
        assertTrue(Pausing.allowed(listOf(Pausing.LASTGIG), right))
        assertFalse(Pausing.allowed(listOf(Pausing.LASTGIG)) { _, _ -> false })
        assertFalse(Pausing.allowed(listOf("com.lastgig.app.fake"), right))
        assertFalse(Pausing.allowed(emptyList(), right))
    }

    @Test fun onlyGrabbitWithItsCertificateMayAsk() {
        val right = { app: String, sha: ByteArray ->
            app == Grabbit.APP && sha.joinToString("") { "%02x".format(it) } == Grabbit.CERTIFICATE
        }
        assertTrue(Grabbit.allowed(listOf(Grabbit.APP), right))
        assertFalse(Grabbit.allowed(listOf(Grabbit.APP)) { _, _ -> false })
        assertFalse(Grabbit.allowed(listOf(Pausing.LASTGIG), right))
        assertFalse(Grabbit.allowed(emptyList(), right))
    }

    private val uids = mapOf(
        "me" to 10001, Pausing.LASTGIG to 10002, "video" to 10003, "twin" to 10003,
        "game" to 10004, "system" to 1000, "systemOfSecondUser" to 1001000,
    )

    @Test fun neverItselfLastgigOrTheSystem() {
        val asked = listOf("me", Pausing.LASTGIG, "system", "systemOfSecondUser", "gone", "video", "video", "game")
        assertEquals(listOf("video", "game"), Pausing.blockable(asked, "me") { uids[it] })
    }

    @Test fun pausedAppsDoNotSkipTheTunnel() {
        val left = Pausing.skipped(setOf("video", "twin", "game", "gone"), listOf("video")) { uids[it] }
        assertEquals(setOf("game", "gone"), left)
    }
}
