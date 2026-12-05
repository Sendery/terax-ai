package app.crynta.terax.companion

import android.Manifest
import android.app.Activity
import android.content.ClipData
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.provider.MediaStore
import android.webkit.ValueCallback
import android.webkit.WebChromeClient.FileChooserParams
import androidx.core.content.FileProvider
import java.io.File

/**
 * Answers `<input type=file>` in the desktop page. `capture` opens the camera; otherwise the
 * photo picker (images only, Android 13+) or the document picker, with multiple selection
 * when the input allows it. The callback is always called exactly once.
 */
class FileChooser(private val activity: Activity, private val router: ResultRouter) {

    fun open(callback: ValueCallback<Array<Uri>>, params: FileChooserParams): Boolean {
        val types = acceptTypes(params)
        val imagesOnly = types.isNotEmpty() && types.all { it.startsWith("image/") }
        if (params.isCaptureEnabled && (imagesOnly || types.isEmpty())) {
            capture(callback)
        } else {
            pick(callback, types, imagesOnly, params.mode == FileChooserParams.MODE_OPEN_MULTIPLE)
        }
        return true
    }

    private fun capture(callback: ValueCallback<Array<Uri>>) {
        // The QR scanner library declares CAMERA, so the camera app needs it granted to us too.
        router.requestPermissions(arrayOf(Manifest.permission.CAMERA)) { granted ->
            if (!granted) {
                callback.onReceiveValue(null)
                return@requestPermissions
            }
            val dir = File(activity.cacheDir, CAPTURE_DIR)
            if (!dir.isDirectory) dir.mkdirs()
            dir.listFiles()?.filter { System.currentTimeMillis() - it.lastModified() > STALE_MS }?.forEach { it.delete() }
            val file = File(dir, "photo-${System.currentTimeMillis()}.jpg")
            val uri = FileProvider.getUriForFile(activity, authority(activity), file)
            val intent = Intent(MediaStore.ACTION_IMAGE_CAPTURE)
                .putExtra(MediaStore.EXTRA_OUTPUT, uri)
                .addFlags(Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_READ_URI_PERMISSION)
            intent.clipData = ClipData.newRawUri("", uri)
            val started = router.start(intent) { code, _ ->
                if (code == Activity.RESULT_OK && file.length() > 0) {
                    callback.onReceiveValue(arrayOf(uri))
                } else {
                    file.delete()
                    callback.onReceiveValue(null)
                }
            }
            if (!started) callback.onReceiveValue(null)
        }
    }

    private fun pick(callback: ValueCallback<Array<Uri>>, types: List<String>, imagesOnly: Boolean, multiple: Boolean) {
        val intent = if (imagesOnly && Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            Intent(MediaStore.ACTION_PICK_IMAGES).apply {
                if (multiple) putExtra(MediaStore.EXTRA_PICK_IMAGES_MAX, minOf(MAX_PICK, MediaStore.getPickImagesMaxLimit()))
                if (types.size == 1 && types[0] != "image/*") type = types[0]
            }
        } else {
            Intent(Intent.ACTION_OPEN_DOCUMENT).apply {
                addCategory(Intent.CATEGORY_OPENABLE)
                type = if (types.size == 1) types[0] else "*/*"
                if (types.size > 1) putExtra(Intent.EXTRA_MIME_TYPES, types.toTypedArray())
                putExtra(Intent.EXTRA_ALLOW_MULTIPLE, multiple)
            }
        }
        val started = router.start(intent) { code, data ->
            callback.onReceiveValue(if (code == Activity.RESULT_OK) urisOf(data) else null)
        }
        if (!started) callback.onReceiveValue(null)
    }

    private fun urisOf(data: Intent?): Array<Uri>? {
        if (data == null) return null
        val clip = data.clipData
        val uris = ArrayList<Uri>()
        if (clip != null) {
            for (i in 0 until clip.itemCount) clip.getItemAt(i).uri?.let { uris.add(it) }
        }
        if (uris.isEmpty()) data.data?.let { uris.add(it) }
        return if (uris.isEmpty()) null else uris.toTypedArray()
    }

    private fun acceptTypes(params: FileChooserParams): List<String> =
        params.acceptTypes.orEmpty()
            .flatMap { it.split(',') }
            .map { it.trim().lowercase() }
            .filter { it.contains('/') }
            .distinct()

    companion object {
        private const val CAPTURE_DIR = "captures"
        private const val MAX_PICK = 10
        private const val STALE_MS = 24 * 60 * 60_000L

        fun authority(activity: Activity): String = activity.packageName + ".files"
    }
}
