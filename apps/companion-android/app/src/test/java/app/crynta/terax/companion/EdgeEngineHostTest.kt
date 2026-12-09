package app.crynta.terax.companion

import java.io.File
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.BeforeClass
import org.junit.Test

/**
 * Runs the real engines on the build machine: the macOS build of the same sherpa-onnx JNI
 * library (`scripts/fetch-sherpa-onnx.sh --host`) and the catalog's models, downloaded and
 * verified by the app's own downloader. It reads text aloud with the phone's voice and
 * transcribes that audio back with each dictation model.
 *
 *     TERAX_SHERPA_HOST_LIB=app/build/sherpa-host TERAX_EDGE_MODELS=/tmp/models \
 *       ./gradlew testDebugUnitTest --tests '*EdgeEngineHostTest*'
 *
 * Skipped when either variable is empty, which is the default.
 */
class EdgeEngineHostTest {
    companion object {
        private lateinit var store: ModelStore

        @JvmStatic
        @BeforeClass
        fun install() {
            val lib = System.getenv("TERAX_SHERPA_HOST_LIB").orEmpty()
            val models = System.getenv("TERAX_EDGE_MODELS").orEmpty()
            assumeTrue("TERAX_SHERPA_HOST_LIB and TERAX_EDGE_MODELS are not set", lib.isNotEmpty() && models.isNotEmpty())
            store = ModelStore(File(models))
            val downloader = ModelDownloader()
            for (model in ModelCatalog.ALL) {
                if (store.isInstalled(model)) continue
                val started = System.nanoTime()
                for (file in model.files) {
                    downloader.fetchWithRetry(file, File(store.partialDir(model), file.path), { false }, { })
                }
                store.commit(model)
                println("installed ${model.id} (${model.sizeBytes / 1_000_000} MB) in ${(System.nanoTime() - started) / 1_000_000} ms")
            }
        }

        private fun <T> timed(label: String, block: () -> T): T {
            val started = System.nanoTime()
            val value = block()
            println("$label: ${(System.nanoTime() - started) / 1_000_000} ms")
            return value
        }
    }

    private val spanish = "Hola. Esta es una prueba del lector del teléfono, que lee el texto sin el ordenador."
    private val english = "Hello. This is a test of the phone reader, which reads the text without the computer."

    private fun speak(text: String, language: String?): Pcm {
        val model = ModelCatalog.SUPERTONIC
        val pcm = TtsEngine(model, store.dir(model), 4).use { tts ->
            timed("load+synthesize ${language ?: "guessed"}") { tts.synthesize(text, language, "en") }
        }
        assertTrue(pcm.samples.size > pcm.sampleRate)
        val out = File(store.root, "out-${language ?: "guess"}.wav")
        Wav.write(pcm, out)
        println("audio ${pcm.durationMs} ms at ${pcm.sampleRate} Hz -> $out")
        return Wav.decode(out.readBytes())
    }

    private fun hear(model: EdgeModel, pcm: Pcm, language: String): String =
        SttEngine(model, store.dir(model), 4).use { stt ->
            timed("load+transcribe ${model.id} $language") { stt.transcribe(pcm, language, "es") }
        }.also { println("${model.id} [$language]: $it") }

    @Test
    fun readsAndHearsSpanish() {
        val pcm = speak(spanish, "es")
        for (model in listOf(ModelCatalog.CANARY, ModelCatalog.WHISPER_TINY)) {
            val text = hear(model, pcm, "es").lowercase()
            assertTrue(text, text.contains("prueba") || text.contains("lector") || text.contains("teléfono"))
        }
    }

    @Test
    fun readsAndHearsEnglishWithAGuessedLanguage() {
        val pcm = speak(english, null)
        for (model in listOf(ModelCatalog.CANARY, ModelCatalog.WHISPER_TINY)) {
            val text = hear(model, pcm, if (model == ModelCatalog.CANARY) "en" else "").lowercase()
            assertTrue(text, text.contains("test") || text.contains("reader") || text.contains("phone"))
        }
    }

    @Test
    fun cutsALongTakeIntoWindows() {
        val pcm = speak(List(8) { spanish }.joinToString(" "), "es")
        assertTrue("only ${pcm.durationMs} ms", pcm.durationMs > 30_000)
        for (model in listOf(ModelCatalog.CANARY, ModelCatalog.WHISPER_TINY)) {
            val text = hear(model, pcm, "es").lowercase()
            assertTrue(text, Regex("prueba").findAll(text).count() >= 5)
            // A model that loops says far more than was read.
            assertTrue(text, text.length < List(8) { spanish }.joinToString(" ").length * 3 / 2)
        }
    }
}
