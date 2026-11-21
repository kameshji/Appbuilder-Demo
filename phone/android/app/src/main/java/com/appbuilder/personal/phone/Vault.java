package com.appbuilder.personal.phone;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * What this phone keeps about its pairing: the computer's address, the pin of its certificate, this phone's device id
 * and name, and the device token. The token is stored encrypted with a key that lives in the phone's keystore and
 * cannot be read out of it; the web pages never see the token. The app's data is excluded from backups (manifest).
 */
final class Vault implements Cloud.Store {
    private static final String PREFS = "pairing";
    private static final String KEY_ALIAS = "appbuilder.personal.device";
    private final SharedPreferences prefs;

    Vault(Context context) {
        prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    boolean paired() {
        return !origin().isEmpty() && !pin().isEmpty() && !deviceId().isEmpty() && prefs.contains("token");
    }
    String origin() { return prefs.getString("origin", ""); }
    String pin() { return Door.cleanFingerprint(prefs.getString("pin", "")); }
    String deviceId() { return prefs.getString("deviceId", ""); }
    String name() { return prefs.getString("name", ""); }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (ks.containsAlias(KEY_ALIAS)) return ((KeyStore.SecretKeyEntry) ks.getEntry(KEY_ALIAS, null)).getSecretKey();
        KeyGenerator g = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
        g.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE).setKeySize(256).build());
        return g.generateKey();
    }

    /** a text encrypted with the keystore key */
    private String seal(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(c.getIV(), Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }
    /** "" when it cannot be read */
    private String open(String sealed) {
        try {
            String[] p = sealed.split(":");
            if (p.length != 2) return "";
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, Base64.decode(p[0], Base64.NO_WRAP)));
            return new String(c.doFinal(Base64.decode(p[1], Base64.NO_WRAP)), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    void save(String origin, String pin, String deviceId, String name, String token) throws Exception {
        prefs.edit().putString("origin", origin).putString("pin", Door.cleanFingerprint(pin)).putString("deviceId", deviceId).putString("name", name).putString("token", seal(token)).commit();
    }

    /** the device token, or "" when it cannot be read (then the phone must be paired again) */
    String token() {
        return open(prefs.getString("token", ""));
    }

    /**
     * The key of what the pages keep on this phone for offline use (entries that wait, kept rows), as the page offered
     * it while connected. Kept encrypted like the token, so the app can start without the computer.
     */
    void keepOfflineKey(String keyRecord) {
        try {
            String clean = Door.cleanKeyRecord(keyRecord);
            if (!clean.isEmpty()) prefs.edit().putString("offlineKey", seal(clean)).apply();
        } catch (Exception e) {
            // without it the app needs the computer to start, as before
        }
    }
    String offlineKey() {
        return Door.cleanKeyRecord(open(prefs.getString("offlineKey", "")));
    }

    /** the computer was reached with this phone's session just now */
    void contact(long nowMs) {
        prefs.edit().putLong("lastContact", nowMs).apply();
    }
    long lastContact() {
        return prefs.getLong("lastContact", 0);
    }

    /* what the phone keeps for the cloud (Cloud.Store): addresses and counts in clear, keys encrypted like the token */
    @Override public String get(String name) { return prefs.getString(name, ""); }
    @Override public void put(String name, String value) { prefs.edit().putString(name, value).commit(); }
    @Override public String secret(String name) { return open(prefs.getString(name, "")); }
    @Override public void putSecret(String name, String value) {
        try {
            prefs.edit().putString(name, seal(value)).commit();
        } catch (Exception e) {
            // not kept: the cloud is not used until it can be
            prefs.edit().remove(name).commit();
        }
    }
    @Override public void remove(String name) { prefs.edit().remove(name).commit(); }

    /** the pairing is over: nothing of it stays on the phone */
    void clear() {
        prefs.edit().clear().commit();
        try {
            KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
            ks.load(null);
            ks.deleteEntry(KEY_ALIAS);
        } catch (Exception e) {
            // the key is useless without the stored token
        }
    }
}
