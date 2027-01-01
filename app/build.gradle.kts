plugins { id("com.android.application") }

android {
    namespace = "space.vortexmc.underpass"
    compileSdk = 37
    defaultConfig {
        applicationId = "space.vortexmc.underpass"
        minSdk = 33
        targetSdk = 36
        versionCode = 18
        versionName = "0.10.2"
        // -Pabi=x86_64 builds for an emulator. Releases are for phones.
        ndk { abiFilters += (project.findProperty("abi") as String?) ?: "arm64-v8a" }
    }
    // The window's page, the same one the Linux app shows.
    sourceSets { getByName("main") { assets.srcDir("../shared") } }
    buildTypes {
        debug { applicationIdSuffix = ".debug" }
        release {
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
    }
    packaging { jniLibs { useLegacyPackaging = true } }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }
}

dependencies {
    // The engine, built from source by engine/build.sh.
    implementation(files("libs/libbox.aar"))
    implementation("com.journeyapps:zxing-android-embedded:4.3.0")
    testImplementation("junit:junit:4.13.2")
    testImplementation("org.json:json:20250517")
}

tasks.withType<Test>().configureEach {
    systemProperty("template", rootProject.file("build/proxy-template.json").path)
}
