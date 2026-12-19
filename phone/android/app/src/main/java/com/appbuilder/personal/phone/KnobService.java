package com.appbuilder.personal.phone;

import android.animation.ValueAnimator;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Outline;
import android.graphics.PixelFormat;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.LayerDrawable;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.text.Html;
import android.text.Spannable;
import android.text.SpannableString;
import android.text.Spanned;
import android.text.TextUtils;
import android.text.method.LinkMovementMethod;
import android.text.style.ClickableSpan;
import android.text.style.URLSpan;
import android.text.util.Linkify;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.ViewGroup;
import android.view.ViewOutlineProvider;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Striker knob over other apps (docs/plan/pa-clipboard-v2.md, "The Striker knob"): a small round knob drawn over
 * other apps ("Display over other apps"), dragged anywhere and snapped to the nearest side. A tap opens a panel with
 * the app's quick actions (each opens PA Studio on it), the copy just read, and the phone's own history of 50.
 *
 * Android 10+ lets only the app with the focus read the clipboard, so the knob cannot notice a copy by itself. The
 * panel takes the focus when it opens and reads then; if Android still says no, a see-through screen reads it
 * (ClipSendActivity, read only). A new copy is kept in the phone's history; when a computer is paired and answers,
 * the panel asks "Send to PC?". With no computer it asks nothing. The panel never keeps the focus: it closes on a tap
 * outside, on Back, or after an action.
 *
 * A foreground service of the special-use type (a floating quick-action knob), with a quiet notification that can turn
 * it off. Hidden while PA Studio itself is in front (it has its own Striker).
 */
public final class KnobService extends Service {
    static final String CHANNEL = "knob";
    static final int NOTIFICATION = 4;
    static final String ACTION_OFF = "off";
    private static KnobService running;

    private WindowManager wm;
    private ImageView knob;
    private WindowManager.LayoutParams kp;
    private View panel;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** PA Studio is in front (set by MainActivity, also before the knob starts) */
    private static volatile boolean appInFront;
    private LinearLayout historyBox;
    private LinearLayout latestBox;
    private boolean readTried;

    /* ------------------------------------------------------------------ service */

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        channel();
        if (Build.VERSION.SDK_INT >= 34) startForeground(NOTIFICATION, notification(), ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
        else startForeground(NOTIFICATION, notification());
        if (intent != null && ACTION_OFF.equals(intent.getAction())) {
            Knob.setWanted(this, false);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (!Knob.wanted(this) || !Knob.allowed(this)) {
            stopSelf();
            return START_NOT_STICKY;
        }
        running = this;
        if (knob == null) showKnob();
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = null;
        closePanel();
        if (knob != null) {
            try { wm.removeView(knob); } catch (Exception e) { /* gone */ }
            knob = null;
        }
        io.shutdownNow();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** PA Studio came to the front (it has its own Striker): the knob hides; back in the background it shows again */
    static void appInFront(boolean front) {
        appInFront = front;
        KnobService s = running;
        if (s == null) return;
        s.ui.post(() -> {
            if (s.knob != null) s.knob.setVisibility(front || s.panel != null ? View.GONE : View.VISIBLE);
            if (front) s.closePanel();
        });
    }

    /** the see-through screen read the clipboard for the panel (Android did not let the panel read it) */
    static void readBack(String json, long stamp) {
        KnobService s = running;
        if (s != null) s.ui.post(() -> s.took(json, stamp));
    }

    private void channel() {
        NotificationManager nm = getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, getString(R.string.knob_channel), NotificationManager.IMPORTANCE_MIN);
        ch.setDescription(getString(R.string.knob_channel_about));
        ch.setShowBadge(false);
        nm.createNotificationChannel(ch);
    }

    private Notification notification() {
        PendingIntent open = PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class).setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP), PendingIntent.FLAG_IMMUTABLE);
        PendingIntent off = PendingIntent.getService(this, 1, new Intent(this, KnobService.class).setAction(ACTION_OFF), PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Builder(this, CHANNEL)
            .setSmallIcon(R.drawable.ic_notify)
            .setContentTitle(getString(R.string.knob_on_title))
            .setContentText(getString(R.string.knob_on_text))
            .setContentIntent(open)
            .addAction(new Notification.Action.Builder(null, getString(R.string.knob_off), off).build())
            .setOngoing(true)
            .setShowWhen(false)
            .build();
    }

    /* ------------------------------------------------------------------ look */

    private int dp(float v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private boolean dark() {
        return (getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES;
    }

    // the app's colours (src/index.css: --primary oklch(0.51 0.19 277), dark oklch(0.68 0.16 277)); calm cards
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

    private int screenW() {
        if (Build.VERSION.SDK_INT >= 30) return wm.getCurrentWindowMetrics().getBounds().width();
        return getResources().getDisplayMetrics().widthPixels;
    }

    private int screenH() {
        if (Build.VERSION.SDK_INT >= 30) return wm.getCurrentWindowMetrics().getBounds().height();
        return getResources().getDisplayMetrics().heightPixels;
    }

    /* ------------------------------------------------------------------ the knob */

    private static final int KNOB_DP = 52;

    private void showKnob() {
        wm = getSystemService(WindowManager.class);
        int size = dp(KNOB_DP);
        // the app's round icon, as the in-app Striker shows it: the mark filled to the edge of the circle
        Drawable bg = getDrawable(R.drawable.ic_launcher_background);
        Drawable fg = getDrawable(R.drawable.ic_launcher_foreground);
        LayerDrawable icon = new LayerDrawable(new Drawable[] { bg, fg });
        int bleed = Math.round(size * 0.25f);
        icon.setLayerInset(0, -bleed, -bleed, -bleed, -bleed);
        icon.setLayerInset(1, -bleed, -bleed, -bleed, -bleed);
        knob = new ImageView(this);
        knob.setImageDrawable(icon);
        knob.setScaleType(ImageView.ScaleType.FIT_XY);
        knob.setContentDescription(getString(R.string.knob_label));
        knob.setOutlineProvider(new ViewOutlineProvider() {
            @Override public void getOutline(View v, Outline o) { o.setOval(0, 0, v.getWidth(), v.getHeight()); }
        });
        knob.setClipToOutline(true);
        knob.setElevation(dp(8));
        knob.setAlpha(0.94f);
        kp = new WindowManager.LayoutParams(size, size, WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY,
            WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT);
        kp.gravity = Gravity.TOP | Gravity.START;
        SharedPreferences p = getSharedPreferences("knob", MODE_PRIVATE);
        kp.x = p.getBoolean("left", false) ? 0 : screenW() - size;
        kp.y = Math.min(Math.max(p.getInt("y", Math.round(screenH() * 0.62f)), dp(24)), screenH() - size - dp(24));
        knob.setOnTouchListener(new Drag());
        knob.setVisibility(appInFront ? View.GONE : View.VISIBLE);
        wm.addView(knob, kp);
    }

    /** a drag moves the knob and lets it settle on the nearer side; a touch that hardly moves is a tap */
    private final class Drag implements View.OnTouchListener {
        private float downX, downY;
        private int startX, startY;
        private boolean moved;
        private final int slop = ViewConfiguration.get(KnobService.this).getScaledTouchSlop();

        @Override
        public boolean onTouch(View v, MotionEvent e) {
            switch (e.getActionMasked()) {
                case MotionEvent.ACTION_DOWN:
                    downX = e.getRawX();
                    downY = e.getRawY();
                    startX = kp.x;
                    startY = kp.y;
                    moved = false;
                    v.animate().scaleX(0.92f).scaleY(0.92f).setDuration(120).start();
                    return true;
                case MotionEvent.ACTION_MOVE:
                    float dx = e.getRawX() - downX, dy = e.getRawY() - downY;
                    if (!moved && Math.hypot(dx, dy) < slop) return true;
                    moved = true;
                    kp.x = Math.round(startX + dx);
                    kp.y = Math.max(0, Math.min(screenH() - v.getHeight(), Math.round(startY + dy)));
                    wm.updateViewLayout(v, kp);
                    return true;
                case MotionEvent.ACTION_UP:
                case MotionEvent.ACTION_CANCEL:
                    v.animate().scaleX(1f).scaleY(1f).setDuration(160).start();
                    if (!moved && e.getActionMasked() == MotionEvent.ACTION_UP) {
                        v.performHapticFeedback(android.view.HapticFeedbackConstants.VIRTUAL_KEY);
                        openPanel();
                    } else snap();
                    return true;
                default:
                    return false;
            }
        }
    }

    private void snap() {
        int size = knob.getWidth();
        boolean left = kp.x + size / 2 < screenW() / 2;
        int to = left ? 0 : screenW() - size;
        ValueAnimator a = ValueAnimator.ofInt(kp.x, to);
        a.setDuration(220);
        a.setInterpolator(new android.view.animation.DecelerateInterpolator());
        a.addUpdateListener((an) -> {
            if (knob == null) return;
            kp.x = (int) an.getAnimatedValue();
            try { wm.updateViewLayout(knob, kp); } catch (Exception ex) { /* gone */ }
        });
        a.start();
        getSharedPreferences("knob", MODE_PRIVATE).edit().putBoolean("left", left).putInt("y", kp.y).apply();
    }

    @Override
    public void onConfigurationChanged(Configuration c) {
        super.onConfigurationChanged(c);
        if (knob == null) return;
        closePanel();
        boolean left = getSharedPreferences("knob", MODE_PRIVATE).getBoolean("left", false);
        kp.x = left ? 0 : screenW() - dp(KNOB_DP);
        kp.y = Math.min(kp.y, screenH() - dp(KNOB_DP) - dp(24));
        try { wm.updateViewLayout(knob, kp); } catch (Exception e) { /* gone */ }
    }

    /* ------------------------------------------------------------------ the panel */

    /** the panel's root: closes on Back, and reads the clipboard once it has the focus */
    private final class PanelRoot extends FrameLayout {
        PanelRoot(Context c) { super(c); }

        @Override
        public boolean dispatchKeyEvent(KeyEvent e) {
            if (e.getKeyCode() == KeyEvent.KEYCODE_BACK && e.getAction() == KeyEvent.ACTION_UP) {
                closePanel();
                return true;
            }
            return super.dispatchKeyEvent(e);
        }

        @Override
        public boolean onTouchEvent(MotionEvent e) {
            if (e.getActionMasked() == MotionEvent.ACTION_OUTSIDE || e.getActionMasked() == MotionEvent.ACTION_DOWN) {
                closePanel();
                return true;
            }
            return super.onTouchEvent(e);
        }

        @Override
        public void onWindowFocusChanged(boolean focus) {
            super.onWindowFocusChanged(focus);
            if (focus && !readTried) {
                readTried = true;
                readNow();
            }
        }
    }

    private void openPanel() {
        if (panel != null || wm == null) return;
        readTried = false;
        PanelRoot root = new PanelRoot(this);
        root.setBackgroundColor(Color.argb(dark() ? 110 : 70, 10, 8, 30));
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(round(cCard(), cBorder(), 24));
        card.setElevation(dp(12));
        card.setPadding(dp(16), dp(14), dp(16), dp(12));
        card.setClickable(true);
        int width = Math.min(screenW() - dp(24), dp(420));
        FrameLayout.LayoutParams clp = new FrameLayout.LayoutParams(width, ViewGroup.LayoutParams.WRAP_CONTENT, Gravity.BOTTOM | Gravity.CENTER_HORIZONTAL);
        clp.bottomMargin = dp(20);
        root.addView(card, clp);

        // the head: the app's name, and close
        LinearLayout head = new LinearLayout(this);
        head.setGravity(Gravity.CENTER_VERTICAL);
        TextView name = text(getString(R.string.app_name), 13, cMuted(), true);
        head.addView(name, new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
        TextView close = text("✕", 15, cMuted(), false);
        close.setPadding(dp(10), dp(4), dp(4), dp(4));
        close.setContentDescription(getString(R.string.knob_close));
        close.setOnClickListener((v) -> closePanel());
        head.addView(close);
        card.addView(head);

        // the quick actions, as the app's Striker has them
        String[] labels = getResources().getStringArray(R.array.knob_actions);
        LinearLayout row = null;
        for (int i = 0; i < Knob.ACTIONS.length; i++) {
            if (i % 3 == 0) {
                row = new LinearLayout(this);
                LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                rp.topMargin = dp(8);
                card.addView(row, rp);
            }
            String id = Knob.ACTIONS[i];
            TextView chip = text(labels[i], 13, cText(), false);
            chip.setGravity(Gravity.CENTER);
            chip.setBackground(round(cSoft(), 0, 18));
            chip.setPadding(dp(8), dp(10), dp(8), dp(10));
            chip.setOnClickListener((v) -> runAction(id));
            LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1);
            if (i % 3 != 2) lp.rightMargin = dp(8);
            row.addView(chip, lp);
        }

        // the copy just read, and the phone's own history
        latestBox = new LinearLayout(this);
        latestBox.setOrientation(LinearLayout.VERTICAL);
        LinearLayout.LayoutParams llp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        llp.topMargin = dp(12);
        card.addView(latestBox, llp);

        TextView hist = text(getString(R.string.knob_history), 12, cMuted(), true);
        LinearLayout.LayoutParams hlp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.WRAP_CONTENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        hlp.topMargin = dp(12);
        card.addView(hist, hlp);
        ScrollView scroll = new ShortScroll(this);
        historyBox = new LinearLayout(this);
        historyBox.setOrientation(LinearLayout.VERTICAL);
        scroll.addView(historyBox);
        card.addView(scroll, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        fillHistory();

        WindowManager.LayoutParams pp = new WindowManager.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.MATCH_PARENT,
            WindowManager.LayoutParams.TYPE_APPLICATION_OVERLAY, WindowManager.LayoutParams.FLAG_WATCH_OUTSIDE_TOUCH | WindowManager.LayoutParams.FLAG_LAYOUT_IN_SCREEN, PixelFormat.TRANSLUCENT);
        pp.softInputMode = WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN;
        panel = root;
        knob.setVisibility(View.GONE);
        wm.addView(root, pp);
    }

    private void closePanel() {
        if (panel == null) return;
        try { wm.removeView(panel); } catch (Exception e) { /* gone */ }
        panel = null;
        historyBox = null;
        latestBox = null;
        if (knob != null) knob.setVisibility(appInFront ? View.GONE : View.VISIBLE);
    }

    private TextView text(String s, float sp, int color, boolean medium) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (medium) t.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        return t;
    }

    private void runAction(String id) {
        closePanel();
        Intent i = new Intent(this, MainActivity.class).putExtra(Knob.EXTRA_ACTION, id)
            .setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        try {
            PendingIntent.getActivity(this, 7, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT).send();
        } catch (Exception e) {
            startActivity(i);
        }
    }

    /* ------------------------------------------------------------------ the clipboard */

    /** the panel has the focus: a copy newer than the last one seen is read (and kept in the phone's history) */
    private void readNow() {
        long stamp = PhoneClip.stamp(this);
        SharedPreferences p = getSharedPreferences("knob", MODE_PRIVATE);
        if (stamp != 0 && stamp == p.getLong("seen", -1)) {
            showLatest(null, false);
            return;
        }
        if (stamp != 0 && PhoneClip.ours(this)) {
            p.edit().putLong("seen", stamp).apply();
            showLatest(null, false);
            return;
        }
        String json = stamp == 0 ? "" : PhoneClip.read(this);
        if (json.isEmpty()) {
            // nothing readable: an empty clipboard, or Android did not count the panel as in front
            // Android did not let the panel read it: a see-through screen in front reads it and hands it back
            Intent i = new Intent(this, ClipSendActivity.class).putExtra(ClipSendActivity.EXTRA_READ_ONLY, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                PendingIntent.getActivity(this, 8, i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT).send();
            } catch (Exception e) {
                showLatest(null, false);
            }
            return;
        }
        took(json, stamp);
    }

    /** a copy read (by the panel, or by the see-through screen for it), with its clipboard time */
    private void took(String json, long stamp) {
        SharedPreferences p = getSharedPreferences("knob", MODE_PRIVATE);
        if (json == null || json.isEmpty() || (stamp != 0 && stamp == p.getLong("seen", -1))) {
            showLatest(null, false);
            return;
        }
        if (stamp != 0) p.edit().putLong("seen", stamp).apply();
        fillHistory();
        showLatest(json, true);
    }

    /** the copy just read; "Send to PC?" only when a computer is paired and answers, and the copy is not sensitive */
    private void showLatest(String json, boolean fresh) {
        if (latestBox == null) return;
        latestBox.removeAllViews();
        if (json == null || !fresh) return;
        JSONObject o;
        try {
            o = new JSONObject(json);
        } catch (Exception e) {
            return;
        }
        if (o.optBoolean("sensitive", false)) return;
        TextView label = text(getString(R.string.knob_just_copied), 12, cMuted(), true);
        latestBox.addView(label);
        View preview = entryView(PhoneHistory.list(this).optJSONObject(0), false);
        if (preview != null) latestBox.addView(preview);
        Vault vault = Background.vault(this);
        if (!vault.paired()) return; // no computer: nothing is asked
        String origin = vault.origin();
        String pin = vault.pin();
        io.execute(() -> {
            boolean up;
            try {
                up = PinnedClient.get(origin, pin, "/status", "", 2500).status == 200;
            } catch (Exception e) {
                up = false;
            }
            if (!up) return;
            ui.post(() -> {
                if (latestBox == null) return;
                LinearLayout ask = new LinearLayout(this);
                ask.setGravity(Gravity.CENTER_VERTICAL);
                ask.setBackground(round(cSoft(), 0, 14));
                ask.setPadding(dp(12), dp(6), dp(6), dp(6));
                ask.addView(text(getString(R.string.knob_send_ask), 14, cText(), false), new LinearLayout.LayoutParams(0, ViewGroup.LayoutParams.WRAP_CONTENT, 1));
                TextView no = text(getString(R.string.knob_not_now), 13, cMuted(), false);
                no.setPadding(dp(10), dp(8), dp(10), dp(8));
                no.setOnClickListener((v) -> latestBox.removeView(ask));
                ask.addView(no);
                TextView yes = text(getString(R.string.knob_send), 13, Color.WHITE, true);
                yes.setBackground(round(cPrimary(), 0, 16));
                yes.setPadding(dp(14), dp(8), dp(14), dp(8));
                yes.setOnClickListener((v) -> {
                    ClipLink.send(this, json);
                    latestBox.removeView(ask);
                    // once the PC has it, the history marks it "on PC"
                    ui.postDelayed(this::fillHistory, 2500);
                });
                ask.addView(yes);
                LinearLayout.LayoutParams ap = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
                ap.topMargin = dp(8);
                latestBox.addView(ask, ap);
            });
        });
    }

    private void fillHistory() {
        if (historyBox == null) return;
        historyBox.removeAllViews();
        JSONArray a = PhoneHistory.list(this);
        if (a.length() == 0) {
            TextView none = text(getString(R.string.knob_history_empty), 13, cMuted(), false);
            none.setPadding(0, dp(6), 0, dp(6));
            historyBox.addView(none);
            return;
        }
        for (int i = 0; i < a.length(); i++) {
            View v = entryView(a.optJSONObject(i), true);
            if (v != null) historyBox.addView(v);
        }
    }

    /** one copy: rich text with its formatting, plain text with its links, a picture (a tap shows it large); a tap copies it */
    private View entryView(JSONObject e, boolean inList) {
        if (e == null) return null;
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(10), dp(8), dp(10), dp(8));
        row.setBackground(round(Color.TRANSPARENT, cBorder(), 14));
        LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        rp.topMargin = dp(6);
        row.setLayoutParams(rp);
        if ("image".equals(e.optString("kind"))) {
            File f = PhoneHistory.fileOf(this, e);
            if (f == null) return null;
            ImageView img = new ImageView(this);
            img.setAdjustViewBounds(true);
            img.setScaleType(ImageView.ScaleType.FIT_START);
            Bitmap b = decode(f, dp(320));
            if (b == null) return null;
            img.setImageBitmap(b);
            img.setMaxHeight(dp(64));
            img.setContentDescription(getString(R.string.knob_picture));
            boolean[] large = { false };
            img.setOnClickListener((v) -> {
                large[0] = !large[0];
                img.setMaxHeight(large[0] ? Math.round(screenH() * 0.45f) : dp(64));
                img.requestLayout();
            });
            row.addView(img, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        } else {
            TextView t = text("", 14, cText(), false);
            String html = e.optString("html", "");
            CharSequence shown = !html.isEmpty() ? Html.fromHtml(html, Html.FROM_HTML_MODE_COMPACT) : e.optString("text");
            Spannable sp = new SpannableString(TextUtils.isEmpty(shown) ? e.optString("text") : trimEnd(shown));
            // only addresses written as such (http, https, www.), as on the page: "SKILL.md" is not a web address
            if (html.isEmpty()) Linkify.addLinks(sp, ADDRESS, null, null, (m, url) -> url.regionMatches(true, 0, "www.", 0, 4) ? "https://" + url : url);
            safeLinks(sp);
            t.setText(sp);
            t.setMaxLines(inList ? 3 : 6);
            t.setEllipsize(TextUtils.TruncateAt.END);
            t.setLinkTextColor(cPrimary());
            t.setMovementMethod(LinkMovementMethod.getInstance());
            row.addView(t);
        }
        TextView meta = text(meta(e), 11, cMuted(), false);
        meta.setPadding(0, dp(4), 0, 0);
        row.addView(meta);
        row.setOnClickListener((v) -> {
            JSONObject clip = PhoneHistory.asClip(this, e);
            if (clip != null && PhoneClip.write(this, clip.toString())) {
                getSharedPreferences("knob", MODE_PRIVATE).edit().putLong("seen", PhoneClip.stamp(this)).apply();
                Toast.makeText(this, R.string.knob_copied, Toast.LENGTH_SHORT).show();
            }
        });
        return row;
    }

    private static final java.util.regex.Pattern ADDRESS = java.util.regex.Pattern.compile("(?i)\\b(?:https?://|www\\.)[^\\s<>\"'`]+[^\\s<>\"'`.,;:!?)\\]}]");

    /** the history's list: as tall as its copies, at most a third of the screen, then it scrolls */
    private final class ShortScroll extends ScrollView {
        ShortScroll(Context c) { super(c); }

        @Override
        protected void onMeasure(int w, int h) {
            super.onMeasure(w, MeasureSpec.makeMeasureSpec(Math.round(screenH() * 0.34f), MeasureSpec.AT_MOST));
        }
    }

    private static CharSequence trimEnd(CharSequence s) {
        int end = s.length();
        while (end > 0 && Character.isWhitespace(s.charAt(end - 1))) end--;
        return s.subSequence(0, end);
    }

    private String meta(JSONObject e) {
        long at = e.optLong("at"), now = System.currentTimeMillis();
        CharSequence when = now - at < 60_000L ? getString(R.string.knob_just_now) : android.text.format.DateUtils.getRelativeTimeSpanString(at, now, android.text.format.DateUtils.MINUTE_IN_MILLIS);
        return when + (e.optBoolean("sent", false) ? " · " + getString(R.string.knob_on_pc) : "") + (e.has("html") ? " · " + getString(R.string.knob_formatted) : "");
    }

    /** links open in the browser (only http, https and mailto); the panel closes. Nothing else in copied text is clickable */
    private void safeLinks(Spannable sp) {
        for (URLSpan u : sp.getSpans(0, sp.length(), URLSpan.class)) {
            String url = u.getURL();
            int s = sp.getSpanStart(u), e = sp.getSpanEnd(u);
            sp.removeSpan(u);
            if (url == null || !url.matches("(?i)^(https?://|mailto:).*")) continue;
            sp.setSpan(new ClickableSpan() {
                @Override public void onClick(View v) {
                    closePanel();
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
                    } catch (Exception ex) {
                        // no app for it
                    }
                }
            }, s, e, Spanned.SPAN_EXCLUSIVE_EXCLUSIVE);
        }
    }

    private static Bitmap decode(File f, int maxW) {
        BitmapFactory.Options o = new BitmapFactory.Options();
        o.inJustDecodeBounds = true;
        BitmapFactory.decodeFile(f.getPath(), o);
        int sample = 1;
        while (o.outWidth / (sample * 2) >= maxW) sample *= 2;
        BitmapFactory.Options d = new BitmapFactory.Options();
        d.inSampleSize = sample;
        return BitmapFactory.decodeFile(f.getPath(), d);
    }
}
