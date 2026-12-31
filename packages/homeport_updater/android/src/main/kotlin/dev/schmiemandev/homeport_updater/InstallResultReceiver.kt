package dev.schmiemandev.homeport_updater

import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.pm.PackageInstaller
import android.os.Build

class InstallResultReceiver : BroadcastReceiver() {
    override fun onReceive(context: Context, intent: Intent) {
        val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)
        val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE)
        val verification = verificationProblem(intent)
        if (intent.getBooleanExtra(BACKGROUND, false)) return inBackground(context, intent, status, verification)
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Android wants to ask the user first: this opens its question.
            listener?.invoke("confirm", null, confirmation(intent))
            return
        }
        val name = verification ?: when (status) {
            PackageInstaller.STATUS_SUCCESS -> "installed"
            PackageInstaller.STATUS_FAILURE_ABORTED -> "cancelled"
            PackageInstaller.STATUS_FAILURE_BLOCKED -> "blocked"
            PackageInstaller.STATUS_FAILURE_CONFLICT, PackageInstaller.STATUS_FAILURE_INCOMPATIBLE,
            PackageInstaller.STATUS_FAILURE_INVALID -> "refused"
            PackageInstaller.STATUS_FAILURE_STORAGE -> "storage"
            else -> "failed"
        }
        listener?.invoke(name, message, null)
    }

    /** Nobody is looking at the app, so never open a window: at most a notification. */
    private fun inBackground(context: Context, intent: Intent, status: Int, verification: String?) {
        when (status) {
            PackageInstaller.STATUS_SUCCESS -> return
            // Play Protect said no: it may agree when the user is there to answer.
            // Otherwise the user started the update in the app meanwhile.
            PackageInstaller.STATUS_FAILURE_ABORTED -> {
                val message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE).orEmpty()
                if (verification == null && !message.startsWith("INSTALL_FAILED_VERIFICATION")) return
            }
            PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                abandon(context, intent)
                return BackgroundUpdates.tellUser(context)
            }
        }
        BackgroundUpdates.leaveToUser(context)
        BackgroundUpdates.tellUser(context)
    }

    private fun abandon(context: Context, intent: Intent) {
        val id = intent.getIntExtra(PackageInstaller.EXTRA_SESSION_ID, -1)
        runCatching { context.packageManager.packageInstaller.abandonSession(id) }
    }

    /**
     * Google's developer verification stopped it. Written out, because the
     * names are only in Android 16 QPR2 (API 36.1) and newer.
     */
    private fun verificationProblem(intent: Intent): String? {
        val reason = "android.content.pm.extra.DEVELOPER_VERIFICATION_FAILURE_REASON"
        if (!intent.hasExtra(reason)) return null
        val developerBlocked = 2
        return if (intent.getIntExtra(reason, 0) == developerBlocked) "unregistered" else "unverified"
    }

    private fun confirmation(intent: Intent): Intent? =
        if (Build.VERSION.SDK_INT >= 33) {
            intent.getParcelableExtra(Intent.EXTRA_INTENT, Intent::class.java)
        } else {
            @Suppress("DEPRECATION") intent.getParcelableExtra(Intent.EXTRA_INTENT)
        }

    companion object {
        const val BACKGROUND = "homeport_background"

        /** Set while the user is updating in the open app; called on the main thread. */
        @Volatile
        var listener: ((status: String, message: String?, confirmation: Intent?) -> Unit)? = null
    }
}
