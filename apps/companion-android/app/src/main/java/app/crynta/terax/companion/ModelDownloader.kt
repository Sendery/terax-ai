package app.crynta.terax.companion

import java.io.File
import java.io.FileInputStream
import java.io.FileOutputStream
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.Proxy
import java.net.URL
import java.security.MessageDigest

/**
 * Downloads one model file to disk and proves it is the pinned one: HTTPS only (redirects
 * included), never more bytes than the catalog says, and the SHA-256 of what landed must
 * match before the file takes its final name. A partial file is resumed with a Range request
 * when the server allows it; its bytes are hashed again first, so a resumed file is checked
 * as a whole.
 */
class ModelDownloader(
    private val open: (URL) -> HttpURLConnection = { url -> url.openConnection(Proxy.NO_PROXY) as HttpURLConnection },
) {
    class Cancelled : IOException("Cancelled")

    fun interface Progress {
        /** Bytes of this file on disk so far. */
        fun onBytes(done: Long)
    }

    /**
     * [fetch] with a few retries for a dropped connection or a stalled read: each retry
     * resumes from what is already on disk. A cancel is never retried.
     */
    fun fetchWithRetry(
        file: ModelFile,
        target: File,
        isCancelled: () -> Boolean,
        progress: Progress,
        attempts: Int = 4,
        pause: (Long) -> Unit = { Thread.sleep(it) },
    ) {
        var attempt = 1
        while (true) {
            try {
                fetch(file, target, isCancelled, progress)
                return
            } catch (e: Cancelled) {
                throw e
            } catch (e: IOException) {
                if (attempt >= attempts || isCancelled()) throw e
                pause(RETRY_PAUSE_MS * attempt)
                attempt += 1
            }
        }
    }

    /**
     * Fetches [file] into [target]. [isCancelled] is polled between reads; [progress] gets the
     * running byte count. Throws [Cancelled] or an IOException with a message for the user.
     */
    fun fetch(file: ModelFile, target: File, isCancelled: () -> Boolean, progress: Progress) {
        if (target.isFile && target.length() == file.bytes && sha256(target) == file.sha256) {
            progress.onBytes(file.bytes)
            return
        }
        target.parentFile?.let { if (!it.isDirectory && !it.mkdirs()) throw IOException("Could not create ${it.path}") }
        val partial = File(target.path + ".part")
        if (partial.length() > file.bytes) partial.delete()
        val digest = MessageDigest.getInstance("SHA-256")
        var have = if (partial.isFile) hashInto(partial, digest) else 0L
        if (have == file.bytes) {
            finish(file, partial, target, digest)
            progress.onBytes(have)
            return
        }

        val connection = connect(URL(file.url), have, isCancelled)
        try {
            val status = connection.responseCode
            val append = when {
                status == HTTP_PARTIAL && have > 0 -> {
                    val start = contentRangeStart(connection.getHeaderField("Content-Range"))
                    if (start != have) throw IOException("The server resumed ${file.path} at the wrong place")
                    true
                }
                status == HTTP_OK -> false
                else -> throw IOException("The server answered HTTP $status for ${file.path}")
            }
            if (!append) {
                digest.reset()
                have = 0L
            }
            val length = connection.getHeaderField("Content-Length")?.toLongOrNull()
            if (length != null && have + length != file.bytes) {
                throw IOException("${file.path} is ${have + length} bytes on the server, expected ${file.bytes}")
            }
            progress.onBytes(have)
            connection.inputStream.use { input ->
                FileOutputStream(partial, append).use { output ->
                    copy(input, output, digest, have, file, isCancelled, progress)
                }
            }
        } finally {
            connection.disconnect()
        }
        finish(file, partial, target, digest)
    }

    private fun copy(
        input: InputStream,
        output: FileOutputStream,
        digest: MessageDigest,
        start: Long,
        file: ModelFile,
        isCancelled: () -> Boolean,
        progress: Progress,
    ) {
        val buffer = ByteArray(BUFFER)
        var total = start
        var reported = start
        while (true) {
            if (isCancelled()) throw Cancelled()
            val count = input.read(buffer)
            if (count < 0) break
            total += count
            if (total > file.bytes) throw IOException("${file.path} is larger than expected")
            output.write(buffer, 0, count)
            digest.update(buffer, 0, count)
            if (total - reported >= REPORT_EVERY || total == file.bytes) {
                reported = total
                progress.onBytes(total)
            }
        }
        if (total != file.bytes) throw IOException("${file.path} ended after $total of ${file.bytes} bytes")
    }

    private fun finish(file: ModelFile, partial: File, target: File, digest: MessageDigest) {
        val actual = hex(digest.digest())
        if (actual != file.sha256) {
            partial.delete()
            throw IOException("${file.path} does not match its pinned SHA-256 (got $actual)")
        }
        if (target.exists() && !target.delete()) throw IOException("Could not replace ${target.path}")
        if (!partial.renameTo(target)) throw IOException("Could not move ${file.path} into place")
    }

    /** Follows up to [MAX_REDIRECTS] redirects by hand so every hop is checked to be HTTPS. */
    private fun connect(start: URL, offset: Long, isCancelled: () -> Boolean): HttpURLConnection {
        var url = start
        repeat(MAX_REDIRECTS + 1) {
            if (isCancelled()) throw Cancelled()
            if (url.protocol != "https") throw IOException("Refusing a non-HTTPS download from ${url.host}")
            val connection = open(url)
            connection.instanceFollowRedirects = false
            connection.connectTimeout = CONNECT_TIMEOUT_MS
            connection.readTimeout = READ_TIMEOUT_MS
            connection.useCaches = false
            connection.setRequestProperty("User-Agent", ClientInfo.header)
            if (offset > 0) connection.setRequestProperty("Range", "bytes=$offset-")
            val status = connection.responseCode
            if (status in 300..399) {
                val location = connection.getHeaderField("Location")
                connection.disconnect()
                if (location.isNullOrBlank()) throw IOException("A redirect without a destination from ${url.host}")
                url = URL(url, location)
                return@repeat
            }
            return connection
        }
        throw IOException("Too many redirects for ${start.host}")
    }

    companion object {
        private const val BUFFER = 64 * 1024
        private const val REPORT_EVERY = 256L * 1024
        private const val CONNECT_TIMEOUT_MS = 15_000
        private const val READ_TIMEOUT_MS = 30_000
        private const val MAX_REDIRECTS = 5
        private const val RETRY_PAUSE_MS = 2_000L
        private const val HTTP_OK = 200
        private const val HTTP_PARTIAL = 206

        fun sha256(file: File): String {
            val digest = MessageDigest.getInstance("SHA-256")
            hashInto(file, digest)
            return hex(digest.digest())
        }

        private fun hashInto(file: File, digest: MessageDigest): Long {
            var total = 0L
            FileInputStream(file).use { input ->
                val buffer = ByteArray(BUFFER)
                while (true) {
                    val count = input.read(buffer)
                    if (count < 0) break
                    digest.update(buffer, 0, count)
                    total += count
                }
            }
            return total
        }

        fun hex(bytes: ByteArray): String {
            val out = StringBuilder(bytes.size * 2)
            for (b in bytes) {
                val v = b.toInt() and 0xff
                out.append(HEX[v ushr 4]).append(HEX[v and 0x0f])
            }
            return out.toString()
        }

        private val HEX = "0123456789abcdef".toCharArray()

        /** `bytes 100-999/1000` -> 100; null when the header is missing or malformed. */
        internal fun contentRangeStart(header: String?): Long? {
            val match = Regex("""^bytes\s+(\d+)-\d+/(\d+|\*)$""").find(header?.trim() ?: return null) ?: return null
            return match.groupValues[1].toLongOrNull()
        }
    }
}
