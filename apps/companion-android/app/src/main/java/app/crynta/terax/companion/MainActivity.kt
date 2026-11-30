package app.crynta.terax.companion

import android.app.Activity
import android.app.AlertDialog
import android.content.ClipboardManager
import android.content.Intent
import android.os.Build
import android.os.Bundle
import android.text.InputType
import android.view.Gravity
import android.view.View
import android.view.ViewGroup
import android.view.ViewGroup.LayoutParams.MATCH_PARENT
import android.view.ViewGroup.LayoutParams.WRAP_CONTENT
import android.widget.BaseAdapter
import android.widget.Button
import android.widget.EditText
import android.widget.FrameLayout
import android.widget.LinearLayout
import android.widget.ListView
import android.widget.ProgressBar
import android.widget.ScrollView
import android.widget.TextView
import android.widget.Toast
import com.google.zxing.integration.android.IntentIntegrator

class MainActivity : Activity(), Pairing.Listener {
    private lateinit var store: DesktopStore
    private val adapter = DesktopAdapter()
    private var pairing: Pairing? = null
    private var progressDialog: AlertDialog? = null
    private var progressText: TextView? = null

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        store = DesktopStore(this)
        setContentView(buildContent())
        if (savedInstanceState == null) handleViewIntent(intent)
    }

    override fun onResume() {
        super.onResume()
        refresh()
    }

    override fun onNewIntent(intent: Intent?) {
        super.onNewIntent(intent)
        handleViewIntent(intent)
    }

    override fun onDestroy() {
        pairing?.cancel()
        endPairing()
        super.onDestroy()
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

    override fun onStage(pairing: Pairing, stage: Pairing.Stage) {
        if (pairing !== this.pairing) return
        progressText?.text = stageText(pairing, stage)
    }

    override fun onPaired(pairing: Pairing, desktop: Desktop) {
        if (pairing === this.pairing) endPairing()
        if (isDestroyed) return
        refresh()
        val message = getString(R.string.pairing_success, displayName(desktop))
        Toast.makeText(this, message, Toast.LENGTH_SHORT).show()
    }

    override fun onFailed(pairing: Pairing, message: String, tailcatLog: String) {
        if (pairing !== this.pairing) return
        endPairing()
        showMessage(R.string.pairing_failed_title, message, tailcatLog)
    }

    private fun buildContent(): View {
        val pad = dp(16)
        val root = LinearLayout(this)
        root.orientation = LinearLayout.VERTICAL
        root.setPadding(pad, pad, pad, pad)
        root.padForSystemInsets()

        val title = TextView(this)
        title.setText(R.string.app_name)
        title.textSize = 24f
        root.addView(title, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))

        val list = ListView(this)
        list.adapter = adapter
        list.setOnItemClickListener { _, _, position, _ -> openDesktop(adapter.items[position]) }
        list.setOnItemLongClickListener { _, _, position, _ ->
            confirmRemove(adapter.items[position])
            true
        }
        val empty = TextView(this)
        empty.setText(R.string.main_empty)
        empty.gravity = Gravity.CENTER
        empty.textSize = 16f
        val listArea = FrameLayout(this)
        listArea.addView(list, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        listArea.addView(empty, FrameLayout.LayoutParams(MATCH_PARENT, MATCH_PARENT))
        list.emptyView = empty
        val listParams = LinearLayout.LayoutParams(MATCH_PARENT, 0, 1f)
        listParams.topMargin = pad
        listParams.bottomMargin = pad
        root.addView(listArea, listParams)

        val scan = Button(this)
        scan.setText(R.string.action_scan)
        scan.setOnClickListener { startScan() }
        val paste = Button(this)
        paste.setText(R.string.action_paste)
        paste.setOnClickListener { showPasteDialog() }
        val buttons = LinearLayout(this)
        buttons.orientation = LinearLayout.HORIZONTAL
        buttons.addView(scan, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        buttons.addView(paste, LinearLayout.LayoutParams(0, WRAP_CONTENT, 1f))
        root.addView(buttons, LinearLayout.LayoutParams(MATCH_PARENT, WRAP_CONTENT))
        return root
    }

    private fun refresh() {
        adapter.items = store.list()
    }

    private fun openDesktop(desktop: Desktop) {
        val intent = Intent(this, DesktopActivity::class.java)
        intent.putExtra(DesktopActivity.EXTRA_DESKTOP_ID, desktop.id)
        startActivity(intent)
    }

    private fun confirmRemove(desktop: Desktop) {
        AlertDialog.Builder(this)
            .setTitle(R.string.remove_title)
            .setMessage(getString(R.string.remove_message, displayName(desktop)))
            .setPositiveButton(R.string.action_remove) { _, _ ->
                store.remove(desktop.id)
                refresh()
            }
            .setNegativeButton(R.string.action_cancel, null)
            .show()
    }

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

    private fun shortAddress(address: String): String =
        if (address.length > ADDRESS_PREFIX_LENGTH) address.take(ADDRESS_PREFIX_LENGTH) + "..." else address

    private fun deviceName(): String {
        val maker = Build.MANUFACTURER.orEmpty().trim()
        val model = Build.MODEL.orEmpty().trim()
        val name = if (model.startsWith(maker, ignoreCase = true)) model else "$maker $model"
        return name.trim().ifBlank { getString(R.string.device_fallback_name) }.take(MAX_DEVICE_NAME_LENGTH)
    }

    private inner class DesktopAdapter : BaseAdapter() {
        var items: List<Desktop> = emptyList()
            set(value) {
                field = value
                notifyDataSetChanged()
            }

        override fun getCount(): Int = items.size

        override fun getItem(position: Int): Any = items[position]

        override fun getItemId(position: Int): Long = position.toLong()

        override fun getView(position: Int, convertView: View?, parent: ViewGroup?): View {
            val row = convertView
                ?: layoutInflater.inflate(android.R.layout.simple_list_item_2, parent, false)
            val desktop = items[position]
            row.findViewById<TextView>(android.R.id.text1).text = displayName(desktop)
            row.findViewById<TextView>(android.R.id.text2).text = shortAddress(desktop.address)
            return row
        }
    }

    private companion object {
        const val ADDRESS_PREFIX_LENGTH = 12
        const val MAX_DEVICE_NAME_LENGTH = 64
    }
}
