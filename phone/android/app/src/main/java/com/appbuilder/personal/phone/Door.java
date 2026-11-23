package com.appbuilder.personal.phone;

import java.net.URI;
import java.security.MessageDigest;
import java.util.Locale;

/**
 * The computer's "phone door" as the phone knows it: its address and the fingerprint of its certificate. Pure Java, no
 * Android: tested on the build machine (DoorTest).
 *
 * The phone never trusts the door's certificate through a certificate authority. It accepts exactly one certificate:
 * the one whose SHA-256 fingerprint the person compared with the computer's Phone page when pairing.
 */
public final class Door {
    private Door() {}

    /** thrown with a sentence the person can read */
    public static final class Problem extends Exception {
        public Problem(String message) { super(message); }
    }

    /**
     * What the person typed as the computer's address, as an origin: "192.168.1.20:54442" or
     * "https://192.168.1.20:54442/" become "https://192.168.1.20:54442". Only https, only a host and a port, nothing
     * else in it (no name and password, no path, no query).
     */
    public static String origin(String typed) throws Problem {
        String t = typed == null ? "" : typed.trim();
        if (t.isEmpty()) throw new Problem("Type the address shown on the computer.");
        if (t.length() > 200) throw new Problem("This is not an address.");
        String lower = t.toLowerCase(Locale.ROOT);
        if (lower.startsWith("http://")) throw new Problem("The address must start with https://.");
        if (!lower.startsWith("https://")) t = "https://" + t;
        URI u;
        try {
            u = new URI(t);
        } catch (Exception e) {
            throw new Problem("This is not an address.");
        }
        String host = u.getHost();
        if (host == null || host.isEmpty() || u.getUserInfo() != null) throw new Problem("This is not an address.");
        String path = u.getRawPath();
        if ((path != null && !path.isEmpty() && !path.equals("/")) || u.getRawQuery() != null || u.getRawFragment() != null) throw new Problem("Type only the address and the port, as shown on the computer.");
        int port = u.getPort();
        if (port < 1 || port > 65535) throw new Problem("The address needs its port, for example 192.168.1.20:54442.");
        return "https://" + host.toLowerCase(Locale.ROOT) + ":" + port;
    }

    /** the code as the computer checks it: its 8 digits (spaces and dashes are allowed while typing) */
    public static String code(String typed) throws Problem {
        String d = typed == null ? "" : typed.replaceAll("[^0-9]", "");
        if (d.length() != 8) throw new Problem("The code has 8 digits.");
        return d;
    }

    /** what the QR code on the computer's Phone page holds: where the computer is, its certificate, the code */
    public static final class Scan {
        public final String origin, fingerprint, code;
        Scan(String origin, String fingerprint, String code) { this.origin = origin; this.fingerprint = fingerprint; this.code = code; }
    }

    /**
     * The text of a scanned QR code, read as the computer writes it ({"v":1,"app":"appbuilder-personal","url","fp","code"}).
     * Anything else is refused: another app's QR code, a web address, a code without a certificate. The certificate
     * comes from the computer's own screen, so the app pins it at once and no comparing by eye is needed.
     */
    public static Scan fromQr(String text) throws Problem {
        final String notOurs = "This is not the QR code from the computer's Phone page.";
        if (text == null || text.length() > 1000) throw new Problem(notOurs);
        org.json.JSONObject o;
        try {
            o = new org.json.JSONObject(text.trim());
        } catch (Exception e) {
            throw new Problem(notOurs);
        }
        if (o.optInt("v", 0) != 1 || !"appbuilder-personal".equals(o.optString("app"))) throw new Problem(notOurs);
        String url = o.optString("url", "");
        if (url.isEmpty()) throw new Problem("The computer has no address on your home network. Check its Wi-Fi or cable.");
        String fp = o.optString("fp", "");
        if (fp.length() != 64 || cleanFingerprint(fp).isEmpty()) throw new Problem(notOurs);
        return new Scan(origin(url), cleanFingerprint(fp), code(o.optString("code", "")));
    }

    /** a name for this phone: no control characters, single spaces, at most 40 characters, not empty */
    public static String name(String typed) throws Problem {
        String n = typed == null ? "" : typed.replaceAll("[\\p{Cntrl}]", "").trim().replaceAll("\\s+", " ");
        if (n.length() > 40) n = n.substring(0, 40).trim();
        if (n.isEmpty()) throw new Problem("Give this phone a name.");
        return n;
    }

    /** SHA-256 of a certificate (its DER bytes) as the computer writes it: 64 hex characters, lower case */
    public static String fingerprint(byte[] certificateDer) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(certificateDer);
            StringBuilder s = new StringBuilder(64);
            for (byte b : h) s.append(String.format(Locale.ROOT, "%02x", b & 0xff));
            return s.toString();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** a fingerprint as stored or scanned, cleaned: 64 hex characters lower case, or "" when it is not one */
    public static String cleanFingerprint(String fp) {
        String s = fp == null ? "" : fp.replaceAll("[\\s:]", "").toLowerCase(Locale.ROOT);
        return s.matches("[0-9a-f]{64}") ? s : "";
    }

    /** is this the pinned certificate? Compared in constant time; an empty or malformed pin never matches */
    public static boolean samePin(String pinned, String presented) {
        String a = cleanFingerprint(pinned);
        String b = cleanFingerprint(presented);
        if (a.isEmpty() || b.isEmpty()) return false;
        return MessageDigest.isEqual(a.getBytes(), b.getBytes());
    }

    /** what the person compares with the computer's Phone page: the first 16 characters in groups of four */
    public static String shortFingerprint(String fp) {
        String s = cleanFingerprint(fp);
        if (s.isEmpty()) return "";
        return s.substring(0, 4) + " " + s.substring(4, 8) + " " + s.substring(8, 12) + " " + s.substring(12, 16);
    }

    /** may the app's web view show this address? Only pages of the paired door itself */
    public static boolean inside(String doorOrigin, String url) {
        if (doorOrigin == null || doorOrigin.isEmpty() || url == null) return false;
        try {
            URI u = new URI(url);
            if (!"https".equalsIgnoreCase(u.getScheme()) || u.getHost() == null || u.getUserInfo() != null) return false;
            int port = u.getPort() < 0 ? 443 : u.getPort();
            return doorOrigin.equals("https://" + u.getHost().toLowerCase(Locale.ROOT) + ":" + port);
        } catch (Exception e) {
            return false;
        }
    }

    /** may a link that leaves the door be handed to the phone's browser? Web and mail addresses only */
    public static boolean external(String url) {
        if (url == null) return false;
        String l = url.toLowerCase(Locale.ROOT);
        return l.startsWith("https://") || l.startsWith("http://") || l.startsWith("mailto:");
    }

    /** how long the phone may start without the computer after it last reached it */
    public static final long OFFLINE_START_DAYS = 14;

    /** may the app start from what it kept? Only for a while after the last contact with the computer (and never with a clock set back before it) */
    public static boolean mayStartOffline(long lastContactMs, long nowMs) {
        return lastContactMs > 0 && nowMs >= lastContactMs && nowMs - lastContactMs <= OFFLINE_START_DAYS * 24L * 3600_000L;
    }

    /**
     * The offline data key as the page offers it and the app keeps it: {"userId":"...","key":"...","epoch":0}. Returns
     * it written anew from its three checked parts (nothing else of the text is kept), or "" when it is not one.
     */
    public static String cleanKeyRecord(String json) {
        if (json == null || json.length() > 2000) return "";
        java.util.regex.Matcher u = java.util.regex.Pattern.compile("\"userId\"\\s*:\\s*\"([A-Za-z0-9_.:@-]{1,200})\"").matcher(json);
        java.util.regex.Matcher k = java.util.regex.Pattern.compile("\"key\"\\s*:\\s*\"([A-Za-z0-9_-]{20,200})\"").matcher(json);
        java.util.regex.Matcher e = java.util.regex.Pattern.compile("\"epoch\"\\s*:\\s*([0-9]{1,9})").matcher(json);
        if (!u.find() || !k.find() || !e.find()) return "";
        return "{\"userId\":\"" + u.group(1) + "\",\"key\":\"" + k.group(1) + "\",\"epoch\":" + Integer.parseInt(e.group(1)) + "}";
    }

    /**
     * The page the app kept, with the key record put in front of it for the page to read (main page only). The record
     * is written by cleanKeyRecord, so it cannot hold anything that ends the script. Returns null when the page is not
     * the product's page.
     */
    public static String pageWithKey(String page, String keyRecord) {
        if (page == null || keyRecord == null || keyRecord.isEmpty() || !looksLikeThePage(page)) return null;
        int head = page.indexOf("<head>");
        String script = "<script>window.__appbuilderPhoneBoot=" + keyRecord + ";</script>";
        return head < 0 ? null : page.substring(0, head + 6) + script + page.substring(head + 6);
    }

    /** is this the product's page (and not an error page or a part of one)? */
    public static boolean looksLikeThePage(String page) {
        return page != null && page.length() > 10_000 && page.contains("<head>") && page.contains("id=\"root\"") && page.trim().endsWith("</html>");
    }

    /** the session cookie of a Set-Cookie header ("ab_session=..."), or "" */
    public static String sessionCookie(String setCookie) {
        if (setCookie == null) return "";
        String first = setCookie.split(";", 2)[0].trim();
        return first.startsWith("ab_session=") && first.length() > "ab_session=".length() ? first : "";
    }
}
