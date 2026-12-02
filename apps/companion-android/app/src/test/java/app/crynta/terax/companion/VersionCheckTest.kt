package app.crynta.terax.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class VersionCheckTest {
    @Test
    fun comparesDevBuildsByTheirNumber() {
        assertTrue(VersionCheck.compare("0.9.0-dev.33", "0.9.0-dev.40") < 0)
        assertTrue(VersionCheck.compare("0.9.0-dev.40", "0.9.0-dev.9") > 0)
        assertEquals(0, VersionCheck.compare("v0.9.0-dev.33", "0.9.0-dev.33"))
    }

    @Test
    fun aStableReleaseFollowsItsPreReleases() {
        assertTrue(VersionCheck.compare("0.9.0", "0.9.0-dev.99") > 0)
        assertTrue(VersionCheck.compare("0.9.1-dev.1", "0.9.0") > 0)
        assertTrue(VersionCheck.compare("1.0.0", "0.10.0") > 0)
    }

    @Test
    fun anOlderCompanionWithTheSameProtocolIsOfferedAnUpdate() {
        assertEquals(
            VersionCheck.CompanionOlder(required = false),
            VersionCheck.check("0.9.0-dev.32", "0.9.0-dev.33", 1),
        )
        assertEquals(
            VersionCheck.DesktopOlder(required = false),
            VersionCheck.check("0.9.0-dev.33", "0.9.0-dev.32", 1),
        )
        assertEquals(VersionCheck.Same, VersionCheck.check("0.9.0-dev.33", "0.9.0-dev.33", 1))
    }

    @Test
    fun aDifferentProtocolRequiresTheOlderSideToUpdate() {
        assertEquals(
            VersionCheck.CompanionOlder(required = true),
            VersionCheck.check("0.9.0-dev.33", "1.0.0", 2, companionProtocol = 1),
        )
        assertEquals(
            VersionCheck.DesktopOlder(required = true),
            VersionCheck.check("1.0.0", "0.9.0-dev.33", 1, companionProtocol = 2),
        )
    }

    @Test
    fun missingOrMalformedVersionsSayNothing() {
        assertEquals(VersionCheck.Unknown, VersionCheck.check("0.9.0", "", 1))
        assertEquals(VersionCheck.Unknown, VersionCheck.check("0.9.0", "<b>1</b>", 1))
        assertEquals(VersionCheck.Unknown, VersionCheck.check(null, "0.9.0", null))
        assertEquals(
            VersionCheck.CompanionOlder(required = false),
            VersionCheck.check("0.9.0", "0.9.1", 0),
        )
        assertTrue(VersionCheck.isVersion("0.9.0-dev.33"))
        assertFalse(VersionCheck.isVersion("dev"))
    }

    @Test
    fun theApkComesFromTheDesktopRelease() {
        assertEquals(
            "https://github.com/Sendery/terax-ai/releases/download/v0.9.0-dev.33/Pi-Terax-Companion_0.9.0-dev.33.apk",
            VersionCheck.companionApkUrl("v0.9.0-dev.33"),
        )
    }

    @Test
    fun theCardOffersTheApkOfTheDesktopVersion() {
        val stats = DesktopStats(version = "0.9.0-dev.33", protocol = 1)
        val companion = updateJson("0.9.0-dev.32", stats)!!
        assertEquals("companion", companion.getString("side"))
        assertFalse(companion.getBoolean("required"))
        assertEquals(VersionCheck.companionApkUrl("0.9.0-dev.33"), companion.getString("url"))

        val desktop = updateJson("0.9.0-dev.40", stats)!!
        assertEquals("desktop", desktop.getString("side"))
        assertFalse(desktop.has("url"))

        assertNull(updateJson("0.9.0-dev.33", stats))
        assertTrue(updateJson("0.9.0-dev.33", stats.copy(protocol = 2))!!.getBoolean("required"))
        assertEquals(2, DesktopStats.fromJson(stats.copy(protocol = 2).toJson())!!.protocol)
    }
}
