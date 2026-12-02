package app.crynta.terax.companion

import org.json.JSONObject

/**
 * How the user customised one connection card. `name` and `color` fall back to the paired
 * name and a palette colour; `icon` is one of [ICONS], and "initials" shows [initials].
 */
data class DesktopLook(
    val name: String? = null,
    val color: String? = null,
    val icon: String = DEFAULT_ICON,
    val initials: String? = null,
    val order: Int = -1,
    val rememberState: Boolean = true,
    val notify: Boolean = false,
) {
    fun toJson(): JSONObject = JSONObject()
        .put("name", name ?: JSONObject.NULL)
        .put("color", color ?: JSONObject.NULL)
        .put("icon", icon)
        .put("initials", initials ?: JSONObject.NULL)
        .put("order", order)
        .put("rememberState", rememberState)
        .put("notify", notify)

    /** The colour to draw: the chosen one, or a palette colour picked from the card position. */
    fun colorOr(position: Int): String = color ?: PALETTE[Math.floorMod(position, PALETTE.size)]

    companion object {
        const val DEFAULT_ICON = "monitor"
        const val INITIALS_ICON = "initials"
        private const val MAX_NAME = 80
        private const val MAX_INITIALS = 3

        /** Terax's tab colours (TAB_COLOR_CSS), in the order the sheet shows them. */
        val PALETTE = listOf(
            "#ef4444", "#f97316", "#f59e0b", "#22c55e", "#14b8a6",
            "#3b82f6", "#6366f1", "#a855f7", "#ec4899",
        )

        val ICONS = listOf("monitor", "laptop", "server", "linux", "windows", "android", "chip", INITIALS_ICON)

        private val COLOR = Regex("^#[0-9a-fA-F]{6}$")

        fun sanitizeColor(value: String?): String? {
            val trimmed = value?.trim() ?: return null
            return if (COLOR.matches(trimmed)) trimmed.lowercase() else null
        }

        fun sanitizeInitials(value: String?): String? {
            val clean = value.orEmpty().filter { it.isLetterOrDigit() }.take(MAX_INITIALS).uppercase()
            return clean.ifEmpty { null }
        }

        fun fromJson(json: JSONObject?): DesktopLook {
            if (json == null) return DesktopLook()
            val name = json.optStringOrNull("name")?.trim()?.take(MAX_NAME)?.ifEmpty { null }
            val initials = sanitizeInitials(json.optStringOrNull("initials"))
            var icon = json.optStringOrNull("icon") ?: DEFAULT_ICON
            if (icon !in ICONS) icon = DEFAULT_ICON
            if (icon == INITIALS_ICON && initials == null) icon = DEFAULT_ICON
            return DesktopLook(
                name = name,
                color = sanitizeColor(json.optStringOrNull("color")),
                icon = icon,
                initials = initials,
                order = json.optInt("order", -1),
                rememberState = json.optBoolean("rememberState", true),
                notify = json.optBoolean("notify", false),
            )
        }
    }
}
