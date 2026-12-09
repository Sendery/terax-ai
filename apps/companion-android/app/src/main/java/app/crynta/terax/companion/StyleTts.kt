package app.crynta.terax.companion

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.Closeable
import java.io.File
import java.io.IOException
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.nio.LongBuffer
import java.util.zip.ZipFile
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt

/**
 * A voice pack: one 256-float style vector per input length (a Kokoro `voices/<name>.bin`, raw
 * little-endian float32 `[510, 1, 256]`, or one array of a Kitten `voices_*.npz`).
 */
class VoicePack(private val rows: FloatArray) {
    val count: Int get() = rows.size / DIM

    /** The style row for [index] input symbols, clamped to the rows the pack has. */
    fun row(index: Int): FloatArray {
        val r = index.coerceIn(0, count - 1)
        return rows.copyOfRange(r * DIM, (r + 1) * DIM)
    }

    companion object {
        const val DIM = 256

        fun load(file: File, voice: String): VoicePack =
            if (file.name.endsWith(".npz")) fromNpz(file, voice) else fromRaw(file.readBytes())

        fun fromRaw(bytes: ByteArray): VoicePack {
            if (bytes.isEmpty() || bytes.size % (DIM * 4) != 0) throw IOException("A voice file of ${bytes.size} bytes")
            val floats = FloatArray(bytes.size / 4)
            ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN).asFloatBuffer().get(floats)
            return VoicePack(floats)
        }

        fun fromNpz(file: File, voice: String): VoicePack = ZipFile(file).use { zip ->
            val entry = zip.getEntry("$voice.npy") ?: throw IOException("No voice $voice in ${file.name}")
            fromNpy(zip.getInputStream(entry).use { it.readBytes() })
        }

        /** A little-endian float32 `.npy` array in C order, whatever its shape. */
        fun fromNpy(bytes: ByteArray): VoicePack {
            if (bytes.size < 10 || bytes[0] != 0x93.toByte() || String(bytes, 1, 5, Charsets.US_ASCII) != "NUMPY") {
                throw IOException("Not a .npy array")
            }
            val major = bytes[6].toInt()
            val buffer = ByteBuffer.wrap(bytes).order(ByteOrder.LITTLE_ENDIAN)
            val headerLength = if (major == 1) buffer.getShort(8).toInt() and 0xffff else buffer.getInt(8)
            val headerStart = if (major == 1) 10 else 12
            val header = String(bytes, headerStart, headerLength, Charsets.US_ASCII)
            if (!header.contains("'<f4'") || header.contains("'fortran_order': True")) throw IOException("Unsupported .npy: $header")
            val data = headerStart + headerLength
            return fromRaw(bytes.copyOfRange(data, bytes.size))
        }
    }
}

/**
 * A Kokoro-family voice on ONNX Runtime: text to phoneme chunks ([Phonemizer]), each chunk
 * to ids, its style row, then `input_ids, style, speed -> waveform`, joined with short
 * pauses. Kitten TTS 2 appends its end token, and its leading and trailing silence is trimmed
 * with the durations it returns, as its own runtime does. Not thread-safe.
 */
class StyleTtsEngine(private val dir: File, private val engine: ModelEngine.StyleTts, threads: Int) : Closeable {
    private val env = OrtEnvironment.getEnvironment()
    private val options = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(threads)
        setInterOpNumThreads(1)
    }
    private val sessions = HashMap<String, OrtSession>()
    private val packs = HashMap<String, VoicePack>()
    private var lexicon: Lexicon? = null
    private val phonemizer = Phonemizer {
        lexicon ?: Lexicon.load(File(dir, engine.lexicon)).also { lexicon = it }
    }

    val languages: Set<String> get() = engine.voices.keys

    fun synthesize(text: String, language: String, isCancelled: () -> Boolean): Pcm {
        val voice = engine.voices[language] ?: throw IllegalArgumentException("This voice does not read $language")
        val session = sessions.getOrPut(voice.model) { env.createSession(File(dir, voice.model).path, options) }
        val pack = packs.getOrPut(language) { VoicePack.load(File(dir, voice.pack), voice.voice) }
        val kitten = engine.family == StyleTtsFamily.KITTEN
        val chunks = phonemizer.chunks(text, language, if (kitten) KITTEN_MAX_PHONEMES else KOKORO_MAX_PHONEMES)
        val gap = FloatArray(SAMPLE_RATE * GAP_MS / 1000)
        val pieces = ArrayList<FloatArray>()
        for ((index, chunk) in chunks.withIndex()) {
            if (isCancelled()) break
            val ids = KokoroVocab.ids(chunk)
            if (ids.isEmpty()) continue
            val tokens = if (kitten) longArrayOf(0) + ids + longArrayOf(KITTEN_END, 0) else longArrayOf(0) + ids + longArrayOf(0)
            val style = pack.row(if (kitten) tokens.size - 1 else ids.size)
            val audio = run(session, tokens, style, keepStart = index == 0, trim = kitten)
            if (pieces.isNotEmpty()) pieces.add(gap)
            pieces.add(audio)
        }
        val total = pieces.sumOf { it.size }
        val out = FloatArray(total)
        var at = 0
        for (p in pieces) {
            p.copyInto(out, at)
            at += p.size
        }
        return Pcm(out, SAMPLE_RATE)
    }

    private fun run(session: OrtSession, tokens: LongArray, style: FloatArray, keepStart: Boolean, trim: Boolean): FloatArray {
        val inputs = mapOf(
            "input_ids" to OnnxTensor.createTensor(env, LongBuffer.wrap(tokens), longArrayOf(1, tokens.size.toLong())),
            "style" to OnnxTensor.createTensor(env, FloatBuffer.wrap(style), longArrayOf(1, VoicePack.DIM.toLong())),
            "speed" to OnnxTensor.createTensor(env, FloatBuffer.wrap(floatArrayOf(1f)), longArrayOf(1)),
        )
        try {
            session.run(inputs).use { result ->
                val wave = (result.get(0) as OnnxTensor).floatBuffer
                val samples = FloatArray(wave.remaining()).also { wave.get(it) }
                for (i in samples.indices) samples[i] = samples[i].coerceIn(-1f, 1f)
                if (!trim || result.size() < 2) return fade(samples)
                val durations = (result.get(1) as OnnxTensor).longBuffer
                val frames = LongArray(durations.remaining()).also { durations.get(it) }
                return fade(trimmed(samples, frames, keepStart))
            }
        } finally {
            inputs.values.forEach { it.close() }
        }
    }

    override fun close() {
        sessions.values.forEach { it.close() }
        sessions.clear()
        packs.clear()
        lexicon = null
        options.close()
    }

    companion object {
        const val SAMPLE_RATE = 24_000
        private const val GAP_MS = 150
        private const val KITTEN_END = 10L
        /** Kitten's own chunk size (the 90th percentile of its training lines). */
        private const val KITTEN_MAX_PHONEMES = 350
        /** Kokoro takes 510 ids; shorter chunks keep the first audio early. */
        private const val KOKORO_MAX_PHONEMES = 400

        /** Kitten's leading (after the first chunk) and trailing silence, cut by its durations. */
        internal fun trimmed(samples: FloatArray, durations: LongArray, keepStart: Boolean): FloatArray {
            val total = durations.sum()
            if (durations.isEmpty() || total <= 0) return samples
            val perFrame = max(1, (samples.size.toDouble() / total).roundToInt())
            val lead = if (keepStart) 0 else max(0L, durations.first() - 1).toInt() * perFrame
            val trail = max(0L, durations.last() - 1).toInt() * perFrame
            if (lead + trail + perFrame >= samples.size) return samples
            return samples.copyOfRange(lead, samples.size - trail)
        }

        /** About 5 ms in and out, so chunks join without a click. */
        internal fun fade(samples: FloatArray): FloatArray {
            val n = min(120, samples.size / 8)
            for (i in 0 until n) {
                val g = i.toFloat() / n
                samples[i] *= g
                samples[samples.size - 1 - i] *= g
            }
            return samples
        }
    }
}
