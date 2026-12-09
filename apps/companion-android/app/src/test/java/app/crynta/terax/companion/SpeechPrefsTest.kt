package app.crynta.terax.companion

import java.util.Base64
import org.json.JSONObject
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class SpeechPrefsTest {
    @Test
    fun remoteIsTheDefault() {
        assertEquals(SpeechPrefs(SpeechMode.REMOTE, SpeechMode.REMOTE, null, null, ""), SpeechPrefs.fromJson(null))
        assertEquals(SpeechPrefs(), SpeechPrefs.fromJson(JSONObject().put("dictation", "cloud").put("language", "xx")))
    }

    @Test
    fun roundTrips() {
        val prefs = SpeechPrefs(SpeechMode.EDGE, SpeechMode.REMOTE, ModelCatalog.COHERE_NANO.id, ModelCatalog.KITTEN_NANO.id, "es")
        assertEquals(prefs, SpeechPrefs.fromJson(JSONObject(prefs.toJson().toString())))
    }

    @Test
    fun mergeTakesOnlyWhatIsValid() {
        val start = SpeechPrefs()
        val merged = start.merge(
            JSONObject()
                .put("dictation", "edge")
                .put("dictationModel", ModelCatalog.KITTEN_NANO.id) // a voice is not a dictation model
                .put("listeningModel", ModelCatalog.KITTEN_NANO.id)
                .put("language", "EN"),
            ModelCatalog.ALL,
        )
        assertEquals(SpeechMode.EDGE, merged.dictation)
        assertEquals(SpeechMode.REMOTE, merged.listening)
        assertNull(merged.dictationModel)
        assertEquals(ModelCatalog.KITTEN_NANO.id, merged.listeningModel)
        assertEquals("en", merged.language)
        // Catalan was offered with the old models; Cohere Transcribe 2 does not take it.
        assertEquals("", merged.merge(JSONObject().put("language", "ca"), ModelCatalog.ALL).language)
        assertEquals(merged, merged.merge(JSONObject(), ModelCatalog.ALL))
        assertNull(merged.merge(JSONObject().put("listeningModel", JSONObject.NULL), ModelCatalog.ALL).listeningModel)
    }

    @Test
    fun routesFollowTheChoiceAndFallBack() {
        assertEquals(SpeechRoute.Plan(SpeechMode.EDGE, SpeechMode.REMOTE), SpeechRoute.plan(SpeechMode.EDGE, true))
        assertEquals(SpeechRoute.Plan(SpeechMode.REMOTE, null), SpeechRoute.plan(SpeechMode.EDGE, false))
        assertEquals(SpeechRoute.Plan(SpeechMode.REMOTE, SpeechMode.EDGE), SpeechRoute.plan(SpeechMode.REMOTE, true))
        assertEquals(SpeechRoute.Plan(SpeechMode.REMOTE, null), SpeechRoute.plan(SpeechMode.REMOTE, false))
    }

    @Test
    fun theStateThePageReads() {
        val json = speechState(SpeechPrefs(dictation = SpeechMode.EDGE, language = "es"), dictationReady = true, listeningReady = false)
        assertEquals("edge", json.getJSONObject("dictation").getString("mode"))
        assertTrue(json.getJSONObject("dictation").getBoolean("edgeReady"))
        assertEquals("remote", json.getJSONObject("listening").getString("mode"))
        assertEquals("es", json.getString("language"))
    }

    @Test
    fun parsesThePageRequests() {
        val wav = Wav.encode(Pcm(FloatArray(160), 16_000))
        val encoded = Base64.getEncoder().encodeToString(wav)
        val transcribe = EdgeRequest.transcribe(JSONObject().put("id", "s1x").put("wav", encoded).put("language", "es").toString())!!
        assertEquals("s1x", transcribe.id)
        assertArrayEquals(wav, transcribe.wav)
        assertEquals("es", transcribe.language)
        assertNull(EdgeRequest.transcribe(JSONObject().put("id", "s1").put("wav", encoded).put("language", "zz").toString())!!.language)
        assertNull(EdgeRequest.transcribe(JSONObject().put("id", "../x").put("wav", encoded).toString()))
        assertNull(EdgeRequest.transcribe(JSONObject().put("id", "s1").put("wav", "%%%").toString()))
        assertNull(EdgeRequest.transcribe(JSONObject().put("id", "s1").put("wav", "").toString()))
        assertNull(EdgeRequest.transcribe("not json"))

        val speak = EdgeRequest.speak(JSONObject().put("id", "s2").put("text", "  hola ".padEnd(5000, 'a')).toString())!!
        assertEquals(EdgeRequest.MAX_SPEAK_CHARS, speak.text.length)
        assertTrue(speak.text.startsWith("hola"))
        assertNull(EdgeRequest.speak(JSONObject().put("id", "s2").put("text", "   ").toString()))
    }

    @Test
    fun clipPathsCarryOnlyIds() {
        assertEquals("/__companion/speech/s9.wav", EdgeRequest.clipPath("s9"))
        assertEquals("s9", EdgeRequest.clipId("/__companion/speech/s9.wav"))
        assertNull(EdgeRequest.clipId("/__companion/speech/../x.wav"))
        assertNull(EdgeRequest.clipId("/__companion/speech/s9.mp3"))
        assertNull(EdgeRequest.clipId("/api/media/s9.wav"))
        assertNull(EdgeRequest.clipId(null))
    }
}
