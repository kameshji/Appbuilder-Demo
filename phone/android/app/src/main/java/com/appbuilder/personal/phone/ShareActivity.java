package com.appbuilder.personal.phone;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.OpenableColumns;
import android.webkit.CookieManager;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.InputStream;
import java.net.URLEncoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * PA Studio in the phone's share sheet and in the text-selection menu (clipboard v2: docs/plan/pa-clipboard-v2.md).
 * Text, a link, a picture or files come in (ACTION_SEND, ACTION_SEND_MULTIPLE, ACTION_PROCESS_TEXT); a small sheet asks
 * "Keep in PA Studio" or "Send to computer"; the app hands it to the computer over the pinned home connection with
 * this phone's session. Kept: it waits on the Clipboard page to be sorted. Sent: text and pictures also go on the
 * computer's clipboard, files become a download there. Nothing goes anywhere else.
 */
public class ShareActivity extends Activity {
    static final int MAX_FILES = 10;
    static final long KEEP_BYTES = 25L * 1024 * 1024;
    static final long SEND_BYTES = 100L * 1024 * 1024;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    private final Handler ui = new Handler(Looper.getMainLooper());
    private String text;
    private final List<Uri> files = new ArrayList<>();
    private boolean menu;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        Vault vault = Background.vault(this);
        if (!vault.paired()) {
            done(getString(R.string.share_pair_first));
            return;
        }
        if (!take(getIntent())) {
            done(getString(R.string.share_nothing));
            return;
        }
        String what = text != null ? getString(R.string.share_what_text) : files.size() == 1 ? nameOf(files.get(0)) : getString(R.string.share_what_files, files.size());
        new AlertDialog.Builder(this, android.R.style.Theme_DeviceDefault_Light_Dialog_Alert)
            .setTitle(R.string.app_name)
            .setMessage(what)
            .setPositiveButton(R.string.share_send, (d, w) -> send(vault, true))
            .setNeutralButton(R.string.share_keep, (d, w) -> send(vault, false))
            .setNegativeButton(R.string.share_cancel, (d, w) -> finish())
            .setOnCancelListener((d) -> finish())
            .show();
    }

    @Override
    protected void onDestroy() {
        io.shutdown();
        super.onDestroy();
    }

    /** what came in: text, or up to 10 files */
    @SuppressWarnings("deprecation") // the typed getParcelableExtra is Android 13+; this app runs from Android 10
    private boolean take(Intent in) {
        if (in == null) return false;
        String action = in.getAction();
        if (Intent.ACTION_PROCESS_TEXT.equals(action)) {
            CharSequence t = in.getCharSequenceExtra(Intent.EXTRA_PROCESS_TEXT);
            menu = true;
            text = t == null || t.toString().trim().isEmpty() ? null : t.toString();
            return text != null;
        }
        if (Intent.ACTION_SEND.equals(action)) {
            Uri u = (Uri) in.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) files.add(u);
            else {
                CharSequence t = in.getCharSequenceExtra(Intent.EXTRA_TEXT);
                text = t == null || t.toString().trim().isEmpty() ? null : t.toString();
            }
            return text != null || !files.isEmpty();
        }
        if (Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            ArrayList<Uri> list = in.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (list != null) for (Uri u : list) if (u != null && files.size() < MAX_FILES) files.add(u);
            return !files.isEmpty();
        }
        return false;
    }

    private String nameOf(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getString(0);
        } catch (Exception e) {
            // no name: the computer gives one
        }
        String last = u.getLastPathSegment();
        return last == null ? "file" : last;
    }

    private long sizeOf(Uri u) {
        try (Cursor c = getContentResolver().query(u, new String[] { OpenableColumns.SIZE }, null, null, null)) {
            if (c != null && c.moveToFirst() && !c.isNull(0)) return c.getLong(0);
        } catch (Exception e) {
            // unknown
        }
        return -1;
    }

    private void send(Vault vault, boolean toComputer) {
        Toast.makeText(this, R.string.share_working, Toast.LENGTH_SHORT).show();
        String origin = vault.origin();
        String pin = vault.pin();
        io.execute(() -> {
            String said;
            try {
                said = deliver(vault, origin, pin, toComputer);
            } catch (Exception e) {
                said = getString(R.string.share_unreachable);
            }
            String s = said;
            ui.post(() -> done(s));
        });
    }

    /** sends everything; the words to show afterwards */
    private String deliver(Vault vault, String origin, String pin, boolean toComputer) throws Exception {
        String cookie = Session.cookie(origin);
        String via = menu ? "menu" : "share";
        int ok = 0;
        List<String> problems = new ArrayList<>();
        keepOnPhone();
        if (text != null) {
            String body = new JSONObject().put("text", text).put("via", via).put("send", toComputer).toString();
            PinnedClient.Answer r = PinnedClient.post(origin, pin, "/clipboard/text", body, cookie);
            if (r.status == 401) {
                cookie = Session.open(vault, origin, pin);
                r = PinnedClient.post(origin, pin, "/clipboard/text", body, cookie);
            }
            if (r.status == 200) ok++;
            else problems.add(said(r));
        }
        long limit = toComputer ? SEND_BYTES : KEEP_BYTES;
        for (Uri u : files) {
            String name = nameOf(u);
            long size = sizeOf(u);
            if (size > limit) {
                problems.add(getString(R.string.share_too_big, name, limit / 1024 / 1024));
                continue;
            }
            byte[] small = size < 0 ? PhoneClip.readAll(this, u, (int) Math.min(limit, Integer.MAX_VALUE - 16)) : null;
            if (size < 0 && small == null) {
                problems.add(getString(R.string.share_too_big, name, limit / 1024 / 1024));
                continue;
            }
            String path = "/clipboard/file?name=" + URLEncoder.encode(name, StandardCharsets.UTF_8.name()) + "&via=" + via + (toComputer ? "&send=1" : "");
            PinnedClient.Answer r = upload(u, small, size, origin, pin, path, cookie);
            if (r.status == 401) {
                cookie = Session.open(vault, origin, pin);
                r = upload(u, small, size, origin, pin, path, cookie);
            }
            if (r.status == 200) ok++;
            else problems.add(name + ": " + said(r));
        }
        if (!problems.isEmpty()) return problems.get(0);
        return getString(toComputer ? R.string.share_sent : R.string.share_kept, ok);
    }

    /** the phone's own history of 50 (PhoneHistory): shared text, and shared pictures of up to 10 MB */
    private void keepOnPhone() {
        try {
            if (text != null) PhoneHistory.add(this, new JSONObject().put("kind", "text").put("text", text).put("at", System.currentTimeMillis()));
            for (Uri u : files) {
                String mime = getContentResolver().getType(u);
                if (mime == null || ClipProvider.extensionOf(mime) == null) continue;
                long size = sizeOf(u);
                if (size > PhoneClip.MAX_IMAGE) continue;
                byte[] b = PhoneClip.readAll(this, u, PhoneClip.MAX_IMAGE);
                if (b != null) PhoneHistory.add(this, new JSONObject().put("kind", "image").put("mime", mime).put("at", System.currentTimeMillis()).put("base64", android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP)));
            }
        } catch (Exception e) {
            // not kept on the phone; it still goes to the computer
        }
    }

    private PinnedClient.Answer upload(Uri u, byte[] small, long size, String origin, String pin, String path, String cookie) throws Exception {
        if (small != null) return PinnedClient.postStream(origin, pin, path, new java.io.ByteArrayInputStream(small), small.length, cookie);
        InputStream in = getContentResolver().openInputStream(u);
        if (in == null) throw new IllegalStateException("unreadable");
        return PinnedClient.postStream(origin, pin, path, in, size, cookie);
    }

    private String said(PinnedClient.Answer r) {
        try {
            String m = new JSONObject(r.body).getJSONObject("error").optString("message", "");
            if (!m.isEmpty()) return m;
        } catch (Exception e) {
            // no message
        }
        return getString(R.string.share_unreachable);
    }

    private void done(String message) {
        Toast.makeText(this, message, Toast.LENGTH_LONG).show();
        finish();
    }

    /** this phone's session with the computer: the web view's cookie, or a new session (handed to the web view too) */
    static final class Session {
        static String cookie(String origin) {
            String all = CookieManager.getInstance().getCookie(origin);
            if (all == null) return "";
            for (String part : all.split(";")) {
                String p = part.trim();
                if (p.startsWith("ab_session=")) return p;
            }
            return "";
        }

        static String open(Vault vault, String origin, String pin) throws Exception {
            PinnedClient.Answer r = PinnedClient.post(origin, pin, "/devices/session", new JSONObject().put("deviceId", vault.deviceId()).put("token", vault.token()).toString());
            if (r.status != 200 || r.sessionCookie.isEmpty()) throw new IllegalStateException("no session");
            CookieManager cookies = CookieManager.getInstance();
            cookies.setCookie(origin, r.sessionCookie + "; Path=/; Secure; HttpOnly; SameSite=Strict");
            cookies.flush();
            return r.sessionCookie;
        }
    }
}
