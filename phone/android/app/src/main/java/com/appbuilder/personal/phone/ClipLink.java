package com.appbuilder.personal.phone;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The clipboard link with the paired computer while PA Studio is closed (docs/plan/pa-clipboard-v2.md, "In the
 * background"), the way the computer's own phone link works as far as Android allows:
 *  - computer to phone, at once: ClipLinkService keeps one request open at the computer (GET /clipboard/latest with
 *    wait=90: the computer answers the moment something is copied there) and puts the copy on this phone's clipboard.
 *    Android lets an app WRITE the clipboard from the background; one waiting request a minute and a half is all the
 *    traffic while nothing is copied;
 *  - phone to computer: Android 10+ lets only the app in front READ the clipboard, so the person sends it with one
 *    tap (the "Send clipboard" tile in Quick Settings, the button on the link's notification, the share sheet, the
 *    text-selection menu): ClipSendActivity comes to the front for a moment, reads, sends and goes.
 * Only text and images up to 10 MB; nothing marked private or sensitive. Only to the paired computer over its pinned
 * connection.
 */
final class ClipLink {
    static final String CHANNEL = "clip-link";
    static final int NOTIFICATION = 3;
    static final int WAIT_S = 90;
    private static final String PREFS = "cliplink";
    static final String LOG = "PAStudioClip";
    /** the sends of the tile and the notification: one at a time, after the screen that read the clip has gone */
    private static final ExecutorService sends = Executors.newSingleThreadExecutor();

    private ClipLink() {
    }

    static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** the switch "Keep the clipboard in step when PA Studio is closed" */
    static boolean switchOn(Context c) {
        return prefs(c).getBoolean("on", false);
    }

    static void setSwitch(Context c, boolean on) {
        prefs(c).edit().putBoolean("on", on).apply();
        if (on) start(c);
        else c.stopService(new Intent(c, ClipLinkService.class));
    }

    /** starts the link when the switch is on and this phone is paired; Android may refuse it from the background */
    static void start(Context c) {
        if (!switchOn(c) || !Background.vault(c).paired()) return;
        try {
            c.startForegroundService(new Intent(c, ClipLinkService.class));
        } catch (Exception e) {
            // not allowed now (in the background): it starts at the next open of the app or the next restart
        }
    }

    /* ------------------------------------------------------------------ computer to phone */

    /** what one answer of /clipboard/latest asks of the link: the clip to put on the clipboard (or null), and the new mark */
    static final class Step {
        final JSONObject clip;
        final String after;
        Step(JSONObject clip, String after) {
            this.clip = clip;
            this.after = after;
        }
    }

    /**
     * The first answer only marks where the computer is (what was copied before the link started is not pushed onto
     * the clipboard); later, a copy of the computer's, newer than the mark, is taken. Only text and images.
     */
    static Step next(JSONObject latest, String after) {
        JSONObject clip = latest.optJSONObject("clip");
        JSONObject newest = latest.optJSONObject("newest");
        if (after == null || after.isEmpty()) {
            String mark = newest != null ? newest.optString("syncOn", "") : "";
            return new Step(null, mark.isEmpty() ? java.time.Instant.now().toString() : mark);
        }
        if (clip == null) return new Step(null, after);
        String at = clip.optString("syncOn", "");
        String kind = clip.optString("kind", "");
        boolean takes = "pc".equals(clip.optString("source")) && !clip.optBoolean("private", false) && ("text".equals(kind) || "image".equals(kind));
        return new Step(takes ? clip : null, at.isEmpty() ? after : at);
    }

    /** the wait before asking again after a failure: 5 s, doubling, at most 5 minutes */
    static long backoffMs(int failures) {
        if (failures <= 0) return 0;
        long ms = 5000L << Math.min(failures - 1, 6);
        return Math.min(ms, 300_000L);
    }

    /** one round: waits at the computer, applies what came; returns normally (also when nothing came); throws on failure */
    static void round(Context c, Vault vault) throws Exception {
        String origin = vault.origin();
        String pin = vault.pin();
        String after = prefs(c).getString("after", "");
        String path = "/clipboard/latest?wait=" + (after.isEmpty() ? 0 : WAIT_S) + (after.isEmpty() ? "" : "&after=" + URLEncoder.encode(after, StandardCharsets.UTF_8.name()));
        String cookie = ShareActivity.Session.cookie(origin);
        PinnedClient.Answer r = PinnedClient.get(origin, pin, path, cookie, (WAIT_S + 20) * 1000);
        if (r.status == 401) {
            cookie = ShareActivity.Session.open(vault, origin, pin);
            r = PinnedClient.get(origin, pin, path, cookie, (WAIT_S + 20) * 1000);
        }
        if (r.status != 200) throw new IllegalStateException("status " + r.status);
        Step s = next(new JSONObject(r.body), after);
        if (s.clip != null) put(c, origin, pin, cookie, s.clip);
        prefs(c).edit().putString("after", s.after).apply();
    }

    private static void put(Context c, String origin, String pin, String cookie, JSONObject clip) throws Exception {
        if ("text".equals(clip.optString("kind"))) {
            JSONObject t = new JSONObject().put("kind", "text").put("text", clip.optString("text", ""));
            if (!clip.isNull("html") && !clip.optString("html", "").isEmpty()) t.put("html", clip.optString("html"));
            boolean ok = PhoneClip.write(c, t.toString());
            android.util.Log.i(LOG, "text from the computer " + (ok ? "on the clipboard" : "not written"));
            return;
        }
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        int status = PinnedClient.download(origin, pin, "/clipboard/" + clip.optString("id") + "/data", cookie, out, PhoneClip.MAX_IMAGE);
        if (status != 200) throw new IllegalStateException("image status " + status);
        boolean ok = PhoneClip.write(c, new JSONObject().put("kind", "image").put("mime", clip.optString("mime"))
            .put("base64", Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)).toString());
        android.util.Log.i(LOG, "image from the computer " + (ok ? "on the clipboard" : "not written"));
    }

    /* ------------------------------------------------------------------ phone to computer */

    /** sends what is on the clipboard (read by a screen in front, as JSON from PhoneClip.read) as a copy of this phone */
    static void send(Context c, String json) {
        Context app = c.getApplicationContext();
        Handler ui = new Handler(Looper.getMainLooper());
        sends.execute(() -> {
            int said;
            try {
                said = sendNow(app, json);
            } catch (Exception e) {
                said = R.string.share_unreachable;
            }
            int s = said;
            ui.post(() -> Toast.makeText(app, s, Toast.LENGTH_SHORT).show());
        });
    }

    private static int sendNow(Context c, String json) throws Exception {
        Vault vault = Background.vault(c);
        if (!vault.paired()) return R.string.share_pair_first;
        JSONObject o = new JSONObject(json);
        String origin = vault.origin();
        String pin = vault.pin();
        String cookie = ShareActivity.Session.cookie(origin);
        String copiedAt = java.time.Instant.ofEpochMilli(o.optLong("at", System.currentTimeMillis())).toString();
        PinnedClient.Answer r = null;
        for (int attempt = 0; attempt < 2; attempt++) {
            if (attempt == 1) {
                if (r.status != 401) break;
                cookie = ShareActivity.Session.open(vault, origin, pin);
            }
            if ("text".equals(o.optString("kind"))) {
                JSONObject b = new JSONObject().put("text", o.optString("text")).put("via", "copy").put("copiedAt", copiedAt);
                if (!o.isNull("html") && !o.optString("html", "").isEmpty()) b.put("html", o.optString("html"));
                String body = b.toString();
                r = PinnedClient.post(origin, pin, "/clipboard/text", body, cookie);
            } else {
                byte[] bytes = Base64.decode(o.optString("base64", ""), Base64.DEFAULT);
                String ext = ClipProvider.extensionOf(o.optString("mime"));
                String path = "/clipboard/file?name=" + URLEncoder.encode("Copied picture." + (ext == null ? "png" : ext), StandardCharsets.UTF_8.name()) + "&via=copy&copiedAt=" + URLEncoder.encode(copiedAt, StandardCharsets.UTF_8.name());
                r = PinnedClient.postStream(origin, pin, path, new java.io.ByteArrayInputStream(bytes), bytes.length, cookie);
            }
        }
        if (r != null && r.status == 200) {
            // the phone's own history: this copy is marked as on the computer (the knob does not offer it again)
            byte[] content = "text".equals(o.optString("kind")) ? o.optString("text").getBytes(StandardCharsets.UTF_8) : Base64.decode(o.optString("base64", ""), Base64.DEFAULT);
            PhoneHistory.markSent(c, PhoneHistory.idOf(o.optString("kind"), content));
            // what the computer has now is this phone's own copy: not put back on this clipboard
            JSONObject added = new JSONObject(r.body);
            if (!added.isNull("syncOn")) prefs(c).edit().putString("after", added.optString("syncOn")).apply();
            return R.string.clip_sent;
        }
        return R.string.share_unreachable;
    }
}
