package com.appbuilder.personal.phone;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.ByteArrayInputStream;
import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.util.Base64;
import java.util.List;

import org.json.JSONObject;
import org.junit.Test;

/**
 * Updates of the phone app (Updates.java, Ed25519.verify; D91). The signed manifest below was made by the computer's
 * code (Node's own Ed25519, a key made for this test), exactly as scripts/personal/release-android.mjs makes one.
 */
public class UpdatesTest {
    static final String KEY = "MCowBQYDK2VwAyEAbfYkcEBtuCdooFTnUmtpCAUdt95U/+Ysb3p7ypoo1OA=";
    static final String OTHER = "MCowBQYDK2VwAyEAmaSQNTbo5WDj/5iU5+DFernUiLt64aSGiro4chxsoS4=";
    static final String SIGNED = "{\"alg\":\"ed25519\",\"keyId\":\"352e50fb18d514c7\",\"manifest\":\"eyJ2IjoxLCJwcm9kdWN0IjoiYXBwYnVpbGRlci1wZXJzb25hbC1hbmRyb2lkIiwicGxhdGZvcm0iOiJhbmRyb2lkIiwidmVyc2lvbiI6IjEuMS4wIiwidmVyc2lvbkNvZGUiOjIsInJlbGVhc2VkQXQiOiIyMDI2LTExLTIyVDAwOjAwOjAwLjAwMFoiLCJzZWN1cml0eSI6ZmFsc2UsIm5vdGVzIjoiLSBGYXN0ZXJcbi0gRml4ZWQiLCJmaWxlIjp7Im5hbWUiOiJhcHBidWlsZGVyLXBlcnNvbmFsLTEuMS4wLmFwayIsInNpemUiOjUsInNoYTI1NiI6IjJjZjI0ZGJhNWZiMGEzMGUyNmU4M2IyYWM1YjllMjllMWIxNjFlNWMxZmE3NDI1ZTczMDQzMzYyOTM4Yjk4MjQifX0=\",\"signature\":\"jJ39kIPvttYKBhs9xfgwqzJ4/Y1qVDYYGuu4g8G1bPhqjK3Z5C8cPPvBRPAYrRMeaHO0HCerPY37brsL4eE7Ag==\"}";

    private static byte[] unhex(String h) {
        byte[] b = new byte[h.length() / 2];
        for (int i = 0; i < b.length; i++) b[i] = (byte) Integer.parseInt(h.substring(2 * i, 2 * i + 2), 16);
        return b;
    }

    @Test
    public void verifyAcceptsTheStandardsTestVectorsAndNothingChanged() {
        // RFC 8032, 7.1, tests 1 and 2
        byte[] pub1 = unhex("d75a980182b10ab7d54bfed3c964073a0ee172f3daa62325af021a68f707511a");
        byte[] sig1 = unhex("e5564300c360ac729086e2cc806e828a84877f1eb8e5d974d873e065224901555fb8821590a33bacc61e39701cf9b46bd25bf5f0595bbe24655141438e7a100b");
        assertTrue(Ed25519.verify(pub1, new byte[0], sig1));
        byte[] pub2 = unhex("3d4017c3e843895a92b70aa74d1b7ebc9c982ccf2ec4968cc0cd55f12af4660c");
        byte[] sig2 = unhex("92a009a9f0d4cab8720e820b5f642540a2b27b5416503f8fb3762223ebdb69da085ac1e43e15996e458f3613d0f11d8c387b2eaeb4302aeeb00d291612bb0c00");
        assertTrue(Ed25519.verify(pub2, new byte[] { 0x72 }, sig2));
        assertFalse(Ed25519.verify(pub2, new byte[] { 0x73 }, sig2));
        assertFalse(Ed25519.verify(pub1, new byte[] { 0x72 }, sig2));
        byte[] bent = sig2.clone();
        bent[63] ^= 1;
        assertFalse(Ed25519.verify(pub2, new byte[] { 0x72 }, bent));
        assertFalse(Ed25519.verify(new byte[31], new byte[0], sig1));
        assertFalse(Ed25519.verify(pub1, new byte[0], new byte[63]));
        // a signature made here verifies here
        byte[] seed = new byte[32];
        seed[0] = 7;
        assertTrue(Ed25519.verify(Ed25519.publicKey(seed), "hello".getBytes(StandardCharsets.UTF_8), Ed25519.sign(seed, "hello".getBytes(StandardCharsets.UTF_8))));
    }

    @Test
    public void theOwnersManifestIsAcceptedWithHisKeyOnly() throws Exception {
        List<Updates.Key> keys = Updates.keys(KEY + ", not-a-key," + OTHER);
        assertEquals(2, keys.size());
        assertEquals("352e50fb18d514c7", keys.get(0).id);
        Updates.Manifest m = Updates.verify(SIGNED, keys);
        assertEquals("1.1.0", m.version);
        assertEquals(2, m.versionCode);
        assertEquals("appbuilder-personal-1.1.0.apk", m.file);
        assertTrue(m.notes.contains("Faster"));
        assertTrue(Updates.newer(m, 1));
        assertFalse(Updates.newer(m, 2));
        try {
            Updates.verify(SIGNED, Updates.keys(OTHER));
            fail("another key");
        } catch (Updates.Refused e) {
            assertTrue(e.getMessage().contains("not signed by a key this app trusts"));
        }
    }

    @Test
    public void aChangedManifestIsRefused() throws Exception {
        JSONObject s = new JSONObject(SIGNED);
        String inner = new String(Base64.getDecoder().decode(s.getString("manifest")), StandardCharsets.UTF_8).replace("\"versionCode\":2", "\"versionCode\":99");
        s.put("manifest", Base64.getEncoder().encodeToString(inner.getBytes(StandardCharsets.UTF_8)));
        try {
            Updates.verify(s.toString(), Updates.keys(KEY));
            fail("changed");
        } catch (Updates.Refused e) {
            assertTrue(e.getMessage().contains("not valid"));
        }
        for (String bad : new String[] { "", "nonsense", "{}", "{\"alg\":\"ed25519\",\"keyId\":\"352e50fb18d514c7\"}" }) {
            try {
                Updates.verify(bad, Updates.keys(KEY));
                fail(bad);
            } catch (Updates.Refused e) {
                // refused with a reason
            }
        }
    }

    @Test
    public void aDownloadCountsOnlyWithTheAnnouncedSizeAndChecksum() throws Exception {
        Updates.Manifest m = Updates.verify(SIGNED, Updates.keys(KEY));
        File f = File.createTempFile("ab-update", ".apk");
        Updates.download(new ByteArrayInputStream("hello".getBytes(StandardCharsets.UTF_8)), f, m);
        assertArrayEquals("hello".getBytes(StandardCharsets.UTF_8), Files.readAllBytes(f.toPath()));
        for (String other : new String[] { "hellO", "hell", "hello!" }) {
            try {
                Updates.download(new ByteArrayInputStream(other.getBytes(StandardCharsets.UTF_8)), f, m);
                fail(other);
            } catch (Updates.Refused e) {
                assertFalse(f.exists());
            }
        }
    }
}
