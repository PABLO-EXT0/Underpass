package space.vortexmc.underpass

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class KeepTest {
    private val yes = { true }
    private val no = { false }

    @Test fun startsAgainOnlyWhatWasLost() {
        assertTrue(Keep.lost(wanted = true, running = false, allowed = yes, server = yes))
        assertFalse(Keep.lost(wanted = true, running = true, allowed = yes, server = yes))
        assertFalse(Keep.lost(wanted = true, running = false, allowed = no, server = yes))
        assertFalse(Keep.lost(wanted = true, running = false, allowed = yes, server = no))
    }

    @Test fun aChosenDisconnectStays() {
        // Nothing else is even asked: another VPN's permission and the saved servers are left alone.
        assertFalse(Keep.lost(wanted = false, running = false, allowed = { error("asked") }, server = { error("read") }))
    }
}
