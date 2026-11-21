package com.appbuilder.personal.phone;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Test;

/** The rules of the phone app that need no phone: the address, the code, the name, the pin, what the web view may show. */
public class DoorTest {
    private static String problem(String typed) {
        try {
            Door.origin(typed);
            return "";
        } catch (Door.Problem p) {
            return p.getMessage();
        }
    }

    @Test
    public void addressAsTyped() throws Exception {
        assertEquals("https://192.168.1.20:54442", Door.origin("192.168.1.20:54442"));
        assertEquals("https://192.168.1.20:54442", Door.origin("  https://192.168.1.20:54442/  "));
        assertEquals("https://192.168.1.20:54442", Door.origin("HTTPS://192.168.1.20:54442"));
        assertEquals("https://my-pc.local:8443", Door.origin("My-PC.local:8443"));
        assertEquals("https://127.0.0.1:1", Door.origin("127.0.0.1:1"));
    }

    @Test
    public void addressRefused() {
        assertTrue(problem("").contains("Type the address"));
        assertTrue(problem(null).contains("Type the address"));
        assertTrue(problem("http://192.168.1.20:54442").contains("https://"));
        assertTrue(problem("192.168.1.20").contains("needs its port"));
        assertTrue(problem("192.168.1.20:0").contains("needs its port"));
        assertTrue(problem("192.168.1.20:70000").contains("needs its port"));
        for (String bad : new String[] { "https://user:pw@192.168.1.20:54442", "https://:54442", "not an address", "x".repeat(300) + ":1" }) assertTrue(bad, problem(bad).contains("not an address"));
        for (String bad : new String[] { "192.168.1.20:54442/api", "192.168.1.20:54442/?x=1", "192.168.1.20:54442/#x" }) assertTrue(bad, problem(bad).contains("only the address"));
    }

    @Test
    public void codeAndName() throws Exception {
        assertEquals("12345678", Door.code(" 1234 5678 "));
        assertEquals("12345678", Door.code("1234-5678"));
        for (String bad : new String[] { "", null, "1234567", "123456789", "abcdefgh" }) {
            try {
                Door.code(bad);
                fail(String.valueOf(bad));
            } catch (Door.Problem p) {
                assertTrue(p.getMessage().contains("8 digits"));
            }
        }
        assertEquals("Asha's phone", Door.name("  Asha's\u0000 \n  phone "));
        assertEquals(40, Door.name("x".repeat(100)).length());
        for (String bad : new String[] { "", null, "   ", "\u0001\u0002" }) {
            try {
                Door.name(bad);
                fail(String.valueOf(bad));
            } catch (Door.Problem p) {
                assertTrue(p.getMessage().contains("name"));
            }
        }
    }

    @Test
    public void fingerprintAndPin() {
        // SHA-256 of the three bytes "abc"
        String abc = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
        assertEquals(abc, Door.fingerprint(new byte[] { 'a', 'b', 'c' }));
        assertEquals("ba78 16bf 8f01 cfea", Door.shortFingerprint(abc));
        assertEquals(abc, Door.cleanFingerprint("BA:78:16:BF:8F:01:CF:EA:41:41:40:DE:5D:AE:22:23:B0:03:61:A3:96:17:7A:9C:B4:10:FF:61:F2:00:15:AD"));
        assertTrue(Door.samePin(abc, abc.toUpperCase()));
        assertTrue(Door.samePin(abc, Door.fingerprint(new byte[] { 'a', 'b', 'c' })));
        String other = Door.fingerprint(new byte[] { 'a', 'b', 'd' });
        assertFalse(Door.samePin(abc, other));
        // nothing pinned, or something that is not a fingerprint, matches nothing (also not itself)
        for (String bad : new String[] { "", null, "ba78", abc.substring(1), abc + "00", "z".repeat(64) }) {
            assertFalse(String.valueOf(bad), Door.samePin(bad, abc));
            assertFalse(String.valueOf(bad), Door.samePin(abc, bad));
            assertFalse(String.valueOf(bad), Door.samePin(bad, bad));
            assertEquals("", Door.shortFingerprint(bad));
        }
    }

    @Test
    public void whatTheWebViewMayShow() {
        String door = "https://192.168.1.20:54442";
        for (String in : new String[] { door, door + "/", door + "/#u-tasks", door + "/api/v1/clipboard/x/data?download=1", "HTTPS://192.168.1.20:54442/whiteboard/?id=1" }) assertTrue(in, Door.inside(door, in));
        for (String out : new String[] {
            "http://192.168.1.20:54442/", "https://192.168.1.20:54443/", "https://192.168.1.21:54442/", "https://192.168.1.20/", "https://evil.example/", "https://192.168.1.20:54442@evil.example/",
            "https://user@192.168.1.20:54442/", "file:///sdcard/x.html", "javascript:alert(1)", "data:text/html,x", "content://x", "intent://x#Intent;end", "about:blank", "", null, "not a url",
        }) assertFalse(String.valueOf(out), Door.inside(door, out));
        assertFalse(Door.inside("", door));
        assertFalse(Door.inside(null, door));
        // a door on the usual https port
        assertTrue(Door.inside("https://pc.local:443", "https://pc.local/x"));
    }

    @Test
    public void whatGoesToThePhonesBrowser() {
        for (String ok : new String[] { "https://example.com/", "http://example.com", "mailto:a@example.com", "HTTPS://EXAMPLE.COM" }) assertTrue(ok, Door.external(ok));
        for (String no : new String[] { "file:///x", "javascript:alert(1)", "intent://x#Intent;end", "content://x", "tel:123", "market://details?id=x", "", null }) assertFalse(String.valueOf(no), Door.external(no));
    }

    @Test
    public void sessionCookie() {
        assertEquals("ab_session=abc123", Door.sessionCookie("ab_session=abc123; HttpOnly; SameSite=Strict; Path=/; Secure"));
        assertEquals("ab_session=abc123", Door.sessionCookie("ab_session=abc123"));
        for (String no : new String[] { "ab_session=; Max-Age=0", "other=1; Path=/", "", null, "xab_session=1" }) assertEquals(String.valueOf(no), "", Door.sessionCookie(no));
    }
}
