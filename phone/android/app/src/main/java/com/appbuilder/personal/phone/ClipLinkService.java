package com.appbuilder.personal.phone;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.graphics.drawable.Icon;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.IBinder;

/**
 * The clipboard link while PA Studio is closed (ClipLink): a foreground service of the type "connected device" (it
 * keeps this phone in step with the paired computer over the home network). Its lasting notification, on a quiet
 * channel the person can hide, has the "Send clipboard" button. Started by the switch on the Clipboard page, when the
 * app opens, and after the phone restarts or the app is updated (BootReceiver).
 */
public final class ClipLinkService extends Service {
    private volatile boolean running;
    private Thread loop;
    private ConnectivityManager.NetworkCallback net;

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        channel();
        // the notification first: Android ends an app that starts this service without it
        if (Build.VERSION.SDK_INT >= 34) startForeground(ClipLink.NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE);
        else startForeground(ClipLink.NOTIFICATION, notification());
        if (!ClipLink.switchOn(this) || !Background.vault(this).paired()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        if (loop == null) {
            running = true;
            loop = new Thread(this::run, "clip-link");
            loop.start();
            watchNetwork();
        }
        return START_STICKY;
    }

    /** one waiting request at a time; after a failure a growing pause (a new network ends the pause at once) */
    private void run() {
        int failures = 0;
        android.util.Log.i(ClipLink.LOG, "link on");
        while (running) {
            try {
                ClipLink.round(this, Background.vault(this));
                failures = 0;
            } catch (Exception e) {
                failures++;
                android.util.Log.i(ClipLink.LOG, "link: " + Bell.reason(e) + "; again in " + ClipLink.backoffMs(failures) / 1000 + " s");
                synchronized (this) {
                    try {
                        wait(ClipLink.backoffMs(failures));
                    } catch (InterruptedException stop) {
                        break;
                    }
                }
            }
        }
        android.util.Log.i(ClipLink.LOG, "link off");
    }

    /** back on Wi-Fi (or any network): the link tries again now instead of after its pause */
    private void watchNetwork() {
        ConnectivityManager cm = getSystemService(ConnectivityManager.class);
        if (cm == null) return;
        net = new ConnectivityManager.NetworkCallback() {
            @Override public void onAvailable(Network n) {
                synchronized (ClipLinkService.this) {
                    ClipLinkService.this.notifyAll();
                }
            }
        };
        try {
            cm.registerDefaultNetworkCallback(net);
        } catch (Exception e) {
            net = null;
        }
    }

    private void channel() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(ClipLink.CHANNEL, getString(R.string.clip_channel), NotificationManager.IMPORTANCE_MIN);
        ch.setDescription(getString(R.string.clip_channel_about));
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification notification() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent send = PendingIntent.getActivity(this, 1, new Intent(this, ClipSendActivity.class).setFlags(Intent.FLAG_ACTIVITY_NEW_TASK), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, ClipLink.CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(getString(R.string.clip_on_title))
            .setContentText(getString(R.string.clip_on_text))
            .setContentIntent(open)
            .addAction(new Notification.Action.Builder(Icon.createWithResource(this, R.drawable.ic_notify), getString(R.string.clip_send), send).build())
            .setOngoing(true)
            .setShowWhen(false)
            .build();
    }

    @Override
    public void onDestroy() {
        running = false;
        if (loop != null) loop.interrupt();
        if (net != null) {
            ConnectivityManager cm = getSystemService(ConnectivityManager.class);
            try {
                if (cm != null) cm.unregisterNetworkCallback(net);
            } catch (Exception e) {
                // already gone
            }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
