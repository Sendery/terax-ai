package app.crynta.terax.companion

import org.json.JSONObject

/** Who does a speech function: the desktop (as before) or this phone's own model. */
enum class SpeechMode(val key: String) {
    REMOTE("remote"),
    EDGE("edge");

    companion object {
        fun of(value: String?): SpeechMode = values().firstOrNull { it.key == value } ?: REMOTE
    }
}

/**
 * The voice settings: dictation and listening (Reader and read-aloud) each remote or edge,
 * which installed model each uses, and the language the phone's recognizer listens for
 * (empty: it detects it). Remote is the default, so nothing changes until the user opts in.
 */
data class SpeechPrefs(
    val dictation: SpeechMode = SpeechMode.REMOTE,
    val listening: SpeechMode = SpeechMode.REMOTE,
    val dictationModel: String? = null,
    val listeningModel: String? = null,
    val language: String = "",
) {
    fun toJson(): JSONObject = JSONObject()
        .put("dictation", dictation.key)
        .put("listening", listening.key)
        .put("dictationModel", dictationModel ?: JSONObject.NULL)
        .put("listeningModel", listeningModel ?: JSONObject.NULL)
        .put("language", language)

    /** Applies what the settings page sends; unknown keys and values keep the current ones. */
    fun merge(patch: JSONObject, catalog: List<EdgeModel>): SpeechPrefs {
        fun model(key: String, kind: ModelKind, current: String?): String? {
            if (!patch.has(key)) return current
            val id = patch.optStringOrNull(key) ?: return null
            return id.takeIf { wanted -> catalog.any { it.id == wanted && it.kind == kind } } ?: current
        }
        return copy(
            dictation = if (patch.has("dictation")) SpeechMode.of(patch.optStringOrNull("dictation")) else dictation,
            listening = if (patch.has("listening")) SpeechMode.of(patch.optStringOrNull("listening")) else listening,
            dictationModel = model("dictationModel", ModelKind.STT, dictationModel),
            listeningModel = model("listeningModel", ModelKind.TTS, listeningModel),
            language = if (patch.has("language")) cleanLanguage(patch.optStringOrNull("language")) else language,
        )
    }

    companion object {
        /** Languages offered for the phone's dictation (Cohere Transcribe 2's); empty means detect. */
        val LANGUAGES = listOf("") + ModelCatalog.COHERE_LANGUAGES

        fun cleanLanguage(value: String?): String = value?.trim()?.lowercase()?.takeIf { it in LANGUAGES } ?: ""

        fun fromJson(json: JSONObject?): SpeechPrefs {
            if (json == null) return SpeechPrefs()
            return SpeechPrefs(
                dictation = SpeechMode.of(json.optStringOrNull("dictation")),
                listening = SpeechMode.of(json.optStringOrNull("listening")),
                dictationModel = json.optStringOrNull("dictationModel"),
                listeningModel = json.optStringOrNull("listeningModel"),
                language = cleanLanguage(json.optStringOrNull("language")),
            )
        }
    }
}

/**
 * The route of one take, the same rule as `planSpeech` on the phone page: the phone's model
 * when it was chosen and is ready (the desktop if that fails); otherwise the desktop, and the
 * phone's model when the desktop cannot do it and the model is ready.
 */
object SpeechRoute {
    data class Plan(val first: SpeechMode, val fallback: SpeechMode?)

    fun plan(mode: SpeechMode, edgeReady: Boolean): Plan = when {
        mode == SpeechMode.EDGE && edgeReady -> Plan(SpeechMode.EDGE, SpeechMode.REMOTE)
        edgeReady -> Plan(SpeechMode.REMOTE, SpeechMode.EDGE)
        else -> Plan(SpeechMode.REMOTE, null)
    }
}

/** `TeraxCompanion.speech()`: each function's choice and whether its phone model is ready. */
internal fun speechState(prefs: SpeechPrefs, dictationReady: Boolean, listeningReady: Boolean): JSONObject = JSONObject()
    .put("dictation", JSONObject().put("mode", prefs.dictation.key).put("edgeReady", dictationReady))
    .put("listening", JSONObject().put("mode", prefs.listening.key).put("edgeReady", listeningReady))
    .put("language", prefs.language)
