package com.appbuilder.personal.phone;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The community doorbell on the phone, for the whole app (docs/plan/community-realtime.md section 2.4):
 *  - one Cloud and one Community for the app's process, so the screen and the background service never take the
 *    same events twice at once;
 *  - one Bell (the websocket to Supabase), held while the screen is in front OR the service runs (the switch
 *    "New messages when the app is closed");
 *  - a ring above what this phone took: the events are taken as this phone's own device and, with the app not in
 *    front, one notification per conversation, "Asha Rao: new message" (no text of the message);
 *  - the switch, the notification channels, and the 15-minute job.
 */
final class Background {
    static final String CHANNEL_ON = "messages-on";
    static final String CHANNEL_MESSAGES = "messages";
    static final int ON_NOTIFICATION = 1;
    static final int JOB = 41;
    static final String EXTRA_CONVERSATION = "conversation";
    private static final String PREFS = "background";
    static final String LOG = "PAStudioBell";

    private static Vault vault;
    private static Cloud cloud;
    private static Community community;
    private static Bell bell;
    private static boolean screen;
    private static boolean service;
    private static Context app;
    /** the checks after a ring: one at a time, off the websocket's thread */
    private static final ExecutorService checks = Executors.newSingleThreadExecutor();
    /** the app is in front: no notifications (the page shows what is new) */
    static volatile boolean visible;

    private Background() {
    }

    static synchronized void init(Context context) {
        if (app != null) return;
        app = context.getApplicationContext();
        vault = new Vault(app);
        GatewayHttp http = new GatewayHttp();
        cloud = new Cloud(vault, http, System::currentTimeMillis);
        community = new Community(cloud, vault, http, System::currentTimeMillis);
    }

    static synchronized Vault vault(Context c) {
        init(c);
        return vault;
    }

    static synchronized Cloud cloud(Context c) {
        init(c);
        return cloud;
    }

    static synchronized Community community(Context c) {
        init(c);
        return community;
    }

    /* ------------------------------------------------------------------ the bell: held by the screen or the service */

    static void screen(Context c, boolean on) {
        hold(c, on, null);
    }

    static void service(Context c, boolean on) {
        hold(c, null, on);
    }

    /** this phone may have joined the community meanwhile (registered at home): the bell starts if it is wanted now */
    static void again(Context c) {
        hold(c, null, null);
    }

    private static synchronized void hold(Context c, Boolean byScreen, Boolean byService) {
        init(c);
        if (byScreen != null) screen = byScreen;
        if (byService != null) service = byService;
        boolean want = (screen || service) && cloud.hasDevice() && community.hasAccount();
        if (want && bell == null) {
            bell = new Bell(new Bell.Hooks() {
                @Override public Bell.Token token() throws Exception {
                    return community.realtimeToken();
                }
                @Override public void ring(long s) {
                    // only the state and the number are logged (what a person or the check can read with logcat)
                    long seen = community.seen();
                    android.util.Log.i(LOG, "ring " + s + " (seen " + seen + ")");
                    community.rung();
                    // a later message of a stretch still unread rings with the same number (the gateway makes one event
                    // per stretch): with the app closed every ring is checked, so its notification counts it too
                    if (s > seen || !visible) checks.execute(Background::checkAndTell);
                }
                @Override public void joined() {
                    // whatever was rung while not live is asked for now
                    checks.execute(Background::checkAndTell);
                }
                @Override public void state(String s) {
                    String why = Bell.DOWN.equals(s) && bell != null ? bell.lastError() : "";
                    android.util.Log.i(LOG, "state " + s + (why.isEmpty() ? "" : " (" + why + ")"));
                    community.setLive(Bell.LIVE.equals(s));
                }
            }, null);
            bell.start();
            android.util.Log.i(LOG, "start (screen " + screen + ", service " + service + ")");
        } else if (!want && bell != null) {
            android.util.Log.i(LOG, "stop");
            bell.stop();
            bell = null;
            community.setLive(false);
        }
    }

    /** the check, and the notifications when the app is not in front; nothing when the gateway cannot be reached */
    static void checkAndTell() {
        Context c = app;
        if (c == null) return;
        try {
            JSONArray news = community.checkForNotices();
            // how many conversations have news, and whether they were shown: no names, no text
            android.util.Log.i(LOG, "notices " + news.length() + (visible ? " (app in front)" : ""));
            if (!visible) tell(c, news);
        } catch (Exception e) {
            // tried again at the next ring or the next job
            android.util.Log.i(LOG, "check failed: " + Bell.reason(e));
        }
    }

    /* ------------------------------------------------------------------ the switch */

    static boolean switchOn(Context c) {
        return prefs(c).getBoolean("on", false);
    }

    static void setSwitch(Context c, boolean on) {
        prefs(c).edit().putBoolean("on", on).apply();
        if (on) {
            startService(c);
            schedule(c);
        } else {
            c.stopService(new Intent(c, BellService.class));
            JobScheduler js = c.getSystemService(JobScheduler.class);
            if (js != null) js.cancel(JOB);
        }
    }

    /** Android 13+ asks the person before an app shows notifications */
    static boolean mayNotify(Context c) {
        return Build.VERSION.SDK_INT < 33 || c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED;
    }

    /** the one-time hint about "autostart" on the makers that stop background apps; true the first time only */
    static boolean autostartHintDue(Context c) {
        String maker = Build.MANUFACTURER == null ? "" : Build.MANUFACTURER.toLowerCase(java.util.Locale.ROOT);
        boolean strict = maker.contains("xiaomi") || maker.contains("redmi") || maker.contains("poco") || maker.contains("oppo") || maker.contains("vivo") || maker.contains("realme") || maker.contains("oneplus");
        if (!strict || prefs(c).getBoolean("autostartHint", false)) return false;
        prefs(c).edit().putBoolean("autostartHint", true).apply();
        return true;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** starts the service when the switch is on and this phone is in the community; Android may refuse it from the background */
    static void startService(Context c) {
        if (!switchOn(c) || !cloud(c).hasDevice() || !community(c).hasAccount()) return;
        try {
            c.startForegroundService(new Intent(c, BellService.class));
        } catch (Exception e) {
            // not allowed now (the app is in the background): the job checks instead, the service starts at the next open
        }
    }

    /** every 15 minutes with a network: the service started again if it was stopped, and one check */
    static void schedule(Context c) {
        JobScheduler js = c.getSystemService(JobScheduler.class);
        if (js == null || !switchOn(c)) return;
        for (JobInfo j : js.getAllPendingJobs()) if (j.getId() == JOB) return;
        js.schedule(new JobInfo.Builder(JOB, new ComponentName(c, BellJob.class))
            .setPeriodic(15 * 60_000L)
            .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY)
            .setPersisted(true)
            .build());
    }

    /* ------------------------------------------------------------------ the notifications */

    static void channels(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel on = new NotificationChannel(CHANNEL_ON, c.getString(R.string.channel_on), NotificationManager.IMPORTANCE_MIN);
        on.setDescription(c.getString(R.string.channel_on_about));
        on.setShowBadge(false);
        nm.createNotificationChannel(on);
        NotificationChannel messages = new NotificationChannel(CHANNEL_MESSAGES, c.getString(R.string.channel_messages), NotificationManager.IMPORTANCE_HIGH);
        messages.setDescription(c.getString(R.string.channel_messages_about));
        nm.createNotificationChannel(messages);
    }

    /** the lasting notification of the service, on its quiet channel */
    static Notification onNotification(Context c) {
        PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(c, CHANNEL_ON)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(c.getString(R.string.on_title))
            .setContentText(c.getString(R.string.on_text))
            .setContentIntent(open)
            .setOngoing(true)
            .setShowWhen(false)
            .build();
    }

    /** one notification per conversation: "Asha Rao" / "New message" (or "3 new messages"); a tap opens it */
    static void tell(Context c, JSONArray news) {
        if (news == null || news.length() == 0 || !mayNotify(c)) return;
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        for (int i = 0; i < news.length(); i++) {
            JSONObject n = news.optJSONObject(i);
            if (n == null) continue;
            String id = n.optString("id");
            long unread = n.optLong("unread");
            Intent tap = new Intent(c, MainActivity.class).putExtra(EXTRA_CONVERSATION, id).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            PendingIntent open = PendingIntent.getActivity(c, id.hashCode(), tap, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
            Notification note = new Notification.Builder(c, CHANNEL_MESSAGES)
                .setSmallIcon(R.drawable.ic_notify)
                .setContentTitle(n.optString("name"))
                .setContentText(unread > 1 ? c.getString(R.string.new_messages, unread) : c.getString(R.string.new_message))
                .setContentIntent(open)
                .setAutoCancel(true)
                .setCategory(Notification.CATEGORY_MESSAGE)
                .build();
            nm.notify(id, 2, note);
        }
    }

    /** the app came to the front: the page shows what is new, the message notifications go */
    static void clearMessages(Context c) {
        NotificationManager nm = c.getSystemService(NotificationManager.class);
        if (nm == null) return;
        for (android.service.notification.StatusBarNotification s : nm.getActiveNotifications()) {
            if (s.getId() == 2) nm.cancel(s.getTag(), 2);
        }
    }
}
