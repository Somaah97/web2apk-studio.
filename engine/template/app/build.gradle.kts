import java.util.Properties

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
}

// Written by engine/prepare.mjs for every build. Values are validated there.
val appConfig = Properties().apply {
    rootProject.file("app.properties").inputStream().use { load(it) }
}

android {
    namespace = "studio.web2apk.shell"
    compileSdk = 35

    defaultConfig {
        applicationId = appConfig.getProperty("applicationId")
        minSdk = 26
        targetSdk = 35
        versionCode = appConfig.getProperty("versionCode").toInt()
        versionName = appConfig.getProperty("versionName")
        manifestPlaceholders["screenOrientation"] = appConfig.getProperty("screenOrientation")
    }

    buildTypes {
        release {
            // Signed afterwards by engine/sign.sh, so Gradle never sees the key.
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"))
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    kotlinOptions { jvmTarget = "17" }
    lint { checkReleaseBuilds = false }
    // The default skips folders that start with "_", which many site builders use.
    androidResources { ignoreAssetsPattern = "!.svn:!.git:!.ds_store" }
}

dependencies {
    implementation("androidx.core:core:1.13.1")
    implementation("androidx.webkit:webkit:1.12.1")
}
