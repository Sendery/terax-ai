package app.crynta.terax.companion

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.io.IOException
import java.util.concurrent.atomic.AtomicBoolean

class Pairing(
    context: Context,
    val payload: PairingPayload,
    private val deviceName: String,
    private val listener: Listener,
) {
    enum class Stage { PREPARING, CONNECTING }

    interface Listener {
        fun onStage(pairing: Pairing, stage: Stage)
        fun onPaired(pairing: Pairing, desktop: Desktop)
        fun onFailed(pairing: Pairing, message: String, tailcatLog: String)
    }

    private val appContext = context.applicationContext
    private val mainHandler = Handler(Looper.getMainLooper())
    private val cancelled = AtomicBoolean(false)
    private val lock = Any()
    private var forward: TailcatProcess? = null
    private var api: DesktopApi? = null

    fun start() {
        val worker = Thread({ execute() }, "terax-pairing")
        worker.isDaemon = true
        worker.start()
    }

    fun cancel() {
        cancelled.set(true)
        val (process, client) = synchronized(lock) { Pair(forward, api) }
        process?.kill()
        if (client != null) {
            Thread({ client.abort() }, "terax-pairing-abort").start()
        }
    }

    private fun execute() {
        val tailcat = Tailcat(appContext)
        var started: TailcatProcess? = null
        try {
            report(Stage.PREPARING)
            val clientKey = tailcat.ensureClientKey()
            if (cancelled.get()) return
            report(Stage.CONNECTING)
            val port = tailcat.pickFreePort()
            val process = tailcat.startForward(payload.address, port)
            started = process
            val client = DesktopApi(port, { cancelled.get() }, { process.isAlive() })
            synchronized(lock) {
                forward = process
                api = client
            }
            if (cancelled.get()) return
            when (val result = client.pair(payload.code, deviceName, clientKey)) {
                is ApiResult.Ok -> save(result.value)
                is ApiResult.HttpError -> fail(result.message, "")
                is ApiResult.Unreachable -> fail(result.message, process.diagnostics())
                is ApiResult.Cancelled -> Unit
            }
        } catch (e: TailcatException) {
            fail(e.message ?: "tailcat could not be started.", e.log)
        } catch (e: IOException) {
            fail("Could not reserve a local port: ${e.message}", "")
        } finally {
            started?.kill()
        }
    }

    // A pairing code is single use: once the desktop accepted it, keep the result even if the
    // user cancelled meanwhile.
    private fun save(response: PairResponse) {
        val desktop = Desktop(
            id = response.deviceId,
            name = response.desktopName.ifBlank { payload.desktopName },
            address = response.address,
            token = response.token,
            addedAtMs = System.currentTimeMillis(),
        )
        DesktopStore(appContext).upsert(desktop)
        mainHandler.post { listener.onPaired(this, desktop) }
    }

    private fun report(stage: Stage) {
        mainHandler.post {
            if (!cancelled.get()) listener.onStage(this, stage)
        }
    }

    private fun fail(message: String, tailcatLog: String) {
        mainHandler.post {
            if (!cancelled.get()) listener.onFailed(this, message, tailcatLog)
        }
    }
}
