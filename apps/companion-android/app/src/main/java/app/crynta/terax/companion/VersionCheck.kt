package app.crynta.terax.companion

/**
 * How this app and a paired desktop compare, the same rules as
 * `src/modules/remote/lib/versions.ts`: a different bridge protocol means the older side must
 * update before they work together; a different version with the same protocol only offers one.
 */
sealed class VersionCheck {
    object Unknown : VersionCheck()
    object Same : VersionCheck()
    data class CompanionOlder(val required: Boolean) : VersionCheck()
    data class DesktopOlder(val required: Boolean) : VersionCheck()

    companion object {
        /** The bridge protocol this app speaks (`PROTOCOL` in the desktop's server.rs). */
        const val PROTOCOL = 1

        private val VERSION = Regex("""^v?\d[0-9A-Za-z.+-]{0,39}$""")

        fun isVersion(value: String?): Boolean = value != null && VERSION.matches(value.trim())

        /**
         * >0 when [a] is newer than [b], <0 when older, 0 when equal: major.minor.patch, then a
         * stable release after its pre-releases, which compare by their trailing number
         * (0.9.0-dev.33 before 0.9.0-dev.40 before 0.9.0).
         */
        fun compare(a: String, b: String): Int {
            val x = parse(a)
            val y = parse(b)
            for (i in 0 until 3) {
                if (x.base[i] != y.base[i]) return x.base[i].compareTo(y.base[i])
            }
            return when {
                x.pre == null && y.pre == null -> 0
                x.pre == null -> 1
                y.pre == null -> -1
                else -> (x.pre ?: 0).compareTo(y.pre ?: 0)
            }
        }

        fun check(
            companionVersion: String?,
            desktopVersion: String?,
            desktopProtocol: Int?,
            companionProtocol: Int = PROTOCOL,
        ): VersionCheck {
            if (desktopProtocol != null && desktopProtocol > 0 && desktopProtocol != companionProtocol) {
                return if (companionProtocol < desktopProtocol) {
                    CompanionOlder(required = true)
                } else {
                    DesktopOlder(required = true)
                }
            }
            if (companionVersion == null || desktopVersion == null) return Unknown
            if (!isVersion(companionVersion) || !isVersion(desktopVersion)) return Unknown
            val order = compare(companionVersion, desktopVersion)
            return when {
                order < 0 -> CompanionOlder(required = false)
                order > 0 -> DesktopOlder(required = false)
                else -> Same
            }
        }

        /** The companion APK released together with a desktop version, on the same tag. */
        fun companionApkUrl(version: String): String {
            val clean = version.trim().removePrefix("v")
            return "https://github.com/$REPOSITORY/releases/download/v$clean/Pi-Terax-Companion_$clean.apk"
        }

        /** Where releases, and the companion APK on each of them, are published. */
        const val REPOSITORY = "Sendery/terax-ai"

        private class Parsed(val base: List<Int>, val pre: Int?)

        private fun parse(value: String): Parsed {
            val clean = value.trim().removePrefix("v")
            val core = clean.substringBefore('-')
            val preTag = if (clean.contains('-')) clean.substringAfter('-') else ""
            val base = core.split('.').map { it.toIntOrNull() ?: 0 }
            val pre = if (preTag.isEmpty()) {
                null
            } else {
                Regex("""(\d+)\s*$""").find(preTag)?.groupValues?.get(1)?.toIntOrNull() ?: 0
            }
            return Parsed(listOf(base.getOrElse(0) { 0 }, base.getOrElse(1) { 0 }, base.getOrElse(2) { 0 }), pre)
        }
    }
}
