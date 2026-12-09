package app.crynta.terax.companion

import java.io.File
import org.junit.AfterClass
import org.junit.Assert.assertTrue
import org.junit.Assume.assumeTrue
import org.junit.BeforeClass
import org.junit.Test

/**
 * Runs the real engines on the build machine: the desktop build of the same ONNX Runtime and
 * the catalog's models, downloaded and verified by the app's own downloader. Each voice reads
 * Spanish and English aloud and Cohere Transcribe 2 Nano transcribes that audio back.
 *
 *     TERAX_EDGE_MODELS=/tmp/models ./gradlew testDebugUnitTest --tests '*EdgeEngineHostTest*'
 *
 * Skipped when the variable is empty, which is the default.
 */
class EdgeEngineHostTest {
    companion object {
        private lateinit var store: ModelStore
        private var stt: SttEngine? = null

        @JvmStatic
        @BeforeClass
        fun install() {
            val models = System.getenv("TERAX_EDGE_MODELS").orEmpty()
            assumeTrue("TERAX_EDGE_MODELS is not set", models.isNotEmpty())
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
            val model = ModelCatalog.COHERE_NANO
            stt = timed("load ${model.id}") { SttEngine(model, store.dir(model), 4) }
        }

        @JvmStatic
        @AfterClass
        fun release() {
            stt?.close()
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

    private fun speak(model: EdgeModel, text: String, language: String?, tag: String): Pcm {
        val pcm = TtsEngine(model, store.dir(model), 4).use { tts ->
            timed("${model.id} load+synthesize $tag") { tts.synthesize(text, language, "en") }
        }
        assertTrue(pcm.samples.size > pcm.sampleRate)
        val out = File(store.root, "out-${model.id}-$tag.wav")
        Wav.write(pcm, out)
        println("audio ${pcm.durationMs} ms at ${pcm.sampleRate} Hz -> $out")
        return Wav.decode(out.readBytes())
    }

    private fun hear(pcm: Pcm, language: String, tag: String): String =
        timed("transcribe $tag [${language.ifEmpty { "auto" }}] ${pcm.durationMs} ms") { stt!!.transcribe(pcm, language) }
            .also { println("$tag [${language.ifEmpty { "auto" }}]: $it") }

    private fun voices() = ModelCatalog.ofKind(ModelKind.TTS)

    @Test
    fun readsAndHearsSpanish() {
        for (voice in voices()) {
            val pcm = speak(voice, spanish, "es", "es")
            for (language in listOf("es", "")) {
                val text = hear(pcm, language, "${voice.id} es").lowercase()
                assertTrue(text, text.contains("prueba") && text.contains("lector") && text.contains("teléfono"))
            }
        }
    }

    @Test
    fun readsAndHearsEnglishWithAGuessedLanguage() {
        for (voice in voices()) {
            val pcm = speak(voice, english, null, "en-guess")
            for (language in listOf("en", "")) {
                val text = hear(pcm, language, "${voice.id} en").lowercase()
                assertTrue(text, text.contains("test") && text.contains("reader") && text.contains("phone"))
            }
        }
    }

    @Test
    fun readsNumbersAndAcronyms() {
        val voice = ModelCatalog.KITTEN_NANO
        val es = hear(speak(voice, "La reunión es a las 10, en la sala 21 del edificio de la ONU.", "es", "es-numbers"), "es", "numbers es")
        assertTrue(es, Regex("10|diez").containsMatchIn(es.lowercase()) && Regex("21|veintiuno|veintiún").containsMatchIn(es.lowercase()))
        val en = hear(speak(voice, "The build took 42 seconds and the API answered 3 times.", "en", "en-numbers"), "en", "numbers en")
        assertTrue(en, Regex("42|forty").containsMatchIn(en.lowercase()))
    }

    @Test
    fun cutsALongTakeIntoWindows() {
        val voice = ModelCatalog.KITTEN_NANO
        val long = List(8) { spanish }.joinToString(" ")
        val pcm = speak(voice, long, "es", "es-long")
        assertTrue("only ${pcm.durationMs} ms", pcm.durationMs > 30_000)
        val text = hear(pcm, "es", "long").lowercase()
        assertTrue(text, Regex("prueba").findAll(text).count() >= 6)
        // A model that loops says far more than was read.
        assertTrue(text, text.length < long.length * 3 / 2)
    }
}
