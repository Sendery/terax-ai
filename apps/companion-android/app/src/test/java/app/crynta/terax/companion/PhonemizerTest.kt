package app.crynta.terax.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class PhonemizerTest {
    private fun es(text: String) = Spanish.phonemize(text)

    @Test
    fun spanishFollowsEspeaksConventions() {
        assertEquals("kˈasa", es("casa"))
        assertEquals("pˈero", es("perro"))
        assertEquals("pˈeɾo", es("pero"))
        assertEquals("θjˈelo", es("cielo"))
        assertEquals("ɡitˈara", es("guitarra"))
        assertEquals("xamˈon", es("jamón"))
        assertEquals("ʎˈaβe", es("llave"))
        assertEquals("ʝˈo", es("yo"))
        assertEquals("bwˈeno", es("bueno"))
        assertEquals("pɾuˈeβa", es("prueba"))
        assertEquals("tˈɛŋɡo", es("tengo"))
        assertEquals("ˈum bˈino", es("un vino"))
        assertEquals("rˈAna", es("reina"))
        assertEquals("ˈWto", es("auto"))
        assertEquals("paˈis", es("país"))
        assertEquals("ˌestaθjˈon", es("estación"))
        assertEquals("telˈefono", es("teléfono"))
        assertEquals("θjuðˈad", es("ciudad"))
        assertEquals("ˈola, kˈomo estˈas?", es("Hola, ¿cómo estás?"))
        assertEquals("la ðe ˈel", es("la de él"))
    }

    @Test
    fun spanishIsCloseToEspeakOnACorpus() {
        val lines = javaClass.getResourceAsStream("/espeak-es.tsv")!!.bufferedReader().readLines().filter { it.contains('\t') }
        var words = 0
        var same = 0
        val misses = ArrayList<String>()
        for (line in lines) {
            val (text, expected) = line.split('\t')
            val ours = es(text).split(' ')
            val theirs = KokoroVocab.keep(expected).split(' ')
            if (ours.size != theirs.size) {
                words += theirs.size
                misses.add("$text\n  ours   ${ours.joinToString(" ")}\n  espeak ${theirs.joinToString(" ")}")
                continue
            }
            for (i in ours.indices) {
                words++
                if (ours[i] == theirs[i]) same++ else misses.add("$text: ${ours[i]} / ${theirs[i]}")
            }
        }
        val rate = same.toDouble() / words
        println("Spanish front end: $same of $words words as espeak-ng writes them (${"%.1f".format(rate * 100)} %)")
        misses.forEach { println("  $it") }
        assertTrue("only ${"%.1f".format(rate * 100)} % of words match", rate >= 0.85)
    }

    @Test
    fun spellsNumbers() {
        assertEquals("veintitrés", NumberWords.spanish(23))
        assertEquals("ciento uno", NumberWords.spanish(101))
        assertEquals("mil novecientos noventa y nueve", NumberWords.spanish(1999))
        assertEquals("veintiún mil", NumberWords.spanish(21_000))
        assertEquals("un millón doscientos mil", NumberWords.spanish(1_200_000))
        assertEquals("tres coma cinco", NumberWords.read("3,5", "es"))
        assertEquals("cuatro mil noventa", NumberWords.read("4.090", "es"))
        assertEquals("forty two", NumberWords.english(42))
        assertEquals("one thousand nine hundred ninety nine", NumberWords.english(1999))
        assertEquals("twelve thousand three hundred forty five", NumberWords.read("12,345", "en"))
        assertEquals("three point one four", NumberWords.read("3.14", "en"))
    }

    private val lexicon = Lexicon.parse(
        """
        the ð ˈi
        test t ˈɛ s t
        reader ɹ ˈi d ə ɹ
        hello h ə l ˈO
        apple ˈæ p ə l
        cat k ˈæ t
        read ɹ ˈi d
        kokoro k ˈO k ə ɹ O
        """.trimIndent().toByteArray(),
    )

    @Test
    fun looksWordsUpInAnUnsortedDictionary() {
        assertEquals("kˈOkəɹO", lexicon.lookup("kokoro"))
        assertEquals("ðˈi", lexicon.lookup("the"))
        assertNull(lexicon.lookup("kok"))
        assertNull(lexicon.lookup("zebra"))
    }

    @Test
    fun englishUsesTheDictionaryAndItsForms() {
        assertEquals("həlˈO, ðə tˈɛst ɹˈidəɹ.", English.phonemize("Hello, the test reader.", lexicon))
        assertEquals("ði ˈæpəl", English.phonemize("the apple", lexicon))
        assertEquals("ə kˈæts", English.phonemize("a cats", lexicon))
        assertEquals("tˈɛstᵻd ɹˈidɪŋ", English.phonemize("tested reading", lexicon))
        assertEquals("ˈA pˈi ˈI", English.phonemize("API", lexicon))
        assertEquals("fˈɔɹti tˈu", English.phonemize("42", Lexicon.parse("forty f ˈɔ ɹ t i\ntwo t ˈu".toByteArray())))
    }

    @Test
    fun guessesWordsTheDictionaryLacks() {
        val guess = English.word("blarp", lexicon)
        assertTrue(guess, guess.startsWith("blˈ") && guess.endsWith("p"))
        assertTrue(KokoroVocab.keep(guess) == guess)
    }

    @Test
    fun keepsOnlyTheVoicesSymbolsAndChunksLongText() {
        assertEquals("ola", KokoroVocab.keep("¿ola¡"))
        assertEquals(listOf(43L, 16L, 156L, 57L), KokoroVocab.ids("a ˈo").toList())
        val phonemizer = Phonemizer { lexicon }
        val text = List(30) { "Esta es una frase de prueba bastante larga." }.joinToString(" ")
        val chunks = phonemizer.chunks(text, "es", 120)
        assertTrue(chunks.size > 5)
        assertTrue(chunks.all { it.length <= 120 })
        assertEquals(listOf("ˈola."), phonemizer.chunks("Hola.", "es", 120))
    }
}
