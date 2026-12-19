package com.appbuilder.personal.phone;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Typeface;

import org.json.JSONArray;
import org.json.JSONObject;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Pattern;

/**
 * The home-screen widgets (TodayWidget, AppTrayWidget) and the pinned app shortcuts (AppPickerActivity) share this:
 * what they show is read from the paired computer (GET /collab/my-tasks, GET /apps) and kept on the phone, so a widget
 * shows the last known state when the computer is away. A tap opens PA Studio at a page: the intent carries
 * EXTRA_OPEN, checked against OPEN before MainActivity hands it to the page (a value, never code).
 */
final class Widgets {
    static final String EXTRA_OPEN = "open";
    /** what a widget or shortcut may open: a page or an app (#u-<id>), or a quick action */
    static final Pattern OPEN = Pattern.compile("#u(-[A-Za-z0-9_-]{1,80})?|quick:(new-task|new-note)");

    private static final String PREFS = "pa_widgets";
    private static final ExecutorService work = Executors.newSingleThreadExecutor();

    /** PA Studio's own pages in the tray and the picker, before the person's apps: id, name, colour */
    static final String[][] BUILT_IN = {
            {"tasks", "Tasks", "#16A34A"},
            {"notes", "Notes", "#D97706"},
            {"clipboard", "Clipboard", "#0D9488"},
            {"assistant", "Chat", "#7C3AED"},
            {"calendar", "Calendar", "#2563EB"},
            {"community", "Community", "#DB2777"},
    };

    private Widgets() {}

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean allowed(String open) {
        return open != null && OPEN.matcher(open).matches();
    }

    /** a tap that opens PA Studio at `open` (each target its own request code, so their extras do not mix) */
    static PendingIntent open(Context c, String open) {
        Intent i = new Intent(c, MainActivity.class)
                .setAction("com.appbuilder.personal.phone.OPEN")
                .putExtra(EXTRA_OPEN, open)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        return PendingIntent.getActivity(c, open.hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }

    /* ------------------------------------------------------------------ what the widgets show */

    /** a task as the Today widget shows it */
    static final class Task {
        final String subject;
        final boolean late;
        Task(String subject, boolean late) { this.subject = subject; this.late = late; }
    }

    /** the open tasks, the late ones first, then by due date (none last); at most `max` */
    static List<Task> tasks(JSONArray items, LocalDate today, int max) {
        List<JSONObject> all = new ArrayList<>();
        for (int i = 0; i < items.length(); i++) {
            JSONObject t = items.optJSONObject(i);
            if (t != null) all.add(t);
        }
        all.sort((a, b) -> {
            String da = due(a), db = due(b);
            if (da.isEmpty() != db.isEmpty()) return da.isEmpty() ? 1 : -1;
            return da.compareTo(db);
        });
        List<Task> out = new ArrayList<>();
        for (JSONObject t : all) {
            if (out.size() >= max) break;
            String d = due(t);
            out.add(new Task(t.optString("Subject", "").trim(), !d.isEmpty() && d.compareTo(today.toString()) < 0));
        }
        return out;
    }

    static int lateCount(JSONArray items, LocalDate today) {
        int n = 0;
        for (int i = 0; i < items.length(); i++) {
            JSONObject t = items.optJSONObject(i);
            String d = t == null ? "" : due(t);
            if (!d.isEmpty() && d.compareTo(today.toString()) < 0) n++;
        }
        return n;
    }

    /** the due day (yyyy-mm-dd) of a task, or "" */
    private static String due(JSONObject t) {
        String d = t.isNull("DueOn") ? "" : t.optString("DueOn", "");
        return d.length() >= 10 ? d.substring(0, 10) : "";
    }

    /** the cached open tasks (an empty list before the first read) */
    static JSONArray cachedTasks(Context c) {
        try { return new JSONArray(prefs(c).getString("tasks", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    /** the cached apps of the person, [{id, name}] */
    static JSONArray cachedApps(Context c) {
        try { return new JSONArray(prefs(c).getString("apps", "[]")); } catch (Exception e) { return new JSONArray(); }
    }

    static boolean everRead(Context c) {
        return prefs(c).contains("readAt");
    }

    /** the built-in pages and the person's apps, as the tray and the picker list them: {open, name, colour} */
    static List<String[]> entries(Context c) {
        List<String[]> out = new ArrayList<>();
        for (String[] b : BUILT_IN) out.add(new String[]{"#u-" + b[0], b[1], b[2]});
        JSONArray apps = cachedApps(c);
        for (int i = 0; i < apps.length(); i++) {
            JSONObject a = apps.optJSONObject(i);
            if (a == null) continue;
            String open = "#u-" + a.optString("id");
            if (allowed(open)) out.add(new String[]{open, a.optString("name", "App"), null});
        }
        return out;
    }

    /* ------------------------------------------------------------------ reading the computer */

    /** reads the computer in the background, then redraws every widget (also when the computer is away) */
    static void refresh(Context c) {
        Context app = c.getApplicationContext();
        work.execute(() -> {
            try {
                read(app);
            } catch (Exception e) {
                android.util.Log.i("PAStudioWidget", "not read: " + Bell.reason(e));
            }
            redraw(app);
        });
    }

    private static void read(Context c) throws Exception {
        Vault vault = Background.vault(c);
        if (!vault.paired()) return;
        String origin = vault.origin();
        String pin = vault.pin();
        String cookie = ShareActivity.Session.cookie(origin);
        PinnedClient.Answer t = PinnedClient.get(origin, pin, "/collab/my-tasks?status=open", cookie, 15_000);
        if (t.status == 401) {
            cookie = ShareActivity.Session.open(vault, origin, pin);
            t = PinnedClient.get(origin, pin, "/collab/my-tasks?status=open", cookie, 15_000);
        }
        if (t.status != 200) throw new IllegalStateException("tasks " + t.status);
        PinnedClient.Answer a = PinnedClient.get(origin, pin, "/apps", cookie, 15_000);
        SharedPreferences.Editor e = prefs(c).edit().putString("tasks", new JSONObject(t.body).optJSONArray("items").toString());
        if (a.status == 200) e.putString("apps", new JSONObject(a.body).optJSONArray("apps").toString());
        e.putLong("readAt", System.currentTimeMillis()).apply();
    }

    /** draws every widget again from what the phone keeps */
    static void redraw(Context c) {
        AppWidgetManager m = AppWidgetManager.getInstance(c);
        int[] today = m.getAppWidgetIds(new ComponentName(c, TodayWidget.class));
        if (today.length > 0) TodayWidget.draw(c, m, today);
        int[] tray = m.getAppWidgetIds(new ComponentName(c, AppTrayWidget.class));
        if (tray.length > 0) AppTrayWidget.draw(c, m, tray);
    }

    static LocalDate today() {
        return LocalDate.now(ZoneId.systemDefault());
    }

    /* ------------------------------------------------------------------ app icons */

    private static final String[] PALETTE = {"#7C3AED", "#DB2777", "#EA580C", "#0D9488", "#2563EB", "#16A34A", "#9333EA", "#CA8A04"};

    /** the colour of an app without one: the same app always the same colour */
    static int colorOf(String key, String given) {
        String hex = given != null ? given : PALETTE[Math.floorMod(key.hashCode(), PALETTE.length)];
        return android.graphics.Color.parseColor(hex);
    }

    /** a round icon: the app's colour with its first letter in white (the tray, the picker, pinned shortcuts) */
    static Bitmap icon(String name, int color, int px) {
        Bitmap b = Bitmap.createBitmap(px, px, Bitmap.Config.ARGB_8888);
        Canvas cv = new Canvas(b);
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setColor(color);
        cv.drawCircle(px / 2f, px / 2f, px / 2f, p);
        String letter = name == null || name.trim().isEmpty() ? "?" : name.trim().substring(0, name.trim().offsetByCodePoints(0, 1)).toUpperCase();
        p.setColor(0xFFFFFFFF);
        p.setTextAlign(Paint.Align.CENTER);
        p.setTypeface(Typeface.create(Typeface.DEFAULT, Typeface.BOLD));
        p.setTextSize(px * 0.46f);
        Paint.FontMetrics fm = p.getFontMetrics();
        cv.drawText(letter, px / 2f, px / 2f - (fm.ascent + fm.descent) / 2f, p);
        return b;
    }
}
