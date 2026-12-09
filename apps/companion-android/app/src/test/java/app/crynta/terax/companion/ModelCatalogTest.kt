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
                is ModelEngine.Canary -> listOf(engine.encoder, engine.decoder, engine.tokens)
                is ModelEngine.Whisper -> listOf(engine.encoder, engine.decoder, engine.tokens)
                is ModelEngine.Supertonic -> listOf(
                    engine.durationPredictor, engine.textEncoder, engine.vectorEstimator, engine.vocoder,
                    engine.ttsJson, engine.unicodeIndexer, engine.voiceStyle,
                )
            }
            for (name in named) assertTrue("${model.id} lacks $name", name in paths)
            val kind = if (model.engine is ModelEngine.Supertonic) ModelKind.TTS else ModelKind.STT
            assertEquals(kind, model.kind)
        }
    }

    @Test
    fun offersDictationAndReading() {
        assertTrue(ModelCatalog.ofKind(ModelKind.STT).isNotEmpty())
        assertTrue(ModelCatalog.ofKind(ModelKind.TTS).isNotEmpty())
        assertEquals(ModelCatalog.CANARY, ModelCatalog.find(ModelCatalog.CANARY.id))
    }

    @Test
    fun theFingerprintFollowsThePinnedFiles() {
        val model = ModelCatalog.WHISPER_TINY
        assertEquals(model.fingerprint, model.copy().fingerprint)
        val moved = model.copy(files = model.files.map { it.copy(sha256 = "f".repeat(64)) })
        assertNotEquals(model.fingerprint, moved.fingerprint)
    }

    @Test
    fun picksTheDecodingLanguage() {
        val canary = ModelCatalog.CANARY.engine
        assertEquals("en", SttEngine.resolveLanguage(canary, "en", "es"))
        assertEquals("es", SttEngine.resolveLanguage(canary, "", "es"))
        assertEquals("es", SttEngine.resolveLanguage(canary, "it", "ja"))
        assertEquals("", SttEngine.resolveLanguage(ModelCatalog.WHISPER_TINY.engine, "", "es"))
        assertEquals("it", SttEngine.resolveLanguage(ModelCatalog.WHISPER_TINY.engine, "it", "es"))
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
