package com.appbuilder.personal.phone;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Switch;
import android.widget.TextView;

/**
 * The Striker knob's settings on the phone (from the gear on the knob's panel, its notification, or a long press on
 * the app's icon): on or off, Android's permission when it is missing, and Appearance: size, colour and border, with a
 * preview. Every change is kept at once and the knob takes it (KnobService.lookChanged).
 */
public class KnobSettingsActivity extends Activity {
    private LinearLayout body;
    private KnobLook look;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        requestWindowFeature(android.view.Window.FEATURE_NO_TITLE);
        ScrollView scroll = new ScrollView(this);
        scroll.setBackgroundColor(cPage());
        scroll.setFillViewport(true);
        body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(body);
        // Android 15 draws behind the bars: the page keeps clear of them
        scroll.setOnApplyWindowInsetsListener((v, in) -> {
            android.graphics.Insets bars = in.getInsets(WindowInsets.Type.systemBars());
            body.setPadding(dp(20) + bars.left, dp(16) + bars.top, dp(20) + bars.right, dp(24) + bars.bottom);
            return in;
        });
        setContentView(scroll);
        getWindow().setStatusBarColor(Color.TRANSPARENT);
        if (!KnobLook.dark(this)) getWindow().getDecorView().getWindowInsetsController().setSystemBarsAppearance(
            android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS,
            android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | android.view.WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS);
    }

    @Override
    protected void onResume() {
        super.onResume();
        // back from Android's permission screen: the knob starts if it may now; it stays out of the way of this screen,
        // whose preview shows it
        Knob.start(this);
        KnobService.appInFront(true);
        look = KnobLook.read(this);
        draw();
    }

    @Override
    protected void onPause() {
        super.onPause();
        KnobService.appInFront(false);
    }

    /* ------------------------------------------------------------------ look */

    private int dp(float v) { return KnobLook.dp(this, v); }
    private boolean dark() { return KnobLook.dark(this); }
    private int cPage() { return dark() ? 0xFF121117 : 0xFFF7F6FB; }
    private int cCard() { return dark() ? 0xFF1D1C23 : 0xFFFFFFFF; }
    private int cText() { return dark() ? 0xFFEDECF3 : 0xFF1C1B22; }
    private int cMuted() { return dark() ? 0xFFA3A1AE : 0xFF6B6977; }
    private int cBorder() { return dark() ? 0xFF2F2E38 : 0xFFE7E5EF; }
    private int cPrimary() { return dark() ? 0xFF8F87F2 : 0xFF4F44D3; }
    private int cSoft() { return dark() ? 0xFF2A2840 : 0xFFF1F0FC; }

    private GradientDrawable round(int fill, int stroke, float radiusDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dp(radiusDp));
        if (stroke != 0) g.setStroke(dp(1), stroke);
        return g;
    }

    private TextView text(String s, float sp, int color, boolean medium) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (medium) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return t;
    }

    private LinearLayout card() {
        LinearLayout c = new LinearLayout(this);
        c.setOrientation(LinearLayout.VERTICAL);
        c.setBackground(round(cCard(), cBorder(), 20));
        c.setPadding(dp(16), dp(14), dp(16), dp(16));
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = dp(14);
        body.addView(c, lp);
        return c;
    }

    private void heading(LinearLayout into, String s, boolean first) {
        TextView t = text(s, 13, cMuted(), true);
        LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        lp.topMargin = first ? 0 : dp(16);
        lp.bottomMargin = dp(8);
        into.addView(t, lp);
    }

    private View knobView(KnobLook l, int sizePx) {
        ImageView v = new ImageView(this);
        v.setScaleType(ImageView.ScaleType.FIT_XY);
        v.setImageDrawable(l.drawable(this, sizePx));
        v.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View view, Outline o) { o.setOval(0, 0, view.getWidth(), view.getHeight()); }
        });
        v.setClipToOutline(true);
        v.setElevation(dp(6));
        return v;
    }

    /* ------------------------------------------------------------------ the page */

    private void draw() {
        body.removeAllViews();
        body.addView(text(getString(R.string.knob_shortcut), 24, cText(), true));
        TextView about = text(getString(R.string.knob_settings_about), 14, cMuted(), false);
        about.setPadding(0, dp(6), 0, 0);
        body.addView(about);

        // on or off, and the permission
        LinearLayout onCard = card();
        LinearLayout row = new LinearLayout(this);
        row.setGravity(Gravity.CENTER_VERTICAL);
        row.addView(text(getString(R.string.knob_settings_show), 16, cText(), false), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        Switch on = new Switch(this);
        on.setChecked(Knob.wanted(this));
        int[][] states = { { android.R.attr.state_checked }, {} };
        on.setThumbTintList(new android.content.res.ColorStateList(states, new int[] { cPrimary(), dark() ? 0xFFBDBBC8 : Color.WHITE }));
        on.setTrackTintList(new android.content.res.ColorStateList(states, new int[] { (cPrimary() & 0x00FFFFFF) | 0x66000000, cBorder() }));
        on.setContentDescription(getString(R.string.knob_settings_show));
        on.setOnCheckedChangeListener((b, v) -> {
            Knob.setWanted(this, v);
            if (v && !Knob.allowed(this)) {
                try { startActivity(Knob.permissionScreen(this)); } catch (Exception e) { /* no such screen */ }
            }
            draw();
        });
        row.addView(on);
        onCard.addView(row);
        if (Knob.wanted(this) && !Knob.allowed(this)) {
            TextView need = text(getString(R.string.knob_settings_need), 13, cMuted(), false);
            need.setPadding(0, dp(10), 0, dp(8));
            onCard.addView(need);
            LinearLayout buttons = new LinearLayout(this);
            buttons.addView(button(getString(R.string.knob_settings_allow), true, () -> { try { startActivity(Knob.permissionScreen(this)); } catch (Exception e) { /* none */ } }));
            View gap = new View(this);
            buttons.addView(gap, new LinearLayout.LayoutParams(dp(8), 1));
            buttons.addView(button(getString(R.string.knob_settings_app_info), false, () -> { try { startActivity(Knob.appInfo(this)); } catch (Exception e) { /* none */ } }));
            onCard.addView(buttons);
        }

        // Appearance
        LinearLayout app = card();
        heading(app, getString(R.string.knob_settings_appearance), true);
        FrameLayout stage = new FrameLayout(this);
        stage.setBackground(round(cSoft(), 0, 16));
        int big = dp(KnobLook.SIZE_DP[KnobLook.SIZE_DP.length - 1] + 36);
        View preview = knobView(look, look.sizePx(this));
        stage.addView(preview, new FrameLayout.LayoutParams(look.sizePx(this), look.sizePx(this), Gravity.CENTER));
        app.addView(stage, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, big));
        TextView hint = text(getString(R.string.knob_settings_hint), 12, cMuted(), false);
        hint.setGravity(Gravity.CENTER);
        hint.setPadding(0, dp(8), 0, 0);
        app.addView(hint, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));

        heading(app, getString(R.string.knob_settings_size), false);
        app.addView(choices(getResources().getStringArray(R.array.knob_sizes), look.size, (i) -> change(look.withSize(i))));

        heading(app, getString(R.string.knob_settings_colour), false);
        String[] colourNames = getResources().getStringArray(R.array.knob_colours);
        LinearLayout swatches = new LinearLayout(this);
        for (int i = 0; i < KnobLook.COLOURS.length; i++) {
            int which = i;
            KnobLook as = new KnobLook(look.size, i, 0, 0);
            swatches.addView(swatch(knobView(as, dp(34)), i == look.colour, colourNames[i], () -> change(look.withColour(which))),
                new LinearLayout.LayoutParams(0, dp(46), 1));
        }
        app.addView(swatches);

        heading(app, getString(R.string.knob_settings_border), false);
        app.addView(choices(getResources().getStringArray(R.array.knob_borders), look.border, (i) -> change(look.withBorder(i))));
        if (look.border > 0) {
            heading(app, getString(R.string.knob_settings_border_colour), false);
            String[] names = getResources().getStringArray(R.array.knob_border_colours);
            LinearLayout ring = new LinearLayout(this);
            for (int i = 0; i < KnobLook.BORDER_COLOURS.length; i++) {
                int which = i;
                View dot = new View(this);
                GradientDrawable g = new GradientDrawable();
                g.setShape(GradientDrawable.OVAL);
                g.setColor(look.withBorderColour(i).borderValue());
                g.setStroke(dp(1), cBorder());
                dot.setBackground(g);
                LinearLayout cell = new LinearLayout(this);
                cell.setGravity(Gravity.CENTER_VERTICAL);
                cell.setPadding(dp(4), 0, dp(12), 0);
                cell.addView(swatch(dot, i == look.borderColour, names[i], () -> change(look.withBorderColour(which))), new LinearLayout.LayoutParams(dp(46), dp(46)));
                cell.addView(text(names[i], 13, cText(), false));
                ring.addView(cell);
            }
            app.addView(ring);
        }
    }

    private void change(KnobLook next) {
        look = next;
        look.save(this);
        KnobService.lookChanged();
        draw();
    }

    private TextView button(String label, boolean primary, Runnable run) {
        TextView b = text(label, 14, primary ? Color.WHITE : cText(), true);
        b.setBackground(round(primary ? cPrimary() : cSoft(), 0, 18));
        b.setPadding(dp(14), dp(9), dp(14), dp(9));
        b.setOnClickListener((v) -> run.run());
        return b;
    }

    /** a row of choices, one picked: as the app's segmented control */
    private LinearLayout choices(String[] labels, int picked, java.util.function.IntConsumer pick) {
        LinearLayout row = new LinearLayout(this);
        row.setBackground(round(cSoft(), 0, 18));
        row.setPadding(dp(4), dp(4), dp(4), dp(4));
        for (int i = 0; i < labels.length; i++) {
            int which = i;
            TextView t = text(labels[i], 14, i == picked ? cText() : cMuted(), i == picked);
            t.setGravity(Gravity.CENTER);
            t.setPadding(0, dp(8), 0, dp(8));
            if (i == picked) {
                GradientDrawable g = round(cCard(), cBorder(), 14);
                t.setBackground(g);
                t.setElevation(dp(1));
            }
            t.setSelected(i == picked);
            t.setOnClickListener((v) -> pick.accept(which));
            row.addView(t, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        }
        return row;
    }

    /** a round choice: a ring around the picked one */
    private View swatch(View inner, boolean picked, String name, Runnable run) {
        FrameLayout f = new FrameLayout(this);
        f.setContentDescription(name);
        f.setSelected(picked);
        int s = dp(34);
        f.addView(inner, new FrameLayout.LayoutParams(s, s, Gravity.CENTER));
        if (picked) {
            View ring = new View(this);
            GradientDrawable g = new GradientDrawable();
            g.setShape(GradientDrawable.OVAL);
            g.setColor(Color.TRANSPARENT);
            g.setStroke(dp(2), cPrimary());
            ring.setBackground(g);
            f.addView(ring, new FrameLayout.LayoutParams(dp(44), dp(44), Gravity.CENTER));
        }
        f.setOnClickListener((v) -> run.run());
        return f;
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
    }
}
