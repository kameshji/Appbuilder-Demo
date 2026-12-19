package com.appbuilder.personal.phone;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** after the phone restarts, or after the app was updated: the service and the job again, when the switch is on */
public final class BootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        String a = intent == null ? "" : String.valueOf(intent.getAction());
        if (!Intent.ACTION_BOOT_COMPLETED.equals(a) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(a)) return;
        // the clipboard link with the computer (its own switch)
        ClipLink.start(context);
        Knob.start(context);
        if (!Background.switchOn(context)) return;
        Background.startService(context);
        Background.schedule(context);
    }
}
