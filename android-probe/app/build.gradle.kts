import org.jetbrains.kotlin.gradle.dsl.JvmTarget

// AGP 9 compiles Kotlin itself, so the app no longer applies the
// org.jetbrains.kotlin.android plugin. The root build file still names it
// (apply false) to pick the Kotlin version, which Dependabot keeps current.
plugins {
    id("com.android.application")
}

android {
    namespace = "dev.ktmodo.probe"
    compileSdk = 35

    defaultConfig {
        applicationId = "dev.ktmodo.probe"
        minSdk = 31 // Android 12+: BLUETOOTH_SCAN / BLUETOOTH_CONNECT runtime permissions
        targetSdk = 35
        versionCode = 1
        versionName = "0.1"
    }

    // The release key comes only from the environment (CI's secrets, see the
    // README, "Releases"); it is never in the repo. Without it there is no
    // release signing, and local builds stay debug builds as before.
    val releaseKeystore = System.getenv("PROBE_KEYSTORE")?.takeIf { it.isNotBlank() }
    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("PROBE_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("PROBE_KEY_ALIAS")
                keyPassword = System.getenv("PROBE_KEY_PASSWORD")
            }
        }
    }

    buildTypes {
        release {
            isMinifyEnabled = false
            if (releaseKeystore != null) signingConfig = signingConfigs.getByName("release")
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    testOptions {
        unitTests.all { it.testLogging { events("passed", "failed"); showStandardStreams = false } }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

base {
    archivesName.set("pitbox-tap-probe")
}

dependencies {
    // No AndroidX: plain android.app.Activity + Kotlin stdlib keeps the app tiny.
    testImplementation("junit:junit:4.13.2")
}
