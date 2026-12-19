package com.appbuilder.personal.phone;

import android.content.ClipData;
import android.content.ClipDescription;
import android.content.ClipboardManager;
import android.content.Context;
import android.net.Uri;
import android.os.PersistableBundle;
import android.os.SystemClock;
import android.util.Base64;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

/**
 * Android's clipboard for the pages (clipboard v2: docs/plan/pa-clipboard-v2.md; src/phone/app-bridge.ts
 * phoneClipboard). Android 10 and later let only the app in front read it, so the page asks when the app comes to the
 * front. Reading the clip's description shows no "pasted" notice; reading the clip itself does (Android 12+), so the
 * page reads it only when the description says it is new.
 */
final class PhoneClip {
    /** an image that goes to or comes from the computer's clipboard */
    static final int MAX_IMAGE = 10 * 1024 * 1024;
    static final int MAX_TEXT = 1024 * 1024;
    private static final String SENSITIVE = "android.content.extra.IS_SENSITIVE";

    private PhoneClip() {}

    private static ClipboardManager manager(Context c) {
        return (ClipboardManager) c.getSystemService(Context.CLIPBOARD_SERVICE);
    }

    /** a number that changes with each new copy (Android's time of the clip, since the phone started); 0 for none */
    static long stamp(Context c) {
        try {
            ClipboardManager cm = manager(c);
            if (cm == null || !cm.hasPrimaryClip()) return 0;
            ClipDescription d = cm.getPrimaryClipDescription();
            return d == null ? 0 : Math.max(0, d.getTimestamp());
        } catch (Exception e) {
            return 0;
        }
    }

    /**
     * The clip's time as a date (ms since 1970). Android documents the clip's timestamp as time since boot, but some
     * phones (the Nord 4 on Android 16) give the date itself: a value past 2001 cannot be time since boot.
     * Never later than now; 0 or less: now.
     */
    static long clockTime(long stamp, long now, long sinceBoot) {
        if (stamp <= 0) return now;
        long at = stamp >= 1_000_000_000_000L ? stamp : now - (sinceBoot - stamp);
        return Math.min(at, now);
    }

    /** the clip as JSON for the page: {kind:'text', text} or {kind:'image', mime, base64}, with at and sensitive; "" for none */
    static String read(Context c) {
        try {
            ClipboardManager cm = manager(c);
            ClipData clip = cm == null ? null : cm.getPrimaryClip();
            if (clip == null || clip.getItemCount() == 0) return "";
            ClipDescription d = clip.getDescription();
            PersistableBundle extras = d.getExtras();
            boolean sensitive = extras != null && extras.getBoolean(SENSITIVE, false);
            // the clip's time on the clock the page and the computer use
            long at = clockTime(d.getTimestamp(), System.currentTimeMillis(), SystemClock.elapsedRealtime());
            ClipData.Item item = clip.getItemAt(0);
            JSONObject o = new JSONObject().put("at", at).put("sensitive", sensitive);
            Uri uri = item.getUri();
            if (uri != null && d.hasMimeType("image/*")) {
                String mime = c.getContentResolver().getType(uri);
                if (mime == null || !mime.matches("image/(png|jpeg|gif|webp)")) return "";
                byte[] bytes = readAll(c, uri, MAX_IMAGE);
                if (bytes == null) return "";
                o.put("kind", "image").put("mime", mime).put("base64", Base64.encodeToString(bytes, Base64.NO_WRAP));
                if (!sensitive) PhoneHistory.add(c, o);
                return o.toString();
            }
            CharSequence text = item.getText();
            if (text == null && item.getHtmlText() != null) text = item.coerceToText(c);
            if (text == null || text.toString().trim().isEmpty() || text.length() > MAX_TEXT) return "";
            o.put("kind", "text").put("text", text.toString());
            // rich text (from a browser, mail, a document): its HTML goes with it, so it keeps its formatting
            String html = d.hasMimeType(ClipDescription.MIMETYPE_TEXT_HTML) ? item.getHtmlText() : null;
            if (html != null && !html.trim().isEmpty() && html.length() <= MAX_TEXT) o.put("html", html);
            // the phone's own history of 50 (PhoneHistory): every copy read here, with no computer needed
            if (!sensitive) PhoneHistory.add(c, o);
            return o.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** the same copy written twice within this time (the page in front and the background link both took it) is written once */
    private static final long SAME_WRITE_MS = 120_000;
    private static String lastWrite = "";
    private static long lastWriteAt;

    /** what is on the clipboard now is what this app put there (it came from the computer: nothing to send back) */
    static boolean ours(Context c) {
        long s = stamp(c);
        return s != 0 && s == c.getSharedPreferences("phoneclip", Context.MODE_PRIVATE).getLong("ours", -1);
    }

    private static synchronized boolean again(String key) {
        long now = SystemClock.elapsedRealtime();
        if (key.equals(lastWrite) && now - lastWriteAt < SAME_WRITE_MS) return true;
        lastWrite = key;
        lastWriteAt = now;
        return false;
    }

    private static void wrote(Context c) {
        c.getSharedPreferences("phoneclip", Context.MODE_PRIVATE).edit().putLong("ours", stamp(c)).apply();
    }

    /** puts text or an image (base64) on the clipboard; false when it could not */
    static boolean write(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            ClipboardManager cm = manager(c);
            if (cm == null) return false;
            if ("text".equals(o.optString("kind"))) {
                String text = o.optString("text", "");
                if (text.isEmpty() || text.length() > MAX_TEXT) return false;
                if (again("text:" + text.hashCode() + ":" + text.length())) return true;
                String html = o.isNull("html") ? "" : o.optString("html", "");
                // rich text: written as HTML and text, so an app that takes formatting keeps it
                if (!html.isEmpty() && html.length() <= MAX_TEXT) cm.setPrimaryClip(ClipData.newHtmlText("PA Studio", text, html));
                else cm.setPrimaryClip(ClipData.newPlainText("PA Studio", text));
                wrote(c);
                return true;
            }
            if ("image".equals(o.optString("kind"))) {
                String mime = o.optString("mime", "");
                String ext = ClipProvider.extensionOf(mime);
                if (ext == null) return false;
                byte[] bytes = Base64.decode(o.optString("base64", ""), Base64.DEFAULT);
                if (bytes.length == 0 || bytes.length > MAX_IMAGE) return false;
                if (again("image:" + java.util.Arrays.hashCode(bytes) + ":" + bytes.length)) return true;
                File file = ClipProvider.newFile(c, ext);
                try (FileOutputStream out = new FileOutputStream(file)) {
                    out.write(bytes);
                }
                // other apps read it through this app's provider; the clipboard grants them that when they paste
                cm.setPrimaryClip(ClipData.newUri(c.getContentResolver(), "PA Studio", ClipProvider.uriOf(c, file)));
                wrote(c);
                return true;
            }
            return false;
        } catch (Exception e) {
            return false;
        }
    }

    /** the bytes behind a content address, or null when there are more than max */
    static byte[] readAll(Context c, Uri uri, int max) throws Exception {
        try (InputStream in = c.getContentResolver().openInputStream(uri)) {
            if (in == null) return null;
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > max) return null;
            }
            return out.toByteArray();
        }
    }
}
