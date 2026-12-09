package app.crynta.terax.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ModelCatalogTest {
    private val pinned = Regex("""^https://huggingface\.co/[\w.-]+/[\w.-]+/resolve/[0-9a-f]{40}/[\w./-]+$""")

    @Test
    fun everyFileIsPinnedAndHashed() {
        val ids = HashSet<String>()
        for (model in ModelCatalog.ALL) {
            assertTrue("duplicate ${model.id}", ids.add(model.id))
            assertTrue(model.id.matches(Regex("^[a-z0-9-]+$")))
            assertTrue(model.files.isNotEmpty())
            for (file in model.files) {
                assertTrue(file.url, pinned.matches(file.url))
                assertTrue(file.url.endsWith("/" + file.path))
                assertTrue(file.sha256.matches(Regex("^[0-9a-f]{64}$")))
                assertTrue(file.bytes > 0)
                assertTrue(!file.path.contains("..") && !file.path.startsWith("/"))
            }
        }
    }

    @Test
    fun theEngineNamesFilesTheModelDownloads() {
        for (model in ModelCatalog.ALL) {
            val paths = model.files.map { it.path }.toSet()
            val named = when (val engine = model.engine) {
                is ModelEngine.Cohere -> listOf(engine.encoder, engine.decoder, engine.tokenizer, engine.encoder + "_data", engine.decoder + "_data")
                is ModelEngine.StyleTts -> engine.voices.values.flatMap { listOf(it.model, it.pack) } + engine.lexicon
            }
            for (name in named) assertTrue("${model.id} lacks $name", name in paths)
            val kind = if (model.engine is ModelEngine.StyleTts) ModelKind.TTS else ModelKind.STT
            assertEquals(kind, model.kind)
        }
    }

    @Test
    fun offersCohereForDictationAndKokoroStyleVoicesForReading() {
        assertEquals(listOf(ModelCatalog.COHERE_NANO), ModelCatalog.ofKind(ModelKind.STT))
        assertEquals(listOf(ModelCatalog.KITTEN_NANO, ModelCatalog.KOKORO), ModelCatalog.ofKind(ModelKind.TTS))
        assertEquals(ModelCatalog.COHERE_NANO, ModelCatalog.find(ModelCatalog.COHERE_NANO.id))
        for (voice in ModelCatalog.ofKind(ModelKind.TTS)) {
            assertEquals(setOf("es", "en"), (voice.engine as ModelEngine.StyleTts).voices.keys)
        }
        // A model shares no file with another, so uninstalling one never touches the other.
        for (model in ModelCatalog.ALL) assertEquals(model.files.size, model.files.map { it.path }.toSet().size)
    }

    @Test
    fun theFingerprintFollowsThePinnedFiles() {
        val model = ModelCatalog.KITTEN_NANO
        assertEquals(model.fingerprint, model.copy().fingerprint)
        val moved = model.copy(files = model.files.map { it.copy(sha256 = "f".repeat(64)) })
        assertNotEquals(model.fingerprint, moved.fingerprint)
    }

    @Test
    fun picksTheDecodingLanguage() {
        val cohere = ModelCatalog.COHERE_NANO.engine as ModelEngine.Cohere
        assertEquals("en", SttEngine.resolveLanguage(cohere, "en"))
        assertEquals("", SttEngine.resolveLanguage(cohere, ""))
        assertEquals("", SttEngine.resolveLanguage(cohere, "ca"))
        assertEquals("ja", SttEngine.resolveLanguage(cohere, "ja"))
    }

    @Test
    fun picksTheReadingLanguage() {
        val kitten = ModelCatalog.KITTEN_NANO.engine as ModelEngine.StyleTts
        assertEquals("en", TtsEngine.pickLanguage(kitten, "Hola a todos", "en", "es"))
        assertEquals("es", TtsEngine.pickLanguage(kitten, "El lector lee los documentos.", null, "en"))
        assertEquals("en", TtsEngine.pickLanguage(kitten, "The reader plays the documents.", "fr", "es"))
        assertEquals("es", TtsEngine.pickLanguage(kitten, "Le lecteur lit les documents.", null, "de"))
    }

    @Test
    fun guessesTheLanguageOfAText() {
        assertEquals("es", LanguageGuess.guess("El lector lee los documentos que hay en la biblioteca.", "en"))
        assertEquals("en", LanguageGuess.guess("The reader plays the documents that are in the library.", "es"))
        assertEquals("fr", LanguageGuess.guess("Le lecteur lit les documents qui sont dans la bibliothèque.", "en"))
        assertEquals("de", LanguageGuess.guess("Der Leser liest die Dokumente, die in der Bibliothek sind.", "en"))
        assertEquals("es", LanguageGuess.guess("12345 !!", "es"))
        assertEquals("en", LanguageGuess.guess("", "en"))
    }
}
