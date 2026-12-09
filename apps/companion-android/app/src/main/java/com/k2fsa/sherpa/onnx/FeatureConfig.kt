// Vendored unchanged from k2-fsa/sherpa-onnx v2.0.4 (Apache-2.0), sherpa-onnx/kotlin-api/FeatureConfig.kt.
// The JNI library reads these classes by name: keep the package, names and fields as they are.
package com.k2fsa.sherpa.onnx

data class FeatureConfig(
    var sampleRate: Int = 16000,
    var featureDim: Int = 80,
    var dither: Float = 0.0f
)

fun getFeatureConfig(sampleRate: Int, featureDim: Int): FeatureConfig {
    return FeatureConfig(sampleRate = sampleRate, featureDim = featureDim)
}
