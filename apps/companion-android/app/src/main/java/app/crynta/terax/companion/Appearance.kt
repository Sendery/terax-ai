package app.crynta.terax.companion

import org.json.JSONObject
import kotlin.math.roundToInt

/**
 * The app's appearance, shared by the home page and, through `TeraxCompanion.appearance()`,
 * every desktop page. The JSON shape is the contract in docs/remote-companion-ui.md.
 */
data class Appearance(
    val mode: String = MODE_SYSTEM,
    val followDesktop: Boolean = true,
    val theme: String = DEFAULT_THEME,
    val accent: String? = null,
    val uiFont: String = UI_FONTS[0],
    val monoFont: String = MONO_FONTS[0],
    val textScale: Double = 1.0,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("mode", mode)
        .put("followDesktop", followDesktop)
        .put("theme", theme)
        .put("accent", accent ?: JSONObject.NULL)
        .put("uiFont", uiFont)
        .put("monoFont", monoFont)
        .put("textScale", textScale)

    companion object {
        const val MODE_DARK = "dark"
        const val MODE_LIGHT = "light"
        const val MODE_SYSTEM = "system"
        const val DEFAULT_THEME = "tokyo-night"
        const val MIN_SCALE = 0.8
        const val MAX_SCALE = 1.4

        val MODES = listOf(MODE_DARK, MODE_LIGHT, MODE_SYSTEM)

        /** Terax's theme ids, dark ones first, then the light variants. */
        val THEMES = listOf(
            "tokyo-night", "terax-default", "claude", "catppuccin", "dracula", "kanagawa",
            "kanagawa-dragon", "rose-pine", "nord", "gruvbox", "everforest", "solarized", "tide",
            "sage", "caffeine", "xcode", "terax-default-light", "claude-light", "catppuccin-light",
            "rose-pine-light", "nord-light", "gruvbox-light", "solarized-light", "xcode-light",
            "everforest-light", "kanagawa-light", "tide-light", "sage-light", "caffeine-light",
        )

        val UI_FONTS = listOf("Inter", "IBM Plex Sans", "Space Grotesk", "DM Sans", "Manrope", "Source Sans 3")
        val MONO_FONTS = listOf(
            "JetBrains Mono", "IBM Plex Mono", "Fira Code", "Source Code Pro", "Roboto Mono", "Ubuntu Mono",
        )

        /** Rounds to 5 % steps inside the supported range. */
        fun clampScale(value: Double): Double {
            if (value.isNaN()) return 1.0
            val bounded = value.coerceIn(MIN_SCALE, MAX_SCALE)
            return (bounded * 20).roundToInt() / 20.0
        }

        fun fromJson(json: JSONObject?): Appearance {
            if (json == null) return Appearance()
            val defaults = Appearance()
            val mode = json.optStringOrNull("mode")?.takeIf { it in MODES } ?: defaults.mode
            val theme = json.optStringOrNull("theme")?.takeIf { it in THEMES } ?: defaults.theme
            val uiFont = json.optStringOrNull("uiFont")?.takeIf { it in UI_FONTS } ?: defaults.uiFont
            val monoFont = json.optStringOrNull("monoFont")?.takeIf { it in MONO_FONTS } ?: defaults.monoFont
            return Appearance(
                mode = mode,
                followDesktop = json.optBoolean("followDesktop", defaults.followDesktop),
                theme = theme,
                accent = DesktopLook.sanitizeColor(json.optStringOrNull("accent")),
                uiFont = uiFont,
                monoFont = monoFont,
                textScale = clampScale(json.optDouble("textScale", 1.0)),
            )
        }
    }
}
