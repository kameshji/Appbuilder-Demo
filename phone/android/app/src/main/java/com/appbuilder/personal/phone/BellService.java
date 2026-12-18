package com.appbuilder.personal.phone;

import android.app.Service;
import android.content.Intent;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.IBinder;

/**
 * "New messages when the app is closed": a foreground service of the type "remote messaging" that holds the
 * community doorbell (Background, Bell) while the app is closed. Android shows its lasting notification on a quiet
 * channel of its own, which the person can hide in Android's settings. Started by the switch, when the app opens,
 * after the phone restarts (BootReceiver), and by the 15-minute job (BellJob) when Android allows it.
 */
public final class BellService extends Service {
    @Override
    public void onCreate() {
        super.onCreate();
        Background.channels(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // the notification first: Android ends an app that starts this service without it
        if (Build.VERSION.SDK_INT >= 34) startForeground(Background.ON_NOTIFICATION, Background.onNotification(this), ServiceInfo.FOREGROUND_SERVICE_TYPE_REMOTE_MESSAGING);
        else startForeground(Background.ON_NOTIFICATION, Background.onNotification(this));
        if (!Background.switchOn(this) || !Background.cloud(this).hasDevice() || !Background.community(this).hasAccount()) {
            stopSelf();
            return START_NOT_STICKY;
        }
        Background.service(this, true);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        Background.service(this, false);
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
