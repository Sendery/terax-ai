package app.crynta.terax.companion

import android.media.AudioAttributes
import android.media.MediaPlayer
import android.os.Handler
import android.os.Looper
import java.io.File
import java.io.IOException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Plays a Reader queue segment by segment from cached WAV files. The segment after the
 * current one is prepared in a second MediaPlayer and chained with setNextMediaPlayer, so the
 * hand-over is gapless when it is ready in time; otherwise playback waits for it. Segments
 * are fetched a few ahead on a worker thread. Everything else runs on the main thread.
 */
class ReaderPlayer(
    private val fetch: (ReaderSegment) -> SegmentCache.Result,
    private val listener: Listener,
) {
    interface Listener {
        /** A different segment is now current (started, skipped to, or waiting to start). */
        fun onSegmentChanged(position: Int)
        fun onStateChanged()
        fun onFinished()
        fun onUnauthorized()
    }

    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "terax-reader-fetch").apply { isDaemon = true }
    }
    private val files = HashMap<Int, File>()
    private val pending = HashSet<Int>()
    private var request: ReaderRequest? = null
    private var generation = 0

    private var current: MediaPlayer? = null
    private var currentReady = false
    private var next: MediaPlayer? = null
    private var nextReady = false

    var position = 0
        private set
    var playing = false
        private set
    var speed = 1f
        private set

    val segment: ReaderSegment? get() = request?.segments?.getOrNull(position)

    /** True while the user wants playback but the audio is not there yet. */
    val waiting: Boolean get() = playing && !(currentReady && current?.isPlayingSafe() == true)

    fun positionMs(): Long = if (currentReady) current?.currentPositionSafe() ?: 0L else 0L

    fun load(request: ReaderRequest, startPosition: Int, playNow: Boolean) {
        releasePlayers()
        generation += 1
        files.clear()
        pending.clear()
        this.request = request
        speed = request.speed
        position = startPosition.coerceIn(0, request.segments.size - 1)
        playing = playNow
        prefetch()
        prepareCurrent()
        listener.onSegmentChanged(position)
    }

    fun play() {
        if (request == null) return
        playing = true
        if (current == null) prepareCurrent() else if (currentReady) startCurrent()
        listener.onStateChanged()
    }

    fun pause() {
        playing = false
        current?.let { if (currentReady && it.isPlayingSafe()) it.pause() }
        listener.onStateChanged()
    }

    fun seek(target: Int) {
        val queue = request ?: return
        if (target >= queue.segments.size) {
            finish()
            return
        }
        position = target.coerceAtLeast(0)
        releasePlayers()
        prefetch()
        prepareCurrent()
        listener.onSegmentChanged(position)
    }

    fun next() = seek(position + 1)

    fun previous() = seek(position - 1)

    fun setSpeed(value: Float) {
        speed = value
        val player = current ?: return
        if (currentReady && player.isPlayingSafe()) applySpeed(player)
        listener.onStateChanged()
    }

    fun release() {
        generation += 1
        releasePlayers()
        main.removeCallbacksAndMessages(null)
        worker.shutdownNow()
        request = null
    }

    private fun finish() {
        playing = false
        releasePlayers()
        listener.onFinished()
    }

    private fun prepareCurrent() {
        if (current != null) return
        val file = files[position]
        if (file == null) {
            fetchAsync(position)
            listener.onStateChanged()
            return
        }
        val at = position
        current = createPlayer(file, at) { player ->
            if (player !== current) return@createPlayer
            currentReady = true
            if (playing) startCurrent()
            prepareNext()
            listener.onStateChanged()
        }
        currentReady = false
    }

    private fun prepareNext() {
        val queue = request ?: return
        val at = position + 1
        if (next != null || at >= queue.segments.size || !currentReady) return
        val file = files[at]
        if (file == null) {
            fetchAsync(at)
            return
        }
        val player = createPlayer(file, at) { prepared ->
            if (prepared !== next) return@createPlayer
            nextReady = true
            try {
                current?.setNextMediaPlayer(prepared)
            } catch (e: IllegalStateException) {
                nextReady = false
            }
        }
        next = player
        nextReady = false
    }

    private fun onCompleted(player: MediaPlayer) {
        if (player !== current) return
        val queue = request ?: return
        val following = next
        if (following != null && nextReady) {
            // setNextMediaPlayer already started it.
            player.release()
            current = following
            currentReady = true
            next = null
            nextReady = false
            position += 1
            if (speed != 1f) applySpeed(following)
            if (!playing) following.pause()
        } else {
            releasePlayers()
            position += 1
            if (position >= queue.segments.size) {
                position = queue.segments.size - 1
                finish()
                return
            }
            prepareCurrent()
        }
        dropOldFiles()
        prefetch()
        prepareNext()
        listener.onSegmentChanged(position)
    }

    private fun startCurrent() {
        val player = current ?: return
        try {
            if (speed != 1f) applySpeed(player)
            if (!player.isPlaying) player.start()
        } catch (e: IllegalStateException) {
            replaceBroken(position)
        }
    }

    private fun applySpeed(player: MediaPlayer) {
        try {
            player.playbackParams = player.playbackParams.setSpeed(speed)
        } catch (e: IllegalStateException) {
        } catch (e: IllegalArgumentException) {
        }
    }

    private fun createPlayer(file: File, at: Int, onReady: (MediaPlayer) -> Unit): MediaPlayer {
        val player = MediaPlayer()
        player.setAudioAttributes(
            AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_MEDIA)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                .build()
        )
        player.setOnPreparedListener { onReady(it) }
        player.setOnCompletionListener { onCompleted(it) }
        player.setOnErrorListener { broken, _, _ ->
            if (broken === current || broken === next) replaceBroken(at)
            true
        }
        try {
            player.setDataSource(file.absolutePath)
            player.prepareAsync()
        } catch (e: IOException) {
            main.post { replaceBroken(at) }
        } catch (e: IllegalStateException) {
            main.post { replaceBroken(at) }
        }
        return player
    }

    // A file the player cannot read is dropped and downloaded again.
    private fun replaceBroken(at: Int) {
        files.remove(at)?.delete()
        if (at == position) {
            releasePlayers()
            main.postDelayed({ prepareCurrent() }, RETRY_FAILED_MS)
        } else if (at == position + 1) {
            next?.release()
            next = null
            nextReady = false
        }
        listener.onStateChanged()
    }

    private fun prefetch() {
        val queue = request ?: return
        val end = minOf(queue.segments.size, position + PREFETCH)
        for (at in position until end) {
            if (!files.containsKey(at)) fetchAsync(at)
        }
    }

    private fun fetchAsync(at: Int) {
        val queue = request ?: return
        val segment = queue.segments.getOrNull(at) ?: return
        if (!pending.add(at)) return
        val gen = generation
        try {
            worker.execute {
                val result = fetch(segment)
                main.post { onFetched(gen, at, result) }
            }
        } catch (e: java.util.concurrent.RejectedExecutionException) {
            pending.remove(at)
        }
    }

    private fun onFetched(gen: Int, at: Int, result: SegmentCache.Result) {
        if (gen != generation) return
        pending.remove(at)
        when (result) {
            is SegmentCache.Result.Ready -> {
                files[at] = result.file
                if (at == position) prepareCurrent()
                if (at == position + 1) prepareNext()
            }
            is SegmentCache.Result.NotYet -> retryLater(gen, at, RETRY_NOT_READY_MS)
            is SegmentCache.Result.Failed -> retryLater(gen, at, RETRY_FAILED_MS)
            is SegmentCache.Result.Unauthorized -> listener.onUnauthorized()
        }
    }

    private fun retryLater(gen: Int, at: Int, delayMs: Long) {
        main.postDelayed({
            if (gen == generation && at >= position && at < position + PREFETCH && !files.containsKey(at)) {
                fetchAsync(at)
            }
        }, delayMs)
    }

    private fun dropOldFiles() {
        val stale = files.keys.filter { it < position - KEEP_BEHIND }
        for (at in stale) files.remove(at)?.delete()
    }

    private fun releasePlayers() {
        current?.release()
        next?.release()
        current = null
        next = null
        currentReady = false
        nextReady = false
    }

    private companion object {
        const val PREFETCH = 4
        const val KEEP_BEHIND = 2
        const val RETRY_NOT_READY_MS = 1_500L
        const val RETRY_FAILED_MS = 3_000L
    }
}

private fun MediaPlayer.isPlayingSafe(): Boolean = try {
    isPlaying
} catch (e: IllegalStateException) {
    false
}

private fun MediaPlayer.currentPositionSafe(): Long = try {
    currentPosition.toLong()
} catch (e: IllegalStateException) {
    0L
}
