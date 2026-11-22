package com.appbuilder.personal.phone;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

import java.nio.charset.StandardCharsets;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Random;

/**
 * The phone's side of the cloud, without a phone: the signatures (against the RFC's vectors, against values made by
 * the computer's code, and against Java's own Ed25519), the sealing (a piece sealed by the computer's code opens
 * here), and the rules of sending and collecting against a gateway played by this test.
 */
public class CloudTest {
    private static byte[] hex(String s) {
        byte[] out = new byte[s.length() / 2];
        for (int i = 0; i < out.length; i++) out[i] = (byte) Integer.parseInt(s.substring(2 * i, 2 * i + 2), 16);
        return out;
    }

    /* ------------------------------------------------------------------ Ed25519 */

    /** seed, public key, message, signature: the first two are RFC 8032's, all four were made by the computer's code (Node) */
    private static final String[][] VECTORS = {
        { "9d61b19deffd5a60ba844af492ec2cc44449c5697b326919703bac031cae7f60", "d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a", "",
            "e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b" },
        { "4ccd089b28ff96da9db6c346ec114e0f5b8a319f35aba624da8cf6ed4fb8a6fb", "3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c", "72",
            "92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00" },
        { "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f", "03a107bff3ce10be1d70dd18e74bc09967e4d6309ba50d5f1ddc8664125531b8",
            "6170706275696c6465722d676174657761792d76310a68747470733a2f2f636c6f75642e6578616d706c650a504f53540a2f76312f6d61696c2f6465765f780a313739303030303030300a6e6f6e63650a616263",
            "c62b618aada445fc476265143af9eebd1c5960e5d6e3ee1692f223725a55ac06d868d80b830f1c307cc73972136e16691ede2c39b83c749bb7e2b623fb821300" },
    };

    @Test
    public void signsLikeTheStandardAndLikeTheComputer() {
        for (String[] v : VECTORS) {
            assertEquals(v[1], CloudCrypto.hex(Ed25519.publicKey(hex(v[0]))));
            assertEquals(v[3], CloudCrypto.hex(Ed25519.sign(hex(v[0]), hex(v[2]))));
        }
    }

    private static boolean javaVerifies(byte[] publicKey, byte[] message, byte[] signature) throws Exception {
        byte[] spki = new byte[44];
        System.arraycopy(hex("302a300506032b6570032100"), 0, spki, 0, 12);
        System.arraycopy(publicKey, 0, spki, 12, 32);
        PublicKey k = KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(spki));
        Signature s = Signature.getInstance("Ed25519");
        s.initVerify(k);
        s.update(message);
        return s.verify(signature);
    }

    @Test
    public void javasOwnEd25519AcceptsTheSignatures() throws Exception {
        Random r = new Random(20261121);
        for (int i = 0; i < 40; i++) {
            byte[] seed = new byte[32];
            r.nextBytes(seed);
            byte[] message = new byte[r.nextInt(300)];
            r.nextBytes(message);
            byte[] pub = Ed25519.publicKey(seed);
            byte[] sig = Ed25519.sign(seed, message);
            assertEquals(64, sig.length);
            assertTrue("round " + i, javaVerifies(pub, message, sig));
            if (message.length > 0) {
                message[0] ^= 1;
                assertFalse("round " + i, javaVerifies(pub, message, sig));
            }
        }
    }

    /* ------------------------------------------------------------------ the same bytes as the computer */

    @Test
    public void idsTextsAndSealsMatchTheComputersCode() throws Exception {
        // values printed by server/core/cloud/gateway-sign.ts and mail-seal.ts
        String pub = "A6EHv_POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg";
        assertEquals(pub, CloudCrypto.b64u(Ed25519.publicKey(hex(VECTORS[2][0]))));
        assertEquals("dev_b43cdfe1bf180ef4e22bb93e", CloudCrypto.deviceId(pub));
        assertEquals("appbuilder-gateway-v1\nhttps://cloud.example\nPOST\n/v1/mail/dev_x\n1790000000\nnonce\n015abd7f5cc57a2dd94b7590f04ad8084273905ee33ec5cebeae62276a97f862",
            CloudCrypto.signedText("https://cloud.example", "POST", "/v1/mail/dev_x", "1790000000", "nonce", "{\"a\":1}".getBytes(StandardCharsets.UTF_8)));
        String key = CloudCrypto.b64u(filled(5));
        String from = "dev_aaaaaaaaaaaaaaaaaaaaaaaa";
        String to = "dev_bbbbbbbbbbbbbbbbbbbbbbbb";
        String sealedByTheComputer = "AQbYO0_3js0S_1cs-ikQBAEO8a4wjQCdlsQ5S1IrmitGaITZDj16p6Ngolp25omWRw_2DapYXDk6bNgPn07HqZM6vg7IsZAhqgpJY373I26D7L8zo1ZaDDCq3ZyNpfE6wyP5vn-Tt4gqY-x5DHkxliCJUjgZIPx8odWTkMkl1e890H7M";
        String content = CloudCrypto.open(key, from, to, 7, sealedByTheComputer);
        JSONObject o = new JSONObject(content);
        assertEquals("k-12345678", o.getString("key"));
        assertEquals("Ünï न", o.getJSONObject("data").getJSONObject("row").getString("Title"));
        // not with another key, sender, receiver or number, nor after a change
        assertNull(CloudCrypto.open(CloudCrypto.b64u(filled(6)), from, to, 7, sealedByTheComputer));
        assertNull(CloudCrypto.open(key, to, from, 7, sealedByTheComputer));
        assertNull(CloudCrypto.open(key, from, to, 8, sealedByTheComputer));
        assertNull(CloudCrypto.open(key, from, to, 7, sealedByTheComputer.substring(0, 40) + (sealedByTheComputer.charAt(40) == 'A' ? 'B' : 'A') + sealedByTheComputer.substring(41)));
        assertNull(CloudCrypto.open(key, from, to, 7, ""));
        // what is sealed here opens here, and two seals of the same thing differ
        String a = CloudCrypto.seal(key, from, to, 3, "{\"x\":1}");
        assertEquals("{\"x\":1}", CloudCrypto.open(key, from, to, 3, a));
        assertNotEquals(a, CloudCrypto.seal(key, from, to, 3, "{\"x\":1}"));
        // the plain text is not in the sealed bytes (the base64url text itself may contain any letter)
        assertFalse(new String(CloudCrypto.fromB64u(a), java.nio.charset.StandardCharsets.ISO_8859_1).contains("{\"x\":1}"));
        assertArrayEquals(new byte[] { 1, 2, 3 }, CloudCrypto.fromB64u(CloudCrypto.b64u(new byte[] { 1, 2, 3 })));
        for (String bad : new String[] { "", null, "a b", "AQI=", "AQ" + "\n" }) assertNull(String.valueOf(bad), CloudCrypto.fromB64u(bad));
    }

    private static byte[] filled(int v) {
        byte[] b = new byte[32];
        java.util.Arrays.fill(b, (byte) v);
        return b;
    }

    /* ------------------------------------------------------------------ sending and collecting */

    private static final class MemoryStore implements Cloud.Store {
        final Map<String, String> plain = new HashMap<>();
        final Map<String, String> secrets = new HashMap<>();
        @Override public String get(String name) { return plain.getOrDefault(name, ""); }
        @Override public void put(String name, String value) { plain.put(name, value); }
        @Override public String secret(String name) { return secrets.getOrDefault(name, ""); }
        @Override public void putSecret(String name, String value) { secrets.put(name, value); }
        @Override public void remove(String name) { plain.remove(name); secrets.remove(name); }
    }

    /** the gateway and the computer, played: checks every signature, keeps mail by number as the real gateway does */
    private static final class FakeGateway implements Cloud.Http {
        static final String ADDRESS = "https://cloud.example";
        final String computer = "dev_cccccccccccccccccccccccc";
        final String sync = CloudCrypto.b64u(filled(9));
        byte[] phonePublicKey;
        final List<String> received = new ArrayList<>();
        final List<String> sealedReceived = new ArrayList<>();
        final List<String> forPhone = new ArrayList<>();
        long ackedByPhone = 0;
        boolean down = false;
        /** the answer is lost after the gateway stored the piece */
        boolean loseNextAnswer = false;
        int unknownDevice = 0;
        final List<String> calls = new ArrayList<>();

        @Override public Cloud.Answer call(String method, String url, String[] headers, byte[] body) throws Exception {
            if (down) throw new java.io.IOException("no network");
            assertTrue(url.startsWith(ADDRESS + "/v1/"));
            String uri = url.substring(ADDRESS.length());
            Map<String, String> h = new HashMap<>();
            for (int i = 0; i < headers.length; i += 2) h.put(headers[i], headers[i + 1]);
            String phone = CloudCrypto.deviceId(CloudCrypto.b64u(phonePublicKey));
            assertEquals(phone, h.get("X-Ab-Device"));
            String text = CloudCrypto.signedText(ADDRESS, method, uri, h.get("X-Ab-Time"), h.get("X-Ab-Nonce"), body);
            assertTrue("the request is signed with the phone's key", javaVerifies(phonePublicKey, text.getBytes(StandardCharsets.UTF_8), CloudCrypto.fromB64u(h.get("X-Ab-Signature"))));
            calls.add(method + " " + uri);
            if (unknownDevice > 0) { unknownDevice--; return new Cloud.Answer(401, "{\"error\":{\"code\":\"bad_signature\",\"message\":\"The signature of this request is not valid.\"}}"); }
            if (method.equals("POST") && uri.equals("/v1/mail/" + computer)) {
                JSONObject b = new JSONObject(new String(body, StandardCharsets.UTF_8));
                long seq = b.getLong("seq");
                if (seq <= received.size()) return answer(200, new JSONObject().put("stored", false).put("same", sealedReceived.get((int) seq - 1).equals(b.getString("body"))).put("lastSeq", received.size()));
                if (seq != received.size() + 1) return new Cloud.Answer(409, new JSONObject().put("error", new JSONObject().put("code", "out_of_order").put("message", "x")).put("expected", received.size() + 1).toString());
                String content = CloudCrypto.open(sync, phone, computer, seq, b.getString("body"));
                assertTrue("the piece opens with the sync key, for this sender, receiver and number", content != null);
                received.add(content);
                sealedReceived.add(b.getString("body"));
                if (loseNextAnswer) { loseNextAnswer = false; throw new java.io.IOException("the answer was lost"); }
                return answer(201, new JSONObject().put("stored", true).put("lastSeq", seq));
            }
            if (method.equals("GET") && uri.equals("/v1/mail")) {
                JSONArray mail = new JSONArray();
                for (int i = (int) ackedByPhone; i < forPhone.size(); i++) mail.put(new JSONObject().put("from", computer).put("seq", i + 1).put("body", forPhone.get(i)).put("at", "2026-11-21T10:00:00Z"));
                return answer(200, new JSONObject().put("mail", mail).put("more", false).put("dropped", new JSONArray()));
            }
            if (method.equals("POST") && uri.equals("/v1/mail/ack")) {
                JSONObject b = new JSONObject(new String(body, StandardCharsets.UTF_8));
                assertEquals(computer, b.getString("from"));
                ackedByPhone = Math.max(ackedByPhone, b.getLong("upTo"));
                return answer(200, new JSONObject().put("ackedSeq", ackedByPhone));
            }
            return new Cloud.Answer(404, "{\"error\":{\"code\":\"not_found\",\"message\":\"x\"}}");
        }
        private static Cloud.Answer answer(int status, JSONObject o) { return new Cloud.Answer(status, o.toString()); }

        void computerAnswers(String phone, String key, boolean ok, int status) throws Exception {
            long seq = forPhone.size() + 1;
            forPhone.add(CloudCrypto.seal(sync, computer, phone, seq, new JSONObject().put("v", 1).put("kind", "outcome").put("key", key).put("ok", ok).put("status", status).put("data", new JSONObject().put("row", new JSONObject().put("id", "r1"))).toString()));
        }
    }

    private static final class Phone {
        final MemoryStore store = new MemoryStore();
        final FakeGateway gw = new FakeGateway();
        final Cloud cloud = new Cloud(store, gw, () -> 1_790_000_000_000L);
        String id;
        boolean enrol() throws Exception {
            String pub = cloud.newPublicKey();
            gw.phonePublicKey = CloudCrypto.fromB64u(pub);
            id = CloudCrypto.deviceId(pub);
            return cloud.enrol(new JSONObject().put("gateway", FakeGateway.ADDRESS).put("computer", gw.computer).put("device", id).put("syncKey", gw.sync).toString());
        }
        JSONObject ask(JSONObject request) throws Exception { return new JSONObject(cloud.handle(request.put("id", "q1").toString())); }
        JSONObject send(String key, String title) throws Exception {
            return ask(new JSONObject().put("type", "send").put("entry", new JSONObject().put("key", key).put("op", "create").put("table", "Jobs").put("body", new JSONObject().put("values", new JSONObject().put("Title", title)))));
        }
    }

    @Test
    public void enrolsOnlyWithAnAnswerMadeForTheKeyOfThisPhone() throws Exception {
        Phone p = new Phone();
        assertFalse(p.cloud.enrolled());
        assertEquals("not_enrolled", p.send("entry-0000001", "x").getString("reason"));
        assertEquals(0, p.gw.calls.size());
        String pub = p.cloud.newPublicKey();
        String me = CloudCrypto.deviceId(pub);
        JSONObject good = new JSONObject().put("gateway", FakeGateway.ADDRESS).put("computer", p.gw.computer).put("device", me).put("syncKey", p.gw.sync);
        // another device id (the computer registered another key), a gateway that is not a plain https address, a short key
        assertFalse(p.cloud.enrol(new JSONObject(good.toString()).put("device", "dev_dddddddddddddddddddddddd").toString()));
        for (String bad : new String[] { "http://cloud.example", "https://cloud.example/path", "https://user@cloud.example", "https://cloud.example?x=1", "javascript:alert(1)", "" }) {
            assertFalse(bad, p.cloud.enrol(new JSONObject(good.toString()).put("gateway", bad).toString()));
        }
        assertFalse(p.cloud.enrol(new JSONObject(good.toString()).put("syncKey", "short").toString()));
        assertFalse(p.cloud.enrol(new JSONObject(good.toString()).put("computer", me).toString()));
        assertFalse(p.cloud.enrol("not json"));
        assertFalse(p.cloud.enrolled());
        assertTrue(p.cloud.enrol(good.toString()));
        assertTrue(p.cloud.enrolled());
        // the keys are kept as secrets, never in the plain part
        assertTrue(p.store.plain.values().stream().noneMatch((v) -> v.equals(p.gw.sync)));
        assertEquals(p.gw.sync, p.store.secrets.get("cloud.sync"));
        assertTrue(new JSONObject(p.cloud.handle("{\"id\":\"s\",\"type\":\"state\"}")).getBoolean("enrolled"));
    }

    @Test
    public void sendsEntriesInOrderAndNeverTwoDifferentOnesUnderOneNumber() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        JSONObject first = p.send("entry-0000001", "one");
        assertTrue(first.getBoolean("ok"));
        assertEquals("q1", first.getString("id"));
        assertTrue(p.send("entry-0000002", "two").getBoolean("ok"));
        assertEquals(2, p.gw.received.size());
        JSONObject got = new JSONObject(p.gw.received.get(0));
        assertEquals("write", got.getString("kind"));
        assertEquals(1, got.getInt("v"));
        assertEquals("one", got.getJSONObject("body").getJSONObject("values").getString("Title"));

        // the gateway stored number 3 but its answer was lost: the phone hears "offline"
        p.gw.loseNextAnswer = true;
        assertEquals("offline", p.send("entry-0000003", "three").getString("reason"));
        assertEquals(3, p.gw.received.size());
        // the page now sends ANOTHER entry: the one in flight goes first under its own number, then the new one
        assertTrue(p.send("entry-0000004", "four").getBoolean("ok"));
        assertEquals(4, p.gw.received.size());
        assertEquals("three", new JSONObject(p.gw.received.get(2)).getJSONObject("body").getJSONObject("values").getString("Title"));
        assertEquals("four", new JSONObject(p.gw.received.get(3)).getJSONObject("body").getJSONObject("values").getString("Title"));
        // the page sends entry 3 again (it never heard that it went): one more piece with the same key; the computer applies a key once
        assertTrue(p.send("entry-0000003", "three").getBoolean("ok"));
        assertEquals("entry-0000003", new JSONObject(p.gw.received.get(4)).getString("key"));

        // no network at all: nothing is lost, the entry stays in flight and goes when the network is back
        p.gw.down = true;
        assertEquals("offline", p.send("entry-0000005", "five").getString("reason"));
        assertEquals("offline", p.send("entry-0000005", "five").getString("reason"));
        p.gw.down = false;
        assertTrue(p.send("entry-0000005", "five").getBoolean("ok"));
        assertEquals(6, p.gw.received.size());
        assertEquals("", p.store.secret("cloud.slot"));
    }

    @Test
    public void takesTheGatewaysNumberWhenItsOwnCountIsLost() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        assertTrue(p.send("entry-0000001", "one").getBoolean("ok"));
        assertTrue(p.send("entry-0000002", "two").getBoolean("ok"));
        p.store.remove("cloud.sent");
        assertTrue(p.send("entry-0000003", "three").getBoolean("ok"));
        // the phone asked with number 1; the gateway has another piece under 1 and says so; the entry goes under 3
        assertEquals("a lost count must not lose an entry", 3, p.gw.received.size());
        assertEquals("three", new JSONObject(p.gw.received.get(2)).getJSONObject("body").getJSONObject("values").getString("Title"));
        assertEquals("3", p.store.get("cloud.sent"));
    }

    @Test
    public void refusesWhatIsNotAnEntry() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        JSONObject ok = new JSONObject().put("key", "entry-0000001").put("op", "update").put("table", "Jobs").put("rowId", "r1").put("environmentId", "env_1").put("body", new JSONObject().put("changes", new JSONObject().put("Qty", 2)));
        JSONObject clean = Cloud.cleanEntry(new JSONObject(ok.toString()).put("path", "/api/v1/tables").put("method", "DELETE"));
        assertFalse(clean.has("path"));
        assertFalse(clean.has("method"));
        assertEquals("r1", clean.getString("rowId"));
        for (JSONObject bad : new JSONObject[] {
            new JSONObject(ok.toString()).put("key", "short"), new JSONObject(ok.toString()).put("key", "has space 1234"), new JSONObject(ok.toString()).put("op", "delete"), new JSONObject(ok.toString()).put("table", ""),
            new JSONObject(ok.toString()).put("rowId", ""), new JSONObject(ok.toString()).put("environmentId", "../x"), new JSONObject(ok.toString()).put("body", "text"),
        }) assertNull(bad.toString(), Cloud.cleanEntry(bad));
        assertEquals("refused", p.ask(new JSONObject().put("type", "send").put("entry", new JSONObject().put("key", "x"))).getString("reason"));
        assertEquals("refused", p.ask(new JSONObject().put("type", "send")).getString("reason"));
        assertEquals("refused", p.ask(new JSONObject().put("type", "something")).getString("reason"));
        assertEquals("refused", new JSONObject(p.cloud.handle("not json")).getString("reason"));
        // too large for one piece: stays for home
        StringBuilder big = new StringBuilder();
        for (int i = 0; i < Cloud.ENTRY_MAX; i++) big.append('x');
        assertEquals("refused", p.send("entry-0000009", big.toString()).getString("reason"));
        assertEquals(0, p.gw.received.size());
    }

    @Test
    public void collectsTheComputersAnswersAndConfirmsThem() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        p.gw.computerAnswers(p.id, "entry-0000001", true, 200);
        p.gw.computerAnswers(p.id, "entry-0000002", false, 409);
        // a piece that does not open (not sealed for this phone) is passed over
        p.gw.forPhone.add(CloudCrypto.seal(CloudCrypto.b64u(filled(1)), p.gw.computer, p.id, 3, "{\"v\":1,\"kind\":\"outcome\",\"key\":\"entry-evil-0001\",\"ok\":true,\"status\":200}"));
        JSONObject c = p.ask(new JSONObject().put("type", "collect"));
        assertTrue(c.getBoolean("ok"));
        assertEquals(3, c.getLong("upTo"));
        JSONArray o = c.getJSONArray("outcomes");
        assertEquals(2, o.length());
        assertEquals("entry-0000001", o.getJSONObject(0).getJSONObject("outcome").getString("key"));
        assertEquals(409, o.getJSONObject(1).getJSONObject("outcome").getInt("status"));
        // not confirmed yet: they come again
        assertEquals(2, p.ask(new JSONObject().put("type", "collect")).getJSONArray("outcomes").length());
        assertTrue(p.ask(new JSONObject().put("type", "ack").put("upTo", 2)).getBoolean("ok"));
        assertEquals(2, p.gw.ackedByPhone);
        assertEquals(0, p.ask(new JSONObject().put("type", "collect")).getJSONArray("outcomes").length());
        p.gw.down = true;
        assertEquals("offline", p.ask(new JSONObject().put("type", "collect")).getString("reason"));
    }

    @Test
    public void aPhoneTheGatewayNoLongerKnowsForgetsItsKeys() throws Exception {
        Phone p = new Phone();
        assertTrue(p.enrol());
        p.gw.unknownDevice = 1;
        assertEquals("not_enrolled", p.send("entry-0000001", "one").getString("reason"));
        assertFalse(p.cloud.enrolled());
        assertTrue(p.store.secrets.isEmpty());
        assertTrue(p.store.plain.isEmpty());
    }
}
