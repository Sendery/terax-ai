package app.crynta.terax.companion

import java.io.ByteArrayOutputStream
import java.io.File
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.util.zip.ZipEntry
import java.util.zip.ZipOutputStream
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Test

class VoicePackTest {
    private fun floats(rows: Int): FloatArray = FloatArray(rows * VoicePack.DIM) { it.toFloat() }

    private fun raw(values: FloatArray): ByteArray =
        ByteBuffer.allocate(values.size * 4).order(ByteOrder.LITTLE_ENDIAN).apply { asFloatBuffer().put(values) }.array()

    private fun npy(values: FloatArray, rows: Int): ByteArray {
        var header = "{'descr': '<f4', 'fortran_order': False, 'shape': ($rows, ${VoicePack.DIM}), }"
        while ((10 + header.length + 1) % 64 != 0) header += " "
        header += "\n"
        val out = ByteArrayOutputStream()
        out.write(byteArrayOf(0x93.toByte()) + "NUMPY".toByteArray() + byteArrayOf(1, 0))
        out.write(byteArrayOf((header.length and 0xff).toByte(), (header.length shr 8).toByte()))
        out.write(header.toByteArray())
        out.write(raw(values))
        return out.toByteArray()
    }

    @Test
    fun readsKokoroRawPacksByInputLength() {
        val pack = VoicePack.fromRaw(raw(floats(3)))
        assertEquals(3, pack.count)
        assertEquals(256f, pack.row(1)[0])
        assertEquals(512f, pack.row(99)[0])
        assertEquals(0f, pack.row(-1)[0])
    }

    @Test
    fun readsAVoiceOutOfAKittenNpz() {
        val file = File.createTempFile("voices", ".npz")
        try {
            ZipOutputStream(file.outputStream()).use { zip ->
                zip.putNextEntry(ZipEntry("pablo.npy")); zip.write(npy(floats(2), 2)); zip.closeEntry()
                zip.putNextEntry(ZipEntry("sofia.npy")); zip.write(npy(FloatArray(4 * VoicePack.DIM) { 7f }, 4)); zip.closeEntry()
            }
            val sofia = VoicePack.load(file, "sofia")
            assertEquals(4, sofia.count)
            assertArrayEquals(FloatArray(VoicePack.DIM) { 7f }, sofia.row(3), 0f)
        } finally {
            file.delete()
        }
    }

    @Test
    fun trimsKittenSilenceByItsDurations() {
        val samples = FloatArray(100) { 1f }
        assertEquals(90, StyleTtsEngine.trimmed(samples, longArrayOf(4, 2, 2, 2), keepStart = true).size)
        assertEquals(60, StyleTtsEngine.trimmed(samples, longArrayOf(4, 2, 2, 2), keepStart = false).size)
        assertEquals(20, StyleTtsEngine.trimmed(FloatArray(20), longArrayOf(9, 3), keepStart = false).size)
    }
}
