plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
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

    buildTypes {
        release {
            isMinifyEnabled = false
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions {
        jvmTarget = "17"
    }
    testOptions {
        unitTests.all { it.testLogging { events("passed", "failed"); showStandardStreams = false } }
    }
}

base {
    archivesName.set("pitbox-tap-probe")
}

dependencies {
    // No AndroidX: plain android.app.Activity + Kotlin stdlib keeps the app tiny.
    testImplementation("junit:junit:4.13.2")
}
