package com.appbuilder.personal.phone;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Base64;
import java.util.List;
import java.util.Locale;

import org.json.JSONObject;

/**
 * Updates of the phone app outside an app store (decision D91). The owner publishes, next to the desktop releases,
 * android/latest.json: a manifest signed with his release key (the same key as the desktop's) that names the version,
 * its notes and the APK's size and SHA-256 (scripts/personal/release-android.mjs).
 *
 * This class holds the rules, without Android: the manifest counts only when it is signed by a release key built into
 * the app (BuildConfig.RELEASE_KEYS, from scripts/release/release-keys.json), is for this app and is newer; a download
 * counts only with the announced size and SHA-256. Android itself then installs the APK only when it is signed with
 * the same app signing key as the installed app, and asks the person first.
 */
final class Updates {
    static final String PRODUCT = "appbuilder-personal-android";
    private static final byte[] SPKI_HEAD = { 0x30, 0x2a, 0x30, 0x05, 0x06, 0x03, 0x2b, 0x65, 0x70, 0x03, 0x21, 0x00 };
    static final long MAX_APK_BYTES = 200L * 1024 * 1024;

    static final class Manifest {
        final String version;
        final int versionCode;
        final String releasedAt;
        final boolean security;
        final String notes;
        final String file;
        final long size;
        final String sha256;

        Manifest(String version, int versionCode, String releasedAt, boolean security, String notes, String file, long size, String sha256) {
            this.version = version;
            this.versionCode = versionCode;
            this.releasedAt = releasedAt;
            this.security = security;
            this.notes = notes;
            this.file = file;
            this.size = size;
            this.sha256 = sha256;
        }
    }

    static final class Refused extends Exception {
        Refused(String why) { super(why); }
    }

    /** a trusted key: its id (the first 16 hex of SHA-256 over the SPKI) and its 32 bytes */
    static final class Key {
        final String id;
        final byte[] raw;
        Key(String id, byte[] raw) { this.id = id; this.raw = raw; }
    }

    private Updates() {}

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }

    static byte[] sha256(byte[] b) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(b);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** the keys of BuildConfig.RELEASE_KEYS: SPKI DER, base64, separated by commas; anything that is not an Ed25519 key is left out */
    static List<Key> keys(String list) {
        List<Key> out = new ArrayList<>();
        if (list == null) return out;
        for (String part : list.split(",")) {
            String t = part.trim();
            if (t.isEmpty()) continue;
            byte[] der;
            try {
                der = Base64.getDecoder().decode(t);
            } catch (IllegalArgumentException e) {
                continue;
            }
            if (der.length != 44) continue;
            boolean head = true;
            for (int i = 0; i < SPKI_HEAD.length; i++) if (der[i] != SPKI_HEAD[i]) head = false;
            if (!head) continue;
            byte[] raw = new byte[32];
            System.arraycopy(der, 12, raw, 0, 32);
            out.add(new Key(hex(sha256(der)).substring(0, 16), raw));
        }
        return out;
    }

    /** the manifest of latest.json, when the owner signed it and it is for this app; otherwise Refused with the reason */
    static Manifest verify(String text, List<Key> trusted) throws Refused {
        if (text == null || text.length() > 256 * 1024) throw new Refused("The update information is not readable.");
        JSONObject signed;
        try {
            signed = new JSONObject(text);
        } catch (Exception e) {
            throw new Refused("The update information is not readable.");
        }
        String keyId = signed.optString("keyId", "");
        Key key = null;
        for (Key k : trusted) if (k.id.equals(keyId)) key = k;
        if (!"ed25519".equals(signed.optString("alg")) || key == null) throw new Refused("The update information is not signed by a key this app trusts.");
        byte[] bytes;
        byte[] signature;
        try {
            bytes = Base64.getDecoder().decode(signed.optString("manifest", ""));
            signature = Base64.getDecoder().decode(signed.optString("signature", ""));
        } catch (IllegalArgumentException e) {
            throw new Refused("The update information is not readable.");
        }
        if (!Ed25519.verify(key.raw, bytes, signature)) throw new Refused("The signature of the update information is not valid.");
        JSONObject m;
        try {
            m = new JSONObject(new String(bytes, StandardCharsets.UTF_8));
        } catch (Exception e) {
            throw new Refused("The update information is not readable.");
        }
        JSONObject f = m.optJSONObject("file");
        String version = m.optString("version", "");
        int code = m.optInt("versionCode", 0);
        String name = f == null ? "" : f.optString("name", "");
        long size = f == null ? 0 : f.optLong("size", 0);
        String sha = f == null ? "" : f.optString("sha256", "");
        if (m.optInt("v", 0) != 1 || !PRODUCT.equals(m.optString("product")) || !"android".equals(m.optString("platform"))
                || !version.matches("\\d{1,4}\\.\\d{1,4}\\.\\d{1,4}(-[0-9A-Za-z.-]{1,30})?") || code < 1
                || !name.matches("[A-Za-z0-9._-]{1,120}\\.apk") || size <= 0 || size > MAX_APK_BYTES || !sha.matches("[0-9a-f]{64}")) {
            throw new Refused("The update information is for another app or not complete.");
        }
        String notes = m.optString("notes", "");
        return new Manifest(version, code, m.optString("releasedAt", ""), m.optBoolean("security", false), notes.length() > 20000 ? notes.substring(0, 20000) : notes, name, size, sha);
    }

    /** a version the installed app does not have yet */
    static boolean newer(Manifest m, int installedVersionCode) {
        return m != null && m.versionCode > installedVersionCode;
    }

    /** reads at most max bytes (a manifest) */
    static String readAll(InputStream in, int max) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) {
            out.write(buf, 0, n);
            if (out.size() > max) throw new Refused("The update information is too large.");
        }
        return out.toString("UTF-8");
    }

    /** writes the download to file, checking the announced size and SHA-256; the file is deleted when they differ */
    static void download(InputStream in, File file, Manifest m) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        long total = 0;
        try (OutputStream out = new FileOutputStream(file)) {
            byte[] buf = new byte[65536];
            int n;
            while ((n = in.read(buf)) > 0) {
                total += n;
                if (total > m.size) throw new Refused("The download is larger than announced.");
                md.update(buf, 0, n);
                out.write(buf, 0, n);
            }
        } catch (Exception e) {
            file.delete();
            throw e;
        }
        if (total != m.size || !hex(md.digest()).equals(m.sha256)) {
            file.delete();
            throw new Refused("The download is not the published file.");
        }
    }
}
