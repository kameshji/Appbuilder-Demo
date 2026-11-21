package com.appbuilder.personal.phone;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.URL;
import java.nio.charset.StandardCharsets;

import javax.net.ssl.HttpsURLConnection;

/**
 * Requests to the cloud gateway: ordinary HTTPS, checked the way the phone checks any web site (the gateway has a
 * public address and a certificate from an authority; the computer at home is different, see PinnedClient). No
 * redirects, no cookies, no caches. What travels is signed and, where it is content, sealed (Cloud).
 */
final class GatewayHttp implements Cloud.Http {
    private static final int TIMEOUT_MS = 20_000;
    /** a list of waiting mail is at most about 600 KB of sealed text plus its wrapping */
    private static final int MAX_ANSWER = 2 * 1024 * 1024;

    @Override public Cloud.Answer call(String method, String url, String[] headers, byte[] body) throws Exception {
        if (!url.startsWith("https://")) throw new IllegalArgumentException("The cloud is reached over https only.");
        HttpsURLConnection c = (HttpsURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(TIMEOUT_MS);
            c.setReadTimeout(TIMEOUT_MS);
            c.setInstanceFollowRedirects(false);
            c.setUseCaches(false);
            c.setRequestMethod(method);
            for (int i = 0; i + 1 < headers.length; i += 2) c.setRequestProperty(headers[i], headers[i + 1]);
            if (body.length > 0) {
                c.setDoOutput(true);
                c.setFixedLengthStreamingMode(body.length);
                c.setRequestProperty("Content-Type", "application/json");
                try (OutputStream out = c.getOutputStream()) {
                    out.write(body);
                }
            }
            int status = c.getResponseCode();
            InputStream in = status >= 400 ? c.getErrorStream() : c.getInputStream();
            if (in == null) return new Cloud.Answer(status, "");
            try (InputStream i = in) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[16384];
                int n;
                while ((n = i.read(buf)) > 0) {
                    out.write(buf, 0, n);
                    if (out.size() > MAX_ANSWER) throw new IllegalStateException("answer too large");
                }
                return new Cloud.Answer(status, new String(out.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally {
            c.disconnect();
        }
    }
}
