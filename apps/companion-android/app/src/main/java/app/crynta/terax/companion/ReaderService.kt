package app.crynta.terax.companion

import android.app.PendingIntent
import android.app.Service
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ServiceInfo
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaMetadata
import android.media.session.MediaSession
import android.media.session.PlaybackState
import android.net.wifi.WifiManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import android.os.PowerManager
import android.os.SystemClock
import android.view.KeyEvent
import java.io.File
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import org.json.JSONObject

/**
 * Plays a Reader document with the screen off. The page hands the queue over through
 * `TeraxCompanion.readerPlay`; this foreground service downloads the segments through the
 * desktop's forward (which it keeps alive while it plays), plays them, exposes a MediaSession
 * for the notification, the lock screen and headset buttons, and reports back to the page
 * through [ReaderEvents] and to the desktop through remote.reader.progress / prepare.
 */
class ReaderService : Service() {
    private lateinit var session: MediaSession
    private lateinit var cache: SegmentCache
    private lateinit var pool: ForwardPool
    private val main = Handler(Looper.getMainLooper())
    private val commands: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "terax-reader-api").apply { isDaemon = true }
    }

    private var player: ReaderPlayer? = null
    private var request: ReaderRequest? = null
    private var desktop: Desktop? = null
    private var desktopName = ""
    @Volatile
    private var plan = SpeechRoute.Plan(SpeechMode.REMOTE, null)
    @Volatile
    private var edgeVoice: String? = null

    private var wakeLock: PowerManager.WakeLock? = null
    private var wifiLock: WifiManager.WifiLock? = null
    private var focusRequest: AudioFocusRequest? = null
    private var resumeOnFocusGain = false
    private var noisyRegistered = false
    private var taps = 0

    private val tapTimeout = Runnable {
        val op = ReaderOp.forTaps(taps)
        taps = 0
        if (op != null) perform(op)
    }
    private val ticker = object : Runnable {
        override fun run() {
            publish()
            if (player?.playing == true) main.postDelayed(this, TICK_MS)
        }
    }
    private val idleStop = Runnable { stopReading() }

    private val noisy = object : BroadcastReceiver() {
        override fun onReceive(context: Context?, intent: Intent?) {
            if (intent?.action == AudioManager.ACTION_AUDIO_BECOMING_NOISY) perform(ReaderOp.Pause)
        }
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        running = true
        pool = ForwardPool.get(this)
        cache = SegmentCache(File(cacheDir, "reader"))
        ReaderNotification.ensureChannel(this)
        session = MediaSession(this, "TeraxReader")
        session.setCallback(SessionCallback(), main)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        when (intent?.action) {
            ACTION_PLAY -> {
                goForeground()
                handlePlay(intent)
            }
            ACTION_CONTROL -> {
                val op = ReaderOp.parse(intent.getStringExtra(EXTRA_OP))
                if (player == null) stopSelf() else if (op != null) perform(op)
            }
            else -> if (player == null) stopSelf()
        }
        return START_NOT_STICKY
    }

    override fun onDestroy() {
        teardown()
        session.release()
        commands.shutdownNow()
        running = false
        super.onDestroy()
    }

    private fun handlePlay(intent: Intent) {
        val id = intent.getStringExtra(EXTRA_DESKTOP_ID)
        val target = id?.let { DesktopStore(this).find(it) }
        val parsed = ReaderRequest.parse(intent.getStringExtra(EXTRA_REQUEST))
        if (target == null || parsed == null) {
            stopReading()
            return
        }
        val previous = desktop
        if (previous != null && previous.id != target.id) pool.release(previous.id, ForwardPool.HOLDER_READER)
        pool.acquire(target, ForwardPool.HOLDER_READER)
        desktop = target
        desktopName = HomeStore(this).look(target.id).name ?: target.name.ifBlank { getString(R.string.unnamed_desktop) }
        request = parsed
        cache.trim(parsed.docId)

        player?.release()
        val token = target.token
        val speech = EdgeSpeech.get(this)
        val voice = HomeStore(this).speech().listeningModel
        plan = SpeechRoute.plan(parsed.engine, speech.isReady(ModelKind.TTS, voice))
        edgeVoice = voice
        val created = ReaderPlayer({ segment -> fetch(target.id, token, parsed, segment) }, PlayerListener())
        player = created
        session.isActive = true
        requestFocus()
        created.load(parsed, parsed.positionOf(parsed.start), true)
    }

    /**
     * One segment's audio: from the desktop, or rendered by the phone's own voice when the page
     * asked for it, and also when the desktop cannot be reached and that voice is installed.
     */
    private fun fetch(desktopId: String, token: String, queue: ReaderRequest, segment: ReaderSegment): SegmentCache.Result {
        val route = plan
        if (route.first == SpeechMode.EDGE) {
            val rendered = renderHere(queue, segment)
            if (rendered !is SegmentCache.Result.Failed || route.fallback != SpeechMode.REMOTE) return rendered
        }
        val port = pool.port(desktopId)
        val result = if (port == null) {
            SegmentCache.Result.Failed("The tunnel is down")
        } else {
            cache.fetch(port, token, queue.docId, queue.voiceKey, segment.key).also {
                pool.reportHealth(desktopId, it !is SegmentCache.Result.Failed)
            }
        }
        if (result is SegmentCache.Result.Failed && route.first == SpeechMode.REMOTE && route.fallback == SpeechMode.EDGE) {
            return renderHere(queue, segment)
        }
        return result
    }

    private fun renderHere(queue: ReaderRequest, segment: ReaderSegment): SegmentCache.Result {
        val speech = EdgeSpeech.get(this)
        val model = speech.modelFor(ModelKind.TTS, edgeVoice) ?: return SegmentCache.Result.Failed("No reading voice on this phone")
        val target = cache.fileFor(queue.docId, "edge-${model.id}", segment.key)
        if (target.isFile && target.length() > 0) return SegmentCache.Result.Ready(target)
        if (segment.text.isBlank()) return SegmentCache.Result.Failed("Nothing to read")
        return try {
            speech.synthesize(segment.text, target, null, edgeVoice) { player == null }
            SegmentCache.Result.Ready(target)
        } catch (e: Exception) {
            SegmentCache.Result.Failed(e.message ?: "The phone could not read it")
        }
    }

    private fun perform(op: ReaderOp) {
        if (op is ReaderOp.Forget) {
            if (request?.docId == op.docId) stopReading()
            return
        }
        val current = player ?: return
        when (op) {
            is ReaderOp.Forget -> Unit
            ReaderOp.Pause -> {
                resumeOnFocusGain = false
                current.pause()
            }
            ReaderOp.Resume -> if (requestFocus()) current.play()
            ReaderOp.Toggle -> perform(if (current.playing) ReaderOp.Pause else ReaderOp.Resume)
            ReaderOp.Next -> current.next()
            ReaderOp.Previous -> current.previous()
            ReaderOp.Stop -> stopReading()
            ReaderOp.Mark -> mark()
            ReaderOp.CycleSpeed -> current.setSpeed(ReaderOp.nextSpeed(current.speed))
            is ReaderOp.Speed -> current.setSpeed(op.speed)
        }
    }

    private fun mark() {
        val segment = player?.segment ?: return
        publish(mark = true)
        sendProgress(segment.index, mark = true)
    }

    // ----- Desktop calls (best effort; a read-only device is refused and that is fine) -----

    private fun sendProgress(segmentIndex: Int, mark: Boolean) {
        val queue = request ?: return
        val payload = JSONObject().put("docId", queue.docId).put("segmentIndex", segmentIndex)
        if (mark) payload.put("mark", JSONObject())
        sendCommand("remote.reader.progress", payload)
    }

    private fun prepareAhead(segmentIndex: Int) {
        // The phone renders its own audio; the desktop has nothing to prepare.
        if (plan.first == SpeechMode.EDGE) return
        val queue = request ?: return
        sendCommand(
            "remote.reader.prepare",
            JSONObject().put("docId", queue.docId).put("from", segmentIndex + 1).put("count", PREPARE_AHEAD),
        )
    }

    private fun sendCommand(command: String, payload: JSONObject) {
        val target = desktop ?: return
        try {
            commands.execute {
                val port = pool.port(target.id) ?: return@execute
                DesktopApi(port, { false }, { true }, 0L).command(target.token, command, payload)
            }
        } catch (e: java.util.concurrent.RejectedExecutionException) {
        }
    }

    // ----- State fan-out -----

    private fun refresh() {
        val current = player ?: return
        updateSession(current)
        updateNotification(current)
        updateLocks(current.playing)
        publish()
        main.removeCallbacks(ticker)
        main.removeCallbacks(idleStop)
        if (current.playing) {
            main.postDelayed(ticker, TICK_MS)
        } else {
            main.postDelayed(idleStop, IDLE_STOP_MS)
        }
    }

    private fun publish(mark: Boolean = false, stopped: Boolean = false) {
        val target = desktop ?: return
        val queue = request ?: return
        val current = player
        ReaderEvents.publish(
            ReaderEvent(
                desktopId = target.id,
                docId = queue.docId,
                segmentIndex = current?.segment?.index ?: queue.start,
                playing = current?.playing == true && !stopped,
                positionMs = current?.positionMs() ?: 0L,
                mark = mark,
                waiting = current?.waiting == true,
                stopped = stopped,
                speed = current?.speed ?: queue.speed,
            )
        )
    }

    private fun updateSession(current: ReaderPlayer) {
        val queue = request ?: return
        val state = when {
            current.waiting -> PlaybackState.STATE_BUFFERING
            current.playing -> PlaybackState.STATE_PLAYING
            else -> PlaybackState.STATE_PAUSED
        }
        var actions = PlaybackState.ACTION_PLAY or PlaybackState.ACTION_PAUSE or
            PlaybackState.ACTION_PLAY_PAUSE or PlaybackState.ACTION_SKIP_TO_NEXT or
            PlaybackState.ACTION_SKIP_TO_PREVIOUS or PlaybackState.ACTION_STOP
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) actions = actions or PlaybackState.ACTION_SET_PLAYBACK_SPEED
        session.setPlaybackState(
            PlaybackState.Builder()
                .setActions(actions)
                .setState(state, current.positionMs(), if (current.playing) current.speed else 0f, SystemClock.elapsedRealtime())
                .addCustomAction(
                    PlaybackState.CustomAction.Builder(CUSTOM_MARK, getString(R.string.reader_mark), R.drawable.ic_action_mark).build()
                )
                .addCustomAction(
                    PlaybackState.CustomAction.Builder(CUSTOM_SPEED, ReaderOp.speedLabel(current.speed), R.drawable.ic_action_speed).build()
                )
                .build()
        )
        val segment = current.segment
        session.setMetadata(
            MediaMetadata.Builder()
                .putString(MediaMetadata.METADATA_KEY_TITLE, queue.title.ifBlank { getString(R.string.reader_untitled) })
                .putString(MediaMetadata.METADATA_KEY_ARTIST, desktopName)
                .putString(MediaMetadata.METADATA_KEY_ALBUM, getString(R.string.reader_album))
                .putString(MediaMetadata.METADATA_KEY_DISPLAY_SUBTITLE, segment?.text.orEmpty().take(SUBTITLE_CHARS))
                .putLong(MediaMetadata.METADATA_KEY_TRACK_NUMBER, (current.position + 1).toLong())
                .putLong(MediaMetadata.METADATA_KEY_NUM_TRACKS, queue.segments.size.toLong())
                .build()
        )
    }

    private fun updateNotification(current: ReaderPlayer) {
        val queue = request ?: return
        val subtitle = current.segment?.text?.take(SUBTITLE_CHARS)?.ifBlank { null } ?: desktopName
        val notification = ReaderNotification.build(
            this,
            session.sessionToken,
            ReaderNotification.Content(
                title = queue.title.ifBlank { getString(R.string.reader_untitled) },
                subtitle = subtitle,
                playing = current.playing,
                speed = current.speed,
                desktopId = desktop?.id,
            ),
        )
        getSystemService(android.app.NotificationManager::class.java)?.notify(ReaderNotification.ID, notification)
    }

    private fun goForeground() {
        val notification = ReaderNotification.build(
            this,
            session.sessionToken,
            ReaderNotification.Content(getString(R.string.reader_preparing), "", true, 1f, desktop?.id),
        )
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(ReaderNotification.ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK)
        } else {
            startForeground(ReaderNotification.ID, notification)
        }
    }

    // ----- Locks, focus and the noisy broadcast -----

    @Suppress("DEPRECATION")
    private fun updateLocks(playing: Boolean) {
        if (playing) {
            val wake = wakeLock ?: getSystemService(PowerManager::class.java)
                ?.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "terax:reader")
                ?.apply { setReferenceCounted(false) }
            wakeLock = wake
            if (wake?.isHeld == false) wake.acquire(WAKE_TIMEOUT_MS)
            val wifi = wifiLock ?: (applicationContext.getSystemService(Context.WIFI_SERVICE) as? WifiManager)
                ?.createWifiLock(WifiManager.WIFI_MODE_FULL_HIGH_PERF, "terax:reader")
                ?.apply { setReferenceCounted(false) }
            wifiLock = wifi
            if (wifi?.isHeld == false) wifi.acquire()
            if (!noisyRegistered) {
                val filter = IntentFilter(AudioManager.ACTION_AUDIO_BECOMING_NOISY)
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    registerReceiver(noisy, filter, Context.RECEIVER_NOT_EXPORTED)
                } else {
                    registerReceiver(noisy, filter)
                }
                noisyRegistered = true
            }
        } else {
            releaseLocks()
        }
    }

    private fun releaseLocks() {
        wakeLock?.let { if (it.isHeld) it.release() }
        wifiLock?.let { if (it.isHeld) it.release() }
        if (noisyRegistered) {
            unregisterReceiver(noisy)
            noisyRegistered = false
        }
    }

    private fun requestFocus(): Boolean {
        val audio = getSystemService(AudioManager::class.java) ?: return true
        val focus = focusRequest ?: AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN)
            .setAudioAttributes(
                AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            )
            .setWillPauseWhenDucked(true)
            .setOnAudioFocusChangeListener({ change -> onFocusChange(change) }, main)
            .build()
        focusRequest = focus
        return audio.requestAudioFocus(focus) != AudioManager.AUDIOFOCUS_REQUEST_FAILED
    }

    private fun onFocusChange(change: Int) {
        val current = player ?: return
        when (change) {
            AudioManager.AUDIOFOCUS_LOSS -> perform(ReaderOp.Pause)
            AudioManager.AUDIOFOCUS_LOSS_TRANSIENT, AudioManager.AUDIOFOCUS_LOSS_TRANSIENT_CAN_DUCK -> {
                if (current.playing) {
                    current.pause()
                    resumeOnFocusGain = true
                }
            }
            AudioManager.AUDIOFOCUS_GAIN -> if (resumeOnFocusGain) {
                resumeOnFocusGain = false
                current.play()
            }
        }
    }

    private fun abandonFocus() {
        val focus = focusRequest ?: return
        getSystemService(AudioManager::class.java)?.abandonAudioFocusRequest(focus)
    }

    // ----- Shutdown -----

    private fun stopReading() {
        publish(stopped = true)
        teardown()
        stopForeground(STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun teardown() {
        main.removeCallbacks(ticker)
        main.removeCallbacks(idleStop)
        main.removeCallbacks(tapTimeout)
        player?.release()
        player = null
        releaseLocks()
        abandonFocus()
        if (::session.isInitialized) session.isActive = false
        desktop?.let { pool.release(it.id, ForwardPool.HOLDER_READER) }
        desktop = null
        request = null
    }

    private inner class PlayerListener : ReaderPlayer.Listener {
        override fun onSegmentChanged(position: Int) {
            val segment = player?.segment ?: return
            sendProgress(segment.index, mark = false)
            prepareAhead(segment.index)
            refresh()
        }

        override fun onStateChanged() = refresh()

        override fun onFinished() = refresh()

        override fun onUnauthorized() = stopReading()
    }

    private inner class SessionCallback : MediaSession.Callback() {
        override fun onPlay() = perform(ReaderOp.Resume)
        override fun onPause() = perform(ReaderOp.Pause)
        override fun onSkipToNext() = perform(ReaderOp.Next)
        override fun onSkipToPrevious() = perform(ReaderOp.Previous)
        override fun onStop() = perform(ReaderOp.Stop)

        override fun onSetPlaybackSpeed(speed: Float) = perform(ReaderOp.Speed(ReaderRequest.normalizeSpeed(speed.toDouble())))

        override fun onCustomAction(action: String, extras: Bundle?) {
            when (action) {
                CUSTOM_MARK -> perform(ReaderOp.Mark)
                CUSTOM_SPEED -> perform(ReaderOp.CycleSpeed)
            }
        }

        // One press plays or pauses, two mark the spot, three go back a segment.
        override fun onMediaButtonEvent(mediaButtonIntent: Intent): Boolean {
            val event = keyEventOf(mediaButtonIntent) ?: return super.onMediaButtonEvent(mediaButtonIntent)
            val code = event.keyCode
            if (code != KeyEvent.KEYCODE_HEADSETHOOK && code != KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE) {
                return super.onMediaButtonEvent(mediaButtonIntent)
            }
            if (event.action == KeyEvent.ACTION_DOWN && event.repeatCount == 0) {
                taps += 1
                main.removeCallbacks(tapTimeout)
                main.postDelayed(tapTimeout, TAP_WINDOW_MS)
            }
            return true
        }
    }

    companion object {
        private const val ACTION_PLAY = "app.crynta.terax.companion.reader.PLAY"
        private const val ACTION_CONTROL = "app.crynta.terax.companion.reader.CONTROL"
        private const val EXTRA_DESKTOP_ID = "desktop_id"
        private const val EXTRA_REQUEST = "request"
        private const val EXTRA_OP = "op"
        private const val CUSTOM_MARK = "mark"
        private const val CUSTOM_SPEED = "speed"
        private const val TICK_MS = 1_000L
        private const val TAP_WINDOW_MS = 450L
        private const val IDLE_STOP_MS = 15 * 60_000L
        private const val WAKE_TIMEOUT_MS = 3 * 60 * 60_000L
        private const val PREPARE_AHEAD = 12
        private const val SUBTITLE_CHARS = 120

        @Volatile
        var running = false
            private set

        fun playIntent(context: Context, desktopId: String, requestJson: String): Intent =
            Intent(context, ReaderService::class.java)
                .setAction(ACTION_PLAY)
                .putExtra(EXTRA_DESKTOP_ID, desktopId)
                .putExtra(EXTRA_REQUEST, requestJson)

        fun controlIntent(context: Context, op: String): Intent =
            Intent(context, ReaderService::class.java)
                .setAction(ACTION_CONTROL)
                .putExtra(EXTRA_OP, op)

        internal fun controlPendingIntent(context: Context, op: String, requestCode: Int): PendingIntent =
            PendingIntent.getService(
                context,
                requestCode,
                controlIntent(context, op),
                PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
            )

        @Suppress("DEPRECATION")
        private fun keyEventOf(intent: Intent): KeyEvent? =
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT, KeyEvent::class.java)
            } else {
                intent.getParcelableExtra(Intent.EXTRA_KEY_EVENT)
            }
    }
}
