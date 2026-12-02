package app.crynta.terax.companion

import java.io.File
import java.io.IOException
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL

/**
 * Downloads Reader segments (`/api/reader/<doc>/<voice>/<segment>.wav`) through the forward
 * into the cache, so playback reads local files: no headers to carry into the player, gapless
 * hand-over between segments, and a segment that is not generated yet is simply retried.
 */
class SegmentCache(private val root: File) {
    sealed class Result {
        data class Ready(val file: File) : Result()
        /** The desktop has not rendered this segment yet (404). */
        object NotYet : Result()
        object Unauthorized : Result()
        data class Failed(val message: String) : Result()
    }

    fun fileFor(docId: String, voiceKey: String, key: String): File =
        File(File(File(root, docId), voiceKey), "$key.wav")

    fun fetch(port: Int, token: String, docId: String, voiceKey: String, key: String): Result {
        if (!ReaderRequest.isValidId(docId) || !ReaderRequest.isValidId(voiceKey) || !ReaderRequest.isValidId(key)) {
            return Result.Failed("Invalid segment id")
        }
        val target = fileFor(docId, voiceKey, key)
        if (target.isFile && target.length() > 0) return Result.Ready(target)
        val dir = target.parentFile ?: return Result.Failed("No cache directory")
        if (!dir.isDirectory && !dir.mkdirs()) return Result.Failed("Could not create ${dir.path}")
        val url = URL("http://127.0.0.1:$port/api/reader/$docId/$voiceKey/$key.wav")
        val connection = try {
            url.openConnection(Proxy.NO_PROXY) as HttpURLConnection
        } catch (e: IOException) {
            return Result.Failed(e.message ?: "connection failed")
        }
        val partial = File(dir, "$key.wav.part")
        try {
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.useCaches = false
            connection.instanceFollowRedirects = false
            connection.setRequestProperty("Authorization", "Bearer $token")
            connection.setRequestProperty("Accept", "audio/wav")
            when (val status = connection.responseCode) {
                200 -> Unit
                404 -> return Result.NotYet
                401 -> return Result.Unauthorized
                else -> return Result.Failed("HTTP $status")
            }
            var total = 0L
            connection.inputStream.use { input ->
                partial.outputStream().use { output ->
                    val buffer = ByteArray(BUFFER)
                    while (true) {
                        val count = input.read(buffer)
                        if (count < 0) break
                        total += count
                        if (total > MAX_BYTES) throw IOException("Segment too large")
                        output.write(buffer, 0, count)
                    }
                }
            }
            if (total == 0L || !partial.renameTo(target)) {
                partial.delete()
                return Result.Failed("Empty or unwritable segment")
            }
            return Result.Ready(target)
        } catch (e: IOException) {
            partial.delete()
            return Result.Failed(e.message ?: e.javaClass.simpleName)
        } finally {
            connection.disconnect()
        }
    }

    /** Drops every cached document except [keepDocId]. */
    fun trim(keepDocId: String?) {
        root.listFiles()?.forEach { dir ->
            if (dir.name != keepDocId) dir.deleteRecursively()
        }
    }

    private companion object {
        const val CONNECT_TIMEOUT_MS = 3_000
        const val READ_TIMEOUT_MS = 20_000
        const val BUFFER = 16 * 1024
        const val MAX_BYTES = 64L * 1024 * 1024
    }
}
