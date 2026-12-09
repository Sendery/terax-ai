package app.crynta.terax.companion

import android.content.Context
import android.os.Handler
import android.os.Looper
import android.os.StatFs
import java.io.File
import java.io.IOException
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors
import java.util.concurrent.atomic.AtomicBoolean
import org.json.JSONArray
import org.json.JSONObject

/**
 * Installs and removes edge models for the process: one download at a time, others queued,
 * progress kept here so Settings can be closed and reopened while a model downloads. A
 * download survives as long as the app's process does; an interrupted one resumes from the
 * files (and the partial file) already on disk.
 */
class ModelManager private constructor(context: Context) {
    enum class Phase(val key: String) { IDLE("idle"), QUEUED("queued"), DOWNLOADING("downloading"), FAILED("failed") }

    data class Status(val phase: Phase = Phase.IDLE, val doneBytes: Long = 0L, val error: String? = null)

    private val appContext = context.applicationContext
    val store = ModelStore(File(appContext.filesDir, "models"))
    private val main = Handler(Looper.getMainLooper())
    private val worker: ExecutorService = Executors.newSingleThreadExecutor { runnable ->
        Thread(runnable, "terax-models").apply { isDaemon = true }
    }
    private val statuses = HashMap<String, Status>()
    private val cancels = HashMap<String, AtomicBoolean>()
    private val listeners = LinkedHashMap<Any, () -> Unit>()
    private val downloader = ModelDownloader()

    init {
        worker.execute {
            try {
                store.root.mkdirs()
                store.prune(ModelCatalog.ALL)
            } catch (e: SecurityException) {
            }
        }
    }

    fun listen(owner: Any, listener: (() -> Unit)?) {
        if (listener == null) listeners.remove(owner) else listeners[owner] = listener
    }

    fun status(id: String): Status = synchronized(statuses) { statuses[id] ?: Status() }

    fun isInstalled(model: EdgeModel): Boolean = store.isInstalled(model)

    fun install(id: String) {
        val model = ModelCatalog.find(id) ?: return
        if (store.isInstalled(model)) return
        val cancel = AtomicBoolean(false)
        synchronized(statuses) {
            val phase = statuses[id]?.phase
            if (phase == Phase.QUEUED || phase == Phase.DOWNLOADING) return
            statuses[id] = Status(Phase.QUEUED)
            cancels[id] = cancel
        }
        changed()
        worker.execute { download(model, cancel) }
    }

    fun cancel(id: String) {
        synchronized(statuses) {
            cancels.remove(id)?.set(true)
            statuses.remove(id)
        }
        changed()
    }

    /**
     * Removes the model's files (and a partial download). [beforeDelete] frees its engine
     * first; it runs on the models thread, since it may wait for a take in progress.
     */
    fun uninstall(id: String, beforeDelete: (EdgeModel) -> Unit) {
        val model = ModelCatalog.find(id) ?: return
        cancel(id)
        worker.execute {
            beforeDelete(model)
            store.uninstall(model)
            changed()
        }
    }

    private fun download(model: EdgeModel, cancel: AtomicBoolean) {
        if (cancel.get()) return
        update(model.id, Status(Phase.DOWNLOADING, 0L))
        try {
            val partial = store.partialDir(model)
            if (!partial.isDirectory && !partial.mkdirs()) throw IOException("Could not create ${partial.path}")
            val needed = model.sizeBytes - ModelStore.sizeOf(partial)
            val free = StatFs(store.root.path).availableBytes
            if (needed + SPACE_MARGIN > free) {
                throw IOException("Not enough free space: it needs ${megabytes(needed)} MB and ${megabytes(free)} MB are free")
            }
            var before = 0L
            for (file in model.files) {
                downloader.fetchWithRetry(file, File(partial, file.path), { cancel.get() }, { done ->
                    update(model.id, Status(Phase.DOWNLOADING, before + done))
                })
                before += file.bytes
            }
            if (cancel.get()) throw ModelDownloader.Cancelled()
            store.commit(model)
            synchronized(statuses) {
                statuses.remove(model.id)
                cancels.remove(model.id)
            }
            changed()
        } catch (e: ModelDownloader.Cancelled) {
            // Cancelled from Settings: what was downloaded is dropped, the space freed.
            store.discardPartial(model)
            changed()
        } catch (e: IOException) {
            if (cancel.get()) {
                store.discardPartial(model)
                changed()
            } else {
                update(model.id, Status(Phase.FAILED, 0L, e.message ?: "The download failed"))
            }
        } catch (e: SecurityException) {
            update(model.id, Status(Phase.FAILED, 0L, e.message ?: "The download was not allowed"))
        }
    }

    private var lastPost = 0L

    private fun update(id: String, status: Status) {
        synchronized(statuses) {
            if (cancels[id]?.get() != false && status.phase != Phase.FAILED) return
            statuses[id] = status
        }
        // Progress arrives often; the page needs a few frames a second at most.
        val now = System.nanoTime()
        if (status.phase == Phase.DOWNLOADING && now - lastPost < PROGRESS_EVERY_NS) return
        lastPost = now
        changed()
    }

    private fun changed() {
        main.post { listeners.values.toList().forEach { it() } }
    }

    /** What Settings shows for every model in the catalog. */
    fun json(engineAvailable: Boolean, unavailableReason: String?): JSONArray {
        val list = JSONArray()
        for (model in ModelCatalog.ALL) {
            val status = status(model.id)
            val installed = store.isInstalled(model)
            list.put(
                model.toJson()
                    .put("installed", installed)
                    .put("bytesOnDisk", store.bytesOnDisk(model))
                    .put("state", status.phase.key)
                    .put("doneBytes", status.doneBytes)
                    .put("error", status.error ?: JSONObject.NULL)
                    .put("available", engineAvailable)
                    .put("unavailableReason", unavailableReason ?: JSONObject.NULL)
            )
        }
        return list
    }

    fun freeBytes(): Long = try {
        StatFs(appContext.filesDir.path).availableBytes
    } catch (e: IllegalArgumentException) {
        0L
    }

    companion object {
        /** Room left free after a download, so the phone never fills up because of a model. */
        private const val SPACE_MARGIN = 200L * 1024 * 1024
        private const val PROGRESS_EVERY_NS = 250_000_000L

        @Volatile
        private var instance: ModelManager? = null

        fun get(context: Context): ModelManager =
            instance ?: synchronized(this) { instance ?: ModelManager(context).also { instance = it } }

        private fun megabytes(bytes: Long): Long = (bytes + 999_999) / 1_000_000
    }
}
