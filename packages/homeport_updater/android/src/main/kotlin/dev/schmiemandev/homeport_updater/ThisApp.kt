package dev.schmiemandev.homeport_updater

import android.app.ActivityManager
import android.content.Context
import android.os.Build
import java.io.File
import java.util.UUID

internal object ThisApp {
    fun versionCode(context: Context): Long {
        val info = context.packageManager.getPackageInfo(context.packageName, 0)
        return if (Build.VERSION.SDK_INT >= 28) info.longVersionCode else @Suppress("DEPRECATION") info.versionCode.toLong()
    }

    /** A random id made for this app on this phone. It says nothing about the phone or its owner. */
    fun deviceId(context: Context): String {
        // In a folder that Android's backup skips, so a new phone gets its own id.
        val file = File(context.noBackupFilesDir, "homeport_device_id")
        if (file.exists()) return file.readText()
        return UUID.randomUUID().toString().also(file::writeText)
    }

    /** Whether someone sees or hears the app now: on the screen, or playing music for example. */
    fun inUse(): Boolean {
        val state = ActivityManager.RunningAppProcessInfo()
        ActivityManager.getMyMemoryState(state)
        return state.importance <= ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE
    }
}
