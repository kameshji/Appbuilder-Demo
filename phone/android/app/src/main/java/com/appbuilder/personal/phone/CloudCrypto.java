package com.appbuilder.personal.phone;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Base64;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * What this phone and the computer must do byte for byte the same when they use the cloud gateway. The computer's
 * side is server/core/cloud/gateway-sign.ts and mail-seal.ts; CloudCryptoTest holds values made by that code.
 *
 *  - A request to the gateway is signed over: appbuilder-gateway-v1 / the gateway's address / METHOD / path with
 *    query / time in seconds / a nonce / SHA-256 of the body.
 *  - A piece of mail is AES-256-GCM over its content with the key this phone shares with the computer; the seal also
 *    covers sender, receiver and number. The gateway never gets that key.
 */
final class CloudCrypto {
    private static final SecureRandom RANDOM = new SecureRandom();

    private CloudCrypto() {}

    static String b64u(byte[] bytes) {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(bytes);
    }

    /** strict: null for anything that is not base64url without padding */
    static byte[] fromB64u(String text) {
        if (text == null || text.isEmpty() || !text.matches("[A-Za-z0-9_-]+")) return null;
        try {
            byte[] raw = Base64.getUrlDecoder().decode(text);
            return b64u(raw).equals(text) ? raw : null;
        } catch (IllegalArgumentException e) {
            return null;
        }
    }

    static byte[] random(int n) {
        byte[] b = new byte[n];
        RANDOM.nextBytes(b);
        return b;
    }

    static String hex(byte[] bytes) {
        StringBuilder s = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) s.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return s.toString();
    }

    static byte[] sha256(byte[] bytes) {
        try {
            return MessageDigest.getInstance("SHA-256").digest(bytes);
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** the id the gateway gives a device: made from its public key (base64url) */
    static String deviceId(String publicKeyB64u) {
        return "dev_" + hex(sha256(publicKeyB64u.getBytes(StandardCharsets.UTF_8))).substring(0, 24);
    }

    static String signedText(String audience, String method, String uri, String time, String nonce, byte[] body) {
        return String.join("\n", "appbuilder-gateway-v1", audience, method, uri, time, nonce, hex(sha256(body)));
    }

    /** the four headers of a signed request: device, time, nonce, signature (in this order) */
    static String[] signRequest(byte[] seed, String audience, String method, String uri, byte[] body, long nowMs) {
        String time = String.valueOf(nowMs / 1000);
        String nonce = b64u(random(18));
        String publicKey = b64u(Ed25519.publicKey(seed));
        byte[] signature = Ed25519.sign(seed, signedText(audience, method, uri, time, nonce, body).getBytes(StandardCharsets.UTF_8));
        return new String[] { deviceId(publicKey), time, nonce, b64u(signature) };
    }

    private static byte[] bound(String from, String to, long seq) {
        if (seq < 1) throw new IllegalArgumentException("The number of a piece of mail starts at 1.");
        return ("appbuilder-mail-v1\n" + from + "\n" + to + "\n" + seq).getBytes(StandardCharsets.UTF_8);
    }

    private static SecretKeySpec key(String syncKeyB64u) {
        byte[] k = fromB64u(syncKeyB64u);
        if (k == null || k.length != 32) throw new IllegalArgumentException("A sync key is 32 bytes.");
        return new SecretKeySpec(k, "AES");
    }

    /** base64url of: version byte 1 | 12 random bytes | ciphertext | 16-byte tag */
    static String seal(String syncKeyB64u, String from, String to, long seq, String contentJson) throws Exception {
        byte[] iv = random(12);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key(syncKeyB64u), new GCMParameterSpec(128, iv));
        c.updateAAD(bound(from, to, seq));
        byte[] body = c.doFinal(contentJson.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[1 + 12 + body.length];
        out[0] = 1;
        System.arraycopy(iv, 0, out, 1, 12);
        System.arraycopy(body, 0, out, 13, body.length);
        return b64u(out);
    }

    /** the content, or null: another key, changed, or made for another sender, receiver or number */
    static String open(String syncKeyB64u, String from, String to, long seq, String sealed) {
        try {
            byte[] raw = fromB64u(sealed);
            if (raw == null || raw.length < 1 + 12 + 16 || raw[0] != 1) return null;
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, key(syncKeyB64u), new GCMParameterSpec(128, raw, 1, 12));
            c.updateAAD(bound(from, to, seq));
            return new String(c.doFinal(raw, 13, raw.length - 13), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }
}
