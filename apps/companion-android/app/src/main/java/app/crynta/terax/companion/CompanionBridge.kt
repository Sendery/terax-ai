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
}
