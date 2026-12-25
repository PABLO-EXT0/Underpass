package space.vortexmc.underpass

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test

class UpdatesTest {
    private fun feed(url: String) = """{"version":"0.2.0","versionCode":2,"platforms":{"android-aarch64":{"url":"$url","sha256":"${"a".repeat(64)}"}}}"""
    private val good = "https://github.com/PABLO-EXT0/underpass/releases/download/v0.2.0/Underpass-0.2.0-android.apk"

    @Test fun takesOnlyItsOwnReleases() {
        assertEquals(2L, Updates.parse(feed(good)).code)
        for (bad in listOf("https://example.com/a.apk", good.replace("v0.2.0/", "../../x/"), good.replace("https", "http")))
            assertThrows(IllegalArgumentException::class.java) { Updates.parse(feed(bad)) }
    }

    @Test fun refusesAnotherKeyOrAnOlderOne() {
        val u = Updates.parse(feed(good))
        val now = Apk("a", 1, setOf("k"))
        assertNull(Updates.refusal(u, Apk("a", 2, setOf("k")), now))
        assertNotNull(Updates.refusal(u, Apk("a", 2, setOf("other")), now))
        assertNotNull(Updates.refusal(u, Apk("b", 2, setOf("k")), now))
        assertNotNull(Updates.refusal(u, Apk("a", 2, setOf("k")), Apk("a", 2, setOf("k"))))
    }
}
