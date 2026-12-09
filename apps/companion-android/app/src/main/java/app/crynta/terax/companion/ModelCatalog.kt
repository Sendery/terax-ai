package app.crynta.terax.companion

import java.security.MessageDigest
import org.json.JSONArray
import org.json.JSONObject

enum class ModelKind(val key: String) { STT("stt"), TTS("tts") }

/** One file of a model: where it is served, pinned to a commit, and what it must hash to. */
data class ModelFile(val path: String, val url: String, val sha256: String, val bytes: Long)

/** How the speech engine loads a model; file names are relative to the model's directory. */
sealed class ModelEngine {
    /** NVIDIA Canary (encoder-decoder): the language is chosen per take, there is no detection. */
    data class Canary(val encoder: String, val decoder: String, val tokens: String, val languages: List<String>) : ModelEngine()

    /** OpenAI Whisper (encoder-decoder, 30 s window): detects the language when none is set. */
    data class Whisper(val encoder: String, val decoder: String, val tokens: String) : ModelEngine()

    /** Supertone Supertonic: reads text without a phonemizer; the language is passed per text. */
    data class Supertonic(
        val durationPredictor: String,
        val textEncoder: String,
        val vectorEstimator: String,
        val vocoder: String,
        val ttsJson: String,
        val unicodeIndexer: String,
        val voiceStyle: String,
        val languages: List<String>,
    ) : ModelEngine()
}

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
 * commit). They run on sherpa-onnx (k2-fsa, Apache-2.0) through its JNI library.
 */
object ModelCatalog {
    private fun hf(repo: String, commit: String, path: String, sha256: String, bytes: Long) =
        ModelFile(path, "https://huggingface.co/$repo/resolve/$commit/$path", sha256, bytes)

    private const val CANARY_REPO = "csukuangfj/sherpa-onnx-nemo-canary-180m-flash-en-es-de-fr-int8"
    private const val CANARY_COMMIT = "9077164e0d3dd1d5353743e89ceaa1d3a770838c"
    private const val WHISPER_REPO = "csukuangfj/sherpa-onnx-whisper-tiny"
    private const val WHISPER_COMMIT = "65176e2deb88badc814a94058666cadccc29b61c"
    private const val SUPERTONIC_REPO = "csukuangfj2/sherpa-onnx-supertonic-3-tts-int8-2026-05-11"
    private const val SUPERTONIC_COMMIT = "cca5a0e6c96e1d2c720986bf7e75fcc81dee3ae4"

    val CANARY = EdgeModel(
        id = "stt-canary-180m-flash-int8",
        kind = ModelKind.STT,
        title = "Canary 180M Flash",
        description = "Dictation with punctuation and capitals; the most accurate in Spanish for its size",
        languages = listOf("es", "en", "de", "fr"),
        license = "CC-BY-4.0 (NVIDIA)",
        source = "huggingface.co/$CANARY_REPO",
        engine = ModelEngine.Canary("encoder.int8.onnx", "decoder.int8.onnx", "tokens.txt", listOf("es", "en", "de", "fr")),
        files = listOf(
            hf(CANARY_REPO, CANARY_COMMIT, "encoder.int8.onnx", "7a75b4e2a5857a6dcc0819503bbe3fad66943db4a3ccf21d3f27c633667d303f", 132_678_643),
            hf(CANARY_REPO, CANARY_COMMIT, "decoder.int8.onnx", "e41a2ab9c0c2fe81a1e8ade5a45fb02a74bc4db7d1f91b89a54a25e2cf79cba2", 74_437_848),
            hf(CANARY_REPO, CANARY_COMMIT, "tokens.txt", "2dae6fc7815f9640645e0c765522b278ee0cef49b482d91f6913e334628d3e77", 53_555),
        ),
    )

    val WHISPER_TINY = EdgeModel(
        id = "stt-whisper-tiny-int8",
        kind = ModelKind.STT,
        title = "Whisper tiny",
        description = "The smallest dictation model; detects the language, weaker in Spanish",
        languages = listOf("99 languages"),
        license = "MIT (OpenAI)",
        source = "huggingface.co/$WHISPER_REPO",
        engine = ModelEngine.Whisper("tiny-encoder.int8.onnx", "tiny-decoder.int8.onnx", "tiny-tokens.txt"),
        files = listOf(
            hf(WHISPER_REPO, WHISPER_COMMIT, "tiny-encoder.int8.onnx", "d24fb083ae3b1041fc24e97971d60e280c9342201fbb67b0ab428a8b4a51a434", 12_937_772),
            hf(WHISPER_REPO, WHISPER_COMMIT, "tiny-decoder.int8.onnx", "d2fece8dd42771f1df975c6c0445770d0c292bf7547c2cae04a6c0cc57540925", 89_855_401),
            hf(WHISPER_REPO, WHISPER_COMMIT, "tiny-tokens.txt", "b34b360dbb493e781e479794586d661700670d65564001f23024971d1f2fa126", 816_730),
        ),
    )

    /** The languages Supertonic 3 reads (its `kSupertonicAvailableLangs`). */
    val SUPERTONIC_LANGUAGES = listOf(
        "en", "ko", "ja", "ar", "bg", "cs", "da", "de", "el", "es", "et", "fi", "fr", "hi", "hr", "hu",
        "id", "it", "lt", "lv", "nl", "pl", "pt", "ro", "ru", "sk", "sl", "sv", "tr", "uk", "vi",
    )

    val SUPERTONIC = EdgeModel(
        id = "tts-supertonic-3-int8",
        kind = ModelKind.TTS,
        title = "Supertonic 3",
        description = "Reading voice for the Reader and read-aloud, no phonemizer needed",
        languages = listOf("es", "en", "fr", "de", "it", "pt", "+25"),
        license = "OpenRAIL-M weights, MIT code (Supertone)",
        source = "huggingface.co/$SUPERTONIC_REPO",
        engine = ModelEngine.Supertonic(
            durationPredictor = "duration_predictor.int8.onnx",
            textEncoder = "text_encoder.int8.onnx",
            vectorEstimator = "vector_estimator.int8.onnx",
            vocoder = "vocoder.int8.onnx",
            ttsJson = "tts.json",
            unicodeIndexer = "unicode_indexer.bin",
            voiceStyle = "voice.bin",
            languages = SUPERTONIC_LANGUAGES,
        ),
        files = listOf(
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "duration_predictor.int8.onnx", "c3eb91414d5ff8a7a239b7fe9e34e7e2bf8a8140d8375ffb14718b1c639325db", 3_700_147),
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "text_encoder.int8.onnx", "c7befd5ea8c3119769e8a6c1486c4edc6a3bc8365c67621c881bbb774b9902ff", 36_416_150),
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "vector_estimator.int8.onnx", "20cd86fa5c6effedfda0e7cffe5b0569ca401c440a0c3a1d72bf39286c0db3fd", 78_400_833),
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "vocoder.int8.onnx", "e923d60f53f95eb1ce235f1dc33ec56d9c057823c96fa6f8acf98f32b0da6152", 25_991_073),
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "tts.json", "42078d3aef1cd43ab43021f3c54f47d2d75ceb4e75f627f118890128b06a0d09", 8_253),
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "unicode_indexer.bin", "8402ca48e5189a8950138580b0fff64db6f072f24ac07cd54ba8b2fbb9883b30", 262_144),
            hf(SUPERTONIC_REPO, SUPERTONIC_COMMIT, "voice.bin", "67d5209b0ee8ce6c74105ffbe12fe6a7628aea3b4ba2fcb308a4a67938a93ce8", 517_168),
        ),
    )

    /** Recommended first within each kind: the first installed one is used by default. */
    val ALL: List<EdgeModel> = listOf(CANARY, WHISPER_TINY, SUPERTONIC)

    fun find(id: String?): EdgeModel? = ALL.firstOrNull { it.id == id }

    fun ofKind(kind: ModelKind): List<EdgeModel> = ALL.filter { it.kind == kind }
}
