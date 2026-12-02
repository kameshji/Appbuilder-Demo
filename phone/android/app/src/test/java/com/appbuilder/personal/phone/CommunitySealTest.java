package com.appbuilder.personal.phone;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;

/**
 * The community's sealing is written twice: on the computer (server/core/community/seal.ts) and here (CommunitySeal).
 * Both must read what the other writes.
 *  - src/test/resources/community-vectors.json holds things sealed by seal.ts with the keys to open them: opened here.
 *  - build/community-from-java.json is written here with things sealed by this code; the computer's test
 *    (server/core/community/phone-vectors.test.ts) opens them with seal.ts.
 */
public class CommunitySealTest {
    /** the app module's directory, wherever the tests were started from */
    static File moduleDir() {
        File here = new File(System.getProperty("user.dir", ".")).getAbsoluteFile();
        for (File d = here; d != null; d = d.getParentFile()) {
            for (String below : new String[] { "", "app", "phone/android/app" }) {
                File m = below.isEmpty() ? d : new File(d, below);
                if (new File(m, "src/test/resources/community-vectors.json").isFile()) return m;
            }
        }
        throw new IllegalStateException("The app module was not found from " + here);
    }

    static JSONObject vectors() throws Exception {
        byte[] raw;
        try (InputStream in = CommunitySealTest.class.getResourceAsStream("/community-vectors.json")) {
            if (in != null) {
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                for (int n; (n = in.read(buf)) > 0;) out.write(buf, 0, n);
                raw = out.toByteArray();
            } else {
                raw = Files.readAllBytes(new File(moduleDir(), "src/test/resources/community-vectors.json").toPath());
            }
        }
        return new JSONObject(new String(raw, StandardCharsets.UTF_8));
    }

    /** the same JSON value, whatever the order of the members (written with what Android's org.json has too) */
    private static boolean same(Object a, Object b) throws Exception {
        if (a instanceof JSONObject && b instanceof JSONObject) {
            JSONObject x = (JSONObject) a;
            JSONObject y = (JSONObject) b;
            if (x.length() != y.length()) return false;
            for (java.util.Iterator<String> i = x.keys(); i.hasNext();) {
                String k = i.next();
                if (!y.has(k) || !same(x.get(k), y.get(k))) return false;
            }
            return true;
        }
        if (a instanceof JSONArray && b instanceof JSONArray) {
            JSONArray x = (JSONArray) a;
            JSONArray y = (JSONArray) b;
            if (x.length() != y.length()) return false;
            for (int i = 0; i < x.length(); i++) if (!same(x.get(i), y.get(i))) return false;
            return true;
        }
        if (a instanceof Number && b instanceof Number) return ((Number) a).doubleValue() == ((Number) b).doubleValue();
        return a.equals(b);
    }

    /** one character changed, still base64url */
    private static String changed(String s, int at) {
        return s.substring(0, at) + (s.charAt(at) == 'A' ? 'B' : 'A') + s.substring(at + 1);
    }

    @Test
    public void opensWhatTheComputerSealed() throws Exception {
        JSONObject v = vectors();
        JSONObject device = v.getJSONObject("device");
        JSONObject box = v.getJSONObject("box");
        String conversation = v.getString("conversation");
        JSONObject k = v.getJSONObject("key");
        long epoch = k.getLong("epoch");
        String pub = box.getString("publicKey");
        String priv = box.getString("privateKey");
        String id = device.getString("id");

        // the box key is whole, and it is the device's own
        assertTrue(CommunitySeal.boxKeyIsWhole(pub, priv));
        String[] other = CommunitySeal.newBoxKey();
        assertFalse(CommunitySeal.boxKeyIsWhole(pub, other[1]));
        assertFalse(CommunitySeal.boxKeyIsWhole(other[0], priv));
        assertFalse(CommunitySeal.boxKeyIsWhole(pub, ""));
        assertFalse(CommunitySeal.boxKeyIsWhole("B" + pub.substring(1, 40), priv));
        assertEquals(id, CloudCrypto.deviceId(device.getString("publicKey")));
        assertTrue(CommunitySeal.boxKeyIsOf(id, device.getString("publicKey"), pub, box.getString("signature")));
        assertFalse("another box key", CommunitySeal.boxKeyIsOf(id, device.getString("publicKey"), other[0], box.getString("signature")));
        assertFalse("another device id", CommunitySeal.boxKeyIsOf("dev_000000000000000000000000", device.getString("publicKey"), pub, box.getString("signature")));
        assertFalse("a changed signature", CommunitySeal.boxKeyIsOf(id, device.getString("publicKey"), pub, changed(box.getString("signature"), 10)));
        assertFalse("another device's key", CommunitySeal.boxKeyIsOf(id, CloudCrypto.b64u(Ed25519.publicKey(new byte[32])), pub, box.getString("signature")));
        assertFalse(CommunitySeal.boxKeyIsOf(id, device.getString("publicKey"), pub, null));

        // the conversation key
        String sealed = k.getString("sealedForBox");
        byte[] key = CommunitySeal.openKey(pub, priv, sealed, conversation, epoch, id);
        assertNotNull("the key the computer sealed for this box key opens", key);
        assertEquals(k.getString("value"), CloudCrypto.b64u(key));
        assertNull("another conversation", CommunitySeal.openKey(pub, priv, sealed, "cnv_ffffffffffffffffffffffff", epoch, id));
        assertNull("another epoch", CommunitySeal.openKey(pub, priv, sealed, conversation, epoch + 1, id));
        assertNull("another device", CommunitySeal.openKey(pub, priv, sealed, conversation, epoch, "dev_000000000000000000000000"));
        assertNull("another box key", CommunitySeal.openKey(other[0], other[1], sealed, conversation, epoch, id));
        for (int at : new int[] { 3, 60, 90, 100, 130, sealed.length() - 2 }) assertNull("changed at " + at, CommunitySeal.openKey(pub, priv, changed(sealed, at), conversation, epoch, id));
        assertNull(CommunitySeal.openKey(pub, priv, sealed.substring(0, sealed.length() - 4), conversation, epoch, id));
        assertNull(CommunitySeal.openKey(pub, priv, "", conversation, epoch, id));

        // the messages
        JSONArray messages = v.getJSONArray("messages");
        assertEquals(3, messages.length());
        boolean sawOtherLetters = false;
        for (int i = 0; i < messages.length(); i++) {
            JSONObject m = messages.getJSONObject(i);
            String sender = m.getString("sender");
            String clientId = m.getString("clientId");
            String body = m.getString("sealed");
            String content = CommunitySeal.openMessage(key, conversation, sender, m.getLong("epoch"), clientId, body);
            assertNotNull("message " + i + " opens", content);
            assertTrue("message " + i + " is what was written", same(new JSONObject(content), m.getJSONObject("content")));
            if (!new JSONObject(content).getString("t").matches("\\p{ASCII}*")) sawOtherLetters = true;
            assertNull("a changed byte", CommunitySeal.openMessage(key, conversation, sender, m.getLong("epoch"), clientId, changed(body, 20)));
            assertNull("a changed first byte", CommunitySeal.openMessage(key, conversation, sender, m.getLong("epoch"), clientId, changed(body, 0)));
            assertNull("another conversation", CommunitySeal.openMessage(key, "cnv_ffffffffffffffffffffffff", sender, m.getLong("epoch"), clientId, body));
            assertNull("another epoch", CommunitySeal.openMessage(key, conversation, sender, m.getLong("epoch") + 1, clientId, body));
            assertNull("another sender", CommunitySeal.openMessage(key, conversation, "acc_ffffffffffffffffffffffff", m.getLong("epoch"), clientId, body));
            assertNull("another id", CommunitySeal.openMessage(key, conversation, sender, m.getLong("epoch"), clientId + "x", body));
            assertNull("another key", CommunitySeal.openMessage(CommunitySeal.newConversationKey(), conversation, sender, m.getLong("epoch"), clientId, body));
        }
        assertTrue("one of the messages has letters outside ASCII", sawOtherLetters);
    }

    @Test
    public void hkdfIsTheStandards() throws Exception {
        // RFC 5869, test case 1 (the first 32 bytes of its output)
        byte[] ikm = new byte[22];
        java.util.Arrays.fill(ikm, (byte) 0x0b);
        byte[] salt = new byte[13];
        for (int i = 0; i < 13; i++) salt[i] = (byte) i;
        byte[] info = new byte[10];
        for (int i = 0; i < 10; i++) info[i] = (byte) (0xf0 + i);
        assertEquals("3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf", CloudCrypto.hex(CommunitySeal.hkdf32(ikm, salt, info)));
    }

    @Test
    public void sealsAndOpensItsOwn() throws Exception {
        for (int round = 0; round < 20; round++) {
            String[] box = CommunitySeal.newBoxKey();
            assertTrue(box[0].matches("B[A-Za-z0-9_-]{86}"));
            byte[] priv = CloudCrypto.fromB64u(box[1]);
            assertTrue(priv.length >= 1 && priv.length <= 32 && (priv.length == 1 || priv[0] != 0));
            assertTrue(CommunitySeal.boxKeyIsWhole(box[0], box[1]));
            byte[] seed = CloudCrypto.random(32);
            String devicePub = CloudCrypto.b64u(Ed25519.publicKey(seed));
            String device = CloudCrypto.deviceId(devicePub);
            assertTrue(CommunitySeal.boxKeyIsOf(device, devicePub, box[0], CommunitySeal.signBoxKey(seed, box[0])));
            assertFalse(CommunitySeal.boxKeyIsOf(device, devicePub, box[0], CommunitySeal.signBoxKey(CloudCrypto.random(32), box[0])));

            byte[] key = CommunitySeal.newConversationKey();
            assertEquals(32, key.length);
            String conversation = "cnv_0123456789abcdef0123456" + (round % 10);
            String sealed = CommunitySeal.sealKey(key, box[0], conversation, round + 1, device);
            assertEquals(1 + 65 + 12 + 32 + 16, CloudCrypto.fromB64u(sealed).length);
            assertNotEquals(sealed, CommunitySeal.sealKey(key, box[0], conversation, round + 1, device));
            assertArrayEquals(key, CommunitySeal.openKey(box[0], box[1], sealed, conversation, round + 1, device));
            assertNull(CommunitySeal.openKey(box[0], box[1], sealed, conversation, round + 2, device));

            String clientId = CommunitySeal.newClientId();
            assertTrue(clientId.matches("[A-Za-z0-9_-]{20}"));
            String content = new JSONObject().put("t", "Grüße, नमस्ते, 🙂 " + round).toString();
            String body = CommunitySeal.sealMessage(key, conversation, "acc_1", round + 1, clientId, content);
            assertEquals(content, CommunitySeal.openMessage(key, conversation, "acc_1", round + 1, clientId, body));
            assertNull(CommunitySeal.openMessage(key, conversation, "acc_2", round + 1, clientId, body));
        }
        // a short private key (Node drops leading zero bytes) is taken with or without them
        String[] box = CommunitySeal.newBoxKey();
        byte[] raw = CloudCrypto.fromB64u(box[1]);
        byte[] padded = new byte[32];
        System.arraycopy(raw, 0, padded, 32 - raw.length, raw.length);
        assertTrue(CommunitySeal.boxKeyIsWhole(box[0], CloudCrypto.b64u(padded)));
        // a point that is not on the curve is no box key
        byte[] point = CloudCrypto.fromB64u(box[0]);
        point[64] ^= 1;
        try {
            CommunitySeal.sealKey(CommunitySeal.newConversationKey(), CloudCrypto.b64u(point), "cnv_0123456789abcdef01234567", 1, "dev_000000000000000000000000");
            assertTrue("a point off the curve was taken", false);
        } catch (IllegalArgumentException expected) {
            // refused
        }
    }

    /** for the computer's test: things sealed by this code, with what is needed to open them */
    @Test
    public void writesWhatTheComputerOpens() throws Exception {
        JSONObject v = vectors();
        JSONObject forBox = new JSONObject().put("publicKey", v.getJSONObject("box").getString("publicKey")).put("privateKey", v.getJSONObject("box").getString("privateKey"));
        String conversation = v.getString("conversation");

        byte[] seed = CloudCrypto.random(32);
        String devicePub = CloudCrypto.b64u(Ed25519.publicKey(seed));
        String device = CloudCrypto.deviceId(devicePub);
        String[] box = CommunitySeal.newBoxKey();
        byte[] key = CommunitySeal.newConversationKey();
        long epoch = 5;

        JSONObject[] contents = {
            new JSONObject().put("t", "Hello from the phone"),
            new JSONObject().put("t", "Ünïcödé, नमस्ते, emoji 🙂 and a \"quote\"\nand a second line / with a slash"),
            new JSONObject().put("t", "Task: Send the list").put("task", new JSONObject().put("title", "Send the list").put("details", "For March").put("due", "2027-01-15T00:00:00.000Z")),
            new JSONObject().put("t", "Task: No date").put("task", new JSONObject().put("title", "No date").put("details", "").put("due", JSONObject.NULL)),
        };
        JSONArray messages = new JSONArray();
        for (int i = 0; i < contents.length; i++) {
            String sender = "acc_" + String.format("%024d", i);
            String clientId = i == 0 ? "client-id-number-0" : CommunitySeal.newClientId();
            String sealed = CommunitySeal.sealMessage(key, conversation, sender, epoch, clientId, contents[i].toString());
            messages.put(new JSONObject().put("conversation", conversation).put("sender", sender).put("epoch", epoch).put("clientId", clientId).put("sealed", sealed).put("content", contents[i]));
        }
        JSONObject out = new JSONObject()
            .put("note", "Made by CommunitySealTest (phone/android). Test values only: these keys protect nothing.")
            .put("device", new JSONObject().put("id", device).put("publicKey", devicePub))
            .put("box", new JSONObject().put("publicKey", box[0]).put("signature", CommunitySeal.signBoxKey(seed, box[0])))
            .put("forBox", forBox)
            .put("conversation", conversation)
            .put("key", new JSONObject().put("epoch", epoch).put("value", CloudCrypto.b64u(key)).put("sealedForBox", CommunitySeal.sealKey(key, forBox.getString("publicKey"), conversation, epoch, device)))
            .put("messages", messages);

        // it opens here before it is handed over
        assertArrayEquals(key, CommunitySeal.openKey(forBox.getString("publicKey"), forBox.getString("privateKey"), out.getJSONObject("key").getString("sealedForBox"), conversation, epoch, device));

        File build = new File(moduleDir(), "build");
        assertTrue(build.isDirectory() || build.mkdirs());
        File file = new File(build, "community-from-java.json");
        Files.write(file.toPath(), (out.toString(2) + "\n").getBytes(StandardCharsets.UTF_8));
        assertTrue(file.isFile());
        assertTrue(new JSONObject(new String(Files.readAllBytes(file.toPath()), StandardCharsets.UTF_8)).getJSONArray("messages").length() >= 3);
    }
}
