package app.crynta.terax.companion

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class ReaderModelTest {
    private fun segment(index: Int, key: String = "s$index") =
        JSONObject().put("index", index).put("key", key).put("text", "Sentence $index.")

    private fun request(
        docId: String = "doc_1",
        voiceKey: String = "kokoro-af",
        speed: Double = 1.2,
        start: Int = 3,
        segments: List<JSONObject> = (2..5).map { segment(it) },
    ): String = JSONObject()
        .put("docId", docId)
        .put("title", "Remote access")
        .put("voiceKey", voiceKey)
        .put("speed", speed)
        .put("start", start)
        .put("segments", JSONArray(segments))
        .toString()

    @Test
    fun theEngineIsTheDesktopUnlessThePageAsksForThePhone() {
        assertEquals(SpeechMode.REMOTE, ReaderRequest.parse(request())!!.engine)
        val edge = JSONObject(request()).put("engine", "edge").toString()
        assertEquals(SpeechMode.EDGE, ReaderRequest.parse(edge)!!.engine)
        val odd = JSONObject(request()).put("engine", "cloud").toString()
        assertEquals(SpeechMode.REMOTE, ReaderRequest.parse(odd)!!.engine)
    }

    @Test
    fun parsesAPlayRequest() {
        val parsed = ReaderRequest.parse(request())
        assertNotNull(parsed)
        parsed!!
        assertEquals("doc_1", parsed.docId)
        assertEquals("kokoro-af", parsed.voiceKey)
        assertEquals(1.2f, parsed.speed, 1e-6f)
        assertEquals(4, parsed.segments.size)
        assertEquals(1, parsed.positionOf(parsed.start))
    }

    @Test
    fun startBetweenSegmentsPicksTheNextOne() {
        val parsed = ReaderRequest.parse(request(segments = listOf(segment(0), segment(4), segment(8))))!!
        assertEquals(1, parsed.positionOf(3))
        assertEquals(0, parsed.positionOf(99))
    }

    @Test
    fun rejectsIdsThatCouldEscapeThePath() {
        assertNull(ReaderRequest.parse(request(docId = "../etc")))
        assertNull(ReaderRequest.parse(request(voiceKey = "a/b")))
        assertNull(ReaderRequest.parse(request(segments = listOf(segment(0, "x.wav")))))
        assertNull(ReaderRequest.parse("not json"))
        assertNull(ReaderRequest.parse(null))
    }

    @Test
    fun dropsBadSegmentsButKeepsTheRest() {
        val parsed = ReaderRequest.parse(request(segments = listOf(segment(0, "ok"), segment(1, "bad key"))))!!
        assertEquals(listOf("ok"), parsed.segments.map { it.key })
    }

    @Test
    fun speedAcceptsMultipliersAndPercentages() {
        assertEquals(1.2f, ReaderRequest.normalizeSpeed(1.2), 1e-6f)
        assertEquals(1.5f, ReaderRequest.normalizeSpeed(150.0), 1e-6f)
        assertEquals(0.5f, ReaderRequest.normalizeSpeed(0.1), 1e-6f)
        assertEquals(3.0f, ReaderRequest.normalizeSpeed(900.0), 1e-6f)
        assertEquals(1.0f, ReaderRequest.normalizeSpeed(-1.0), 1e-6f)
    }

    @Test
    fun parsesControlOps() {
        assertEquals(ReaderOp.Pause, ReaderOp.parse("pause"))
        assertEquals(ReaderOp.Resume, ReaderOp.parse("resume"))
        assertEquals(ReaderOp.Next, ReaderOp.parse(" NEXT "))
        assertEquals(ReaderOp.Previous, ReaderOp.parse("previous"))
        assertEquals(ReaderOp.Stop, ReaderOp.parse("stop"))
        assertEquals(ReaderOp.Speed(1.2f), ReaderOp.parse("speed:120"))
        assertNull(ReaderOp.parse("speed:fast"))
        assertNull(ReaderOp.parse("rewind"))
        assertNull(ReaderOp.parse(null))
    }

    @Test
    fun parsesForgetOnlyForADocumentId() {
        assertEquals(ReaderOp.Forget("0123456789ab"), ReaderOp.parse("forget:0123456789ab"))
        assertNull(ReaderOp.parse("forget:"))
        assertNull(ReaderOp.parse("forget:../../etc"))
        assertNull(ReaderOp.parse("forget:0123456789abcdef"))
    }

    @Test
    fun headsetTapsMapToActions() {
        assertNull(ReaderOp.forTaps(0))
        assertEquals(ReaderOp.Toggle, ReaderOp.forTaps(1))
        assertEquals(ReaderOp.Mark, ReaderOp.forTaps(2))
        assertEquals(ReaderOp.Previous, ReaderOp.forTaps(3))
        assertEquals(ReaderOp.Previous, ReaderOp.forTaps(5))
    }

    @Test
    fun speedCyclesAndLabels() {
        assertEquals(1.2f, ReaderOp.nextSpeed(1.0f), 1e-6f)
        assertEquals(0.8f, ReaderOp.nextSpeed(2.0f), 1e-6f)
        assertEquals(1.0f, ReaderOp.nextSpeed(0.9f), 1e-6f)
        assertEquals("1.2x", ReaderOp.speedLabel(1.2f))
        assertEquals("1x", ReaderOp.speedLabel(1.0f))
        assertEquals("2x", ReaderOp.speedLabel(2.0f))
    }

    @Test
    fun eventJsonFollowsTheContract() {
        val plain = ReaderEvent("d", "doc", 4, true, 1500L).toJson()
        assertEquals(4, plain.getInt("segmentIndex"))
        assertTrue(plain.getBoolean("playing"))
        assertEquals(1500L, plain.getLong("positionMs"))
        assertFalse(plain.has("mark"))
        val marked = ReaderEvent("d", "doc", 4, false, 0L, mark = true).toJson()
        assertTrue(marked.getBoolean("mark"))
    }
}
