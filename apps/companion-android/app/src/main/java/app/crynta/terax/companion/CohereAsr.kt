package app.crynta.terax.companion

import ai.onnxruntime.OnnxTensor
import ai.onnxruntime.OnnxValue
import ai.onnxruntime.OrtEnvironment
import ai.onnxruntime.OrtSession
import java.io.Closeable
import java.io.File
import java.nio.FloatBuffer
import java.nio.LongBuffer
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.exp
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.sin
import kotlin.math.sqrt
import org.json.JSONObject

/**
 * The log-mel features Cohere Transcribe 2 was trained on (transformers'
 * `CohereAsrFeatureExtractor`): pre-emphasis 0.97, a 512-point STFT of 400-sample Hann
 * windows every 160 samples with zero padding at both ends, the power through 128 Slaney mel
 * filters, `log(x + 2^-24)`, and each mel bin normalized to zero mean and unit variance over
 * the valid frames. The training dither is left out. Pure, so it is tested on the JVM.
 */
object CohereFeatures {
    const val SAMPLE_RATE = 16_000
    const val MELS = 128
    private const val N_FFT = 512
    private const val WINDOW = 400
    private const val HOP = 160
    private const val PREEMPHASIS = 0.97
    private const val LOG_GUARD = 5.960464477539063e-8 // 2^-24
    private const val EPSILON = 1e-5
    private const val BINS = N_FFT / 2 + 1

    /** `[frames * MELS]`, frame-major, as the encoder's `input_features [1, frames, 128]`. */
    fun compute(samples: FloatArray): Pair<FloatArray, Int> {
        val frames = samples.size / HOP + 1
        val valid = samples.size / HOP
        val padded = DoubleArray(samples.size + N_FFT)
        val offset = N_FFT / 2
        for (i in samples.indices) {
            val previous = if (i == 0) 0.0 else samples[i - 1].toDouble()
            padded[offset + i] = if (i == 0) samples[0].toDouble() else samples[i] - PREEMPHASIS * previous
        }
        val out = DoubleArray(frames * MELS)
        val re = DoubleArray(N_FFT)
        val im = DoubleArray(N_FFT)
        val power = DoubleArray(BINS)
        for (t in 0 until frames) {
            val start = t * HOP
            for (i in 0 until N_FFT) {
                re[i] = padded[start + i] * WINDOW_TABLE[i]
                im[i] = 0.0
            }
            Fft.transform(re, im)
            for (k in 0 until BINS) power[k] = re[k] * re[k] + im[k] * im[k]
            for (m in 0 until MELS) {
                val from = FILTER_START[m]
                val weights = FILTERS[m]
                var sum = 0.0
                for (j in weights.indices) sum += weights[j] * power[from + j]
                out[t * MELS + m] = ln(sum + LOG_GUARD)
            }
        }
        val features = FloatArray(frames * MELS)
        if (valid < 2) return features to frames
        for (m in 0 until MELS) {
            var mean = 0.0
            for (t in 0 until valid) mean += out[t * MELS + m]
            mean /= valid
            var variance = 0.0
            for (t in 0 until valid) {
                val d = out[t * MELS + m] - mean
                variance += d * d
            }
            val std = sqrt(variance / (valid - 1))
            for (t in 0 until valid) features[t * MELS + m] = ((out[t * MELS + m] - mean) / (std + EPSILON)).toFloat()
        }
        return features to frames
    }

    /** Slaney's mel scale: linear below 1 kHz, logarithmic above. */
    internal fun hzToMel(hz: Double): Double =
        if (hz >= 1000.0) 15.0 + ln(hz / 1000.0) * 27.0 / ln(6.4) else 3.0 * hz / 200.0

    internal fun melToHz(mel: Double): Double =
        if (mel >= 15.0) 1000.0 * exp(ln(6.4) / 27.0 * (mel - 15.0)) else 200.0 * mel / 3.0

    /** The triangular filters with Slaney's area normalization, as `[MELS][BINS]`. */
    internal fun melFilters(): Array<DoubleArray> {
        val top = hzToMel(SAMPLE_RATE / 2.0)
        val points = DoubleArray(MELS + 2) { melToHz(top * it / (MELS + 1)) }
        return Array(MELS) { m ->
            val lo = points[m]
            val center = points[m + 1]
            val hi = points[m + 2]
            DoubleArray(BINS) { k ->
                val hz = k * (SAMPLE_RATE / 2.0) / (BINS - 1)
                val down = (hz - lo) / (center - lo)
                val up = (hi - hz) / (hi - center)
                max(0.0, min(down, up)) * 2.0 / (hi - lo)
            }
        }
    }

    /** The symmetric Hann window of 400 samples, centered in the 512-point frame. */
    private val WINDOW_TABLE = DoubleArray(N_FFT).also { w ->
        val left = (N_FFT - WINDOW) / 2
        for (n in 0 until WINDOW) w[left + n] = 0.5 - 0.5 * cos(2.0 * PI * n / (WINDOW - 1))
    }

    private val FILTER_START: IntArray
    private val FILTERS: Array<DoubleArray>

    init {
        val full = melFilters()
        FILTER_START = IntArray(MELS)
        FILTERS = Array(MELS) { m ->
            val row = full[m]
            val first = row.indexOfFirst { it > 0.0 }.coerceAtLeast(0)
            val last = row.indexOfLast { it > 0.0 }.coerceAtLeast(first)
            FILTER_START[m] = first
            row.copyOfRange(first, last + 1)
        }
    }
}

/** In-place iterative radix-2 FFT for the 512-point frames above. */
internal object Fft {
    fun transform(re: DoubleArray, im: DoubleArray) {
        val n = re.size
        require(n > 0 && n and (n - 1) == 0) { "FFT size must be a power of two" }
        var j = 0
        for (i in 1 until n) {
            var bit = n shr 1
            while (j and bit != 0) {
                j = j xor bit
                bit = bit shr 1
            }
            j = j or bit
            if (i < j) {
                var t = re[i]; re[i] = re[j]; re[j] = t
                t = im[i]; im[i] = im[j]; im[j] = t
            }
        }
        var len = 2
        while (len <= n) {
            val angle = -2.0 * PI / len
            val wr = cos(angle)
            val wi = sin(angle)
            var i = 0
            while (i < n) {
                var cr = 1.0
                var ci = 0.0
                for (k in 0 until len / 2) {
                    val a = i + k
                    val b = a + len / 2
                    val tr = re[b] * cr - im[b] * ci
                    val ti = re[b] * ci + im[b] * cr
                    re[b] = re[a] - tr
                    im[b] = im[a] - ti
                    re[a] += tr
                    im[a] += ti
                    val next = cr * wr - ci * wi
                    ci = cr * wi + ci * wr
                    cr = next
                }
                i += len
            }
            len = len shl 1
        }
    }
}

/**
 * Cohere's byte-fallback BPE vocabulary from `tokenizer.json`, for the two things dictation
 * needs: the ids of the prompt's pieces and the text of generated ids (`▁` is a space,
 * `<0xNN>` a byte, special tokens are dropped, the leading space goes).
 */
class CohereTokenizer(private val pieces: Array<String?>, private val special: BooleanArray, private val ids: Map<String, Int>) {
    fun id(piece: String): Int = ids[piece] ?: throw IllegalStateException("The tokenizer has no $piece")

    fun has(piece: String): Boolean = piece in ids

    fun decode(tokens: List<Int>): String {
        val bytes = java.io.ByteArrayOutputStream()
        for (token in tokens) {
            if (token < 0 || token >= pieces.size || special[token]) continue
            val piece = pieces[token] ?: continue
            val byte = BYTE.matchEntire(piece)
            if (byte != null) bytes.write(byte.groupValues[1].toInt(16)) else bytes.write(piece.replace('▁', ' ').toByteArray())
        }
        return bytes.toString(Charsets.UTF_8.name()).removePrefix(" ")
    }

    companion object {
        private val BYTE = Regex("<0x([0-9A-Fa-f]{2})>")

        fun parse(json: String): CohereTokenizer {
            val root = JSONObject(json)
            val vocab = root.getJSONObject("model").getJSONObject("vocab")
            val ids = HashMap<String, Int>(vocab.length() * 2)
            var size = 0
            for (key in vocab.keys()) {
                val id = vocab.getInt(key)
                ids[key] = id
                size = max(size, id + 1)
            }
            val added = root.optJSONArray("added_tokens")
            val specials = HashSet<Int>()
            if (added != null) {
                for (i in 0 until added.length()) {
                    val token = added.getJSONObject(i)
                    val id = token.getInt("id")
                    ids[token.getString("content")] = id
                    size = max(size, id + 1)
                    if (token.optBoolean("special")) specials.add(id)
                }
            }
            val pieces = arrayOfNulls<String>(size)
            for ((piece, id) in ids) pieces[id] = piece
            val special = BooleanArray(size) { it in specials }
            return CohereTokenizer(pieces, special, ids)
        }
    }
}

/**
 * Cohere Transcribe 2 on ONNX Runtime: features, the encoder once per piece, then the merged
 * decoder one token at a time with its cache, greedy, until `<|endoftext|>`. The prompt is the
 * model's own: `▁ <|startofcontext|> <|startoftranscript|> <|pnc|> <|clean|> <|lang|>`, with
 * `<|unklang|>` to let it detect the language. Not thread-safe: [EdgeSpeech] serializes calls.
 */
class CohereRecognizer(dir: File, private val engine: ModelEngine.Cohere, threads: Int) : Closeable {
    private val env = OrtEnvironment.getEnvironment()
    private val options = OrtSession.SessionOptions().apply {
        setIntraOpNumThreads(threads)
        setInterOpNumThreads(1)
    }
    private val encoder: OrtSession
    private val decoder: OrtSession
    private val tokenizer: CohereTokenizer
    private val pastNames: List<String>
    private val outputNames: Set<String>

    init {
        tokenizer = CohereTokenizer.parse(File(dir, engine.tokenizer).readText())
        encoder = env.createSession(File(dir, engine.encoder).path, options)
        decoder = try {
            env.createSession(File(dir, engine.decoder).path, options)
        } catch (e: Exception) {
            encoder.close()
            throw e
        }
        pastNames = decoder.inputNames.filter { it.startsWith("past_key_values.") }
        outputNames = linkedSetOf("logits") + pastNames.map { it.replace("past_key_values.", "present.") }
    }

    /** Text of [samples] (16 kHz mono). [language] is a prompt code, or empty to detect it. */
    fun transcribe(samples: FloatArray, language: String, isCancelled: () -> Boolean): String {
        if (peak(samples) < SILENCE) return ""
        val (features, frames) = CohereFeatures.compute(samples)
        if (isCancelled()) return ""
        val shape = longArrayOf(1, frames.toLong(), CohereFeatures.MELS.toLong())
        return OnnxTensor.createTensor(env, FloatBuffer.wrap(features), shape).use { input ->
            encoder.run(mapOf(ENCODER_INPUT to input), setOf(ENCODER_OUTPUT)).use { result ->
                val hidden = result.get(ENCODER_OUTPUT).get() as OnnxTensor
                decode(hidden, prompt(language), maxTokens(samples.size), isCancelled)
            }
        }
    }

    private fun prompt(language: String): LongArray {
        val tag = if (language.isNotEmpty() && tokenizer.has("<|$language|>")) "<|$language|>" else "<|unklang|>"
        return listOf("▁", "<|startofcontext|>", "<|startoftranscript|>", "<|pnc|>", "<|clean|>", tag)
            .map { tokenizer.id(it).toLong() }.toLongArray()
    }

    private fun decode(hidden: OnnxTensor, prompt: LongArray, limit: Int, isCancelled: () -> Boolean): String {
        val end = tokenizer.id("<|endoftext|>")
        val generated = ArrayList<Int>()
        val owned = ArrayList<OnnxValue>()
        var previous: OrtSession.Result? = null
        try {
            val inputs = HashMap<String, OnnxValue>()
            inputs["encoder_hidden_states"] = hidden
            for (name in pastNames) {
                val heads = if (".decoder." in name) DECODER_HEADS else ENCODER_HEADS
                val empty = OnnxTensor.createTensor(env, FloatBuffer.allocate(0), longArrayOf(1, heads, 0, HEAD_DIM))
                owned.add(empty)
                inputs[name] = empty
            }
            var ids = OnnxTensor.createTensor(env, LongBuffer.wrap(prompt), longArrayOf(1, prompt.size.toLong()))
            while (generated.size < limit && !isCancelled()) {
                inputs["input_ids"] = ids
                val result = try {
                    decoder.run(inputs, outputNames)
                } finally {
                    ids.close()
                }
                previous?.close()
                previous = result
                val next = argmaxLast(result.get("logits").get() as OnnxTensor)
                if (next == end) break
                generated.add(next)
                for (name in pastNames) inputs[name] = result.get(name.replace("past_key_values.", "present.")).get()
                ids = OnnxTensor.createTensor(env, LongBuffer.wrap(longArrayOf(next.toLong())), longArrayOf(1, 1))
            }
        } finally {
            previous?.close()
            owned.forEach { it.close() }
        }
        return tokenizer.decode(generated).trim()
    }

    override fun close() {
        decoder.close()
        encoder.close()
        options.close()
    }

    companion object {
        private const val ENCODER_INPUT = "input_features"
        private const val ENCODER_OUTPUT = "last_hidden_state"
        private const val DECODER_HEADS = 4L
        private const val ENCODER_HEADS = 8L
        private const val HEAD_DIM = 128L
        private const val SILENCE = 1e-3f

        /** The model's own limit, and about 15 tokens a second so a loop stops early. */
        fun maxTokens(samples: Int): Int = min(512, 24 + samples * 15 / CohereFeatures.SAMPLE_RATE)

        private fun peak(samples: FloatArray): Float {
            var p = 0f
            for (s in samples) p = max(p, kotlin.math.abs(s))
            return p
        }

        internal fun argmaxLast(logits: OnnxTensor): Int {
            val shape = logits.info.shape
            val vocab = shape.last().toInt()
            val buffer = logits.floatBuffer
            val start = buffer.remaining() - vocab
            var best = 0
            var bestValue = Float.NEGATIVE_INFINITY
            for (i in 0 until vocab) {
                val v = buffer.get(start + i)
                if (v > bestValue) {
                    bestValue = v
                    best = i
                }
            }
            return best
        }
    }
}
