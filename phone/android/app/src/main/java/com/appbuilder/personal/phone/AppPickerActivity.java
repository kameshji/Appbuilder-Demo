package com.appbuilder.personal.phone;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.content.pm.ShortcutInfo;
import android.content.pm.ShortcutManager;
import android.graphics.drawable.Icon;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.widget.BaseAdapter;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;

import java.util.List;

/**
 * The + of the widgets: the person picks one of PA Studio's pages or apps, and Android puts it on the home screen as
 * an icon of its own (a pinned shortcut; the launcher asks first). Tapping that icon opens PA Studio straight at it.
 */
public final class AppPickerActivity extends Activity {
    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        List<String[]> entries = Widgets.entries(this);
        int px = Math.round(36 * getResources().getDisplayMetrics().density);
        BaseAdapter list = new BaseAdapter() {
            @Override public int getCount() { return entries.size(); }
            @Override public Object getItem(int i) { return entries.get(i); }
            @Override public long getItemId(int i) { return i; }
            @Override public View getView(int i, View old, ViewGroup parent) {
                String[] e = entries.get(i);
                LinearLayout row = new LinearLayout(AppPickerActivity.this);
                row.setOrientation(LinearLayout.HORIZONTAL);
                row.setGravity(Gravity.CENTER_VERTICAL);
                int pad = Math.round(12 * getResources().getDisplayMetrics().density);
                row.setPadding(pad * 2, pad, pad * 2, pad);
                ImageView img = new ImageView(AppPickerActivity.this);
                img.setImageBitmap(Widgets.icon(e[1], Widgets.colorOf(e[0], e[2]), px));
                row.addView(img, new LinearLayout.LayoutParams(px, px));
                TextView name = new TextView(parent.getContext());
                name.setText(e[1]);
                name.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16);
                name.setTextColor(0xFF1F2430); // the dialog is always light (Theme_DeviceDefault_Light_Dialog_Alert)
                name.setPadding(pad, 0, 0, 0);
                row.addView(name);
                return row;
            }
        };
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
                .setTitle(R.string.widget_pick_title)
                .setAdapter(list, (d, i) -> pin(entries.get(i)))
                .setNegativeButton(R.string.cancel, null)
                .setOnDismissListener(d -> finish())
                .show();
        Widgets.refresh(this);
    }

    private void pin(String[] e) {
        ShortcutManager sm = getSystemService(ShortcutManager.class);
        if (sm == null || !sm.isRequestPinShortcutSupported()) {
            Toast.makeText(this, R.string.widget_pin_unsupported, Toast.LENGTH_LONG).show();
            return;
        }
        int px = Math.round(96 * getResources().getDisplayMetrics().density);
        Intent open = new Intent(this, MainActivity.class).setAction("com.appbuilder.personal.phone.OPEN")
                .putExtra(Widgets.EXTRA_OPEN, e[0])
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
        ShortcutInfo s = new ShortcutInfo.Builder(this, "open" + e[0])
                .setShortLabel(e[1])
                .setLongLabel(e[1] + " · PA Studio")
                .setIcon(Icon.createWithAdaptiveBitmap(adaptive(e, px)))
                .setIntent(open)
                .build();
        sm.requestPinShortcut(s, null);
    }

    /** an adaptive icon: the round letter icon in the safe middle of a full-colour square */
    private static android.graphics.Bitmap adaptive(String[] e, int px) {
        int color = Widgets.colorOf(e[0], e[2]);
        android.graphics.Bitmap b = android.graphics.Bitmap.createBitmap(px, px, android.graphics.Bitmap.Config.ARGB_8888);
        android.graphics.Canvas cv = new android.graphics.Canvas(b);
        cv.drawColor(color);
        int inner = Math.round(px * 0.6f);
        cv.drawBitmap(Widgets.icon(e[1], color, inner), (px - inner) / 2f, (px - inner) / 2f, null);
        return b;
    }
}
