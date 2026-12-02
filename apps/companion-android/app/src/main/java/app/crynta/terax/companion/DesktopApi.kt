package app.crynta.terax.companion

import java.io.ByteArrayOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import java.util.concurrent.TimeUnit
import org.json.JSONException
import org.json.JSONObject

sealed class ApiResult<out T> {
    data class Ok<out T>(val value: T) : ApiResult<T>()
    data class HttpError(val status: Int, val code: String?, val message: String) : ApiResult<Nothing>()
    data class Unreachable(val message: String) : ApiResult<Nothing>()
    object Cancelled : ApiResult<Nothing>()
}

data class PairResponse(
    val deviceId: String,
    val token: String,
    val address: String,
    val desktopName: String,
    val protocol: Int,
)

data class HelloResponse(
    val desktopName: String,
    val version: String,
    val protocol: Int,
    /** The desktop's Terax theme id, when the desktop reports it. */
    val theme: String? = null,
)

/** The answer of POST /api/command: `{ok, value}` or `{ok: false, error}`. */
data class CommandReply(val ok: Boolean, val value: Any?, val error: String?) {
    fun valueObject(): JSONObject? = if (ok) value as? JSONObject else null
}

/** What this app tells a desktop about itself (`docs/remote-access.md`). */
object ClientInfo {
    val version: String get() = BuildConfig.VERSION_NAME
    /** `X-Terax-Client`: `companion-android/<version>`. */
    val header: String get() = "companion-android/$version"
}

class DesktopApi(
    private val port: Int,
    private val isCancelled: () -> Boolean,
    private val isTunnelAlive: () -> Boolean,
    private val retryWindowMs: Long = 45_000L,
) {
    @Volatile
    private var active: HttpURLConnection? = null

    fun pair(code: String, deviceName: String, clientKey: String): ApiResult<PairResponse> {
        val body = JSONObject()
            .put("code", code)
            .put("name", deviceName)
            .put("clientKey", clientKey)
            .put("kind", "phone")
            .put("appVersion", ClientInfo.version)
            .toString()
            .toByteArray(Charsets.UTF_8)
        return request("POST", "/api/pair", null, body) { json -> parsePair(json) }
    }

    fun hello(token: String): ApiResult<HelloResponse> =
        request("GET", "/api/hello", token, null) { json ->
            HelloResponse(
                desktopName = stringOf(json, "desktopName"),
                version = stringOf(json, "version"),
                protocol = json.optInt("protocol", 0),
                theme = stringOf(json, "theme").ifEmpty { null },
            )
        }

    fun command(token: String, command: String, payload: JSONObject? = null): ApiResult<CommandReply> {
        val body = JSONObject()
            .put("command", command)
            .put("payload", payload ?: JSONObject())
            .toString()
            .toByteArray(Charsets.UTF_8)
        return request("POST", "/api/command", token, body) { json -> parseCommand(json) }
    }

    fun abort() {
        active?.disconnect()
    }

    private fun <T : Any> request(
        method: String,
        path: String,
        token: String?,
        body: ByteArray?,
        parse: (JSONObject) -> T?,
    ): ApiResult<T> {
        val url = URL("http://$HOST:$port$path")
        val deadline = System.nanoTime() + TimeUnit.MILLISECONDS.toNanos(retryWindowMs)
        while (true) {
            if (isCancelled()) return ApiResult.Cancelled
            if (!isTunnelAlive()) {
                return ApiResult.Unreachable("The tailcat tunnel stopped before the desktop answered.")
            }
            val failure: String = try {
                return send(url, method, token, body, parse)
            } catch (e: IOException) {
                e.message ?: e.javaClass.simpleName
            }
            if (isCancelled()) return ApiResult.Cancelled
            if (System.nanoTime() >= deadline) {
                return ApiResult.Unreachable("The desktop did not answer through the tunnel ($failure).")
            }
            try {
                Thread.sleep(RETRY_INTERVAL_MS)
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
                return ApiResult.Cancelled
            }
        }
    }

    private fun <T : Any> send(
        url: URL,
        method: String,
        token: String?,
        body: ByteArray?,
        parse: (JSONObject) -> T?,
    ): ApiResult<T> {
        val connection = url.openConnection(Proxy.NO_PROXY) as HttpURLConnection
        active = connection
        try {
            connection.requestMethod = method
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.useCaches = false
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Accept", "application/json")
            connection.setRequestProperty("X-Terax-Client", ClientInfo.header)
            if (token != null) {
                connection.setRequestProperty("Authorization", "Bearer $token")
            }
            if (body != null) {
                connection.doOutput = true
                connection.setRequestProperty("Content-Type", "application/json")
                connection.setFixedLengthStreamingMode(body.size)
                connection.outputStream.use { it.write(body) }
            }
            val status = connection.responseCode
            if (status < 100) throw IOException("Invalid HTTP response")
            val success = status in 200..299
            val stream: InputStream? = if (success) connection.inputStream else connection.errorStream
            val text = stream?.use { readBody(it) }.orEmpty()
            if (!success) return parseError(status, text)
            val parsed = try {
                parse(JSONObject(text))
            } catch (e: JSONException) {
                null
            }
            return if (parsed != null) ApiResult.Ok(parsed) else malformed(status)
        } finally {
            active = null
            connection.disconnect()
        }
    }

    private fun readBody(stream: InputStream): String {
        val out = ByteArrayOutputStream()
        val buffer = ByteArray(8192)
        while (out.size() < MAX_BODY_BYTES) {
            val count = stream.read(buffer)
            if (count < 0) break
            out.write(buffer, 0, count)
        }
        return String(out.toByteArray(), Charsets.UTF_8)
    }

    private fun parsePair(json: JSONObject): PairResponse? {
        val deviceId = stringOf(json, "deviceId")
        val token = stringOf(json, "token")
        val address = stringOf(json, "address")
        val tokenIsHeaderSafe = token.isNotEmpty() && token.all { it.code in 0x21..0x7e }
        if (deviceId.isEmpty() || !tokenIsHeaderSafe || !PairingPayloadParser.isValidAddress(address)) {
            return null
        }
        return PairResponse(
            deviceId = deviceId,
            token = token,
            address = address,
            desktopName = stringOf(json, "desktopName").trim().take(MAX_NAME_LENGTH),
            protocol = json.optInt("protocol", 0),
        )
    }

    private fun parseCommand(json: JSONObject): CommandReply {
        if (json.optBoolean("ok", false)) return CommandReply(true, json.opt("value"), null)
        val error = json.opt("error")
        val message = when (error) {
            is JSONObject -> stringOf(error, "message")
            is String -> error
            else -> ""
        }.trim().take(MAX_MESSAGE_LENGTH)
        return CommandReply(false, null, message.ifEmpty { "The desktop refused the command." })
    }

    private fun parseError(status: Int, text: String): ApiResult.HttpError {
        var code: String? = null
        var message = ""
        try {
            val error = JSONObject(text).optJSONObject("error")
            if (error != null) {
                code = stringOf(error, "code").ifEmpty { null }
                message = stringOf(error, "message").trim().take(MAX_MESSAGE_LENGTH)
            }
        } catch (e: JSONException) {
        }
        if (message.isEmpty()) message = "The desktop answered with HTTP $status."
        return ApiResult.HttpError(status, code, message)
    }

    private fun malformed(status: Int): ApiResult.HttpError =
        ApiResult.HttpError(status, null, "The desktop sent a response this app does not understand.")

    private fun stringOf(json: JSONObject, key: String): String =
        if (json.isNull(key)) "" else json.optString(key, "")

    private companion object {
        const val HOST = "127.0.0.1"
        const val CONNECT_TIMEOUT_MS = 3_000
        const val READ_TIMEOUT_MS = 20_000
        const val RETRY_INTERVAL_MS = 1_000L
        const val MAX_BODY_BYTES = 1_048_576
        const val MAX_NAME_LENGTH = 80
        const val MAX_MESSAGE_LENGTH = 300
    }
}
