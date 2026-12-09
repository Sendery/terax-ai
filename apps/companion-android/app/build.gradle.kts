plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

val companionVersion = (findProperty("companionVersion") as String?)?.removePrefix("v") ?: "0.1.0"

/** major.minor.patch[-dev.N] as an increasing integer: 0.9.0-dev.33 is 90033. */
fun companionVersionCode(version: String): Int {
    val numbers = Regex("""\d+""").findAll(version).map { it.value.toInt() }.toList()
    val (major, minor, patch) = (numbers + listOf(0, 0, 0)).take(3)
    val pre = numbers.getOrNull(3)?.coerceAtMost(99) ?: 99
    return major * 1_000_000 + minor * 10_000 + patch * 100 + pre
}

android {
    namespace = "app.crynta.terax.companion"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.crynta.terax.companion"
        minSdk = 26
        targetSdk = 35
        // A release passes the desktop version (-PcompanionVersion=0.9.0-dev.33) so the APK on a
        // GitHub release carries the same version as the desktop build it pairs with.
        versionName = companionVersion
        versionCode = companionVersionCode(companionVersion)

        ndk {
            abiFilters.add("arm64-v8a")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        // BuildConfig.VERSION_NAME is what the app reports to desktops (X-Terax-Client).
        buildConfig = true
    }

    testOptions {
        unitTests.all { test ->
            // EdgeEngineHostTest: a folder for the catalog's models; optional, the test skips
            // without it.
            val models = System.getenv("TERAX_EDGE_MODELS").orEmpty()
            test.environment("TERAX_EDGE_MODELS", models)
            test.inputs.property("edgeHostTest", models)
            test.maxHeapSize = "2g"
        }
    }

    packaging {
        jniLibs {
            useLegacyPackaging = true
            keepDebugSymbols.add("**/libtailcat.so")
        }
    }
}

val checkTailcatBinary = tasks.register("checkTailcatBinary") {
    val binary = layout.projectDirectory.file("src/main/jniLibs/arm64-v8a/libtailcat.so").asFile
    doLast {
        if (!binary.isFile) {
            throw GradleException(
                "The tailcat binary is missing: $binary\n" +
                    "Run scripts/fetch-tailcat.sh from the project root (apps/companion-android), then build again."
            )
        }
    }
}

tasks.named("preBuild") {
    dependsOn(checkTailcatBinary)
}

val onnxRuntime = "1.32.0"

dependencies {
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    // FileProvider for camera captures. The scanner also calls androidx.core at runtime without
    // declaring it in its POM; this version is backward compatible with what it was built against.
    implementation("androidx.core:core:1.13.1")
    // The on-device speech models (Cohere Transcribe 2, Kitten TTS 2, Kokoro) run on it.
    implementation("com.microsoft.onnxruntime:onnxruntime-android:$onnxRuntime")

    testImplementation("junit:junit:4.13.2")
    // Android's org.json is a stub in local unit tests; the real implementation runs the JSON logic.
    testImplementation("org.json:json:20240303")
    // The desktop build of the same ONNX Runtime, for EdgeEngineHostTest on a Mac.
    testImplementation("com.microsoft.onnxruntime:onnxruntime:$onnxRuntime")
}

// Unit tests run on the JVM: they take ONNX Runtime's desktop artifact, not the Android one.
configurations.matching { it.name.contains("UnitTest") }.configureEach {
    exclude(group = "com.microsoft.onnxruntime", module = "onnxruntime-android")
}
