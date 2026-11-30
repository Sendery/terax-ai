package app.crynta.terax.companion

import android.annotation.SuppressLint
import android.app.Activity
import android.net.Uri
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Gravity
import android.view.View
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceError
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.Button
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import java.io.IOException

class DesktopActivity : Activity() {
    private enum class State { CONNECTING, CONNECTED, FAILED }

    private lateinit var store: DesktopStore
    private lateinit var tailcat: Tailcat
    private lateinit var desktop: Desktop
    private lateinit var webContainer: FrameLayout
    private lateinit var statusPanel: View
    private lateinit var statusText: TextView
    private lateinit var errorPanel: View
    private lateinit var errorText: TextView
    private lateinit var logText: TextView
    private lateinit var removeButton: Button

    private val lock = Any()
    private var generation = 0
    private var forward: TailcatProcess? = null
    private var webView: WebView? = null
    private var state = State.CONNECTING
    private var resumed = false

    // A tailcat client does not find its way back to a desktop that restarted,
    // so the activity checks the desktop itself and reopens the tunnel.
    private val health = Handler(Looper.getMainLooper())
    private var healthPort = 0
    private var healthFailures = 0
    private val healthCheck = Runnable { checkHealth() }

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = DesktopStore(this)
        tailcat = Tailcat(this)
        val id = intent.getStringExtra(EXTRA_DESKTOP_ID)
        val found = if (id != null) store.find(id) else null
        if (found == null) {
            finish()
            return
        }
        desktop = found
        setContentView(buildContent())
        connect()
    }

    override fun onResume() {
        super.onResume()
        resumed = true
        webView?.onResume()
        val tunnelDead = synchronized(lock) { forward?.isAlive() != true }
        if (state == State.CONNECTED && tunnelDead) {
            connect()
        } else if (state == State.CONNECTED) {
            scheduleHealth(HEALTH_FIRST_MS)
        }
    }

    override fun onPause() {
        resumed = false
        health.removeCallbacks(healthCheck)
        webView?.onPause()
        super.onPause()
    }

    override fun onDestroy() {
        health.removeCallbacks(healthCheck)
        stopTunnel()
        destroyWebView()
        super.onDestroy()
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
            finish()
        }
        val retry = Button(this)
        retry.setText(R.string.action_retry)
        retry.setOnClickListener { connect() }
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

    private fun connect() {
        health.removeCallbacks(healthCheck)
        stopTunnel()
        destroyWebView()
        val gen = synchronized(lock) { generation }
        val target = desktop
        state = State.CONNECTING
        statusText.text = getString(R.string.desktop_connecting, displayName())
        show(statusPanel)
        val worker = Thread({ openTunnel(gen, target) }, "terax-connect")
        worker.isDaemon = true
        worker.start()
    }

    private fun openTunnel(gen: Int, target: Desktop) {
        try {
            val port = tailcat.pickFreePort()
            val process = tailcat.startForward(target.address, port)
            val adopted = synchronized(lock) {
                if (gen == generation) {
                    forward = process
                    true
                } else {
                    false
                }
            }
            if (!adopted) {
                process.kill()
                return
            }
            val api = DesktopApi(port, { !isCurrent(gen) }, { process.isAlive() })
            val result = api.hello(target.token)
            val log = if (result is ApiResult.Unreachable) process.diagnostics() else ""
            runOnUiThread { onHello(gen, port, process, result, log) }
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

    private fun onHello(
        gen: Int,
        port: Int,
        process: TailcatProcess,
        result: ApiResult<HelloResponse>,
        log: String,
    ) {
        if (!isCurrent(gen)) return
        when (result) {
            is ApiResult.Ok -> showWeb(gen, port, process)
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

    private fun showWeb(gen: Int, port: Int, process: TailcatProcess) {
        val view = createWebView(gen, port)
        webContainer.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        webView = view
        state = State.CONNECTED
        show(webContainer)
        view.loadUrl("http://$TUNNEL_HOST:$port/#t=${desktop.token}")
        view.requestFocus()
        if (!resumed) view.onPause()
        healthPort = port
        healthFailures = 0
        scheduleHealth(HEALTH_INTERVAL_MS)
        process.onExit { code ->
            val log = process.diagnostics()
            runOnUiThread { onTunnelExit(gen, code, log) }
        }
    }

    // While paused, a dead tunnel is restarted by onResume instead of being reported.
    private fun onTunnelExit(gen: Int, code: Int, log: String) {
        if (!isCurrent(gen) || !resumed) return
        showFailure(getString(R.string.desktop_tunnel_stopped, code), log, false)
    }

    private fun scheduleHealth(delayMs: Long) {
        health.removeCallbacks(healthCheck)
        if (state == State.CONNECTED && resumed) health.postDelayed(healthCheck, delayMs)
    }

    private fun checkHealth() {
        if (state != State.CONNECTED || !resumed) return
        val gen = synchronized(lock) { generation }
        val port = healthPort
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
            is ApiResult.Ok -> healthFailures = 0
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
            connect()
        } else {
            scheduleHealth(HEALTH_INTERVAL_MS)
        }
    }

    private fun showFailure(message: String, log: String, revoked: Boolean) {
        health.removeCallbacks(healthCheck)
        stopTunnel()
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

    private fun stopTunnel() {
        val old = synchronized(lock) {
            generation += 1
            val current = forward
            forward = null
            current
        }
        old?.kill()
    }

    private fun isCurrent(gen: Int): Boolean = synchronized(lock) { gen == generation }

    @SuppressLint("SetJavaScriptEnabled")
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
        view.webViewClient = TunnelClient(gen, port)
        view.webChromeClient = WebChromeClient()
        return view
    }

    private fun destroyWebView() {
        val view = webView ?: return
        webView = null
        webContainer.removeView(view)
        view.stopLoading()
        view.destroy()
    }

    private fun displayName(): String = desktop.name.ifBlank { getString(R.string.unnamed_desktop) }

    private inner class TunnelClient(private val gen: Int, private val port: Int) : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val url = request?.url ?: return true
            return !isTunnelUrl(url, port)
        }

        override fun onReceivedError(view: WebView?, request: WebResourceRequest?, error: WebResourceError?) {
            if (request?.isForMainFrame != true) return
            val reason = error?.description?.toString().orEmpty()
            webContainer.post {
                if (isCurrent(gen)) {
                    val log = synchronized(lock) { forward }?.diagnostics().orEmpty()
                    showFailure(getString(R.string.desktop_page_error, reason), log, false)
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
        private const val HEALTH_FIRST_MS = 1_000L
        private const val HEALTH_FAILURES_BEFORE_RECONNECT = 2

        private fun isTunnelUrl(url: Uri, port: Int): Boolean =
            "http".equals(url.scheme, ignoreCase = true) && url.host == TUNNEL_HOST && url.port == port
    }
}
