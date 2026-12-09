package app.crynta.terax.companion

import java.io.File
import java.text.Normalizer

/**
 * Text to phonemes for the Kokoro-family voices, without espeak-ng (GPL-3.0): Spanish by
 * rules written for these voices, which were trained on espeak-ng's Castilian output and so
 * expect its symbols (stress before the vowel, β ð ɣ between vowels, θ, ʎ, ɾ against r), and
 * English from misaki's US dictionary ([Lexicon]) with a few rules for words it lacks.
 * Numbers and acronyms are spelled out first. Pure, so it is tested on the JVM.
 */
class Phonemizer(private val lexicon: () -> Lexicon?) {
    /** Phoneme chunks of [text] read in [language] (`es` or `en`), each at most [maxLength]. */
    fun chunks(text: String, language: String, maxLength: Int): List<String> {
        val out = ArrayList<String>()
        var current = StringBuilder()
        for (sentence in TextSplit.sentences(text)) {
            val phonemes = phonemize(sentence, language)
            if (phonemes.isBlank()) continue
            for (piece in TextSplit.wrap(phonemes, maxLength)) {
                if (current.isNotEmpty() && current.length + 1 + piece.length > maxLength) {
                    out.add(current.toString())
                    current = StringBuilder()
                }
                if (current.isNotEmpty()) current.append(' ')
                current.append(piece)
            }
        }
        if (current.isNotEmpty()) out.add(current.toString())
        return out
    }

    /** One sentence's phonemes, only with symbols the voices know. */
    fun phonemize(sentence: String, language: String): String {
        val raw = if (language == "en") English.phonemize(sentence, lexicon()) else Spanish.phonemize(sentence)
        return KokoroVocab.keep(raw)
    }
}

/** Kokoro's phoneme vocabulary (Kitten TTS 2 uses the same ids). */
object KokoroVocab {
    private val IDS: Map<Int, Int> = run {
        val pairs = (";1 :2 ,3 .4 !5 ?6 \u20149 …10 \"11 (12 )13 “14 ”15 ″16 ̃17 ʣ18 ʥ19 ʦ20 ʨ21 ᵝ22 ꭧ23 A24 I25 O31 Q33 S35 T36 W39 Y41 ᵊ42 " +
            "a43 b44 c45 d46 e47 f48 h50 i51 j52 k53 l54 m55 n56 o57 p58 q59 r60 s61 t62 u63 v64 w65 x66 y67 z68 ɑ69 ɐ70 ɒ71 æ72 β75 ɔ76 ɕ77 ç78 ɖ80 ð81 ʤ82 ə83 ɚ85 ɛ86 ɜ87 ɟ90 ɡ92 " +
            "ɥ99 ɨ101 ɪ102 ʝ103 ɯ110 ɰ111 ŋ112 ɳ113 ɲ114 ɴ115 ø116 ɸ118 θ119 œ120 ɹ123 ɾ125 ɻ126 ʁ128 ɽ129 ʂ130 ʃ131 ʈ132 ʧ133 ʊ135 ʋ136 ʌ138 ɣ139 ɤ140 χ142 ʎ143 ʒ147 ʔ148 " +
            "ˈ156 ˌ157 ː158 ʰ162 ʲ164 ↓169 →171 ↗172 ↘173 ᵻ177").split(' ')
        val map = HashMap<Int, Int>()
        for (pair in pairs) {
            val symbol = pair.codePointAt(0)
            map[if (symbol == 0x2033) ' '.code else symbol] = pair.substring(Character.charCount(symbol)).toInt()
        }
        map
    }

    fun id(codePoint: Int): Int? = IDS[codePoint]

    /** Drops what the voices have no row for and squeezes the spaces that leaves. */
    fun keep(phonemes: String): String {
        val out = StringBuilder()
        phonemes.codePoints().forEach { cp -> if (cp in IDS) out.appendCodePoint(cp) }
        return out.toString().replace(Regex(" {2,}"), " ").trim()
    }

    fun ids(phonemes: String): LongArray {
        val out = ArrayList<Long>()
        phonemes.codePoints().forEach { cp -> IDS[cp]?.let { out.add(it.toLong()) } }
        return out.toLongArray()
    }
}

/** Sentences and over-long phoneme strings cut where a pause is natural. */
object TextSplit {
    private val SENTENCE_END = Regex("""(?<=[.!?…;:])\s+|\n+""")

    fun sentences(text: String): List<String> =
        text.split(SENTENCE_END).map { it.trim() }.filter { it.isNotEmpty() }

    /** Pieces of at most [max] characters, cut after a comma when possible, else at a space. */
    fun wrap(phonemes: String, max: Int): List<String> {
        val out = ArrayList<String>()
        var rest = phonemes.trim()
        while (rest.length > max) {
            var cut = rest.lastIndexOf(", ", max - 1).let { if (it > max / 3) it + 1 else -1 }
            if (cut <= 0) cut = rest.lastIndexOf(' ', max)
            if (cut <= 0) cut = max
            out.add(rest.substring(0, cut).trim())
            rest = rest.substring(cut).trim()
        }
        if (rest.isNotEmpty()) out.add(rest)
        return out
    }
}

/** Words, punctuation and numbers of a sentence, as both front ends read them. */
internal object Tokens {
    sealed class Token {
        data class Word(val text: String) : Token()
        data class Mark(val text: String) : Token()
    }

    private val PIECE = Regex("""[\p{L}\p{M}]+(?:['’][\p{L}]+)*|\d+(?:[.,]\d+)*|[.,;:!?…\u2014()"“”«»¿¡%€$&+@/-]""")

    fun of(text: String): List<Token> {
        val clean = Normalizer.normalize(text, Normalizer.Form.NFC)
        return PIECE.findAll(clean).map { m ->
            val v = m.value
            if (v[0].isLetterOrDigit()) Token.Word(v.replace('’', '\'')) else Token.Mark(v)
        }.toList()
    }

    fun isAcronym(word: String): Boolean =
        word.length in 2..5 && word.all { it.isUpperCase() || it.isDigit() } && word.any { it.isLetter() }
}

/** Numbers as words, in Spanish and English. */
object NumberWords {
    private val ES_UNITS = listOf(
        "cero", "uno", "dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve", "diez", "once", "doce", "trece",
        "catorce", "quince", "dieciséis", "diecisiete", "dieciocho", "diecinueve", "veinte", "veintiuno", "veintidós",
        "veintitrés", "veinticuatro", "veinticinco", "veintiséis", "veintisiete", "veintiocho", "veintinueve",
    )
    private val ES_TENS = listOf("", "", "", "treinta", "cuarenta", "cincuenta", "sesenta", "setenta", "ochenta", "noventa")
    private val ES_HUNDREDS = listOf(
        "", "ciento", "doscientos", "trescientos", "cuatrocientos", "quinientos", "seiscientos", "setecientos", "ochocientos", "novecientos",
    )
    private val EN_UNITS = listOf(
        "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten", "eleven", "twelve", "thirteen",
        "fourteen", "fifteen", "sixteen", "seventeen", "eighteen", "nineteen",
    )
    private val EN_TENS = listOf("", "", "twenty", "thirty", "forty", "fifty", "sixty", "seventy", "eighty", "ninety")

    fun spanish(n: Long): String = when {
        n < 0 -> "menos " + spanish(-n)
        n < 30 -> ES_UNITS[n.toInt()]
        n < 100 -> ES_TENS[(n / 10).toInt()] + if (n % 10 == 0L) "" else " y " + ES_UNITS[(n % 10).toInt()]
        n == 100L -> "cien"
        n < 1000 -> ES_HUNDREDS[(n / 100).toInt()] + if (n % 100 == 0L) "" else " " + spanish(n % 100)
        n < 1_000_000 -> (if (n / 1000 == 1L) "mil" else spanishApocope(n / 1000) + " mil") + if (n % 1000 == 0L) "" else " " + spanish(n % 1000)
        n < 1_000_000_000_000 -> {
            val millions = n / 1_000_000
            (if (millions == 1L) "un millón" else spanishApocope(millions) + " millones") + if (n % 1_000_000 == 0L) "" else " " + spanish(n % 1_000_000)
        }
        else -> n.toString().map { ES_UNITS[it - '0'] }.joinToString(" ")
    }

    /** "veintiún mil", "un millón": `uno` before a noun loses its last vowel. */
    private fun spanishApocope(n: Long): String {
        val words = spanish(n)
        return when {
            words.endsWith("veintiuno") -> words.removeSuffix("veintiuno") + "veintiún"
            words.endsWith("uno") -> words.removeSuffix("uno") + "un"
            else -> words
        }
    }

    fun english(n: Long): String = when {
        n < 0 -> "minus " + english(-n)
        n < 20 -> EN_UNITS[n.toInt()]
        n < 100 -> EN_TENS[(n / 10).toInt()] + if (n % 10 == 0L) "" else " " + EN_UNITS[(n % 10).toInt()]
        n < 1000 -> EN_UNITS[(n / 100).toInt()] + " hundred" + if (n % 100 == 0L) "" else " " + english(n % 100)
        n < 1_000_000 -> english(n / 1000) + " thousand" + if (n % 1000 == 0L) "" else " " + english(n % 1000)
        n < 1_000_000_000 -> english(n / 1_000_000) + " million" + if (n % 1_000_000 == 0L) "" else " " + english(n % 1_000_000)
        n < 1_000_000_000_000 -> english(n / 1_000_000_000) + " billion" + if (n % 1_000_000_000 == 0L) "" else " " + english(n % 1_000_000_000)
        else -> n.toString().map { EN_UNITS[it - '0'] }.joinToString(" ")
    }

    /**
     * A written number as words: thousands separators (`.` in Spanish, `,` in English) are
     * dropped, the other mark is the decimal point, read digit by digit after it.
     */
    fun read(token: String, language: String): String {
        val es = language != "en"
        val thousands = if (es) Regex("""\d{1,3}(\.\d{3})+""") else Regex("""\d{1,3}(,\d{3})+""")
        if (thousands.matches(token)) return say(token.replace(if (es) "." else ",", ""), es)
        val decimal = Regex("""(\d+)[.,](\d+)""").matchEntire(token)
        if (decimal != null) {
            val (whole, fraction) = decimal.destructured
            val mark = when {
                es && token.contains(',') -> "coma"
                es -> "punto"
                else -> "point"
            }
            val digits = if (es && fraction.length <= 2 && !fraction.startsWith("0")) say(fraction, es) else fraction.map { say(it.toString(), es) }.joinToString(" ")
            return say(whole, es) + " " + mark + " " + digits
        }
        return token.split('.', ',').filter { it.isNotEmpty() }.joinToString(" ") { say(it, es) }
    }

    private fun say(digits: String, es: Boolean): String {
        val value = digits.toLongOrNull()
        if (value == null || digits.length > 12) return digits.map { say(it.toString(), es) }.joinToString(" ")
        return if (es) spanish(value) else english(value)
    }
}

/**
 * Castilian Spanish, as espeak-ng 1.52 writes it for Kokoro (and as misaki passes it on):
 * stress marked before the stressed vowel, a secondary stress on the first syllable of words
 * stressed on their third syllable or later (and every other one before it), unstressed
 * clitics, b d g as approximants unless after a pause or a nasal, n assimilated before b, p
 * and the velars, θ for c and z,
 * ʎ for ll, ʝ for consonant y, x for j, r against ɾ, and the diphthongs folded to Kokoro's
 * single symbols (ai I, ei A, au W).
 */
object Spanish {
    private val UNSTRESSED = setOf(
        "el", "la", "los", "las", "lo", "le", "les", "me", "te", "se", "nos", "os", "de", "del", "a", "al", "en", "con", "sin",
        "por", "que", "y", "e", "o", "u", "ni", "mi", "mis", "tu", "tus", "su", "sus", "si",
    )
    private val SECONDARY = setOf("para", "pero", "cuando", "donde", "mientras", "sobre", "entre", "desde", "hasta", "hacia", "aunque", "porque", "según")
    private val CONJUNCTIONS = setOf("y", "e", "o", "u")
    private val LETTERS = mapOf(
        'a' to "a", 'b' to "be", 'c' to "ce", 'd' to "de", 'e' to "e", 'f' to "efe", 'g' to "ge", 'h' to "hache", 'i' to "i",
        'j' to "jota", 'k' to "ka", 'l' to "ele", 'm' to "eme", 'n' to "ene", 'ñ' to "eñe", 'o' to "o", 'p' to "pe", 'q' to "cu",
        'r' to "erre", 's' to "ese", 't' to "te", 'u' to "u", 'v' to "uve", 'w' to "uve doble", 'x' to "equis", 'y' to "i griega", 'z' to "zeta",
    )
    private val X_AS_J = setOf("méxico", "mexicano", "mexicana", "mexicanos", "mexicanas", "oaxaca", "texas", "xavier")
    private const val FRONT = "eiéíêèëîìï"

    fun phonemize(sentence: String): String {
        val out = StringBuilder()
        val phrase = ArrayList<Word>()
        fun flush() {
            if (phrase.isEmpty()) return
            Spacing.word(out)
            out.append(assemble(phrase, phrase.size == 1))
            phrase.clear()
        }
        for (token in Tokens.of(sentence)) {
            when (token) {
                is Tokens.Token.Word -> for (w in expand(token.text)) phrase.add(word(w))
                is Tokens.Token.Mark -> when (token.text) {
                    "%" -> phrase.addAll(listOf(word("por"), word("ciento")))
                    "€" -> phrase.add(word("euros"))
                    "$" -> phrase.add(word("dólares"))
                    "&" -> phrase.add(word("y"))
                    "+" -> phrase.add(word("más"))
                    "@" -> phrase.add(word("arroba"))
                    "/", "-", "¿", "¡", "«", "»" -> {}
                    else -> {
                        flush()
                        Spacing.mark(out, token.text)
                    }
                }
            }
        }
        flush()
        return out.toString().trim()
    }

    /** A word as the words it is read as: numbers and acronyms spelled out. */
    private fun expand(raw: String): List<String> {
        if (raw[0].isDigit()) return NumberWords.read(raw, "es").split(' ')
        if (Tokens.isAcronym(raw) && (raw.length <= 3 || raw.none { it in "AEIOU" })) {
            return raw.lowercase().flatMap { c -> (LETTERS[c] ?: c.toString()).split(' ') }
        }
        return listOf(raw)
    }

    private enum class Kind { VOWEL, GLIDE, CONSONANT, SILENT }

    /** One sound. B D G and N are settled from their neighbours when the phrase is put together. */
    private class Sound(
        var symbol: String,
        val kind: Kind,
        val accent: Boolean = false,
        val keepsVowel: Boolean = false,
        val fromY: Boolean = false,
    ) {
        var stressed = false
        var secondary = false
        var closedE = false
    }

    private class Word(val text: String, val sounds: List<Sound>)

    private fun vowelOf(c: Char): String? = when (c) {
        'a', 'á', 'à', 'â', 'ä' -> "a"
        'e', 'é', 'è', 'ê', 'ë' -> "e"
        'i', 'í', 'ì', 'î', 'ï' -> "i"
        'o', 'ó', 'ò', 'ô', 'ö' -> "o"
        'u', 'ú', 'ù', 'û', 'ü' -> "u"
        else -> null
    }

    private fun word(raw: String): Word {
        val w = raw.lowercase()
        val s = ArrayList<Sound>()
        var i = 0
        fun at(k: Int) = w.getOrNull(i + k)
        fun front(k: Int) = at(k)?.let { it in FRONT } == true
        while (i < w.length) {
            val c = w[i]
            val vowel = vowelOf(c)
            when {
                vowel != null -> s.add(Sound(vowel, Kind.VOWEL, accent = c in "áéíóú", keepsVowel = c == 'ü'))
                c == 'y' -> when {
                    w == "y" -> s.add(Sound("i", Kind.VOWEL))
                    i == w.length - 1 && i > 0 && vowelOf(w[i - 1]) != null -> s.add(Sound("i", Kind.VOWEL, fromY = true))
                    at(1)?.let { vowelOf(it) != null } == true -> s.add(Sound("ʝ", Kind.CONSONANT))
                    else -> s.add(Sound("i", Kind.VOWEL))
                }
                c == 'h' -> s.add(Sound("", Kind.SILENT))
                c == 'c' && at(1) == 'h' -> { s.add(Sound("ʧ", Kind.CONSONANT)); i++ }
                c == 'c' -> s.add(Sound(if (front(1)) "θ" else "k", Kind.CONSONANT))
                c == 'q' -> {
                    s.add(Sound("k", Kind.CONSONANT))
                    if (at(1) == 'u' && front(2)) i++
                }
                c == 'g' && front(1) -> s.add(Sound("x", Kind.CONSONANT))
                c == 'g' && at(1) == 'u' && front(2) -> { s.add(Sound("G", Kind.CONSONANT)); i++ }
                c == 'g' -> s.add(Sound("G", Kind.CONSONANT))
                c == 'j' -> s.add(Sound("x", Kind.CONSONANT))
                c == 'l' && at(1) == 'l' -> { s.add(Sound("ʎ", Kind.CONSONANT)); i++ }
                c == 'r' && at(1) == 'r' -> { s.add(Sound("r", Kind.CONSONANT)); i++ }
                c == 'r' -> {
                    val prev = s.lastOrNull { it.kind != Kind.SILENT }?.symbol
                    val trill = s.none { it.kind != Kind.SILENT } || prev == "N" || prev == "l" || prev == "s"
                    s.add(Sound(if (trill) "r" else "ɾ", Kind.CONSONANT))
                }
                c == 'ñ' -> s.add(Sound("ɲ", Kind.CONSONANT))
                c == 'n' -> s.add(Sound("N", Kind.CONSONANT))
                c == 'b' || c == 'v' -> s.add(Sound("B", Kind.CONSONANT))
                c == 'd' -> s.add(Sound("D", Kind.CONSONANT))
                c == 'z' -> s.add(Sound("θ", Kind.CONSONANT))
                c == 'x' && w in X_AS_J -> s.add(Sound("x", Kind.CONSONANT))
                c == 'x' && i == 0 -> s.add(Sound("s", Kind.CONSONANT))
                c == 'x' -> { s.add(Sound("k", Kind.CONSONANT)); s.add(Sound("s", Kind.CONSONANT)) }
                c == 'p' && i == 0 && at(1) == 's' -> {}
                c == 'ç' -> s.add(Sound("s", Kind.CONSONANT))
                c in "fkmstwp" -> s.add(Sound(c.toString(), Kind.CONSONANT))
                c.isLetter() -> s.add(Sound(c.toString(), Kind.CONSONANT))
            }
            i++
        }
        glides(s)
        s.removeAll { it.kind == Kind.SILENT }
        stress(s, w)
        return Word(w, s)
    }

    /**
     * Unstressed i and u: before another vowel they glide (j, w), except a u after l or r or
     * written ü, which keeps its own syllable as espeak reads it; after a, e or o they fold
     * with it into one vowel. A silent h between two vowels keeps them apart.
     */
    private fun glides(s: MutableList<Sound>) {
        val last = s.lastIndex
        if (last >= 1 && s[last].fromY && s[last - 1].kind == Kind.VOWEL && s[last - 1].symbol == "u") {
            s[last] = Sound("j", Kind.GLIDE)
        }
        var k = 0
        while (k < s.size) {
            val u = s[k]
            val weak = u.kind == Kind.VOWEL && !u.accent && (u.symbol == "i" || u.symbol == "u")
            if (weak) {
                val before = s.getOrNull(k - 1)
                val after = s.getOrNull(k + 1)
                val hiatus = u.symbol == "u" && (u.keepsVowel || before?.symbol in setOf("l", "ɾ", "r"))
                if (after != null && after.kind == Kind.VOWEL && after.symbol != u.symbol && !hiatus && !u.fromY) {
                    s[k] = Sound(if (u.symbol == "i") "j" else "w", Kind.GLIDE)
                } else if (before != null && before.kind == Kind.VOWEL && before.symbol in setOf("a", "e", "o") &&
                    (after == null || after.kind != Kind.VOWEL)
                ) {
                    val fused = when (before.symbol + u.symbol) {
                        "ai" -> "I"
                        "ei" -> "A"
                        "oi" -> "oɪ"
                        "au" -> "W"
                        "eu" -> "eʊ"
                        else -> "oʊ"
                    }
                    s[k - 1] = Sound(fused, Kind.VOWEL, accent = before.accent)
                    s.removeAt(k)
                    continue
                }
            }
            k++
        }
    }

    private fun stress(s: List<Sound>, w: String) {
        val nuclei = s.indices.filter { s[it].kind == Kind.VOWEL }
        if (nuclei.isEmpty() || w in UNSTRESSED) return
        if (w.length > 7 && w.endsWith("mente") && nuclei.size >= 4) {
            // An adverb keeps its adjective's stress and adds one on -mente.
            val stem = s.subList(0, s.size - 5)
            val stemNuclei = stem.indices.filter { stem[it].kind == Kind.VOWEL }
            if (stemNuclei.isNotEmpty()) {
                val target = stemNuclei.firstOrNull { stem[it].accent } ?: defaultStress(stemNuclei, w.removeSuffix("mente"))
                stem[target].stressed = true
            }
            s[nuclei[nuclei.size - 2]].stressed = true
            s[nuclei[nuclei.size - 2]].closedE = true
            return
        }
        val target = nuclei.firstOrNull { s[it].accent } ?: defaultStress(nuclei, w)
        if (w in SECONDARY) {
            s[target].secondary = true
            return
        }
        s[target].stressed = true
        val position = nuclei.indexOf(target)
        for (i in 0..position - 2 step 2) s[nuclei[i]].secondary = true
    }

    /**
     * Words ending in a vowel, n or s stress their second-to-last syllable, the rest their last;
     * a final y after a consonant (whisky) counts as a vowel.
     */
    private fun defaultStress(nuclei: List<Int>, w: String): Int {
        if (nuclei.size == 1) return nuclei[0]
        val vowelY = w.last() == 'y' && w.length > 1 && vowelOf(w[w.length - 2]) == null
        return if (w.last() in "aeiouns" || vowelY) nuclei[nuclei.size - 2] else nuclei.last()
    }

    /** One phrase (the words between two pauses), with the sounds that depend on their neighbours. */
    private fun assemble(words: List<Word>, single: Boolean): String {
        val flat = ArrayList<Pair<Int, Sound>>()
        for ((index, word) in words.withIndex()) {
            if (single && word.text !in CONJUNCTIONS && word.sounds.none { it.stressed }) {
                // A word said on its own carries its stress, even a clitic.
                val target = word.sounds.firstOrNull { it.secondary } ?: word.sounds.firstOrNull { it.kind == Kind.VOWEL }
                target?.secondary = false
                target?.stressed = true
            }
            for (sound in word.sounds) flat.add(index to sound)
        }
        for ((k, entry) in flat.withIndex()) {
            val (index, sound) = entry
            val prev = flat.getOrNull(k - 1)?.second
            val next = flat.getOrNull(k + 1)
            when (sound.symbol) {
                "N" -> sound.symbol = when (next?.second?.symbol) {
                    "p", "B", "b" -> "m"
                    "G", "ɡ", "x" -> "ŋ"
                    else -> "n"
                }
                "B", "D", "G" -> {
                    val stop = prev == null || prev.symbol in setOf("m", "n", "ŋ", "ɲ")
                    val wordEnd = next == null || next.first != index
                    sound.symbol = when (sound.symbol) {
                        "B" -> if (stop) "b" else "β"
                        "G" -> if (stop) "ɡ" else "ɣ"
                        else -> if (stop || (wordEnd && next?.second?.kind != Kind.VOWEL && next?.second?.kind != Kind.GLIDE)) "d" else "ð"
                    }
                }
            }
        }
        val out = StringBuilder()
        for ((index, word) in words.withIndex()) {
            if (index > 0) out.append(' ')
            for ((k, sound) in word.sounds.withIndex()) {
                if (sound.stressed) out.append('ˈ') else if (sound.secondary) out.append('ˌ')
                out.append(if (sound.symbol == "e" && sound.stressed && !sound.closedE && opensE(word.sounds, k)) "ɛ" else sound.symbol)
            }
        }
        return out.toString()
    }

    /** espeak's open e: a stressed e before n (or ŋ) and another consonant (gente, tengo). */
    private fun opensE(s: List<Sound>, k: Int): Boolean {
        val a = s.getOrNull(k + 1)?.symbol ?: return false
        val b = s.getOrNull(k + 2) ?: return false
        return a in setOf("n", "ŋ") && b.kind == Kind.CONSONANT
    }
}

/** Where spaces go around words and punctuation in a phoneme string. */
internal object Spacing {
    private const val OPENING = "(“\""

    fun word(out: StringBuilder) {
        if (out.isNotEmpty() && out.last() != ' ' && out.last() !in OPENING) out.append(' ')
    }

    fun mark(out: StringBuilder, mark: String) {
        if (mark in setOf("(", "“") && out.isNotEmpty() && out.last() != ' ') out.append(' ')
        out.append(mark)
    }
}

/**
 * US English for Kokoro's misaki alphabet: the dictionary first (with the possessive and
 * plural, past and -ing forms of its words), acronyms spelled out, and rough letter rules for
 * anything else. `a`, `an` and `the` take misaki's weak forms.
 */
object English {
    private val LETTERS = mapOf(
        'a' to "ˈA", 'b' to "bˈi", 'c' to "sˈi", 'd' to "dˈi", 'e' to "ˈi", 'f' to "ˈɛf", 'g' to "ʤˈi", 'h' to "ˈAʧ", 'i' to "ˈI",
        'j' to "ʤˈA", 'k' to "kˈA", 'l' to "ˈɛl", 'm' to "ˈɛm", 'n' to "ˈɛn", 'o' to "ˈO", 'p' to "pˈi", 'q' to "kjˈu", 'r' to "ˈɑɹ",
        's' to "ˈɛs", 't' to "tˈi", 'u' to "jˈu", 'v' to "vˈi", 'w' to "dˈʌbᵊlju", 'x' to "ˈɛks", 'y' to "wˈI", 'z' to "zˈi",
    )
    private val VOWEL_SOUNDS = "aeiouAIOWYæɑɒɔəɛɜɪʊʌᵻ"
    private const val WORD = "\u0000"

    fun phonemize(sentence: String, lexicon: Lexicon?): String {
        // Words carry a leading NUL so they are told apart from punctuation below.
        val pieces = ArrayList<String>()
        for (token in Tokens.of(sentence)) {
            when (token) {
                is Tokens.Token.Word -> if (token.text[0].isDigit()) {
                    NumberWords.read(token.text, "en").split(' ').forEach { pieces.add(WORD + it) }
                } else {
                    pieces.add(WORD + token.text)
                }
                is Tokens.Token.Mark -> when (token.text) {
                    "%" -> pieces.add(WORD + "percent")
                    "€" -> pieces.add(WORD + "euros")
                    "$" -> pieces.add(WORD + "dollars")
                    "&" -> pieces.add(WORD + "and")
                    "+" -> pieces.add(WORD + "plus")
                    "@" -> pieces.add(WORD + "at")
                    "/", "-", "¿", "¡", "«", "»" -> {}
                    else -> pieces.add(token.text)
                }
            }
        }
        val spoken = pieces.map { if (it.startsWith(WORD)) word(it.substring(1), lexicon) else it }
        val out = StringBuilder()
        for ((k, piece) in pieces.withIndex()) {
            if (!piece.startsWith(WORD)) {
                Spacing.mark(out, piece)
                continue
            }
            var said = spoken[k]
            if (piece.substring(1).lowercase() == "the") {
                val next = (k + 1 until pieces.size).firstOrNull { pieces[it].startsWith(WORD) && spoken[it].isNotEmpty() }
                val vowel = next != null && spoken[next].trimStart('ˈ', 'ˌ').firstOrNull()?.let { it in VOWEL_SOUNDS } == true
                said = if (vowel) "ði" else "ðə"
            }
            if (said.isEmpty()) continue
            Spacing.word(out)
            out.append(said)
        }
        return out.toString().trim()
    }

    fun word(raw: String, lexicon: Lexicon?): String {
        val lower = raw.lowercase()
        if (lower == "a") return "ə"
        if (lower == "an") return "ən"
        if (Tokens.isAcronym(raw) && lexicon?.lookup(lower) == null) return spell(lower)
        if (lexicon != null) {
            lookupWithAffixes(lower, lexicon)?.let { return it }
            if (lower.contains('\'')) lexicon.lookup(lower.substringBefore('\''))?.let { return it }
        }
        return LetterRules.english(lower)
    }

    private fun spell(lower: String): String = lower.mapNotNull { c -> LETTERS[c] ?: if (c.isDigit()) NumberWords.english((c - '0').toLong()) else null }.joinToString(" ")

    private fun lookupWithAffixes(w: String, lex: Lexicon): String? {
        lex.lookup(w)?.let { return it }
        if (w.endsWith("'s")) lex.lookup(w.dropLast(2))?.let { return plural(it) }
        if (w.endsWith("s'")) lex.lookup(w.dropLast(2))?.let { return plural(it) }
        if (w.endsWith("es") && w.length > 4) lex.lookup(w.dropLast(2))?.let { return it + "ᵻz" }
        if (w.endsWith("s") && w.length > 3) lex.lookup(w.dropLast(1))?.let { return plural(it) }
        if (w.endsWith("ed") && w.length > 4) {
            (lex.lookup(w.dropLast(2)) ?: lex.lookup(w.dropLast(1)))?.let { return past(it) }
        }
        if (w.endsWith("ing") && w.length > 5) {
            (lex.lookup(w.dropLast(3)) ?: lex.lookup(w.dropLast(3) + "e"))?.let { return it + "ɪŋ" }
        }
        if (w.endsWith("ly") && w.length > 4) lex.lookup(w.dropLast(2))?.let { return it + "li" }
        if (w.contains('-')) {
            val parts = w.split('-').filter { it.isNotEmpty() }
            val said = parts.map { lex.lookup(it) }
            if (said.all { it != null }) return said.joinToString(" ")
        }
        return null
    }

    private fun plural(stem: String): String = when (stem.last()) {
        'p', 't', 'k', 'f', 'θ' -> stem + "s"
        's', 'z', 'ʃ', 'ʒ', 'ʧ', 'ʤ' -> stem + "ᵻz"
        else -> stem + "z"
    }

    private fun past(stem: String): String = when (stem.last()) {
        't', 'd' -> stem + "ᵻd"
        'p', 'k', 'f', 'θ', 's', 'ʃ', 'ʧ' -> stem + "t"
        else -> stem + "d"
    }
}

/** Rough English spelling rules, only for words the dictionary does not have. */
internal object LetterRules {
    private val RULES = listOf(
        "tion" to "ʃən", "sion" to "ʒən", "ture" to "ʧəɹ", "igh" to "I", "ough" to "ɔ", "augh" to "ɔ",
        "ch" to "ʧ", "sh" to "ʃ", "th" to "θ", "ph" to "f", "wh" to "w", "ck" to "k", "ng" to "ŋ", "qu" to "kw",
        "ee" to "i", "ea" to "i", "oo" to "u", "ou" to "W", "ow" to "O", "ai" to "A", "ay" to "A", "oi" to "Y", "oy" to "Y",
        "au" to "ɔ", "aw" to "ɔ", "ei" to "A", "ey" to "A", "ie" to "i", "ue" to "u", "ew" to "ju",
        "er" to "əɹ", "ar" to "ɑɹ", "or" to "ɔɹ", "ir" to "ɜɹ", "ur" to "ɜɹ",
    )
    private val SINGLE = mapOf(
        'a' to "æ", 'e' to "ɛ", 'i' to "ɪ", 'o' to "ɑ", 'u' to "ʌ", 'b' to "b", 'd' to "d", 'f' to "f", 'h' to "h", 'j' to "ʤ",
        'k' to "k", 'l' to "l", 'm' to "m", 'n' to "n", 'p' to "p", 'q' to "k", 'r' to "ɹ", 's' to "s", 't' to "t", 'v' to "v",
        'w' to "w", 'x' to "ks", 'z' to "z",
    )
    private val LONG = mapOf('a' to "A", 'e' to "i", 'i' to "I", 'o' to "O", 'u' to "ju")

    fun english(word: String): String {
        val w = word.filter { it.isLetter() }.lowercase()
        if (w.isEmpty()) return ""
        val magic = w.length >= 4 && w.last() == 'e' && w[w.length - 2] !in "aeiou" && w[w.length - 3] in "aeiou"
        val body = if (magic) w.dropLast(1) else w
        val out = StringBuilder()
        var i = 0
        while (i < body.length) {
            val rule = RULES.firstOrNull { body.startsWith(it.first, i) }
            if (rule != null) {
                out.append(rule.second)
                i += rule.first.length
                continue
            }
            val c = body[i]
            val sound = when {
                magic && i == body.length - 2 && c in "aeiou" -> LONG[c]
                c == 'c' -> if (body.getOrNull(i + 1)?.let { it in "eiy" } == true) "s" else "k"
                c == 'g' -> if (body.getOrNull(i + 1)?.let { it in "ei" } == true) "ʤ" else "ɡ"
                c == 'y' -> if (i == 0) "j" else if (i == body.length - 1) "i" else "ɪ"
                else -> SINGLE[c]
            }
            if (sound != null) out.append(sound)
            i++
        }
        val s = out.toString()
        val first = s.indexOfFirst { it in "aeiouAIOWYæɑɔəɛɜɪʊʌ" }
        return if (first < 0) s else s.substring(0, first) + "ˈ" + s.substring(first)
    }
}

/**
 * A pronunciation dictionary of `word p h o n e m e s` lines (sherpa-onnx's form of misaki's
 * US English dictionary), kept as the file's bytes plus a sorted index of its lines: about
 * 7 MB for 178,000 words, against several times that as a map of strings.
 */
class Lexicon private constructor(private val data: ByteArray, private val starts: IntArray) {
    fun lookup(word: String): String? {
        if (word.isEmpty()) return null
        val key = word.toByteArray(Charsets.UTF_8)
        var lo = 0
        var hi = starts.size - 1
        while (lo <= hi) {
            val mid = (lo + hi) ushr 1
            val c = compare(starts[mid], key)
            when {
                c < 0 -> lo = mid + 1
                c > 0 -> hi = mid - 1
                else -> return phonemes(starts[mid] + key.size + 1)
            }
        }
        return null
    }

    private fun compare(start: Int, key: ByteArray): Int {
        var i = 0
        while (true) {
            val a = data.getOrNull(start + i)?.takeIf { it != SPACE && it != NEWLINE }
            val b = key.getOrNull(i)
            if (a == null && b == null) return 0
            if (a == null) return -1
            if (b == null) return 1
            val d = (a.toInt() and 0xff) - (b.toInt() and 0xff)
            if (d != 0) return d
            i++
        }
    }

    private fun phonemes(from: Int): String {
        var end = from
        while (end < data.size && data[end] != NEWLINE) end++
        return String(data, from, end - from, Charsets.UTF_8).replace(" ", "").trim()
    }

    companion object {
        private const val SPACE = ' '.code.toByte()
        private const val NEWLINE = '\n'.code.toByte()

        fun load(file: File): Lexicon = parse(file.readBytes())

        fun parse(data: ByteArray): Lexicon {
            val lines = ArrayList<Int>()
            var at = 0
            while (at < data.size) {
                var end = at
                while (end < data.size && data[end] != NEWLINE) end++
                if (end > at && data[at] != SPACE) lines.add(at)
                at = end + 1
            }
            val sorted = lines.sortedWith { a, b -> keyCompare(data, a, b) }
            val unique = ArrayList<Int>(sorted.size)
            for (start in sorted) {
                if (unique.isEmpty() || keyCompare(data, unique.last(), start) != 0) unique.add(start)
            }
            return Lexicon(data, unique.toIntArray())
        }

        private fun keyCompare(data: ByteArray, a: Int, b: Int): Int {
            var i = 0
            while (true) {
                val x = data.getOrNull(a + i)?.takeIf { it != SPACE && it != NEWLINE }
                val y = data.getOrNull(b + i)?.takeIf { it != SPACE && it != NEWLINE }
                if (x == null && y == null) return 0
                if (x == null) return -1
                if (y == null) return 1
                val d = (x.toInt() and 0xff) - (y.toInt() and 0xff)
                if (d != 0) return d
                i++
            }
        }
    }
}
