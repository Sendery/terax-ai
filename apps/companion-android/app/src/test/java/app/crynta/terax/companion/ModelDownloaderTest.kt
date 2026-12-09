package app.crynta.terax.companion

import java.io.ByteArrayInputStream
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.HttpURLConnection
import java.net.URL
import java.nio.file.Files
import java.security.MessageDigest
import org.junit.After
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test

/** A scripted server: each URL answers with a status, headers and a body. */
private class FakeServer {
    data class Reply(val status: Int, val headers: Map<String, String> = emptyMap(), val body: ByteArray = ByteArray(0))

    val requests = ArrayList<Pair<String, String?>>()
    val replies = HashMap<String, (String?) -> Reply>()

    fun open(url: URL): HttpURLConnection = object : HttpURLConnection(url) {
        private var range: String? = null
        private val reply by lazy {
            requests.add(url.toString() to range)
            (replies[url.toString()] ?: { Reply(404) })(range)
        }

        override fun setRequestProperty(key: String, value: String) {
            if (key == "Range") range = value
        }

        override fun getResponseCode(): Int = reply.status
        override fun getHeaderField(name: String): String? =
            reply.headers.entries.firstOrNull { it.key.equals(name, true) }?.value
            ?: if (name.equals("Content-Length", true)) reply.body.size.toString() else null
        override fun getInputStream(): InputStream = ByteArrayInputStream(reply.body)
        override fun connect() = Unit
        override fun disconnect() = Unit
        override fun usingProxy(): Boolean = false
    }
}

class ModelDownloaderTest {
    private lateinit var dir: File
    private val server = FakeServer()
    private val downloader = ModelDownloader { server.open(it) }
    private val body = ByteArray(300_000) { (it % 251).toByte() }
    private val url = "https://models.example/m/a.onnx"
    private val file = ModelFile("a.onnx", url, sha(body), body.size.toLong())

    private fun sha(bytes: ByteArray) = ModelDownloader.hex(MessageDigest.getInstance("SHA-256").digest(bytes))

    @Before
    fun setUp() {
        dir = Files.createTempDirectory("models").toFile()
    }

    @After
    fun tearDown() {
        dir.deleteRecursively()
    }

    private fun fetch(model: ModelFile = file, cancelled: () -> Boolean = { false }): List<Long> {
        val seen = ArrayList<Long>()
        downloader.fetch(model, File(dir, model.path), cancelled) { seen.add(it) }
        return seen
    }

    @Test
    fun downloadsVerifiesAndReportsProgress() {
        server.replies[url] = { FakeServer.Reply(200, body = body) }
        val progress = fetch()
        assertArrayEquals(body, File(dir, "a.onnx").readBytes())
        assertFalse(File(dir, "a.onnx.part").exists())
        assertEquals(body.size.toLong(), progress.last())
        // Already there and verified: no second request.
        fetch()
        assertEquals(1, server.requests.size)
    }

    @Test
    fun followsHttpsRedirectsAndRefusesPlainHttp() {
        server.replies[url] = { FakeServer.Reply(302, mapOf("Location" to "https://cdn.example/blob")) }
        server.replies["https://cdn.example/blob"] = { FakeServer.Reply(200, body = body) }
        fetch()
        assertTrue(File(dir, "a.onnx").isFile)

        File(dir, "a.onnx").delete()
        server.replies[url] = { FakeServer.Reply(302, mapOf("Location" to "http://cdn.example/blob")) }
        try {
            fetch()
            fail("plain HTTP was followed")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("non-HTTPS"))
        }
    }

    @Test
    fun aMismatchedHashIsDeletedAndReported() {
        val other = body.copyOf().also { it[10] = 99 }
        server.replies[url] = { FakeServer.Reply(200, body = other) }
        try {
            fetch()
            fail("a wrong file was accepted")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("SHA-256"))
        }
        assertFalse(File(dir, "a.onnx").exists())
        assertFalse(File(dir, "a.onnx.part").exists())
    }

    @Test
    fun resumesAPartialFileWithARange() {
        File(dir, "a.onnx.part").writeBytes(body.copyOfRange(0, 100_000))
        server.replies[url] = { range ->
            assertEquals("bytes=100000-", range)
            FakeServer.Reply(
                206,
                mapOf("Content-Range" to "bytes 100000-299999/300000"),
                body.copyOfRange(100_000, body.size),
            )
        }
        fetch()
        assertArrayEquals(body, File(dir, "a.onnx").readBytes())
    }

    @Test
    fun aServerThatIgnoresTheRangeStartsOver() {
        File(dir, "a.onnx.part").writeBytes(body.copyOfRange(0, 100_000))
        server.replies[url] = { FakeServer.Reply(200, body = body) }
        fetch()
        assertArrayEquals(body, File(dir, "a.onnx").readBytes())
    }

    @Test
    fun refusesAFileOfTheWrongSize() {
        server.replies[url] = { FakeServer.Reply(200, body = body + ByteArray(10)) }
        try {
            fetch()
            fail("an oversized file was accepted")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("expected"))
        }
    }

    @Test
    fun cancelStopsTheDownload() {
        server.replies[url] = { FakeServer.Reply(200, body = body) }
        try {
            fetch(cancelled = { true })
            fail("not cancelled")
        } catch (e: ModelDownloader.Cancelled) {
        }
        assertFalse(File(dir, "a.onnx").exists())
    }

    @Test
    fun answersOtherThanOkAreErrors() {
        try {
            fetch()
            fail("a 404 was accepted")
        } catch (e: IOException) {
            assertTrue(e.message!!.contains("404"))
        }
    }

    @Test
    fun retriesAndResumesAfterADroppedConnection() {
        var calls = 0
        server.replies[url] = { range ->
            calls += 1
            when (calls) {
                1 -> FakeServer.Reply(503)
                2 -> FakeServer.Reply(200, body = body)
                else -> throw AssertionError("asked again with $range")
            }
        }
        val pauses = ArrayList<Long>()
        downloader.fetchWithRetry(file, File(dir, "a.onnx"), { false }, { }, pause = { pauses.add(it) })
        assertArrayEquals(body, File(dir, "a.onnx").readBytes())
        assertEquals(1, pauses.size)
    }

    @Test
    fun givesUpAfterTheLastAttemptAndNeverRetriesACancel() {
        val pauses = ArrayList<Long>()
        try {
            downloader.fetchWithRetry(file, File(dir, "a.onnx"), { false }, { }, attempts = 3, pause = { pauses.add(it) })
            fail("a 404 was accepted")
        } catch (e: IOException) {
            assertEquals(2, pauses.size)
        }
        try {
            downloader.fetchWithRetry(file, File(dir, "a.onnx"), { true }, { }, pause = { fail("retried a cancel") })
            fail("not cancelled")
        } catch (e: ModelDownloader.Cancelled) {
        }
    }

    @Test
    fun parsesContentRange() {
        assertEquals(100L, ModelDownloader.contentRangeStart("bytes 100-999/1000"))
        assertEquals(0L, ModelDownloader.contentRangeStart("bytes 0-9/*"))
        assertNull(ModelDownloader.contentRangeStart("items 1-2/3"))
        assertNull(ModelDownloader.contentRangeStart(null))
    }
}
