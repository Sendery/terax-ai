package app.crynta.terax.companion

import android.content.Context
import java.io.File
import java.io.IOException
import java.io.InputStream
import java.net.InetAddress
import java.net.ServerSocket
import java.util.ArrayDeque
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean

private const val LOG_LINES = 120
private const val DRAIN_JOIN_MS = 300L
private const val KILL_GRACE_MS = 1500L

class TailcatException(
    message: String,
    val log: String = "",
    cause: Throwable? = null,
) : Exception(message, cause)

class LogBuffer(private val capacity: Int) {
    private val lines = ArrayDeque<String>(capacity)

    @Synchronized
    fun add(line: String) {
        if (lines.size >= capacity) lines.pollFirst()
        lines.addLast(line)
    }

    @Synchronized
    fun text(): String = lines.joinToString("\n")
}

class TailcatProcess internal constructor(private val process: Process) {
    private val log = LogBuffer(LOG_LINES)
    private val killed = AtomicBoolean(false)
    private val stderrReader: Thread

    init {
        drain(process.inputStream, null, "tailcat-stdout")
        stderrReader = drain(process.errorStream, log, "tailcat-stderr")
    }

    fun isAlive(): Boolean = process.isAlive

    fun diagnostics(): String {
        if (!process.isAlive) {
            try {
                stderrReader.join(DRAIN_JOIN_MS)
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }
        return log.text()
    }

    fun onExit(callback: (Int) -> Unit) {
        val watcher = Thread({
            try {
                callback(process.waitFor())
            } catch (e: InterruptedException) {
                Thread.currentThread().interrupt()
            }
        }, "tailcat-exit")
        watcher.isDaemon = true
        watcher.start()
    }

    fun kill() {
        if (!killed.compareAndSet(false, true)) return
        process.destroy()
        val reaper = Thread({
            val exited = try {
                process.waitFor(KILL_GRACE_MS, TimeUnit.MILLISECONDS)
            } catch (e: InterruptedException) {
                false
            }
            if (!exited) process.destroyForcibly()
        }, "tailcat-reaper")
        reaper.isDaemon = true
        reaper.start()
    }
}

class Tailcat(context: Context) {
    private val appContext = context.applicationContext
    private val binary = File(appContext.applicationInfo.nativeLibraryDir, BINARY_NAME)
    private val homeDir = File(appContext.filesDir, "tailcat")
    private val configDir = File(homeDir, "config")
    private val keyFile = File(homeDir, "client.private.json")
    private val cacheHome = File(appContext.cacheDir, "tailcat")
    private val tmpDir = File(appContext.cacheDir, "tailcat-tmp")
    private val prefs = appContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

    fun ensureClientKey(): String = synchronized(KEY_LOCK) { loadOrCreateClientKey() }

    fun pickFreePort(): Int = ServerSocket(0, 1, LOOPBACK).use { it.localPort }

    fun startForward(address: String, localPort: Int): TailcatProcess {
        if (!PairingPayloadParser.isValidAddress(address)) {
            throw TailcatException("The desktop address is not a valid tailcat address.")
        }
        if (localPort !in 1..65535) {
            throw TailcatException("Invalid local port $localPort.")
        }
        if (!keyFile.isFile) {
            throw TailcatException("This phone has no client key. Remove the desktop and pair it again.")
        }
        val args = listOf("forward", "--key=" + keyFile.absolutePath, address, "$localPort:80")
        return TailcatProcess(spawn(args))
    }

    private fun loadOrCreateClientKey(): String {
        prepareDirs()
        val stored = prefs.getString(PREF_CLIENT_KEY, null)
        if (stored != null && CLIENT_KEY_REGEX.matches(stored) && keyFile.isFile) return stored
        if (keyFile.exists() && !keyFile.delete()) {
            throw TailcatException("Could not replace the stale client key file.")
        }
        val result = runToCompletion(listOf("genkey", "--client", "--key=" + keyFile.absolutePath))
        val key = result.stdout.lineSequence().map { it.trim() }.firstOrNull { CLIENT_KEY_REGEX.matches(it) }
        if (result.exitCode != 0 || key == null) {
            keyFile.delete()
            throw TailcatException("tailcat genkey failed (exit code ${result.exitCode}).", result.stderr)
        }
        if (!prefs.edit().putString(PREF_CLIENT_KEY, key).commit()) {
            keyFile.delete()
            throw TailcatException("Could not store the client key.")
        }
        return key
    }

    private fun runToCompletion(args: List<String>): Completed {
        val process = spawn(args)
        val stdout = LogBuffer(LOG_LINES)
        val stderr = LogBuffer(LOG_LINES)
        val stdoutReader = drain(process.inputStream, stdout, "tailcat-stdout")
        val stderrReader = drain(process.errorStream, stderr, "tailcat-stderr")
        try {
            if (!process.waitFor(RUN_TIMEOUT_SECONDS, TimeUnit.SECONDS)) {
                process.destroyForcibly()
                throw TailcatException("tailcat ${args[0]} timed out.", stderr.text())
            }
            stdoutReader.join(DRAIN_JOIN_MS)
            stderrReader.join(DRAIN_JOIN_MS)
        } catch (e: InterruptedException) {
            process.destroyForcibly()
            Thread.currentThread().interrupt()
            throw TailcatException("Interrupted while running tailcat ${args[0]}.", stderr.text(), e)
        }
        return Completed(process.exitValue(), stdout.text(), stderr.text())
    }

    private fun spawn(args: List<String>): Process {
        if (!binary.isFile) {
            throw TailcatException("The tailcat binary is missing from this build (${binary.absolutePath}).")
        }
        prepareDirs()
        val command = ArrayList<String>(args.size + 1)
        command.add(binary.absolutePath)
        command.addAll(args)
        val builder = ProcessBuilder(command)
        builder.directory(homeDir)
        val env = builder.environment()
        env["HOME"] = homeDir.absolutePath
        env["XDG_CONFIG_HOME"] = configDir.absolutePath
        env["XDG_CACHE_HOME"] = cacheHome.absolutePath
        env["TMPDIR"] = tmpDir.absolutePath
        return try {
            builder.start()
        } catch (e: IOException) {
            throw TailcatException("Could not start tailcat: ${e.message}", "", e)
        }
    }

    private fun prepareDirs() {
        for (dir in listOf(homeDir, configDir, cacheHome, tmpDir)) {
            if (!dir.isDirectory && !dir.mkdirs() && !dir.isDirectory) {
                throw TailcatException("Could not create ${dir.absolutePath}.")
            }
        }
    }

    private class Completed(val exitCode: Int, val stdout: String, val stderr: String)

    private companion object {
        const val BINARY_NAME = "libtailcat.so"
        const val PREFS = "tailcat"
        const val PREF_CLIENT_KEY = "client_public_key"
        const val RUN_TIMEOUT_SECONDS = 30L
        val CLIENT_KEY_REGEX = Regex("^nodekey:[0-9a-f]{64}$")
        val KEY_LOCK = Any()
        val LOOPBACK: InetAddress = InetAddress.getByAddress(byteArrayOf(127, 0, 0, 1))
    }
}

private fun drain(stream: InputStream, sink: LogBuffer?, name: String): Thread {
    val reader = Thread({
        try {
            stream.bufferedReader().use { lines ->
                while (true) {
                    val line = lines.readLine() ?: break
                    sink?.add(line)
                }
            }
        } catch (e: IOException) {
        }
    }, name)
    reader.isDaemon = true
    reader.start()
    return reader
}
