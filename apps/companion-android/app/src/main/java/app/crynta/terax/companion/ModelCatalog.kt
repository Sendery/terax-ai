package app.crynta.terax.companion

import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

enum class ModelKind(val key: String) { STT("stt"), TTS("tts") }

/** One file of a model: where it is served, pinned to a commit, and what it must hash to. */
data class ModelFile(val path: String, val url: String, val sha256: String, val bytes: Long)

/** How the speech engine loads a model; file names are relative to the model's directory. */
sealed class ModelEngine {
    /**
     * Cohere Transcribe 2 (FastConformer encoder, small Transformer decoder) as ONNX: the
     * encoder takes normalized log-mel features, the decoder runs greedy with a key/value
     * cache. The language is one of [languages] or detected; the transcript mode is `clean`.
     */
    data class Cohere(val encoder: String, val decoder: String, val tokenizer: String, val languages: List<String>) : ModelEngine()

    /**
     * A Kokoro-family voice (StyleTTS 2 with an iSTFT vocoder): phoneme ids in Kokoro's
     * vocabulary, one style vector per input length, 24 kHz out. The phonemes come from the
     * app's own front end ([Phonemizer]), never from espeak-ng. [voices] has one entry per
     * language it reads; [lexicon] is the English pronunciation dictionary.
     */
    data class StyleTts(val family: StyleTtsFamily, val voices: Map<String, StyleVoice>, val lexicon: String) : ModelEngine()
}

/** Kitten TTS 2 ends its input with an extra token and picks its style row with it counted. */
enum class StyleTtsFamily { KOKORO, KITTEN }

/** One language of a [ModelEngine.StyleTts]: its graph, its voice pack and the voice in it. */
data class StyleVoice(val model: String, val pack: String, val voice: String)

data class EdgeModel(
    val id: String,
    val kind: ModelKind,
    val title: String,
    val description: String,
    val languages: List<String>,
    val license: String,
    val source: String,
    val engine: ModelEngine,
    val files: List<ModelFile>,
) {
    val sizeBytes: Long get() = files.sumOf { it.bytes }

    /** Changes whenever a pinned file does, so an install of an older revision is not used. */
    val fingerprint: String by lazy {
        val digest = MessageDigest.getInstance("SHA-256")
        digest.update(id.toByteArray())
        for (file in files) digest.update("\n${file.path}:${file.sha256}:${file.bytes}".toByteArray())
        ModelDownloader.hex(digest.digest())
    }

    fun toJson(): JSONObject = JSONObject()
        .put("id", id)
        .put("kind", kind.key)
        .put("title", title)
        .put("description", description)
        .put("languages", JSONArray(languages))
        .put("license", license)
        .put("source", source)
        .put("sizeBytes", sizeBytes)
}

/**
 * The models Settings offers. Every file is fetched from a Hugging Face URL pinned to a commit
 * and checked against its SHA-256 (the LFS object id, or the hash of the small file at that
 * commit). They run on ONNX Runtime (Microsoft, MIT) through its Android library.
 */
object ModelCatalog {
    private fun hf(repo: String, commit: String, path: String, sha256: String, bytes: Long) =
        ModelFile(path, "https://huggingface.co/$repo/resolve/$commit/$path", sha256, bytes)

    private const val COHERE_REPO = "onnx-community/cohere-transcribe-2.0-nano-ONNX"
    private const val COHERE_COMMIT = "772ddbc4c50b683b944afd58dc48e1bbc9040797"
    private const val KITTEN_REPO = "KittenML/kitten-tts-2-nano"
    private const val KITTEN_COMMIT = "0843ae614780b04e4260c91b601e374c4b81250d"
    private const val KOKORO_REPO = "onnx-community/Kokoro-82M-v1.0-ONNX"
    private const val KOKORO_COMMIT = "1939ad2a8e416c0acfeecc08a694d14ef25f2231"

    /** misaki's US English dictionary (Apache-2.0), as sherpa-onnx publishes it for Kokoro. */
    private const val LEXICON_REPO = "csukuangfj/kokoro-int8-multi-lang-v1_0"
    private const val LEXICON_COMMIT = "57adb37fc0e8d4bd430cfc1b8f8c2294945b9af2"
    private val LEXICON = hf(LEXICON_REPO, LEXICON_COMMIT, "lexicon-us-en.txt", "7daaab53a181be9885b853a8582bf1838186317e5dadacbcef9c426d6fa0da14", 5_956_885)

    /** The languages Cohere Transcribe 2 takes in its prompt. */
    val COHERE_LANGUAGES = listOf("es", "en", "fr", "de", "it", "pt", "nl", "pl", "el", "ar", "ja", "ko", "vi", "zh")

    val COHERE_NANO = EdgeModel(
        id = "stt-cohere-transcribe-2-nano-q4",
        kind = ModelKind.STT,
        title = "Cohere Transcribe 2 Nano",
        description = "Dictation with punctuation, the desktop's Light model; detects the language",
        languages = COHERE_LANGUAGES,
        license = "Apache-2.0 (Cohere)",
        source = "huggingface.co/$COHERE_REPO",
        engine = ModelEngine.Cohere(
            encoder = "onnx/encoder_model_q4.onnx",
            decoder = "onnx/decoder_model_merged_q4.onnx",
            tokenizer = "tokenizer.json",
            languages = COHERE_LANGUAGES,
        ),
        files = listOf(
            hf(COHERE_REPO, COHERE_COMMIT, "onnx/encoder_model_q4.onnx", "785079b9d128be0c60875457f9d532d54a3877f9872a508618951c5806341030", 963_817),
            hf(COHERE_REPO, COHERE_COMMIT, "onnx/encoder_model_q4.onnx_data", "455bd3e0856f847048a851f46bdbd1ae1b4e270ba2b1f0e9268bfc94a5e4cfaa", 423_022_036),
            hf(COHERE_REPO, COHERE_COMMIT, "onnx/decoder_model_merged_q4.onnx", "4cfefda868de8c21a6dc61f1b02866fa9a6a2a6adc665f3fa2ed7d7d4aae2a87", 231_730),
            hf(COHERE_REPO, COHERE_COMMIT, "onnx/decoder_model_merged_q4.onnx_data", "f16753ba8f7be5743b85430768d2f956aee6cf88bd16ca858e2234488a385a67", 119_590_912),
            hf(COHERE_REPO, COHERE_COMMIT, "tokenizer.json", "e1d0e811976d86979b8d4320d26b52c626b45588b1d9bb39846613bdb054fee5", 1_816_684),
        ),
    )

    val KITTEN_NANO = EdgeModel(
        id = "tts-kitten-2-nano-int8",
        kind = ModelKind.TTS,
        title = "Kitten TTS 2 Nano",
        description = "A 17M Kokoro-style voice per language, the smallest download (Sofia, Eleanor)",
        languages = listOf("es", "en"),
        license = "Apache-2.0 (KittenML); misaki dictionary Apache-2.0",
        source = "huggingface.co/$KITTEN_REPO",
        engine = ModelEngine.StyleTts(
            family = StyleTtsFamily.KITTEN,
            voices = mapOf(
                "es" to StyleVoice("kitten_tts_2_nano_es.onnx", "voices_es.npz", "sofia"),
                "en" to StyleVoice("kitten_tts_2_nano_en.onnx", "voices_en.npz", "eleanor"),
            ),
            lexicon = LEXICON.path,
        ),
        files = listOf(
            hf(KITTEN_REPO, KITTEN_COMMIT, "kitten_tts_2_nano_es.onnx", "7efddfea453df71990aa8f89ba2cebb9d2e5cdba87175055cbb6af5e1079e9fa", 17_364_795),
            hf(KITTEN_REPO, KITTEN_COMMIT, "kitten_tts_2_nano_en.onnx", "3a63a18b3f5cb1dbd99d7f53cb60fdb995e23a21e98d21f9f32d378668dab98e", 17_364_795),
            hf(KITTEN_REPO, KITTEN_COMMIT, "voices_es.npz", "e88542f65387a9b00700ba0b65361ac6329cfc35a97386a6cd232267f8e50052", 2_089_950),
            hf(KITTEN_REPO, KITTEN_COMMIT, "voices_en.npz", "8dd673489b0130f23dd32d8c8b7cd49cf454cad029eaa6f0cd8c0f386c374e3e", 5_224_846),
            LEXICON,
        ),
    )

    val KOKORO = EdgeModel(
        id = "tts-kokoro-82m-int8",
        kind = ModelKind.TTS,
        title = "Kokoro 82M",
        description = "The desktop's default reading voices, Dora and Heart, in a larger model",
        languages = listOf("es", "en"),
        license = "Apache-2.0 (hexgrad); misaki dictionary Apache-2.0",
        source = "huggingface.co/$KOKORO_REPO",
        engine = ModelEngine.StyleTts(
            family = StyleTtsFamily.KOKORO,
            voices = mapOf(
                "es" to StyleVoice("onnx/model_quantized.onnx", "voices/ef_dora.bin", "ef_dora"),
                "en" to StyleVoice("onnx/model_quantized.onnx", "voices/af_heart.bin", "af_heart"),
            ),
            lexicon = LEXICON.path,
        ),
        files = listOf(
            hf(KOKORO_REPO, KOKORO_COMMIT, "onnx/model_quantized.onnx", "fbae9257e1e05ffc727e951ef9b9c98418e6d79f1c9b6b13bd59f5c9028a1478", 92_361_116),
            hf(KOKORO_REPO, KOKORO_COMMIT, "voices/ef_dora.bin", "f66ec66bd295acb18372e37008533a9a3228483ccd294e7538d5d9294ac9a532", 522_240),
            hf(KOKORO_REPO, KOKORO_COMMIT, "voices/af_heart.bin", "d583ccff3cdca2f7fae535cb998ac07e9fcb90f09737b9a41fa2734ec44a8f0b", 522_240),
            LEXICON,
        ),
    )

    /** Recommended first within each kind: the first installed one is used by default. */
    val ALL: List<EdgeModel> = listOf(COHERE_NANO, KITTEN_NANO, KOKORO)

    fun find(id: String?): EdgeModel? = ALL.firstOrNull { it.id == id }

    fun ofKind(kind: ModelKind): List<EdgeModel> = ALL.filter { it.kind == kind }
}
