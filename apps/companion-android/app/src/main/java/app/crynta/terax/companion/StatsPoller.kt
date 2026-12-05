package app.crynta.terax.companion

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * While the home screen is visible, keeps a forward open to every paired desktop and asks
 * each one for its agents and tabs every ~10 s. Results are saved in [HomeStore] so an
 * offline card can show the last state; [onChange] runs on the main thread.
 */
class StatsPoller(context: Context, private val onChange: () -> Unit) {
    enum class Status(val key: String) {
        CONNECTING("connecting"),
        ONLINE("online"),
        OFFLINE("offline"),
        REVOKED("revoked"),
    }

    private val appContext = context.applicationContext
    private val pool = ForwardPool.get(appContext)
    private val desktops = DesktopStore(appContext)
    private val home = HomeStore(appContext)
    private val main = Handler(Looper.getMainLooper())
    private val statuses = ConcurrentHashMap<String, Status>()
    private val inFlight = ConcurrentHashMap.newKeySet<String>()
    private val held = HashSet<String>()
    private var executor: ExecutorService? = null
    private var startedAt = 0L

    @Volatile
    private var running = false
    private val tick = Runnable { pollAll() }

    fun status(id: String): Status = statuses[id] ?: Status.CONNECTING

    fun start() {
        if (running) return
        running = true
        startedAt = SystemClock.elapsedRealtime()
        executor = Executors.newFixedThreadPool(THREADS) { runnable ->
            Thread(runnable, "terax-stats").apply { isDaemon = true }
        }
        sync()
        main.post(tick)
    }

    fun stop() {
        if (!running) return
        running = false
        main.removeCallbacks(tick)
        executor?.shutdownNow()
        executor = null
        for (id in held) pool.release(id, ForwardPool.HOLDER_HOME)
        held.clear()
    }

    /** Call after pairing or removing a desktop. */
    fun sync() {
        if (!running) return
        val current = desktops.list()
        val ids = current.map { it.id }.toSet()
        for (desktop in current) {
            if (held.add(desktop.id)) pool.acquire(desktop, ForwardPool.HOLDER_HOME)
        }
        val gone = held.filter { it !in ids }
        for (id in gone) {
            held.remove(id)
            statuses.remove(id)
            pool.release(id, ForwardPool.HOLDER_HOME)
        }
    }

    /** Polls now instead of waiting for the next tick, e.g. when the page comes back. */
    fun pollNow() {
        if (!running) return
        main.removeCallbacks(tick)
        main.post(tick)
    }

    private fun pollAll() {
        if (!running) return
        val worker = executor ?: return
        for (desktop in desktops.list()) {
            if (!inFlight.add(desktop.id)) continue
            try {
                worker.execute {
                    try {
                        poll(desktop)
                    } finally {
                        inFlight.remove(desktop.id)
                    }
                }
            } catch (e: java.util.concurrent.RejectedExecutionException) {
                inFlight.remove(desktop.id)
            }
        }
        val connecting = statuses.values.any { it == Status.CONNECTING } || statuses.size < desktops.list().size
        main.postDelayed(tick, if (connecting) FAST_INTERVAL_MS else INTERVAL_MS)
    }

    private fun poll(desktop: Desktop) {
        val port = pool.port(desktop.id)
        if (port == null) {
            setStatus(desktop.id, unreachableStatus(desktop.id))
            return
        }
        val api = DesktopApi(port, { !running }, { pool.isAlive(desktop.id) }, 0L)
        val began = SystemClock.elapsedRealtime()
        when (val hello = api.hello(desktop.token)) {
            is ApiResult.Ok -> {
                val latency = SystemClock.elapsedRealtime() - began
                pool.reportHealth(desktop.id, true)
                val stats = collect(api, desktop.token).copy(
                    version = hello.value.version,
                    protocol = hello.value.protocol,
                    theme = hello.value.theme,
                    latencyMs = latency,
                    updatedAtMs = System.currentTimeMillis(),
                )
                home.saveStats(desktop.id, stats)
                setStatus(desktop.id, Status.ONLINE)
            }
            is ApiResult.HttpError -> {
                pool.reportHealth(desktop.id, true)
                setStatus(desktop.id, if (hello.status == HTTP_UNAUTHORIZED) Status.REVOKED else Status.OFFLINE)
            }
            is ApiResult.Unreachable -> {
                pool.reportHealth(desktop.id, false)
                setStatus(desktop.id, unreachableStatus(desktop.id))
            }
            is ApiResult.Cancelled -> Unit
        }
    }

    private fun collect(api: DesktopApi, token: String): DesktopStats {
        val agents = valueOf(api.command(token, "remote.agents"))
        val tabs = valueOf(api.command(token, "remote.tabs"))
        val terminals = if (tabs == null) valueOf(api.command(token, "terminal.list")) else null
        return StatsAggregator.aggregate(agents, tabs, terminals)
    }

    private fun valueOf(result: ApiResult<CommandReply>): org.json.JSONObject? = when (result) {
        is ApiResult.Ok -> result.value.valueObject()
        else -> null
    }

    // A desktop that never answered since the screen opened is still "connecting" for a while.
    private fun unreachableStatus(id: String): Status {
        val previous = statuses[id]
        val young = SystemClock.elapsedRealtime() - startedAt < CONNECTING_GRACE_MS
        return if (young && previous != Status.ONLINE) Status.CONNECTING else Status.OFFLINE
    }

    private fun setStatus(id: String, status: Status) {
        statuses[id] = status
        main.post { if (running) onChange() }
    }

    private companion object {
        const val THREADS = 4
        const val INTERVAL_MS = 10_000L
        const val FAST_INTERVAL_MS = 3_000L
        const val CONNECTING_GRACE_MS = 30_000L
        const val HTTP_UNAUTHORIZED = 401
    }
}
