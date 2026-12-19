package com.appbuilder.personal.phone;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONArray;

import java.util.List;

/**
 * The "Today" home-screen widget: how many tasks are open (and late), the first four (a tap marks one done, or opens a
 * task with steps left in the app), and four buttons: a new note,
 * the clipboard, the chat, and + (pins one of PA Studio's apps to the home screen, AppPickerActivity). Every tap opens
 * PA Studio at that page. Android redraws it every half hour; the app redraws it when it goes to the background.
 */
public final class TodayWidget extends AppWidgetProvider {
    private static final int[] LINES = {R.id.today_t1, R.id.today_t2, R.id.today_t3, R.id.today_t4};
    static final String ACTION_DONE = "com.appbuilder.personal.phone.TASK_DONE";
    static final String EXTRA_TASK = "task";

    @Override
    public void onReceive(Context c, Intent in) {
        if (ACTION_DONE.equals(in.getAction())) {
            PendingResult r = goAsync();
            Widgets.complete(c, in.getStringExtra(EXTRA_TASK), r::finish);
            return;
        }
        super.onReceive(c, in);
    }

    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        draw(c, m, ids);
        Widgets.refresh(c);
    }

    static void draw(Context c, AppWidgetManager m, int[] ids) {
        RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_today);
        JSONArray items = Widgets.cachedTasks(c);
        int open = items.length();
        int late = Widgets.lateCount(items, Widgets.today());
        boolean read = Widgets.everRead(c);
        v.setTextViewText(R.id.today_count, read ? String.valueOf(open) : "–");
        v.setTextViewText(R.id.today_label, c.getResources().getQuantityString(R.plurals.widget_tasks_left, Math.max(open, 0)));
        v.setTextViewText(R.id.today_sub, !read ? c.getString(R.string.widget_open_once)
                : late > 0 ? c.getResources().getQuantityString(R.plurals.widget_late, late, late)
                : open > 0 ? c.getString(R.string.widget_on_time) : c.getString(R.string.widget_all_done));
        List<Widgets.Task> first = Widgets.tasks(items, Widgets.today(), LINES.length);
        for (int i = 0; i < LINES.length; i++) {
            if (i < first.size()) {
                Widgets.Task t = first.get(i);
                v.setViewVisibility(LINES[i], View.VISIBLE);
                // a tap: done at once; a task with steps left opens in the app, where its steps are ticked
                boolean stepsLeft = t.stepsLeft > 0;
                String steps = t.steps > 0 ? "  ·  " + c.getString(R.string.widget_steps, t.steps - t.stepsLeft, t.steps) : "";
                v.setTextViewText(LINES[i], (stepsLeft ? "☐  " : "○  ") + (t.late ? "⏰ " : "") + t.subject + steps);
                boolean known = Widgets.TASK_ID.matcher(t.id).matches();
                if (stepsLeft || !known) {
                    v.setOnClickPendingIntent(LINES[i], Widgets.open(c, known ? "#u-tasks?open=" + t.id : "#u-tasks"));
                } else {
                    Intent done = new Intent(c, TodayWidget.class).setAction(ACTION_DONE).putExtra(EXTRA_TASK, t.id);
                    v.setOnClickPendingIntent(LINES[i], PendingIntent.getBroadcast(c, ("done" + t.id).hashCode(), done, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
                }
            } else {
                v.setViewVisibility(LINES[i], View.GONE);
            }
        }
        PendingIntent tasks = Widgets.open(c, "#u-tasks");
        v.setOnClickPendingIntent(R.id.today_head, tasks);
        v.setOnClickPendingIntent(R.id.today_note, Widgets.open(c, "quick:new-note"));
        v.setOnClickPendingIntent(R.id.today_clip, Widgets.open(c, "#u-clipboard"));
        v.setOnClickPendingIntent(R.id.today_chat, Widgets.open(c, "#u-assistant"));
        Intent pick = new Intent(c, AppPickerActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        v.setOnClickPendingIntent(R.id.today_add, PendingIntent.getActivity(c, 7101, pick, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        m.updateAppWidget(ids, v);
    }
}
