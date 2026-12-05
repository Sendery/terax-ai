package app.crynta.terax.companion

import android.os.Handler
import android.os.Looper

/**
 * Carries Reader events from the service to the desktop page that is on screen. The latest
 * event is kept so a page that comes back (screen unlocked, activity resumed) can jump to the
 * segment that is playing. Everything runs on the main thread.
 */
object ReaderEvents {
    private val main = Handler(Looper.getMainLooper())
    private var latest: ReaderEvent? = null
    private var listenerDesktop: String? = null
    private var listener: ((ReaderEvent) -> Unit)? = null

    val hasListener: Boolean get() = listener != null

    fun publish(event: ReaderEvent) {
        if (Looper.myLooper() != Looper.getMainLooper()) {
            main.post { publish(event) }
            return
        }
        // A mark is delivered once; the replayed copy only carries the position.
        latest = event.copy(mark = false)
        if (event.desktopId == listenerDesktop) listener?.invoke(event)
    }

    fun attach(desktopId: String, callback: (ReaderEvent) -> Unit) {
        listenerDesktop = desktopId
        listener = callback
        latest?.takeIf { it.desktopId == desktopId }?.let(callback)
    }

    fun detach(callback: (ReaderEvent) -> Unit) {
        if (listener !== callback) return
        listener = null
        listenerDesktop = null
    }
}
