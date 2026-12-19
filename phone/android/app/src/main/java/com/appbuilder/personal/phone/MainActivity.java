package com.appbuilder.personal.phone;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.speech.RecognizerIntent;
import android.text.InputType;
import android.view.HapticFeedbackConstants;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebStorage;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.EditText;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;

import com.google.mlkit.vision.barcode.common.Barcode;
import com.google.mlkit.vision.codescanner.GmsBarcodeScannerOptions;
import com.google.mlkit.vision.codescanner.GmsBarcodeScanning;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Appbuilder Personal on the phone (package P7b). Two things: pair this phone with the computer, then show the
 * computer's own pages. What the phone may do there is decided by the computer: use (apps, tasks, notes, clipboard,
 * assistant), never build.
 *
 *  1. Pairing: the person scans the QR code on the computer's Phone page (address, certificate and code; the app pins
 *     that certificate at once), or types the address and the 8-digit code. Typed, the app reads the
 *     certificate of that address and shows its fingerprint; the person compares it with the computer's screen. From
 *     then on only that certificate is accepted (the pin). The computer asks its person to confirm; the app then
 *     collects the device token, once, and keeps it in the phone's keystore (Vault).
 *  2. Use: the app opens a session with the token (the web pages never see it), hands the session cookie to the web
 *     view and loads the computer's pages. The web view accepts the pinned certificate and no other, shows only
 *     pages of the computer, and hands other links to the phone's browser.
 *  3. Without the computer: while connected the app keeps a copy of the page and the key of what the pages keep on
 *     the phone (both from the pinned connection; the key in the keystore). When the computer cannot be reached at
 *     the start, and it was reached within the last 14 days, the app shows its own copy of the page with that key:
 *     apps that work offline open and take entries. When the computer answers again the app opens its session and the
 *     entries are sent. Nothing is fetched from anywhere else.
 */
public class MainActivity extends Activity {
    private static final int POLL_MS = 2000;
    private static final long WAIT_FOR_COMPUTER_MS = 5 * 60_000L;
    private static final int FILES = 7;
    /** Android's own question for the camera, the microphone and the location (asked only when a page needs one) */
    private static final int DEVICE_PERMISSIONS = 8;
    private static final int SPEECH = 9;
    private static final int NOTIFY = 10;
    private static final int CLIP_NOTIFY = 11;
    /** a conversation to open, from a tap on its notification (Background.tell); opened once the page is there */
    private String pendingOpen;
    /** where a widget or a pinned app icon asked to open (Widgets.OPEN) */
    private String pendingRoute;
    /** a quick action tapped on the Striker knob (KnobService), run once the page is ready */
    private String pendingAction;
    private boolean pageReady;
    /** the pages that asked to listen (screen number); the words go back only to them */
    private int speechFor = -1;

    private final ExecutorService io = Executors.newSingleThreadExecutor();
    /** requests to the cloud gateway: on their own thread, so a slow internet never holds up the computer at home */
    private final ExecutorService cloudIo = Executors.newSingleThreadExecutor();
    private Cloud cloud;
    /** the community away from home: the same gateway, device and key as the cloud (Community) */
    private Community community;
    /** the update notice (AppUpdate, D91) */
    private AppUpdate updates;
    private final Handler ui = new Handler(Looper.getMainLooper());
    private Vault vault;
    private WebView web;
    private ValueCallback<Uri[]> fileAnswer;
    /** the computer's door the pages come from: only its pages get the camera, the microphone or the location */
    private String webOrigin = "";
    private PermissionRequest pendingMedia;
    private String[] pendingMediaResources;
    private GeolocationPermissions.Callback pendingGeo;
    private String pendingGeoOrigin;
    /** counts screens: an answer that arrives for a screen the person has left is dropped */
    private int screen;

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        // one cloud and one community for the whole app: the background service uses the same (Background)
        vault = Background.vault(this);
        cloud = Background.cloud(this);
        community = Background.community(this);
        Background.channels(this);
        takeOpen(getIntent());
        if (BuildConfig.DEBUG) WebView.setWebContentsDebuggingEnabled(true);
        if (vault.paired()) connect();
        else showSetup("");
        updates = new AppUpdate(this);
        updates.maybeCheck(BuildConfig.DEBUG && getIntent().getBooleanExtra("checkUpdates", false));
    }

    @Override
    protected void onResume() {
        super.onResume();
        // in front: the page shows what is new (no notifications meanwhile). The screen holds the doorbell only once
        // the page asks the community through this app (away from home); at home the computer's doorbell serves it
        Background.visible = true;
        Background.clearMessages(this);
        Background.startService(this);
        Background.schedule(this);
        // the clipboard link (its own switch): started again if Android stopped it
        ClipLink.start(this);
        // the Striker knob over other apps: hidden while PA Studio is in front (it has its own), started if switched on
        Knob.start(this);
        KnobService.appInFront(true);
        knobChanged();
    }

    /** Android lets the app read its clipboard once it has the focus: the page is told (ClipboardSync reads it then) */
    @Override
    public void onWindowFocusChanged(boolean focus) {
        super.onWindowFocusChanged(focus);
        if (focus && web != null && pageReady) web.evaluateJavascript("window.dispatchEvent(new Event('appbuilder-clipboard'))", null);
    }

    @Override
    protected void onPause() {
        // the home-screen widgets show what changed while the app was open
        Widgets.refresh(this);
        Background.visible = false;
        Background.screen(this, false);
        KnobService.appInFront(false);
        super.onPause();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        takeOpen(intent);
        openPending();
    }

    /** a tap on a message notification: that conversation is opened in the Community page */
    private void takeOpen(Intent in) {
        String id = in == null ? null : in.getStringExtra(Background.EXTRA_CONVERSATION);
        if (id != null && id.matches("cnv_[0-9a-f]{24}")) pendingOpen = id;
        // a home-screen widget or a pinned app icon (Widgets): a page, an app or a quick action
        String to = in == null ? null : in.getStringExtra(Widgets.EXTRA_OPEN);
        if (Widgets.allowed(to)) pendingRoute = to;
        String action = in == null ? null : in.getStringExtra(Knob.EXTRA_ACTION);
        if (Knob.isAction(action)) pendingAction = action;
    }

    private void openPending() {
        if (web == null || !pageReady) return;
        if (pendingRoute != null) {
            String to = pendingRoute;
            pendingRoute = null;
            // checked against Widgets.OPEN (letters, digits, - and _ only): a value, never code. The page takes it
            // when it is ready (Shell.tsx: window.__paOpen and the appbuilder-open event)
            web.evaluateJavascript("window.__paOpen='" + to + "';window.dispatchEvent(new Event('appbuilder-open'))", null);
        }
        if (pendingAction != null) {
            // one of the fixed ids (Knob.ACTIONS): a value, never code
            String a = pendingAction;
            pendingAction = null;
            web.evaluateJavascript("window.dispatchEvent(new CustomEvent('appbuilder-quick-action',{detail:'" + a + "'}))", null);
        }
        if (pendingOpen == null) return;
        String id = pendingOpen;
        pendingOpen = null;
        // the id was checked above (letters and digits only): a value, never code
        web.evaluateJavascript("location.hash='#u-community?open=" + id + "'", null);
    }

    /** the Striker knob's switch or permission changed: the page reads it again */
    private void knobChanged() {
        if (web != null && pageReady) web.evaluateJavascript("window.dispatchEvent(new Event('appbuilder-knob'))", null);
    }

    /** the clipboard link changed (or its notification permission was answered): the page reads it again */
    private void clipLinkChanged() {
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('appbuilder-cliplink'))", null);
    }

    /** "New messages when the app is closed" changed: the page reads the switch again */
    private void backgroundChanged() {
        if (web != null) web.evaluateJavascript("window.dispatchEvent(new Event('appbuilder-background'))", null);
    }

    private void switchOn() {
        Background.setSwitch(this, true);
        backgroundChanged();
        if (Background.autostartHintDue(this)) {
            new android.app.AlertDialog.Builder(this).setTitle(R.string.autostart_title).setMessage(R.string.autostart_text).setPositiveButton(R.string.ok, null).show();
        }
    }

    @Override
    protected void onDestroy() {
        io.shutdownNow();
        cloudIo.shutdownNow();
        if (updates != null) updates.stop();
        if (web != null) web.destroy();
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        if (web != null && web.getParent() != null && web.canGoBack()) web.goBack();
        else super.onBackPressed();
    }

    /**
     * The pairing is over: the token and its key go (Vault), and so does everything the computer's pages kept on this
     * phone: entries that waited to be sent, rows kept for offline use, drafts, cookies, the page cache.
     */
    private void forgetEverything() {
        vault.clear();
        Background.setSwitch(this, false);
        try {
            keptPage().delete();
            WebStorage.getInstance().deleteAllData();
            CookieManager.getInstance().removeAllCookies(null);
            CookieManager.getInstance().flush();
            // the web view itself belongs to the main thread (this may be called from the network thread)
            ui.post(() -> {
                if (web != null) {
                    web.clearCache(true);
                    web.clearHistory();
                }
            });
        } catch (Exception e) {
            // the token is gone in any case
        }
    }

    /** the app's own copy of the computer's page (app-private storage; removed with the pairing) */
    private File keptPage() {
        return new File(getFilesDir(), "page.html");
    }

    /* ------------------------------------------------------------------ small screens made in code */

    private LinearLayout page(String title) {
        screen++;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        box.setPadding(pad, dp(48), pad, pad);
        TextView h = new TextView(this);
        h.setText(title);
        h.setTextSize(22);
        h.setPadding(0, 0, 0, dp(12));
        box.addView(h);
        ScrollView scroll = new ScrollView(this);
        scroll.setFillViewport(true);
        scroll.addView(box);
        setContentView(scroll);
        return box;
    }
    private int dp(int v) { return Math.round(v * getResources().getDisplayMetrics().density); }
    private TextView text(LinearLayout box, String s) {
        TextView t = new TextView(this);
        t.setText(s);
        t.setTextSize(15);
        t.setPadding(0, dp(6), 0, dp(6));
        box.addView(t);
        return t;
    }
    private EditText field(LinearLayout box, String label, String value, int type) {
        EditText e = new EditText(this);
        e.setHint(label);
        e.setContentDescription(label);
        e.setText(value);
        e.setInputType(type);
        e.setSingleLine(true);
        box.addView(e, new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT));
        return e;
    }
    private Button button(LinearLayout box, String label, View.OnClickListener on) {
        Button b = new Button(this);
        b.setText(label);
        b.setAllCaps(false);
        b.setOnClickListener(on);
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, ViewGroup.LayoutParams.WRAP_CONTENT);
        p.topMargin = dp(10);
        box.addView(b, p);
        return b;
    }
    private void message(String title, String body, String action, Runnable then) {
        LinearLayout box = page(title);
        text(box, body).setContentDescription("message");
        if (action != null) button(box, action, (v) -> then.run());
    }

    /* ------------------------------------------------------------------ 1. pairing */

    private void showSetup(String problem) {
        LinearLayout box = page(getString(R.string.connect_title));
        text(box, getString(R.string.connect_intro));
        // a debug build can be started with the fields filled in (the emulator check); a release build ignores this
        Intent in = getIntent();
        String a = BuildConfig.DEBUG && in.getStringExtra("address") != null ? in.getStringExtra("address") : "";
        String c = BuildConfig.DEBUG && in.getStringExtra("code") != null ? in.getStringExtra("code") : "";
        String n = BuildConfig.DEBUG && in.getStringExtra("name") != null ? in.getStringExtra("name") : getString(R.string.default_name);
        EditText name = field(box, getString(R.string.field_name), n, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_CAP_WORDS);
        TextView note = text(box, problem);
        note.setContentDescription("problem");
        note.setTextColor(0xFFB3261E);
        // the easy way: the QR code on the computer's screen carries the address, the certificate and the code
        Button scan = button(box, getString(R.string.scan), (v) -> scan(name, note));
        scan.setTextSize(18);
        scan.setContentDescription("scan");
        TextView or = text(box, getString(R.string.or_type));
        or.setPadding(0, dp(22), 0, dp(4));
        EditText address = field(box, getString(R.string.field_address), a, InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_VARIATION_URI);
        EditText code = field(box, getString(R.string.field_code), c, InputType.TYPE_CLASS_NUMBER);
        button(box, getString(R.string.connect), (v) -> {
            try {
                String origin = Door.origin(address.getText().toString());
                String digits = Door.code(code.getText().toString());
                String phone = Door.name(name.getText().toString());
                probe(origin, digits, phone);
            } catch (Door.Problem p) {
                note.setText(p.getMessage());
            }
        });
        text(box, getString(R.string.use_only));
    }

    /** Google's scanner (Play services) in its own screen; the app receives only the text of the QR code */
    private void scan(EditText name, TextView note) {
        String phone;
        try {
            phone = Door.name(name.getText().toString());
        } catch (Door.Problem p) {
            note.setText(p.getMessage());
            return;
        }
        // a debug build can be handed what the scanner would read (the emulator check has no camera to point)
        String given = BuildConfig.DEBUG ? getIntent().getStringExtra("qr") : null;
        if (given != null) {
            scanned(given, phone, note);
            return;
        }
        int at = screen;
        try {
            GmsBarcodeScannerOptions options = new GmsBarcodeScannerOptions.Builder()
                    .setBarcodeFormats(Barcode.FORMAT_QR_CODE)
                    .enableAutoZoom()
                    .build();
            GmsBarcodeScanning.getClient(this, options).startScan()
                    .addOnSuccessListener((barcode) -> { if (at == screen) scanned(barcode.getRawValue(), phone, note); })
                    .addOnFailureListener((e) -> { if (at == screen) note.setText(getString(R.string.scan_unavailable)); });
        } catch (Throwable e) {
            note.setText(getString(R.string.scan_unavailable));
        }
    }

    /** the QR code from the computer's screen names its certificate, so the app pins it at once: no comparing by eye */
    private void scanned(String text, String phone, TextView note) {
        try {
            Door.Scan s = Door.fromQr(text);
            pair(s.origin, s.fingerprint, s.code, phone);
        } catch (Door.Problem p) {
            note.setText(p.getMessage());
        }
    }

    /** reads the certificate of the address and asks the person to compare it with the computer's screen */
    private void probe(String origin, String code, String name) {
        message(getString(R.string.connect_title), getString(R.string.reaching), null, null);
        int at = screen;
        io.execute(() -> {
            try {
                String fp = PinnedClient.probe(origin);
                ui.post(() -> { if (at == screen) compare(origin, fp, code, name); });
            } catch (Exception e) {
                ui.post(() -> { if (at == screen) showSetup(getString(R.string.unreachable)); });
            }
        });
    }

    private void compare(String origin, String fp, String code, String name) {
        LinearLayout box = page(getString(R.string.compare_title));
        text(box, getString(R.string.compare_intro));
        TextView shown = text(box, Door.shortFingerprint(fp));
        shown.setContentDescription("fingerprint");
        shown.setTextSize(26);
        shown.setTypeface(android.graphics.Typeface.MONOSPACE);
        text(box, getString(R.string.compare_warning));
        button(box, getString(R.string.compare_same), (v) -> pair(origin, fp, code, name));
        button(box, getString(R.string.compare_different), (v) -> showSetup(getString(R.string.compare_refused)));
    }

    private void pair(String origin, String pin, String code, String name) {
        message(getString(R.string.connect_title), getString(R.string.reaching), null, null);
        int at = screen;
        io.execute(() -> {
            try {
                PinnedClient.Answer r = PinnedClient.post(origin, pin, "/devices/pair", new JSONObject().put("code", code).put("name", name).toString());
                if (r.status != 200) {
                    String said = saidBy(r, getString(R.string.pair_failed));
                    ui.post(() -> { if (at == screen) showSetup(said); });
                    return;
                }
                JSONObject o = new JSONObject(r.body);
                String pairingId = o.getString("pairingId");
                String secret = o.getString("secret");
                ui.post(() -> { if (at == screen) waitForComputer(origin, pin, pairingId, secret, o.optString("name", name)); });
            } catch (Exception e) {
                ui.post(() -> { if (at == screen) showSetup(getString(R.string.unreachable)); });
            }
        });
    }

    private void waitForComputer(String origin, String pin, String pairingId, String secret, String name) {
        message(getString(R.string.waiting_title), getString(R.string.waiting_body, name), getString(R.string.cancel), () -> showSetup(""));
        int at = screen;
        long until = System.currentTimeMillis() + WAIT_FOR_COMPUTER_MS;
        Runnable[] ask = new Runnable[1];
        ask[0] = () -> io.execute(() -> {
            if (at != screen) return;
            try {
                PinnedClient.Answer r = PinnedClient.post(origin, pin, "/devices/claim", new JSONObject().put("pairingId", pairingId).put("secret", secret).toString());
                if (r.status != 200) {
                    String said = saidBy(r, getString(R.string.pair_failed));
                    ui.post(() -> { if (at == screen) showSetup(said); });
                    return;
                }
                JSONObject o = new JSONObject(r.body);
                if ("paired".equals(o.optString("status"))) {
                    vault.save(origin, pin, o.getString("deviceId"), o.optString("name", name), o.getString("token"));
                    ui.post(() -> { if (at == screen) connect(); });
                    return;
                }
                if (System.currentTimeMillis() > until) ui.post(() -> { if (at == screen) showSetup(getString(R.string.waited_too_long)); });
                else ui.postDelayed(ask[0], POLL_MS);
            } catch (Exception e) {
                // the computer did not answer this time: ask again until the time is over
                if (System.currentTimeMillis() > until) ui.post(() -> { if (at == screen) showSetup(getString(R.string.unreachable)); });
                else ui.postDelayed(ask[0], POLL_MS);
            }
        });
        ui.postDelayed(ask[0], 800);
    }

    /** the sentence the computer answered with, or the fallback */
    private static String saidBy(PinnedClient.Answer r, String fallback) {
        try {
            String m = new JSONObject(r.body).getJSONObject("error").optString("message", "");
            return m.isEmpty() ? fallback : m;
        } catch (Exception e) {
            return fallback;
        }
    }

    /* ------------------------------------------------------------------ 2. use */

    /** opens this phone's session with its token and shows the computer's pages */
    private void connect() {
        message(getString(R.string.app_name), getString(R.string.reaching), null, null);
        int at = screen;
        String origin = vault.origin();
        String pin = vault.pin();
        io.execute(() -> {
            try {
                String token = vault.token();
                if (token.isEmpty()) {
                    forgetEverything();
                    ui.post(() -> { if (at == screen) showSetup(getString(R.string.pair_again)); });
                    return;
                }
                PinnedClient.Answer r = PinnedClient.post(origin, pin, "/devices/session", new JSONObject().put("deviceId", vault.deviceId()).put("token", token).toString());
                if (r.status == 401) {
                    // removed on the computer: nothing of this pairing stays here
                    forgetEverything();
                    ui.post(() -> { if (at == screen) showSetup(getString(R.string.pair_again)); });
                    return;
                }
                if (r.status != 200 || r.sessionCookie.isEmpty()) {
                    String said = saidBy(r, getString(R.string.unreachable));
                    ui.post(() -> { if (at == screen) offline(said); });
                    return;
                }
                vault.contact(System.currentTimeMillis());
                ui.post(() -> { if (at == screen) showWeb(origin, pin, r.sessionCookie); });
                enrolForCloud(origin, pin, r.sessionCookie);
                enrolForCommunity(origin, pin, r.sessionCookie);
            } catch (Exception e) {
                // the computer did not answer: start from what this phone kept, when it has it and may
                String page = startWithoutComputer();
                ui.post(() -> {
                    if (at != screen) return;
                    if (page != null) showKeptPage(origin, pin, page);
                    else offline(getString(vault.offlineKey().isEmpty() || !keptPage().exists() ? R.string.unreachable : R.string.unreachable_too_long));
                });
            }
        });
    }

    /**
     * At home, with this phone's session: ask the computer to set this phone up for the cloud. The computer answers
     * only when cloud sync is part of the edition and switched on; otherwise nothing happens and nothing is kept.
     * The answer (with the sync key) comes over the pinned connection and goes straight into the keystore-sealed store.
     */
    private void enrolForCloud(String origin, String pin, String cookie) {
        try {
            if (cloud.enrolled()) return;
            String publicKey = cloud.newPublicKey();
            PinnedClient.Answer r = PinnedClient.post(origin, pin, "/personal/cloud/sync/phone", new JSONObject().put("publicKey", publicKey).toString(), cookie);
            if (r.status == 200) cloud.enrol(r.body);
        } catch (Exception e) {
            // tried again at the next start at home
        }
    }

    /**
     * At home, with this phone's session: ask the computer to register this phone at the gateway as a device of its
     * own, so the community works away from home too. The computer answers only when the person joined the community;
     * otherwise nothing happens and nothing is kept. The answer carries no key and no secret: the gateway's address,
     * the ids and the account. Asked again while the account is not here (the answer also brings it anew).
     */
    private void enrolForCommunity(String origin, String pin, String cookie) {
        try {
            if (cloud.hasDevice() && community.hasAccount()) return;
            String publicKey = cloud.newPublicKey();
            PinnedClient.Answer r = PinnedClient.post(origin, pin, "/personal/community/phone", new JSONObject().put("publicKey", publicKey).toString(), cookie);
            if (r.status == 200 && cloud.enrolDevice(r.body)) Background.again(this);
        } catch (Exception e) {
            // tried again at the next start at home
        }
    }

    /**
     * The pages' requests for the cloud. A page can only say "I have something" (AppbuilderPhone.cloud(), no
     * arguments); the app then asks the MAIN page for the requests and gives the answers to the main page. Nothing a
     * frame inside a page can call carries an entry or an answer.
     */
    private void takeCloudRequests(int at) {
        if (at != screen || web == null) return;
        WebView view = web;
        view.evaluateJavascript("(function(){try{return typeof window.__appbuilderCloudOut==='function'?window.__appbuilderCloudOut():''}catch(e){return ''}})()", (value) -> {
            try {
                Object v = new org.json.JSONTokener(value == null ? "\"\"" : value).nextValue();
                if (!(v instanceof String) || ((String) v).isEmpty()) return;
                org.json.JSONArray requests = new org.json.JSONArray((String) v);
                for (int i = 0; i < requests.length() && i < 50; i++) {
                    JSONObject asked = requests.getJSONObject(i);
                    String request = asked.toString();
                    // the community away from home goes the same way: asked by the main page only, answered to it only
                    boolean forCommunity = "community".equals(asked.optString("type"));
                    if (forCommunity && Background.visible) Background.screen(MainActivity.this, true);
                    cloudIo.execute(() -> {
                        String answer = forCommunity ? community.handle(request) : cloud.handle(request);
                        ui.post(() -> {
                            if (at != screen || view != web) return;
                            // the answer is JSON made by the app (JSONObject): a value, never code
                            view.evaluateJavascript("(function(){try{if(typeof window.__appbuilderCloudIn==='function')window.__appbuilderCloudIn(" + answer.replace("\u2028", "\\u2028").replace("\u2029", "\\u2029") + ")}catch(e){}})()", null);
                        });
                    });
                }
            } catch (Exception e) {
                // not requests
            }
        });
    }

    /** the kept page with the kept key in front of it, or null when the phone cannot or may not start without the computer */
    private String startWithoutComputer() {
        try {
            String key = vault.offlineKey();
            File f = keptPage();
            if (key.isEmpty() || !f.exists() || !Door.mayStartOffline(vault.lastContact(), System.currentTimeMillis())) return null;
            return Door.pageWithKey(new String(Files.readAllBytes(f.toPath()), StandardCharsets.UTF_8), key);
        } catch (Exception e) {
            return null;
        }
    }

    /** while connected: a copy of the page for a start without the computer (fetched over the pinned connection) */
    private void keepPage(String origin, String pin) {
        io.execute(() -> {
            try {
                String page = PinnedClient.page(origin, pin);
                if (!Door.looksLikeThePage(page)) return;
                File tmp = new File(getFilesDir(), "page.html.tmp");
                Files.write(tmp.toPath(), page.getBytes(StandardCharsets.UTF_8));
                if (!tmp.renameTo(keptPage())) tmp.delete();
            } catch (Exception e) {
                // the copy from last time stays
            }
        });
    }

    /** while connected: ask the main page for the key the computer gave it (nothing a frame can call hands a key around) */
    private void askForKey(WebView view, int at, int triesLeft) {
        if (at != screen || view != web) return;
        view.evaluateJavascript("(function(){try{return typeof window.__appbuilderOfferKey==='function'?window.__appbuilderOfferKey():''}catch(e){return ''}})()", (value) -> {
            String record = "";
            try {
                Object v = new org.json.JSONTokener(value == null ? "\"\"" : value).nextValue();
                if (v instanceof String) record = Door.cleanKeyRecord((String) v);
            } catch (Exception e) {
                // not offered yet
            }
            if (!record.isEmpty()) vault.keepOfflineKey(record);
            // the page gets its key when an app that works offline is first opened: ask again for a while, then now and then
            if (triesLeft > 0) ui.postDelayed(() -> askForKey(view, at, triesLeft - 1), record.isEmpty() ? 3000 : 60_000);
        });
    }

    private void offline(String why) {
        LinearLayout box = page(getString(R.string.app_name));
        text(box, why).setContentDescription("message");
        button(box, getString(R.string.try_again), (v) -> connect());
        button(box, getString(R.string.pair_anew), (v) -> { forgetEverything(); showSetup(""); });
    }

    private void showWeb(String origin, String pin, String cookie) {
        showPages(origin, pin, cookie, null);
    }

    /** the phone's own copy of the page, started without the computer (the key is already in front of it) */
    private void showKeptPage(String origin, String pin, String page) {
        showPages(origin, pin, null, page);
    }

    /** keptPage == null: the computer's pages, with this phone's session; otherwise the phone's own copy, without the computer */
    @SuppressWarnings("SetJavaScriptEnabled")
    private void showPages(String origin, String pin, String cookie, String keptPage) {
        screen++;
        pageReady = false;
        if (web != null) web.destroy();
        web = new WebView(this);
        WebSettings s = web.getSettings();
        // the computer's pages are a JavaScript application
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        s.setSupportMultipleWindows(false);
        // the location is asked for by a page of the computer only when a feature needs it (onGeolocationPermissionsShowPrompt)
        s.setGeolocationEnabled(true);
        webOrigin = origin;
        CookieManager cookies = CookieManager.getInstance();
        cookies.setAcceptCookie(true);
        cookies.setAcceptThirdPartyCookies(web, false);
        if (cookie != null) {
            cookies.setCookie(origin, cookie + "; Path=/; Secure; HttpOnly; SameSite=Strict");
            cookies.flush();
        }
        int at = screen;
        web.setWebViewClient(new WebViewClient() {
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                // the computer's certificate is signed by nobody, so the system reports it here. It is accepted when,
                // and only when, it is the pinned one and the page is the computer's own.
                try {
                    X509Certificate c = error.getCertificate().getX509Certificate();
                    if (c != null && Door.inside(origin, error.getUrl()) && Door.samePin(pin, Door.fingerprint(c.getEncoded()))) {
                        handler.proceed();
                        return;
                    }
                } catch (Exception e) {
                    // refused below
                }
                handler.cancel();
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                String url = request.getUrl().toString();
                if (Door.inside(origin, url)) return false;
                // only pages of the computer are shown here; another web or mail address goes to the phone's browser
                if (request.isForMainFrame() && request.hasGesture() && Door.external(url)) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, request.getUrl()));
                    } catch (Exception e) {
                        // no app for it
                    }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap favicon) {
                if (!Door.inside(origin, url) && !"about:blank".equals(url)) view.stopLoading();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame() && at == screen && keptPage == null) offline(getString(R.string.unreachable));
            }
            @Override public void onPageFinished(WebView view, String url) {
                if (at != screen) return;
                pageReady = true;
                openPending();
                if (keptPage != null || !Door.inside(origin, url)) return;
                // connected: keep what a start without the computer needs
                keepPage(origin, pin);
                askForKey(view, at, 40);
            }
        });
        web.setWebChromeClient(new WebChromeClient() {
            /**
             * The camera and the microphone, for the computer's own pages only (linking the phone to the computer,
             * scanning, photos): never the screen or anything else, and never for another page. Android asks the
             * person the first time; a refusal there is a refusal for the page.
             */
            @Override public void onPermissionRequest(PermissionRequest request) {
                if (request.getOrigin() == null || !sameOrigin(request.getOrigin().toString(), webOrigin)) { request.deny(); return; }
                List<String> want = new ArrayList<>();
                List<String> missing = new ArrayList<>();
                for (String r : request.getResources()) {
                    String android = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(r) ? Manifest.permission.CAMERA
                        : PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(r) ? Manifest.permission.RECORD_AUDIO : null;
                    if (android == null) continue;
                    want.add(r);
                    if (checkSelfPermission(android) != PackageManager.PERMISSION_GRANTED) missing.add(android);
                }
                if (want.isEmpty()) { request.deny(); return; }
                if (pendingMedia != null) pendingMedia.deny();
                pendingMedia = request;
                pendingMediaResources = want.toArray(new String[0]);
                if (missing.isEmpty()) answerMedia();
                else requestPermissions(missing.toArray(new String[0]), DEVICE_PERMISSIONS);
            }
            @Override public void onPermissionRequestCanceled(PermissionRequest request) {
                if (request == pendingMedia) { pendingMedia = null; pendingMediaResources = null; }
            }
            /** the location, for the computer's own pages only, after Android's own question */
            @Override public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback callback) {
                if (!sameOrigin(origin, webOrigin)) { callback.invoke(origin, false, false); return; }
                if (hasLocation()) { callback.invoke(origin, true, false); return; }
                if (pendingGeo != null) pendingGeo.invoke(pendingGeoOrigin, false, false);
                pendingGeo = callback;
                pendingGeoOrigin = origin;
                requestPermissions(new String[] { Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION }, DEVICE_PERMISSIONS);
            }
            @Override public void onGeolocationPermissionsHidePrompt() {
                pendingGeo = null;
                pendingGeoOrigin = null;
            }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> answer, FileChooserParams params) {
                if (fileAnswer != null) fileAnswer.onReceiveValue(null);
                fileAnswer = answer;
                try {
                    Intent pick = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
                    if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    startActivityForResult(pick, FILES);
                } catch (Exception e) {
                    fileAnswer = null;
                    return false;
                }
                return true;
            }
        });
        // a download of the computer's own (a file sent to the phone from the Clipboard): saved to Downloads, through the
        // pinned connection with this phone's session; anything else is not downloaded
        web.setDownloadListener((url, agent, disposition, mime, length) -> {
            String p = Uri.parse(url).getPath();
            if (!Door.inside(origin, url) || p == null || !p.startsWith("/api/v1/")) return;
            String name = android.webkit.URLUtil.guessFileName(url, disposition, mime);
            saveDownload(at, origin, pin, url, name);
        });
        // what a page can ask the app. reconnect: open this phone's session again (asked by the connect screen of the
        // computer's pages when the session has ended). It returns nothing; the token never reaches a page.
        web.addJavascriptInterface(new Object() {
            @JavascriptInterface public void reconnect() {
                ui.post(() -> { if (at == screen) connect(); });
            }
            // "New messages when the app is closed" (Background): on, off, or unavailable (not in the community here)
            @JavascriptInterface public String backgroundMessages() {
                if (!cloud.hasDevice() || !community.hasAccount()) return "unavailable";
                return Background.switchOn(MainActivity.this) && Background.mayNotify(MainActivity.this) ? "on" : "off";
            }
            // turned on: Android asks the person for notifications first (13+); off: the service and the job stop
            @JavascriptInterface public void setBackgroundMessages(boolean on) {
                ui.post(() -> {
                    if (at != screen || !cloud.hasDevice() || !community.hasAccount()) return;
                    if (!on) {
                        Background.setSwitch(MainActivity.this, false);
                        backgroundChanged();
                    } else if (Background.mayNotify(MainActivity.this)) {
                        switchOn();
                    } else {
                        requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, NOTIFY);
                    }
                });
            }
            // "the main page has requests for the cloud": no arguments, no answer (takeCloudRequests)
            @JavascriptInterface public void cloud() {
                ui.post(() -> takeCloudRequests(at));
            }
            // speak instead of typing (AI-first plan, phase 5): the phone's own speech input; the words go back to the main
            // page as window.__appbuilderSpeech(text) (null: nothing was heard). lang: a language tag like hi-IN, or none
            @JavascriptInterface public void listen(String lang) {
                ui.post(() -> {
                    if (at != screen) return;
                    try {
                        Intent i = new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
                        if (lang != null && lang.matches("[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8}){0,2}")) i.putExtra(RecognizerIntent.EXTRA_LANGUAGE, lang);
                        speechFor = at;
                        startActivityForResult(i, SPEECH);
                    } catch (Exception e) {
                        speechFor = at;
                        said(null);
                    }
                });
            }
            // a short haptic touch for the bottom bar's Striker menu: open, tick (the choice changed), run. No permission.
            @JavascriptInterface public void haptic(String kind) {
                int c = "tick".equals(kind) ? HapticFeedbackConstants.CLOCK_TICK : "run".equals(kind) ? HapticFeedbackConstants.VIRTUAL_KEY : HapticFeedbackConstants.LONG_PRESS;
                ui.post(() -> { if (at == screen) web.performHapticFeedback(c); });
            }
            // clipboard v2 (PhoneClip): Android's clipboard, for the main page only and only while this screen is in front
            @JavascriptInterface public String clipStamp() {
                return at == screen ? String.valueOf(PhoneClip.stamp(MainActivity.this)) : "0";
            }
            @JavascriptInterface public String readClip() {
                // what the app itself put there came from the computer: not sent back
                return at == screen && !PhoneClip.ours(MainActivity.this) ? PhoneClip.read(MainActivity.this) : "";
            }
            // the clipboard link while the app is closed (ClipLink): "on" or "off"
            @JavascriptInterface public String clipLink() {
                return ClipLink.switchOn(MainActivity.this) ? "on" : "off";
            }
            // turned on: Android asks for notifications first (13+: the link's notification carries "Send clipboard")
            @JavascriptInterface public void setClipLink(boolean on) {
                ui.post(() -> {
                    if (at != screen) return;
                    ClipLink.setSwitch(MainActivity.this, on);
                    if (on && !Background.mayNotify(MainActivity.this)) requestPermissions(new String[] { android.Manifest.permission.POST_NOTIFICATIONS }, CLIP_NOTIFY);
                    clipLinkChanged();
                });
            }
            // the Striker knob over other apps (KnobService): "on", "off" or "needs-permission"
            @JavascriptInterface public String knob() {
                return Knob.state(MainActivity.this);
            }
            // turned on without "Display over other apps": Android's screen for it opens; the knob appears once allowed
            @JavascriptInterface public void setKnob(boolean on) {
                ui.post(() -> {
                    if (at != screen) return;
                    Knob.setWanted(MainActivity.this, on);
                    if (on && !Knob.allowed(MainActivity.this)) {
                        try {
                            startActivity(Knob.permissionScreen(MainActivity.this));
                        } catch (Exception e) {
                            // no such screen on this phone
                        }
                    }
                    knobChanged();
                });
            }
            // the knob's own settings screen (on or off, its look)
            @JavascriptInterface public void openKnobSettings() {
                ui.post(() -> {
                    if (at != screen) return;
                    startActivity(new Intent(MainActivity.this, KnobSettingsActivity.class));
                });
            }
            // Android blocked "Display over other apps" (an app installed outside a store): its App info screen
            @JavascriptInterface public void openAppInfo() {
                ui.post(() -> {
                    if (at != screen) return;
                    try {
                        startActivity(Knob.appInfo(MainActivity.this));
                    } catch (Exception e) {
                        // no such screen on this phone
                    }
                });
            }
            // Android may pause the link to save battery: whether it is exempt, and Android's list to exempt it
            @JavascriptInterface public boolean clipLinkFree() {
                android.os.PowerManager pm = getSystemService(android.os.PowerManager.class);
                return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            }
            @JavascriptInterface public void openBatterySettings() {
                ui.post(() -> {
                    if (at != screen) return;
                    try {
                        startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (Exception e) {
                        // no such screen on this phone
                    }
                });
            }
            @JavascriptInterface public boolean writeClip(String json) {
                return at == screen && json != null && json.length() < 15_000_000 && PhoneClip.write(MainActivity.this, json);
            }
            // a file the computer sent (Clipboard "Send to phone"): into Downloads through the pinned connection, as a
            // download of the computer's own would be; only an address of the computer's /api/v1/
            @JavascriptInterface public void saveFile(String url, String name) {
                if (url == null) return;
                String p = Uri.parse(url).getPath();
                if (!Door.inside(origin, url) || p == null || !p.startsWith("/api/v1/")) return;
                String n = name == null ? "" : name.replaceAll("[\\\\/:*?\"<>|\\p{Cntrl}]", "_").trim();
                String file = n.isEmpty() || n.length() > 200 ? "file" : n;
                ui.post(() -> { if (at == screen) saveDownload(at, origin, pin, url, file); });
            }
            // the phone's share menu (WhatsApp, SMS, mail...) with this text; the person picks where, and sends it there
            @JavascriptInterface public void share(String text) {
                if (text == null || text.isEmpty()) return;
                String t = text.length() > 8000 ? text.substring(0, 8000) : text;
                ui.post(() -> {
                    if (at != screen) return;
                    try {
                        startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, t), null));
                    } catch (Exception e) {
                        // no app for it
                    }
                });
            }
        }, "AppbuilderPhone");
        setContentView(web);
        if (keptPage == null) web.loadUrl(origin + "/");
        // the phone's own copy, shown as the computer's page (same address, so it finds what the pages kept on this phone)
        else web.loadDataWithBaseURL(origin + "/", keptPage, "text/html", "UTF-8", origin + "/");
    }

    /** a file from the computer into the phone's Downloads folder (MediaStore: no storage permission on Android 10+) */
    private void saveDownload(int at, String origin, String pin, String url, String name) {
        android.widget.Toast.makeText(this, getString(R.string.download_saving, name), android.widget.Toast.LENGTH_SHORT).show();
        io.execute(() -> {
            android.content.ContentResolver cr = getContentResolver();
            android.content.ContentValues v = new android.content.ContentValues();
            v.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name);
            v.put(android.provider.MediaStore.Downloads.IS_PENDING, 1);
            Uri item = null;
            String said;
            try {
                item = cr.insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                if (item == null) throw new IllegalStateException("no place");
                Uri u = Uri.parse(url);
                String path = u.getEncodedPath().substring("/api/v1".length()) + (u.getEncodedQuery() == null ? "" : "?" + u.getEncodedQuery());
                int status;
                try (java.io.OutputStream out = cr.openOutputStream(item)) {
                    status = PinnedClient.download(origin, pin, path, ShareActivity.Session.cookie(origin), out, ShareActivity.SEND_BYTES + 1);
                }
                if (status != 200) throw new IllegalStateException("status " + status);
                v.clear();
                v.put(android.provider.MediaStore.Downloads.IS_PENDING, 0);
                cr.update(item, v, null, null);
                said = getString(R.string.download_saved, name);
            } catch (Exception e) {
                if (item != null) cr.delete(item, null, null);
                said = getString(R.string.download_failed, name);
            }
            String s = said;
            ui.post(() -> { if (at == screen) android.widget.Toast.makeText(this, s, android.widget.Toast.LENGTH_LONG).show(); });
        });
    }

    /** same scheme (https), host and port: the computer's door the pages came from */
    static boolean sameOrigin(String a, String b) {
        if (a == null || b == null || a.isEmpty() || b.isEmpty()) return false;
        Uri x = Uri.parse(a);
        Uri y = Uri.parse(b);
        return "https".equals(x.getScheme()) && "https".equals(y.getScheme()) && x.getHost() != null && x.getHost().equalsIgnoreCase(y.getHost())
            && (x.getPort() == -1 ? 443 : x.getPort()) == (y.getPort() == -1 ? 443 : y.getPort());
    }

    private boolean hasLocation() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
            || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    /** gives the page what Android allowed of what it asked for; nothing allowed: refused */
    private void answerMedia() {
        PermissionRequest r = pendingMedia;
        String[] asked = pendingMediaResources;
        pendingMedia = null;
        pendingMediaResources = null;
        if (r == null || asked == null) return;
        List<String> ok = new ArrayList<>();
        for (String res : asked) {
            String android = PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res) ? Manifest.permission.CAMERA : Manifest.permission.RECORD_AUDIO;
            if (checkSelfPermission(android) == PackageManager.PERMISSION_GRANTED) ok.add(res);
        }
        if (ok.isEmpty()) r.deny();
        else r.grant(ok.toArray(new String[0]));
    }

    @Override
    public void onRequestPermissionsResult(int request, String[] permissions, int[] results) {
        super.onRequestPermissionsResult(request, permissions, results);
        if (request == CLIP_NOTIFY) {
            clipLinkChanged();
            return;
        }
        if (request == NOTIFY) {
            if (Background.mayNotify(this)) switchOn();
            else backgroundChanged();
            return;
        }
        if (request != DEVICE_PERMISSIONS) return;
        if (pendingMedia != null) answerMedia();
        if (pendingGeo != null) {
            pendingGeo.invoke(pendingGeoOrigin, hasLocation(), false);
            pendingGeo = null;
            pendingGeoOrigin = null;
        }
    }

    /** the words heard, to the pages that asked (still the same pages); null: nothing */
    private void said(String text) {
        int to = speechFor;
        speechFor = -1;
        if (web == null || to != screen) return;
        web.evaluateJavascript("window.__appbuilderSpeech&&window.__appbuilderSpeech(" + (text == null ? "null" : JSONObject.quote(text)) + ")", null);
    }

    @Override
    protected void onActivityResult(int request, int result, Intent data) {
        super.onActivityResult(request, result, data);
        if (request == SPEECH) {
            ArrayList<String> heard = result == RESULT_OK && data != null ? data.getStringArrayListExtra(RecognizerIntent.EXTRA_RESULTS) : null;
            said(heard != null && !heard.isEmpty() ? heard.get(0) : null);
            return;
        }
        if (request != FILES || fileAnswer == null) return;
        Uri[] picked = null;
        if (result == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                picked = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) picked = new Uri[] { data.getData() };
        }
        fileAnswer.onReceiveValue(picked);
        fileAnswer = null;
    }
}
