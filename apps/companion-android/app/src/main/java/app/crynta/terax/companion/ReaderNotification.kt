package app.crynta.terax.companion

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.graphics.drawable.Icon
import android.media.session.MediaSession

/** The media notification of the Reader: mark, previous, play/pause, next and speed. */
internal object ReaderNotification {
    const val ID = 4101
    private const val CHANNEL = "reader"

    data class Content(
        val title: String,
        val subtitle: String,
        val playing: Boolean,
        val speed: Float,
        val desktopId: String?,
    )

    fun ensureChannel(context: Context) {
        val manager = context.getSystemService(NotificationManager::class.java) ?: return
        if (manager.getNotificationChannel(CHANNEL) != null) return
        val channel = NotificationChannel(
            CHANNEL,
            context.getString(R.string.reader_channel),
            NotificationManager.IMPORTANCE_LOW,
        )
        channel.description = context.getString(R.string.reader_channel_description)
        channel.setShowBadge(false)
        manager.createNotificationChannel(channel)
    }

    fun build(context: Context, token: MediaSession.Token, content: Content): Notification {
        val actions = listOf(
            action(context, R.drawable.ic_action_mark, R.string.reader_mark, "mark", 1),
            action(context, R.drawable.ic_action_previous, R.string.reader_previous, "previous", 2),
            if (content.playing) {
                action(context, R.drawable.ic_action_pause, R.string.reader_pause, "pause", 3)
            } else {
                action(context, R.drawable.ic_action_play, R.string.reader_play, "resume", 3)
            },
            action(context, R.drawable.ic_action_next, R.string.reader_next, "next", 4),
            Notification.Action.Builder(
                Icon.createWithResource(context, R.drawable.ic_action_speed),
                ReaderOp.speedLabel(content.speed),
                ReaderService.controlPendingIntent(context, "cycle-speed", 5),
            ).build(),
        )
        val builder = Notification.Builder(context, CHANNEL)
            .setSmallIcon(R.drawable.ic_stat_reader)
            .setContentTitle(content.title)
            .setContentText(content.subtitle)
            .setOngoing(content.playing)
            .setShowWhen(false)
            .setOnlyAlertOnce(true)
            .setCategory(Notification.CATEGORY_TRANSPORT)
            .setVisibility(Notification.VISIBILITY_PUBLIC)
            .setDeleteIntent(ReaderService.controlPendingIntent(context, "stop", 6))
            .setStyle(
                Notification.MediaStyle()
                    .setMediaSession(token)
                    .setShowActionsInCompactView(1, 2, 3)
            )
        contentIntent(context, content.desktopId)?.let { builder.setContentIntent(it) }
        for (item in actions) builder.addAction(item)
        return builder.build()
    }

    private fun action(context: Context, icon: Int, label: Int, op: String, code: Int): Notification.Action =
        Notification.Action.Builder(
            Icon.createWithResource(context, icon),
            context.getString(label),
            ReaderService.controlPendingIntent(context, op, code),
        ).build()

    private fun contentIntent(context: Context, desktopId: String?): PendingIntent? {
        val intent = if (desktopId != null) {
            Intent(context, DesktopActivity::class.java).putExtra(DesktopActivity.EXTRA_DESKTOP_ID, desktopId)
        } else {
            Intent(context, MainActivity::class.java)
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP)
        return PendingIntent.getActivity(
            context,
            0,
            intent,
            PendingIntent.FLAG_IMMUTABLE or PendingIntent.FLAG_UPDATE_CURRENT,
        )
    }
}
