package com.appbuilder.personal.phone;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;

import java.io.File;
import java.io.FileNotFoundException;
import java.util.Arrays;

/**
 * The images PA Studio puts on the phone's clipboard (a picture copied on the computer: PhoneClip.write). Other apps
 * read them through this provider when they paste: it is not exported, and the clipboard grants a reader access to the
 * one image on it. Read only; only files of cache/clips/ named by this app; the newest few are kept.
 */
public class ClipProvider extends ContentProvider {
    private static final String DIR = "clips";
    private static final int KEEP = 3;

    static String authority(Context c) {
        return c.getPackageName() + ".clips";
    }

    static String extensionOf(String mime) {
        switch (mime == null ? "" : mime) {
            case "image/png": return "png";
            case "image/jpeg": return "jpg";
            case "image/gif": return "gif";
            case "image/webp": return "webp";
            default: return null;
        }
    }

    private static String mimeOf(String name) {
        if (name.endsWith(".png")) return "image/png";
        if (name.endsWith(".jpg")) return "image/jpeg";
        if (name.endsWith(".gif")) return "image/gif";
        if (name.endsWith(".webp")) return "image/webp";
        return null;
    }

    /** a new file for an image; older ones beyond the newest few are removed */
    static File newFile(Context c, String ext) {
        File dir = new File(c.getCacheDir(), DIR);
        //noinspection ResultOfMethodCallIgnored
        dir.mkdirs();
        File[] old = dir.listFiles();
        if (old != null && old.length >= KEEP) {
            Arrays.sort(old, (a, b) -> Long.compare(a.lastModified(), b.lastModified()));
            for (int i = 0; i <= old.length - KEEP; i++) //noinspection ResultOfMethodCallIgnored
                old[i].delete();
        }
        return new File(dir, "clip-" + System.currentTimeMillis() + "." + ext);
    }

    static Uri uriOf(Context c, File f) {
        return new Uri.Builder().scheme("content").authority(authority(c)).appendPath(f.getName()).build();
    }

    /** the file of an address, only a name this app gives (clip-<digits>.<image type>) in its own folder */
    private File fileOf(Uri uri) throws FileNotFoundException {
        String name = uri.getLastPathSegment();
        if (name == null || !name.matches("clip-[0-9]{1,20}\\.(png|jpg|gif|webp)") || uri.getPathSegments().size() != 1) throw new FileNotFoundException();
        File f = new File(new File(getContext().getCacheDir(), DIR), name);
        if (!f.isFile()) throw new FileNotFoundException();
        return f;
    }

    @Override public boolean onCreate() { return true; }

    @Override public String getType(Uri uri) {
        String name = uri.getLastPathSegment();
        return name == null ? null : mimeOf(name);
    }

    @Override public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
        if (!"r".equals(mode)) throw new SecurityException("read only");
        return ParcelFileDescriptor.open(fileOf(uri), ParcelFileDescriptor.MODE_READ_ONLY);
    }

    @Override public Cursor query(Uri uri, String[] projection, String selection, String[] args, String sort) {
        File f;
        try {
            f = fileOf(uri);
        } catch (FileNotFoundException e) {
            return null;
        }
        MatrixCursor c = new MatrixCursor(new String[] { OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE });
        c.addRow(new Object[] { f.getName(), f.length() });
        return c;
    }

    @Override public Uri insert(Uri uri, ContentValues values) { throw new UnsupportedOperationException(); }
    @Override public int delete(Uri uri, String selection, String[] args) { throw new UnsupportedOperationException(); }
    @Override public int update(Uri uri, ContentValues values, String selection, String[] args) { throw new UnsupportedOperationException(); }
}
