package com.appbuilder.personal.phone;

import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.graphics.drawable.Drawable;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;
import android.view.animation.DecelerateInterpolator;

/**
 * The arc of quick actions around the Striker knob while it is held (KnobService), as the in-app Striker's arc
 * (PhoneNav.tsx Arc): a quiet scrim and half ring, the knob sharp in the middle, the actions fanned out towards the
 * middle of the screen, each in its own colour. Sliding onto one lights it; letting go runs it. Let go near the knob
 * and the arc stays open: a tap on an action runs it, a tap anywhere else closes it.
 */
final class KnobArc extends View {
    interface Run { void run(int action); }

    private final float knobX, knobY;
    private final boolean left;
    private final KnobLook look;
    private final String[] labels;
    private final Run onRun;
    private final Runnable onClose;
    private final Drawable knobFace;
    private final Drawable[] icons;
    private final float radius, bubble, dead;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint label = new Paint(Paint.ANTI_ALIAS_FLAG);
    private float shown;
    private int hot = -1;
    private boolean waiting;
    private final int[] where = new int[2];
    /** the middle the arc is drawn around: the knob's, kept far enough from the top and bottom for the arc to fit */
    private float cx, cy;
    private double[] angles = new double[0];

    KnobArc(Context c, float knobX, float knobY, boolean left, KnobLook look, String[] labels, Run onRun, Runnable onClose) {
        super(c);
        this.knobX = knobX;
        this.knobY = knobY;
        this.left = left;
        this.look = look;
        this.labels = labels;
        this.onRun = onRun;
        this.onClose = onClose;
        this.radius = KnobLook.dp(c, 112);
        this.bubble = KnobLook.dp(c, 24);
        this.dead = KnobLook.dp(c, 28);
        int size = look.sizePx(c);
        knobFace = look.drawable(c, size);
        icons = new Drawable[KnobLook.ACTION_ICONS.length];
        for (int i = 0; i < icons.length; i++) icons[i] = c.getDrawable(KnobLook.ACTION_ICONS[i]).mutate();
        label.setTextSize(KnobLook.dp(c, 11));
        label.setTextAlign(Paint.Align.CENTER);
        label.setTypeface(Typeface.create("sans-serif-medium", Typeface.NORMAL));
        setContentDescription(c.getString(R.string.knob_label));
        ValueAnimator a = ValueAnimator.ofFloat(0f, 1f);
        a.setDuration(260);
        a.setInterpolator(new DecelerateInterpolator(1.6f));
        a.addUpdateListener((an) -> { shown = (float) an.getAnimatedValue(); invalidate(); });
        a.start();
    }

    /** the angles (radians, y up) of the actions: fanned 160 degrees towards the middle of the screen */
    static double[] anglesFor(int n, boolean left) {
        double mid = left ? 0 : Math.PI;
        double span = Math.toRadians(160);
        double[] out = new double[n];
        for (int i = 0; i < n; i++) {
            double t = n == 1 ? 0.5 : (double) i / (n - 1);
            // from the top down, on either side
            out[i] = left ? mid + span / 2 - span * t : mid - span / 2 + span * t;
        }
        return out;
    }

    /** which action a point (from the arc's middle, y down) is on, or -1 near the middle or towards the screen's edge */
    static int pick(float dx, float dy, double[] angles, boolean left, float dead) {
        if (angles.length == 0 || Math.hypot(dx, dy) < dead) return -1;
        if (left ? dx < -dead / 2 : dx > dead / 2) return -1;
        double a = Math.atan2(-dy, dx);
        int best = -1;
        double bestD = Double.MAX_VALUE;
        for (int i = 0; i < angles.length; i++) {
            double d = Math.abs(Math.atan2(Math.sin(a - angles[i]), Math.cos(a - angles[i])));
            if (d < bestD) { bestD = d; best = i; }
        }
        return best;
    }

    private void place() {
        getLocationOnScreen(where);
        float margin = radius + bubble + KnobLook.dp(getContext(), 24);
        cx = knobX - where[0];
        cy = Math.max(margin, Math.min(getHeight() - margin, knobY - where[1]));
        angles = anglesFor(labels.length, left);
    }

    @Override
    protected void onLayout(boolean changed, int l, int t, int r, int b) {
        super.onLayout(changed, l, t, r, b);
        place();
    }

    /** the finger, on the screen, while the knob is still held */
    void pointAt(float rawX, float rawY) {
        getLocationOnScreen(where);
        choose(pick(rawX - where[0] - cx, rawY - where[1] - cy, angles, left, dead));
    }

    /** the finger left the knob: on an action it runs; otherwise the arc waits for a tap */
    void letGo(boolean up) {
        if (up && hot >= 0) {
            performHapticFeedback(HapticFeedbackConstants.CONFIRM);
            onRun.run(hot);
            return;
        }
        if (!up) { onClose.run(); return; }
        waiting = true;
        choose(-1);
    }

    private void choose(int i) {
        if (i == hot) return;
        hot = i;
        if (i >= 0) performHapticFeedback(HapticFeedbackConstants.CLOCK_TICK);
        invalidate();
    }

    private float[] point(int i, float r) {
        return new float[] { cx + (float) Math.cos(angles[i]) * r, cy - (float) Math.sin(angles[i]) * r };
    }

    @Override
    public boolean onTouchEvent(MotionEvent e) {
        if (!waiting) return true;
        float x = e.getX(), y = e.getY();
        int on = -1;
        for (int i = 0; i < angles.length; i++) {
            float[] p = point(i, radius);
            if (Math.hypot(x - p[0], y - p[1]) < bubble * 1.6f) on = i;
        }
        switch (e.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
            case MotionEvent.ACTION_MOVE:
                choose(on);
                return true;
            case MotionEvent.ACTION_UP:
                if (on >= 0) {
                    performHapticFeedback(HapticFeedbackConstants.CONFIRM);
                    onRun.run(on);
                } else onClose.run();
                return true;
            default:
                return true;
        }
    }

    @Override
    protected void onDraw(Canvas c) {
        Context ctx = getContext();
        boolean dark = KnobLook.dark(ctx);
        // the scrim, as the app's (bg-background/55)
        c.drawColor(Color.argb(Math.round(shown * (dark ? 150 : 120)), dark ? 12 : 250, dark ? 11 : 249, dark ? 18 : 255));
        // a quiet half ring behind the actions, in the knob's accent
        int accent = look.accent();
        float ring = (radius + bubble + KnobLook.dp(ctx, 10)) * (0.5f + shown / 2);
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(Color.argb(Math.round(shown * 12), Color.red(accent), Color.green(accent), Color.blue(accent)));
        c.drawCircle(cx, cy, ring, paint);
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(KnobLook.dp(ctx, 1));
        paint.setColor(Color.argb(Math.round(shown * 40), Color.red(accent), Color.green(accent), Color.blue(accent)));
        c.drawCircle(cx, cy, ring, paint);
        // the knob, sharp in the middle
        int size = look.sizePx(ctx);
        c.save();
        android.graphics.Path clip = new android.graphics.Path();
        clip.addCircle(cx, cy, size / 2f, android.graphics.Path.Direction.CW);
        c.clipPath(clip);
        knobFace.setBounds(Math.round(cx - size / 2f), Math.round(cy - size / 2f), Math.round(cx + size / 2f), Math.round(cy + size / 2f));
        knobFace.draw(c);
        c.restore();
        // the actions, each in its colour; the lit one filled
        int card = dark ? 0xFF1D1C23 : 0xFFFFFFFF;
        int text = dark ? 0xFFEDECF3 : 0xFF1C1B22;
        for (int i = 0; i < angles.length; i++) {
            float[] p = point(i, radius * (0.35f + 0.65f * shown));
            boolean on = i == hot;
            float r = bubble * (on ? 1.12f : 1f) * (0.6f + 0.4f * shown);
            int col = KnobLook.actionColour(ctx, i);
            paint.setStyle(Paint.Style.FILL);
            paint.setColor(on ? col : card);
            paint.setAlpha(Math.round(255 * shown));
            c.drawCircle(p[0], p[1], r, paint);
            if (!on) {
                paint.setColor(KnobLook.actionSoft(ctx, i));
                c.drawCircle(p[0], p[1], r, paint);
                paint.setStyle(Paint.Style.STROKE);
                paint.setStrokeWidth(KnobLook.dp(ctx, 1));
                paint.setColor(Color.argb(Math.round(shown * 90), Color.red(col), Color.green(col), Color.blue(col)));
                c.drawCircle(p[0], p[1], r, paint);
            }
            int half = Math.round(r * 0.46f);
            icons[i].setTint(on ? Color.WHITE : col);
            icons[i].setAlpha(Math.round(255 * shown));
            icons[i].setBounds(Math.round(p[0]) - half, Math.round(p[1]) - half, Math.round(p[0]) + half, Math.round(p[1]) + half);
            icons[i].draw(c);
            // the title under it: on a dark pill when lit, as the app's
            float ty = p[1] + r + KnobLook.dp(ctx, 15);
            if (on) {
                float w = label.measureText(labels[i]) / 2 + KnobLook.dp(ctx, 7);
                paint.setStyle(Paint.Style.FILL);
                paint.setColor(text);
                c.drawRoundRect(new RectF(p[0] - w, ty - KnobLook.dp(ctx, 12), p[0] + w, ty + KnobLook.dp(ctx, 5)), KnobLook.dp(ctx, 9), KnobLook.dp(ctx, 9), paint);
            }
            label.setColor(on ? card : text);
            label.setAlpha(Math.round(255 * shown));
            c.drawText(labels[i], p[0], ty, label);
        }
    }
}
