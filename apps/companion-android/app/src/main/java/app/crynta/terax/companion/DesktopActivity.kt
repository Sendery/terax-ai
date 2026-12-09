package app.crynta.terax.companion

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebResourceResponse
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.io.IOException
import org.json.JSONObject

/**
 * One desktop's page, served by that desktop through its forward. The forward comes from
 * [ForwardPool], so a forward the home screen already opened is reused, and the Reader
 * service can keep it alive after this activity is gone.
 */
class DesktopActivity : Activity(), CompanionBridge.Host {
    private enum class State { CONNECTING, CONNECTED, FAILED }

    private lateinit var store: DesktopStore
    private lateinit var home: HomeStore
    private lateinit var pool: ForwardPool
    private lateinit var desktop: Desktop
    private lateinit var router: ResultRouter
    private lateinit var webContainer: FrameLayout
    private lateinit var statusPanel: View
    private lateinit var statusText: TextView
    private lateinit var errorPanel: View
    private lateinit var errorText: TextView
    private lateinit var logText: TextView
    private lateinit var removeButton: Button

    private val holder = "desktop@" + System.identityHashCode(this)
    private val lock = Any()
    private var generation = 0
    private var webView: WebView? = null
    private var webPort = 0
    private var state = State.CONNECTING
    private var resumed = false

    // A tailcat client does not find its way back to a desktop that restarted,
    // so the activity checks the desktop itself and reopens the tunnel.
    private val health = Handler(Looper.getMainLooper())
    private var healthFailures = 0
    private val healthCheck = Runnable { checkHealth() }

    private val readerListener: (ReaderEvent) -> Unit = { event -> deliverReaderEvent(event) }
    @Volatile
    private var edge: EdgeRequests? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = DesktopStore(this)
        home = HomeStore(this)
        pool = ForwardPool.get(this)
        router = ResultRouter(this)
        val found = intent.getStringExtra(EXTRA_DESKTOP_ID)?.let { store.find(it) }
        if (found == null) {
            finish()
            return
        }
        desktop = found
        setContentView(buildContent())
        connect(restart = false)
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        val id = intent?.getStringExtra(EXTRA_DESKTOP_ID) ?: return
        if (::desktop.isInitialized && id != desktop.id) {
            setIntent(intent)
            recreate()
        }
    }

    override fun onResume() {
        super.onResume()
        if (!::desktop.isInitialized) return
        resumed = true
        webView?.onResume()
        ReaderEvents.attach(desktop.id, readerListener)
        // Settings may have changed the appearance while this page was hidden.
        webView?.evaluateJavascript("window.teraxAppearanceChanged && window.teraxAppearanceChanged()", null)
        if (state == State.CONNECTED && !pool.isAlive(desktop.id)) {
            connect(restart = false)
        } else if (state == State.CONNECTED) {
            scheduleHealth(HEALTH_FIRST_MS)
        }
    }

    override fun onPause() {
        resumed = false
        ReaderEvents.detach(readerListener)
        health.removeCallbacks(healthCheck)
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        edge?.shutdown()
        edge = null
        health.removeCallbacks(healthCheck)
        bumpGeneration()
        if (::webContainer.isInitialized) destroyWebView()
        if (::desktop.isInitialized) pool.release(desktop.id, holder)
        super.onDestroy()
    }

    override fun onConfigurationChanged(newConfig: Configuration) {
        super.onConfigurationChanged(newConfig)
        // Lets a page in "system" mode follow the phone; the page reads appearance() again.
        webView?.evaluateJavascript("window.teraxAppearanceChanged && window.teraxAppearanceChanged()", null)
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (!router.onActivityResult(requestCode, resultCode, data)) {
            super.onActivityResult(requestCode, resultCode, data)
        }
    }

    override fun onRequestPermissionsResult(requestCode: Int, permissions: Array<out String>, grantResults: IntArray) {
        if (!router.onRequestPermissionsResult(requestCode, grantResults)) {
            super.onRequestPermissionsResult(requestCode, permissions, grantResults)
        }
    }

    @Deprecated("Deprecated in Java")
    override fun onBackPressed() {
        val view = webView
        if (state != State.CONNECTED || view == null) {
            finish()
            return
        }
        // The page closes its own open panel first, then history, then the app.
        view.evaluateJavascript("(window.teraxBack && window.teraxBack()) ? 1 : 0") { handled ->
            if (handled == "1" || webView !== view) return@evaluateJavascript
            if (view.canGoBack()) view.goBack() else finish()
        }
    }

    // ----- CompanionBridge.Host -----

    override fun appearanceJson(): JSONObject =
        home.appearance().toJson().put("systemDark", isSystemDark())

    override fun desktopJson(): JSONObject {
        val ordered = orderedDesktops(store.list(), home)
        val position = ordered.indexOfFirst { it.first.id == desktop.id }.coerceAtLeast(0)
        val look = home.look(desktop.id)
        return JSONObject()
            .put("id", desktop.id)
            .put("name", look.name ?: displayName())
            .put("color", look.colorOr(position))
            .put("icon", look.icon)
            .put("initials", look.initials ?: JSONObject.NULL)
    }

    override fun readerPlay(request: ReaderRequest, json: String) {
        val start = Runnable {
            try {
                startForegroundService(ReaderService.playIntent(this, desktop.id, json))
            } catch (e: IllegalStateException) {
                // Not allowed from the background; the page can try again once visible.
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU &&
            !router.isGranted(Manifest.permission.POST_NOTIFICATIONS)
        ) {
            // Media notifications show without it, but some devices hide the controls.
            router.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS)) { start.run() }
        } else {
            start.run()
        }
    }

    override fun readerControl(op: String) {
        if (!ReaderService.running) return
        try {
            startService(ReaderService.controlIntent(this, op))
        } catch (e: IllegalStateException) {
        }
    }

    private fun openExternal(url: Uri) {
        try {
            startActivity(Intent(Intent.ACTION_VIEW, url).addCategory(Intent.CATEGORY_BROWSABLE))
        } catch (e: android.content.ActivityNotFoundException) {
            android.widget.Toast.makeText(this, R.string.no_app_for_link, android.widget.Toast.LENGTH_SHORT).show()
        }
    }

    override fun openHome() {
        startActivity(
            Intent(this, MainActivity::class.java)
                .addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        )
        finish()
    }

    override fun openSettings() = SettingsActivity.open(this)

    override fun speechJson(): JSONObject {
        val prefs = home.speech()
        val speech = EdgeSpeech.get(this)
        return speechState(
            prefs,
            speech.isReady(ModelKind.STT, prefs.dictationModel),
            speech.isReady(ModelKind.TTS, prefs.listeningModel),
        )
    }

    private fun edgeRequests(): EdgeRequests =
        edge ?: EdgeRequests(this) { answer -> runOnUiThread { deliverSpeech(answer) } }.also { edge = it }

    override fun transcribe(request: EdgeRequest.Transcribe) = edgeRequests().transcribe(request)

    override fun speak(request: EdgeRequest.Speak) = edgeRequests().speak(request)

    override fun cancelSpeech(id: String) {
        edge?.cancel(id)
    }

    override fun deliverSpeech(answer: JSONObject) {
        val view = webView ?: return
        if (state != State.CONNECTED) return
        view.evaluateJavascript("window.teraxSpeechEvent && window.teraxSpeechEvent($answer)", null)
    }

    // ----- Connection -----

    private fun buildContent(): View {
        val pad = dp(24)
        val root = FrameLayout(this)
        root.padForSystemInsets()

        webContainer = FrameLayout(this)
        root.addView(webContainer, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

        statusText = TextView(this)
        statusText.gravity = Gravity.CENTER
        statusText.textSize = 16f
        val statusTextParams = LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT)
        statusTextParams.topMargin = dp(16)
        val status = LinearLayout(this)
        status.orientation = LinearLayout.VERTICAL
        status.gravity = Gravity.CENTER
        status.setPadding(pad, pad, pad, pad)
        status.addView(ProgressBar(this), LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        status.addView(statusText, statusTextParams)
        statusPanel = status
        root.addView(status, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))

        errorText = TextView(this)
        errorText.textSize = 16f
        logText = logTextView()
        val scroll = ScrollView(this)
        scroll.addView(logText, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        val scrollParams = LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f)
        scrollParams.topMargin = dp(12)
        scrollParams.bottomMargin = dp(12)

        removeButton = Button(this)
        removeButton.setText(R.string.action_remove_desktop)
        removeButton.setOnClickListener {
            store.remove(desktop.id)
            home.forget(desktop.id)
            pool.forget(desktop.id)
            finish()
        }
        val retry = Button(this)
        retry.setText(R.string.action_retry)
        retry.setOnClickListener { connect(restart = true) }
        val close = Button(this)
        close.setText(R.string.action_close)
        close.setOnClickListener { finish() }
        val buttons = LinearLayout(this)
        buttons.orientation = LinearLayout.HORIZONTAL
        buttons.addView(retry, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        buttons.addView(close, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))

        val error = LinearLayout(this)
        error.orientation = LinearLayout.VERTICAL
        error.setPadding(pad, pad, pad, pad)
        error.addView(errorText, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        error.addView(scroll, scrollParams)
        error.addView(removeButton, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        error.addView(buttons, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        errorPanel = error
        root.addView(error, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        return root
    }

    private fun connect(restart: Boolean) {
        health.removeCallbacks(healthCheck)
        bumpGeneration()
        destroyWebView()
        val gen = synchronized(lock) { generation }
        val target = desktop
        state = State.CONNECTING
        statusText.text = getString(R.string.desktop_connecting, displayName())
        show(statusPanel)
        val worker = Thread({ openTunnel(gen, target, restart) }, "terax-connect")
        worker.isDaemon = true
        worker.start()
    }

    private fun openTunnel(gen: Int, target: Desktop, restart: Boolean) {
        try {
            if (restart) pool.restart(target.id)
            var port = pool.acquireNow(target, holder)
            if (!isCurrent(gen)) return
            // A forward shared with the home screen may predate a desktop restart, and a
            // tailcat client does not find its way back: try it briefly, then start afresh.
            var result = DesktopApi(port, { !isCurrent(gen) }, { pool.isAlive(target.id) }, REUSE_WINDOW_MS)
                .hello(target.token)
            if (result is ApiResult.Unreachable && !restart) {
                pool.restart(target.id)
                port = pool.acquireNow(target, holder)
                if (!isCurrent(gen)) return
                result = DesktopApi(port, { !isCurrent(gen) }, { pool.isAlive(target.id) })
                    .hello(target.token)
            }
            val log = if (result is ApiResult.Unreachable) pool.diagnostics(target.id) else ""
            runOnUiThread { onHello(gen, port, result, log) }
        } catch (e: TailcatException) {
            reportFailure(gen, e.message ?: getString(R.string.desktop_tunnel_failed), e.log)
        } catch (e: IOException) {
            reportFailure(gen, getString(R.string.desktop_tunnel_failed), e.message.orEmpty())
        }
    }

    private fun reportFailure(gen: Int, message: String, log: String) {
        runOnUiThread {
            if (isCurrent(gen)) showFailure(message, log, false)
        }
    }

    private fun onHello(gen: Int, port: Int, result: ApiResult<HelloResponse>, log: String) {
        if (!isCurrent(gen)) return
        when (result) {
            is ApiResult.Ok -> {
                pool.reportHealth(desktop.id, true)
                showWeb(gen, port)
                UpdatePrompt.offer(this, desktop.id, displayName(), result.value)
            }
            is ApiResult.HttpError -> {
                if (result.status == HTTP_UNAUTHORIZED) {
                    showFailure(getString(R.string.desktop_revoked, displayName()), "", true)
                } else {
                    showFailure(result.message, log, false)
                }
            }
            is ApiResult.Unreachable -> showFailure(result.message, log, false)
            is ApiResult.Cancelled -> Unit
        }
    }

    private fun showWeb(gen: Int, port: Int) {
        val view = createWebView(gen, port)
        webContainer.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        webView = view
        webPort = port
        state = State.CONNECTED
        show(webContainer)
        view.loadUrl("http://$TUNNEL_HOST:$port/#t=${desktop.token}&d=${Uri.encode(desktop.id)}")
        view.requestFocus()
        if (!resumed) view.onPause()
        healthFailures = 0
        scheduleHealth(HEALTH_INTERVAL_MS)
    }

    private fun scheduleHealth(delayMs: Long) {
        health.removeCallbacks(healthCheck)
        if (state == State.CONNECTED && resumed) health.postDelayed(healthCheck, delayMs)
    }

    private fun checkHealth() {
        if (state != State.CONNECTED || !resumed) return
        val gen = synchronized(lock) { generation }
        val port = webPort
        val token = desktop.token
        val worker = Thread({
            val result = DesktopApi(port, { !isCurrent(gen) }, { true }, 0L).hello(token)
            runOnUiThread { onHealth(gen, result) }
        }, "terax-health")
        worker.isDaemon = true
        worker.start()
    }

    private fun onHealth(gen: Int, result: ApiResult<HelloResponse>) {
        if (!isCurrent(gen) || state != State.CONNECTED) return
        when (result) {
            is ApiResult.Ok -> {
                healthFailures = 0
                pool.reportHealth(desktop.id, true)
            }
            is ApiResult.HttpError -> {
                if (result.status == HTTP_UNAUTHORIZED) {
                    showFailure(getString(R.string.desktop_revoked, displayName()), "", true)
                    return
                }
                healthFailures = 0
            }
            is ApiResult.Unreachable -> healthFailures += 1
            is ApiResult.Cancelled -> return
        }
        if (healthFailures >= HEALTH_FAILURES_BEFORE_RECONNECT) {
            connect(restart = true)
        } else {
            scheduleHealth(HEALTH_INTERVAL_MS)
        }
    }

    private fun showFailure(message: String, log: String, revoked: Boolean) {
        health.removeCallbacks(healthCheck)
        bumpGeneration()
        destroyWebView()
        state = State.FAILED
        errorText.text = message
        logText.text = if (revoked) "" else log.ifBlank { getString(R.string.log_empty) }
        removeButton.visibility = if (revoked) View.VISIBLE else View.GONE
        show(errorPanel)
    }

    private fun show(panel: View) {
        for (candidate in listOf(webContainer, statusPanel, errorPanel)) {
            candidate.visibility = if (candidate === panel) View.VISIBLE else View.GONE
        }
    }

    private fun bumpGeneration() {
        synchronized(lock) { generation += 1 }
    }

    private fun isCurrent(gen: Int): Boolean = synchronized(lock) { gen == generation }

    // ----- Web view -----

    @SuppressLint("SetJavaScriptEnabled", "JavascriptInterface")
    private fun createWebView(gen: Int, port: Int): WebView {
        val view = WebView(this)
        val settings = view.settings
        settings.javaScriptEnabled = true
        settings.domStorageEnabled = true
        settings.setSupportZoom(true)
        settings.builtInZoomControls = true
        settings.displayZoomControls = false
        settings.mediaPlaybackRequiresUserGesture = true
        settings.allowFileAccess = false
        settings.allowContentAccess = false
        // The page scales a whole terminal grid to the screen width; the default
        // 8px floor would push wide terminals off the right edge.
        settings.minimumFontSize = 1
        settings.minimumLogicalFontSize = 1
        settings.textZoom = 100
        view.addJavascriptInterface(CompanionBridge(this), "TeraxCompanion")
        view.webViewClient = TunnelClient(gen, port)
        view.webChromeClient = DesktopChromeClient(router, FileChooser(this, router)) { origin ->
            isTunnelUrl(origin, port)
        }
        return view
    }

    private fun destroyWebView() {
        val view = webView ?: return
        webView = null
        webContainer.removeView(view)
        view.stopLoading()
        view.destroy()
    }

    private fun deliverReaderEvent(event: ReaderEvent) {
        val view = webView ?: return
        if (state != State.CONNECTED) return
        view.evaluateJavascript(
            "window.teraxReaderEvent && window.teraxReaderEvent(${event.toJson()})",
            null,
        )
    }

    private fun isSystemDark(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private fun displayName(): String =
        home.look(desktop.id).name ?: desktop.name.ifBlank { getString(R.string.unnamed_desktop) }

    private inner class TunnelClient(private val gen: Int, private val port: Int) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val url = request?.url ?: return true
            if (isTunnelUrl(url, port)) return false
            // A link in a Pi-Terax reply: the phone's browser opens it, the page stays.
            if (request.hasGesture() && isExternalLink(url)) openExternal(url)
            return true
        }

        // Clips the phone's own voice rendered, served on the page's origin so it fetches them
        // like the desktop's audio. Only ids this activity rendered exist.
        override fun shouldInterceptRequest(view: WebView?, request: WebResourceRequest?): WebResourceResponse? {
            val url = request?.url ?: return null
            if (!isTunnelUrl(url, port) || request.method != "GET") return null
            val id = EdgeRequest.clipId(url.path) ?: return null
            val file = edge?.clip(id)
                ?: return WebResourceResponse("text/plain", "utf-8", 404, "Not Found", NO_STORE, java.io.ByteArrayInputStream(ByteArray(0)))
            return WebResourceResponse("audio/wav", null, 200, "OK", NO_STORE, java.io.FileInputStream(file))
        }

        override fun onPageFinished(view: WebView?, url: String?) {
            // A page that loads while a reading plays jumps to the segment that sounds.
            if (isCurrent(gen) && resumed) ReaderEvents.attach(desktop.id, readerListener)
        }

        override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
            if (request?.isForMainFrame != true) return
            val reason = error?.description?.toString().orEmpty()
            webContainer.post {
                if (isCurrent(gen)) {
                    showFailure(getString(R.string.desktop_page_error, reason), pool.diagnostics(desktop.id), false)
                }
            }
        }

        // Returning true keeps the app alive when the renderer process dies; the dead view is replaced.
        override fun onRenderProcessGone(view: WebView?, detail: RenderProcessGoneDetail?): Boolean {
            webContainer.post {
                if (isCurrent(gen)) showFailure(getString(R.string.desktop_renderer_gone), "", false)
            }
            return true
        }
    }

    companion object {
        const val EXTRA_DESKTOP_ID = "desktop_id"
        private const val TUNNEL_HOST = "127.0.0.1"
        private const val HTTP_UNAUTHORIZED = 401
        private const val HEALTH_INTERVAL_MS = 10_000L
        private const val REUSE_WINDOW_MS = 10_000L
        private const val HEALTH_FIRST_MS = 1_000L
        private const val HEALTH_FAILURES_BEFORE_RECONNECT = 2
        private val NO_STORE = mapOf("Cache-Control" to "no-store")

        private fun isTunnelUrl(url: Uri?, port: Int): Boolean =
            url != null && "http".equals(url.scheme, ignoreCase = true) && url.host == TUNNEL_HOST && url.port == port

        /** Web and mail links only; nothing that could reach the tunnel or an app's private scheme. */
        internal fun isExternalLink(url: Uri): Boolean {
            val scheme = url.scheme?.lowercase() ?: return false
            return when (scheme) {
                "https", "http" -> !url.host.isNullOrBlank() && url.host != TUNNEL_HOST
                "mailto" -> true
                else -> false
            }
        }
    }
}
