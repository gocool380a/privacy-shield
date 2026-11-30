package dev.privacyshield.app

import android.app.Application
import com.google.firebase.Firebase
import com.google.firebase.initialize

class PrivacyShieldApp : Application() {
    override fun onCreate() {
        super.onCreate()
        Firebase.initialize(context = this)
        installAppCheck() // App Check is required by Firebase AI Logic
    }
}
