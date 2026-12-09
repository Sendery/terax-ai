package app.crynta.terax.companion

import android.app.Activity
import android.app.AlertDialog
import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import android.widget.Toast

/**
 * Opens the companion APK of [version] in the browser, which downloads it and hands it to the
 * system installer. Installing in-app would need REQUEST_INSTALL_PACKAGES and a FileProvider.
 */
fun openCompanionDownload(activity: Activity, version: String) {
    openApkDownload(activity, VersionCheck.companionApkUrl(version))
}

/** Opens an APK URL of this repository's releases in the browser. */
fun openApkDownload(activity: Activity, url: String) {
    val intent = Intent(Intent.ACTION_VIEW, Uri.parse(url))
        .addCategory(Intent.CATEGORY_BROWSABLE)
    try {
        activity.startActivity(intent)
    } catch (e: ActivityNotFoundException) {
        Toast.makeText(activity, R.string.update_no_browser, Toast.LENGTH_LONG).show()
    }
}

/**
 * Says what a desktop's hello means for versions, once per desktop version per process: an
 * older companion gets a dialog with the download, an older desktop a short note.
 */
object UpdatePrompt {
    private val shown = mutableSetOf<String>()

    fun offer(activity: Activity, desktopId: String, desktopName: String, hello: HelloResponse) {
        val check = VersionCheck.check(ClientInfo.version, hello.version, hello.protocol.takeIf { it > 0 })
        if (check is VersionCheck.Same || check is VersionCheck.Unknown) return
        if (!shown.add("$desktopId@${hello.version}")) return
        val desktopVersion = hello.version.ifEmpty { "?" }
        when (check) {
            is VersionCheck.CompanionOlder -> {
                val message = activity.getString(
                    if (check.required) R.string.update_companion_required else R.string.update_companion_available,
                    desktopName,
                    desktopVersion,
                    ClientInfo.version,
                )
                val builder = AlertDialog.Builder(activity)
                    .setTitle(R.string.update_companion_title)
                    .setMessage(message)
                    .setNegativeButton(R.string.update_later, null)
                if (VersionCheck.isVersion(hello.version)) {
                    builder.setPositiveButton(R.string.update_companion_download) { _, _ ->
                        openCompanionDownload(activity, hello.version)
                    }
                }
                builder.show()
            }
            is VersionCheck.DesktopOlder -> {
                val message = activity.getString(
                    if (check.required) R.string.update_desktop_required else R.string.update_desktop_available,
                    desktopName,
                    desktopVersion,
                    ClientInfo.version,
                )
                Toast.makeText(activity, message, Toast.LENGTH_LONG).show()
            }
            else -> Unit
        }
    }
}
