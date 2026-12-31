package dev.schmiemandev.homeport_updater

import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build
import java.io.File
import java.security.MessageDigest

/** The downloaded file isn't the one the server described. */
class WrongFileException : Exception("The downloaded file is damaged.")

/** Hands an APK to Android. Android checks the signature and the version. */
class ApkInstaller(private val context: Context) {
    /**
     * Returns when Android has the whole file; the outcome comes to
     * [InstallResultReceiver]. When it works, Android closes this app.
     *
     * In the [background] nothing happens when someone uses the app by now.
     */
    fun install(apk: File, sha256: String, background: Boolean = false) {
        val installer = context.packageManager.packageInstaller
        val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL).apply {
            // Android refuses an APK of any other app.
            setAppPackageName(context.packageName)
            setSize(apk.length())
            if (Build.VERSION.SDK_INT >= 31) {
                setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_NOT_REQUIRED)
            }
        }
        // Left over when the user walked away from Android's question last time.
        installer.mySessions.forEach { runCatching { installer.abandonSession(it.sessionId) } }
        val id = installer.createSession(params)
        try {
            installer.openSession(id).use { session ->
                val digest = MessageDigest.getInstance("SHA-256")
                session.openWrite("base.apk", 0, apk.length()).use { output ->
                    apk.inputStream().use { input ->
                        val buffer = ByteArray(1 shl 16)
                        while (true) {
                            val count = input.read(buffer)
                            if (count < 0) break
                            digest.update(buffer, 0, count)
                            output.write(buffer, 0, count)
                        }
                    }
                    session.fsync(output)
                }
                // Checked on the bytes that go to Android, not on an earlier read.
                val actual = digest.digest().joinToString("") { "%02x".format(it) }
                if (!actual.equals(sha256, ignoreCase = true)) throw WrongFileException()
                // Android 14 can also wait for a good moment by itself, but that
                // turned out to be only when the whole phone is idle.
                if (background && ThisApp.inUse()) return session.abandon()
                session.commit(resultIntent(id, background).intentSender)
            }
        } catch (error: Exception) {
            runCatching { installer.abandonSession(id) }
            throw error
        }
    }

    private fun resultIntent(id: Int, background: Boolean): PendingIntent {
        val intent = Intent(context, InstallResultReceiver::class.java).setPackage(context.packageName)
            .putExtra(InstallResultReceiver.BACKGROUND, background)
        // Android adds the result to this intent, so it has to be mutable.
        val mutable = if (Build.VERSION.SDK_INT >= 31) PendingIntent.FLAG_MUTABLE else 0
        return PendingIntent.getBroadcast(context, id, intent, PendingIntent.FLAG_UPDATE_CURRENT or mutable)
    }
}
