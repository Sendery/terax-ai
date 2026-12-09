package app.crynta.terax.companion

import java.io.File
import java.nio.file.Files
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test

class ModelStoreTest {
    private lateinit var root: File
    private lateinit var store: ModelStore
    private val model = EdgeModel(
        id = "stt-test",
        kind = ModelKind.STT,
        title = "Test",
        description = "",
        languages = listOf("es"),
        license = "MIT",
        source = "example",
        engine = ModelEngine.Cohere("e.onnx", "d.onnx", "t.txt", listOf("es")),
        files = listOf(
            ModelFile("e.onnx", "https://x/e", "0".repeat(64), 3),
            ModelFile("t.txt", "https://x/t", "1".repeat(64), 2),
        ),
    )

    @Before
    fun setUp() {
        root = Files.createTempDirectory("store").toFile()
        store = ModelStore(root)
    }

    @After
    fun tearDown() {
        root.deleteRecursively()
    }

    private fun download() {
        val partial = store.partialDir(model)
        partial.mkdirs()
        File(partial, "e.onnx").writeBytes(byteArrayOf(1, 2, 3))
        File(partial, "t.txt").writeBytes(byteArrayOf(1, 2))
    }

    @Test
    fun installsOnlyACompleteDownload() {
        assertFalse(store.isInstalled(model))
        download()
        assertFalse(store.isInstalled(model))
        assertEquals(5L, store.bytesOnDisk(model))
        store.commit(model)
        assertTrue(store.isInstalled(model))
        assertFalse(store.partialDir(model).exists())
    }

    @Test
    fun aTruncatedOrStaleInstallIsNotInstalled() {
        download()
        store.commit(model)
        File(store.dir(model), "t.txt").writeBytes(byteArrayOf(1))
        assertFalse(store.isInstalled(model))
        File(store.dir(model), "t.txt").writeBytes(byteArrayOf(1, 2))
        assertTrue(store.isInstalled(model))
        val changed = model.copy(files = model.files.map { it.copy(sha256 = "2".repeat(64)) })
        assertFalse(store.isInstalled(changed))
    }

    @Test
    fun uninstallFreesEverything() {
        download()
        store.commit(model)
        download()
        assertTrue(store.uninstall(model))
        assertEquals(0L, store.bytesOnDisk(model))
        assertFalse(store.dir(model).exists())
    }

    @Test
    fun pruneRemovesWhatTheCatalogNoLongerOwns() {
        download()
        store.commit(model)
        File(root, "old-model").mkdirs()
        File(File(root, "old-model"), "x").writeBytes(ByteArray(7))
        download()
        val freed = store.prune(listOf(model))
        assertEquals(7L, freed)
        assertTrue(store.isInstalled(model))
        assertTrue(store.partialDir(model).exists())
        assertFalse(File(root, "old-model").exists())
        // An install whose pinned files changed is dropped.
        val changed = model.copy(files = model.files.map { it.copy(sha256 = "3".repeat(64)) })
        store.prune(listOf(changed))
        assertFalse(store.dir(model).exists())
    }
}
