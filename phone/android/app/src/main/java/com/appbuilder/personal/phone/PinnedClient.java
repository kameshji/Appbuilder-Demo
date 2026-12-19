package com.appbuilder.personal.phone;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.List;
import java.util.Map;

import javax.net.ssl.HttpsURLConnection;
import javax.net.ssl.SSLContext;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * HTTPS to the computer's phone door, for the few calls the app makes itself (pairing, opening a session). The door's
 * certificate is made on the computer and signed by nobody, so the usual check against certificate authorities would
 * refuse it, and must not be what decides. What decides is the pin: with a pin, exactly the certificate with that
 * SHA-256 fingerprint is accepted and every other one refused before anything is sent. Without a pin (probe) nothing
 * but the handshake happens: the certificate's fingerprint is read so the person can compare it with the computer's
 * screen.
 */
final class PinnedClient {
    private PinnedClient() {}

    static final int TIMEOUT_MS = 15_000;
    static final int MAX_ANSWER = 256 * 1024;
    static final int MAX_PAGE = 32 * 1024 * 1024;

    static final class Answer {
        final int status;
        final String body;
        final String sessionCookie;
        Answer(int status, String body, String sessionCookie) {
            this.status = status;
            this.body = body;
            this.sessionCookie = sessionCookie;
        }
    }

    /** accepts the certificate with the pinned fingerprint and no other; with pin == null it only notes what was shown */
    private static final class Pin implements X509TrustManager {
        final String pin;
        String presented = "";
        Pin(String pin) { this.pin = pin; }

        @Override public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            if (chain == null || chain.length == 0) throw new CertificateException("no certificate");
            presented = Door.fingerprint(chain[0].getEncoded());
            if (pin != null && !Door.samePin(pin, presented)) throw new CertificateException("This is not the computer this phone was paired with.");
        }
        @Override public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new CertificateException("not a server");
        }
        @Override public X509Certificate[] getAcceptedIssuers() { return new X509Certificate[0]; }
    }

    private static HttpsURLConnection open(String origin, String path, Pin pin) throws Exception {
        SSLContext ctx = SSLContext.getInstance("TLS");
        ctx.init(null, new TrustManager[] { pin }, null);
        HttpsURLConnection c = (HttpsURLConnection) new URL(origin + path).openConnection();
        c.setSSLSocketFactory(ctx.getSocketFactory());
        // the name in the certificate is not what identifies the computer (its address changes): the pin is
        c.setHostnameVerifier((host, session) -> true);
        c.setConnectTimeout(TIMEOUT_MS);
        c.setReadTimeout(TIMEOUT_MS);
        c.setInstanceFollowRedirects(false);
        c.setUseCaches(false);
        return c;
    }

    /** the fingerprint of the certificate the door at this address shows. Nothing of the person is sent. */
    static String probe(String origin) throws Exception {
        Pin pin = new Pin(null);
        HttpsURLConnection c = open(origin, "/api/v1/status", pin);
        try {
            c.setRequestMethod("GET");
            c.connect();
            if (pin.presented.isEmpty()) throw new CertificateException("no certificate");
            return pin.presented;
        } finally {
            c.disconnect();
        }
    }

    /** a JSON request to the door, accepted only from the pinned certificate */
    static Answer post(String origin, String pinned, String path, String json) throws Exception {
        return post(origin, pinned, path, json, null);
    }

    /** the same with this phone's session (the cookie the door gave it) */
    static Answer post(String origin, String pinned, String path, String json, String sessionCookie) throws Exception {
        if (Door.cleanFingerprint(pinned).isEmpty()) throw new CertificateException("no pin");
        HttpsURLConnection c = open(origin, "/api/v1" + path, new Pin(pinned));
        try {
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(body.length);
            c.setRequestProperty("Content-Type", "application/json");
            c.setRequestProperty("X-Appbuilder", "1");
            if (sessionCookie != null && !sessionCookie.isEmpty()) c.setRequestProperty("Cookie", sessionCookie);
            try (OutputStream out = c.getOutputStream()) {
                out.write(body);
            }
            int status = c.getResponseCode();
            String cookie = "";
            for (Map.Entry<String, List<String>> h : c.getHeaderFields().entrySet()) {
                if (h.getKey() == null || !h.getKey().equalsIgnoreCase("Set-Cookie")) continue;
                for (String v : h.getValue()) if (cookie.isEmpty()) cookie = Door.sessionCookie(v);
            }
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            return new Answer(status, in == null ? "" : read(in), cookie);
        } finally {
            c.disconnect();
        }
    }

    /** the page of the door (GET /), accepted only from the pinned certificate; null when it did not answer 200 */
    static String page(String origin, String pinned) throws Exception {
        if (Door.cleanFingerprint(pinned).isEmpty()) throw new CertificateException("no pin");
        HttpsURLConnection c = open(origin, "/", new Pin(pinned));
        try {
            c.setRequestMethod("GET");
            if (c.getResponseCode() != 200) return null;
            try (InputStream i = c.getInputStream()) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[65536];
                int n;
                while ((n = i.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > MAX_PAGE) return null;
                }
                return new String(out.toByteArray(), StandardCharsets.UTF_8);
            }
        } finally {
            c.disconnect();
        }
    }

    /**
     * Raw bytes to the door with this phone's session (a file for the clipboard: clipboard v2), streamed from body.
     * The answer as for post.
     */
    static Answer postStream(String origin, String pinned, String path, InputStream body, long length, String sessionCookie) throws Exception {
        if (Door.cleanFingerprint(pinned).isEmpty()) throw new CertificateException("no pin");
        HttpsURLConnection c = open(origin, "/api/v1" + path, new Pin(pinned));
        try {
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setFixedLengthStreamingMode(length);
            // a large file takes a while to be stored on the computer
            c.setReadTimeout(120_000);
            c.setRequestProperty("Content-Type", "application/octet-stream");
            c.setRequestProperty("X-Appbuilder", "1");
            if (sessionCookie != null && !sessionCookie.isEmpty()) c.setRequestProperty("Cookie", sessionCookie);
            try (OutputStream out = c.getOutputStream(); InputStream in = body) {
                byte[] buf = new byte[65536];
                long left = length;
                int n;
                while (left > 0 && (n = in.read(buf, 0, (int) Math.min(buf.length, left))) > 0) {
                    out.write(buf, 0, n);
                    left -= n;
                }
                if (left != 0) throw new IllegalStateException("the file changed while it was read");
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            return new Answer(status, in == null ? "" : read(in), "");
        } finally {
            c.disconnect();
        }
    }

    /** a GET with this phone's session, streamed into out (at most max bytes; more fails); the status */
    /** a GET of this phone's (the answer as text, at most MAX_ANSWER); readTimeoutMs for an answer that waits (the clipboard link) */
    static Answer get(String origin, String pinned, String path, String sessionCookie, int readTimeoutMs) throws Exception {
        if (Door.cleanFingerprint(pinned).isEmpty()) throw new CertificateException("no pin");
        HttpsURLConnection c = open(origin, "/api/v1" + path, new Pin(pinned));
        try {
            c.setRequestMethod("GET");
            c.setReadTimeout(readTimeoutMs);
            c.setRequestProperty("Accept", "application/json");
            c.setRequestProperty("X-Appbuilder", "1");
            if (sessionCookie != null && !sessionCookie.isEmpty()) c.setRequestProperty("Cookie", sessionCookie);
            int status = c.getResponseCode();
            String body = read(status >= 400 ? c.getErrorStream() : c.getInputStream());
            return new Answer(status, body, "");
        } finally {
            c.disconnect();
        }
    }

    static int download(String origin, String pinned, String path, String sessionCookie, OutputStream out, long max) throws Exception {
        if (Door.cleanFingerprint(pinned).isEmpty()) throw new CertificateException("no pin");
        HttpsURLConnection c = open(origin, "/api/v1" + path, new Pin(pinned));
        try {
            c.setRequestMethod("GET");
            c.setReadTimeout(120_000);
            c.setRequestProperty("X-Appbuilder", "1");
            if (sessionCookie != null && !sessionCookie.isEmpty()) c.setRequestProperty("Cookie", sessionCookie);
            int status = c.getResponseCode();
            if (status != 200) return status;
            try (InputStream i = c.getInputStream()) {
                byte[] buf = new byte[65536];
                long total = 0;
                int n;
                while ((n = i.read(buf)) > 0) {
                    total += n;
                    if (total > max) throw new IllegalStateException("too large");
                    out.write(buf, 0, n);
                }
            }
            return status;
        } finally {
            c.disconnect();
        }
    }

    private static String read(InputStream in) throws Exception {
        try (InputStream i = in) {
            ByteArrayOutputStream out = new ByteArrayOutputStream();
            byte[] buf = new byte[8192];
            int n;
            while ((n = i.read(buf)) > 0) {
                out.write(buf, 0, n);
                if (out.size() > MAX_ANSWER) throw new IllegalStateException("answer too large");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }
}
