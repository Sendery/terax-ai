// Vendored unchanged from k2-fsa/sherpa-onnx v2.0.4 (Apache-2.0), sherpa-onnx/kotlin-api/QnnConfig.kt.
// The JNI library reads these classes by name: keep the package, names and fields as they are.
package com.k2fsa.sherpa.onnx

data class QnnConfig(
    var backendLib: String = "",
    var contextBinary: String = "",
    var systemLib: String = "",
    var htpPerfMode: Boolean = false,
)
