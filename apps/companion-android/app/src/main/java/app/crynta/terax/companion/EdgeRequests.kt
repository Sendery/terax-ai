package app.crynta.terax.companion

import android.content.Context
import java.io.File
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.RejectedExecutionException
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONException
import org.json.JSONObject

/** What the page asks the phone's own speech to do (`TeraxCompanion.transcribe` / `speak`). */
sealed class EdgeRequest {
    abstract val id: String

    data class Transcribe(override val id: String, val wav: ByteArray, val language: String?) : EdgeRequest()
    data class Speak(override val id: String, val text: String) : EdgeRequest()

    companion object {
        private val ID = Regex("^[A-Za-z0-9_-]{1,64}$")
        /** About nine minutes of the page's 16 kHz 16-bit takes. */
        const val MAX_WAV_BYTES = 18 * 1024 * 1024
        /** The same bound as the desktop's `remote.voice.speak`. */
        const val MAX_SPEAK_CHARS = 4000

        fun isId(value: String?): Boolean = value != null && ID.matches(value)

        private fun parse(json: String?): JSONObject? = try {
            if (json == null || json.length > MAX_WAV_BYTES * 4 / 3 + 1024) null else JSONObject(json)
        } catch (e: JSONException) {
            null
        }

        fun transcribe(json: String?): Transcribe? {
            val value = parse(json) ?: return null
            val id = value.optStringOrNull("id")?.takeIf { isId(it) } ?: return null
            val encoded = value.optStringOrNull("wav") ?: return null
            val wav = try {
                Base64.getDecoder().decode(encoded)
            } catch (e: IllegalArgumentException) {
                return null
            }
            if (wav.isEmpty() || wav.size > MAX_WAV_BYTES) return null
            val language = value.optStringOrNull("language")?.let { SpeechPrefs.cleanLanguage(it) }?.ifEmpty { null }
            return Transcribe(id, wav, language)
        }

        fun speak(json: String?): Speak? {
            val value = parse(json) ?: return null
            val id = value.optStringOrNull("id")?.takeIf { isId(it) } ?: return null
            val text = value.optStringOrNull("text")?.trim()?.take(MAX_SPEAK_CHARS) ?: return null
            if (text.isEmpty()) return null
            return Speak(id, text)
        }

        /** The page fetches a rendered clip here, on its own origin; the shell serves it. */
        const val CLIP_PREFIX = "/__companion/speech/"

        fun clipPath(id: String): String = "$CLIP_PREFIX$id.wav"

        /** The id in a clip path, or null for anything else. */
        fun clipId(path: String?): String? {
            if (path == null || !path.startsWith(CLIP_PREFIX) || !path.endsWith(".wav")) return null
            return path.removePrefix(CLIP_PREFIX).removeSuffix(".wav").takeIf { isId(it) }
        }
    }
}

/**
 * Runs the page's edge speech requests one at a time off the main thread and answers through
 * [deliver] with `{id, type: "text" | "audio" | "error", ...}`. Rendered clips live in the
 * cache, a few at a time, and are served to the page by the activity.
 */
class EdgeRequests(context: Context, private val deliver: (JSONObject) -> Unit) {
    private val appContext = context.applicationContext
    private val home = HomeStore(appContext)
    private val clips = File(appContext.cacheDir, "edge-speech")
    private val cancels = ConcurrentHashMap<String, AtomicBoolean>()
    private val worker: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "terax-edge-speech").apply { isDaemon = true }
    }

    fun transcribe(request: EdgeRequest.Transcribe) = run(request.id) { cancelled ->
        val prefs = home.speech()
        val (text, audioMs) = EdgeSpeech.get(appContext)
            .transcribe(request.wav, request.language ?: prefs.language, prefs.dictationModel, cancelled)
        JSONObject().put("type", "text").put("text", text).put("audioMs", audioMs)
    }

    fun speak(request: EdgeRequest.Speak) = run(request.id) { cancelled ->
        val prefs = home.speech()
        clips.mkdirs()
        prune()
        val target = File(clips, "${request.id}.wav")
        val durationMs = EdgeSpeech.get(appContext).synthesize(request.text, target, null, prefs.listeningModel, cancelled)
        JSONObject().put("type", "audio").put("url", EdgeRequest.clipPath(request.id)).put("durationMs", durationMs)
    }

    fun cancel(id: String) {
        cancels[id]?.set(true)
    }

    fun clip(id: String): File? = File(clips, "$id.wav").takeIf { it.isFile }

    fun shutdown() {
        for (flag in cancels.values) flag.set(true)
        worker.shutdownNow()
    }

    private fun run(id: String, work: (() -> Boolean) -> JSONObject) {
        val flag = AtomicBoolean(false)
        cancels[id] = flag
        try {
            worker.execute {
                val answer = try {
                    work { flag.get() }
                } catch (e: InterruptedException) {
                    JSONObject().put("type", "error").put("message", "Cancelled")
                } catch (e: Exception) {
                    JSONObject().put("type", "error").put("message", e.message ?: "The phone could not do it")
                } catch (e: UnsatisfiedLinkError) {
                    JSONObject().put("type", "error").put("message", "The on-device speech library could not be loaded")
                } finally {
                    cancels.remove(id)
                }
                if (!flag.get()) deliver(answer.put("id", id))
            }
        } catch (e: RejectedExecutionException) {
            cancels.remove(id)
        }
    }

    /** Keeps the newest clips; the page plays one at a time. */
    private fun prune() {
        val files = clips.listFiles()?.sortedByDescending { it.lastModified() } ?: return
        for (file in files.drop(KEEP_CLIPS)) file.delete()
    }

    private companion object {
        const val KEEP_CLIPS = 8
    }
}
