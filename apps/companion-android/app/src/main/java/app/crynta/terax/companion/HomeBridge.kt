package app.crynta.terax.companion

import android.os.Handler
import android.os.Looper
import android.webkit.JavascriptInterface
import org.json.JSONArray
import org.json.JSONException
import org.json.JSONObject

/** Desktops in the order the user chose; unordered ones follow by pairing date. */
internal fun orderedDesktops(desktops: List<Desktop>, home: HomeStore): List<Pair<Desktop, DesktopLook>> =
    desktops
        .map { it to home.look(it.id) }
        .sortedWith(
            compareBy<Pair<Desktop, DesktopLook>>(
                { if (it.second.order >= 0) 0 else 1 },
                { it.second.order },
                { it.first.addedAtMs },
            )
        )

/** The JSON the home page renders: desktops with their look, status and stats, and the appearance. */
internal fun homeState(
    desktops: DesktopStore,
    home: HomeStore,
    status: (String) -> StatsPoller.Status,
    systemDark: Boolean,
    appVersion: String = "",
): JSONObject {
    val list = JSONArray()
    orderedDesktops(desktops.list(), home).forEachIndexed { position, (desktop, look) ->
        val state = status(desktop.id)
        val online = state == StatsPoller.Status.ONLINE
        val stats = home.stats(desktop.id)?.takeIf { online || look.rememberState }
        list.put(
            JSONObject()
                .put("id", desktop.id)
                .put("name", look.name ?: desktop.name)
                .put("pairedName", desktop.name)
                .put("color", look.colorOr(position))
                .put("look", look.toJson())
                .put("status", state.key)
                .put("lastSeenMs", home.lastSeenMs(desktop.id))
                .put("stats", stats?.toJson() ?: JSONObject.NULL)
                .put("update", stats?.let { updateJson(appVersion, it) } ?: JSONObject.NULL)
        )
    }
    return JSONObject()
        .put("appVersion", appVersion)
        .put("desktops", list)
        .put("appearance", home.appearance().toJson().put("systemDark", systemDark))
        .put("palette", JSONArray(DesktopLook.PALETTE))
        .put("icons", JSONArray(DesktopLook.ICONS))
        .put("themes", JSONArray(Appearance.THEMES))
        .put("uiFonts", JSONArray(Appearance.UI_FONTS))
        .put("monoFonts", JSONArray(Appearance.MONO_FONTS))
}

/**
 * What a card says about versions, from the desktop's last hello: `companion` when this app
 * should update (with the APK of the desktop's version), `desktop` when the desktop is the
 * older side. `required` when the bridge protocols differ. Null when they match or are unknown.
 */
internal fun updateJson(appVersion: String, stats: DesktopStats): JSONObject? {
    val protocol = stats.protocol.takeIf { it > 0 }
    return when (val check = VersionCheck.check(appVersion, stats.version, protocol)) {
        is VersionCheck.CompanionOlder -> JSONObject()
            .put("side", "companion")
            .put("required", check.required)
            .put("version", stats.version)
            .put("url", if (VersionCheck.isVersion(stats.version)) VersionCheck.companionApkUrl(stats.version) else JSONObject.NULL)
        is VersionCheck.DesktopOlder -> JSONObject()
            .put("side", "desktop")
            .put("required", check.required)
            .put("version", stats.version)
        else -> null
    }
}

/**
 * `window.TeraxHome`, the home page's way into the app. Methods run on a WebView thread;
 * anything touching the UI is posted to the main thread. State changes come back through
 * `window.teraxHomeEvent({type: "state", state})`.
 */
class HomeBridge(private val host: Host) {
    interface Host {
        fun stateJson(): String
        fun openDesktop(id: String)
        fun scanPairing()
        fun pastePairing()
        fun saveLook(id: String, look: DesktopLook)
        fun saveOrder(ids: List<String>)
        fun removeDesktop(id: String)
        fun saveAppearance(appearance: Appearance)
        fun updateCompanion(id: String)
    }

    private val main = Handler(Looper.getMainLooper())

    @JavascriptInterface
    fun state(): String = host.stateJson()

    @JavascriptInterface
    fun open(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.openDesktop(id) }
    }

    @JavascriptInterface
    fun scan() {
        main.post { host.scanPairing() }
    }

    @JavascriptInterface
    fun paste() {
        main.post { host.pastePairing() }
    }

    @JavascriptInterface
    fun saveLook(id: String?, json: String?) {
        if (id.isNullOrEmpty()) return
        val look = DesktopLook.fromJson(parse(json) ?: return)
        main.post { host.saveLook(id, look) }
    }

    @JavascriptInterface
    fun saveOrder(json: String?) {
        val array = try {
            JSONArray(json ?: return)
        } catch (e: JSONException) {
            return
        }
        val ids = (0 until array.length()).mapNotNull { array.optString(it, "").ifEmpty { null } }
        main.post { host.saveOrder(ids) }
    }

    @JavascriptInterface
    fun remove(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.removeDesktop(id) }
    }

    @JavascriptInterface
    fun updateCompanion(id: String?) {
        if (id.isNullOrEmpty()) return
        main.post { host.updateCompanion(id) }
    }

    @JavascriptInterface
    fun saveAppearance(json: String?) {
        val appearance = Appearance.fromJson(parse(json) ?: return)
        main.post { host.saveAppearance(appearance) }
    }

    private fun parse(json: String?): JSONObject? = try {
        if (json == null) null else JSONObject(json)
    } catch (e: JSONException) {
        null
    }
}
