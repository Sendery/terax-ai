package app.crynta.terax.companion

import java.io.File
import java.io.IOException

/**
 * Where edge models live: `<files>/models/<id>/`, one directory per catalog entry. A model is
 * installed when its directory holds every catalog file at its pinned size and a marker with
 * the catalog's fingerprint of that model; anything else (a download in progress lives in
 * `<id>.partial/`, an older revision, an id the catalog dropped) is not used and is removed by
 * [prune] or [uninstall].
 */
class ModelStore(val root: File) {
    fun dir(model: EdgeModel): File = File(root, model.id)

    fun partialDir(model: EdgeModel): File = File(root, model.id + PARTIAL)

    fun isInstalled(model: EdgeModel): Boolean {
        val dir = dir(model)
        val marker = File(dir, MARKER)
        if (!marker.isFile) return false
        val fingerprint = try {
            marker.readText().trim()
        } catch (e: IOException) {
            return false
        }
        if (fingerprint != model.fingerprint) return false
        return model.files.all { File(dir, it.path).let { f -> f.isFile && f.length() == it.bytes } }
    }

    /** Bytes the model takes on disk, the partial download included. */
    fun bytesOnDisk(model: EdgeModel): Long = sizeOf(dir(model)) + sizeOf(partialDir(model))

    /** Moves a completed download into place and marks it installed. */
    fun commit(model: EdgeModel) {
        val partial = partialDir(model)
        for (file in model.files) {
            val f = File(partial, file.path)
            if (!f.isFile || f.length() != file.bytes) throw IOException("${file.path} is missing from the download")
        }
        File(partial, MARKER).writeText(model.fingerprint)
        val dir = dir(model)
        if (dir.exists() && !dir.deleteRecursively()) throw IOException("Could not replace ${dir.path}")
        if (!partial.renameTo(dir)) throw IOException("Could not move ${model.id} into place")
    }

    /** Deletes the model, and any partial download of it. */
    fun uninstall(model: EdgeModel): Boolean {
        val a = dir(model).let { !it.exists() || it.deleteRecursively() }
        val b = partialDir(model).let { !it.exists() || it.deleteRecursively() }
        return a && b
    }

    fun discardPartial(model: EdgeModel) {
        partialDir(model).deleteRecursively()
    }

    /**
     * Removes directories no catalog entry owns any more and installs whose fingerprint is
     * stale (a model whose pinned files changed); returns the bytes freed. Partial downloads of
     * current models are kept so they can resume.
     */
    fun prune(catalog: List<EdgeModel>): Long {
        val byId = catalog.associateBy { it.id }
        var freed = 0L
        for (entry in root.listFiles().orEmpty()) {
            val id = entry.name.removeSuffix(PARTIAL)
            val model = byId[id]
            val keep = when {
                model == null -> false
                entry.name.endsWith(PARTIAL) -> true
                else -> isInstalled(model)
            }
            if (!keep) {
                val size = sizeOf(entry)
                if (entry.deleteRecursively()) freed += size
            }
        }
        return freed
    }

    companion object {
        const val MARKER = ".installed"
        const val PARTIAL = ".partial"

        fun sizeOf(file: File): Long {
            if (!file.exists()) return 0L
            if (file.isFile) return file.length()
            return file.listFiles().orEmpty().sumOf { sizeOf(it) }
        }
    }
}
