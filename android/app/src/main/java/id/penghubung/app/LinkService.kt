package id.penghubung.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import kotlinx.coroutines.CompletableDeferred

/** Menjaga proses tetap hidup supaya komputer bisa menghubungi HP kapan saja. */
class LinkService : Service() {
    override fun onBind(intent: Intent?): IBinder? = null

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        if (intent?.action == STOP_SHARE) ScreenShare.stopAll()
        show(sharing)
        return START_STICKY
    }

    private fun show(share: Boolean) {
        val open = PendingIntent.getActivity(this, 0, Intent(this, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE)
        val n = Notification.Builder(this, QUIET)
            .setSmallIcon(R.drawable.ic_note).setContentIntent(open).setOngoing(true)
            .setContentTitle(if (share) "Layar HP dibagikan" else "Terhubung ke stasiun")
            .setContentText(if (share) "Komputer yang diizinkan bisa melihat layar ini." else "Komputer yang dipasangkan bisa menghubungi HP ini.")
        if (share) n.addAction(Notification.Action.Builder(null, "Berhenti", PendingIntent.getService(this, 1, Intent(this, LinkService::class.java).setAction(STOP_SHARE), PendingIntent.FLAG_IMMUTABLE)).build())
        try {
            if (Build.VERSION.SDK_INT >= 29) {
                val type = ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE or if (share) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PROJECTION else 0
                startForeground(1, n.build(), type)
            } else startForeground(1, n.build())
            ready?.complete(Unit)
        } catch (e: Exception) {
            ready?.completeExceptionally(e)
            if (!share) stopSelf()
        }
        ready = null
    }

    companion object {
        private const val QUIET = "stasiun"
        private const val ALERT = "permintaan"
        private const val STOP_SHARE = "berhenti"
        private var sharing = false
        private var ready: CompletableDeferred<Unit>? = null

        fun channels(c: Context) = c.getSystemService(NotificationManager::class.java).createNotificationChannels(listOf(
            NotificationChannel(QUIET, "Status sambungan", NotificationManager.IMPORTANCE_LOW),
            NotificationChannel(ALERT, "Permintaan dan file", NotificationManager.IMPORTANCE_HIGH),
        ))

        /** Ditolak Android bila aplikasi sedang di latar belakang; dicoba lagi saat dibuka. */
        fun start(c: Context) { runCatching { channels(c); c.startForegroundService(Intent(c, LinkService::class.java)) } }

        /** Android mewajibkan jenis mediaProjection aktif sebelum layar boleh ditangkap. */
        suspend fun share(c: Context, on: Boolean) {
            sharing = on
            val d = CompletableDeferred<Unit>()
            ready = d
            c.startForegroundService(Intent(c, LinkService::class.java))
            d.await()
        }

        fun notify(c: Context, title: String, text: String, tap: PendingIntent? = null, id: Int = title.hashCode()) {
            channels(c)
            val n = Notification.Builder(c, ALERT).setSmallIcon(R.drawable.ic_note).setContentTitle(title).setContentText(text).setAutoCancel(true)
                .setContentIntent(tap ?: PendingIntent.getActivity(c, 0, Intent(c, MainActivity::class.java), PendingIntent.FLAG_IMMUTABLE))
            runCatching { c.getSystemService(NotificationManager::class.java).notify(id, n.build()) }
        }
        fun cancel(c: Context, id: Int) = c.getSystemService(NotificationManager::class.java).cancel(id)
    }
}
