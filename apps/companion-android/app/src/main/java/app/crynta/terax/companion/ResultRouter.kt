package app.crynta.terax.companion

import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Intent
import android.content.pm.PackageManager

/**
 * Callback-style activity results and runtime permissions for a plain [Activity]. The
 * activity forwards onActivityResult and onRequestPermissionsResult here.
 */
class ResultRouter(private val activity: Activity) {
    private var nextCode = FIRST_CODE
    private val results = HashMap<Int, (Int, Intent?) -> Unit>()
    private val permissions = HashMap<Int, (Boolean) -> Unit>()

    /** Returns false (and does not call [callback]) when no app can handle [intent]. */
    fun start(intent: Intent, callback: (Int, Intent?) -> Unit): Boolean {
        val code = code()
        results[code] = callback
        return try {
            activity.startActivityForResult(intent, code)
            true
        } catch (e: ActivityNotFoundException) {
            results.remove(code)
            false
        } catch (e: SecurityException) {
            results.remove(code)
            false
        }
    }

    fun isGranted(permission: String): Boolean =
        activity.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED

    fun requestPermissions(wanted: Array<String>, callback: (Boolean) -> Unit) {
        if (wanted.all { isGranted(it) }) {
            callback(true)
            return
        }
        val code = code()
        permissions[code] = callback
        activity.requestPermissions(wanted, code)
    }

    fun onActivityResult(requestCode: Int, resultCode: Int, data: Intent?): Boolean {
        val callback = results.remove(requestCode) ?: return false
        callback(resultCode, data)
        return true
    }

    fun onRequestPermissionsResult(requestCode: Int, grantResults: IntArray): Boolean {
        val callback = permissions.remove(requestCode) ?: return false
        callback(grantResults.isNotEmpty() && grantResults.all { it == PackageManager.PERMISSION_GRANTED })
        return true
    }

    private fun code(): Int {
        val code = nextCode
        nextCode = if (nextCode >= LAST_CODE) FIRST_CODE else nextCode + 1
        return code
    }

    private companion object {
        const val FIRST_CODE = 0x4100
        const val LAST_CODE = 0x41ff
    }
}
