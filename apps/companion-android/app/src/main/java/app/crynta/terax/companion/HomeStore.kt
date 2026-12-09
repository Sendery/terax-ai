package app.crynta.terax.companion

import android.content.Context
import org.json.JSONException
import org.json.JSONObject

/**
 * Everything the home screen keeps per desktop besides the pairing itself: the card
 * customisation, the last stats seen, when it was last online and the local port its
 * forward used, plus the app's appearance and voice settings.
 */
class HomeStore(context: Context) {
    private val prefs = context.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun look(id: String): DesktopLook = DesktopLook.fromJson(readJson(KEY_LOOK + id))

    fun saveLook(id: String, look: DesktopLook) {
        prefs.edit().putString(KEY_LOOK + id, look.toJson().toString()).apply()
    }

    fun stats(id: String): DesktopStats? = DesktopStats.fromJson(readJson(KEY_STATS + id))

    fun saveStats(id: String, stats: DesktopStats) {
        prefs.edit()
            .putString(KEY_STATS + id, stats.toJson().toString())
            .putLong(KEY_SEEN + id, stats.updatedAtMs)
            .apply()
    }

    fun lastSeenMs(id: String): Long = prefs.getLong(KEY_SEEN + id, 0L)

    fun lastPort(id: String): Int = prefs.getInt(KEY_PORT + id, 0)

    fun savePort(id: String, port: Int) {
        prefs.edit().putInt(KEY_PORT + id, port).apply()
    }

    fun appearance(): Appearance = Appearance.fromJson(readJson(KEY_APPEARANCE))

    fun saveAppearance(appearance: Appearance) {
        prefs.edit().putString(KEY_APPEARANCE, appearance.toJson().toString()).apply()
    }

    fun speech(): SpeechPrefs = SpeechPrefs.fromJson(readJson(KEY_SPEECH))

    fun saveSpeech(speech: SpeechPrefs) {
        prefs.edit().putString(KEY_SPEECH, speech.toJson().toString()).apply()
    }

    fun forget(id: String) {
        prefs.edit()
            .remove(KEY_LOOK + id)
            .remove(KEY_STATS + id)
            .remove(KEY_SEEN + id)
            .remove(KEY_PORT + id)
            .apply()
    }

    private fun readJson(key: String): JSONObject? {
        val raw = prefs.getString(key, null) ?: return null
        return try {
            JSONObject(raw)
        } catch (e: JSONException) {
            null
        }
    }

    private companion object {
        const val PREFS = "home"
        const val KEY_LOOK = "look:"
        const val KEY_STATS = "stats:"
        const val KEY_SEEN = "seen:"
        const val KEY_PORT = "port:"
        const val KEY_APPEARANCE = "appearance"
        const val KEY_SPEECH = "speech"
    }
}
