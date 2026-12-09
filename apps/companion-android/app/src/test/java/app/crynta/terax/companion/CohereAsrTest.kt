package app.crynta.terax.companion

import kotlin.math.PI
import kotlin.math.abs
import kotlin.math.sin
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class CohereAsrTest {
    /** Half a second of two tones, the second half ten times quieter. */
    private fun signal(): FloatArray = FloatArray(8000) { n ->
        val v = 0.5 * sin(2 * PI * 440 * n / 16000) + 0.25 * sin(2 * PI * 1234.5 * n / 16000)
        (if (n >= 4000) v * 0.1 else v).toFloat()
    }

    @Test
    fun matchesTheTransformersFeatureExtractor() {
        val (features, frames) = CohereFeatures.compute(signal())
        assertEquals(51, frames)
        // transformers 5.27 CohereAsrFeatureExtractor with dither 0 on the same signal.
        val reference = listOf(
            Triple(0, 0, 4.315650), Triple(0, 5, 4.092627), Triple(10, 20, 0.933802), Triple(10, 64, -0.203453),
            Triple(25, 100, 4.135150), Triple(49, 127, -0.204285), Triple(30, 40, -0.917362), Triple(45, 3, -0.830748),
        )
        for ((t, m, expected) in reference) {
            val actual = features[t * CohereFeatures.MELS + m].toDouble()
            assertTrue("frame $t mel $m: $actual vs $expected", abs(actual - expected) < 2e-3)
        }
        for (m in 0 until CohereFeatures.MELS) assertEquals(0f, features[50 * CohereFeatures.MELS + m])
    }

    @Test
    fun melFiltersFollowSlaney() {
        val filters = CohereFeatures.melFilters()
        assertEquals(128, filters.size)
        assertEquals(0.028377542, filters[0].sum(), 1e-6)
        assertEquals(0.031943686, filters[127].sum(), 1e-6)
        assertEquals(1, filters[0].indexOfFirst { it > 0 })
        assertEquals(255, filters[127].indexOfLast { it > 0 })
        assertEquals(1000.0, CohereFeatures.melToHz(CohereFeatures.hzToMel(1000.0)), 1e-9)
        assertEquals(15.0, CohereFeatures.hzToMel(1000.0), 1e-12)
    }

    @Test
    fun fftFindsATone() {
        val re = DoubleArray(64) { sin(2 * PI * 5 * it / 64) }
        val im = DoubleArray(64)
        Fft.transform(re, im)
        val magnitude = DoubleArray(33) { kotlin.math.hypot(re[it], im[it]) }
        assertEquals(5, magnitude.indices.maxByOrNull { magnitude[it] })
        assertEquals(32.0, magnitude[5], 1e-9)
    }

    @Test
    fun decodesBytePiecesAndDropsSpecialTokens() {
        val json = """
            {"model": {"type": "BPE", "vocab": {"<unk>": 0, "▁Hola": 5, ",": 6, "▁qu": 7, "é": 8, "<0xC3>": 9, "<0xB1>": 10, "▁a": 11}},
             "added_tokens": [{"id": 1, "content": "<|endoftext|>", "special": true}, {"id": 2, "content": "<|es|>", "special": true}]}
        """.trimIndent()
        val tokenizer = CohereTokenizer.parse(json)
        assertEquals(1, tokenizer.id("<|endoftext|>"))
        assertTrue(tokenizer.has("<|es|>"))
        assertEquals("Hola, qué añ", tokenizer.decode(listOf(2, 5, 6, 7, 8, 11, 9, 10, 1)))
    }

    @Test
    fun boundsTheTokensOfATake() {
        assertEquals(24, CohereRecognizer.maxTokens(0))
        assertEquals(24 + 150, CohereRecognizer.maxTokens(16_000 * 10))
        assertEquals(512, CohereRecognizer.maxTokens(16_000 * 60))
    }
}
