package app.crynta.terax.companion

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.Context
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Bundle
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.FrameLayout
import org.json.JSONArray
import org.json.JSONObject

/**
 * Settings, reachable from the connections screen and from inside a desktop. Its interface
 * is a local page (assets/home/settings.html); this activity owns what it changes: the app's
 * appearance and the update check.
 */
class SettingsActivity : Activity(), SettingsBridge.Host {
    private lateinit var store: DesktopStore
    private lateinit var home: HomeStore
    private lateinit var models: ModelManager
    private lateinit var root: FrameLayout
    private var webView: WebView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = DesktopStore(this)
        home = HomeStore(this)
        models = ModelManager.get(this)
        root = FrameLayout(this)
        root.padForSystemInsets()
        setContentView(root)
        createWebView()
        UpdateCheckState.listen(this) { pushState() }
        models.listen(this) { pushState() }
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
        pushState()
    }

    override fun onPause() {
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        UpdateCheckState.listen(this, null)
        models.listen(this, null)
        webView?.let {
            root.removeView(it)
            it.destroy()
        }
        webView = null
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        pushState()
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val view = webView
        if (view == null) {
            finish()
            return
        }
        view.evaluateJavascript("(window.teraxBack && window.teraxBack()) ? 1 : 0") { handled ->
            if (handled != "1") finish()
        }
    }

    // ----- SettingsBridge.Host -----

    override fun stateJson(): String {
        val problem = EdgeSpeech.nativeProblem(this)
        return settingsState(store, home, isSystemDark(), ClientInfo.version, UpdateCheckState.json())
            .put("models", models.json(problem == null, problem))
            .put("speech", speechSettingsJson())
            .put("freeBytes", models.freeBytes())
            .toString()
    }

    override fun saveAppearance(appearance: Appearance) {
        home.saveAppearance(appearance)
        pushState()
    }

    override fun checkForUpdate() {
        UpdateCheckState.start()
        pushState()
    }

    override fun installUpdate() {
        val found = UpdateCheckState.result as? ReleaseCheck.Result.Available ?: return
        openApkDownload(this, found.url)
    }

    override fun installDesktopVersion(id: String) {
        val version = home.stats(id)?.version?.takeIf { VersionCheck.isVersion(it) } ?: return
        openCompanionDownload(this, version)
    }

    override fun saveSpeech(patch: JSONObject) {
        home.saveSpeech(home.speech().merge(patch, ModelCatalog.ALL))
        pushState()
    }

    /** The voice choices with what each function would use on the phone right now. */
    private fun speechSettingsJson(): JSONObject {
        val prefs = home.speech()
        val speech = EdgeSpeech.get(this)
        return prefs.toJson()
            .put("languages", JSONArray(SpeechPrefs.LANGUAGES))
            .put("dictationUses", speech.modelFor(ModelKind.STT, prefs.dictationModel)?.id ?: JSONObject.NULL)
            .put("listeningUses", speech.modelFor(ModelKind.TTS, prefs.listeningModel)?.id ?: JSONObject.NULL)
    }

    override fun installModel(id: String) {
        if (EdgeSpeech.nativeProblem(this) != null) return
        models.install(id)
    }

    override fun cancelModel(id: String) = models.cancel(id)

    override fun uninstallModel(id: String) {
        val model = ModelCatalog.find(id) ?: return
        AlertDialog.Builder(this)
            .setTitle(R.string.model_uninstall_title)
            .setMessage(getString(R.string.model_uninstall_message, model.title))
            .setPositiveButton(R.string.model_uninstall) { _, _ ->
                models.uninstall(id) { EdgeSpeech.get(this).release(it) }
            }
            .setNegativeButton(R.string.action_cancel, null)
            .show()
    }

    override fun close() = finish()

    // ----- Web view -----

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createWebView() {
        val view = WebView(this)
        view.setBackgroundColor(getColor(R.color.background))
        val settings = view.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        settings.textZoom = 100
        view.addJavascriptInterface(SettingsBridge(this), "TeraxSettings")
        view.webViewClient = SettingsClient()
        view.webChromeClient = WebChromeClient()
        root.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        webView = view
        view.loadUrl(SETTINGS_URL)
    }

    private fun pushState() {
        val view = webView ?: return
        val state = stateJson()
        view.evaluateJavascript(
            "window.teraxSettingsEvent && window.teraxSettingsEvent({type: \"state\", state: $state})",
            null,
        )
    }

    private fun isSystemDark(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private inner class SettingsClient : WebViewClient() {
        // The settings page never navigates; anything else would reach the bridge.
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val url = request?.url ?: return true
            return !isSettingsUrl(url)
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            pushState()
        }

        override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
            root.post {
                webView?.let { root.removeView(it) }
                webView = null
                if (!isDestroyed) createWebView()
            }
            return true
        }
    }

    companion object {
        private const val SETTINGS_URL = "file:///android_asset/home/settings.html"

        private fun isSettingsUrl(url: Uri): Boolean =
            url.scheme == "file" && url.path == "/android_asset/home/settings.html"

        fun open(context: Context) {
            context.startActivity(
                Intent(context, SettingsActivity::class.java).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP)
            )
        }
    }
}

/**
 * The update check, kept for the process so leaving and reopening Settings shows the last
 * answer instead of asking GitHub again. One check runs at a time.
 */
object UpdateCheckState {
    @Volatile
    var result: ReleaseCheck.Result? = null
        private set

    @Volatile
    private var checking = false

    @Volatile
    private var checkedAtMs = 0L

    private val main = android.os.Handler(android.os.Looper.getMainLooper())
    private var owner: Any? = null
    private var listener: (() -> Unit)? = null

    /** One listener at a time (the visible Settings screen); null removes [owner]'s. */
    fun listen(owner: Any, listener: (() -> Unit)?) {
        if (listener == null) {
            if (this.owner === owner) {
                this.owner = null
                this.listener = null
            }
            return
        }
        this.owner = owner
        this.listener = listener
    }

    fun json() = ReleaseCheck.toJson(result, checking, checkedAtMs)

    fun start() {
        if (checking) return
        checking = true
        val worker = Thread({
            val answer = ReleaseCheck.check(ClientInfo.version)
            main.post {
                result = answer
                checking = false
                checkedAtMs = System.currentTimeMillis()
                listener?.invoke()
            }
        }, "terax-update-check")
        worker.isDaemon = true
        worker.start()
    }
}
