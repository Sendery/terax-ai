package app.crynta.terax.companion

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/**
 * What Settings shows about the desktops: each one's name, the Pi-Terax version it reported
 * in its last hello, when that was, and what the versions mean (the same `update` object as a
 * card on the connections screen).
 */
internal fun settingsDesktops(desktops: DesktopStore, home: HomeStore, appVersion: String): JSONArray {
    val list = JSONArray()
    for ((desktop, look) in orderedDesktops(desktops.list(), home)) {
        val stats = home.stats(desktop.id)
        val version = stats?.version?.takeIf { VersionCheck.isVersion(it) }
        list.put(
            JSONObject()
                .put("id", desktop.id)
                .put("name", look.name ?: desktop.name)
                .put("version", version ?: JSONObject.NULL)
                .put("lastSeenMs", home.lastSeenMs(desktop.id))
                .put("update", stats?.let { updateJson(appVersion, it) } ?: JSONObject.NULL)
        )
    }
    return list
}

/** The parts of the settings state that do not depend on Android: versions and appearance. */
internal fun settingsState(
    desktops: DesktopStore,
    home: HomeStore,
    systemDark: Boolean,
    appVersion: String,
    update: JSONObject,
): JSONObject = JSONObject()
    .put("appVersion", appVersion)
    .put("desktops", settingsDesktops(desktops, home, appVersion))
    .put("update", update)
    .put("appearance", home.appearance().toJson().put("systemDark", systemDark))
    .put("themes", JSONArray(Appearance.THEMES))
    .put("uiFonts", JSONArray(Appearance.UI_FONTS))
    .put("monoFonts", JSONArray(Appearance.MONO_FONTS))

/**
 * `window.TeraxSettings`, the settings page's way into the app (assets/home/settings.html).
 * Methods run on a WebView thread; anything else is posted to the main thread. State comes
 * back through `window.teraxSettingsEvent({type: "state", state})`.
 */
class SettingsBridge(private val host: Host) {
    interface Host {
        fun stateJson(): String
        fun saveAppearance(appearance: Appearance)
        fun checkForUpdate()
        fun installUpdate()
        fun installDesktopVersion(id: String)
        fun saveSpeech(patch: JSONObject)
        fun installModel(id: String)
        fun cancelModel(id: String)
        fun uninstallModel(id: String)
        fun close()
    }

    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun state(): String = host.stateJson()

    @JavascriptInterface
    fun saveAppearance(json: String?) {
        val appearance = Appearance.fromJson(parse(json) ?: return)
        main.post { host.saveAppearance(appearance) }
    }

    @JavascriptInterface
    fun checkUpdate() {
        main.post { host.checkForUpdate() }
    }

    @JavascriptInterface
    fun installUpdate() {
        main.post { host.installUpdate() }
    }

    @JavascriptInterface
    fun installDesktopVersion(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.installDesktopVersion(id) }
    }

    @JavascriptInterface
    fun saveSpeech(json: String?) {
        val patch = parse(json) ?: return
        main.post { host.saveSpeech(patch) }
    }

    @JavascriptInterface
    fun installModel(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.installModel(id) }
    }

    @JavascriptInterface
    fun cancelModel(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.cancelModel(id) }
    }

    @JavascriptInterface
    fun uninstallModel(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.uninstallModel(id) }
    }

    @JavascriptInterface
    fun close() {
        main.post { host.close() }
    }

    private fun parse(json: String?): JSONObject? = try {
        if (json == null) null else JSONObject(json)
    } catch (e: JSONException) {
        null
    }
}
