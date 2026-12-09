package app.crynta.terax.companion

import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class WavTest {
    private fun header(format: Int, channels: Int, rate: Int, bits: Int, data: ByteArray, extensible: Boolean = false): ByteArray {
        val fmtSize = if (extensible) 40 else 16
        val buffer = ByteBuffer.allocate(12 + 8 + fmtSize + 8 + data.size + 8 + 2).order(ByteOrder.LITTLE_ENDIAN)
        buffer.put("RIFF".toByteArray()).putInt(0).put("WAVE".toByteArray())
        // An unknown chunk first: the reader must skip it (odd size, padded).
        buffer.put("LIST".toByteArray()).putInt(1).put(0).put(0)
        buffer.put("fmt ".toByteArray()).putInt(fmtSize)
        buffer.putShort((if (extensible) 0xfffe else format).toShort()).putShort(channels.toShort())
        buffer.putInt(rate).putInt(rate * channels * bits / 8).putShort((channels * bits / 8).toShort()).putShort(bits.toShort())
        if (extensible) {
            buffer.putShort(22).putShort(bits.toShort()).putInt(0).putShort(format.toShort())
            buffer.put(ByteArray(14))
        }
        buffer.put("data".toByteArray()).putInt(data.size).put(data)
        return buffer.array().copyOf(buffer.position())
    }

    @Test
    fun roundTripsSixteenBitMono() {
        val pcm = Pcm(floatArrayOf(0f, 0.5f, -0.5f, 1f, -1f), 16_000)
        val decoded = Wav.decode(Wav.encode(pcm))
        assertEquals(16_000, decoded.sampleRate)
        for (i in pcm.samples.indices) assertEquals(pcm.samples[i], decoded.samples[i], 1e-3f)
    }

    @Test
    fun mixesStereoAndSkipsUnknownChunks() {
        val data = ByteBuffer.allocate(8).order(ByteOrder.LITTLE_ENDIAN)
            .putShort(16384).putShort(0).putShort(-16384).putShort(-16384).array()
        val pcm = Wav.decode(header(1, 2, 48_000, 16, data))
        assertEquals(2, pcm.samples.size)
        assertEquals(0.25f, pcm.samples[0], 1e-4f)
        assertEquals(-0.5f, pcm.samples[1], 1e-4f)
    }

    @Test
    fun readsTwentyFourBitFloatAndExtensible() {
        val pcm24 = Wav.decode(header(1, 1, 16_000, 24, byteArrayOf(0, 0, 0x40, 0, 0, 0xC0.toByte())))
        assertEquals(0.5f, pcm24.samples[0], 1e-4f)
        assertEquals(-0.5f, pcm24.samples[1], 1e-4f)
        val float = ByteBuffer.allocate(4).order(ByteOrder.LITTLE_ENDIAN).putFloat(0.75f).array()
        assertEquals(0.75f, Wav.decode(header(3, 1, 16_000, 32, float)).samples[0], 1e-6f)
        assertEquals(0.75f, Wav.decode(header(3, 1, 16_000, 32, float, extensible = true)).samples[0], 1e-6f)
    }

    @Test(expected = IOException::class)
    fun refusesWhatIsNotAWav() {
        Wav.decode("not a wav at all".toByteArray())
    }

    @Test(expected = IOException::class)
    fun refusesCompressedWav() {
        Wav.decode(header(2, 1, 16_000, 4, byteArrayOf(1, 2, 3, 4)))
    }

    @Test
    fun resamplesToTheEngineRate() {
        val pcm = Pcm(FloatArray(48_000) { 0.1f }, 48_000)
        val out = Wav.resample(pcm, 16_000)
        assertEquals(16_000, out.sampleRate)
        assertEquals(16_000, out.samples.size)
        assertEquals(0.1f, out.samples[8_000], 1e-6f)
        assertTrue(Wav.resample(pcm, 48_000) === pcm)
        assertEquals(1000L, out.durationMs)
    }

    @Test
    fun chunksCoverTheTakeAndCutAtSilence() {
        val rate = 16_000
        val samples = FloatArray(rate * 70) { 0.5f }
        // A silence at 25 s: the first cut lands inside it.
        for (i in rate * 25 until rate * 25 + rate / 5) samples[i] = 0f
        val ranges = AudioChunker.ranges(samples, rate)
        assertEquals(0, ranges.first().first)
        assertEquals(samples.size - 1, ranges.last().last)
        for (i in 1 until ranges.size) assertEquals(ranges[i - 1].last + 1, ranges[i].first)
        for (range in ranges) assertTrue(range.last - range.first + 1 <= rate * 28)
        val cut = ranges.first().last + 1
        assertTrue("cut at $cut", cut >= rate * 25 && cut <= rate * 25 + rate / 5)
    }

    @Test
    fun aShortTakeIsOnePiece() {
        assertEquals(listOf(0 until 100), AudioChunker.ranges(FloatArray(100), 16_000))
        assertTrue(AudioChunker.ranges(FloatArray(0), 16_000).isEmpty())
        assertEquals("a b c", AudioChunker.join(listOf(" a", "", "b ", "  ", "c")))
    }

    @Test
    fun encodeClipsOutOfRangeSamples() {
        val bytes = Wav.encode(Pcm(floatArrayOf(2f, -2f), 8_000))
        val decoded = Wav.decode(bytes)
        assertArrayEquals(floatArrayOf(32767f / 32768f, -1f), decoded.samples, 1e-6f)
    }
}
