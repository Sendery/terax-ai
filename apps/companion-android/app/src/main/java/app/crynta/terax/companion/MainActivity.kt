package app.crynta.terax.companion

import android.annotation.SuppressLint
import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Intent
import android.content.res.Configuration
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.webkit.RenderProcessGoneDetail
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.integration.android.IntentIntegrator

/**
 * The connections screen. Its interface is a local page (assets/home) in a WebView; this
 * activity owns the data, the pairing flow and the stats poller behind it.
 */
class MainActivity : Activity(), Pairing.Listener, HomeBridge.Host {
    private lateinit var store: DesktopStore
    private lateinit var home: HomeStore
    private lateinit var poller: StatsPoller
    private lateinit var root: FrameLayout
    private var webView: WebView? = null
    private var pairing: Pairing? = null
    private var progressDialog: AlertDialog? = null
    private var progressText: TextView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = DesktopStore(this)
        home = HomeStore(this)
        poller = StatsPoller(this) { pushState() }
        root = FrameLayout(this)
        root.padForSystemInsets()
        setContentView(root)
        createWebView()
        if (savedInstanceState == null) handleViewIntent(intent)
    }

    override fun onStart() {
        super.onStart()
        poller.start()
        pushState()
    }

    override fun onResume() {
        super.onResume()
        webView?.onResume()
        poller.pollNow()
    }

    override fun onPause() {
        webView?.onPause()
        super.onPause()
    }

    override fun onStop() {
        poller.stop()
        super.onStop()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        handleViewIntent(intent)
    }

    override fun onDestroy() {
        pairing?.cancel()
        endPairing()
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
        // The page closes an open sheet first; otherwise the app goes to the background.
        view.evaluateJavascript("(window.teraxBack && window.teraxBack()) ? 1 : 0") { handled ->
            if (handled != "1") moveTaskToBack(true)
        }
    }

    override fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?) {
        if (requestCode != IntentIntegrator.REQUEST_CODE) {
            super.onActivityResult(requestCode, resultCode, data)
            return
        }
        if (resultCode != RESULT_OK || data == null) return
        val contents = IntentIntegrator.parseActivityResult(resultCode, data).contents ?: return
        handlePairingText(contents)
    }

    // ----- HomeBridge.Host -----

    override fun stateJson(): String =
        homeState(store, home, { poller.status(it) }, isSystemDark(), ClientInfo.version).toString()

    override fun updateCompanion(id: String) {
        val version = home.stats(id)?.version?.takeIf { VersionCheck.isVersion(it) } ?: return
        openCompanionDownload(this, version)
    }

    override fun openDesktop(id: String) {
        if (store.find(id) == null) return
        val intent = Intent(this, DesktopActivity::class.java)
        intent.putExtra(DesktopActivity.EXTRA_DESKTOP_ID, id)
        startActivity(intent)
    }

    override fun scanPairing() = startScan()

    override fun pastePairing() = showPasteDialog()

    override fun saveLook(id: String, look: DesktopLook) {
        if (store.find(id) == null) return
        // The order is owned by saveOrder; keep the stored one.
        home.saveLook(id, look.copy(order = home.look(id).order))
        pushState()
    }

    override fun saveOrder(ids: List<String>) {
        val known = store.list().map { it.id }.toSet()
        ids.filter { it in known }.forEachIndexed { index, id ->
            home.saveLook(id, home.look(id).copy(order = index))
        }
        pushState()
    }

    override fun removeDesktop(id: String) {
        val desktop = store.find(id) ?: return
        val name = home.look(id).name ?: displayName(desktop)
        AlertDialog.Builder(this)
            .setTitle(R.string.remove_title)
            .setMessage(getString(R.string.remove_message, name))
            .setPositiveButton(R.string.action_remove) { _, _ ->
                store.remove(id)
                home.forget(id)
                ForwardPool.get(this).forget(id)
                poller.sync()
                pushState()
            }
            .setNegativeButton(R.string.action_cancel, null)
            .show()
    }

    override fun saveAppearance(appearance: Appearance) {
        home.saveAppearance(appearance)
        pushState()
    }

    // ----- Pairing.Listener -----

    override fun onStage(pairing: Pairing, stage: Pairing.Stage) {
        if (pairing !== this.pairing) return
        progressText?.text = stageText(pairing, stage)
    }

    override fun onPaired(pairing: Pairing, desktop: Desktop) {
        if (pairing === this.pairing) endPairing()
        if (isDestroyed) return
        poller.sync()
        poller.pollNow()
        pushState()
        val message = getString(R.string.pairing_success, displayName(desktop))
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    override fun onFailed(pairing: Pairing, message: String, tailcatLog: String) {
        if (pairing !== this.pairing) return
        endPairing()
        showMessage(R.string.pairing_failed_title, message, tailcatLog)
    }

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
        view.addJavascriptInterface(HomeBridge(this), "TeraxHome")
        view.webViewClient = HomeClient()
        view.webChromeClient = WebChromeClient()
        root.addView(view, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        webView = view
        view.loadUrl(HOME_URL)
    }

    private fun pushState() {
        val view = webView ?: return
        val state = stateJson()
        view.evaluateJavascript(
            "window.teraxHomeEvent && window.teraxHomeEvent({type: \"state\", state: $state})",
            null,
        )
    }

    private fun isSystemDark(): Boolean =
        (resources.configuration.uiMode and Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES

    private inner class HomeClient : WebViewClient() {
        // The home page never navigates; anything else would reach the bridge.
        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean {
            val url = request?.url ?: return true
            return !isHomeUrl(url)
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

    // ----- Pairing UI (native dialogs over the page) -----

    private fun startScan() {
        IntentIntegrator(this)
            .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
            .setPrompt(getString(R.string.scan_prompt))
            .setOrientationLocked(false)
            .setBeepEnabled(false)
            .initiateScan()
    }

    private fun showPasteDialog() {
        val builder = AlertDialog.Builder(this)
        val context = builder.context
        val input = EditText(context)
        input.setHint(R.string.paste_hint)
        input.inputType = InputType.TYPE_CLASS_TEXT or
            InputType.TYPE_TEXT_FLAG_MULTI_LINE or
            InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS
        input.maxLines = 6
        val link = clipboardPairingLink()
        if (link != null) input.setText(link)
        val pad = dp(20)
        val frame = FrameLayout(context)
        frame.setPadding(pad, dp(8), pad, 0)
        frame.addView(input, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        builder
            .setTitle(R.string.paste_title)
            .setView(frame)
            .setPositiveButton(R.string.action_pair) { _, _ -> handlePairingText(input.text.toString()) }
            .setNegativeButton(R.string.action_cancel, null)
            .show()
    }

    private fun clipboardPairingLink(): String? {
        val clipboard = getSystemService(ClipboardManager::class.java) ?: return null
        val clip = try {
            clipboard.primaryClip
        } catch (e: RuntimeException) {
            null
        }
        if (clip == null || clip.itemCount == 0) return null
        val text = clip.getItemAt(0).coerceToText(this)?.toString().orEmpty().trim()
        return if (PairingPayloadParser.looksLikePairingLink(text)) text else null
    }

    private fun handleViewIntent(intent: Intent?) {
        if (intent == null || intent.action != Intent.ACTION_VIEW) return
        if ((intent.flags and Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return
        val text = intent.dataString ?: return
        when (val parsed = PairingPayloadParser.parse(text)) {
            is PairingParseResult.Ok -> confirmPairing(parsed.payload)
            is PairingParseResult.Invalid -> showMessage(R.string.pairing_invalid_title, parsed.reason, "")
        }
    }

    private fun handlePairingText(text: String) {
        when (val parsed = PairingPayloadParser.parse(text)) {
            is PairingParseResult.Ok -> startPairing(parsed.payload)
            is PairingParseResult.Invalid -> showMessage(R.string.pairing_invalid_title, parsed.reason, "")
        }
    }

    // A link can be opened by any app or web page, so pairing from one needs an explicit yes.
    private fun confirmPairing(payload: PairingPayload) {
        AlertDialog.Builder(this)
            .setTitle(R.string.pair_confirm_title)
            .setMessage(getString(R.string.pair_confirm_message, payloadName(payload)))
            .setPositiveButton(R.string.action_pair) { _, _ -> startPairing(payload) }
            .setNegativeButton(R.string.action_cancel, null)
            .show()
    }

    private fun startPairing(payload: PairingPayload) {
        if (pairing != null) return
        val flow = Pairing(this, payload, deviceName(), this)
        pairing = flow
        showProgress(stageText(flow, Pairing.Stage.PREPARING))
        flow.start()
    }

    private fun cancelPairing() {
        pairing?.cancel()
        endPairing()
    }

    private fun endPairing() {
        pairing = null
        progressDialog?.dismiss()
        progressDialog = null
        progressText = null
    }

    private fun stageText(pairing: Pairing, stage: Pairing.Stage): String = when (stage) {
        Pairing.Stage.PREPARING -> getString(R.string.pairing_preparing)
        Pairing.Stage.CONNECTING -> getString(R.string.pairing_connecting, payloadName(pairing.payload))
    }

    private fun showProgress(message: String) {
        val builder = AlertDialog.Builder(this)
        val context = builder.context
        val pad = dp(24)
        val text = TextView(context)
        text.text = message
        text.textSize = 16f
        val textParams = LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f)
        textParams.marginStart = dp(16)
        val row = LinearLayout(context)
        row.orientation = LinearLayout.HORIZONTAL
        row.gravity = Gravity.CENTER_VERTICAL
        row.setPadding(pad, pad, pad, dp(8))
        row.addView(ProgressBar(context), LinearLayout.LayoutParams(WRAP_CONTENT, WRAP_CONTENT))
        row.addView(text, textParams)
        val dialog = builder
            .setTitle(R.string.pairing_title)
            .setView(row)
            .setCancelable(false)
            .setNegativeButton(R.string.action_cancel) { _, _ -> cancelPairing() }
            .create()
        dialog.setCanceledOnTouchOutside(false)
        dialog.show()
        progressDialog = dialog
        progressText = text
    }

    private fun showMessage(titleRes: Int, message: String, details: String) {
        val builder = AlertDialog.Builder(this)
        val context = builder.context
        val pad = dp(24)
        val content = LinearLayout(context)
        content.orientation = LinearLayout.VERTICAL
        content.setPadding(pad, dp(12), pad, 0)
        val text = TextView(context)
        text.text = message
        text.textSize = 16f
        content.addView(text, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        if (details.isNotBlank()) {
            val log = context.logTextView()
            log.text = details
            val logParams = LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT)
            logParams.topMargin = dp(12)
            content.addView(log, logParams)
        }
        val scroll = ScrollView(context)
        scroll.addView(content, FrameLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        builder
            .setTitle(titleRes)
            .setView(scroll)
            .setPositiveButton(R.string.action_ok, null)
            .show()
    }

    private fun displayName(desktop: Desktop): String =
        desktop.name.ifBlank { getString(R.string.unnamed_desktop) }

    private fun payloadName(payload: PairingPayload): String =
        payload.desktopName.ifBlank { getString(R.string.unnamed_desktop) }

    private fun deviceName(): String {
        val maker = Build.MANUFACTURER.orEmpty().trim()
        val model = Build.MODEL.orEmpty().trim()
        val name = if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model"
        return name.trim().ifBlank { getString(R.string.device_fallback_name) }.take(MAX_DEVICE_NAME_LENGTH)
    }

    private companion object {
        const val HOME_URL = "file:///android_asset/home/index.html"
        const val MAX_DEVICE_NAME_LENGTH = 64

        fun isHomeUrl(url: Uri): Boolean =
            url.scheme == "file" && url.path == "/android_asset/home/index.html"
    }
}
