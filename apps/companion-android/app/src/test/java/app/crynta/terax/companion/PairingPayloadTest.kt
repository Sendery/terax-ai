package app.crynta.terax.companion

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class PairingPayloadTest {
    private val address = "tc" + "Ab0_-".repeat(28)
    private val code = "0123456789abcdef0123456789abcdef"

    private fun link(
        version: String = "1",
        address: String = this.address,
        code: String = this.code,
        name: String? = "Studio%20Mac",
    ): String {
        val base = "terax://pair?v=$version&a=$address&c=$code"
        return if (name == null) base else "$base&n=$name"
    }

    private fun parseOk(text: String): PairingPayload {
        val result = PairingPayloadParser.parse(text)
        assertTrue("expected Ok but was $result", result is PairingParseResult.Ok)
        return (result as PairingParseResult.Ok).payload
    }

    private fun assertInvalid(text: String) {
        val result = PairingPayloadParser.parse(text)
        assertTrue("expected Invalid but was $result", result is PairingParseResult.Invalid)
    }

    @Test
    fun parsesValidLink() {
        val payload = parseOk(link())
        assertEquals(address, payload.address)
        assertEquals(code, payload.code)
        assertEquals("Studio Mac", payload.desktopName)
    }

    @Test
    fun decodesUtf8AndPlusInName() {
        assertEquals("Andr\u00e9s MBP", parseOk(link(name = "Andr%C3%A9s+MBP")).desktopName)
    }

    @Test
    fun trimsSurroundingWhitespace() {
        assertEquals(code, parseOk("  " + link() + "\n").code)
    }

    @Test
    fun acceptsUppercaseSchemeAndHost() {
        val text = link().replaceFirst("terax://pair", "TERAX://PAIR")
        assertEquals(address, parseOk(text).address)
    }

    @Test
    fun nameIsOptional() {
        assertEquals("", parseOk(link(name = null)).desktopName)
    }

    @Test
    fun capsVeryLongNames() {
        assertEquals(80, parseOk(link(name = "x".repeat(200))).desktopName.length)
    }

    @Test
    fun ignoresUnknownParametersAndKeepsTheFirstDuplicate() {
        val other = "f".repeat(32)
        assertEquals(code, parseOk(link() + "&extra=1&c=$other").code)
    }

    @Test
    fun rejectsOtherSchemeOrHost() {
        assertInvalid(link().replaceFirst("terax://", "https://"))
        assertInvalid(link().replaceFirst("terax://pair", "terax://unpair"))
        assertInvalid(link().replaceFirst("terax://pair", "terax:pair"))
    }

    @Test
    fun rejectsMissingOrUnsupportedVersion() {
        assertInvalid(link(version = "2"))
        assertInvalid("terax://pair?a=$address&c=$code")
        assertInvalid("terax://pair")
    }

    @Test
    fun rejectsInvalidAddress() {
        assertInvalid(link(address = "xx" + "A".repeat(120)))
        assertInvalid(link(address = "tcshort"))
        assertInvalid(link(address = "tc" + "A".repeat(60) + "!"))
        assertInvalid(link(address = "tc" + "A".repeat(2000)))
        assertInvalid("terax://pair?v=1&c=$code")
    }

    @Test
    fun rejectsInvalidCode() {
        assertInvalid(link(code = code.uppercase()))
        assertInvalid(link(code = code.dropLast(1)))
        assertInvalid(link(code = code + "0"))
        assertInvalid(link(code = "g".repeat(32)))
        assertInvalid("terax://pair?v=1&a=$address")
    }

    @Test
    fun rejectsGarbage() {
        assertInvalid("")
        assertInvalid("hello world")
        assertInvalid(address)
        assertInvalid(link(name = "%zz"))
    }

    @Test
    fun validatesAddressesOnTheirOwn() {
        assertTrue(PairingPayloadParser.isValidAddress(address))
        assertFalse(PairingPayloadParser.isValidAddress(""))
        assertFalse(PairingPayloadParser.isValidAddress("$address\n"))
        assertFalse(PairingPayloadParser.isValidAddress("--key=/tmp/x"))
    }

    @Test
    fun recognizesPairingLinks() {
        assertTrue(PairingPayloadParser.looksLikePairingLink(" " + link()))
        assertFalse(PairingPayloadParser.looksLikePairingLink("https://example.com"))
    }
}
