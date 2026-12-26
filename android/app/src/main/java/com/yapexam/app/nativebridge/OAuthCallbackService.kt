package com.yapexam.app.nativebridge

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.Service
import android.content.Intent
import android.os.Handler
import android.os.Looper
import android.os.ResultReceiver
import com.yapexam.app.R

/** Keep the process serving the loopback socket while Chrome covers the Activity.
 * Never restart a login or put any authorization data in a service intent. */
class AgyCallbackService : OAuthCallbackService()

open class OAuthCallbackService : Service() {
    private val handler = Handler(Looper.getMainLooper())

    override fun onBind(intent: Intent?) = null

    @Suppress("DEPRECATION")
    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val ready = intent?.getParcelableExtra<ResultReceiver>("ready")
        try {
            val channel = "oauth"
            getSystemService(NotificationManager::class.java).createNotificationChannel(
                NotificationChannel(channel, getString(R.string.oauth_channel), NotificationManager.IMPORTANCE_LOW)
            )
            startForeground(if (this is AgyCallbackService) 1456 else 1455, Notification.Builder(this, channel)
                .setSmallIcon(android.R.drawable.ic_lock_lock)
                .setContentTitle(getString(if (this is AgyCallbackService) R.string.agy_waiting else R.string.oauth_waiting))
                .setOngoing(true)
                .build())
            // Independent backstop even if the WebView or Activity disappears.
            handler.postDelayed({ stopSelf(startId) }, 165_000)
            ready?.send(1, null)
        } catch (_: Exception) {
            ready?.send(0, null)
            stopSelf(startId)
        }
        return START_NOT_STICKY
    }

    override fun onTimeout(startId: Int) = stopSelf(startId)
    override fun onTimeout(startId: Int, fgsType: Int) = stopSelf(startId)

    override fun onDestroy() {
        handler.removeCallbacksAndMessages(null)
        super.onDestroy()
    }
}
