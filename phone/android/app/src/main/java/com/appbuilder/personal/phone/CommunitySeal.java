package com.appbuilder.personal.phone;

import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.interfaces.ECPublicKey;
import java.security.spec.ECFieldFp;
import java.security.spec.ECGenParameterSpec;
import java.security.spec.ECParameterSpec;
import java.security.spec.ECPoint;
import java.security.spec.ECPrivateKeySpec;
import java.security.spec.ECPublicKeySpec;
import java.security.spec.EllipticCurve;
import java.util.Arrays;

import javax.crypto.Cipher;
import javax.crypto.KeyAgreement;
import javax.crypto.Mac;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

/**
 * The community's sealing on the phone: what the gateway carries and must not read. The computer's side, and the
 * reference for every byte here, is server/core/community/seal.ts; CommunitySealTest opens what that code sealed, and
 * the computer's phone-vectors.test.ts opens what this code sealed.
 *
 *  1. The box key: this phone's key for encryption only (ECDH P-256). Public half: the 65-byte uncompressed point,
 *     base64url. Private half: the number itself, base64url (1 to 32 bytes, as Node gives it). The public half is
 *     signed with the phone's device key (Ed25519) over  pf-box-v1 \n device id \n box key.
 *  2. A conversation key (32 bytes) sealed for ONE device: a throw-away ECDH key, the shared secret through
 *     HKDF-SHA-256 (salt: throw-away public key then the receiver's public key; info: pf-key-v1 \n conversation \n
 *     epoch \n device) into a wrapping key, AES-256-GCM with the same text as what the seal also covers.
 *       base64url of  1 | 65 bytes throw-away public key | 12 random bytes | 32 bytes sealed | 16-byte tag
 *  3. A message: AES-256-GCM with the conversation key over the UTF-8 JSON of its content; the seal also covers
 *     pf-msg-v1 \n conversation \n sender \n epoch \n the message's own id.
 *       base64url of  1 | 12 random bytes | sealed content | 16-byte tag
 *
 * Nothing but what Java and Android have themselves (java.security, javax.crypto).
 */
final class CommunitySeal {
    static final int CONVERSATION_KEY_BYTES = 32;
    private static final int POINT = 65;
    private static final int SEALED_KEY = 1 + POINT + 12 + CONVERSATION_KEY_BYTES + 16;
    private static ECParameterSpec curve;

    private CommunitySeal() {}

    /* ------------------------------------------------------------------ the curve */

    private static KeyPair newPair() throws Exception {
        KeyPairGenerator g = KeyPairGenerator.getInstance("EC");
        g.initialize(new ECGenParameterSpec("secp256r1"));
        return g.generateKeyPair();
    }

    /** the curve's numbers, taken from a key the platform made */
    private static synchronized ECParameterSpec curve() throws Exception {
        if (curve == null) curve = ((ECPublicKey) newPair().getPublic()).getParams();
        return curve;
    }

    private static byte[] fixed(BigInteger v, int length) {
        byte[] raw = v.toByteArray();
        byte[] out = new byte[length];
        int from = Math.max(0, raw.length - length);
        int n = raw.length - from;
        for (int i = 0; i < from; i++) if (raw[i] != 0) throw new IllegalArgumentException("too large");
        System.arraycopy(raw, from, out, length - n, n);
        return out;
    }

    private static byte[] encodePoint(PublicKey key) {
        ECPoint w = ((ECPublicKey) key).getW();
        byte[] out = new byte[POINT];
        out[0] = 4;
        System.arraycopy(fixed(w.getAffineX(), 32), 0, out, 1, 32);
        System.arraycopy(fixed(w.getAffineY(), 32), 0, out, 33, 32);
        return out;
    }

    /** a public key from its 65 bytes; refuses anything that is not a point of the curve */
    private static PublicKey publicKey(byte[] raw) throws Exception {
        if (raw == null || raw.length != POINT || raw[0] != 4) throw new IllegalArgumentException("not a public key");
        ECParameterSpec params = curve();
        BigInteger x = new BigInteger(1, Arrays.copyOfRange(raw, 1, 33));
        BigInteger y = new BigInteger(1, Arrays.copyOfRange(raw, 33, 65));
        EllipticCurve c = params.getCurve();
        BigInteger p = ((ECFieldFp) c.getField()).getP();
        if (x.compareTo(p) >= 0 || y.compareTo(p) >= 0) throw new IllegalArgumentException("not a public key");
        BigInteger right = x.pow(3).add(c.getA().multiply(x)).add(c.getB()).mod(p);
        if (!y.multiply(y).mod(p).equals(right)) throw new IllegalArgumentException("not on the curve");
        return KeyFactory.getInstance("EC").generatePublic(new ECPublicKeySpec(new ECPoint(x, y), params));
    }

    private static PrivateKey privateKey(String b64u) throws Exception {
        byte[] raw = CloudCrypto.fromB64u(b64u);
        if (raw == null || raw.length < 1 || raw.length > 32) throw new IllegalArgumentException("not a private key");
        ECParameterSpec params = curve();
        BigInteger s = new BigInteger(1, raw);
        if (s.signum() <= 0 || s.compareTo(params.getOrder()) >= 0) throw new IllegalArgumentException("not a private key");
        return KeyFactory.getInstance("EC").generatePrivate(new ECPrivateKeySpec(s, params));
    }

    private static byte[] shared(PrivateKey mine, PublicKey theirs) throws Exception {
        KeyAgreement a = KeyAgreement.getInstance("ECDH");
        a.init(mine);
        a.doPhase(theirs, true);
        return a.generateSecret();
    }

    /* ------------------------------------------------------------------ the box key */

    /** a new box key: { public half, private half }, both base64url */
    static String[] newBoxKey() {
        try {
            KeyPair pair = newPair();
            byte[] s = ((java.security.interfaces.ECPrivateKey) pair.getPrivate()).getS().toByteArray();
            int from = 0;
            while (from < s.length - 1 && s[from] == 0) from++;
            return new String[] { CloudCrypto.b64u(encodePoint(pair.getPublic())), CloudCrypto.b64u(Arrays.copyOfRange(s, from, s.length)) };
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /**
     * Does the private half belong to the public half (a kept key that was damaged or mixed up). Asked of the
     * platform's own ECDH: with a throw-away key T, the secret of (private half, T's public) equals the secret of
     * (T's private, public half) exactly when the public half is the private half's own point.
     */
    static boolean boxKeyIsWhole(String publicKey, String privateKey) {
        try {
            PublicKey pub = publicKey(CloudCrypto.fromB64u(publicKey));
            PrivateKey priv = privateKey(privateKey);
            KeyPair t = newPair();
            return java.security.MessageDigest.isEqual(shared(priv, t.getPublic()), shared(t.getPrivate(), pub));
        } catch (Exception e) {
            return false;
        }
    }

    /** what the signature of a box key covers (conversation.php: pc_box_text) */
    static String boxKeyText(String deviceId, String boxPublicKey) {
        return "pf-box-v1\n" + deviceId + "\n" + boxPublicKey;
    }

    /** the device says: this box key is mine */
    static String signBoxKey(byte[] deviceSeed, String boxPublicKey) {
        String device = CloudCrypto.deviceId(CloudCrypto.b64u(Ed25519.publicKey(deviceSeed)));
        return CloudCrypto.b64u(Ed25519.sign(deviceSeed, boxKeyText(device, boxPublicKey).getBytes(StandardCharsets.UTF_8)));
    }

    /** is this box key signed by the device with this identity key, and is that the device with this id */
    static boolean boxKeyIsOf(String deviceId, String devicePublicKey, String boxPublicKey, String signature) {
        try {
            if (deviceId == null || devicePublicKey == null || boxPublicKey == null) return false;
            byte[] pub = CloudCrypto.fromB64u(devicePublicKey);
            byte[] sig = CloudCrypto.fromB64u(signature);
            if (pub == null || pub.length != 32 || sig == null || sig.length != 64) return false;
            if (!CloudCrypto.deviceId(devicePublicKey).equals(deviceId)) return false;
            return Ed25519.verify(pub, boxKeyText(deviceId, boxPublicKey).getBytes(StandardCharsets.UTF_8), sig);
        } catch (Exception e) {
            return false;
        }
    }

    /* ------------------------------------------------------------------ the conversation key, for one device */

    static byte[] newConversationKey() {
        return CloudCrypto.random(CONVERSATION_KEY_BYTES);
    }

    private static byte[] keyInfo(String conversation, long epoch, String device) {
        return ("pf-key-v1\n" + conversation + "\n" + epoch + "\n" + device).getBytes(StandardCharsets.UTF_8);
    }

    private static byte[] hmac(byte[] key, byte[]... parts) throws Exception {
        Mac m = Mac.getInstance("HmacSHA256");
        m.init(new SecretKeySpec(key, "HmacSHA256"));
        for (byte[] p : parts) m.update(p);
        return m.doFinal();
    }

    /** HKDF-SHA-256 (RFC 5869), 32 bytes out: extract with the salt, then one round of expand */
    static byte[] hkdf32(byte[] secret, byte[] salt, byte[] info) throws Exception {
        byte[] prk = hmac(salt, secret);
        return hmac(prk, info, new byte[] { 1 });
    }

    private static SecretKeySpec wrappingKey(byte[] shared, byte[] throwAway, byte[] receiver, byte[] info) throws Exception {
        byte[] salt = new byte[throwAway.length + receiver.length];
        System.arraycopy(throwAway, 0, salt, 0, throwAway.length);
        System.arraycopy(receiver, 0, salt, throwAway.length, receiver.length);
        return new SecretKeySpec(hkdf32(shared, salt, info), "AES");
    }

    /** the conversation key sealed for the device with this box key */
    static String sealKey(byte[] key, String receiverBoxKey, String conversation, long epoch, String device) throws Exception {
        if (key == null || key.length != CONVERSATION_KEY_BYTES) throw new IllegalArgumentException("A conversation key is 32 bytes.");
        byte[] receiver = CloudCrypto.fromB64u(receiverBoxKey);
        PublicKey to = publicKey(receiver);
        KeyPair t = newPair();
        byte[] throwAway = encodePoint(t.getPublic());
        byte[] iv = CloudCrypto.random(12);
        byte[] info = keyInfo(conversation, epoch, device);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, wrappingKey(shared(t.getPrivate(), to), throwAway, receiver, info), new GCMParameterSpec(128, iv));
        c.updateAAD(info);
        byte[] sealed = c.doFinal(key);
        byte[] out = new byte[SEALED_KEY];
        out[0] = 1;
        System.arraycopy(throwAway, 0, out, 1, POINT);
        System.arraycopy(iv, 0, out, 1 + POINT, 12);
        System.arraycopy(sealed, 0, out, 1 + POINT + 12, sealed.length);
        return CloudCrypto.b64u(out);
    }

    /** the conversation key, or null: another device, another conversation or epoch, changed */
    static byte[] openKey(String boxPublicKey, String boxPrivateKey, String sealed, String conversation, long epoch, String device) {
        try {
            byte[] raw = CloudCrypto.fromB64u(sealed);
            if (raw == null || raw.length != SEALED_KEY || raw[0] != 1) return null;
            byte[] throwAway = Arrays.copyOfRange(raw, 1, 1 + POINT);
            byte[] mine = CloudCrypto.fromB64u(boxPublicKey);
            if (mine == null || mine.length != POINT) return null;
            byte[] info = keyInfo(conversation, epoch, device);
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, wrappingKey(shared(privateKey(boxPrivateKey), publicKey(throwAway)), throwAway, mine, info), new GCMParameterSpec(128, raw, 1 + POINT, 12));
            c.updateAAD(info);
            byte[] key = c.doFinal(raw, 1 + POINT + 12, raw.length - 1 - POINT - 12);
            return key.length == CONVERSATION_KEY_BYTES ? key : null;
        } catch (Exception e) {
            return null;
        }
    }

    /* ------------------------------------------------------------------ a message */

    private static byte[] messageInfo(String conversation, String sender, long epoch, String clientId) {
        return ("pf-msg-v1\n" + conversation + "\n" + sender + "\n" + epoch + "\n" + clientId).getBytes(StandardCharsets.UTF_8);
    }

    /** a message's own id: what makes sending it twice harmless */
    static String newClientId() {
        return CloudCrypto.b64u(CloudCrypto.random(15));
    }

    /** contentJson: the JSON text of the content */
    static String sealMessage(byte[] key, String conversation, String sender, long epoch, String clientId, String contentJson) throws Exception {
        if (key == null || key.length != CONVERSATION_KEY_BYTES) throw new IllegalArgumentException("A conversation key is 32 bytes.");
        byte[] iv = CloudCrypto.random(12);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, iv));
        c.updateAAD(messageInfo(conversation, sender, epoch, clientId));
        byte[] sealed = c.doFinal(contentJson.getBytes(StandardCharsets.UTF_8));
        byte[] out = new byte[1 + 12 + sealed.length];
        out[0] = 1;
        System.arraycopy(iv, 0, out, 1, 12);
        System.arraycopy(sealed, 0, out, 13, sealed.length);
        return CloudCrypto.b64u(out);
    }

    /** the JSON text of the content, or null: another key, changed, another conversation, sender, epoch or id */
    static String openMessage(byte[] key, String conversation, String sender, long epoch, String clientId, String sealed) {
        try {
            byte[] raw = CloudCrypto.fromB64u(sealed);
            if (key == null || key.length != CONVERSATION_KEY_BYTES || raw == null || raw.length < 1 + 12 + 16 || raw[0] != 1) return null;
            Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
            c.init(Cipher.DECRYPT_MODE, new SecretKeySpec(key, "AES"), new GCMParameterSpec(128, raw, 1, 12));
            c.updateAAD(messageInfo(conversation, sender, epoch, clientId));
            return new String(c.doFinal(raw, 13, raw.length - 13), StandardCharsets.UTF_8);
        } catch (Exception e) {
            return null;
        }
    }
}
