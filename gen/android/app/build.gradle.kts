import java.util.Properties

plugins {
    id("com.android.application")
    id("rust")
}

android {
    namespace="com.xphost.renrs"
    compileSdk = 37
    defaultConfig {
        applicationId = "com.xphost.renrs"
        minSdk = 24
        targetSdk = 37
        versionCode = 1
        versionName = "1.0"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
    sourceSets.getByName("main") {
        // Vulkan validation layers
        val ndkHome = System.getenv("NDK_HOME")
        jniLibs.srcDir("${ndkHome}/sources/third_party/vulkan/src/build-android/jniLibs")
    }
    // CI produces an unsigned release. Only an explicit local config opts into signing.
    val keystore = rootProject.file("keystore.properties")
    if (keystore.isFile) {
        val credentials = Properties().apply {
            keystore.inputStream().use { load(it) }
        }
        fun required(name: String): String = credentials.getProperty(name)
            ?.takeIf { it.isNotBlank() }
            ?: error("Missing $name in keystore.properties")
        signingConfigs.create("release") {
            keyAlias = required("keyAlias")
            keyPassword = required("keyPassword")
            storePassword = required("storePassword")
            storeFile = rootProject.file(required("storeFile"))
        }
    }
    buildTypes {
        getByName("debug") {
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            if (keystore.isFile) signingConfig = signingConfigs.getByName("release")
            isMinifyEnabled = true
            optimization {
                enable = true
            }
            proguardFiles(
                *fileTree(".") {
                    include("**/*.pro")
                    exclude("build/**")
                }
                    .plus(getDefaultProguardFile("proguard-android-optimize.txt"))
                    .toList().toTypedArray()
            )
        }
    }
    buildFeatures {
        buildConfig = true
    }
}

rust {
    rootDirRel = "../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.6.1")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
}
