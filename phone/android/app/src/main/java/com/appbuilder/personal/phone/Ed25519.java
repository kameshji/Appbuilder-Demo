package com.appbuilder.personal.phone;

import java.math.BigInteger;
import java.security.MessageDigest;

/**
 * Ed25519 signatures (RFC 8032), for the requests this phone sends to the cloud gateway. Written here because Android
 * offers Ed25519 only from version 13 and the app has no library; checked against the RFC's test vectors and against
 * signatures made by the computer's own code (Ed25519Test).
 *
 * Only what the app needs: the public key of a 32-byte seed, signing (requests to the gateway), and verifying (the
 * owner's signature on an update, Updates.java). The arithmetic uses BigInteger and is not constant-time: someone who
 * can measure this phone's processor very closely while it signs could learn about the key. The key only signs
 * requests to the gateway; it opens no data. Verifying uses no secret.
 */
final class Ed25519 {
    private static final BigInteger P = BigInteger.ONE.shiftLeft(255).subtract(BigInteger.valueOf(19));
    private static final BigInteger L = BigInteger.ONE.shiftLeft(252).add(new BigInteger("27742317777372353535851937790883648493"));
    private static final BigInteger D = BigInteger.valueOf(-121665).multiply(BigInteger.valueOf(121666).modInverse(P)).mod(P);
    private static final BigInteger D2 = D.shiftLeft(1).mod(P);
    private static final BigInteger SQRT_M1 = BigInteger.valueOf(2).modPow(P.subtract(BigInteger.ONE).shiftRight(2), P);
    private static final BigInteger[] BASE = basePoint();
    private static final BigInteger[] ZERO = { BigInteger.ZERO, BigInteger.ONE, BigInteger.ONE, BigInteger.ZERO };

    private Ed25519() {}

    private static BigInteger[] basePoint() {
        BigInteger y = BigInteger.valueOf(4).multiply(BigInteger.valueOf(5).modInverse(P)).mod(P);
        // x^2 = (y^2 - 1) / (d y^2 + 1); the base point has the even x
        BigInteger y2 = y.multiply(y).mod(P);
        BigInteger x2 = y2.subtract(BigInteger.ONE).multiply(D.multiply(y2).add(BigInteger.ONE).modInverse(P)).mod(P);
        BigInteger x = x2.modPow(P.add(BigInteger.valueOf(3)).shiftRight(3), P);
        if (!x.multiply(x).subtract(x2).mod(P).equals(BigInteger.ZERO)) x = x.multiply(SQRT_M1).mod(P);
        if (x.testBit(0)) x = P.subtract(x);
        return new BigInteger[] { x, y, BigInteger.ONE, x.multiply(y).mod(P) };
    }

    /** extended coordinates (X, Y, Z, T) with x = X/Z, y = Y/Z, xy = T/Z */
    private static BigInteger[] add(BigInteger[] p, BigInteger[] q) {
        BigInteger a = p[1].subtract(p[0]).multiply(q[1].subtract(q[0])).mod(P);
        BigInteger b = p[1].add(p[0]).multiply(q[1].add(q[0])).mod(P);
        BigInteger c = p[3].multiply(D2).mod(P).multiply(q[3]).mod(P);
        BigInteger d = p[2].shiftLeft(1).multiply(q[2]).mod(P);
        BigInteger e = b.subtract(a);
        BigInteger f = d.subtract(c);
        BigInteger g = d.add(c);
        BigInteger h = b.add(a);
        return new BigInteger[] { e.multiply(f).mod(P), g.multiply(h).mod(P), f.multiply(g).mod(P), e.multiply(h).mod(P) };
    }

    private static BigInteger[] multiply(BigInteger s, BigInteger[] point) {
        BigInteger[] r = ZERO;
        BigInteger[] q = point;
        for (int i = 0; i < s.bitLength(); i++) {
            if (s.testBit(i)) r = add(r, q);
            q = add(q, q);
        }
        return r;
    }

    private static byte[] encode(BigInteger[] p) {
        BigInteger zi = p[2].modInverse(P);
        BigInteger x = p[0].multiply(zi).mod(P);
        BigInteger y = p[1].multiply(zi).mod(P);
        byte[] out = little(y, 32);
        if (x.testBit(0)) out[31] |= (byte) 0x80;
        return out;
    }

    private static byte[] little(BigInteger v, int length) {
        byte[] big = v.toByteArray();
        byte[] out = new byte[length];
        for (int i = 0; i < length && i < big.length; i++) out[i] = big[big.length - 1 - i];
        return out;
    }

    private static BigInteger fromLittle(byte[] b, int from, int length) {
        byte[] big = new byte[length + 1];
        for (int i = 0; i < length; i++) big[length - i] = b[from + i];
        return new BigInteger(big);
    }

    private static byte[] sha512(byte[]... parts) {
        try {
            MessageDigest md = MessageDigest.getInstance("SHA-512");
            for (byte[] p : parts) md.update(p);
            return md.digest();
        } catch (Exception e) {
            throw new IllegalStateException(e);
        }
    }

    /** the secret number of a seed: the first half of its hash, with the bits the RFC fixes */
    private static BigInteger secret(byte[] h) {
        byte[] a = new byte[32];
        System.arraycopy(h, 0, a, 0, 32);
        a[0] &= (byte) 248;
        a[31] &= 127;
        a[31] |= 64;
        return fromLittle(a, 0, 32);
    }

    private static void seedOnly(byte[] seed) {
        if (seed == null || seed.length != 32) throw new IllegalArgumentException("An Ed25519 seed is 32 bytes.");
    }

    /** the 32-byte public key of a 32-byte seed */
    static byte[] publicKey(byte[] seed) {
        seedOnly(seed);
        return encode(multiply(secret(sha512(seed)), BASE));
    }

    /** the point of an encoded public key or R, or null when the bytes are not a point of the curve */
    private static BigInteger[] decode(byte[] b) {
        if (b == null || b.length != 32) return null;
        byte[] c = b.clone();
        boolean odd = (c[31] & 0x80) != 0;
        c[31] &= 0x7f;
        BigInteger y = fromLittle(c, 0, 32);
        if (y.compareTo(P) >= 0) return null;
        BigInteger y2 = y.multiply(y).mod(P);
        BigInteger x2 = y2.subtract(BigInteger.ONE).multiply(D.multiply(y2).add(BigInteger.ONE).modInverse(P)).mod(P);
        BigInteger x = x2.modPow(P.add(BigInteger.valueOf(3)).shiftRight(3), P);
        if (!x.multiply(x).subtract(x2).mod(P).equals(BigInteger.ZERO)) x = x.multiply(SQRT_M1).mod(P);
        if (!x.multiply(x).subtract(x2).mod(P).equals(BigInteger.ZERO)) return null;
        if (x.signum() == 0 && odd) return null;
        if (x.testBit(0) != odd) x = P.subtract(x);
        return new BigInteger[] { x, y, BigInteger.ONE, x.multiply(y).mod(P) };
    }

    /** is this the signature of this message by the owner of this 32-byte public key (RFC 8032, 5.1.7) */
    static boolean verify(byte[] publicKey, byte[] message, byte[] signature) {
        if (signature == null || signature.length != 64 || message == null) return false;
        BigInteger[] a = decode(publicKey);
        if (a == null) return false;
        byte[] r = new byte[32];
        System.arraycopy(signature, 0, r, 0, 32);
        if (decode(r) == null) return false;
        BigInteger s = fromLittle(signature, 32, 32);
        if (s.compareTo(L) >= 0) return false;
        BigInteger k = fromLittle(sha512(r, publicKey, message), 0, 64).mod(L);
        BigInteger[] minusA = { P.subtract(a[0]).mod(P), a[1], a[2], P.subtract(a[3]).mod(P) };
        // [s]B - [k]A must be R
        return MessageDigest.isEqual(encode(add(multiply(s, BASE), multiply(k, minusA))), r);
    }

    /** the 64-byte signature of a message */
    static byte[] sign(byte[] seed, byte[] message) {
        seedOnly(seed);
        byte[] h = sha512(seed);
        BigInteger a = secret(h);
        byte[] pub = encode(multiply(a, BASE));
        byte[] prefix = new byte[32];
        System.arraycopy(h, 32, prefix, 0, 32);
        BigInteger r = fromLittle(sha512(prefix, message), 0, 64).mod(L);
        byte[] bigR = encode(multiply(r, BASE));
        BigInteger k = fromLittle(sha512(bigR, pub, message), 0, 64).mod(L);
        byte[] s = little(r.add(k.multiply(a)).mod(L), 32);
        byte[] out = new byte[64];
        System.arraycopy(bigR, 0, out, 0, 32);
        System.arraycopy(s, 0, out, 32, 32);
        return out;
    }
}
