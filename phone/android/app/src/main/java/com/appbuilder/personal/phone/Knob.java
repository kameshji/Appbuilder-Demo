package com.appbuilder.personal.phone;

import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.provider.Settings;

/**
 * The Striker knob over other apps (KnobService): the person's switch, Android's "Display over other apps"
 * permission, and starting or stopping the knob. The switch is remembered even while the permission is missing,
 * so the knob appears once the person allows it (MainActivity checks on its next resume).
 */
final class Knob {
    private static final String PREFS = "knob";
    /** the quick actions of the app's Striker menu (PhoneNav.tsx ARC), in its order; the page runs them */
    static final String[] ACTIONS = { "new-task", "new-note", "new-bill", "go-clipboard", "go-community", "ask" };
    static final String EXTRA_ACTION = "quickAction";
    /** the app icon's shortcut "Striker knob" (res/xml/shortcuts.xml) */
    static final String ACTION_ON = "com.appbuilder.personal.phone.action.KNOB";

    private Knob() {
    }

    static boolean wanted(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getBoolean("on", false);
    }

    static boolean allowed(Context c) {
        return Settings.canDrawOverlays(c);
    }

    /** "on", "off", or "needs-permission" (switched on, but Android's permission is not given yet) */
    static String state(Context c) {
        if (!wanted(c)) return "off";
        return allowed(c) ? "on" : "needs-permission";
    }

    static void setWanted(Context c, boolean on) {
        c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().putBoolean("on", on).apply();
        if (on) start(c);
        else c.stopService(new Intent(c, KnobService.class));
    }

    /** Android's screen for this app's "Display over other apps" permission */
    static Intent permissionScreen(Context c) {
        return new Intent(Settings.ACTION_MANAGE_OVERLAY_PERMISSION, Uri.parse("package:" + c.getPackageName()));
    }

    /**
     * Android's App info screen for PA Studio. Android 13+ blocks "Display over other apps" for an app installed
     * outside a store ("App was denied access") until the person taps the menu there, then "Allow restricted settings".
     */
    static Intent appInfo(Context c) {
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + c.getPackageName()));
    }

    static void start(Context c) {
        if (!wanted(c) || !allowed(c)) return;
        try {
            c.startForegroundService(new Intent(c, KnobService.class));
        } catch (Exception e) {
            // not allowed now: it starts when the app opens next
        }
    }

    static boolean isAction(String id) {
        if (id == null) return false;
        for (String a : ACTIONS) if (a.equals(id)) return true;
        return false;
    }
}
