package app.crynta.terax.companion

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class ReleaseCheckTest {
    private fun release(
        tag: String,
        assets: List<String>,
        prerelease: Boolean = true,
        draft: Boolean = false,
        host: String = "https://github.com/Sendery/terax-ai/releases/download/",
    ): JSONObject {
        val list = JSONArray()
        for (name in assets) {
            list.put(JSONObject().put("name", name).put("browser_download_url", "$host$tag/$name"))
        }
        return JSONObject()
            .put("tag_name", tag)
            .put("draft", draft)
            .put("prerelease", prerelease)
            .put("assets", list)
    }

    @Test
    fun picksTheNewestCompanionApkAcrossReleases() {
        val releases = JSONArray()
            .put(release("v0.9.0-dev.38", listOf("Pi-Terax_0.9.0-dev.38.dmg", "Pi-Terax-Companion_0.9.0-dev.38.apk")))
            .put(release("v0.9.0-dev.40", listOf("Pi-Terax-Companion_0.9.0-dev.40.apk")))
            .put(release("v0.9.0-dev.39", listOf("Pi-Terax-Companion_0.9.0-dev.39.apk")))
        val result = ReleaseCheck.evaluate(releases, "0.9.0-dev.38")
        assertEquals(
            ReleaseCheck.Result.Available(
                "0.9.0-dev.40",
                "https://github.com/Sendery/terax-ai/releases/download/v0.9.0-dev.40/Pi-Terax-Companion_0.9.0-dev.40.apk",
                true,
            ),
            result,
        )
    }

    @Test
    fun aStableReleaseBeatsItsPreReleases() {
        val releases = JSONArray()
            .put(release("v0.9.0-dev.40", listOf("Pi-Terax-Companion_0.9.0-dev.40.apk")))
            .put(release("v0.9.0", listOf("Pi-Terax-Companion_0.9.0.apk"), prerelease = false))
        val result = ReleaseCheck.evaluate(releases, "0.9.0-dev.40") as ReleaseCheck.Result.Available
        assertEquals("0.9.0", result.version)
        assertEquals(false, result.prerelease)
    }

    @Test
    fun saysCurrentWhenNothingIsNewer() {
        val releases = JSONArray()
            .put(release("v0.9.0-dev.38", listOf("Pi-Terax-Companion_0.9.0-dev.38.apk")))
        assertEquals(ReleaseCheck.Result.Current("0.9.0-dev.38"), ReleaseCheck.evaluate(releases, "0.9.0-dev.38"))
        assertEquals(ReleaseCheck.Result.Current("0.9.0-dev.38"), ReleaseCheck.evaluate(releases, "0.9.0-dev.41"))
    }

    @Test
    fun ignoresDraftsForeignHostsMismatchedNamesAndBadTags() {
        val releases = JSONArray()
            .put(release("v0.9.0-dev.50", listOf("Pi-Terax-Companion_0.9.0-dev.50.apk"), draft = true))
            .put(release("v0.9.0-dev.51", listOf("Pi-Terax-Companion_0.9.0-dev.51.apk"), host = "https://evil.example/"))
            .put(release("v0.9.0-dev.52", listOf("Pi-Terax-Companion_0.9.0-dev.49.apk")))
            .put(release("nightly", listOf("Pi-Terax-Companion_nightly.apk")))
            .put(JSONObject().put("tag_name", JSONObject.NULL))
            .put("not an object")
        assertEquals(ReleaseCheck.Result.NoneFound, ReleaseCheck.evaluate(releases, "0.9.0-dev.38"))
        assertTrue(ReleaseCheck.apks(releases).isEmpty())
    }

    @Test
    fun anUnknownOwnVersionOffersTheNewest() {
        val releases = JSONArray()
            .put(release("v0.9.0-dev.38", listOf("Pi-Terax-Companion_0.9.0-dev.38.apk")))
        val result = ReleaseCheck.evaluate(releases, "")
        assertTrue(result is ReleaseCheck.Result.Available)
    }

    @Test
    fun jsonDescribesEachOutcome() {
        assertEquals("idle", ReleaseCheck.toJson(null, false, 0).getString("state"))
        assertEquals("checking", ReleaseCheck.toJson(ReleaseCheck.Result.NoneFound, true, 0).getString("state"))
        val available = ReleaseCheck.toJson(ReleaseCheck.Result.Available("1.0.0", "https://x/y.apk", false), false, 5)
        assertEquals("available", available.getString("state"))
        assertEquals("1.0.0", available.getString("version"))
        assertEquals(5L, available.getLong("checkedAtMs"))
        val failed = ReleaseCheck.toJson(ReleaseCheck.Result.Failed("offline"), false, 0)
        assertEquals("offline", failed.getString("message"))
    }
}
