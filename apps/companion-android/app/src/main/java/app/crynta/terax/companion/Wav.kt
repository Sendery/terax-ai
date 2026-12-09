package app.crynta.terax.companion

import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.abs
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/** Mono samples in [-1, 1] at [sampleRate]. */
class Pcm(val samples: FloatArray, val sampleRate: Int) {
    val durationMs: Long get() = if (sampleRate <= 0) 0 else samples.size * 1000L / sampleRate
}

/**
 * The WAV the speech engines read and write: PCM (8, 16, 24 or 32-bit integer, or 32-bit
 * float), any channel count on the way in (mixed down to mono), 16-bit mono on the way out.
 * Pure, so the parsing is tested on the JVM.
 */
object Wav {
    fun decode(bytes: ByteArray): Pcm {
        val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
        if (bytes.size < 12 || tag(bytes, 0) != "RIFF" || tag(bytes, 8) != "WAVE") throw IOException("Not a WAV file")
        var at = 12
        var format = 0
        var channels = 0
        var rate = 0
        var bits = 0
        while (at + 8 <= bytes.size) {
            val id = tag(bytes, at)
            val size = buffer.getInt(at + 4).toLong() and 0xffffffffL
            val body = at + 8
            if (id == "fmt " && body + 16 <= bytes.size) {
                format = buffer.getShort(body).toInt() and 0xffff
                channels = buffer.getShort(body + 2).toInt() and 0xffff
                rate = buffer.getInt(body + 4)
                bits = buffer.getShort(body + 14).toInt() and 0xffff
                if (format == FORMAT_EXTENSIBLE && size >= 26 && body + 26 <= bytes.size) {
                    format = buffer.getShort(body + 24).toInt() and 0xffff
                }
            } else if (id == "data") {
                if (channels <= 0 || rate <= 0) throw IOException("The WAV has no format before its data")
                val end = min(bytes.size.toLong(), body + size).toInt()
                return Pcm(samples(buffer, body, end, format, channels, bits), rate)
            }
            val next = body + size + (size % 2)
            if (next > Int.MAX_VALUE) break
            at = next.toInt()
        }
        throw IOException("The WAV has no audio data")
    }

    private fun samples(buffer: ByteBuffer, start: Int, end: Int, format: Int, channels: Int, bits: Int): FloatArray {
        val width = bits / 8
        if (width <= 0) throw IOException("Unsupported WAV sample size $bits")
        val frame = width * channels
        val frames = (end - start) / frame
        val out = FloatArray(frames)
        for (i in 0 until frames) {
            var sum = 0f
            for (c in 0 until channels) {
                val at = start + i * frame + c * width
                sum += when {
                    format == FORMAT_FLOAT && bits == 32 -> buffer.getFloat(at)
                    format != FORMAT_PCM -> throw IOException("Unsupported WAV format $format")
                    bits == 8 -> ((buffer.get(at).toInt() and 0xff) - 128) / 128f
                    bits == 16 -> buffer.getShort(at) / 32768f
                    bits == 24 -> {
                        val value = (buffer.get(at).toInt() and 0xff) or
                            ((buffer.get(at + 1).toInt() and 0xff) shl 8) or
                            (buffer.get(at + 2).toInt() shl 16)
                        value / 8388608f
                    }
                    bits == 32 -> buffer.getInt(at) / 2147483648f
                    else -> throw IOException("Unsupported WAV sample size $bits")
                }
            }
            out[i] = sum / channels
        }
        return out
    }

    fun encode(pcm: Pcm): ByteArray {
        val data = pcm.samples.size * 2
        val buffer = ByteBuffer.allocate(44 + data).order(ByteOrder.LITTLE_ENDIAN)
        buffer.put("RIFF".toByteArray(Charsets.US_ASCII)).putInt(36 + data)
        buffer.put("WAVE".toByteArray(Charsets.US_ASCII))
        buffer.put("fmt ".toByteArray(Charsets.US_ASCII)).putInt(16)
        buffer.putShort(FORMAT_PCM.toShort()).putShort(1).putInt(pcm.sampleRate).putInt(pcm.sampleRate * 2)
        buffer.putShort(2).putShort(16)
        buffer.put("data".toByteArray(Charsets.US_ASCII)).putInt(data)
        for (value in pcm.samples) {
            val clipped = value.coerceIn(-1f, 1f)
            val scaled = if (clipped < 0) clipped * 32768f else clipped * 32767f
            buffer.putShort(scaled.roundToInt().toShort())
        }
        return buffer.array()
    }

    /** Writes [pcm] as a 16-bit WAV through a temporary file, so a reader never sees half of it. */
    fun write(pcm: Pcm, target: File) {
        val partial = File(target.path + ".part")
        FileOutputStream(partial).use { it.write(encode(pcm)) }
        if (!partial.renameTo(target)) {
            partial.delete()
            throw IOException("Could not write ${target.path}")
        }
    }

    /** Linear resampling; speech engines want 16 kHz and the page already sends that. */
    fun resample(pcm: Pcm, rate: Int): Pcm {
        if (pcm.sampleRate == rate || pcm.samples.isEmpty()) return pcm
        val ratio = pcm.sampleRate.toDouble() / rate
        val length = max(1, (pcm.samples.size / ratio).roundToInt())
        val out = FloatArray(length)
        for (i in 0 until length) {
            val position = i * ratio
            val left = position.toInt().coerceAtMost(pcm.samples.size - 1)
            val right = min(pcm.samples.size - 1, left + 1)
            val t = (position - left).toFloat()
            out[i] = pcm.samples[left] * (1 - t) + pcm.samples[right] * t
        }
        return Pcm(out, rate)
    }

    private fun tag(bytes: ByteArray, at: Int): String = String(bytes, at, 4, Charsets.US_ASCII)

    private const val FORMAT_PCM = 1
    private const val FORMAT_FLOAT = 3
    private const val FORMAT_EXTENSIBLE = 0xfffe
}

/**
 * Cuts a long take into pieces a recognizer with a fixed window (Whisper: 30 s) can take,
 * at the quietest moment near the end of each window, so a cut rarely splits a word.
 */
object AudioChunker {
    /**
     * Sample ranges `[start, end)` covering [samples], each at most [maxMs] long. A cut is
     * placed at the quietest [frameMs] frame within the last [searchMs] of the window.
     */
    fun ranges(samples: FloatArray, sampleRate: Int, maxMs: Long = 28_000, searchMs: Long = 6_000, frameMs: Long = 50): List<IntRange> {
        if (samples.isEmpty() || sampleRate <= 0) return emptyList()
        val window = (maxMs * sampleRate / 1000).toInt().coerceAtLeast(1)
        val search = (searchMs * sampleRate / 1000).toInt().coerceIn(1, window)
        val frame = (frameMs * sampleRate / 1000).toInt().coerceAtLeast(1)
        val out = ArrayList<IntRange>()
        var start = 0
        while (start < samples.size) {
            if (samples.size - start <= window) {
                out.add(start until samples.size)
                break
            }
            val limit = start + window
            var best = limit
            var bestEnergy = Double.MAX_VALUE
            var at = limit - frame
            while (at >= limit - search && at > start) {
                var energy = 0.0
                for (i in at until at + frame) energy += abs(samples[i]).toDouble()
                if (energy < bestEnergy) {
                    bestEnergy = energy
                    best = at + frame / 2
                }
                at -= frame
            }
            out.add(start until best)
            start = best
        }
        return out
    }

    /** Joins transcripts of consecutive pieces with single spaces. */
    fun join(parts: List<String>): String =
        parts.map { it.trim() }.filter { it.isNotEmpty() }.joinToString(" ")
}
