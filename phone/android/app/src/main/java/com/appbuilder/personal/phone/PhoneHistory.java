package com.appbuilder.personal.phone;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/**
 * The phone's own clipboard history (docs/plan/pa-clipboard-v2.md, "The phone's own history"): the newest 50 copies
 * this app has read on this phone (when it opens, a tap on the Striker knob, the tile, the share sheet), kept in the
 * app's private storage, with no computer needed. The same copy again moves to the top. Text keeps its formatting
 * (html) and pictures their bytes. Nothing marked sensitive is kept. The knob's panel shows it.
 * Each entry: { id, kind: text|image, text?, html?, mime?, file?, at, sent }.
 */
final class PhoneHistory {
    static final int MAX = 50;
    private static final String DIR = "clip-history";

    private PhoneHistory() {
    }

    private static File dir(Context c) {
        File d = new File(c.getFilesDir(), DIR);
        if (!d.isDirectory()) d.mkdirs();
        return d;
    }

    private static File index(Context c) {
        return new File(dir(c), "index.json");
    }

    static synchronized JSONArray list(Context c) {
        try {
            File f = index(c);
            if (!f.isFile()) return new JSONArray();
            byte[] b = java.nio.file.Files.readAllBytes(f.toPath());
            return new JSONArray(new String(b, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static void save(Context c, JSONArray a) throws Exception {
        File tmp = new File(dir(c), "index.json.tmp");
        try (FileOutputStream out = new FileOutputStream(tmp)) {
            out.write(a.toString().getBytes(StandardCharsets.UTF_8));
        }
        if (!tmp.renameTo(index(c))) throw new IllegalStateException("not saved");
    }

    static String idOf(String kind, byte[] content) {
        try {
            byte[] h = MessageDigest.getInstance("SHA-256").digest(content);
            StringBuilder s = new StringBuilder(kind.substring(0, 1));
            for (int i = 0; i < 10; i++) s.append(String.format("%02x", h[i]));
            return s.toString();
        } catch (Exception e) {
            return kind.substring(0, 1) + Integer.toHexString(java.util.Arrays.hashCode(content));
        }
    }

    /**
     * Keeps a copy (the JSON PhoneClip.read gives: kind, text, html, mime, base64, at, sensitive). Returns the entry,
     * or null when it is not kept (sensitive, empty, not text or a picture).
     */
    static synchronized JSONObject add(Context c, JSONObject clip) {
        try {
            if (clip == null || clip.optBoolean("sensitive", false)) return null;
            String kind = clip.optString("kind");
            JSONObject e = new JSONObject().put("kind", kind).put("at", clip.optLong("at", System.currentTimeMillis())).put("sent", false);
            byte[] content;
            byte[] image = null;
            if ("text".equals(kind)) {
                String text = clip.optString("text", "");
                if (text.trim().isEmpty()) return null;
                e.put("text", text);
                String html = clip.isNull("html") ? "" : clip.optString("html", "");
                if (!html.isEmpty()) e.put("html", html);
                content = text.getBytes(StandardCharsets.UTF_8);
            } else if ("image".equals(kind)) {
                String ext = ClipProvider.extensionOf(clip.optString("mime"));
                if (ext == null) return null;
                image = android.util.Base64.decode(clip.optString("base64", ""), android.util.Base64.DEFAULT);
                if (image.length == 0) return null;
                e.put("mime", clip.optString("mime"));
                content = image;
            } else {
                return null;
            }
            String id = idOf(kind, content);
            e.put("id", id);
            JSONArray old = list(c);
            JSONArray next = new JSONArray();
            next.put(e);
            for (int i = 0; i < old.length(); i++) {
                JSONObject o = old.optJSONObject(i);
                if (o == null) continue;
                if (id.equals(o.optString("id"))) {
                    // the same copy again: to the top, still marked sent if it was, keeping its picture file
                    e.put("sent", o.optBoolean("sent", false));
                    if (o.has("file")) e.put("file", o.optString("file"));
                    continue;
                }
                if (next.length() < MAX) next.put(o);
                else drop(c, o);
            }
            if (image != null && !e.has("file")) {
                String name = id + "." + ClipProvider.extensionOf(clip.optString("mime"));
                try (FileOutputStream out = new FileOutputStream(new File(dir(c), name))) {
                    out.write(image);
                }
                e.put("file", name);
            }
            save(c, next);
            return e;
        } catch (Exception ex) {
            return null;
        }
    }

    private static void drop(Context c, JSONObject o) {
        String f = o.optString("file", "");
        if (!f.isEmpty() && f.matches("[a-z0-9]+\\.[a-z]+")) new File(dir(c), f).delete();
    }

    /** the picture of an entry, or null */
    static File fileOf(Context c, JSONObject e) {
        String f = e == null ? "" : e.optString("file", "");
        if (f.isEmpty() || !f.matches("[a-z0-9]+\\.[a-z]+")) return null;
        File file = new File(dir(c), f);
        return file.isFile() ? file : null;
    }

    static synchronized void markSent(Context c, String id) {
        try {
            JSONArray a = list(c);
            for (int i = 0; i < a.length(); i++) {
                JSONObject o = a.optJSONObject(i);
                if (o != null && id.equals(o.optString("id"))) o.put("sent", true);
            }
            save(c, a);
        } catch (Exception e) {
            // not marked: it may be offered once more
        }
    }

    /** the entry as PhoneClip.write and ClipLink.send take it (pictures as base64), or null */
    static JSONObject asClip(Context c, JSONObject e) {
        try {
            if ("text".equals(e.optString("kind"))) {
                JSONObject o = new JSONObject().put("kind", "text").put("text", e.optString("text")).put("at", e.optLong("at"));
                if (e.has("html")) o.put("html", e.optString("html"));
                return o;
            }
            File f = fileOf(c, e);
            if (f == null) return null;
            byte[] b = java.nio.file.Files.readAllBytes(f.toPath());
            return new JSONObject().put("kind", "image").put("mime", e.optString("mime")).put("at", e.optLong("at"))
                .put("base64", android.util.Base64.encodeToString(b, android.util.Base64.NO_WRAP));
        } catch (Exception ex) {
            return null;
        }
    }
}
