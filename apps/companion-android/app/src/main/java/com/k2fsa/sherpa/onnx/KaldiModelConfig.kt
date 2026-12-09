// Vendored unchanged from k2-fsa/sherpa-onnx v2.0.4 (Apache-2.0), sherpa-onnx/kotlin-api/KaldiModelConfig.kt.
// The JNI library reads these classes by name: keep the package, names and fields as they are.
package com.k2fsa.sherpa.onnx

/**
 * An exported Vosk ONNX model directory. No separate tokens file is needed.
 * On Android, copy the directory to the filesystem and create the recognizer
 * without an AssetManager.
 */
data class KaldiModelConfig(
    var modelDir: String = "",
)
