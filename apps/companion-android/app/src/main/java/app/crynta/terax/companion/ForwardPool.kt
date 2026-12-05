package app.crynta.terax.companion

import android.content.Context
import android.os.Handler
import android.os.HandlerThread
import android.os.SystemClock
import java.io.IOException
import java.net.InetAddress
import java.net.ServerSocket

/**
 * One `tailcat forward` per paired desktop, shared by everything that talks to it: the home
 * screen's stats, the desktop page and the Reader service. A forward runs while at least one
 * holder needs it, lingers a little after the last one leaves so moving between screens does
 * not restart it, restarts by itself with a backoff when it dies, and keeps its local port
 * when it can so the desktop page keeps the same origin.
 */
class ForwardPool private constructor(context: Context) {
    private val tailcat = Tailcat(context)
    private val homeStore = HomeStore(context)
    private val thread = HandlerThread("terax-forwards").apply { start() }
    private val handler = Handler(thread.looper)
    private val lock = Any()
    private val entries = HashMap<String, Entry>()

    private class Entry(var desktop: Desktop) {
        val holders = HashSet<String>()
        var process: TailcatProcess? = null
        var port = 0
        var startedAt = 0L
        var exits = 0
        var healthFailures = 0
        var lastError = ""
        var restartTask: Runnable? = null
        var lingerTask: Runnable? = null
    }

    /** Starts (or keeps) the forward for [desktop] on behalf of [holder]. Never blocks on the network. */
    fun acquire(desktop: Desktop, holder: String) {
        handler.post {
            synchronized(lock) {
                val entry = entries.getOrPut(desktop.id) { Entry(desktop) }
                entry.desktop = desktop
                entry.holders.add(holder)
                entry.lingerTask?.let { handler.removeCallbacks(it) }
                entry.lingerTask = null
                if (entry.process?.isAlive() != true && entry.restartTask == null) start(entry)
            }
        }
    }

    /**
     * Like [acquire], but for a person waiting on screen: skips any pending backoff and waits
     * for the process to be spawned. Throws [TailcatException] when it cannot start at all.
     */
    fun acquireNow(desktop: Desktop, holder: String): Int {
        synchronized(lock) {
            val entry = entries.getOrPut(desktop.id) { Entry(desktop) }
            entry.desktop = desktop
            entry.holders.add(holder)
            entry.lingerTask?.let { handler.removeCallbacks(it) }
            entry.lingerTask = null
            entry.restartTask?.let { handler.removeCallbacks(it) }
            entry.restartTask = null
            if (entry.process?.isAlive() != true) {
                start(entry)
                if (entry.process == null) throw TailcatException(entry.lastError.ifEmpty { "The tunnel could not be started." })
            }
            return entry.port
        }
    }

    fun release(desktopId: String, holder: String) {
        handler.post {
            synchronized(lock) {
                val entry = entries[desktopId] ?: return@post
                entry.holders.remove(holder)
                if (entry.holders.isNotEmpty() || entry.lingerTask != null) return@post
                val task = Runnable { lingerExpired(desktopId) }
                entry.lingerTask = task
                handler.postDelayed(task, LINGER_MS)
            }
        }
    }

    /** Stops the forward at once whatever holds it, e.g. when the desktop is removed. */
    fun forget(desktopId: String) {
        val entry = synchronized(lock) { entries.remove(desktopId) } ?: return
        handler.post { cancelTasks(entry) }
        entry.process?.kill()
    }

    /** The local port of a running forward, or null while it is down. */
    fun port(desktopId: String): Int? = synchronized(lock) {
        val entry = entries[desktopId] ?: return null
        if (entry.process?.isAlive() == true) entry.port else null
    }

    fun isAlive(desktopId: String): Boolean = port(desktopId) != null

    fun diagnostics(desktopId: String): String {
        val entry = synchronized(lock) { entries[desktopId] } ?: return ""
        return entry.process?.diagnostics()?.ifBlank { entry.lastError } ?: entry.lastError
    }

    /**
     * Callers report whether the desktop answered through the forward. A tailcat client does
     * not find its way back to a desktop that restarted, so repeated silence restarts it; a
     * fresh forward gets a grace period to come up first.
     */
    fun reportHealth(desktopId: String, reachable: Boolean) {
        synchronized(lock) {
            val entry = entries[desktopId] ?: return
            if (reachable) {
                entry.healthFailures = 0
                entry.exits = 0
                return
            }
            if (SystemClock.elapsedRealtime() - entry.startedAt < STARTUP_GRACE_MS) return
            entry.healthFailures += 1
            if (entry.healthFailures < FAILURES_BEFORE_RESTART) return
        }
        restart(desktopId)
    }

    /** Kills the forward and starts a new one right away (same port when it is free). */
    fun restart(desktopId: String) {
        synchronized(lock) {
            val entry = entries[desktopId] ?: return
            val old = entry.process
            entry.process = null
            old?.kill()
            entry.restartTask?.let { handler.removeCallbacks(it) }
            entry.restartTask = null
            if (entry.holders.isNotEmpty()) start(entry)
        }
    }

    // Callers hold `lock`.
    private fun start(entry: Entry) {
        entry.healthFailures = 0
        try {
            val port = choosePort(entry)
            val process = tailcat.startForward(entry.desktop.address, port)
            entry.process = process
            entry.port = port
            entry.startedAt = SystemClock.elapsedRealtime()
            entry.lastError = ""
            homeStore.savePort(entry.desktop.id, port)
            process.onExit { onExit(entry.desktop.id, process) }
        } catch (e: TailcatException) {
            entry.lastError = e.message.orEmpty()
            scheduleRestart(entry)
        } catch (e: IOException) {
            entry.lastError = "Could not reserve a local port: ${e.message}"
            scheduleRestart(entry)
        }
    }

    private fun onExit(desktopId: String, process: TailcatProcess) {
        val lastLine = process.diagnostics().lineSequence().lastOrNull { it.isNotBlank() }.orEmpty()
        synchronized(lock) {
            val entry = entries[desktopId] ?: return
            if (entry.process !== process) return
            entry.process = null
            entry.lastError = lastLine
            if (entry.holders.isNotEmpty()) scheduleRestart(entry)
        }
    }

    private fun scheduleRestart(entry: Entry) {
        if (entry.restartTask != null) return
        entry.exits += 1
        val delay = backoffMs(entry.exits)
        val id = entry.desktop.id
        val task = Runnable {
            synchronized(lock) {
                val current = entries[id] ?: return@Runnable
                current.restartTask = null
                if (current.holders.isNotEmpty() && current.process?.isAlive() != true) start(current)
            }
        }
        entry.restartTask = task
        handler.postDelayed(task, delay)
    }

    private fun lingerExpired(desktopId: String) {
        val stale = synchronized(lock) {
            val entry = entries[desktopId] ?: return
            entry.lingerTask = null
            if (entry.holders.isNotEmpty()) return
            entries.remove(desktopId)
            cancelTasks(entry)
            entry.process
        }
        stale?.kill()
    }

    private fun cancelTasks(entry: Entry) {
        entry.restartTask?.let { handler.removeCallbacks(it) }
        entry.lingerTask?.let { handler.removeCallbacks(it) }
        entry.restartTask = null
        entry.lingerTask = null
    }

    // Prefer the port this desktop used before, so the page keeps its origin and storage.
    private fun choosePort(entry: Entry): Int {
        val previous = if (entry.port > 0) entry.port else homeStore.lastPort(entry.desktop.id)
        val taken = synchronized(lock) { entries.values.filter { it !== entry && it.process != null }.map { it.port }.toSet() }
        if (previous in 1024..65535 && previous !in taken && isFree(previous)) return previous
        repeat(5) {
            val port = tailcat.pickFreePort()
            if (port !in taken) return port
        }
        return tailcat.pickFreePort()
    }

    private fun isFree(port: Int): Boolean = try {
        ServerSocket(port, 1, LOOPBACK).use { true }
    } catch (e: IOException) {
        false
    }

    companion object {
        const val HOLDER_HOME = "home"
        const val HOLDER_READER = "reader"
        private const val LINGER_MS = 20_000L
        private const val STARTUP_GRACE_MS = 20_000L
        private const val FAILURES_BEFORE_RESTART = 2
        private val LOOPBACK: InetAddress = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))

        @Volatile
        private var instance: ForwardPool? = null

        fun get(context: Context): ForwardPool =
            instance ?: synchronized(this) {
                instance ?: ForwardPool(context.applicationContext).also { instance = it }
            }

        /** 2 s, 4 s, 8 s ... capped at one minute. */
        fun backoffMs(attempt: Int): Long {
            val shift = (attempt - 1).coerceIn(0, 5)
            return (2_000L shl shift).coerceAtMost(60_000L)
        }
    }
}
