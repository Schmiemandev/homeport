package dev.schmiemandev.homeport_updater

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.job.JobInfo
import android.app.job.JobScheduler
import android.content.ComponentName
import android.content.Context
import android.content.SharedPreferences

/**
 * Looks for updates now and then while the app is closed. The settings are
 * kept here, because no Dart code runs then.
 */
internal object BackgroundUpdates {
    // "home" in ASCII, to stay clear of the app's own job numbers.
    const val JOB = 0x686f6d65
    private const val NOTIFICATION = "homeport_update"

    fun settings(context: Context): SharedPreferences =
        context.getSharedPreferences("homeport_updater", Context.MODE_PRIVATE)

    fun start(context: Context, options: Map<String, Any?>) {
        settings(context).edit()
            .putString("server", options["server"] as String)
            .putString("key", options["key"] as String)
            .putBoolean("installByItself", options["installByItself"] as Boolean)
            .putString("title", options["title"] as String)
            .putString("text", options["text"] as String)
            .putString("channel", options["channel"] as String)
            .apply()
        // The app is open and can tell about the update itself.
        context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION, 0)

        val job = JobInfo.Builder(JOB, ComponentName(context, UpdateJob::class.java))
            .setPeriodic((options["everyMinutes"] as Int) * 60_000L)
            .setRequiredNetworkType(
                if (options["onlyOnWifi"] as Boolean) JobInfo.NETWORK_TYPE_UNMETERED else JobInfo.NETWORK_TYPE_ANY,
            )
            .setRequiresBatteryNotLow(true)
            .setPersisted(true)
            .build()
        val scheduler = context.getSystemService(JobScheduler::class.java)
        // Scheduling again starts the waiting over, so only when something changed.
        @Suppress("DEPRECATION")
        val same = scheduler.getPendingJob(JOB)?.let {
            it.intervalMillis == job.intervalMillis && it.networkType == job.networkType
        } ?: false
        if (!same) scheduler.schedule(job)
    }

    fun stop(context: Context) {
        context.getSystemService(JobScheduler::class.java).cancel(JOB)
        context.getSystemService(NotificationManager::class.java).cancel(NOTIFICATION, 0)
        settings(context).edit().clear().apply()
    }

    /** This version was refused. Trying again could show Play Protect's window every few hours. */
    fun leaveToUser(context: Context) {
        val settings = settings(context)
        settings.edit().putLong("leftToUser", settings.getLong("ready", 0)).apply()
    }

    /** Says that an update is waiting for the user, once per version. Does nothing without permission. */
    fun tellUser(context: Context) {
        val settings = settings(context)
        val version = settings.getLong("ready", 0)
        if (version == 0L || settings.getLong("told", 0) == version) return
        val manager = context.getSystemService(NotificationManager::class.java)
        if (!manager.areNotificationsEnabled()) return
        val channel = NotificationChannel(
            NOTIFICATION,
            settings.getString("channel", null) ?: return,
            NotificationManager.IMPORTANCE_LOW,
        )
        manager.createNotificationChannel(channel)
        val open = context.packageManager.getLaunchIntentForPackage(context.packageName) ?: return
        val notification = Notification.Builder(context, NOTIFICATION)
            .setSmallIcon(android.R.drawable.stat_sys_download_done)
            .setContentTitle(settings.getString("title", null))
            .setContentText(settings.getString("text", null))
            .setContentIntent(PendingIntent.getActivity(context, JOB, open, PendingIntent.FLAG_IMMUTABLE))
            .setAutoCancel(true)
            .build()
        manager.notify(NOTIFICATION, 0, notification)
        settings.edit().putLong("told", version).apply()
    }
}
