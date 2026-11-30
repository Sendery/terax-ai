package app.crynta.terax.companion

import java.net.URI
import java.net.URISyntaxException
import java.net.URLDecoder

data class PairingPayload(
    val address: String,
    val code: String,
    val desktopName: String,
)

sealed class PairingParseResult {
    data class Ok(val payload: PairingPayload) : PairingParseResult()
    data class Invalid(val reason: String) : PairingParseResult()
}

object PairingPayloadParser {
    private const val SCHEME = "terax"
    private const val HOST = "pair"
    private const val SUPPORTED_VERSION = "1"
    private const val MAX_NAME_LENGTH = 80

    private val ADDRESS_REGEX = Regex("^tc[A-Za-z0-9_-]{32,1024}$")
    private val CODE_REGEX = Regex("^[0-9a-f]{32}$")

    fun isValidAddress(value: String): Boolean = ADDRESS_REGEX.matches(value)

    fun looksLikePairingLink(text: String): Boolean =
        text.trim().startsWith("$SCHEME://$HOST", ignoreCase = true)

    fun parse(text: String): PairingParseResult {
        val uri = try {
            URI(text.trim())
        } catch (e: URISyntaxException) {
            return PairingParseResult.Invalid("This is not a Terax pairing link.")
        }
        if (!SCHEME.equals(uri.scheme, ignoreCase = true) || !HOST.equals(uri.host, ignoreCase = true)) {
            return PairingParseResult.Invalid("This is not a Terax pairing link.")
        }
        val query = parseQuery(uri.rawQuery)
            ?: return PairingParseResult.Invalid("The pairing link is malformed.")
        val version = query["v"]
            ?: return PairingParseResult.Invalid("The pairing link is incomplete.")
        if (version != SUPPORTED_VERSION) {
            return PairingParseResult.Invalid("This pairing link uses a version this app does not support.")
        }
        val address = query["a"].orEmpty()
        if (!isValidAddress(address)) {
            return PairingParseResult.Invalid("The pairing link has an invalid desktop address.")
        }
        val code = query["c"].orEmpty()
        if (!CODE_REGEX.matches(code)) {
            return PairingParseResult.Invalid("The pairing link has an invalid pairing code.")
        }
        val name = query["n"].orEmpty().trim().take(MAX_NAME_LENGTH)
        return PairingParseResult.Ok(PairingPayload(address, code, name))
    }

    private fun parseQuery(rawQuery: String?): Map<String, String>? {
        val result = HashMap<String, String>()
        if (rawQuery == null) return result
        for (part in rawQuery.split('&')) {
            if (part.isEmpty()) continue
            val separator = part.indexOf('=')
            val rawKey = if (separator >= 0) part.substring(0, separator) else part
            val rawValue = if (separator >= 0) part.substring(separator + 1) else ""
            val key = decode(rawKey) ?: return null
            val value = decode(rawValue) ?: return null
            if (!result.containsKey(key)) result[key] = value
        }
        return result
    }

    private fun decode(value: String): String? = try {
        URLDecoder.decode(value, "UTF-8")
    } catch (e: IllegalArgumentException) {
        null
    }
}
