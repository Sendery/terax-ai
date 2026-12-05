package app.crynta.terax.companion

import android.Manifest
import android.net.Uri
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView

/**
 * Microphone for getUserMedia (dictation in the page) and the file chooser. Only the tunnel
 * origin of the current desktop gets the microphone; camera streams are never granted.
 */
class DesktopChromeClient(
    private val router: ResultRouter,
    private val chooser: FileChooser,
    private val isTrustedOrigin: (Uri) -> Boolean,
) : WebChromeClient() {

    override fun onPermissionRequest(request: PermissionRequest) {
        val wanted = request.resources.filter { it == PermissionRequest.RESOURCE_AUDIO_CAPTURE }
        if (wanted.isEmpty() || !isTrustedOrigin(request.origin)) {
            request.deny()
            return
        }
        router.requestPermissions(arrayOf(Manifest.permission.RECORD_AUDIO)) { granted ->
            if (granted) request.grant(wanted.toTypedArray()) else request.deny()
        }
    }

    override fun onShowFileChooser(
        webView: WebView?,
        filePathCallback: ValueCallback<Array<Uri>>?,
        fileChooserParams: FileChooserParams?,
    ): Boolean {
        if (filePathCallback == null || fileChooserParams == null) return false
        return chooser.open(filePathCallback, fileChooserParams)
    }
}
