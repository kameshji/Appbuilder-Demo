package com.appbuilder.personal.phone;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.res.Configuration;
import android.graphics.Color;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.util.TypedValue;

/**
 * How the Striker knob looks (its settings screen, KnobSettingsActivity): size, colour and border, kept in the knob's
 * preferences. "PA Studio" is the app's own round icon, as the in-app Striker; the other colours are a calm solid
 * circle with the app's mark in white. And the colour of each quick action, the same on the panel and the arc.
 */
final class KnobLook {
    static final String[] SIZES = { "small", "medium", "large" };
    static final int[] SIZE_DP = { 44, 52, 62 };
    static final String[] COLOURS = { "studio", "indigo", "teal", "rose", "amber", "slate", "black" };
    static final int[] COLOUR_VALUES = { 0, 0xFF4F44D3, 0xFF0F7F86, 0xFFC93F63, 0xFFC7801A, 0xFF4A5363, 0xFF17161C };
    static final String[] BORDERS = { "none", "thin", "thick" };
    static final int[] BORDER_DP = { 0, 2, 4 };
    static final String[] BORDER_COLOURS = { "white", "dark", "accent" };

    final int size;
    final int colour;
    final int border;
    final int borderColour;

    KnobLook(int size, int colour, int border, int borderColour) {
        this.size = clamp(size, SIZES.length, 1);
        this.colour = clamp(colour, COLOURS.length, 0);
        this.border = clamp(border, BORDERS.length, 0);
        this.borderColour = clamp(borderColour, BORDER_COLOURS.length, 0);
    }

    private static int clamp(int v, int n, int otherwise) {
        return v >= 0 && v < n ? v : otherwise;
    }

    private static int indexOf(String[] all, String v, int otherwise) {
        for (int i = 0; i < all.length; i++) if (all[i].equals(v)) return i;
        return otherwise;
    }

    static KnobLook read(Context c) {
        SharedPreferences p = c.getSharedPreferences("knob", Context.MODE_PRIVATE);
        return new KnobLook(indexOf(SIZES, p.getString("size", ""), 1), indexOf(COLOURS, p.getString("colour", ""), 0),
            indexOf(BORDERS, p.getString("border", ""), 0), indexOf(BORDER_COLOURS, p.getString("borderColour", ""), 0));
    }

    void save(Context c) {
        c.getSharedPreferences("knob", Context.MODE_PRIVATE).edit().putString("size", SIZES[size]).putString("colour", COLOURS[colour])
            .putString("border", BORDERS[border]).putString("borderColour", BORDER_COLOURS[borderColour]).apply();
    }

    KnobLook withSize(int v) { return new KnobLook(v, colour, border, borderColour); }
    KnobLook withColour(int v) { return new KnobLook(size, v, border, borderColour); }
    KnobLook withBorder(int v) { return new KnobLook(size, colour, v, borderColour); }
    KnobLook withBorderColour(int v) { return new KnobLook(size, colour, border, v); }

    static int dp(Context c, float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, c.getResources().getDisplayMetrics()));
    }

    static boolean dark(Context c) {
        return (c.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    int sizePx(Context c) {
        return dp(c, SIZE_DP[size]);
    }

    /** the accent of this look: its colour, or the app's indigo for "PA Studio" */
    int accent() {
        return colour == 0 ? 0xFF5B3FD9 : COLOUR_VALUES[colour];
    }

    int borderValue() {
        switch (borderColour) {
            case 1: return 0xFF1C1B22;
            case 2: return colour == 0 ? 0xFF8F87F2 : lighter(COLOUR_VALUES[colour]);
            default: return Color.WHITE;
        }
    }

    private static int lighter(int c) {
        return Color.rgb((Color.red(c) + 255 * 2) / 3, (Color.green(c) + 255 * 2) / 3, (Color.blue(c) + 255 * 2) / 3);
    }

    /** the knob's picture at a size: the app's round icon or a solid circle with the mark, and the border on top */
    Drawable drawable(Context c, int sizePx) {
        Drawable face;
        int bleed = Math.round(sizePx * 0.25f);
        if (colour == 0) {
            LayerDrawable icon = new LayerDrawable(new Drawable[] { c.getDrawable(R.drawable.ic_launcher_background), c.getDrawable(R.drawable.ic_launcher_foreground) });
            icon.setLayerInset(0, -bleed, -bleed, -bleed, -bleed);
            icon.setLayerInset(1, -bleed, -bleed, -bleed, -bleed);
            face = icon;
        } else {
            GradientDrawable fill = new GradientDrawable();
            fill.setShape(GradientDrawable.OVAL);
            fill.setColor(COLOUR_VALUES[colour]);
            Drawable mark = c.getDrawable(R.drawable.ic_launcher_monochrome).mutate();
            mark.setTint(Color.WHITE);
            LayerDrawable l = new LayerDrawable(new Drawable[] { fill, mark });
            l.setLayerInset(1, -bleed, -bleed, -bleed, -bleed);
            face = l;
        }
        if (border == 0) return face;
        GradientDrawable ring = new GradientDrawable();
        ring.setShape(GradientDrawable.OVAL);
        ring.setColor(Color.TRANSPARENT);
        ring.setStroke(dp(c, BORDER_DP[border]), borderValue());
        return new LayerDrawable(new Drawable[] { face, ring });
    }

    /* ------------------------------------------------------------------ the quick actions */

    /** the quick actions of the app's Striker on a phone (phoneBar.ts arcActions), their icons, and a colour each */
    static final int[] ACTION_ICONS = { R.drawable.ic_qa_task, R.drawable.ic_qa_note, R.drawable.ic_qa_ask, R.drawable.ic_qa_clipboard, R.drawable.ic_qa_message };
    private static final int[] ACTION_LIGHT = { 0xFF2E8B57, 0xFFB7791F, 0xFF6D4ADB, 0xFF2F6FD6, 0xFFC93F63 };
    private static final int[] ACTION_DARK = { 0xFF6BCB93, 0xFFE8B45A, 0xFFAE97F5, 0xFF7FA8F0, 0xFFF08AA6 };

    static int actionColour(Context c, int i) {
        return (dark(c) ? ACTION_DARK : ACTION_LIGHT)[i];
    }

    /** the action's soft background: its colour, faint */
    static int actionSoft(Context c, int i) {
        int col = actionColour(c, i);
        return Color.argb(dark(c) ? 0x33 : 0x1F, Color.red(col), Color.green(col), Color.blue(col));
    }
}
