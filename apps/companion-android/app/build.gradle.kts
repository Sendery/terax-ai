plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

android {
    namespace = "app.crynta.terax.companion"
    compileSdk = 35

    defaultConfig {
        applicationId = "app.crynta.terax.companion"
        minSdk = 26
        targetSdk = 35
        versionCode = 1
        versionName = "0.1.0"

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

dependencies {
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    // The scanner calls androidx.core (ContextCompat, ActivityCompat) at runtime, but the
    // zxing-android-embedded POM does not declare it. 1.6.0 is the version it was built against.
    runtimeOnly("androidx.core:core:1.6.0")

    testImplementation("junit:junit:4.13.2")
}
