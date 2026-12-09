package app.crynta.terax.companion

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import org.json.JSONObject

/**
 * `window.TeraxCompanion` for the page a desktop serves (contract in
 * docs/remote-companion-ui.md). Getters answer synchronously; actions are posted to the
 * main thread.
 */
class CompanionBridge(private val host: Host) {
    interface Host {
        fun appearanceJson(): JSONObject
        fun desktopJson(): JSONObject
        fun readerPlay(request: ReaderRequest, json: String)
        fun readerControl(op: String)
        fun openHome()
        fun openSettings()
        fun speechJson(): JSONObject
        fun transcribe(request: EdgeRequest.Transcribe)
        fun speak(request: EdgeRequest.Speak)
        fun cancelSpeech(id: String)
        /** Hands `{id, type, ...}` to `window.teraxSpeechEvent`. */
        fun deliverSpeech(answer: JSONObject)
    }

    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun appearance(): String = host.appearanceJson().toString()

    @JavascriptInterface
    fun desktop(): String = host.desktopJson().toString()

    @JavascriptInterface
    fun appVersion(): String = ClientInfo.version

    @JavascriptInterface
    fun readerPlay(json: String?) {
        val request = ReaderRequest.parse(json) ?: return
        val raw = json ?: return
        main.post { host.readerPlay(request, raw) }
    }

    @JavascriptInterface
    fun readerControl(op: String?) {
        val value = op?.trim().orEmpty()
        if (ReaderOp.parse(value) == null) return
        main.post { host.readerControl(value) }
    }

    @JavascriptInterface
    fun openHome() {
        main.post { host.openHome() }
    }

    @JavascriptInterface
    fun openSettings() {
        main.post { host.openSettings() }
    }

    /** Dictation and listening: remote or edge, and whether each phone model is ready. */
    @JavascriptInterface
    fun speech(): String = host.speechJson().toString()

    /** `{id, wav: <base64 WAV>, language?}`; answered through `window.teraxSpeechEvent`. */
    @JavascriptInterface
    fun transcribe(json: String?) {
        val request = EdgeRequest.transcribe(json)
        if (request == null) {
            rejected(json)
            return
        }
        main.post { host.transcribe(request) }
    }

    /** `{id, text}`; the clip comes back as a URL on the page's own origin. */
    @JavascriptInterface
    fun speak(json: String?) {
        val request = EdgeRequest.speak(json)
        if (request == null) {
            rejected(json)
            return
        }
        main.post { host.speak(request) }
    }

    @JavascriptInterface
    fun cancelSpeech(id: String?) {
        if (!EdgeRequest.isId(id)) return
        val value = id ?: return
        main.post { host.cancelSpeech(value) }
    }

    // A malformed request still gets an answer when its id can be read, so the page does not wait.
    private fun rejected(json: String?) {
        val id = try {
            JSONObject(json ?: return).optStringOrNull("id")
        } catch (e: org.json.JSONException) {
            null
        }
        if (!EdgeRequest.isId(id)) return
        val value = id ?: return
        val answer = JSONObject().put("id", value).put("type", "error").put("message", "The request was not valid")
        main.post { host.deliverSpeech(answer) }
    }}
