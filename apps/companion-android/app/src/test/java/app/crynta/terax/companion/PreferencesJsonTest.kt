package app.crynta.terax.companion

import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PreferencesJsonTest {
    @Test
    fun lookRoundTrips() {
        val look = DesktopLook(
            name = "Mac Studio",
            color = "#3b82f6",
            icon = "initials",
            initials = "HL",
            order = 2,
            rememberState = false,
            notify = true,
        )
        assertEquals(look, DesktopLook.fromJson(JSONObject(look.toJson().toString())))
    }

    @Test
    fun lookDefaultsSurviveARoundTrip() {
        assertEquals(DesktopLook(), DesktopLook.fromJson(JSONObject(DesktopLook().toJson().toString())))
        assertEquals(DesktopLook(), DesktopLook.fromJson(null))
    }

    @Test
    fun lookSanitizesWhatThePageSends() {
        val look = DesktopLook.fromJson(
            JSONObject()
                .put("name", "   ")
                .put("color", "red; background: url(x)")
                .put("icon", "rocket")
                .put("initials", "a-b!cd"),
        )
        assertNull(look.name)
        assertNull(look.color)
        assertEquals(DesktopLook.DEFAULT_ICON, look.icon)
        assertEquals("ABC", look.initials)
        assertTrue(look.rememberState)
        assertFalse(look.notify)
    }

    @Test
    fun initialsIconNeedsInitials() {
        val look = DesktopLook.fromJson(JSONObject().put("icon", "initials"))
        assertEquals(DesktopLook.DEFAULT_ICON, look.icon)
    }

    @Test
    fun colorsAreNormalisedAndPaletteFillsTheGaps() {
        assertEquals("#abcdef", DesktopLook.sanitizeColor(" #ABCDEF "))
        assertNull(DesktopLook.sanitizeColor("#abc"))
        assertEquals(DesktopLook.PALETTE[0], DesktopLook().colorOr(0))
        assertEquals(DesktopLook.PALETTE[1], DesktopLook().colorOr(DesktopLook.PALETTE.size + 1))
        assertEquals("#123456", DesktopLook(color = "#123456").colorOr(5))
    }

    @Test
    fun paletteMatchesTeraxTabColours() {
        assertEquals(
            listOf("#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#a855f7", "#ec4899"),
            DesktopLook.PALETTE,
        )
    }

    @Test
    fun appearanceRoundTrips() {
        val appearance = Appearance(
            mode = Appearance.MODE_LIGHT,
            followDesktop = false,
            theme = "nord-light",
            accent = "#22c55e",
            uiFont = "Manrope",
            monoFont = "Fira Code",
            textScale = 1.15,
        )
        assertEquals(appearance, Appearance.fromJson(JSONObject(appearance.toJson().toString())))
    }

    @Test
    fun appearanceJsonHasTheContractFields() {
        val json = Appearance().toJson()
        for (key in listOf("mode", "followDesktop", "theme", "accent", "uiFont", "monoFont", "textScale")) {
            assertTrue("missing $key", json.has(key))
        }
        assertTrue(json.isNull("accent"))
    }

    @Test
    fun appearanceRejectsUnknownValues() {
        val appearance = Appearance.fromJson(
            JSONObject()
                .put("mode", "sepia")
                .put("theme", "not-a-theme")
                .put("accent", "blue")
                .put("uiFont", "Comic Sans")
                .put("monoFont", "Courier")
                .put("textScale", 9.0),
        )
        assertEquals(Appearance.MODE_SYSTEM, appearance.mode)
        assertEquals(Appearance.DEFAULT_THEME, appearance.theme)
        assertNull(appearance.accent)
        assertEquals(Appearance.UI_FONTS[0], appearance.uiFont)
        assertEquals(Appearance.MONO_FONTS[0], appearance.monoFont)
        assertEquals(Appearance.MAX_SCALE, appearance.textScale, 1e-9)
    }

    @Test
    fun textScaleSnapsToFivePercentSteps() {
        assertEquals(1.05, Appearance.clampScale(1.04), 1e-9)
        assertEquals(Appearance.MIN_SCALE, Appearance.clampScale(0.1), 1e-9)
        assertEquals(1.0, Appearance.clampScale(Double.NaN), 1e-9)
    }

    @Test
    fun knowsTheTwentyNineTeraxThemes() {
        assertEquals(29, Appearance.THEMES.size)
        assertEquals(29, Appearance.THEMES.toSet().size)
    }

    @Test
    fun backoffDoublesUpToAMinute() {
        assertEquals(2_000L, ForwardPool.backoffMs(1))
        assertEquals(4_000L, ForwardPool.backoffMs(2))
        assertEquals(32_000L, ForwardPool.backoffMs(5))
        assertEquals(60_000L, ForwardPool.backoffMs(6))
        assertEquals(60_000L, ForwardPool.backoffMs(40))
    }
}
