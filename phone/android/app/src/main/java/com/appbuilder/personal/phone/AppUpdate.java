package com.appbuilder.personal.phone;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInstaller;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.util.Log;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The phone app's update notice (decision D91; the rules are in Updates.java). At most every 12 hours, and only when
 * the build names an update address (BuildConfig.UPDATE_URL): ask for latest.json; when the owner signed a newer
 * version, show its notes with "Update" and "Later". "Update" downloads the APK into the app's own cache, checks
 * size and SHA-256, and hands it to Android's installer, which asks the person and installs it only when it is signed
 * with the same app signing key as this app.
 */
final class AppUpdate {
    private static final long EVERY_MS = 12 * 3600_000L;
    private static final String STATUS = "com.appbuilder.personal.phone.UPDATE_STATUS";
    private final Activity activity;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final SharedPreferences prefs;
    private BroadcastReceiver receiver;
    /** what happened last; also in the log (tag AppbuilderUpdate), where the emulator check reads it */
    static volatile String lastEvent = "";
    private static void event(String e) {
        lastEvent = e;
        Log.i("AppbuilderUpdate", e);
    }

    AppUpdate(Activity activity) {
        this.activity = activity;
        this.prefs = activity.getSharedPreferences("updates", Context.MODE_PRIVATE);
    }

    void stop() {
        io.shutdownNow();
        if (receiver != null) {
            try { activity.unregisterReceiver(receiver); } catch (Exception e) { /* gone */ }
            receiver = null;
        }
    }

    private static boolean allowedUrl(String url) {
        // https; a debug build also takes the test machine's own address (adb reverse), never a release build
        return url.startsWith("https://") || (BuildConfig.DEBUG && url.startsWith("http://127.0.0.1:"));
    }

    private static InputStream open(String url, int timeoutMs) throws Exception {
        if (!allowedUrl(url)) throw new IllegalArgumentException("Updates come over https only.");
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setConnectTimeout(20_000);
        c.setReadTimeout(timeoutMs);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        if (c.getResponseCode() != 200) {
            c.disconnect();
            throw new Updates.Refused("The update address answered " + c.getResponseCode() + ".");
        }
        return c.getInputStream();
    }

    /** at the app's start: check when it is time (or when a debug build is told to) */
    void maybeCheck(boolean force) {
        String base = BuildConfig.UPDATE_URL;
        if (base == null || base.isEmpty() || !allowedUrl(base)) return;
        long now = System.currentTimeMillis();
        if (!force && now - prefs.getLong("checkedAt", 0) < EVERY_MS) return;
        io.execute(() -> {
            try {
                String text;
                try (InputStream in = open(base + "/latest.json", 20_000)) {
                    text = Updates.readAll(in, 256 * 1024);
                }
                Updates.Manifest m = Updates.verify(text, Updates.keys(BuildConfig.RELEASE_KEYS));
                prefs.edit().putLong("checkedAt", now).apply();
                event("checked " + m.versionCode);
                if (Updates.newer(m, BuildConfig.VERSION_CODE)) ui.post(() -> offer(base, m));
            } catch (Exception e) {
                event("check failed: " + e.getMessage());
            }
        });
    }

    private void offer(String base, Updates.Manifest m) {
        if (activity.isFinishing()) return;
        event("offered " + m.version);
        new AlertDialog.Builder(activity)
            .setTitle(activity.getString(R.string.update_title, m.version))
            .setMessage(notes(m))
            .setPositiveButton(R.string.update_now, (d, w) -> start(base, m))
            .setNegativeButton(R.string.update_later, null)
            .show();
    }

    private String notes(Updates.Manifest m) {
        StringBuilder s = new StringBuilder();
        if (m.security) s.append(activity.getString(R.string.update_security)).append("\n\n");
        for (String line : m.notes.split("\\r?\\n")) {
            String t = line.trim();
            if (t.isEmpty()) continue;
            s.append(t.startsWith("- ") ? "• " + t.substring(2) : t).append('\n');
        }
        return s.toString().trim();
    }

    private void start(String base, Updates.Manifest m) {
        // Android asks once whether this app may install apps; until then the person is sent to that switch
        if (!activity.getPackageManager().canRequestPackageInstalls()) {
            event("needs permission");
            new AlertDialog.Builder(activity)
                .setTitle(R.string.update_permission_title)
                .setMessage(R.string.update_permission_text)
                .setPositiveButton(R.string.update_permission_open, (d, w) -> activity.startActivity(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.getPackageName()))))
                .setNegativeButton(R.string.update_later, null)
                .show();
            return;
        }
        event("downloading " + m.version);
        io.execute(() -> {
            File dir = new File(activity.getCacheDir(), "updates");
            File apk = new File(dir, m.file);
            try {
                dir.mkdirs();
                File[] old = dir.listFiles();
                if (old != null) for (File f : old) f.delete();
                try (InputStream in = open(base + "/" + m.file, 10 * 60_000)) {
                    Updates.download(in, apk, m);
                }
                install(apk);
            } catch (Exception e) {
                apk.delete();
                event("download failed: " + e.getMessage());
                ui.post(() -> {
                    if (activity.isFinishing()) return;
                    new AlertDialog.Builder(activity).setTitle(R.string.update_failed).setMessage(e.getMessage()).setPositiveButton(android.R.string.ok, null).show();
                });
            }
        });
    }

    private void install(File apk) throws Exception {
        PackageInstaller pi = activity.getPackageManager().getPackageInstaller();
        PackageInstaller.SessionParams params = new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(activity.getPackageName());
        int id = pi.createSession(params);
        try (PackageInstaller.Session s = pi.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = s.openWrite("app.apk", 0, apk.length())) {
                byte[] buf = new byte[65536];
                int n;
                while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
                s.fsync(out);
            }
            ui.post(this::listen);
            Intent status = new Intent(STATUS).setPackage(activity.getPackageName());
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 31 ? PendingIntent.FLAG_MUTABLE : 0);
            s.commit(PendingIntent.getBroadcast(activity, id, status, flags).getIntentSender());
        }
        event("handed to the installer");
    }

    /** Android's installer answers here: it needs the person's yes (shown by Android), or it is done or refused */
    private void listen() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override public void onReceive(Context c, Intent i) {
                int st = i.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
                if (st == PackageInstaller.STATUS_PENDING_USER_ACTION) {
                    Intent ask = i.getParcelableExtra(Intent.EXTRA_INTENT);
                    if (ask != null) {
                        ask.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        activity.startActivity(ask);
                    }
                    event("asked the person");
                } else if (st != PackageInstaller.STATUS_SUCCESS) {
                    String why = i.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
                    event("install refused: " + why);
                    if (!activity.isFinishing()) new AlertDialog.Builder(activity).setTitle(R.string.update_failed).setMessage(why == null ? "" : why).setPositiveButton(android.R.string.ok, null).show();
                }
            }
        };
        IntentFilter f = new IntentFilter(STATUS);
        if (Build.VERSION.SDK_INT >= 33) activity.registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
        else activity.registerReceiver(receiver, f);
    }
}
