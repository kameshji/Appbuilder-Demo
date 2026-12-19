package com.appbuilder.personal.phone;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.widget.RemoteViews;
import android.widget.RemoteViewsService;

import java.util.List;

/**
 * The app tray on the home screen: PA Studio's own pages and the person's apps in a grid, each opening PA Studio
 * straight at it, like an app of its own. + pins one of them to the home screen (AppPickerActivity).
 */
public final class AppTrayWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        draw(c, m, ids);
        Widgets.refresh(c);
    }

    static void draw(Context c, AppWidgetManager m, int[] ids) {
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_tray);
            Intent svc = new Intent(c, Items.class).putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
            svc.setData(Uri.parse(svc.toUri(Intent.URI_INTENT_SCHEME)));
            v.setRemoteAdapter(R.id.tray_grid, svc);
            v.setEmptyView(R.id.tray_grid, R.id.tray_empty);
            // each cell fills in its own target (Widgets.EXTRA_OPEN); the template is mutable only for that, and
            // names MainActivity itself
            Intent open = new Intent(c, MainActivity.class).setAction("com.appbuilder.personal.phone.OPEN")
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
            v.setPendingIntentTemplate(R.id.tray_grid, PendingIntent.getActivity(c, 7200, open, PendingIntent.FLAG_MUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            v.setOnClickPendingIntent(R.id.tray_head, Widgets.open(c, "#u"));
            Intent pick = new Intent(c, AppPickerActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            v.setOnClickPendingIntent(R.id.tray_add, PendingIntent.getActivity(c, 7201, pick, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
            m.updateAppWidget(id, v);
        }
        m.notifyAppWidgetViewDataChanged(ids, R.id.tray_grid);
    }

    /** the grid's cells, from what the phone keeps (Widgets.entries) */
    public static final class Items extends RemoteViewsService {
        @Override
        public RemoteViewsFactory onGetViewFactory(Intent intent) {
            Context c = getApplicationContext();
            return new RemoteViewsFactory() {
                private List<String[]> list = Widgets.entries(c);
                @Override public void onCreate() {}
                @Override public void onDataSetChanged() { list = Widgets.entries(c); }
                @Override public void onDestroy() {}
                @Override public int getCount() { return list.size(); }
                @Override public RemoteViews getViewAt(int i) {
                    String[] e = list.get(i);
                    RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_tray_item);
                    int px = Math.round(44 * c.getResources().getDisplayMetrics().density);
                    v.setImageViewBitmap(R.id.tray_icon, Widgets.icon(e[1], Widgets.colorOf(e[0], e[2]), px));
                    v.setTextViewText(R.id.tray_name, e[1]);
                    v.setContentDescription(R.id.tray_cell, e[1]);
                    v.setOnClickFillInIntent(R.id.tray_cell, new Intent().putExtra(Widgets.EXTRA_OPEN, e[0]));
                    return v;
                }
                @Override public RemoteViews getLoadingView() { return null; }
                @Override public int getViewTypeCount() { return 1; }
                @Override public long getItemId(int i) { return list.get(i)[0].hashCode(); }
                @Override public boolean hasStableIds() { return true; }
            };
        }
    }
}
