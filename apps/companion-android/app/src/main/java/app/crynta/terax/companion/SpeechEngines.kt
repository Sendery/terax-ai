package app.crynta.terax.companion

import java.io.Closeable
import java.io.File

/**
 * The phone's recognizer: one installed STT model on ONNX Runtime. Nothing here touches
 * Android, so the same code runs in a JVM test with the desktop build of ONNX Runtime. Not
 * thread-safe: [EdgeSpeech] serializes the calls.
 */
class SttEngine(val model: EdgeModel, dir: File, threads: Int) : Closeable {
    private val engine = model.engine as? ModelEngine.Cohere
        ?: throw IllegalArgumentException("${model.id} is not a speech-to-text model")
    private val recognizer = CohereRecognizer(dir, engine, threads)

    /**
     * Text of [pcm] in [wanted] (empty, or a language the model lacks: it detects the
     * language). Long takes are cut at quiet moments into the model's window.
     */
    fun transcribe(pcm: Pcm, wanted: String, isCancelled: () -> Boolean = { false }): String {
        val language = resolveLanguage(engine, wanted)
        val audio = Wav.resample(pcm, SAMPLE_RATE)
        val parts = ArrayList<String>()
        for (range in AudioChunker.ranges(audio.samples, SAMPLE_RATE, maxMs = WINDOW_MS, searchMs = SEARCH_MS)) {
            if (isCancelled()) break
            val piece = audio.samples.copyOfRange(range.first, range.last + 1)
            if (piece.size < SAMPLE_RATE / 10) continue
            parts.add(recognizer.transcribe(piece, language, isCancelled))
        }
        return AudioChunker.join(parts)
    }

    override fun close() = recognizer.close()

    companion object {
        const val SAMPLE_RATE = CohereFeatures.SAMPLE_RATE

        /** The desktop's window: below the 35 s the model was trained on, cut near its end. */
        const val WINDOW_MS = 30_000L
        const val SEARCH_MS = 5_000L

        /** The prompt language of a take: the setting when the model takes it, else detection. */
        fun resolveLanguage(engine: ModelEngine.Cohere, wanted: String): String = if (wanted in engine.languages) wanted else ""
    }
}

/** The phone's reading voice: one installed TTS model on ONNX Runtime. */
class TtsEngine(val model: EdgeModel, dir: File, threads: Int) : Closeable {
    private val engine = model.engine as? ModelEngine.StyleTts
        ?: throw IllegalArgumentException("${model.id} is not a text-to-speech model")
    private val voice = StyleTtsEngine(dir, engine, threads)

    val sampleRate: Int get() = StyleTtsEngine.SAMPLE_RATE

    /**
     * [text] read aloud at normal speed (the players change the speed); the language is
     * [language] when the voice reads it, otherwise guessed from the text.
     */
    fun synthesize(text: String, language: String?, fallbackLanguage: String, isCancelled: () -> Boolean = { false }): Pcm =
        voice.synthesize(text, pickLanguage(engine, text, language, fallbackLanguage), isCancelled)

    override fun close() = voice.close()

    companion object {
        fun pickLanguage(engine: ModelEngine.StyleTts, text: String, language: String?, fallbackLanguage: String): String {
            val readable = engine.voices.keys
            language?.takeIf { it in readable }?.let { return it }
            val fallback = fallbackLanguage.takeIf { it in readable } ?: readable.first()
            return LanguageGuess.guess(text, fallback).takeIf { it in readable } ?: fallback
        }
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
