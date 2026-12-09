package app.crynta.terax.companion

import android.content.Context
import android.os.Handler
import android.os.Looper
import java.io.File
import java.util.Locale

/**
 * The phone's own speech, for the process: loads the installed models on first use, keeps
 * one recognizer and one voice in memory while they are used, and frees them after a few idle
 * minutes or when their model is uninstalled, so a phone that never uses edge speech pays
 * nothing for it. Calls are blocking and serialized; run them off the main thread.
 */
class EdgeSpeech private constructor(context: Context) {
    private val appContext = context.applicationContext
    private val models = ModelManager.get(appContext)
    private val lock = Any()
    private val main = Handler(Looper.getMainLooper())
    private var stt: SttEngine? = null
    private var tts: TtsEngine? = null
    private val idleRelease = Runnable { releaseAll() }
    private val nativeAvailable = nativeProblem(appContext) == null

    /** The installed model a function uses: the chosen one, else the first installed of its kind. */
    fun modelFor(kind: ModelKind, preferred: String?): EdgeModel? {
        if (!nativeAvailable) return null
        val candidates = ModelCatalog.ofKind(kind)
        val chosen = candidates.firstOrNull { it.id == preferred }
        if (chosen != null && models.isInstalled(chosen)) return chosen
        return candidates.firstOrNull { models.isInstalled(it) }
    }

    fun isReady(kind: ModelKind, preferred: String?): Boolean = modelFor(kind, preferred) != null

    /** Text of a WAV take. Throws with a message for the page when there is no model or it fails. */
    fun transcribe(wav: ByteArray, language: String, preferred: String?, isCancelled: () -> Boolean): Pair<String, Long> {
        val model = modelFor(ModelKind.STT, preferred) ?: throw IllegalStateException("No dictation model is installed on this phone")
        val pcm = Wav.decode(wav)
        val text = synchronized(lock) {
            val engine = stt?.takeIf { it.model.id == model.id } ?: run {
                stt?.close()
                stt = null
                SttEngine(model, models.store.dir(model), THREADS).also { stt = it }
            }
            touch()
            engine.transcribe(pcm, language, phoneLanguage(), isCancelled)
        }
        return text to pcm.durationMs
    }

    /** Renders [text] to a 16-bit WAV at [target]; returns its duration. */
    fun synthesize(text: String, target: File, language: String?, preferred: String?, isCancelled: () -> Boolean): Long {
        val model = modelFor(ModelKind.TTS, preferred) ?: throw IllegalStateException("No reading voice is installed on this phone")
        val pcm = synchronized(lock) {
            val engine = tts?.takeIf { it.model.id == model.id } ?: run {
                tts?.close()
                tts = null
                TtsEngine(model, models.store.dir(model), THREADS).also { tts = it }
            }
            touch()
            engine.synthesize(text, language, phoneLanguage(), isCancelled)
        }
        if (isCancelled()) throw InterruptedException("Cancelled")
        if (pcm.samples.isEmpty()) throw IllegalStateException("The voice produced no audio")
        target.parentFile?.mkdirs()
        Wav.write(pcm, target)
        return pcm.durationMs
    }

    /** Frees the engine of [model] (before it is uninstalled). */
    fun release(model: EdgeModel) {
        synchronized(lock) {
            if (stt?.model?.id == model.id) {
                stt?.close()
                stt = null
            }
            if (tts?.model?.id == model.id) {
                tts?.close()
                tts = null
            }
        }
    }

    private fun touch() {
        main.removeCallbacks(idleRelease)
        main.postDelayed(idleRelease, IDLE_RELEASE_MS)
    }

    private fun releaseAll() {
        Thread({
            synchronized(lock) {
                stt?.close()
                tts?.close()
                stt = null
                tts = null
            }
        }, "terax-edge-release").apply { isDaemon = true }.start()
    }

    private fun phoneLanguage(): String = Locale.getDefault().language.ifEmpty { "en" }

    companion object {
        private const val IDLE_RELEASE_MS = 3 * 60_000L
        /** Big cores of a mid-range phone; more threads mostly add contention. */
        private const val THREADS = 4

        private const val LIBRARY = "libsherpa-onnx-jni.so"

        /**
         * Why this install cannot run edge speech, or null when it can: the sherpa-onnx library
         * ships for arm64 only. Checked on disk, so asking does not load the library.
         */
        fun nativeProblem(context: Context): String? {
            val dir = context.applicationInfo.nativeLibraryDir ?: return NO_LIBRARY
            return if (File(dir, LIBRARY).isFile) null else NO_LIBRARY
        }

        private const val NO_LIBRARY = "This build has no on-device speech library for this phone's processor"

        @Volatile
        private var instance: EdgeSpeech? = null

        fun get(context: Context): EdgeSpeech =
            instance ?: synchronized(this) { instance ?: EdgeSpeech(context).also { instance = it } }
    }
}
