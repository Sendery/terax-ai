package app.crynta.terax.companion

import com.k2fsa.sherpa.onnx.FeatureConfig
import com.k2fsa.sherpa.onnx.GenerationConfig
import com.k2fsa.sherpa.onnx.OfflineCanaryModelConfig
import com.k2fsa.sherpa.onnx.OfflineModelConfig
import com.k2fsa.sherpa.onnx.OfflineRecognizer
import com.k2fsa.sherpa.onnx.OfflineRecognizerConfig
import com.k2fsa.sherpa.onnx.OfflineTts
import com.k2fsa.sherpa.onnx.OfflineTtsConfig
import com.k2fsa.sherpa.onnx.OfflineTtsModelConfig
import com.k2fsa.sherpa.onnx.OfflineTtsSupertonicModelConfig
import com.k2fsa.sherpa.onnx.OfflineWhisperModelConfig
import java.io.Closeable
import java.io.File

/**
 * The phone's recognizer: one installed STT model loaded through sherpa-onnx. Nothing here
 * touches Android, so the same code runs in a JVM test against the desktop build of the JNI
 * library. Not thread-safe: [EdgeSpeech] serializes the calls.
 */
class SttEngine(val model: EdgeModel, dir: File, threads: Int) : Closeable {
    private val engine = model.engine
    private var language: String? = null
    private val config: OfflineRecognizerConfig
    private val recognizer: OfflineRecognizer

    init {
        val modelConfig = when (engine) {
            is ModelEngine.Canary -> OfflineModelConfig(
                canary = OfflineCanaryModelConfig(
                    encoder = File(dir, engine.encoder).path,
                    decoder = File(dir, engine.decoder).path,
                    srcLang = engine.languages.first(),
                    tgtLang = engine.languages.first(),
                    usePnc = true,
                ),
                tokens = File(dir, engine.tokens).path,
            )
            is ModelEngine.Whisper -> OfflineModelConfig(
                whisper = OfflineWhisperModelConfig(
                    encoder = File(dir, engine.encoder).path,
                    decoder = File(dir, engine.decoder).path,
                    language = "",
                    task = "transcribe",
                ),
                tokens = File(dir, engine.tokens).path,
            )
            else -> throw IllegalArgumentException("${model.id} is not a speech-to-text model")
        }
        modelConfig.numThreads = threads
        modelConfig.provider = "cpu"
        config = OfflineRecognizerConfig(featConfig = FeatureConfig(sampleRate = SAMPLE_RATE, featureDim = 80), modelConfig = modelConfig)
        recognizer = OfflineRecognizer(null, config)
        language = if (engine is ModelEngine.Canary) engine.languages.first() else ""
    }

    /**
     * Text of [pcm] in [wanted] (empty: Whisper detects it; Canary, which cannot, uses
     * [fallbackLanguage]). Long takes are cut at quiet moments into the model's window.
     */
    fun transcribe(pcm: Pcm, wanted: String, fallbackLanguage: String, isCancelled: () -> Boolean = { false }): String {
        useLanguage(resolveLanguage(engine, wanted, fallbackLanguage))
        val audio = Wav.resample(pcm, SAMPLE_RATE)
        val parts = ArrayList<String>()
        for (range in AudioChunker.ranges(audio.samples, SAMPLE_RATE, maxMs = windowMs(engine))) {
            if (isCancelled()) break
            val piece = audio.samples.copyOfRange(range.first, range.last + 1)
            if (piece.size < SAMPLE_RATE / 10) continue
            val stream = recognizer.createStream()
            try {
                stream.acceptWaveform(piece, SAMPLE_RATE)
                recognizer.decode(stream)
                parts.add(recognizer.getResult(stream).text)
            } finally {
                stream.release()
            }
        }
        return AudioChunker.join(parts)
    }

    private fun useLanguage(target: String) {
        if (target == language) return
        val model = config.modelConfig
        when (engine) {
            is ModelEngine.Canary -> {
                model.canary.srcLang = target
                model.canary.tgtLang = target
            }
            is ModelEngine.Whisper -> model.whisper.language = target
            else -> Unit
        }
        recognizer.setConfig(config)
        language = target
    }

    override fun close() = recognizer.release()

    companion object {
        const val SAMPLE_RATE = 16_000

        /**
         * The longest piece a model is given. Whisper's window is 30 s, but tiny loops on a
         * full window (it repeats a phrase until the window ends), so it gets shorter pieces.
         */
        fun windowMs(engine: ModelEngine): Long = when (engine) {
            is ModelEngine.Whisper -> 15_000
            else -> 25_000
        }

        /** The language a take is decoded in, given the setting and what the model can do. */
        fun resolveLanguage(engine: ModelEngine, wanted: String, fallback: String): String = when (engine) {
            is ModelEngine.Canary -> when {
                wanted in engine.languages -> wanted
                fallback in engine.languages -> fallback
                else -> engine.languages.first()
            }
            is ModelEngine.Whisper -> wanted
            else -> wanted
        }
    }
}

/** The phone's reading voice: one installed TTS model loaded through sherpa-onnx. */
class TtsEngine(val model: EdgeModel, dir: File, threads: Int) : Closeable {
    private val engine = model.engine as? ModelEngine.Supertonic
        ?: throw IllegalArgumentException("${model.id} is not a text-to-speech model")
    private val tts: OfflineTts

    init {
        val supertonic = OfflineTtsSupertonicModelConfig(
            durationPredictor = File(dir, engine.durationPredictor).path,
            textEncoder = File(dir, engine.textEncoder).path,
            vectorEstimator = File(dir, engine.vectorEstimator).path,
            vocoder = File(dir, engine.vocoder).path,
            ttsJson = File(dir, engine.ttsJson).path,
            unicodeIndexer = File(dir, engine.unicodeIndexer).path,
            voiceStyle = File(dir, engine.voiceStyle).path,
        )
        val config = OfflineTtsConfig(
            model = OfflineTtsModelConfig(supertonic = supertonic, numThreads = threads, provider = "cpu"),
        )
        tts = OfflineTts(null, config)
    }

    val sampleRate: Int get() = tts.sampleRate()

    /**
     * [text] read aloud at normal speed (the players change the speed); the language is
     * [language] when the model reads it, otherwise guessed from the text.
     */
    fun synthesize(text: String, language: String?, fallbackLanguage: String, isCancelled: () -> Boolean = { false }): Pcm {
        val lang = language?.takeIf { it in engine.languages }
            ?: LanguageGuess.guess(text, fallbackLanguage.takeIf { it in engine.languages } ?: "en")
        val config = GenerationConfig(speed = 1.0f, sid = 0, numSteps = STEPS, extra = mapOf("lang" to lang))
        val audio = tts.generateWithConfigAndCallback(text, config) { if (isCancelled()) 0 else 1 }
        return Pcm(audio.samples, audio.sampleRate)
    }

    override fun close() = tts.release()

    private companion object {
        /** Supertonic's own default: more steps sound a little cleaner and take longer. */
        const val STEPS = 5
    }
}

/**
 * Which language a text is in, among the ones the phone reads, from how often each one's
 * commonest short words appear. Good enough to pick a voice for a paragraph; a text with no
 * telling words gets [fallback].
 */
object LanguageGuess {
    private val WORDS = mapOf(
        "es" to setOf("el", "la", "los", "las", "de", "que", "y", "en", "un", "una", "es", "por", "con", "para", "no", "se", "del", "al", "lo", "como", "pero", "más", "su", "este", "esta", "también", "porque", "muy", "hay"),
        "en" to setOf("the", "and", "of", "to", "a", "in", "is", "it", "that", "for", "on", "with", "as", "was", "are", "this", "be", "you", "not", "have", "but", "they", "from", "by", "or", "what", "which", "there"),
        "fr" to setOf("le", "la", "les", "et", "des", "du", "un", "une", "est", "que", "qui", "dans", "pour", "pas", "sur", "avec", "ce", "il", "elle", "nous", "vous", "sont", "au", "aux", "mais", "ou"),
        "de" to setOf("der", "die", "das", "und", "ist", "nicht", "ein", "eine", "zu", "den", "mit", "von", "sich", "auf", "für", "auch", "dem", "es", "ich", "sie", "wir", "aber", "oder", "wie"),
        "it" to setOf("il", "lo", "la", "gli", "le", "di", "che", "e", "un", "una", "per", "non", "con", "sono", "del", "della", "ma", "anche", "come", "questo", "questa", "nel", "alla"),
        "pt" to setOf("o", "os", "as", "de", "que", "e", "um", "uma", "não", "para", "com", "por", "mais", "do", "da", "dos", "das", "em", "no", "na", "mas", "como", "também", "você"),
    )

    fun guess(text: String, fallback: String): String {
        val tokens = Regex("""\p{L}+""").findAll(text.lowercase()).map { it.value }.take(400).toList()
        if (tokens.isEmpty()) return fallback
        var best = fallback
        var bestScore = 0
        for ((lang, words) in WORDS) {
            var score = tokens.count { it in words }
            // Letters only one of the languages uses tip close calls.
            if (lang == "es" && Regex("[ñ¿¡]").containsMatchIn(text)) score += 2
            if (lang == "pt" && Regex("[ãõ]").containsMatchIn(text)) score += 2
            if (lang == "de" && Regex("[äöüß]").containsMatchIn(text)) score += 2
            if (score > bestScore || (score == bestScore && lang == fallback && score > 0)) {
                best = lang
                bestScore = score
            }
        }
        return if (bestScore == 0) fallback else best
    }
}
