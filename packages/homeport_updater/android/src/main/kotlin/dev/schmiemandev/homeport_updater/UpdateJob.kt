package dev.schmiemandev.homeport_updater

import android.app.job.JobParameters
import android.app.job.JobService
import android.os.Build
import android.util.Log
import java.io.File
import java.io.FileOutputStream
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL
import kotlin.concurrent.thread
import org.json.JSONObject

/** One look for an update while the app is closed: ask, download, and install or tell the user. */
class UpdateJob : JobService() {
    @Volatile
    private var stopped = false

    @Volatile
    private var connection: HttpURLConnection? = null

    override fun onStartJob(params: JobParameters): Boolean {
        stopped = false
        thread(name = "homeport-update") {
            try {
                update()
            } catch (error: Exception) {
                // Being offline is normal, and the next time comes by itself.
                Log.i("homeport", "No update in the background: $error")
            }
            // After onStopJob Android already knows.
            if (!stopped) jobFinished(params, false)
        }
        return true
    }

    /** Wi-Fi is gone or Android needs the room. True: try again later, from where the download was. */
    override fun onStopJob(params: JobParameters): Boolean {
        stopped = true
        thread { connection?.disconnect() }
        return true
    }

    private fun update() {
        val settings = BackgroundUpdates.settings(this)
        val server = settings.getString("server", null)?.trimEnd('/') ?: return
        val key = settings.getString("key", null) ?: return
        val current = ThisApp.versionCode(this)
        // The same folder and names as in Dart, so the app can use the download too.
        val folder = File(cacheDir, "homeport")

        val answer = request(
            "$server/api/v1/apps/$key/latest?versionCode=$current" +
                "&sdk=${Build.VERSION.SDK_INT}&device=${ThisApp.deviceId(this)}",
        ) { response ->
            when (response.responseCode) {
                204 -> null
                200 -> JSONObject(response.inputStream.bufferedReader().readText())
                else -> throw IOException("homeport answered ${response.responseCode}")
            }
        }
        if (answer == null) {
            if (!ThisApp.inUse()) folder.deleteRecursively()
            return
        }
        val version = answer.getLong("versionCode")
        val sha256 = answer.getString("sha256")
        val size = answer.getLong("size")
        val path = answer.getString("path")
        if (answer.getString("packageName") != packageName || version <= current) return
        if (!Regex("[0-9a-f]{64}").matches(sha256) || !path.startsWith("/d/")) throw IOException("a strange answer")

        val apk = File(folder, "$version-$sha256.apk")
        if (apk.length() != size) download("$server$path", apk, size)
        if (stopped) return
        settings.edit().putLong("ready", version).apply()

        val byItself = settings.getBoolean("installByItself", false) &&
            settings.getLong("leftToUser", 0) != version &&
            Build.VERSION.SDK_INT >= 31 && packageManager.canRequestPackageInstalls()
        if (!byItself) return BackgroundUpdates.tellUser(this)
        // Not while the app is open, and not when the user is updating it there.
        if (ThisApp.inUse() || InstallResultReceiver.listener != null) return
        // Play Protect's window from last time can still be open. A new install would
        // cancel that one, and the user's answer with it.
        if (packageManager.packageInstaller.mySessions.any { it.isCommitted }) return
        try {
            ApkInstaller(this).install(apk, sha256, background = true)
        } catch (error: WrongFileException) {
            apk.delete()
            throw error
        }
    }

    private fun download(address: String, apk: File, size: Long) {
        apk.parentFile!!.mkdirs()
        // Another name than Dart's .part file: both may be downloading.
        val part = File("${apk.path}.background")
        // Downloads of other versions are of no use any more.
        apk.parentFile!!.listFiles()?.forEach { if (!it.name.startsWith(apk.name)) it.delete() }
        var received = part.length()
        if (received >= size) {
            part.delete()
            received = 0
        }
        request(address, from = received) { response ->
            val more = when (response.responseCode) {
                206 -> received > 0
                200 -> false
                else -> throw IOException("homeport answered ${response.responseCode}")
            }
            if (!more) received = 0
            FileOutputStream(part, more).use { output ->
                val buffer = ByteArray(1 shl 16)
                while (!stopped) {
                    val count = response.inputStream.read(buffer)
                    if (count < 0) break
                    received += count
                    if (received > size) break
                    output.write(buffer, 0, count)
                }
            }
        }
        if (stopped) return
        if (received > size) part.delete()
        if (received != size) throw IOException("the download has the wrong size")
        if (!part.renameTo(apk)) throw IOException("the download is gone")
    }

    private fun <T> request(address: String, from: Long = 0, read: (HttpURLConnection) -> T): T {
        val request = URL(address).openConnection() as HttpURLConnection
        connection = request
        try {
            request.instanceFollowRedirects = false
            request.connectTimeout = 15_000
            request.readTimeout = 30_000
            // Otherwise Android may unpack it on the way, and the size is another one.
            request.setRequestProperty("Accept-Encoding", "identity")
            if (from > 0) request.setRequestProperty("Range", "bytes=$from-")
            return read(request)
        } finally {
            connection = null
            request.disconnect()
        }
    }
}
