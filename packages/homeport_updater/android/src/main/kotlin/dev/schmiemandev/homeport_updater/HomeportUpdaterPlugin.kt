package dev.schmiemandev.homeport_updater

import android.Manifest
import android.app.Activity
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import io.flutter.embedding.engine.plugins.FlutterPlugin
import io.flutter.embedding.engine.plugins.activity.ActivityAware
import io.flutter.embedding.engine.plugins.activity.ActivityPluginBinding
import io.flutter.plugin.common.MethodCall
import io.flutter.plugin.common.MethodChannel
import java.io.File
import kotlin.concurrent.thread

class HomeportUpdaterPlugin : FlutterPlugin, ActivityAware, MethodChannel.MethodCallHandler {
    private lateinit var channel: MethodChannel
    private lateinit var context: Context
    private var activity: Activity? = null
    private val main = Handler(Looper.getMainLooper())

    override fun onAttachedToEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        context = binding.applicationContext
        channel = MethodChannel(binding.binaryMessenger, "homeport_updater")
        channel.setMethodCallHandler(this)
    }

    override fun onDetachedFromEngine(binding: FlutterPlugin.FlutterPluginBinding) {
        channel.setMethodCallHandler(null)
    }

    override fun onMethodCall(call: MethodCall, result: MethodChannel.Result) {
        when (call.method) {
            "appInfo" -> result.success(appInfo())
            "canInstall" -> result.success(context.packageManager.canRequestPackageInstalls())
            "openInstallSettings" -> result.success(openInstallSettings())
            "install" -> install(File(call.argument<String>("path")!!), call.argument<String>("sha256")!!, result)
            "startBackground" -> result.success(BackgroundUpdates.start(context, call.arguments()!!).let { null })
            "stopBackground" -> result.success(BackgroundUpdates.stop(context).let { null })
            "askForNotifications" -> result.success(askForNotifications().let { null })
            else -> result.notImplemented()
        }
    }

    private fun appInfo(): Map<String, Any> = mapOf(
        "packageName" to context.packageName,
        "versionCode" to ThisApp.versionCode(context),
        "sdk" to Build.VERSION.SDK_INT,
        "deviceId" to ThisApp.deviceId(context),
        "cacheDir" to context.cacheDir.path,
    )

    /** Android 13 and newer only show notifications after the user said yes. */
    private fun askForNotifications() {
        if (Build.VERSION.SDK_INT >= 33) {
            activity?.requestPermissions(arrayOf(Manifest.permission.POST_NOTIFICATIONS), BackgroundUpdates.JOB and 0xffff)
        }
    }

    private fun openInstallSettings(): Boolean {
        val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${context.packageName}"))
        val from = activity ?: return false
        from.startActivity(intent)
        return true
    }

    private fun install(apk: File, sha256: String, result: MethodChannel.Result) {
        InstallResultReceiver.listener = { status, message, confirmation ->
            if (confirmation != null) {
                val from = activity
                if (from == null) {
                    channel.invokeMethod("installStatus", mapOf("status" to "failed", "message" to "The app isn't open."))
                } else {
                    from.startActivity(confirmation)
                    channel.invokeMethod("installStatus", mapOf("status" to "confirm"))
                }
            } else {
                InstallResultReceiver.listener = null
                channel.invokeMethod("installStatus", mapOf("status" to status, "message" to message))
            }
        }
        // Copying a big APK takes a moment: not on the thread that draws.
        thread(name = "homeport-install") {
            try {
                ApkInstaller(context).install(apk, sha256)
                main.post { result.success(null) }
            } catch (error: WrongFileException) {
                InstallResultReceiver.listener = null
                main.post { result.error("wrong_file", error.message, null) }
            } catch (error: Exception) {
                InstallResultReceiver.listener = null
                main.post { result.error("install_failed", error.toString(), null) }
            }
        }
    }

    override fun onAttachedToActivity(binding: ActivityPluginBinding) {
        activity = binding.activity
    }

    override fun onReattachedToActivityForConfigChanges(binding: ActivityPluginBinding) {
        activity = binding.activity
    }

    override fun onDetachedFromActivityForConfigChanges() {
        activity = null
    }

    override fun onDetachedFromActivity() {
        activity = null
    }
}
